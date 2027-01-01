import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Address, Hex, WalletClient } from 'viem';

import { connectWallet } from './chain';
import { LEDGER_ADDRESS } from './config';
import { forgetPermit, userDecrypt } from './fhe';
import { type LedgerState, loadLedger } from './ledger';
import { Addr, Button, Label, Notice, explain } from './ui';
import { DistributorView } from './views/DistributorView';
import { LenderView } from './views/LenderView';
import { PublicView } from './views/PublicView';
import { SupplierView } from './views/SupplierView';
import { TrialView } from './trial/TrialView';

export type Wallet = WalletClient & { account: { address: Address } };
type Tab = 'public' | 'supplier' | 'distributor' | 'lender';

export type Revealed = Record<string, bigint | boolean | undefined>;
export type RevealFn = (handles: Hex[], contract?: Address) => Promise<void>;

export type ViewProps = {
  ledger: LedgerState;
  wallet: Wallet | undefined;
  me: Address | undefined;
  revealed: Revealed;
  reveal: RevealFn;
  refresh: () => Promise<void>;
};

export function App() {
  const [ledger, setLedger] = useState<LedgerState>();
  const [loadError, setLoadError] = useState<string>();
  const [wallet, setWallet] = useState<Wallet>();
  const [tab, setTab] = useState<Tab>('public');
  const [revealed, setRevealed] = useState<Revealed>({});
  const [connectError, setConnectError] = useState<string>();
  const [trial, setTrial] = useState(() => window.location.hash === '#trial');

  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === '#trial') setTrial(true);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const refresh = useCallback(async () => {
    try {
      setLedger(await loadLedger());
      setLoadError(undefined);
    } catch (err) {
      setLoadError(explain(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    window.ethereum?.on?.('accountsChanged', () => {
      forgetPermit();
      setWallet(undefined);
      setRevealed({});
    });
  }, []);

  const me = wallet?.account.address;

  const role = useMemo<Tab>(() => {
    if (!ledger || !me) return 'public';
    const m = me.toLowerCase();
    if (ledger.supplier.toLowerCase() === m) return 'supplier';
    if (ledger.accounts.some((a) => a.address.toLowerCase() === m)) return 'distributor';
    if (ledger.lender.toLowerCase() === m) return 'lender';
    return 'public';
  }, [ledger, me]);

  async function onConnect() {
    setConnectError(undefined);
    try {
      setWallet(await connectWallet());
    } catch (err) {
      setConnectError(explain(err));
    }
  }

  async function onSwitch() {
    setConnectError(undefined);
    try {
      // Lets the user pick which MetaMask account this site uses.
      await window.ethereum?.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
      forgetPermit();
      setRevealed({});
      setWallet(await connectWallet());
    } catch (err) {
      setConnectError(explain(err));
    }
  }

  async function onDisconnect() {
    // Also asks MetaMask to drop this site's access, so the next connect starts fresh.
    try {
      await window.ethereum?.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] });
    } catch {
      // Older wallets don't support revoking; clearing the app state is enough.
    }
    forgetPermit();
    setRevealed({});
    setWallet(undefined);
    setTab('public');
  }

  useEffect(() => {
    if (me) setTab(role === 'public' ? 'distributor' : role);
  }, [me, role]);

  const reveal: RevealFn = useCallback(
    async (handles, contract) => {
      if (!wallet || !ledger) throw new Error('Connect your wallet first.');
      const target = contract ?? LEDGER_ADDRESS;
      const values = await userDecrypt(wallet, target, [LEDGER_ADDRESS, ledger.token], handles);
      setRevealed((prev) => {
        const next = { ...prev };
        handles.forEach((h, i) => (next[h.toLowerCase()] = values[i]));
        return next;
      });
    },
    [wallet, ledger],
  );

  const props: ViewProps | undefined = ledger && { ledger, wallet, me, revealed, reveal, refresh };

  return (
    <>
      <div className="dark">
        <nav className="nav page">
          <a className="brand" href="#top">
            <Mark />
            Zeash
          </a>
          <div className="nav-links">
            <a href="#app">Dashboard</a>
            <a href="#proof">Proof</a>
            <a href="#how">How it works</a>
          </div>
          {me ? (
            <div className="wallet">
              <Label dot="live">{role === 'public' ? 'Guest' : role}</Label>
              <Addr value={me} />
              <button className="switch" onClick={() => void onSwitch()} title="Use another MetaMask account">
                Switch
              </button>
              <button className="switch ghost" onClick={() => void onDisconnect()} title="Disconnect this wallet">
                Disconnect
              </button>
            </div>
          ) : (
            <Button onClick={onConnect}>Connect wallet</Button>
          )}
        </nav>

        <header className="hero page" id="top">
          <div className="hero-copy">
            <Label dot="seal">Live on BNB Chain testnet · Zama FHE</Label>
            <h1>
              Private credit terms, <em>on-chain.</em>
            </h1>
            <p className="lede">
              A supplier gives each distributor its own credit limit and discount. Orders and repayments settle on
              BNB Chain, and every number stays encrypted. Rival distributors see only sealed values.
            </p>
            <div className="hero-cta">
              <a className="btn btn-primary btn-arrow" href="#app">
                Open the dashboard <span className="arrow">→</span>
              </a>
              <a className="btn btn-dark" href="#trial">
                Try it without a wallet
              </a>
            </div>
            {connectError && <Notice tone="warn">{connectError}</Notice>}
          </div>
          <Waybill />
        </header>
      </div>

      <div className="page">
        <section className="stats">
          <Stat k="Distributors on the ledger" v={ledger ? String(ledger.accounts.length) : '…'} />
          <Stat k="Orders placed" v={ledger ? String(ledger.orders.length) : '…'} />
          <Stat k="Terms visible to rivals" v="0" accent />
        </section>

        <main id="app" className="app">
          <span id="trial" className="anchor" />
          <h2 className="two-tone">
            Dashboard. <span>One ledger, four views. Pick yours.</span>
          </h2>
          <div className="mode" role="tablist" aria-label="Live or trial">
            <button role="tab" aria-selected={!trial} className={!trial ? 'mode-btn active' : 'mode-btn'} onClick={() => setTrial(false)}>
              Live on BNB testnet
            </button>
            <button role="tab" aria-selected={trial} className={trial ? 'mode-btn active' : 'mode-btn'} onClick={() => setTrial(true)}>
              Try without a wallet
            </button>
          </div>
          {trial ? (
            <TrialView />
          ) : (
          <>
          <div className="tabs" role="tablist">
            {(
              [
                ['public', 'What the chain shows'],
                ['supplier', 'Supplier'],
                ['distributor', 'Distributor'],
                ['lender', 'Lender'],
              ] as [Tab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                role="tab"
                aria-selected={tab === key}
                className={tab === key ? 'tab active' : 'tab'}
                onClick={() => setTab(key)}
              >
                {label}
                {role === key && me && <span className="tab-you">you</span>}
              </button>
            ))}
            <button className="tab refresh" onClick={() => void refresh()} title="Reload from chain">
              Refresh
            </button>
          </div>

          {loadError && (
            <Notice tone="warn">
              Could not read the ledger: {loadError}. Check your connection and press Refresh.
            </Notice>
          )}
          {!ledger && !loadError && <p className="empty">Reading the ledger from BNB Chain…</p>}

          {props && tab === 'public' && <PublicView {...props} />}
          {props && tab === 'supplier' && <SupplierView {...props} />}
          {props && tab === 'distributor' && <DistributorView {...props} />}
          {props && tab === 'lender' && <LenderView {...props} />}
          </>
          )}
        </main>

        <section className="proof" id="proof">
          <h2 className="two-tone">
            Proof. <span>Everything here can be checked.</span>
          </h2>
          <div className="proof-grid">
            <div className="panel panel-wide">
              <div className="panel-body">
                <Label dot="seal">Contract on BscScan</Label>
                <a className="panel-addr mono" href={`https://testnet.bscscan.com/address/${LEDGER_ADDRESS}`} target="_blank" rel="noreferrer">
                  {LEDGER_ADDRESS}
                </a>
                <div className="code mono">
                  <span className="c-muted">// every order, priced and checked on ciphertext</span>
                  <br />
                  unitNet = unitPrice × (10000 − <span className="c-seal">discount</span>) ÷ 10000
                  <br />
                  owed = <span className="c-seal">qty</span> × unitNet
                  <br />
                  accepted = <span className="c-seal">outstanding</span> + owed ≤ <span className="c-seal">limit</span>
                  <br />
                  added = accepted ? owed : 0 <span className="c-muted">// never reverts</span>
                </div>
              </div>
              <p className="caption">
                <b>Live, not a mock-up.</b> The ledger is deployed on BNB Chain testnet. Sealed values are real Zama
                ciphertext handles you can look up yourself.
              </p>
            </div>
            <div className="panel">
              <div className="panel-body center">
                <span className="panel-num mono">22/22</span>
                <Label>Tests passing</Label>
              </div>
              <p className="caption">
                <b>Privacy and automation are tested.</b> Rivals, outsiders and the lender can't decrypt what isn't
                theirs; collection, credit growth and late freezes behave as described.
              </p>
            </div>
            <div className="panel">
              <div className="panel-body center">
                <span className="panel-num mono">2.7M</span>
                <Label>of 20M FHE budget per transaction</Label>
              </div>
              <p className="caption">
                <b>Fits with room to spare.</b> An order and an automatic collection each use about 14% of Zama's
                per-transaction budget.
              </p>
            </div>
          </div>
        </section>

        <section className="how" id="how">
          <h2 className="two-tone">
            How it works. <span>Four steps, every number sealed.</span>
          </h2>
          <ol className="steps">
            <li>
              <span className="num">01</span>
              <h4>Supplier sets private terms</h4>
              <p>Each distributor's credit limit and discount are encrypted in the supplier's browser before they reach the chain.</p>
            </li>
            <li>
              <span className="num">02</span>
              <h4>Distributor orders on credit</h4>
              <p>The contract prices the order with the hidden discount and checks the hidden limit. An order over the limit records 0 and never reverts, so nothing leaks.</p>
            </li>
            <li>
              <span className="num">03</span>
              <h4>Collection runs itself</h4>
              <p>On the due date, anyone (or a bot) triggers collection from the distributor's approved cUSDC. Paid on time, the limit grows 10%. Late, new orders freeze. All encrypted.</p>
            </li>
            <li>
              <span className="num">04</span>
              <h4>Credit you can carry</h4>
              <p>Each distributor builds a private on-time record it can share with a bank. A lender can see the supplier's total book, never one customer.</p>
            </li>
          </ol>
          <p className="small muted limits">
            Zama hides amounts, not who or when: addresses, timing and the number of orders stay public. Testnet only,
            unaudited.
          </p>
        </section>
      </div>

      <footer className="footer-dark">
        <div className="page footer-inner">
          <a className="brand" href="#top">
            <Mark />
            Zeash
          </a>
          <span>BNB Chain Privacy Hackathon · Zama track</span>
          <span className="mono">
            Ledger <Addr value={LEDGER_ADDRESS} />
          </span>
        </div>
      </footer>
    </>
  );
}

