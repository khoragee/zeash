import type { Revealed, RevealFn } from '../App';
import { fromUnits } from '../chain';
import type { Account, LedgerState } from '../ledger';
import { Addr, Label, Sealed } from '../ui';
import { RevealButton, Value } from './shared';

const now = () => Math.floor(Date.now() / 1000);

/** Dark summary panel at the top of the supplier view: the book at a glance. */
export function BookPanel({ ledger, revealed, reveal, canReveal }: {
  ledger: LedgerState;
  revealed: Revealed;
  reveal: RevealFn;
  canReveal: boolean;
}) {
  const t = now();
  const open = ledger.orders.filter((o) => !o.settled);
  const dueNow = open.filter((o) => o.dueAt <= t).length;
  const collected = ledger.orders.length - open.length;
  const active = ledger.accounts.filter((a) => a.active).length;

  return (
    <section className="panel-dark wide">
      <div className="pd-head">
        <div>
          <Label dot="seal">Your book</Label>
          <div className="pd-total">
            <span className="pd-k">Owed to you</span>
            <span className="pd-v">
              <Value handle={ledger.totalOutstanding} revealed={revealed} kind="money" />
            </span>
          </div>
        </div>
        {canReveal && <RevealButton handles={[ledger.totalOutstanding]} reveal={reveal} label="Reveal total" />}
      </div>
      <div className="pd-stats">
        <Stat k="Active distributors" v={`${active}/${ledger.accounts.length}`} />
        <Stat k="Open orders" v={String(open.length)} />
        <Stat k="Due now" v={String(dueNow)} hot={dueNow > 0} />
        <Stat k="Collected" v={String(collected)} />
      </div>
      <p className="pd-note">
        Counts are public. Every amount, limit and result stays sealed until you reveal it, and only you can.
      </p>
    </section>
  );
}

/** Dark summary for one distributor: how much of the credit line is used. */
export function CreditLinePanel({ account, revealed, reveal }: {
  account: Account;
  revealed: Revealed;
  reveal: RevealFn;
}) {
  const limit = revealed[account.creditLimit.toLowerCase()];
  const owed = revealed[account.outstanding.toLowerCase()];
  const known = typeof limit === 'bigint' && typeof owed === 'bigint' && limit > 0n;
  const pct = known ? Math.min(100, Number((owed * 10000n) / limit) / 100) : 0;
  const left = known ? limit - owed : undefined;

  return (
    <section className="panel-dark wide">
      <div className="pd-head">
        <div>
          <Label dot="seal">Your credit line</Label>
          <div className="pd-total">
            <span className="pd-k">Available</span>
            <span className="pd-v mono">
              {left !== undefined ? `${fromUnits(left)} cUSDC` : <Sealed handle={account.creditLimit} />}
            </span>
          </div>
        </div>
        <RevealButton
          handles={[account.creditLimit, account.outstanding, account.discountBps, account.frozen]}
          reveal={reveal}
          label="Reveal"
        />
      </div>
      <div className={known ? 'bar' : 'bar sealed-bar'} aria-label={known ? `${pct.toFixed(0)}% of limit used` : 'Sealed'}>
        <span style={{ width: known ? `${pct}%` : '100%' }} />
      </div>
      <div className="bar-legend mono">
        <span>
          Used {known ? `${fromUnits(owed)} cUSDC · ${pct.toFixed(0)}%` : '— sealed'}
        </span>
        <span>Limit {known ? `${fromUnits(limit)} cUSDC` : '— sealed'}</span>
      </div>
      <p className="pd-note">Pay on time and this line grows by 10% each time, automatically and privately.</p>
    </section>
  );
}

/** Public activity feed built from what the chain shows. */
export function ActivityFeed({ ledger, me }: { ledger: LedgerState; me: string | undefined }) {
  const items = ledger.orders.slice(0, 8);
  return (
    <section className="card wide">
      <header className="card-head">
        <div>
          <div className="card-label">
            <Label dot="live">Live from BNB Chain</Label>
          </div>
          <h3>Activity</h3>
        </div>
      </header>
      {items.length === 0 ? (
        <p className="empty">No activity yet.</p>
      ) : (
        <ul className="feed">
          {items.map((o) => (
            <li key={o.id}>
              <span className={o.settled ? 'feed-dot done' : 'feed-dot'} />
              <span className="feed-main">
                <Addr value={o.distributor} me={me} /> placed order <span className="mono">#{o.id}</span>
                {o.settled ? ', collected' : o.dueAt <= now() ? ', due now' : ''}
              </span>
              <span className="feed-sealed">
                value <Sealed handle={o.amount} />
              </span>
              <span className="feed-time mono">{ago(o.placedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stat({ k, v, hot }: { k: string; v: string; hot?: boolean }) {
  return (
    <div className="pd-stat">
      <span className={hot ? 'pd-n hot' : 'pd-n'}>{v}</span>
      <span className="pd-k">{k}</span>
    </div>
  );
}

function ago(ts: number) {
  const s = Math.max(0, now() - ts);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
