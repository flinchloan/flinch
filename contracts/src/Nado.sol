// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}

/// The parts of Nado's Endpoint contract a loan needs.
interface INadoEndpoint {
    function depositCollateral(bytes12 name, uint32 productId, uint128 amount) external;
    /// Queued on chain, normally picked up by Nado's sequencer within seconds.
    /// If the sequencer ignores it, anyone can force it through after three days.
    function submitSlowModeTransaction(bytes calldata transaction) external;
}

/// Token calls that also work with tokens that return nothing.
library SafeToken {
    error TokenCallFailed();

    function send(IERC20 t, address to, uint256 amount) internal {
        _call(t, abi.encodeWithSignature("transfer(address,uint256)", to, amount));
    }

    /// Same as `send`, but says no instead of stopping everything.
    function trySend(IERC20 t, address to, uint256 amount) internal returns (bool) {
        (bool ok, bytes memory out) = address(t).call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        return ok && (out.length == 0 || abi.decode(out, (bool)));
    }

    function pull(IERC20 t, address from, address to, uint256 amount) internal {
        _call(t, abi.encodeWithSignature("transferFrom(address,address,uint256)", from, to, amount));
    }

    function allow(IERC20 t, address spender, uint256 amount) internal {
        _call(t, abi.encodeWithSignature("approve(address,uint256)", spender, amount));
    }

    function _call(IERC20 t, bytes memory data) private {
        (bool ok, bytes memory out) = address(t).call(data);
        if (!ok || address(t).code.length == 0 || (out.length != 0 && !abi.decode(out, (bool)))) revert TokenCallFailed();
    }
}
