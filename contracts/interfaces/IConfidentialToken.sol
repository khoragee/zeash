// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @notice The slice of ERC-7984 that ZeashLedger needs.
/// Matches Zama's cUSDCMock on BSC testnet and OpenZeppelin's ERC7984.
interface IConfidentialToken {
    function isOperator(address holder, address spender) external view returns (bool);

    /// @dev The caller must hold ACL access to `amount`. Returns the amount actually moved
    /// (0 if `from` holds too little), readable by the caller in the same transaction.
    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64);
}
