/**
 * Trial mode: the ZeashLedger rules, run in the browser on sample data.
 *
 * Every write gives a value a fresh random "handle", the same way an FHE write gives a new ciphertext.
 * Each handle has an access list, so a rival or outsider who asks to decrypt it is refused, as the
 * real Zama ACL refuses them on chain. Nothing here touches a wallet or the network.
 */
import type { Hex } from 'viem';

export type Who = 'supplier' | 'ade' | 'bisi' | 'outsider';
export type Dist = 'ade' | 'bisi';

export const PEOPLE: Record<Who, { name: string; role: string; addr: string }> = {
  supplier: { name: 'Agbor Pure Water', role: 'Supplier', addr: '0x0a3c7f19b2d4e6a8c0f1e3d5b7a9c2e4f6d8d784' },
  ade: { name: 'Ade Stores', role: 'Distributor A', addr: '0x7a3c9e2b11d4f0a6c8e5b9d2a1f3e4c5d6b7a8f9' },
  bisi: { name: 'Bisi Ventures', role: 'Distributor B', addr: '0x9f1d3b7c5a2e8d4f6c0b1e3a9d7c5b2f8a4e6c13' },
  outsider: { name: 'Anyone on the internet', role: 'Outsider', addr: '0x4e2b8d6f0a1c3e5b7d9f2a4c6e8b0d1f3a5c7e92' },
};

const BPS = 10_000n;
const UNIT = 1_000_000n; // cUSDC has 6 decimals
export const UNIT_PRICE = 2n * UNIT; // 2.00 cUSDC per bag
const MAX_QTY = 1_000_000n;
const DAY = 86_400;
export const TERM_DAYS = 30;

type Acct = {
  active: boolean;
  limit: Hex;
  discount: Hex;
  owed: Hex;
  frozen: Hex;
  onTime: Hex;
  late: Hex;
  balance: bigint; // the distributor's own cUSDC, outside the ledger
  autopay: boolean;
};

export type TrialOrder = {
  id: number;
  who: Dist;
  placedAt: number;
  dueAt: number;
  accepted: Hex;
  qty: Hex;
  amount: Hex;
  settled: boolean;
  paidOnTime: Hex;
};

export type TrialEvent = { at: number; text: string };

export type TrialState = {
  clock: number;
  accounts: Record<Dist, Acct>;
  orders: TrialOrder[];
  total: Hex;
  events: TrialEvent[];
  /** handle → cleartext value. Only the engine reads this directly. */
  vault: Record<string, bigint | boolean>;
  /** handle → who may decrypt it. */
  acl: Record<string, Who[]>;
};

const ZERO: Hex = `0x${'0'.repeat(64)}`;

