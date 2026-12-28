import { type ReactNode, useState } from 'react';
import { BaseError, ContractFunctionRevertedError } from 'viem';

import { addressUrl, short, txUrl } from './chain';

export function Label({ children, dot }: { children: ReactNode; dot?: 'live' | 'lock' | 'muted' | 'seal' }) {
  return (
    <span className="label">
      {dot && <span className={`dot dot-${dot}`} />}
      {children}
    </span>
  );
}

export function Addr({ value, me }: { value: string; me?: string }) {
  const isMe = me && value.toLowerCase() === me.toLowerCase();
  return (
    <a className="mono addr" href={addressUrl(value)} target="_blank" rel="noreferrer">
      {short(value)}
      {isMe && <span className="you">you</span>}
    </a>
  );
}

/** A ciphertext handle as the public sees it. */
export function Sealed({ handle }: { handle: string }) {
  return (
    <span className="sealed mono" title={handle}>
      <LockIcon />
      {short(handle, 6, 4)}
    </span>
  );
}

export function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="2" fill="currentColor" />
      <path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" stroke="currentColor" strokeWidth="1.6" fill="none" />
    </svg>
  );
}

export function Card({ title, label, children, actions, wide }: {
  title?: string;
  label?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  wide?: boolean;
}) {
  return (
    <section className={wide ? 'card wide' : 'card'}>
      {(title || label || actions) && (
        <header className="card-head">
          <div>
            {label && <div className="card-label">{label}</div>}
            {title && <h3>{title}</h3>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <div className={`notice notice-${tone}`}>{children}</div>;
}

export type TxState = { status: 'idle' | 'pending' | 'done' | 'error'; message?: string; hash?: string };

/** Runs one user action and reports progress in plain words. */
export function useAction() {
  const [state, setState] = useState<TxState>({ status: 'idle' });
  async function run(step: string, fn: (report: (msg: string, hash?: string) => void) => Promise<string | void>) {
    setState({ status: 'pending', message: step });
    try {
      const hash = await fn((message, h) => setState({ status: 'pending', message, hash: h }));
      setState({ status: 'done', message: 'Done.', hash: hash || undefined });
      return true;
    } catch (err) {
      setState({ status: 'error', message: explain(err) });
      return false;
    }
  }
  return { state, run, reset: () => setState({ status: 'idle' }) };
}

export function TxStatus({ state }: { state: TxState }) {
  if (state.status === 'idle') return null;
  return (
    <div className={`tx tx-${state.status}`} role="status">
      {state.status === 'pending' && <span className="spinner" />}
      <span>{state.message}</span>
      {state.hash && (
        <a href={txUrl(state.hash)} target="_blank" rel="noreferrer" className="mono">
          View on BscScan ↗
        </a>
      )}
    </div>
  );
}

export function Button({ children, variant = 'primary', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  return (
    <button className={`btn btn-${variant}`} {...rest}>
      {children}
    </button>
  );
}

export function explain(err: unknown): string {
  if (err instanceof BaseError) {
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      const known: Record<string, string> = {
        NotSupplier: 'Only the supplier wallet can do this.',
        NotActiveDistributor: 'This wallet is not an active distributor. Ask the supplier to set your terms.',
        UnknownDistributor: 'This wallet has no account with the supplier yet.',
        InvalidAddress: 'That address is not valid for this action.',
        PriceOutOfRange: 'That price is outside the allowed range.',
        RepaymentNotAuthorized: 'Approve Zeash to move your cUSDC first (step 1 above).',
      };
      if (name && known[name]) return known[name];
      if (name) return `The contract refused: ${name}.`;
    }
    if (/User (rejected|denied)/i.test(err.message)) return 'You cancelled in your wallet.';
    return err.shortMessage;
  }
  if (err instanceof Error) {
    if (/User (rejected|denied)/i.test(err.message)) return 'You cancelled in your wallet.';
    return err.message;
  }
  return String(err);
}
