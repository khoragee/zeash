import { useState } from 'react';
import { type Address, isAddress, zeroAddress } from 'viem';

import type { ViewProps } from '../App';
import { fromUnits, toUnits, waitForTx } from '../chain';
import { UNIT_NAME } from '../config';
import { encryptUint64 } from '../fhe';
import { ledger as ledgerContract } from '../ledger';
import { Addr, Button, Card, Empty, Label, Notice, TxStatus, useAction } from '../ui';
import { settleOrder } from '../settle';
import { RevealButton, Settlement, Value, fmtDate } from './shared';

export function SupplierView(props: ViewProps) {
  const { ledger, wallet, me, revealed, reveal, refresh } = props;
  const isSupplier = !!me && me.toLowerCase() === ledger.supplier.toLowerCase();
  const collect = useAction();
  const now = Math.floor(Date.now() / 1000);
  const due = ledger.orders.filter((o) => !o.settled && o.dueAt <= now);

  async function onSettle(id: number) {
    if (!wallet) return false;
    const ok = await collect.run(`Collecting order #${id}… confirm in your wallet`, async () => settleOrder(wallet, id));
    if (ok) await refresh();
    return ok;
  }

  async function collectAll() {
    if (!wallet) return;
    const ok = await collect.run('Collecting due orders…', async (report) => {
      let last = '';
      for (const [n, o] of due.entries()) {
        report(`Collecting order #${o.id} (${n + 1} of ${due.length})… confirm in your wallet`, last || undefined);
        last = await settleOrder(wallet, o.id);
      }
      return last;
    });
    if (ok) await refresh();
  }

  return (
    <div className="grid">
      {!isSupplier && (
        <Notice>
          {me ? 'This wallet is not the supplier, so actions here are disabled.' : 'Connect the supplier wallet to manage terms.'}{' '}
          Supplier: <Addr value={ledger.supplier} />
        </Notice>
      )}

      <SetTerms {...props} disabled={!isSupplier} />

      <Card
        label={<Label dot="lock">Only you and the lender can decrypt</Label>}
        title="Total owed to you"
        actions={isSupplier && <RevealButton handles={[ledger.totalOutstanding]} reveal={reveal} />}
      >
        <div className="big">
          <Value handle={ledger.totalOutstanding} revealed={revealed} kind="money" />
        </div>
        <LenderControl {...props} disabled={!isSupplier} />
      </Card>

      <Card
        wide
        title="Your distributors"
        label={<Label>{ledger.accounts.length} accounts</Label>}
        actions={
          isSupplier && (
            <RevealButton
              label="Reveal all terms"
              handles={ledger.accounts.flatMap((a) => [
                a.creditLimit,
                a.discountBps,
                a.outstanding,
                a.frozen,
                a.onTimeCount,
                a.lateCount,
              ])}
              reveal={reveal}
            />
          )
        }
      >
        {ledger.accounts.length === 0 ? (
          <Empty>Add your first distributor above.</Empty>
        ) : (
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
              {ledger.accounts.map((a) => (
                <tr key={a.address}>
                  <td>
                    <Addr value={a.address} me={me} />
                    {!a.active && <span className="pill off">Paused</span>}
                  </td>
                  <td>
                    <Value handle={a.creditLimit} revealed={revealed} kind="money" />
                  </td>
                  <td>
                    <Value handle={a.discountBps} revealed={revealed} kind="bps" />
                  </td>
                  <td>
                    <Value handle={a.outstanding} revealed={revealed} kind="money" />
                  </td>
                  <td className="nowrap">
                    <Value handle={a.onTimeCount} revealed={revealed} kind="count" />
                    <span className="muted"> · </span>
                    <Value handle={a.lateCount} revealed={revealed} kind="count" />
                  </td>
                  <td>
                    <Value handle={a.frozen} revealed={revealed} kind="frozen" />
                  </td>
                  <td className="right">
                    {isSupplier && a.active && <Revoke address={a.address} {...props} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card
        wide
        title="Orders"
        label={<Label>{ledger.orders.length} placed</Label>}
        actions={
          <>
            {wallet && due.length > 0 && (
              <Button onClick={() => void collectAll()} disabled={collect.state.status === 'pending'}>
                Collect {due.length} due
              </Button>
            )}
            {isSupplier && (
              <RevealButton
                label="Reveal all orders"
                handles={ledger.orders.flatMap((o) => [
                  o.accepted,
                  o.quantity,
                  o.amount,
                  ...(o.settled ? [o.paidOnTime, o.collected] : []),
                ])}
                reveal={reveal}
              />
            )}
          </>
        }
      >
        {ledger.orders.length === 0 ? (
          <Empty>No orders yet.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Distributor</th>
                <th>Quantity</th>
                <th>Value</th>
                <th>Result</th>
                <th>Due</th>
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
                  <td>
                    <Value handle={o.quantity} revealed={revealed} kind="count" />
                  </td>
                  <td>
                    <Value handle={o.amount} revealed={revealed} kind="money" />
                  </td>
                  <td>
                    <Value handle={o.accepted} revealed={revealed} kind="bool" />
                  </td>
                  <td className="mono">{fmtDate(o.dueAt)}</td>
                  <td>
                    <Settlement order={o} revealed={revealed} onSettle={wallet ? onSettle : undefined} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <TxStatus state={collect.state} />
        <p className="small muted">
          Dispatch goods only for orders marked Accepted. Once an order is due, Collect pulls what is owed from the
          distributor's approved cUSDC. Paid in full: its limit grows 10%. Not paid: new orders freeze until the debt
          is cleared. Anyone can trigger collection, so a bot can run it on a schedule.
        </p>
      </Card>

      <PriceControl {...props} disabled={!isSupplier} />
    </div>
  );
}

function SetTerms({ ledger, wallet, me, refresh, disabled }: ViewProps & { disabled: boolean }) {
  const [address, setAddress] = useState('');
  const [limit, setLimit] = useState('500');
  const [discount, setDiscount] = useState('10');
  const { state, run } = useAction();
  const existing = ledger.accounts.find((a) => a.address.toLowerCase() === address.trim().toLowerCase());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!wallet || !me) return;
    const target = address.trim() as Address;
    if (!isAddress(target)) return void run('', async () => Promise.reject(new Error('Enter a valid wallet address.')));
    const pct = Number(discount);
    if (!(pct >= 0 && pct <= 50)) {
      return void run('', async () => Promise.reject(new Error('Discount must be between 0% and 50%.')));
    }
    const ok = await run('Encrypting terms in your browser…', async (report) => {
      const { handles, inputProof } = await encryptUint64(ledgerContract.address, me, [
        toUnits(limit),
        BigInt(Math.round(pct * 100)),
      ]);
      report('Confirm in your wallet…');
      const hash = await wallet.writeContract({
        ...ledgerContract,
        functionName: 'setTerms',
        args: [target, handles[0]!, handles[1]!, inputProof],
        account: me,
        chain: wallet.chain,
      });
      report('Waiting for BNB Chain…', hash);
      await waitForTx(hash);
      return hash;
    });
    if (ok) await refresh();
  }

  return (
    <Card label={<Label dot="lock">Encrypted before it leaves your browser</Label>} title={existing ? 'Update terms' : 'Add a distributor'}>
      <form className="form" onSubmit={submit}>
        <label>
          <span>Distributor wallet</span>
          <input
            className="mono"
            placeholder="0x…"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            disabled={disabled}
          />
        </label>
        <div className="row">
          <label>
            <span>Credit limit (cUSDC)</span>
            <input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} disabled={disabled} />
          </label>
          <label>
            <span>Discount (%)</span>
            <input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} disabled={disabled} />
          </label>
        </div>
        <Button type="submit" disabled={disabled || state.status === 'pending'}>
          {existing ? 'Update private terms' : 'Set private terms'}
        </Button>
        <TxStatus state={state} />
      </form>
    </Card>
  );
}

function Revoke({ address, wallet, me, refresh }: ViewProps & { address: Address }) {
  const { state, run } = useAction();
  return (
    <>
      <Button
        variant="ghost"
        disabled={state.status === 'pending'}
        onClick={async () => {
          if (!wallet || !me) return;
          const ok = await run('Confirm in your wallet…', async (report) => {
            const hash = await wallet.writeContract({
              ...ledgerContract,
              functionName: 'revokeDistributor',
              args: [address],
              account: me,
              chain: wallet.chain,
            });
            report('Waiting for BNB Chain…', hash);
            await waitForTx(hash);
            return hash;
          });
          if (ok) await refresh();
        }}
      >
        Pause
      </Button>
      {state.status === 'error' && <TxStatus state={state} />}
    </>
  );
}

function LenderControl({ ledger, wallet, me, refresh, disabled }: ViewProps & { disabled: boolean }) {
  const [lender, setLender] = useState('');
  const { state, run } = useAction();
  const hasLender = ledger.lender !== zeroAddress;

  return (
    <form
      className="form inline"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!wallet || !me) return;
        const target = (lender.trim() || zeroAddress) as Address;
        if (!isAddress(target)) return void run('', async () => Promise.reject(new Error('Enter a valid address.')));
        const ok = await run('Confirm in your wallet…', async (report) => {
          const hash = await wallet.writeContract({
            ...ledgerContract,
            functionName: 'setLender',
            args: [target],
            account: me,
            chain: wallet.chain,
          });
          report('Waiting for BNB Chain…', hash);
          await waitForTx(hash);
          return hash;
        });
        if (ok) await refresh();
      }}
    >
      <p className="small muted">
        {hasLender ? (
          <>
            Lender <Addr value={ledger.lender} me={me} /> can read this total, and nothing else.
          </>
        ) : (
          'Optionally let one lender read this total, never any single distributor.'
        )}
      </p>
      <div className="row">
        <input
          className="mono"
          placeholder={hasLender ? 'New lender 0x… (empty removes)' : 'Lender wallet 0x…'}
          value={lender}
          onChange={(e) => setLender(e.target.value)}
          disabled={disabled}
        />
        <Button type="submit" variant="secondary" disabled={disabled || state.status === 'pending'}>
          {hasLender ? 'Change lender' : 'Share with lender'}
        </Button>
      </div>
      <TxStatus state={state} />
    </form>
  );
}

function PriceControl({ ledger, wallet, me, refresh, disabled }: ViewProps & { disabled: boolean }) {
  const [price, setPrice] = useState(fromUnits(ledger.unitPrice).replace(/,/g, ''));
  const [days, setDays] = useState(String(ledger.paymentTermDays));
  const { state, run } = useAction();

  async function send(fn: 'setUnitPrice' | 'setPaymentTermDays') {
    if (!wallet || !me) return;
    const ok = await run('Confirm in your wallet…', async (report) => {
      const hash =
        fn === 'setUnitPrice'
          ? await wallet.writeContract({
              ...ledgerContract,
              functionName: 'setUnitPrice',
              args: [toUnits(price)],
              account: me,
              chain: wallet.chain,
            })
          : await wallet.writeContract({
              ...ledgerContract,
              functionName: 'setPaymentTermDays',
              args: [Number(days)],
              account: me,
              chain: wallet.chain,
            });
      report('Waiting for BNB Chain…', hash);
      await waitForTx(hash);
      return hash;
    });
    if (ok) await refresh();
  }

  return (
    <Card label={<Label dot="muted">Public</Label>} title="List price and payment term">
      <div className="form">
        <div className="row">
          <label>
            <span>Price per {UNIT_NAME} (cUSDC)</span>
            <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} disabled={disabled} />
          </label>
          <Button variant="secondary" disabled={disabled || state.status === 'pending'} onClick={() => void send('setUnitPrice')}>
            Save price
          </Button>
        </div>
        <div className="row">
          <label>
            <span>Days to pay</span>
            <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} disabled={disabled} />
          </label>
          <Button
            variant="secondary"
            disabled={disabled || state.status === 'pending'}
            onClick={() => void send('setPaymentTermDays')}
          >
            Save term
          </Button>
        </div>
        <p className="small muted">The list price is public. Each distributor's discount on it is private.</p>
        <TxStatus state={state} />
      </div>
    </Card>
  );
}
