import { useState } from 'react';
import type { Address, Hex } from 'viem';

import type { Revealed, RevealFn } from '../App';
import type { Order } from '../ledger';
import { fromUnits } from '../chain';
import { isUnset } from '../fhe';
import { Button, Sealed, explain } from '../ui';

export const fmtDate = (ts: number) =>
  new Date(ts * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export const fmtDateTime = (ts: number) =>
  new Date(ts * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

type Kind = 'money' | 'count' | 'bps' | 'bool' | 'ontime' | 'frozen';

/** Shows a decrypted value if it has been revealed, otherwise the sealed handle. */
export function Value({ handle, revealed, kind }: { handle: Hex; revealed: Revealed; kind: Kind }) {
  if (isUnset(handle)) return <span className="muted">—</span>;
  const v = revealed[handle.toLowerCase()];
  if (v === undefined) return <Sealed handle={handle} />;
  return <span className="mono clear">{format(v, kind)}</span>;
}

function format(v: bigint | boolean, kind: Kind) {
  if (kind === 'bool') return v ? <span className="ok">Accepted</span> : <span className="no">Not accepted</span>;
  if (kind === 'ontime') return v ? <span className="ok">Paid on time</span> : <span className="muted">Not on time</span>;
  if (kind === 'frozen') return v ? <span className="no">Frozen: late payment</span> : <span className="ok">Open</span>;
  const n = v as bigint;
  if (kind === 'money') return `${fromUnits(n)} cUSDC`;
  if (kind === 'bps') return `${(Number(n) / 100).toFixed(2)}%`;
  return n.toLocaleString('en-US');
}

/** One button that decrypts a set of handles with the user's permit. */
export function RevealButton({ handles, reveal, contract, label = 'Reveal' }: {
  handles: Hex[];
  reveal: RevealFn;
  contract?: Address;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pending = handles.filter((h) => !isUnset(h));
  if (pending.length === 0) return null;
  return (
    <span className="reveal">
      <Button
        variant="secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(undefined);
          try {
            await reveal(pending, contract);
          } catch (err) {
            setError(explain(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Decrypting…' : label}
      </Button>
      {error && <span className="reveal-error">{error}</span>}
    </span>
  );
}

/** Settlement state of one order: due date countdown, a collect button once due, or the sealed outcome. */
export function Settlement({ order, revealed, onSettle }: {
  order: Order;
  revealed: Revealed;
  onSettle?: (id: number) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const now = Math.floor(Date.now() / 1000);
  if (order.settled) {
    // A rejected order had nothing to collect; say so instead of "Not on time".
    if (revealed[order.accepted.toLowerCase()] === false) return <span className="muted small">Nothing due</span>;
    return <Value handle={order.paidOnTime} revealed={revealed} kind="ontime" />;
  }
  if (order.dueAt > now) {
    const days = Math.ceil((order.dueAt - now) / 86400);
    return <span className="muted small">Due in {days} day{days === 1 ? '' : 's'}</span>;
  }
  if (!onSettle) return <span className="pill due">Due now</span>;
  return (
    <Button
      variant="secondary"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await onSettle(order.id);
        setBusy(false);
      }}
    >
      {busy ? 'Collecting…' : 'Collect'}
    </Button>
  );
}
