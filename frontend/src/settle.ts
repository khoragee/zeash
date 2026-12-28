import type { Wallet } from './App';
import { waitForTx } from './chain';
import { ledger as ledgerContract } from './ledger';

/** Calls settle(orderId). Anyone may call it once the order is due. */
export async function settleOrder(wallet: Wallet, orderId: number) {
  const hash = await wallet.writeContract({
    ...ledgerContract,
    functionName: 'settle',
    args: [BigInt(orderId)],
    account: wallet.account.address,
    chain: wallet.chain,
  });
  await waitForTx(hash);
  return hash;
}
