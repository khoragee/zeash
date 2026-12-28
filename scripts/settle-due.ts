/**
 * Keeper: settles every ZeashLedger order that is due and not yet settled.
 *
 *   npx hardhat run --network bscTestnet scripts/settle-due.ts
 *
 * Set ZEASH_LEDGER to the ledger address (defaults to the latest Ignition deployment).
 * Anyone can run this; it only triggers collection the contract already allows.
 * Run it on a schedule (cron, GitHub Actions) to automate collection.
 */
import { existsSync, readFileSync } from 'node:fs';

import { network } from 'hardhat';
import type { Address } from 'viem';

function ledgerAddress(chainId: number): Address {
  if (process.env.ZEASH_LEDGER) return process.env.ZEASH_LEDGER as Address;
  const id = process.env.ZEASH_DEPLOYMENT_ID ?? 'zeash-v2';
  const file = existsSync(`ignition/deployments/${id}/deployed_addresses.json`)
    ? `ignition/deployments/${id}/deployed_addresses.json`
    : `ignition/deployments/chain-${chainId}/deployed_addresses.json`;
  const addresses = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Address>;
  const found = addresses['ZeashLedgerModule#ZeashLedger'];
  if (!found) throw new Error(`No ZeashLedger in ${file}. Set ZEASH_LEDGER.`);
  return found;
}

const { viem } = await network.connect();
const publicClient = await viem.getPublicClient();
const chainId = await publicClient.getChainId();
const ledger = await viem.getContractAt('ZeashLedger', ledgerAddress(chainId));

const now = (await publicClient.getBlock()).timestamp;
const count = await ledger.read.orderCount();
let settled = 0;

for (let id = 0n; id < count; id++) {
  const order = await ledger.read.orderOf([id]);
  if (order.settled || order.dueAt > now) continue;
  const hash = await ledger.write.settle([id]);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`order ${id}: ${receipt.status} ${hash}`);
  settled++;
}

console.log(`Checked ${count} orders, settled ${settled}.`);
