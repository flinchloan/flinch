// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20, INadoEndpoint, SafeToken} from "./Nado.sol";
import {FlinchLoan} from "./FlinchLoan.sol";

/// @title Opens loans. UNAUDITED. Not for other people's money until an outside audit is done.
/// @notice Holds no money and has no owner. Each loan is its own contract that only its borrower controls.
/// Its limits can't be changed, by us or anyone. Raising them means putting up a new factory; old loans carry on.
contract FlinchFactory {
    using SafeToken for IERC20;

    INadoEndpoint public immutable endpoint;
    IERC20 public immutable usdt0;
    IERC20 public immutable btc;
    /// The most bitcoin one loan can open with.
    uint256 public immutable maxLoan;
    /// The most bitcoin this factory will ever open loans with, all added up. Closing a loan doesn't make room.
    /// Each loan can add as much again as it opened with, to save itself, so Flinch can never take in more than twice this.
    uint256 public immutable maxTotal;
    uint256 public opened;
    /// Where the 1% a year goes, for every loan opened here. It can't be changed either.
    address public immutable feeTo;

    mapping(address borrower => address[]) private _loans;
    address[] private _all;

    event Opened(address indexed borrower, address loan, uint256 btcIn, uint256 borrow, address guard);

    error LoanTooBig();
    error FactoryFull();
    error NoFeeWallet();

    constructor(INadoEndpoint endpoint_, IERC20 usdt0_, IERC20 btc_, uint256 maxLoan_, uint256 maxTotal_, address feeTo_) {
        if (feeTo_ == address(0)) revert NoFeeWallet();
        endpoint = endpoint_;
        usdt0 = usdt0_;
        btc = btc_;
        maxLoan = maxLoan_;
        maxTotal = maxTotal_;
        feeTo = feeTo_;
    }

    /// Put up `btcIn` and ask for `borrow` dollars. Approve this contract for the bitcoin, plus 2 USDT0 for
    /// Nado's request fees (1 if there's no guard). The dollars land in the loan contract; `collect` pays them out.
    function open(uint128 btcIn, uint128 borrow, address guard) external returns (FlinchLoan loan) {
        if (btcIn > maxLoan) revert LoanTooBig();
        opened += btcIn;
        if (opened > maxTotal) revert FactoryFull();
        loan = new FlinchLoan(endpoint, usdt0, btc, msg.sender, 2 * uint256(btcIn), feeTo);
        _loans[msg.sender].push(address(loan));
        _all.push(address(loan));
        btc.pull(msg.sender, address(loan), btcIn);
        usdt0.pull(msg.sender, address(loan), (guard == address(0) ? 1 : 2) * loan.REQUEST_FEE());
        loan.start(btcIn, borrow, guard);
        emit Opened(msg.sender, address(loan), btcIn, borrow, guard);
    }

    /// The biggest loan that can open right now, in bitcoin.
    function room() external view returns (uint256) {
        uint256 left = maxTotal - opened;
        return left < maxLoan ? left : maxLoan;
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
