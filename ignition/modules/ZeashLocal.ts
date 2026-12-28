import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/** Local development only: deploys the test token mock, then ZeashLedger on top of it. */
export default buildModule('ZeashLocalModule', (m) => {
  const token = m.contract('ConfidentialTokenMock');
  const zeashLedger = m.contract('ZeashLedger', [token, 2_000_000n, 30]);
  return { token, zeashLedger };
});
