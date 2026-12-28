/**
 * Zama Protocol in the browser: encrypt inputs and decrypt values the user is allowed to read.
 *
 * - WASM is embedded (no extra files to host) and runs single-threaded, so the app works on any
 *   static host without cross-origin-isolation headers.
 * - One signed decryption permit covers ZeashLedger and the token for a day, so the user signs
 *   once per session, not once per value.
 */
import { bscTestnet as fhevmBscTestnet, sepolia as fhevmSepolia } from '@fhevm/sdk/chains';
import { createFhevmClient, hasFhevmRuntimeConfig, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { type Address, type Hex, type WalletClient, createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';

import { publicClient } from './chain';
import { SEPOLIA_RPC_URL } from './config';

const ZERO_HANDLE = /^0x0{64}$/i;

type Client = ReturnType<typeof createFhevmClient>;
type Permit = { key: string; expiresAt: number; transportKeyPair: unknown; signedPermit: unknown };

let clientPromise: Promise<Client> | undefined;
let permit: Permit | undefined;

export function getFhe(): Promise<Client> {
  clientPromise ??= (async () => {
    if (!hasFhevmRuntimeConfig()) {
      setFhevmRuntimeConfig({ wasmAssetLoadMode: 'embedded-base64', singleThread: true });
    }
    // BSC testnet has no key registry of its own: the SDK verifies Zama's encryption key against
    // the KMSGeneration contract on Ethereum Sepolia (read-only, no wallet needed).
    const sepoliaClient = createPublicClient({ chain: sepolia, transport: http(SEPOLIA_RPC_URL) });
    const client = createFhevmClient({
      publicClient: publicClient as never,
      chain: fhevmBscTestnet,
      options: { keyVerification: { chain: fhevmSepolia, client: sepoliaClient as never } },
    });
    await client.ready;
    return client;
  })();
  clientPromise.catch(() => (clientPromise = undefined));
  return clientPromise;
}

export const isUnset = (handle: string | undefined) => !handle || ZERO_HANDLE.test(handle);

/** Encrypt uint64 values for `contract`, bound to `user`. One proof covers all values. */
export async function encryptUint64(contract: Address, user: Address, values: bigint[]) {
  const fhe = await getFhe();
  const result = await fhe.encryptValues({
    values: values.map((value) => ({ type: 'euint64', value })),
    contractAddress: contract,
    userAddress: user,
  });
  return { handles: result.encryptedValues.map((v) => v as unknown as Hex), inputProof: result.inputProof as Hex };
}

/**
 * Decrypt handles that `wallet` may read under `contract`. Returns values in the same order:
 * bigint for numbers, boolean for ebool, undefined for handles that were never set.
 */
export async function userDecrypt(
  wallet: WalletClient & { account: { address: Address } },
  contract: Address,
  permitContracts: Address[],
  handles: Hex[],
): Promise<(bigint | boolean | undefined)[]> {
  const wanted = handles.map((h, i) => ({ h, i })).filter(({ h }) => !isUnset(h));
  const out: (bigint | boolean | undefined)[] = handles.map(() => undefined);
  if (wanted.length === 0) return out;

  const fhe = await getFhe();
  const p = await getPermit(fhe, wallet, permitContracts);
  const values = await fhe.decryptValues({
    encryptedValues: wanted.map(({ h }) => h),
    contractAddress: contract,
    transportKeyPair: p.transportKeyPair as never,
    signedPermit: p.signedPermit as never,
  });
  values.forEach((v, n) => {
    out[wanted[n]!.i] = (v as { value: bigint | boolean }).value;
  });
  return out;
}

async function getPermit(
  fhe: Client,
  wallet: WalletClient & { account: { address: Address } },
  contracts: Address[],
): Promise<Permit> {
  const key = `${wallet.account.address}:${[...contracts].sort().join(',')}`.toLowerCase();
  const now = Math.floor(Date.now() / 1000);
  if (permit && permit.key === key && permit.expiresAt > now + 60) return permit;

  const transportKeyPair = await fhe.generateTransportKeyPair();
  const durationSeconds = 24 * 60 * 60;
  // A small margin keeps the permit valid even if the chain's clock is a little behind this computer's.
  const startTimestamp = now - 120;
  const signedPermit = await fhe.signLegacyDecryptionPermit({
    contractAddresses: contracts,
    startTimestamp,
    durationSeconds,
    signerAddress: wallet.account.address,
    signer: wallet,
    transportKeyPair,
  });
  permit = { key, expiresAt: startTimestamp + durationSeconds, transportKeyPair, signedPermit };
  return permit;
}

export function forgetPermit() {
  permit = undefined;
}