function newHandle(): Hex {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}` as Hex;
}

/** Store a value under a new handle, readable only by `readers`. */
function seal(s: TrialState, value: bigint | boolean, readers: Who[]): Hex {
  const h = newHandle();
  s.vault[h] = value;
  s.acl[h] = readers;
  return h;
}

const num = (s: TrialState, h: Hex) => (h === ZERO ? 0n : (s.vault[h] as bigint));
const bool = (s: TrialState, h: Hex) => (h === ZERO ? false : (s.vault[h] as boolean));

export function canRead(s: TrialState, who: Who, h: Hex) {
  return h !== ZERO && (s.acl[h] ?? []).includes(who);
}

export function decrypt(s: TrialState, who: Who, handles: Hex[]) {
  const denied = handles.filter((h) => h !== ZERO && !canRead(s, who, h));
  if (denied.length) return { ok: false as const, denied };
  return { ok: true as const, values: handles.map((h) => s.vault[h]) };
}

const both = (d: Dist): Who[] => ['supplier', d];

function log(s: TrialState, text: string) {
  s.events.unshift({ at: s.clock, text });
}

function recomputeTotal(s: TrialState) {
  const total = num(s, s.accounts.ade.owed) + num(s, s.accounts.bisi.owed);
  s.total = seal(s, total, ['supplier']);
}

export function initialState(): TrialState {
  const now = Math.floor(Date.now() / 1000);
  const s: TrialState = {
    clock: now,
    accounts: {} as Record<Dist, Acct>,
    orders: [],
    total: ZERO,
    events: [],
    vault: {},
    acl: {},
  };
  const open = (d: Dist, limit: bigint, discountBps: bigint, balance: bigint): Acct => ({
    active: true,
    limit: seal(s, limit, both(d)),
    discount: seal(s, discountBps, both(d)),
    owed: seal(s, 0n, both(d)),
    frozen: seal(s, false, both(d)),
    onTime: seal(s, 0n, both(d)),
    late: seal(s, 0n, both(d)),
    balance,
    autopay: false,
  });
  s.accounts.ade = open('ade', 500n * UNIT, 1_000n, 1_000n * UNIT);
  s.accounts.bisi = open('bisi', 300n * UNIT, 500n, 40n * UNIT);
  s.clock -= 3 * DAY;
  log(s, 'Supplier set private terms for Ade Stores');
  log(s, 'Supplier set private terms for Bisi Ventures');
  s.clock += 2 * DAY;
  placeOrder(s, 'ade', 100n);
  s.clock += DAY;
  recomputeTotal(s);
  return s;
}

export function setTerms(s: TrialState, d: Dist, limit: bigint, discountBps: bigint) {
  const a = s.accounts[d];
  a.active = true;
  a.limit = seal(s, limit, both(d));
  a.discount = seal(s, discountBps, both(d));
  log(s, `Supplier updated private terms for ${PEOPLE[d].name}`);
}

/** Mirrors placeOrder: priced and checked on "ciphertext", never reverts on a hidden condition. */
export function placeOrder(s: TrialState, d: Dist, qty: bigint) {
  const a = s.accounts[d];
  const unitNet = ((BPS - num(s, a.discount)) * UNIT_PRICE) / BPS;
  const owed = qty * unitNet;
  const accepted =
    a.active && qty <= MAX_QTY && num(s, a.owed) + owed <= num(s, a.limit) && !bool(s, a.frozen);
  const added = accepted ? owed : 0n;
  a.owed = seal(s, num(s, a.owed) + added, both(d));
  const id = s.orders.length;
  s.orders.unshift({
    id,
    who: d,
    placedAt: s.clock,
    dueAt: s.clock + TERM_DAYS * DAY,
    accepted: seal(s, accepted, both(d)),
    qty: seal(s, accepted ? qty : 0n, both(d)),
    amount: seal(s, added, both(d)),
    settled: false,
    paidOnTime: ZERO,
  });
  recomputeTotal(s);
  log(s, `${PEOPLE[d].name} placed order #${id}`);
}

export function repay(s: TrialState, d: Dist, amount: bigint) {
  const a = s.accounts[d];
  const pay = [amount, num(s, a.owed), a.balance].reduce((m, v) => (v < m ? v : m));
  a.balance -= pay;
  const left = num(s, a.owed) - pay;
  a.owed = seal(s, left, both(d));
  if (left === 0n) a.frozen = seal(s, false, both(d));
  recomputeTotal(s);
  log(s, `${PEOPLE[d].name} made a repayment`);
}

export function setAutopay(s: TrialState, d: Dist, on: boolean) {
  s.accounts[d].autopay = on;
  log(s, `${PEOPLE[d].name} ${on ? 'turned on' : 'turned off'} automatic payments`);
}

export function topUp(s: TrialState, d: Dist, amount: bigint) {
  s.accounts[d].balance += amount;
}

/** Mirrors settle(): collect what is due; on time grows the limit 10%, late freezes new orders. */
function settle(s: TrialState, o: TrialOrder) {
  const a = s.accounts[o.who];
  const owedNow = num(s, a.owed);
  const amount = num(s, o.amount);
  const due = amount < owedNow ? amount : owedNow;
  const collected = a.autopay && a.balance >= due ? due : 0n;
  a.balance -= collected;
  a.owed = seal(s, owedNow - collected, both(o.who));
  const accepted = bool(s, o.accepted);
  const onTime = accepted && collected === due;
  const late = accepted && !onTime;
  if (onTime) {
    a.onTime = seal(s, num(s, a.onTime) + 1n, both(o.who));
    const limit = num(s, a.limit);
    a.limit = seal(s, limit + limit / 10n, both(o.who));
  }
  if (late) {
    a.late = seal(s, num(s, a.late) + 1n, both(o.who));
    a.frozen = seal(s, true, both(o.who));
  }
  o.paidOnTime = seal(s, onTime, both(o.who));
  o.settled = true;
}

/** Moves the clock forward and lets the keeper bot collect everything that fell due. */
export function skipDays(s: TrialState, days: number) {
  s.clock += days * DAY;
  const due = s.orders.filter((o) => !o.settled && o.dueAt <= s.clock).sort((x, y) => x.id - y.id);
  for (const o of due) settle(s, o);
  recomputeTotal(s);
  log(s, due.length ? `Keeper bot collected ${due.length} due order${due.length > 1 ? 's' : ''}` : `${days} days passed`);
}

export const clone = (s: TrialState): TrialState => structuredClone(s);
