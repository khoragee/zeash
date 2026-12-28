// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @notice TEST ONLY. A minimal ERC-7984-style token that behaves like Zama's cUSDCMock for the
/// calls ZeashLedger makes: open minting, time-limited operators, and a transferFrom that
/// moves 0 (without reverting) when the sender holds too little.
contract ConfidentialTokenMock is ZamaMultiChainConfig {
    mapping(address => euint64) private _balances;
    mapping(address holder => mapping(address spender => uint48)) private _operators;

    event OperatorSet(address indexed holder, address indexed operator, uint48 until);

    error NotOperator();
    error NoAccessToAmount();

    function mint(address to, uint64 amount) external {
        euint64 newBalance = FHE.add(_balanceOrZero(to), FHE.asEuint64(amount));
        _setBalance(to, newBalance);
    }

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    function setOperator(address operator, uint48 until) external {
        _operators[msg.sender][operator] = until;
        emit OperatorSet(msg.sender, operator, until);
    }

    function isOperator(address holder, address spender) public view returns (bool) {
        return holder == spender || block.timestamp <= _operators[holder][spender];
    }

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64 transferred) {
        if (!isOperator(from, msg.sender)) revert NotOperator();
        if (!FHE.isAllowed(amount, msg.sender)) revert NoAccessToAmount();

        euint64 fromBalance = _balanceOrZero(from);
        ebool enough = FHE.le(amount, fromBalance);
        transferred = FHE.select(enough, amount, FHE.asEuint64(0));

        _setBalance(from, FHE.sub(fromBalance, transferred));
        _setBalance(to, FHE.add(_balanceOrZero(to), transferred));

        FHE.allowThis(transferred);
        FHE.allow(transferred, from);
        FHE.allow(transferred, to);
        FHE.allowTransient(transferred, msg.sender);
    }

    function _balanceOrZero(address account) private returns (euint64) {
        euint64 bal = _balances[account];
        return FHE.isInitialized(bal) ? bal : FHE.asEuint64(0);
    }

    function _setBalance(address account, euint64 value) private {
        _balances[account] = value;
        FHE.allowThis(value);
        FHE.allow(value, account);
    }
}
