import type { ViewProps } from '../App';
import { fromUnits } from '../chain';
import { UNIT_NAME } from '../config';
import { Addr, Card, Empty, Label, Sealed } from '../ui';
import { ActivityFeed } from './panels';
import { fmtDate, fmtDateTime } from './shared';

/** Exactly what anyone reading BNB Chain can see. Nothing here needs a wallet. */
export function PublicView({ ledger, me }: ViewProps) {
  return (
    <div className="grid">
      <Card label={<Label dot="muted">Public by design</Label>} title="Visible to everyone">
        <dl className="facts">
          <div>
            <dt>List price</dt>
            <dd className="mono">
              {fromUnits(ledger.unitPrice)} cUSDC / {UNIT_NAME}
            </dd>
          </div>
          <div>
            <dt>Payment term</dt>
            <dd className="mono">{ledger.paymentTermDays} days</dd>
          </div>
          <div>
            <dt>Supplier</dt>
            <dd>
              <Addr value={ledger.supplier} me={me} />
            </dd>
          </div>
          <div>
            <dt>Total owed to supplier</dt>
            <dd>
              <Sealed handle={ledger.totalOutstanding} />
            </dd>
          </div>
        </dl>
      </Card>

      <Card label={<Label dot="lock">Encrypted on-chain</Label>} title="Hidden from rivals and the public">
        <ul className="hidden-list">
          <li>Each distributor's credit limit</li>
          <li>Each distributor's discount</li>
          <li>How much each distributor owes</li>
          <li>Order quantities and values</li>
          <li>Whether an order was accepted</li>
          <li>Every repayment amount</li>
          <li>Who paid on time, who was late</li>
          <li>Each distributor's credit record</li>
        </ul>
        <p className="small muted">
          Zama hides amounts, not who or when: addresses, timing and the number of orders stay public.
        </p>
      </Card>

      <ActivityFeed ledger={ledger} me={me} />

      <Card title="Distributors" label={<Label>{ledger.accounts.length} on the ledger</Label>} wide>
        {ledger.accounts.length === 0 ? (
          <Empty>No distributors yet.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Distributor</th>
                <th>Status</th>
                <th>Credit limit</th>
                <th>Discount</th>
                <th>Owes</th>
              </tr>
            </thead>
            <tbody>
              {ledger.accounts.map((a) => (
                <tr key={a.address}>
                  <td>
                    <Addr value={a.address} me={me} />
                  </td>
                  <td>{a.active ? <span className="pill">Active</span> : <span className="pill off">Paused</span>}</td>
                  <td>
                    <Sealed handle={a.creditLimit} />
                  </td>
                  <td>
                    <Sealed handle={a.discountBps} />
                  </td>
                  <td>
                    <Sealed handle={a.outstanding} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Orders" label={<Label>{ledger.orders.length} placed</Label>} wide>
        {ledger.orders.length === 0 ? (
          <Empty>No orders yet.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Distributor</th>
                <th>Placed</th>
                <th>Due</th>
                <th>Quantity</th>
                <th>Value</th>
                <th>Result</th>
                <th>Payment</th>
              </tr>
            </thead>
            <tbody>
              {ledger.orders.map((o) => (
                <tr key={o.id}>
                  <td className="mono">{o.id}</td>
                  <td>
                    <Addr value={o.distributor} me={me} />
                  </td>
                  <td className="mono">{fmtDateTime(o.placedAt)}</td>
                  <td className="mono">{fmtDate(o.dueAt)}</td>
                  <td>
                    <Sealed handle={o.quantity} />
                  </td>
                  <td>
                    <Sealed handle={o.amount} />
                  </td>
                  <td>
                    <Sealed handle={o.accepted} />
                  </td>
                  <td>{o.settled ? <Sealed handle={o.paidOnTime} /> : <span className="muted small">Open</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
