// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20, INadoEndpoint, SafeToken} from "./Nado.sol";
import {FlinchLoan} from "./FlinchLoan.sol";

/// @title Opens loans. UNAUDITED PROTOTYPE, testnet only.
/// @notice Holds no money and has no owner. Each loan is its own contract that only its borrower controls.
contract FlinchFactory {
    using SafeToken for IERC20;

    INadoEndpoint public immutable endpoint;
    IERC20 public immutable usdt0;
    IERC20 public immutable btc;

    mapping(address borrower => address[]) private _loans;
    address[] private _all;

    event Opened(address indexed borrower, address loan, uint256 btcIn, uint256 borrow, address guard);

    constructor(INadoEndpoint endpoint_, IERC20 usdt0_, IERC20 btc_) {
        endpoint = endpoint_;
        usdt0 = usdt0_;
        btc = btc_;
    }

    /// Put up `btcIn` and ask for `borrow` dollars. Approve this contract for the bitcoin, plus 2 USDT0 for
    /// Nado's request fees (1 if there's no guard). The dollars land in the loan contract; `collect` pays them out.
    function open(uint128 btcIn, uint128 borrow, address guard) external returns (FlinchLoan loan) {
        loan = new FlinchLoan(endpoint, usdt0, btc, msg.sender);
        _loans[msg.sender].push(address(loan));
        _all.push(address(loan));
        btc.pull(msg.sender, address(loan), btcIn);
        usdt0.pull(msg.sender, address(loan), (guard == address(0) ? 1 : 2) * loan.REQUEST_FEE());
        loan.start(btcIn, borrow, guard);
        emit Opened(msg.sender, address(loan), btcIn, borrow, guard);
    }

    function loansOf(address borrower) external view returns (address[] memory) {
        return _loans[borrower];
    }

    /// Every loan, oldest first, in pages. This is how the watchdog finds them.
    function allLoans(uint256 from, uint256 max) external view returns (address[] memory page, uint256 total) {
        total = _all.length;
        uint256 n = from >= total ? 0 : total - from;
        if (n > max) n = max;
        page = new address[](n);
        for (uint256 i; i < n; i++) page[i] = _all[from + i];
    }
}
