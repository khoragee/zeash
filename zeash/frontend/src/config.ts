import type { Address } from 'viem';

/** ZeashLedger on BNB Smart Chain testnet (chain 97). Override with VITE_ZEASH_LEDGER. */
export const LEDGER_ADDRESS = (import.meta.env.VITE_ZEASH_LEDGER ??
  '0xE960Cf4234c6A099779551A172c36F21B3A8a7EE') as Address;

export const CHAIN_ID = 97;
export const RPC_URL = (import.meta.env.VITE_BSC_TESTNET_RPC ?? 'https://bsc-testnet-dataseed.bnbchain.org') as string;
/**
 * Read-only Ethereum Sepolia RPC. Zama's testnet key registry (KMSGeneration) lives on Sepolia, and the SDK
 * checks the encryption key against it before encrypting on BSC testnet. Needs CORS; override with VITE_SEPOLIA_RPC.
 */
export const SEPOLIA_RPC_URL = (import.meta.env.VITE_SEPOLIA_RPC ??
  'https://ethereum-sepolia-rpc.publicnode.com') as string;

export const EXPLORER = 'https://testnet.bscscan.com';

/** cUSDC has 6 decimals. */
export const TOKEN_DECIMALS = 6;

/** What one unit is called in the UI. Zeash prices goods per unit; the demo sells bags of sachet water. */
export const UNIT_NAME = 'bag';
