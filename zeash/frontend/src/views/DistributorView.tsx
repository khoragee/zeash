import { useEffect, useState } from 'react';
import { type Address, type Hex, isAddress } from 'viem';

import type { ViewProps } from '../App';
import { fromUnits, publicClient, toUnits, waitForTx } from '../chain';
import { UNIT_NAME } from '../config';
import { encryptUint64 } from '../fhe';
import { lastRepaymentOf, ledger as ledgerContract } from '../ledger';
import { confidentialTokenAbi, erc20Abi } from '../token';
import { Addr, Button, Card, Empty, Label, Notice, TxStatus, useAction } from '../ui';
import { settleOrder } from '../settle';
import { CreditLinePanel } from './panels';
import { RevealButton, Settlement, Value, fmtDate } from './shared';

export function DistributorView(props: ViewProps) {
  const { ledger, me, revealed, reveal } = props;
  const account = me && ledger.accounts.find((a) => a.address.toLowerCase() === me.toLowerCase());
  const myOrders = me ? ledger.orders.filter((o) => o.distributor.toLowerCase() === me.toLowerCase()) : [];

  if (!me) {
    return (
      <div className="grid">
        <Notice>Connect a distributor wallet to see your private terms, place orders and repay.</Notice>
      </div>
    );
  }

  if (!account) {
    return (
      <div className="grid">
        <Notice>
          This wallet has no credit account yet. Send your address to the supplier so they can set your private
          terms: <Addr value={me} />
        </Notice>
      </div>
    );
  }

  const discount = revealed[account.discountBps.toLowerCase()];
  const frozen = revealed[account.frozen.toLowerCase()];

  return (
    <div className="grid">
      {!account.active && <Notice tone="warn">The supplier has paused new orders. You can still repay.</Notice>}
      {frozen === true && (
        <Notice tone="warn">
          A payment was late, so new orders are frozen. Repay what you owe below and the freeze lifts automatically.
        </Notice>
      )}

      <CreditLinePanel account={account} revealed={revealed} reveal={reveal} />

      <Card
        label={<Label dot="lock">Only you and the supplier can decrypt</Label>}
        title="Your private terms"
        actions={
          <RevealButton
            handles={[account.creditLimit, account.discountBps, account.outstanding, account.frozen]}
            reveal={reveal}
          />
        }
      >
        <dl className="facts">
          <div>
            <dt>Credit limit</dt>
            <dd>
              <Value handle={account.creditLimit} revealed={revealed} kind="money" />
            </dd>
          </div>
          <div>
            <dt>Your discount</dt>
            <dd>
              <Value handle={account.discountBps} revealed={revealed} kind="bps" />
            </dd>
          </div>
          <div>
            <dt>You owe</dt>
            <dd>
              <Value handle={account.outstanding} revealed={revealed} kind="money" />
            </dd>
          </div>
          <div>
            <dt>Payment term</dt>
            <dd className="mono">{ledger.paymentTermDays} days</dd>
          </div>
        </dl>
      </Card>

      <CreditRecord {...props} />

      <PlaceOrder {...props} disabled={!account.active} discountBps={typeof discount === 'bigint' ? discount : undefined} />

      <Card
        wide
        title="Your orders"
        label={<Label>{myOrders.length} placed</Label>}
        actions={
          <RevealButton
            label="Reveal my orders"
            handles={myOrders.flatMap((o) => [
              o.accepted,
              o.quantity,
              o.amount,
              ...(o.settled ? [o.paidOnTime, o.collected] : []),
            ])}
            reveal={reveal}
          />
        }
      >
        {myOrders.length === 0 ? (
          <Empty>No orders yet.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Result</th>
                <th>Quantity</th>
                <th>Value</th>
                <th>Due</th>
                <th>Payment</th>
              </tr>
            </thead>
            <tbody>
              {myOrders.map((o) => (
                <tr key={o.id}>
                  <td className="mono">{o.id}</td>
                  <td>
                    <Value handle={o.accepted} revealed={revealed} kind="bool" />
                  </td>
                  <td>
                    <Value handle={o.quantity} revealed={revealed} kind="count" />
                  </td>
                  <td>
                    <Value handle={o.amount} revealed={revealed} kind="money" />
                  </td>
                  <td className="mono">{fmtDate(o.dueAt)}</td>
                  <td>
                    <Settlement
                      order={o}
                      revealed={revealed}
                      onSettle={
                        props.wallet
                          ? async (id) => {
                              try {
                                await settleOrder(props.wallet!, id);
                                await props.refresh();
                                return true;
                              } catch {
                                return false;
                              }
                            }
                          : undefined
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Repay {...props} />
    </div>
  );
}

function PlaceOrder({ ledger, wallet, me, refresh, disabled, discountBps }: ViewProps & {
  disabled: boolean;
  discountBps: bigint | undefined;
}) {
  const [qty, setQty] = useState('100');
  const { state, run } = useAction();
  const n = BigInt(/^\d+$/.test(qty.trim()) ? qty.trim() : '0');
  const list = n * ledger.unitPrice;
  const net = discountBps === undefined ? undefined : (n * ((ledger.unitPrice * (10_000n - discountBps)) / 10_000n));

  return (
    <Card label={<Label dot="lock">Quantity is encrypted</Label>} title="Order on credit">
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!wallet || !me || n === 0n) return;
          const ok = await run('Encrypting your order…', async (report) => {
            const { handles, inputProof } = await encryptUint64(ledgerContract.address, me, [n]);
            report('Confirm in your wallet…');
            const hash = await wallet.writeContract({
              ...ledgerContract,
              functionName: 'placeOrder',
              args: [handles[0]!, inputProof],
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
        <label>
          <span>Quantity ({UNIT_NAME}s)</span>
          <input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} disabled={disabled} />
        </label>
        <p className="small muted">
          List price {fromUnits(list)} cUSDC.{' '}
          {net !== undefined
            ? `With your discount: ${fromUnits(net)} cUSDC.`
            : 'Reveal your terms to see your discounted price.'}
        </p>
        <Button type="submit" disabled={disabled || n === 0n || state.status === 'pending'}>
          Place order
        </Button>
        <TxStatus state={state} />
        <p className="small muted">
          If the order would go over your limit it is recorded as not accepted, with value 0. Reveal it under Your
          orders to see the result.
        </p>
      </form>
    </Card>
  );
}

function Repay({ ledger, wallet, me, revealed, reveal, refresh }: ViewProps) {
  const [amount, setAmount] = useState('50');
  const [balance, setBalance] = useState<Hex>();
  const [last, setLast] = useState<Hex>();
  const [approved, setApproved] = useState<boolean>();
  const [tick, setTick] = useState(0);
  const approve = useAction();
  const pay = useAction();

  useEffect(() => {
    if (!me) return;
    void (async () => {
      const [b, op, l] = await Promise.all([
        publicClient.readContract({ address: ledger.token, abi: confidentialTokenAbi, functionName: 'confidentialBalanceOf', args: [me] }),
        publicClient.readContract({ address: ledger.token, abi: confidentialTokenAbi, functionName: 'isOperator', args: [me, ledgerContract.address] }),
        lastRepaymentOf(me),
      ]);
      setBalance(b);
      setApproved(op);
      setLast(l);
    })().catch(() => undefined);
  }, [me, ledger.token, tick]);

  return (
    <Card
      wide
      label={<Label dot="lock">Paid in confidential USDC</Label>}
      title="Repay the supplier"
      actions={
        balance && (
          <RevealButton label="Reveal balance" handles={[balance, ...(last ? [last] : [])]} reveal={async (hs) => {
            await reveal(hs.filter((h) => h === balance), ledger.token);
            const rest = hs.filter((h) => h !== balance);
            if (rest.length) await reveal(rest);
          }} />
        )
      }
    >
      <dl className="facts">
        <div>
          <dt>Your cUSDC balance</dt>
          <dd>{balance ? <Value handle={balance} revealed={revealed} kind="money" /> : '…'}</dd>
        </div>
        <div>
          <dt>Last repayment</dt>
          <dd>{last ? <Value handle={last} revealed={revealed} kind="money" /> : '—'}</dd>
        </div>
      </dl>

      <div className="steps-inline">
        <div className="step">
          <span className="num">1</span>
          <div>
            <h4>Turn on automatic payments</h4>
            <p className="small muted">
              One approval, valid for 30 days. On each due date Zeash collects what that order still owes, only ever to
              the supplier. Paid on time, your limit grows 10%.
            </p>
            {approved ? (
              <span className="pill">Approved</span>
            ) : (
              <Button
                variant="secondary"
                disabled={approve.state.status === 'pending' || !wallet}
                onClick={async () => {
                  if (!wallet || !me) return;
                  const until = Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60;
                  const ok = await approve.run('Confirm in your wallet…', async (report) => {
                    const hash = await wallet.writeContract({
                      address: ledger.token,
                      abi: confidentialTokenAbi,
                      functionName: 'setOperator',
                      args: [ledgerContract.address, until],
                      account: me,
                      chain: wallet.chain,
                    });
                    report('Waiting for BNB Chain…', hash);
                    await waitForTx(hash);
                    return hash;
                  });
                  if (ok) setTick((t) => t + 1);
                }}
              >
                Approve
              </Button>
            )}
            <TxStatus state={approve.state} />
          </div>
        </div>

        <div className="step">
          <span className="num">2</span>
          <div>
            <h4>Pay</h4>
            <form
              className="form inline"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!wallet || !me) return;
                const ok = await pay.run('Encrypting the amount…', async (report) => {
                  const { handles, inputProof } = await encryptUint64(ledgerContract.address, me, [toUnits(amount)]);
                  report('Confirm in your wallet…');
                  const hash = await wallet.writeContract({
                    ...ledgerContract,
                    functionName: 'repay',
                    args: [handles[0]!, inputProof],
                    account: me,
                    chain: wallet.chain,
                  });
                  report('Waiting for BNB Chain…', hash);
                  await waitForTx(hash);
                  return hash;
                });
                if (ok) {
                  setTick((t) => t + 1);
                  await refresh();
                }
              }}
            >
              <div className="row">
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount in cUSDC" />
                <Button type="submit" disabled={!approved || pay.state.status === 'pending'}>
                  Repay
                </Button>
              </div>
              <TxStatus state={pay.state} />
              <p className="small muted">
                Paying more than you owe moves only what you owe. If your balance is too low, nothing moves. Check
                Last repayment afterwards.
              </p>
            </form>
          </div>
        </div>
      </div>

      <GetTestUsdc {...{ ledger, wallet, me, onDone: () => setTick((t) => t + 1) }} />
    </Card>
  );
}

function GetTestUsdc({ ledger, wallet, me, onDone }: Pick<ViewProps, 'ledger' | 'wallet' | 'me'> & { onDone: () => void }) {
  const [underlying, setUnderlying] = useState<Address>();
  const [plain, setPlain] = useState<bigint>();
  const [amount, setAmount] = useState('100');
  const { state, run } = useAction();

  useEffect(() => {
    if (!me) return;
    void (async () => {
      const u = await publicClient.readContract({ address: ledger.token, abi: confidentialTokenAbi, functionName: 'underlying' });
      setUnderlying(u);
      setPlain(await publicClient.readContract({ address: u, abi: erc20Abi, functionName: 'balanceOf', args: [me] }));
    })().catch(() => undefined);
  }, [me, ledger.token, state.status]);

  if (!underlying) return null;

  return (
    <details className="details">
      <summary>Need test cUSDC? Wrap test USDC</summary>
      <p className="small muted">
        cUSDC is test USDC wrapped into Zama's confidential token. Your test USDC balance:{' '}
        <span className="mono">{plain === undefined ? '…' : fromUnits(plain)}</span>. Test USDC contract:{' '}
        <Addr value={underlying} />
      </p>
      <form
        className="form inline"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!wallet || !me) return;
          const value = toUnits(amount);
          const ok = await run('Approving test USDC…', async (report) => {
            const a = await wallet.writeContract({
              address: underlying,
              abi: erc20Abi,
              functionName: 'approve',
              args: [ledger.token, value],
              account: me,
              chain: wallet.chain,
            });
            report('Waiting for approval…', a);
            await waitForTx(a);
            report('Confirm the wrap in your wallet…');
            const w = await wallet.writeContract({
              address: ledger.token,
              abi: confidentialTokenAbi,
              functionName: 'wrap',
              args: [me, value],
              account: me,
              chain: wallet.chain,
            });
            report('Wrapping…', w);
            await waitForTx(w);
            return w;
          });
          if (ok) onDone();
        }}
      >
        <div className="row">
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="USDC to wrap" />
          <Button type="submit" variant="secondary" disabled={state.status === 'pending' || plain === 0n}>
            Wrap to cUSDC
          </Button>
        </div>
        <TxStatus state={state} />
      </form>
    </details>
  );
}

function CreditRecord({ ledger, wallet, me, revealed, reveal, refresh }: ViewProps) {
  const account = ledger.accounts.find((a) => a.address.toLowerCase() === me!.toLowerCase())!;
  const [viewer, setViewer] = useState('');
  const { state, run } = useAction();
  return (
    <Card
      label={<Label dot="lock">Yours to share</Label>}
      title="Your credit record"
      actions={<RevealButton handles={[account.onTimeCount, account.lateCount]} reveal={reveal} />}
    >
      <dl className="facts">
        <div>
          <dt>Paid on time</dt>
          <dd>
            <Value handle={account.onTimeCount} revealed={revealed} kind="count" />
          </dd>
        </div>
        <div>
          <dt>Late</dt>
          <dd>
            <Value handle={account.lateCount} revealed={revealed} kind="count" />
          </dd>
        </div>
      </dl>
      <p className="small muted">
        Built automatically from your settlements. Share it with a bank or another supplier to prove your track record.
        They see only these two counts, never your limit, discount or orders.
      </p>
      <form
        className="form inline"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!wallet || !me) return;
          const target = viewer.trim() as Address;
          if (!isAddress(target)) return void run('', async () => Promise.reject(new Error('Enter a valid address.')));
          const ok = await run('Confirm in your wallet…', async (report) => {
            const hash = await wallet.writeContract({
              ...ledgerContract,
              functionName: 'shareCreditRecord',
              args: [target],
              account: me,
              chain: wallet.chain,
            });
            report('Waiting for BNB Chain…', hash);
            await waitForTx(hash);
            return hash;
          });
          if (ok) {
            setViewer('');
            await refresh();
          }
        }}
      >
        <div className="row">
          <input className="mono" placeholder="Bank or supplier wallet 0x…" value={viewer} onChange={(e) => setViewer(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={state.status === 'pending' || account.viewers.length >= 5}>
            Share record
          </Button>
        </div>
        <TxStatus state={state} />
        {account.viewers.length > 0 && (
          <p className="small muted">
            Shared with: {account.viewers.map((v) => <Addr key={v} value={v} />).reduce<React.ReactNode[]>((acc, el, i) => (i ? [...acc, ', ', el] : [el]), [])}
          </p>
        )}
      </form>
    </Card>
  );
}
