import {
  type Address,
  type Hash,
  type WalletClient,
  createPublicClient,
  createWalletClient,
  custom,
  formatUnits,
  http,
  parseUnits,
} from 'viem';
import { bscTestnet } from 'viem/chains';

import { CHAIN_ID, EXPLORER, RPC_URL, TOKEN_DECIMALS } from './config';

type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };

declare global {
  interface Window {
    ethereum?: Eip1193 & { on?(event: string, cb: (...args: unknown[]) => void): void };
  }
}

export const chain = { ...bscTestnet, rpcUrls: { default: { http: [RPC_URL] } } };

export const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });

export async function connectWallet(): Promise<WalletClient & { account: { address: Address } }> {
  if (!window.ethereum) throw new Error('No wallet found. Install MetaMask, then reload this page.');
  const [address] = (await window.ethereum.request({ method: 'eth_requestAccounts' })) as Address[];
  if (!address) throw new Error('The wallet did not share an account.');
  await ensureBscTestnet();
  return createWalletClient({ account: address, chain, transport: custom(window.ethereum) }) as WalletClient & {
    account: { address: Address };
  };
}

async function ensureBscTestnet() {
  const eth = window.ethereum!;
  const current = Number(await eth.request({ method: 'eth_chainId' }));
  if (current === CHAIN_ID) return;
  const hexId = `0x${CHAIN_ID.toString(16)}`;
  try {
    await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId }] });
  } catch (err) {
    if ((err as { code?: number }).code !== 4902) throw err;
    await eth.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: hexId,
          chainName: 'BNB Smart Chain Testnet',
          nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
          rpcUrls: [RPC_URL],
          blockExplorerUrls: [EXPLORER],
        },
      ],
    });
  }
}

export async function waitForTx(hash: Hash) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`Transaction failed: ${EXPLORER}/tx/${hash}`);
  return receipt;
}

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER}/address/${address}`;

export const toUnits = (amount: string) => parseUnits(amount.trim() || '0', TOKEN_DECIMALS);
export const fromUnits = (amount: bigint) =>
  Number(formatUnits(amount, TOKEN_DECIMALS)).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const short = (value: string, head = 6, tail = 4) =>
  value.length <= head + tail + 2 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;
