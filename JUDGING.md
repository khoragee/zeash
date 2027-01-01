# Zeash: judging guide

Everything a judge needs, in one page, with a link to the proof for each claim.

- **Try it without a wallet (2 minutes):** https://zeashcredit.vercel.app/#trial
- **Live dApp (BSC testnet, MetaMask):** https://zeashcredit.vercel.app
- **Contract (v2):** [`0xE960Cf4234c6A099779551A172c36F21B3A8a7EE`](https://testnet.bscscan.com/address/0xE960Cf4234c6A099779551A172c36F21B3A8a7EE)
- **Code:** `contracts/ZeashLedger.sol` · tests `test/ZeashLedger.ts` · dashboard `frontend/`

> MetaMask may show a "flagged as unsafe" warning on the live site. It's a false positive from its scanner on a new
> `vercel.app` domain; a review request has been filed with Blockaid. The trial link needs no wallet at all.

## 2-minute test

1. Open the trial link. You are **Bisi Ventures**, a distributor.
2. Press **Reveal** on **Ade Stores'** row. You get **Permission denied**: a rival can't read another distributor's deal.
3. Press **Reveal** on your own row: your limit and discount unseal.
4. Switch to **Ade Stores**, tick **Automatic payments**, press **Skip 31 days**, then **Reveal**. The order is
   **Paid on time** and the credit limit has grown **500 → 550** automatically.
5. Switch to **Outsider** and try any Reveal. Everything stays sealed.

The trial runs the contract's rules in the browser on sample data. The live section of the dashboard runs the same flow
on-chain with Zama FHE.

## 1. Real problem and use case

- In Nigerian FMCG distribution, goods move on supplier credit: each distributor gets its own limit, discount and
  payment terms.
- If those terms were on a public ledger, every distributor would see every rival's discount and demand the best one,
  so the product can't exist on a public chain. Zama makes it possible.
- The design case is a sachet water factory in Agbor, Delta State, that sells to distributors on 30-day credit.
- Customer validation: trader survey around Agbor. _Results to be added here._

## 2. Confidentiality design (what Zama hides, and from whom)

| Data                                  | Encrypted | Who can decrypt              |
| ------------------------------------- | --------- | ---------------------------- |
| Credit limit, discount, amount owed   | Yes       | Supplier, that distributor   |
| Order quantity, value, result         | Yes       | Supplier, that distributor   |
| Repayment amounts, on-time/late count | Yes       | Supplier, that distributor   |
| Frozen status                         | Yes       | Supplier, that distributor   |
| Credit record (on-time/late counts)   | Yes       | Up to 5 viewers it chooses   |
| Total owed across all distributors    | Yes       | Supplier, one optional lender|
| Unit price, term, due dates, addresses| No        | Public                       |

Design choices:

- **No leaking reverts.** An over-limit or frozen order still succeeds and records "not accepted" with value 0, so a
  transaction's status never reveals a limit.
- **Least access.** Every handle is granted with `FHE.allow` to exactly the addresses above. Nothing is publicly
  decryptable.
- **Overflow ruled out.** Unit price, quantity, discount (≤ 50%) and limits (≤ 2^60) are bounded so encrypted
  arithmetic can't wrap. Limit growth divides before multiplying.
- **Honest about limits.** Zama hides amounts, not who or when: addresses, timing and order count are public.

## 3. It works end to end on BSC testnet

v2 live run, 27–28 Dec 2026 (one distributor, 500 cUSDC limit, 10% private discount, term set to 0 days for the demo):

1. Order #0: 100 bags, accepted at 180.00 cUSDC. Collected with no cUSDC in the wallet → **late**, account **frozen**.
2. Order #1 while frozen → **not accepted**, value 0, transaction still succeeded.
3. Repaid 180.00 → debt 0, **freeze lifted**.
4. Order #2 → accepted, collected in full → **paid on time**, limit **500 → 550**.
5. Final record, decrypted by supplier and distributor only: on time 1, late 1, owes 0, open.

v1 run: a private order, [`0x5057…a666`](https://testnet.bscscan.com/tx/0x505730c6048dce7cb455368d6c2d0b3e74959934b5c5a8451fd782d62932a666).
The transaction is public; its quantity, value and result are ciphertext handles.

Repayments use Zama's official **cUSDCMock** (ERC-7984) on BSC testnet,
`0xbD875FBC6048461f703691793049Da082CeF9e78`.

## 4. Automation

- **Auto-collection:** anyone (or the keeper script `scripts/settle-due.ts`) calls `settle(orderId)` after the due
  date. It pulls what's due from the distributor's approved cUSDC.
- **Credit grows:** paid on time → limit +10%, encrypted.
- **Late freeze:** short or missing payment → new orders freeze until the debt is cleared.
- **Portable credit record:** a distributor can share only its on-time/late counts with up to 5 viewers (for example a
  bank), never its terms.

## 5. Tests and FHE cost

- **22/22 tests pass** (`npm test`, Zama mock mode). They cover: rivals and outsiders can't decrypt, over-limit orders
  record 0 without reverting, repayment caps, lender sees only the total, settlement timing, growth, freezes, missing
  approval, and record sharing.
- **HCU per transaction** (limit 20M total / 5M depth):
  - `placeOrder`: about 2.75M total, 2.42M depth
  - `settle`: about 2.78M total, 1.08M depth

## 6. User experience

- Four views of one ledger: public, supplier, distributor, lender.
- Inputs are encrypted in the browser; one signature per session unlocks decryption.
- Errors are in plain words, not raw reverts.
- **No-wallet trial** so anyone can see the privacy model in 2 minutes.

## 7. Path to mainnet and business

- Zama's BNB Chain mainnet is planned for Q1 2027; Zeash moves when it does.
- Pilot: one supplier and its distributors around Agbor.
- Revenue (assumption, not yet tested): a small fee on collected repayments, a monthly plan for larger suppliers, and a
  referral fee when a lender finances a supplier through the total-only view.
- Needed for real use: naira on- and off-ramps, a phone-first UI, an audit.

## Known limits

Testnet only and unaudited · public metadata (addresses, timing, order count) · the encrypted total has headroom for
about 16 distributors at the maximum limit · confidentiality depends on Zama's coprocessors, KMS and relayer.
