// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

import {IConfidentialToken} from "./interfaces/IConfidentialToken.sol";

/// @title ZeashLedger: private trade credit between one supplier and its distributors
/// @notice A supplier gives each distributor an encrypted credit limit and an encrypted
/// discount. Distributors order on credit and repay in a confidential stablecoin
/// (ERC-7984). No distributor, and nobody watching the chain, can read another
/// distributor's terms, orders or balance.
///
/// Who can decrypt what:
/// - Credit limit, discount, amount owed, order quantity and value: the supplier and that distributor.
/// - Order result (accepted or not): the supplier and that distributor.
/// - Total owed across all distributors: the supplier and one optional lender. Never per distributor.
/// - Public: the unit price, addresses, timing, order count and due dates.
///
/// No function reverts on an encrypted condition. An order over the limit is recorded as
/// "not accepted" with value 0, so the transaction status reveals nothing.
///
/// Automation (v2):
/// - Anyone may call `settle(orderId)` once the order is due. It collects up to the order's
///   value from what the distributor still owes, using the distributor's one-time operator
///   approval. No chasing payments.
/// - Paid in full at settlement: the distributor's encrypted on-time count goes up and its
///   credit limit grows by 10% (capped). Not paid in full: the late count goes up and new
///   orders are frozen until the debt is cleared. Who is late stays encrypted.
/// - The distributor can share its credit record (on-time and late counts) with up to five
///   viewers, such as a bank or another supplier. Nobody else can read it.
contract ZeashLedger is ZamaMultiChainConfig {
    uint64 public constant BPS = 10_000;
    /// @notice Highest discount the supplier can give (50%). Larger inputs are capped.
    uint64 public constant MAX_DISCOUNT_BPS = 5_000;
    /// @notice Largest quantity in one order. Larger orders are not accepted.
    uint64 public constant MAX_QTY_PER_ORDER = 1_000_000;
    /// @notice Largest credit limit. Larger inputs are capped. Keeps every sum below 2^64.
    uint64 public constant MAX_CREDIT_LIMIT = 2 ** 60;

    struct Account {
        bool active;
        bool exists;
        euint64 creditLimit;
        euint64 discountBps;
        euint64 outstanding;
        ebool frozen; // true after a late settlement, until the debt is cleared
        euint64 onTimeCount; // settlements paid in full
        euint64 lateCount; // settlements not paid in full
    }

    /// @notice Most viewers a distributor can share its credit record with.
    uint256 public constant MAX_RECORD_VIEWERS = 5;
    /// @notice Credit limit growth after an on-time settlement, in basis points (10%).
    uint64 public constant GROWTH_BPS = 1_000;

    struct Order {
        address distributor;
        uint64 placedAt;
        uint64 dueAt;
        uint64 unitPrice;
        ebool accepted;
        euint64 quantity; // accepted quantity (0 if not accepted)
        euint64 amount; // amount added to the debt (0 if not accepted)
        bool settled; // settle() has run for this order
        ebool paidOnTime; // accepted and fully collected at settlement
        euint64 collected; // amount collected at settlement
    }

    IConfidentialToken public immutable token;
    address public immutable supplier;

    /// @notice List price per unit, in the token's smallest units. Public by design.
    uint64 public unitPrice;
    /// @notice Days a distributor has to pay for an order. Public by design.
    uint32 public paymentTermDays;
    /// @notice Optional lender who may decrypt the total owed (never per distributor).
    address public lender;

    euint64 private _totalOutstanding;
    mapping(address distributor => Account) private _accounts;
    mapping(address distributor => euint64) private _lastRepayment;
    mapping(address distributor => address[]) private _recordViewers;
    Order[] private _orders;
    address[] private _distributors;

    event TermsSet(address indexed distributor);
    event DistributorRevoked(address indexed distributor);
    event OrderPlaced(uint256 indexed orderId, address indexed distributor, uint64 dueAt);
    event Repaid(address indexed distributor);
    event LenderSet(address indexed lender);
    event Settled(uint256 indexed orderId, address indexed distributor);
    event RecordShared(address indexed distributor, address indexed viewer);
    event UnitPriceSet(uint64 unitPrice);
    event PaymentTermSet(uint32 paymentTermDays);

    error NotSupplier();
    error NotActiveDistributor();
    error UnknownDistributor();
    error InvalidAddress();
    error PriceOutOfRange();
    error RepaymentNotAuthorized();
    error OrderDoesNotExist();
    error NotDueYet();
    error AlreadySettled();
    error TooManyViewers();

    modifier onlySupplier() {
        if (msg.sender != supplier) revert NotSupplier();
        _;
    }

    constructor(IConfidentialToken token_, uint64 unitPrice_, uint32 paymentTermDays_) {
        if (address(token_) == address(0)) revert InvalidAddress();
        token = token_;
        supplier = msg.sender;
        _setUnitPrice(unitPrice_);
        paymentTermDays = paymentTermDays_;

        _totalOutstanding = FHE.asEuint64(0);
        FHE.allowThis(_totalOutstanding);
        FHE.allow(_totalOutstanding, supplier);
    }

    // ---------------------------------------------------------------- supplier

    /// @notice Set or update a distributor's private credit limit and discount.
    /// @dev Both values are encrypted in the supplier's browser under one input proof.
    function setTerms(
        address distributor,
        externalEuint64 encCreditLimit,
        externalEuint64 encDiscountBps,
        bytes calldata inputProof
    ) external onlySupplier {
        if (distributor == address(0) || distributor == supplier) revert InvalidAddress();

        euint64 limit = FHE.min(FHE.fromExternal(encCreditLimit, inputProof), MAX_CREDIT_LIMIT);
        euint64 discount = FHE.min(FHE.fromExternal(encDiscountBps, inputProof), MAX_DISCOUNT_BPS);

        Account storage acct = _accounts[distributor];
        if (!acct.exists) {
            acct.exists = true;
            acct.outstanding = FHE.asEuint64(0);
            acct.frozen = FHE.asEbool(false);
            acct.onTimeCount = FHE.asEuint64(0);
            acct.lateCount = FHE.asEuint64(0);
            _allowAccount(acct.outstanding, distributor);
            _allowAccount(acct.frozen, distributor);
            _allowRecord(acct, distributor);
            _distributors.push(distributor);
        }
        acct.active = true;
        acct.creditLimit = limit;
        acct.discountBps = discount;
        _allowAccount(limit, distributor);
        _allowAccount(discount, distributor);

        emit TermsSet(distributor);
    }

    /// @notice Stop new orders from a distributor. Existing debt can still be repaid.
    function revokeDistributor(address distributor) external onlySupplier {
        Account storage acct = _accounts[distributor];
        if (!acct.exists) revert UnknownDistributor();
        acct.active = false;
        emit DistributorRevoked(distributor);
    }

    function setUnitPrice(uint64 newUnitPrice) external onlySupplier {
        _setUnitPrice(newUnitPrice);
    }

    function setPaymentTermDays(uint32 newPaymentTermDays) external onlySupplier {
        paymentTermDays = newPaymentTermDays;
        emit PaymentTermSet(newPaymentTermDays);
    }

    /// @notice Let one lender decrypt the total owed to the supplier. Pass address(0) to remove.
    /// @dev The lender keeps access to totals it was already granted; new totals go only to the new lender.
    function setLender(address newLender) external onlySupplier {
        lender = newLender;
        if (newLender != address(0)) FHE.allow(_totalOutstanding, newLender);
        emit LenderSet(newLender);
    }

    // ------------------------------------------------------------- distributor

    /// @notice Order goods on credit. The quantity is encrypted in the distributor's browser.
    /// @return orderId Index of the new order. Read `orderOf(orderId).accepted` to see the result.
    function placeOrder(externalEuint64 encQuantity, bytes calldata inputProof) external returns (uint256 orderId) {
        Account storage acct = _accounts[msg.sender];
        if (!acct.active) revert NotActiveDistributor();

        euint64 qty = FHE.fromExternal(encQuantity, inputProof);

        // Discounted unit price: unitPrice * (BPS - discount) / BPS.
        // The discount is at most MAX_DISCOUNT_BPS, so (BPS - discount) never underflows,
        // and unitPrice * BPS < 2^63 (checked in _setUnitPrice), so the product never overflows.
        euint64 unitNet = FHE.div(FHE.mul(FHE.sub(BPS, acct.discountBps), unitPrice), BPS);

        // Value of the order. qty <= MAX_QTY_PER_ORDER is checked below, and
        // unitPrice * MAX_QTY_PER_ORDER < 2^63, so an accepted order never overflows.
        // A larger qty may wrap here, but such an order is never accepted.
        euint64 owed = FHE.mul(qty, unitNet);

        // outstanding <= MAX_CREDIT_LIMIT and owed < 2^63 when qty is in range, so no wrap.
        ebool qtyOk = FHE.le(qty, MAX_QTY_PER_ORDER);
        ebool withinLimit = FHE.le(FHE.add(acct.outstanding, owed), acct.creditLimit);
        ebool accepted = FHE.and(FHE.and(qtyOk, withinLimit), FHE.not(acct.frozen));

        euint64 zero = FHE.asEuint64(0);
        euint64 acceptedAmount = FHE.select(accepted, owed, zero);
        euint64 acceptedQty = FHE.select(accepted, qty, zero);

        acct.outstanding = FHE.add(acct.outstanding, acceptedAmount);
        _allowAccount(acct.outstanding, msg.sender);
        _addToTotal(acceptedAmount);

        uint64 dueAt = uint64(block.timestamp) + uint64(paymentTermDays) * 1 days;
        orderId = _orders.length;
        _orders.push(
            Order({
                distributor: msg.sender,
                placedAt: uint64(block.timestamp),
                dueAt: dueAt,
                unitPrice: unitPrice,
                accepted: accepted,
                quantity: acceptedQty,
                amount: acceptedAmount,
                settled: false,
                paidOnTime: ebool.wrap(0),
                collected: euint64.wrap(0)
            })
        );
        _allowAccount(accepted, msg.sender);
        _allowAccount(acceptedQty, msg.sender);
        _allowAccount(acceptedAmount, msg.sender);

        emit OrderPlaced(orderId, msg.sender, dueAt);
    }

    /// @notice Repay debt in the confidential stablecoin, straight to the supplier.
    /// @dev The distributor must first call `token.setOperator(address(this), until)`.
    /// Pays at most what is owed. If the wallet holds too little, nothing moves and the
    /// debt is unchanged; the result is in `lastRepaymentOf(distributor)`.
    function repay(externalEuint64 encAmount, bytes calldata inputProof) external {
        Account storage acct = _accounts[msg.sender];
        if (!acct.exists) revert UnknownDistributor();
        if (!token.isOperator(msg.sender, address(this))) revert RepaymentNotAuthorized();

        euint64 amount = FHE.min(FHE.fromExternal(encAmount, inputProof), acct.outstanding);
        FHE.allowTransient(amount, address(token));
        euint64 paid = token.confidentialTransferFrom(msg.sender, supplier, amount);

        // paid <= amount <= outstanding, so this never underflows.
        acct.outstanding = FHE.sub(acct.outstanding, paid);
        _allowAccount(acct.outstanding, msg.sender);

        _totalOutstanding = FHE.sub(_totalOutstanding, paid);
        _allowTotal();

        _lastRepayment[msg.sender] = paid;
        _allowAccount(paid, msg.sender);

        // Clearing the whole debt lifts a freeze from a late settlement.
        acct.frozen = FHE.and(acct.frozen, FHE.ne(acct.outstanding, 0));
        _allowAccount(acct.frozen, msg.sender);

        emit Repaid(msg.sender);
    }

    // -------------------------------------------------------------- automation

    /// @notice Collect a due order. Anyone may call it once, after the order's due date
    /// (the supplier's button or a keeper bot). Never reverts on an encrypted condition.
    /// @dev Collects up to the order's value from what the distributor still owes, so earlier
    /// repayments count, and never more than is owed. Without an operator approval nothing
    /// moves and the settlement counts as late.
    function settle(uint256 orderId) external {
        if (orderId >= _orders.length) revert OrderDoesNotExist();
        Order storage order = _orders[orderId];
        if (order.settled) revert AlreadySettled();
        if (block.timestamp < order.dueAt) revert NotDueYet();
        order.settled = true;

        address distributor = order.distributor;
        Account storage acct = _accounts[distributor];

        euint64 due = FHE.min(order.amount, acct.outstanding);
        euint64 paid = _collect(distributor, due);

        ebool paidInFull = FHE.eq(paid, due);
        ebool onTime = FHE.and(order.accepted, paidInFull);
        ebool late = FHE.and(order.accepted, FHE.not(paidInFull));

        // paid <= due <= outstanding, so neither subtraction underflows.
        acct.outstanding = FHE.sub(acct.outstanding, paid);
        _allowAccount(acct.outstanding, distributor);
        _totalOutstanding = FHE.sub(_totalOutstanding, paid);
        _allowTotal();

        _applyOutcome(acct, distributor, onTime, late);

        order.paidOnTime = onTime;
        order.collected = paid;
        _allowAccount(onTime, distributor);
        _allowAccount(paid, distributor);

        emit Settled(orderId, distributor);
    }

    /// @notice Let a bank, another supplier or anyone the distributor picks read its credit
    /// record (on-time and late counts). Up to MAX_RECORD_VIEWERS viewers.
    function shareCreditRecord(address viewer) external {
        Account storage acct = _accounts[msg.sender];
        if (!acct.exists) revert UnknownDistributor();
        if (viewer == address(0)) revert InvalidAddress();
        address[] storage viewers = _recordViewers[msg.sender];
        for (uint256 i; i < viewers.length; ++i) {
            if (viewers[i] == viewer) return;
        }
        if (viewers.length >= MAX_RECORD_VIEWERS) revert TooManyViewers();
        viewers.push(viewer);
        FHE.allow(acct.onTimeCount, viewer);
        FHE.allow(acct.lateCount, viewer);
        emit RecordShared(msg.sender, viewer);
    }

    // ------------------------------------------------------------------- views

    /// @notice Encrypted handles for a distributor's terms and debt. Only the supplier and
    /// that distributor can decrypt them.
    function accountOf(
        address distributor
    )
        external
        view
        returns (bool active, euint64 creditLimit, euint64 discountBps, euint64 outstanding)
    {
        Account storage acct = _accounts[distributor];
        return (acct.active, acct.creditLimit, acct.discountBps, acct.outstanding);
    }

    /// @notice Encrypted credit record: frozen flag, on-time and late settlement counts, and
    /// who the distributor has shared the counts with.
    function creditRecordOf(
        address distributor
    ) external view returns (ebool frozen, euint64 onTimeCount, euint64 lateCount, address[] memory viewers) {
        Account storage acct = _accounts[distributor];
        return (acct.frozen, acct.onTimeCount, acct.lateCount, _recordViewers[distributor]);
    }

    function orderOf(uint256 orderId) external view returns (Order memory) {
        if (orderId >= _orders.length) revert OrderDoesNotExist();
        return _orders[orderId];
    }

    function orderCount() external view returns (uint256) {
        return _orders.length;
    }

    function lastRepaymentOf(address distributor) external view returns (euint64) {
        return _lastRepayment[distributor];
    }

    /// @notice Total owed across all distributors. Supplier and lender only.
    function totalOutstanding() external view returns (euint64) {
        return _totalOutstanding;
    }

    function distributors() external view returns (address[] memory) {
        return _distributors;
    }

    // ---------------------------------------------------------------- internal

    function _setUnitPrice(uint64 newUnitPrice) private {
        // unitPrice * BPS and unitPrice * MAX_QTY_PER_ORDER must both stay below 2^63.
        if (newUnitPrice == 0 || newUnitPrice > (uint64(1) << 63) / MAX_QTY_PER_ORDER) {
            revert PriceOutOfRange();
        }
        unitPrice = newUnitPrice;
        emit UnitPriceSet(newUnitPrice);
    }

    function _collect(address distributor, euint64 due) private returns (euint64) {
        if (!token.isOperator(distributor, address(this))) return FHE.asEuint64(0);
        FHE.allowTransient(due, address(token));
        return token.confidentialTransferFrom(distributor, supplier, due);
    }

    function _applyOutcome(Account storage acct, address distributor, ebool onTime, ebool late) private {
        euint64 one = FHE.asEuint64(1);
        euint64 zero = FHE.asEuint64(0);
        acct.onTimeCount = FHE.add(acct.onTimeCount, FHE.select(onTime, one, zero));
        acct.lateCount = FHE.add(acct.lateCount, FHE.select(late, one, zero));

        // Divide first so nothing overflows: limit <= 2^60, so limit + limit / 10 stays below 2^64.
        euint64 grown = FHE.min(FHE.add(acct.creditLimit, FHE.div(acct.creditLimit, BPS / GROWTH_BPS)), MAX_CREDIT_LIMIT);
        acct.creditLimit = FHE.select(onTime, grown, acct.creditLimit);
        acct.frozen = FHE.or(acct.frozen, late);

        _allowAccount(acct.creditLimit, distributor);
        _allowAccount(acct.frozen, distributor);
        _allowRecord(acct, distributor);
    }

    /// @dev Counts are readable by this contract, the supplier, the distributor and its chosen viewers.
    function _allowRecord(Account storage acct, address distributor) private {
        _allowAccount(acct.onTimeCount, distributor);
        _allowAccount(acct.lateCount, distributor);
        address[] storage viewers = _recordViewers[distributor];
        for (uint256 i; i < viewers.length; ++i) {
            FHE.allow(acct.onTimeCount, viewers[i]);
            FHE.allow(acct.lateCount, viewers[i]);
        }
    }

    function _addToTotal(euint64 amount) private {
        _totalOutstanding = FHE.add(_totalOutstanding, amount);
        _allowTotal();
    }

    function _allowTotal() private {
        FHE.allowThis(_totalOutstanding);
        FHE.allow(_totalOutstanding, supplier);
        if (lender != address(0)) FHE.allow(_totalOutstanding, lender);
    }

    /// @dev Readable by this contract, the supplier and the one distributor, nobody else.
    function _allowAccount(euint64 value, address distributor) private {
        FHE.allowThis(value);
        FHE.allow(value, supplier);
        FHE.allow(value, distributor);
    }

    function _allowAccount(ebool value, address distributor) private {
        FHE.allowThis(value);
        FHE.allow(value, supplier);
        FHE.allow(value, distributor);
    }
}
