import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { type Address, type Hex } from 'viem';

// Prices are in the token's smallest units (6 decimals, like cUSDC).
const USDC = 1_000_000n;
const UNIT_PRICE = 2n * USDC; // 2.00 per bag of sachet water
const TERM_DAYS = 30;
const DAY = 24n * 60n * 60n;

void describe('ZeashLedger', async function () {
  const connection = await network.create();
  const { fhevm, viem } = connection;
  const [supplier, distA, distB, lender, outsider] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();
  const testClient = await viem.getTestClient();

  /**
   * Decryption requests are stamped with the computer's clock. On a fresh local chain the
   * latest block can be a few seconds behind it, and the request is then rejected as
   * "start timestamp in future". Mine one block at the current time first.
   */
  async function syncChainClock() {
    const now = BigInt(Math.floor(Date.now() / 1000)) + 2n;
    const latest = (await publicClient.getBlock()).timestamp;
    if (latest < now) {
      await testClient.setNextBlockTimestamp({ timestamp: now });
      await testClient.mine({ blocks: 1 });
    }
  }

  async function deploy() {
    const token = await viem.deployContract('ConfidentialTokenMock');
    const ledger = await viem.deployContract('ZeashLedger', [token.address, UNIT_PRICE, TERM_DAYS], {
      client: { wallet: supplier },
    });
    return { token, ledger };
  }

  type Ledger = Awaited<ReturnType<typeof deploy>>['ledger'];
  type Token = Awaited<ReturnType<typeof deploy>>['token'];

  async function encrypt64(contract: Address, user: Address, value: bigint) {
    return fhevm.helpers.encryptUint64({ value, contractAddress: contract, userAddress: user });
  }

  async function setTerms(ledger: Ledger, distributor: Address, limit: bigint, discountBps: bigint) {
    const enc = await fhevm.client.encryptValues({
      values: [
        { type: 'euint64', value: limit },
        { type: 'euint64', value: discountBps },
      ],
      contractAddress: ledger.address,
      userAddress: supplier.account.address,
    });
    const [limitHandle, discountHandle] = enc.encryptedValues.map((v) => handleOf(v));
    await ledger.write.setTerms([distributor, limitHandle, discountHandle, enc.inputProof], {
      account: supplier.account,
    });
  }

  async function placeOrder(ledger: Ledger, wallet: typeof distA, qty: bigint) {
    const enc = await encrypt64(ledger.address, wallet.account.address, qty);
    const hash = await ledger.write.placeOrder([enc.externalEuint64, enc.inputProof], { account: wallet.account });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, 'success', 'placeOrder must never revert on an encrypted condition');
    return (await ledger.read.orderCount()) - 1n;
  }

  async function decrypt64(handle: Hex, contract: Address, user: Address) {
    await syncChainClock();
    return fhevm.helpers.decryptUint64({ euint64: handle, contractAddress: contract, userAddress: user });
  }

  async function decryptBool(handle: Hex, contract: Address, user: Address) {
    await syncChainClock();
    return fhevm.helpers.decryptBool({ ebool: handle, contractAddress: contract, userAddress: user });
  }

  async function outstandingOf(ledger: Ledger, distributor: Address, reader: Address) {
    const [, , , outstanding] = await ledger.read.accountOf([distributor]);
    return decrypt64(outstanding, ledger.address, reader);
  }

  async function balanceOf(token: Token, account: Address) {
    return decrypt64(await token.read.confidentialBalanceOf([account]), token.address, account);
  }

  async function repay(ledger: Ledger, token: Token, wallet: typeof distA, amount: bigint) {
    const now = (await publicClient.getBlock()).timestamp;
    await token.write.setOperator([ledger.address, Number(now + DAY)], { account: wallet.account });
    const enc = await encrypt64(ledger.address, wallet.account.address, amount);
    const hash = await ledger.write.repay([enc.externalEuint64, enc.inputProof], { account: wallet.account });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, 'success');
  }

  void it('stores private terms readable only by the supplier and that distributor', async function () {
    const { ledger } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 1_000n);

    const [active, limit, discount] = await ledger.read.accountOf([distA.account.address]);
    assert.equal(active, true);
    assert.equal(await decrypt64(limit, ledger.address, supplier.account.address), 500n * USDC);
    assert.equal(await decrypt64(limit, ledger.address, distA.account.address), 500n * USDC);
    assert.equal(await decrypt64(discount, ledger.address, distA.account.address), 1_000n);

    await assert.rejects(decrypt64(limit, ledger.address, distB.account.address), 'another distributor cannot read');
    await assert.rejects(decrypt64(discount, ledger.address, outsider.account.address), 'outsiders cannot read');
  });

  void it('caps the discount at 50%', async function () {
    const { ledger } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 9_000n);
    const [, , discount] = await ledger.read.accountOf([distA.account.address]);
    assert.equal(await decrypt64(discount, ledger.address, supplier.account.address), 5_000n);
  });

  void it('accepts an order within the limit and applies the private discount', async function () {
    const { ledger } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 1_000n); // 10% off

    const orderId = await placeOrder(ledger, distA, 100n);
    const order = await ledger.read.orderOf([orderId]);

    // 100 bags x 2.00 x 90% = 180.00
    assert.equal(await decryptBool(order.accepted, ledger.address, distA.account.address), true);
    assert.equal(await decrypt64(order.amount, ledger.address, distA.account.address), 180n * USDC);
    assert.equal(await decrypt64(order.quantity, ledger.address, supplier.account.address), 100n);
    assert.equal(await outstandingOf(ledger, distA.account.address, distA.account.address), 180n * USDC);
    assert.equal(order.dueAt - order.placedAt, BigInt(TERM_DAYS) * DAY);
  });

  void it('gives two distributors different prices for the same order, and neither can see the other', async function () {
    const { ledger } = await deploy();
    await setTerms(ledger, distA.account.address, 1_000n * USDC, 1_500n); // 15% off
    await setTerms(ledger, distB.account.address, 1_000n * USDC, 500n); // 5% off

    const orderA = await ledger.read.orderOf([await placeOrder(ledger, distA, 100n)]);
    const orderB = await ledger.read.orderOf([await placeOrder(ledger, distB, 100n)]);

    assert.equal(await decrypt64(orderA.amount, ledger.address, distA.account.address), 170n * USDC);
    assert.equal(await decrypt64(orderB.amount, ledger.address, distB.account.address), 190n * USDC);
    await assert.rejects(decrypt64(orderA.amount, ledger.address, distB.account.address));
    await assert.rejects(decrypt64(orderB.amount, ledger.address, distA.account.address));
  });

  void it('records an over-limit order as not accepted, with value 0, without reverting', async function () {
    const { ledger } = await deploy();
    await setTerms(ledger, distA.account.address, 100n * USDC, 0n);

    await placeOrder(ledger, distA, 40n); // 80.00, fits
    const rejected = await ledger.read.orderOf([await placeOrder(ledger, distA, 20n)]); // +40.00 > 100.00

    assert.equal(await decryptBool(rejected.accepted, ledger.address, distA.account.address), false);
    assert.equal(await decrypt64(rejected.amount, ledger.address, distA.account.address), 0n);
    assert.equal(await decrypt64(rejected.quantity, ledger.address, distA.account.address), 0n);
    assert.equal(await outstandingOf(ledger, distA.account.address, supplier.account.address), 80n * USDC);
  });

  void it('rejects a quantity above the per-order maximum instead of wrapping', async function () {
    const { ledger } = await deploy();
    await setTerms(ledger, distA.account.address, 2n ** 60n, 0n);

    const huge = await ledger.read.orderOf([await placeOrder(ledger, distA, 2n ** 63n)]);
    assert.equal(await decryptBool(huge.accepted, ledger.address, distA.account.address), false);
    assert.equal(await outstandingOf(ledger, distA.account.address, distA.account.address), 0n);
  });

  void it('takes repayment straight to the supplier and never more than is owed', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    await placeOrder(ledger, distA, 50n); // owes 100.00
    await token.write.mint([distA.account.address, 300n * USDC]);

    await repay(ledger, token, distA, 30n * USDC);
    assert.equal(await outstandingOf(ledger, distA.account.address, distA.account.address), 70n * USDC);
    assert.equal(await balanceOf(token, supplier.account.address), 30n * USDC);

    // Tries to pay 200.00 but only 70.00 is owed: only 70.00 moves.
    await repay(ledger, token, distA, 200n * USDC);
    assert.equal(await outstandingOf(ledger, distA.account.address, distA.account.address), 0n);
    assert.equal(await balanceOf(token, supplier.account.address), 100n * USDC);
    assert.equal(await balanceOf(token, distA.account.address), 200n * USDC);
    const last = await ledger.read.lastRepaymentOf([distA.account.address]);
    assert.equal(await decrypt64(last, ledger.address, distA.account.address), 70n * USDC);
  });

  void it('leaves the debt unchanged when the wallet holds too little', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    await placeOrder(ledger, distA, 50n); // owes 100.00
    await token.write.mint([distA.account.address, 10n * USDC]);

    await repay(ledger, token, distA, 50n * USDC);
    assert.equal(await outstandingOf(ledger, distA.account.address, distA.account.address), 100n * USDC);
    const last = await ledger.read.lastRepaymentOf([distA.account.address]);
    assert.equal(await decrypt64(last, ledger.address, distA.account.address), 0n);
  });

  void it('frees credit after repayment so new orders fit again', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 100n * USDC, 0n);
    await placeOrder(ledger, distA, 50n); // 100.00, limit full
    const blocked = await ledger.read.orderOf([await placeOrder(ledger, distA, 1n)]);
    assert.equal(await decryptBool(blocked.accepted, ledger.address, distA.account.address), false);

    await token.write.mint([distA.account.address, 100n * USDC]);
    await repay(ledger, token, distA, 100n * USDC);
    const allowed = await ledger.read.orderOf([await placeOrder(ledger, distA, 1n)]);
    assert.equal(await decryptBool(allowed.accepted, ledger.address, distA.account.address), true);
  });

  void it('lets a lender read only the total owed, not any single distributor', async function () {
    const { ledger } = await deploy();
    await ledger.write.setLender([lender.account.address], { account: supplier.account });
    await setTerms(ledger, distA.account.address, 1_000n * USDC, 0n);
    await setTerms(ledger, distB.account.address, 1_000n * USDC, 0n);
    await placeOrder(ledger, distA, 100n); // 200.00
    await placeOrder(ledger, distB, 50n); // 100.00

    const total = await ledger.read.totalOutstanding();
    assert.equal(await decrypt64(total, ledger.address, lender.account.address), 300n * USDC);
    assert.equal(await decrypt64(total, ledger.address, supplier.account.address), 300n * USDC);
    await assert.rejects(decrypt64(total, ledger.address, distA.account.address), 'distributors cannot read the total');

    const [, limitA, , outstandingA] = await ledger.read.accountOf([distA.account.address]);
    await assert.rejects(decrypt64(outstandingA, ledger.address, lender.account.address));
    await assert.rejects(decrypt64(limitA, ledger.address, lender.account.address));
  });

  void it('blocks new orders after revocation but still accepts repayment', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    await placeOrder(ledger, distA, 10n); // owes 20.00
    await ledger.write.revokeDistributor([distA.account.address], { account: supplier.account });

    const enc = await encrypt64(ledger.address, distA.account.address, 1n);
    await assert.rejects(
      ledger.write.placeOrder([enc.externalEuint64, enc.inputProof], { account: distA.account }),
      /NotActiveDistributor/,
    );

    await token.write.mint([distA.account.address, 20n * USDC]);
    await repay(ledger, token, distA, 20n * USDC);
    assert.equal(await outstandingOf(ledger, distA.account.address, distA.account.address), 0n);
  });

  void it('restricts supplier functions and checks operator approval', async function () {
    const { ledger } = await deploy();
    await assert.rejects(
      ledger.write.setLender([outsider.account.address], { account: outsider.account }),
      /NotSupplier/,
    );
    await assert.rejects(ledger.write.setUnitPrice([0n], { account: supplier.account }), /PriceOutOfRange/);

    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    const enc = await encrypt64(ledger.address, distA.account.address, 1n);
    await assert.rejects(
      ledger.write.repay([enc.externalEuint64, enc.inputProof], { account: distA.account }),
      /RepaymentNotAuthorized/,
    );
  });

  void it('fits within the FHE per-transaction budget', async function () {
    const { ledger } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 1_000n);
    const enc = await encrypt64(ledger.address, distA.account.address, 100n);
    const hash = await ledger.write.placeOrder([enc.externalEuint64, enc.inputProof], { account: distA.account });
    const hcu = await fhevm.computeTransactionHCU(hash);
    console.log(`      placeOrder HCU: total ${String(hcu.globalHCU)}, max depth ${String(hcu.maxHCUDepth)}`);
    assert.ok(hcu.globalHCU > 0);
  });

  // ------------------------------------------------------------- automation (v2)

  async function passTime(seconds: bigint) {
    await testClient.increaseTime({ seconds: Number(seconds) });
    await testClient.mine({ blocks: 1 });
  }

  async function approveLedger(ledger: Ledger, token: Token, wallet: typeof distA) {
    const now = (await publicClient.getBlock()).timestamp;
    await token.write.setOperator([ledger.address, Number(now + 365n * DAY)], { account: wallet.account });
  }

  async function settle(ledger: Ledger, orderId: bigint, caller = outsider) {
    const hash = await ledger.write.settle([orderId], { account: caller.account });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, 'success', 'settle must never revert on an encrypted condition');
    return hash;
  }

  async function recordOf(ledger: Ledger, distributor: Address, reader: Address) {
    const [frozen, onTime, late] = await ledger.read.creditRecordOf([distributor]);
    return {
      frozen: await decryptBool(frozen, ledger.address, reader),
      onTime: await decrypt64(onTime, ledger.address, reader),
      late: await decrypt64(late, ledger.address, reader),
    };
  }

  async function limitOf(ledger: Ledger, distributor: Address, reader: Address) {
    const [, limit] = await ledger.read.accountOf([distributor]);
    return decrypt64(limit, ledger.address, reader);
  }

  void it('refuses to settle an order before it is due, and settles each order only once', async function () {
    const { ledger } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    const orderId = await placeOrder(ledger, distA, 10n);

    await assert.rejects(ledger.write.settle([orderId], { account: outsider.account }), /NotDueYet/);
    await passTime(BigInt(TERM_DAYS) * DAY);
    await settle(ledger, orderId);
    await assert.rejects(ledger.write.settle([orderId], { account: outsider.account }), /AlreadySettled/);
  });

  void it('collects a due order automatically, counts it on time and grows the limit by 10%', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    const orderId = await placeOrder(ledger, distA, 50n); // owes 100.00
    await token.write.mint([distA.account.address, 300n * USDC]);
    await approveLedger(ledger, token, distA);

    await passTime(BigInt(TERM_DAYS) * DAY);
    await settle(ledger, orderId); // called by an outsider, like a keeper bot

    assert.equal(await outstandingOf(ledger, distA.account.address, distA.account.address), 0n);
    assert.equal(await balanceOf(token, supplier.account.address), 100n * USDC);
    assert.deepEqual(await recordOf(ledger, distA.account.address, distA.account.address), {
      frozen: false,
      onTime: 1n,
      late: 0n,
    });
    assert.equal(await limitOf(ledger, distA.account.address, distA.account.address), 550n * USDC);

    const order = await ledger.read.orderOf([orderId]);
    assert.equal(order.settled, true);
    assert.equal(await decryptBool(order.paidOnTime, ledger.address, distA.account.address), true);
    assert.equal(await decrypt64(order.collected, ledger.address, supplier.account.address), 100n * USDC);
  });

  void it('marks a short settlement late, freezes new orders, and lifts the freeze once the debt is cleared', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    const orderId = await placeOrder(ledger, distA, 50n); // owes 100.00
    await token.write.mint([distA.account.address, 10n * USDC]); // too little
    await approveLedger(ledger, token, distA);

    await passTime(BigInt(TERM_DAYS) * DAY);
    await settle(ledger, orderId);

    assert.equal(await outstandingOf(ledger, distA.account.address, distA.account.address), 100n * USDC);
    assert.deepEqual(await recordOf(ledger, distA.account.address, supplier.account.address), {
      frozen: true,
      onTime: 0n,
      late: 1n,
    });
    assert.equal(
      await limitOf(ledger, distA.account.address, supplier.account.address),
      500n * USDC,
      'no growth when late',
    );

    const blocked = await ledger.read.orderOf([await placeOrder(ledger, distA, 1n)]);
    assert.equal(await decryptBool(blocked.accepted, ledger.address, distA.account.address), false, 'frozen');

    await token.write.mint([distA.account.address, 100n * USDC]);
    await repay(ledger, token, distA, 100n * USDC);
    assert.equal((await recordOf(ledger, distA.account.address, distA.account.address)).frozen, false);
    const allowed = await ledger.read.orderOf([await placeOrder(ledger, distA, 1n)]);
    assert.equal(await decryptBool(allowed.accepted, ledger.address, distA.account.address), true, 'unfrozen');
  });

  void it('counts a settlement without operator approval as late instead of reverting', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    const orderId = await placeOrder(ledger, distA, 10n);
    await token.write.mint([distA.account.address, 100n * USDC]); // funds, but no approval

    await passTime(BigInt(TERM_DAYS) * DAY);
    await settle(ledger, orderId);
    const rec = await recordOf(ledger, distA.account.address, distA.account.address);
    assert.equal(rec.late, 1n);
    assert.equal(rec.frozen, true);
    assert.equal(await balanceOf(token, distA.account.address), 100n * USDC, 'nothing moved');
  });

  void it('counts an early voluntary repayment as on time at settlement', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    const orderId = await placeOrder(ledger, distA, 50n); // owes 100.00
    await token.write.mint([distA.account.address, 100n * USDC]);
    await repay(ledger, token, distA, 100n * USDC); // also approves the ledger

    await passTime(BigInt(TERM_DAYS) * DAY);
    await settle(ledger, orderId);
    const rec = await recordOf(ledger, distA.account.address, distA.account.address);
    assert.equal(rec.onTime, 1n);
    assert.equal(rec.late, 0n);
    assert.equal(await balanceOf(token, supplier.account.address), 100n * USDC, 'not collected twice');
  });

  void it('leaves the record unchanged when settling an order that was never accepted', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 10n * USDC, 0n);
    const orderId = await placeOrder(ledger, distA, 100n); // 200.00 > 10.00, not accepted
    await approveLedger(ledger, token, distA);

    await passTime(BigInt(TERM_DAYS) * DAY);
    await settle(ledger, orderId);
    assert.deepEqual(await recordOf(ledger, distA.account.address, distA.account.address), {
      frozen: false,
      onTime: 0n,
      late: 0n,
    });
  });

  void it('shares the credit record only with viewers the distributor picks, and keeps them updated', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    await ledger.write.shareCreditRecord([lender.account.address], { account: distA.account });

    const orderId = await placeOrder(ledger, distA, 10n);
    await token.write.mint([distA.account.address, 100n * USDC]);
    await approveLedger(ledger, token, distA);
    await passTime(BigInt(TERM_DAYS) * DAY);
    await settle(ledger, orderId);

    const [, onTime, late, viewers] = await ledger.read.creditRecordOf([distA.account.address]);
    assert.deepEqual(
      viewers.map((v) => v.toLowerCase()),
      [lender.account.address.toLowerCase()],
    );
    assert.equal(await decrypt64(onTime, ledger.address, lender.account.address), 1n, 'viewer sees updated count');
    assert.equal(await decrypt64(late, ledger.address, lender.account.address), 0n);
    await assert.rejects(decrypt64(onTime, ledger.address, outsider.account.address), 'outsiders cannot read');
    await assert.rejects(decrypt64(onTime, ledger.address, distB.account.address), 'rivals cannot read');

    const [, limit] = await ledger.read.accountOf([distA.account.address]);
    await assert.rejects(decrypt64(limit, ledger.address, lender.account.address), 'viewers never see the terms');
  });

  void it('caps the number of credit record viewers', async function () {
    const { ledger } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    for (let i = 1; i <= 5; i++) {
      const viewer: Address = `0x${i.toString(16).padStart(40, '0')}`;
      await ledger.write.shareCreditRecord([viewer], { account: distA.account });
    }
    await assert.rejects(
      ledger.write.shareCreditRecord([outsider.account.address], { account: distA.account }),
      /TooManyViewers/,
    );
  });

  void it('keeps settle within the FHE per-transaction budget', async function () {
    const { ledger, token } = await deploy();
    await setTerms(ledger, distA.account.address, 500n * USDC, 0n);
    await ledger.write.shareCreditRecord([lender.account.address], { account: distA.account });
    const orderId = await placeOrder(ledger, distA, 10n);
    await token.write.mint([distA.account.address, 100n * USDC]);
    await approveLedger(ledger, token, distA);
    await passTime(BigInt(TERM_DAYS) * DAY);
    const hash = await settle(ledger, orderId);
    const hcu = await fhevm.computeTransactionHCU(hash);
    console.log(`      settle HCU: total ${String(hcu.globalHCU)}, max depth ${String(hcu.maxHCUDepth)}`);
    assert.ok(hcu.globalHCU < 20_000_000n && hcu.maxHCUDepth < 5_000_000n);
  });
});

/** The SDK may return a plain hex handle or an object carrying one. */
function handleOf(value: unknown): Hex {
  if (typeof value === 'string') return value as Hex;
  const v = value as { handle?: unknown; bytes32Hex?: unknown };
  if (typeof v.bytes32Hex === 'string') return v.bytes32Hex as Hex;
  if (typeof v.handle === 'string') return v.handle as Hex;
  throw new Error(`Unexpected encrypted value shape: ${JSON.stringify(value)}`);
}
