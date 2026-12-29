import { zeroAddress } from 'viem';

import type { ViewProps } from '../App';
import { Addr, Card, Label, Notice } from '../ui';
import { RevealButton, Value } from './shared';

export function LenderView({ ledger, me, revealed, reveal }: ViewProps) {
  const hasLender = ledger.lender !== zeroAddress;
  const isLender = !!me && hasLender && me.toLowerCase() === ledger.lender.toLowerCase();

  return (
    <div className="grid">
      {!hasLender && <Notice>The supplier has not shared its book with a lender yet.</Notice>}
      {hasLender && !isLender && (
        <Notice>
          Connect the lender wallet to read the total. Lender: <Addr value={ledger.lender} />
        </Notice>
      )}

      <Card
        label={<Label dot="lock">Total only</Label>}
        title="What the supplier is owed"
        actions={isLender && <RevealButton handles={[ledger.totalOutstanding]} reveal={reveal} />}
      >
        <div className="big">
          <Value handle={ledger.totalOutstanding} revealed={revealed} kind="money" />
        </div>
        <p className="small muted">
          Enough to judge the supplier's book for financing. You cannot decrypt any single distributor's limit,
          discount or debt: the contract never grants you access to them.
        </p>
      </Card>

      <Card label={<Label dot="muted">Across the book</Label>} title="Activity">
        <dl className="facts">
          <div>
            <dt>Distributors</dt>
            <dd className="mono">{ledger.accounts.length}</dd>
          </div>
          <div>
            <dt>Active</dt>
            <dd className="mono">{ledger.accounts.filter((a) => a.active).length}</dd>
          </div>
          <div>
            <dt>Orders placed</dt>
            <dd className="mono">{ledger.orders.length}</dd>
          </div>
        </dl>
      </Card>
    </div>
  );
}