function Mark() {
  return (
    <svg className="mark" width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="currentColor" />
      <path d="M10 10h12L10 22h12" stroke="var(--mark-ink)" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Hero visual: one delivery note, seen by the supplier and by everyone else. */
function Waybill() {
  const rows: [string, string, string][] = [
    ['Credit limit', '500.00 cUSDC', '0x3d6a…cad2'],
    ['Discount', '10.00%', '0x6a01…1fcc'],
    ['Order', '100 bags', '0xf433…68b9'],
    ['Value', '180.00 cUSDC', '0x7ad0…99d8'],
    ['Result', 'Accepted', '0x4c00…61cc'],
  ];
  return (
    <div className="waybill" aria-label="The same order as the supplier sees it and as the public sees it">
      <div className="waybill-head">
        <span className="mono">EXAMPLE DELIVERY NOTE</span>
        <span className="mono muted">Agbor factory → Distributor B</span>
      </div>
      <div className="waybill-cols">
        <div>
          <Label dot="live">The two parties see</Label>
        </div>
        <div>
          <Label dot="seal">The public sees</Label>
        </div>
      </div>
      {rows.map(([k, clear, sealed]) => (
        <div className="waybill-row" key={k}>
          <span className="wk">{k}</span>
          <span className="wv mono">{clear}</span>
          <span className="ws mono">
            <i className="seal-dot" />
            {sealed}
          </span>
        </div>
      ))}
      <div className="stamp" aria-hidden="true">
        SEALED
        <small>Zama FHE</small>
      </div>
    </div>
  );
}

function Stat({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="stat">
      <span className={accent ? 'stat-v accent' : 'stat-v'}>{v}</span>
      <span className="label">{k}</span>
    </div>
  );
}
