import { useState } from 'react';
import type { Hex } from 'viem';

import type { Revealed } from '../App';
import { fromUnits, short, toUnits } from '../chain';
import { LEDGER_ADDRESS } from '../config';
import { Button, Card, Label, LockIcon, Notice } from '../ui';
import { Value, fmtDate } from '../views/shared';
import {
  type Dist,
  PEOPLE,
  TERM_DAYS,
  type TrialOrder,
  type TrialState,
  type Who,
  UNIT_PRICE,
  canRead,
  clone,
  decrypt,
  initialState,
  placeOrder,
  repay,
  setAutopay,
  setTerms,
  skipDays,
  topUp,
} from './engine';

const DISTS: Dist[] = ['ade', 'bisi'];

type Denied = { who: Who; handle: Hex; what: string };

export function TrialView() {
  const [s, setS] = useState<TrialState>(initialState);
  const [who, setWho] = useState<Who>('bisi');
  const [revealed, setRevealed] = useState<Revealed>({});
  const [denied, setDenied] = useState<Denied>();

  const update = (fn: (draft: TrialState) => void) => {
    const next = clone(s);
    fn(next);
    setS(next);
    setDenied(undefined);
  };

  function pickWho(next: Who) {
    setWho(next);
    setRevealed({});
    setDenied(undefined);
  }

  function reveal(handles: Hex[], what: string) {
    const r = decrypt(s, who, handles);
    if (!r.ok) {
      setDenied({ who, handle: r.denied[0]!, what });
      return;
    }
    setDenied(undefined);
    setRevealed((prev) => {
      const next = { ...prev };
      handles.forEach((h, i) => (next[h.toLowerCase()] = r.values[i]));
      return next;
    });
  }

  const me = PEOPLE[who];
  const myDist = who === 'ade' || who === 'bisi' ? who : undefined;

  return (
    <div className="trial">
      <section className="panel-dark wide trial-bar">
        <div className="pd-head">
          <div>
            <Label dot="seal">Trial mode · no wallet needed</Label>
            <p className="trial-lede">
              The same rules as the live contract, run in your browser on sample data. Pick who you are, then try to
              read someone else's deal.
            </p>
          </div>
          <div className="trial-clock">
            <span className="pd-k">Today in the trial</span>
            <span className="mono">{fmtDate(s.clock)}</span>
          </div>
        </div>
        <div className="trial-controls">
          <Button variant="secondary" onClick={() => update((d) => skipDays(d, TERM_DAYS + 1))}>
            Skip {TERM_DAYS + 1} days
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setS(initialState());
              setRevealed({});
              setDenied(undefined);
            }}
          >
            Reset
          </Button>
          <span className="pd-k">Skipping lets the keeper bot collect every order that falls due.</span>
        </div>
      </section>

      <div className="who" role="radiogroup" aria-label="Who you are in the trial">
        {(Object.keys(PEOPLE) as Who[]).map((k) => (
          <button
            key={k}
            role="radio"
            aria-checked={who === k}
            className={who === k ? 'who-btn active' : 'who-btn'}
            onClick={() => pickWho(k)}
          >
            <span className="label">{PEOPLE[k].role}</span>
            <span className="who-name">{PEOPLE[k].name}</span>
            <span className="mono muted small">{short(PEOPLE[k].addr)}</span>
          </button>
        ))}
      </div>

      {denied && <DeniedNotice d={denied} />}

      <Card
        wide
        label={<Label dot="lock">On chain, encrypted</Label>}
        title="Credit terms"
        actions={
          who === 'supplier' ? (
            <Button
              variant="secondary"
              onClick={() => reveal([s.total], 'your total book')}
            >
              Reveal total owed
            </Button>
          ) : undefined
        }
      >
        <table className="table">
          <thead>
            <tr>
              <th>Distributor</th>
              <th>Credit limit</th>
              <th>Discount</th>
              <th>Owes</th>
              <th>On time · Late</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {DISTS.map((d) => {
              const a = s.accounts[d];
              const handles = [a.limit, a.discount, a.owed, a.onTime, a.late, a.frozen];
              return (
                <tr key={d}>
                  <td>
                    <b>{PEOPLE[d].name}</b>
                    {myDist === d && <span className="you">you</span>}
                    <div className="mono muted small">{short(PEOPLE[d].addr)}</div>
                  </td>
                  <td>
                    <Value handle={a.limit} revealed={revealed} kind="money" />
                  </td>
                  <td>
                    <Value handle={a.discount} revealed={revealed} kind="bps" />
                  </td>
                  <td>
                    <Value handle={a.owed} revealed={revealed} kind="money" />
                  </td>
                  <td className="nowrap">
                    <Value handle={a.onTime} revealed={revealed} kind="count" /> ·{' '}
                    <Value handle={a.late} revealed={revealed} kind="count" />
                  </td>
                  <td>
                    <Value handle={a.frozen} revealed={revealed} kind="frozen" />
                  </td>
                  <td className="right">
                    <Button
                      variant={canRead(s, who, a.limit) ? 'secondary' : 'ghost'}
                      onClick={() => reveal(handles, `the terms of ${PEOPLE[d].name}`)}
                    >
                      Reveal
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {who === 'supplier' && (
          <p className="small muted trial-total">
            Total owed to you: <Value handle={s.total} revealed={revealed} kind="money" />
          </p>
        )}
      </Card>

      <div className="grid">
        {who === 'supplier' && <SupplierActions s={s} update={update} />}
        {myDist && <DistributorActions s={s} d={myDist} update={update} />}
        {who === 'outsider' && (
          <Card label={<Label dot="muted">Outsider</Label>} title="You see what the chain shows">
            <p>
              Addresses, dates and how many orders exist are public. Every limit, discount, amount and result is a
              sealed handle. Press any Reveal button: the access list refuses you.
            </p>
          </Card>
        )}
        <Card label={<Label dot="live">Public</Label>} title="Activity">
          <ul className="feed">
            {s.events.slice(0, 7).map((e, i) => (
              <li key={i}>
                <span className="feed-dot done" />
                <span className="feed-main">{e.text}</span>
                <span className="feed-time mono">{fmtDate(e.at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card wide label={<Label dot="lock">On chain, encrypted</Label>} title="Orders">
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>Distributor</th>
              <th>Due</th>
              <th>Bags</th>
              <th>Value</th>
              <th>Result</th>
              <th>Payment</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {s.orders.map((o) => (
              <tr key={o.id}>
                <td className="mono">#{o.id}</td>
                <td>
                  {PEOPLE[o.who].name}
                  {myDist === o.who && <span className="you">you</span>}
                </td>
                <td className="mono small">{fmtDate(o.dueAt)}</td>
                <td>
                  <Value handle={o.qty} revealed={revealed} kind="count" />
                </td>
                <td>
                  <Value handle={o.amount} revealed={revealed} kind="money" />
                </td>
                <td>
                  <Value handle={o.accepted} revealed={revealed} kind="bool" />
                </td>
                <td>
                  <Payment o={o} clock={s.clock} revealed={revealed} />
                </td>
                <td className="right">
                  <Button
                    variant={canRead(s, who, o.amount) ? 'secondary' : 'ghost'}
                    onClick={() =>
                      reveal(
                        [o.qty, o.amount, o.accepted, ...(o.settled ? [o.paidOnTime] : [])],
                        `order #${o.id}`,
                      )
                    }
                  >
                    Reveal
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <p className="small muted trial-foot">
        You're viewing as <b>{me.name}</b>. The live version runs these rules on BNB Chain testnet with Zama FHE at{' '}
        <a className="mono" href={`https://testnet.bscscan.com/address/${LEDGER_ADDRESS}`} target="_blank" rel="noreferrer">
          {short(LEDGER_ADDRESS)}
        </a>
        . Trial values are sample data and reset when you reload.
      </p>
    </div>
  );
}

function DeniedNotice({ d }: { d: Denied }) {
  return (
    <div className="denied" role="alert">
      <LockIcon />
      <div>
        <b>Permission denied.</b> {PEOPLE[d.who].name} ({short(PEOPLE[d.who].addr)}) is not on the access list for{' '}
        {d.what}. Handle <span className="mono">{short(d.handle, 6, 4)}</span> stays sealed.
        <div className="small">On chain, Zama's ACL refuses the decryption the same way. Nothing leaks.</div>
      </div>
    </div>
  );
}

function Payment({ o, clock, revealed }: { o: TrialOrder; clock: number; revealed: Revealed }) {
  if (o.settled) {
    if (revealed[o.accepted.toLowerCase()] === false) return <span className="muted small">Nothing due</span>;
    return <Value handle={o.paidOnTime} revealed={revealed} kind="ontime" />;
  }
  const days = Math.ceil((o.dueAt - clock) / 86400);
  return days > 0 ? (
    <span className="muted small">
      Due in {days} day{days === 1 ? '' : 's'}
    </span>
  ) : (
    <span className="pill due">Due now</span>
  );
}

function SupplierActions({ s, update }: { s: TrialState; update: (fn: (d: TrialState) => void) => void }) {
  const [d, setD] = useState<Dist>('bisi');
  const [limit, setLimit] = useState('400');
  const [discount, setDiscount] = useState('8');
  const [done, setDone] = useState<string>();
  return (
    <Card label={<Label dot="seal">Supplier</Label>} title="Set private terms">
      <div className="form">
        <label>
          Distributor
          <select value={d} onChange={(e) => setD(e.target.value as Dist)}>
            {DISTS.map((k) => (
              <option key={k} value={k}>
                {PEOPLE[k].name}
              </option>
            ))}
          </select>
        </label>
        <div className="row">
          <label>
            Credit limit (cUSDC)
            <input className="mono" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
          </label>
          <label>
            Discount (%)
            <input className="mono" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} />
          </label>
        </div>
        <Button
          onClick={() => {
            const bps = BigInt(Math.round(Math.min(50, Math.max(0, Number(discount) || 0)) * 100));
            update((draft) => setTerms(draft, d, toUnits(limit || '0'), bps));
            setDone(`Sealed and saved. ${PEOPLE[d === 'ade' ? 'bisi' : 'ade'].name} can't see it.`);
          }}
        >
          Encrypt and save
        </Button>
        {done && <Notice>{done}</Notice>}
        <p className="small muted">
          {s.orders.length} orders so far. Each distributor's terms are encrypted separately.
        </p>
      </div>
    </Card>
  );
}

function DistributorActions({ s, d, update }: {
  s: TrialState;
  d: Dist;
  update: (fn: (draft: TrialState) => void) => void;
}) {
  const a = s.accounts[d];
  const [qty, setQty] = useState('50');
  const [amount, setAmount] = useState('50');
  return (
    <Card label={<Label dot="seal">{PEOPLE[d].role}</Label>} title="Order on credit">
      <div className="form">
        <div className="row">
          <label>
            Bags (list price {fromUnits(UNIT_PRICE)} cUSDC)
            <input className="mono" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
          </label>
          <Button
            onClick={() =>
              update((draft) => placeOrder(draft, d, BigInt(Math.max(0, Math.floor(Number(qty) || 0)))))
            }
          >
            Place order
          </Button>
        </div>
        <p className="small muted">
          Your discount and limit are applied on ciphertext. Over your limit? The order records 0 instead of failing,
          so nobody learns your limit.
        </p>
        <div className="row">
          <label>
            Repay (cUSDC)
            <input className="mono" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <Button variant="secondary" onClick={() => update((draft) => repay(draft, d, toUnits(amount || '0')))}>
            Repay
          </Button>
        </div>
        <div className="trial-wallet">
          <span>
            Your wallet: <b className="mono">{fromUnits(a.balance)} cUSDC</b>
          </span>
          <Button variant="ghost" onClick={() => update((draft) => topUp(draft, d, toUnits('100')))}>
            + 100 test cUSDC
          </Button>
        </div>
        <label className="check">
          <input type="checkbox" checked={a.autopay} onChange={(e) => update((draft) => setAutopay(draft, d, e.target.checked))} />
          Automatic payments: let Zeash collect on the due date
        </label>
        <p className="small muted">
          Paid on time, your limit grows 10%. Late or short, new orders freeze until you repay.
        </p>
      </div>
    </Card>
  );
}
