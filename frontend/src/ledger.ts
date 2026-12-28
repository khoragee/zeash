import type { Address, Hex } from 'viem';

import { zeashLedgerAbi } from './abi';
import { publicClient } from './chain';
import { LEDGER_ADDRESS } from './config';

export type Order = {
  id: number;
  distributor: Address;
  placedAt: number;
  dueAt: number;
  unitPrice: bigint;
  accepted: Hex;
  quantity: Hex;
  amount: Hex;
  settled: boolean;
  paidOnTime: Hex;
  collected: Hex;
};

export type Account = {
  address: Address;
  active: boolean;
  creditLimit: Hex;
  discountBps: Hex;
  outstanding: Hex;
  frozen: Hex;
  onTimeCount: Hex;
  lateCount: Hex;
  viewers: Address[];
};

export type LedgerState = {
  token: Address;
  supplier: Address;
  lender: Address;
  unitPrice: bigint;
  paymentTermDays: number;
  totalOutstanding: Hex;
  accounts: Account[];
  orders: Order[];
};

const ledger = { address: LEDGER_ADDRESS, abi: zeashLedgerAbi } as const;

export async function loadLedger(): Promise<LedgerState> {
  const [token, supplier, lender, unitPrice, paymentTermDays, totalOutstanding, distributors, orderCount] =
    await Promise.all([
      publicClient.readContract({ ...ledger, functionName: 'token' }),
      publicClient.readContract({ ...ledger, functionName: 'supplier' }),
      publicClient.readContract({ ...ledger, functionName: 'lender' }),
      publicClient.readContract({ ...ledger, functionName: 'unitPrice' }),
      publicClient.readContract({ ...ledger, functionName: 'paymentTermDays' }),
      publicClient.readContract({ ...ledger, functionName: 'totalOutstanding' }),
      publicClient.readContract({ ...ledger, functionName: 'distributors' }),
      publicClient.readContract({ ...ledger, functionName: 'orderCount' }),
    ]);

  const accounts = await Promise.all(
    distributors.map(async (address) => {
      const [[active, creditLimit, discountBps, outstanding], [frozen, onTimeCount, lateCount, viewers]] =
        await Promise.all([
          publicClient.readContract({ ...ledger, functionName: 'accountOf', args: [address] }),
          publicClient.readContract({ ...ledger, functionName: 'creditRecordOf', args: [address] }),
        ]);
      return {
        address,
        active,
        creditLimit,
        discountBps,
        outstanding,
        frozen,
        onTimeCount,
        lateCount,
        viewers: [...viewers],
      };
    }),
  );

  const orders = await Promise.all(
    Array.from({ length: Number(orderCount) }, async (_, id) => {
      const o = await publicClient.readContract({ ...ledger, functionName: 'orderOf', args: [BigInt(id)] });
      return {
        id,
        distributor: o.distributor,
        placedAt: Number(o.placedAt),
        dueAt: Number(o.dueAt),
        unitPrice: o.unitPrice,
        accepted: o.accepted,
        quantity: o.quantity,
        amount: o.amount,
        settled: o.settled,
        paidOnTime: o.paidOnTime,
        collected: o.collected,
      };
    }),
  );

  return {
    token,
    supplier,
    lender,
    unitPrice,
    paymentTermDays: Number(paymentTermDays),
    totalOutstanding,
    accounts,
    orders: orders.reverse(),
  };
}

export async function lastRepaymentOf(distributor: Address) {
  return publicClient.readContract({ ...ledger, functionName: 'lastRepaymentOf', args: [distributor] });
}

export { ledger };
