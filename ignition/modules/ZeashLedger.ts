import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/**
 * Deploys ZeashLedger against an existing ERC-7984 token.
 * On BSC testnet, use Zama's cUSDCMock (see ignition/parameters/bscTestnet.json).
 */
export default buildModule('ZeashLedgerModule', (m) => {
  const token = m.getParameter<string>('token');
  const unitPrice = m.getParameter<bigint>('unitPrice', 2_000_000n); // 2.00 cUSDC per unit
  const paymentTermDays = m.getParameter<number>('paymentTermDays', 30);

  const zeashLedger = m.contract('ZeashLedger', [token, unitPrice, paymentTermDays]);
  return { zeashLedger };
});
