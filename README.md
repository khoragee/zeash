# Zeash

**Private trade credit between a supplier and its distributors, on BNB Chain.**

A supplier gives each distributor its own credit limit and discount. Distributors order goods on credit and repay in a
confidential stablecoin. Every limit, discount, order and balance is encrypted with the Zama Protocol (fully homomorphic
encryption), so no distributor can see another's deal, and nobody watching the chain can either.

Built for the BNB Chain Privacy Hackathon, Zama track (Confidential Onchain Finance), on BNB Smart Chain testnet
(chain 97).

> Status (27 Dec 2026): v1 ran end to end on BSC testnet (`0xECe9Af5fB21d3507D7CaCb324896Bbe6223bf7fC`): private terms set, an order placed and decrypted by the two parties only. v2 adds automatic collection, credit that grows, late freezes and a shareable credit record.

## Deployed (BSC testnet)

- **v2 ledger (current):** [`0xE960Cf4234c6A099779551A172c36F21B3A8a7EE`](https://testnet.bscscan.com/address/0xE960Cf4234c6A099779551A172c36F21B3A8a7EE)

## Live run (v2, BSC testnet, 27–28 Dec 2026)

One distributor, 500 cUSDC limit, 10% private discount, payment term set to 0 days for the demo:

1. Order #0: 100 bags, accepted at 180.00. Collected with no cUSDC in the wallet: **late**, account **frozen**.
2. Order #1 while frozen: **not accepted**, value 0.
3. Distributor repaid 180.00: debt 0, **freeze lifted**.
4. Order #2: 100 bags, accepted. Collected in full: **paid on time**, credit limit grew **500 → 550**.
5. Final record (decrypted by supplier and distributor only): on time 1, late 1, owes 0, open.

Everything above was encrypted on-chain; the public view showed only ciphertext handles.

## Live run (v1, BSC testnet)

- Ledger: [`0xECe9Af5fB21d3507D7CaCb324896Bbe6223bf7fC`](https://testnet.bscscan.com/address/0xECe9Af5fB21d3507D7CaCb324896Bbe6223bf7fC)
- A distributor's private order: [`0x5057…a666`](https://testnet.bscscan.com/tx/0x505730c6048dce7cb455368d6c2d0b3e74959934b5c5a8451fd782d62932a666).
  The transaction is public; its quantity, value and result are encrypted handles. The supplier and that distributor
  decrypted it in the dashboard as 100 bags, 180.00 cUSDC, accepted (10% private discount on a 2.00 list price).

## Why it needs confidentiality

Goods in Nigeria move on credit: distributors and retailers lean on supplier credit, rebates and volume incentives. If
those terms sat on a public ledger, every distributor could read every other distributor's discount and limit, and all
of them would demand the best one. On a public chain this product cannot exist. With Zama, it can.

## What stays encrypted, and who can decrypt it

| Data                                | Encrypted | Who can decrypt                              |
| ----------------------------------- | --------- | -------------------------------------------- |
| Credit limit per distributor        | Yes       | Supplier, that distributor                   |
| Discount per distributor            | Yes       | Supplier, that distributor                   |
| Amount owed per distributor         | Yes       | Supplier, that distributor                   |
| Order quantity and value            | Yes       | Supplier, that distributor                   |
| Order result (accepted or not)      | Yes       | Supplier, that distributor                   |
| Amount of each repayment            | Yes       | Supplier, that distributor                   |
| Total owed across all distributors  | Yes       | Supplier, one optional lender                |
| Unit price, payment term, due dates | No        | Public                                       |
| Addresses, timing, number of orders | No        | Public (Zama hides amounts, not who or when) |

Design rules:

- **No leaking reverts.** An order over the limit is recorded as "not accepted" with value 0. The transaction still
  succeeds, so its status reveals nothing about the limit.
- **A distributor may know its own terms.** Unlike hidden spending caps for AI agents, there is nothing to probe: the
  secret is kept from rival distributors and the public, not from the distributor itself.
- **Lender sees the book, not the customers.** A lender can decrypt the total owed to the supplier, never any single
  distributor's limit or debt.
- **Least access.** Each value is shared with exactly the addresses in the table above (`FHE.allow`), nothing is publicly
  decryptable.

## How it works

`contracts/ZeashLedger.sol`

| Function                                              | Who         | What it does                                                                                      |
| ----------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------- |
| `setTerms(distributor, encLimit, encDiscount, proof)` | Supplier    | Sets a private credit limit and discount (capped at 50%).                                         |
| `placeOrder(encQty, proof)`                           | Distributor | Prices the order with the private discount and accepts it only if it fits within the limit.       |
| `repay(encAmount, proof)`                             | Distributor | Pays the supplier in cUSDC, never more than is owed. Pays nothing if the wallet holds too little. |
| `setLender(lender)`                                   | Supplier    | Lets one lender decrypt the total owed.                                                           |
| `revokeDistributor(distributor)`                      | Supplier    | Stops new orders. Existing debt can still be repaid.                                              |

Order pricing, all on ciphertext:

```
unitNet  = unitPrice * (10000 - discountBps) / 10000
owed     = qty * unitNet
accepted = qty <= MAX_QTY_PER_ORDER  AND  outstanding + owed <= creditLimit
added    = accepted ? owed : 0
```

Overflow is ruled out by bounds checked in the contract: the unit price is limited so that `unitPrice * 10000` and
`unitPrice * MAX_QTY_PER_ORDER` stay below 2^63, discounts are capped at 50%, and credit limits at 2^60.

FHE cost (measured in tests): `placeOrder` about 2.75M HCU total and 2.42M in depth; `settle` about 2.78M total and
1.08M in depth, against Zama's default limits of 20M and 5M per transaction.

### Automatic collection

Anyone can call `settle(orderId)` after an order's due date, so collection can run on a schedule:

```bash
npx hardhat run --network bscTestnet scripts/settle-due.ts   # settles every due, unsettled order
```

The distributor approves the ledger once (`setOperator`). Settlement never reverts on an encrypted condition: without
approval or funds nothing moves and the order counts as late. For a live demo, set the payment term to 0 days so orders
are due immediately.

## Run it

Requires Node 22.23 or later.

```bash
npm install
npm test          # 22 tests, runs FHE in local mock mode
npm run compile
```

The compiler is the solc-js build from npm (`solc@0.8.27`), so no download from `binaries.soliditylang.org` is needed.

### Deploy to BNB Smart Chain testnet

Use a fresh testnet-only wallet. Never use a wallet that holds real funds.

1. Get test BNB for gas from the BNB Chain testnet faucet.
2. Set the two values Hardhat reads (environment variables, or `npx hardhat keystore set <NAME>`):

   ```bash
   export BSC_TESTNET_RPC_URL="https://bsc-testnet-dataseed.bnbchain.org"
   export BSC_TESTNET_PRIVATE_KEY="0x..."   # testnet-only wallet
   ```

3. Deploy against Zama's official cUSDCMock (`0xbD875FBC6048461f703691793049Da082CeF9e78`):

   ```bash
   npm run deploy:bscTestnet
   ```

   This deploys under the Ignition deployment id `zeash-v2`. Put the printed address in `frontend/.env.local` as
   `VITE_ZEASH_LEDGER=0x...`.

   Parameters (token, unit price, payment term) are in `ignition/parameters/bscTestnet.json`.

Distributors need cUSDC to repay: wrap test USDC into cUSDCMock, then call
`cUSDCMock.setOperator(<ZeashLedger address>, <expiry>)` once before `repay`.

## Dashboard

`frontend/` is a Vite + React app with four views: what the chain shows (public), supplier, distributor and lender.
Inputs are encrypted in the browser and values are decrypted with the Zama SDK (`@fhevm/sdk`, BSC testnet preset).
One wallet signature per session unlocks decryption for that wallet.

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in frontend/dist
```

Deploy on Vercel: import the repo, set **Root Directory** to `frontend`, keep the Vite defaults. Optional environment
variables: `VITE_ZEASH_LEDGER` (ledger address) and `VITE_BSC_TESTNET_RPC` (RPC URL).

## Tests

`test/ZeashLedger.ts` checks that:

- terms are readable by the supplier and that distributor only, not by other distributors or outsiders
- two distributors get different prices for the same order and cannot read each other's
- an over-limit order is recorded as not accepted, with value 0, without reverting
- an oversized quantity is rejected instead of wrapping around
- repayment goes straight to the supplier, is capped at the debt, and moves nothing if the wallet is short
- repayment frees credit for new orders
- a lender can read the total but no single distributor's terms or debt
- revocation blocks orders but not repayment
- supplier-only functions and the operator check are enforced
- `placeOrder` and `settle` stay inside the FHE per-transaction budget
- settle is refused before the due date and runs once per order
- a fully paid settlement counts on time and grows the limit by 10%
- a short settlement counts late and freezes new orders; clearing the debt lifts the freeze
- missing operator approval counts as late without reverting
- an early voluntary repayment counts as on time, and is never collected twice
- settling a rejected order changes nothing
- the credit record is readable only by chosen viewers (at most 5), never the terms

`contracts/mocks/ConfidentialTokenMock.sol` stands in for cUSDCMock in tests only.

## Known limits

- **Testnet only and unaudited.** Zama's BNB Chain mainnet is planned for Q1 2027.
- **Public metadata.** Addresses, timing and the number of orders are visible. Goods leaving the warehouse are visible
  offline.
- **Order results are revealed by delivery.** The distributor and supplier see whether an order was accepted, and the
  physical dispatch follows from it.
- **Total owed has headroom for about 16 distributors at the maximum limit** before the encrypted total could wrap. Real
  limits are far below the maximum, but a production version should cap the number of distributors or the sum of limits.
- **Not yet run against the live cUSDCMock.** Tests use a mock with the same calls; the first testnet run is next.
- **Trust.** Confidentiality depends on Zama's coprocessors, KMS and relayer.

## Business model (assumption, not tested with customers yet)

The supplier pays, since it gets private terms and better repayment tracking:

- a small fee on each repayment
- a monthly plan for suppliers with many distributors
- a referral fee when a lender finances a supplier through the total-only view

Next: move to mainnet when Zama does, pilot with one supplier, add naira on- and off-ramps.

## License

BSD-3-Clause-Clear, inherited from Zama's fhevm-hardhat-template (see `LICENSE`).
