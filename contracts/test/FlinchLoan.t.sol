// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20, INadoEndpoint} from "../src/Nado.sol";
import {FlinchLoan} from "../src/FlinchLoan.sol";
import {FlinchFactory} from "../src/FlinchFactory.sol";

interface VM {
    function createSelectFork(string calldata, uint256) external returns (uint256);
    function warp(uint256) external;
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function expectRevert(bytes4) external;
    function mockCallRevert(address, bytes calldata, bytes calldata) external;
    function load(address, bytes32) external view returns (bytes32);
}
interface IMock is IERC20 { function mint(address, uint256) external; }
interface IEndpointX is INadoEndpoint {
    struct Tx { uint64 executableAt; address sender; bytes tx; }
    function getSlowModeTx(uint64) external view returns (Tx memory, uint64, uint64);
    function executeSlowModeTransaction() external;
    function getPriceX18(uint32) external returns (int128);
}
interface ISpot { struct B { int128 amount; } function getBalance(uint32, bytes32) external view returns (B memory); }

/// Runs against a copy of the chain, with Nado's own deployed contracts doing the lending.
/// The two contracts at the bottom run every test twice: on Ink's test network, and on the real one.
abstract contract FlinchLoanTest {
    VM constant vm = VM(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);
    IEndpointX internal EP;
    ISpot internal SPOT;
    IERC20 internal USD;
    IERC20 internal BTC;
    uint256 constant MAX_LOAN = 0.1e8;
    uint256 constant MAX_TOTAL = 0.25e8;
    address constant ANA = address(0xA11A);
    address constant THIEF = address(0xBAD);
    address constant GUARD = address(0x6A6D);
    address constant FEES = address(0xFEE5);
    FlinchFactory f;
    FlinchLoan loan;
    uint256 price;

    function setUp() public {
        _network();
        f = new FlinchFactory(EP, USD, BTC, MAX_LOAN, MAX_TOTAL, FEES);
        _give(BTC, ANA, 1e8);
        _give(USD, ANA, 100_000e6);
        vm.startPrank(ANA);
        BTC.approve(address(f), type(uint256).max);
        USD.approve(address(f), type(uint256).max);
        vm.stopPrank();
        price = uint256(int256(EP.getPriceX18(1))) / 1e18;
    }

    function _network() internal virtual;
    function _give(IERC20 token, address to, uint256 amount) internal virtual;

    function _open(uint256 pct, address guard) internal returns (uint128 borrow) {
        borrow = uint128(price * 1e6 / 10 * pct / 100); // 0.1 BTC of collateral
        vm.prank(ANA);
        loan = f.open(0.1e8, borrow, guard);
        vm.startPrank(ANA);
        BTC.approve(address(loan), type(uint256).max);
        USD.approve(address(loan), type(uint256).max);
        vm.stopPrank();
        _process();
    }

    /// Stands in for Nado's sequencer: run everything waiting in the queue.
    function _process() internal {
        (, uint64 upTo, uint64 count) = EP.getSlowModeTx(0);
        vm.warp(block.timestamp + 3 days + 1);
        for (; upTo < count; upTo++) EP.executeSlowModeTransaction{gas: 12_000_000}();
    }

    function _bal(uint32 id) internal view returns (int256) { return SPOT.getBalance(id, loan.accountId("default")).amount; }

    /// Nado has no public getter for the linked key, so read its storage (mapping at slot 168 in this version).
    function _signerIs(address who) internal view returns (bool) {
        return vm.load(address(EP), keccak256(abi.encode(loan.accountId("default"), uint256(168)))) == bytes32(uint256(uint160(who)));
    }

    /// Nado rounds balances down by a wei.
    function _near(int256 a, int256 b) internal pure returns (bool) { return a <= b && b - a < 1e6; }

    function test_open_paysTheLoanToTheBorrowerOnly() public {
        uint128 borrow = _open(60, GUARD);
        require(USD.balanceOf(address(loan)) == borrow, "loan did not arrive");
        require(_bal(0) < 0 && _near(_bal(1), 0.1e18), "wrong books on Nado");
        require(_signerIs(GUARD), "guard not linked");
        uint256 before = USD.balanceOf(ANA);
        vm.prank(THIEF);
        loan.collect(USD);
        require(USD.balanceOf(ANA) == before + borrow && USD.balanceOf(THIEF) == 0, "paid the wrong person");
        require(f.loansOf(ANA)[0] == address(loan), "not listed");
    }

    function test_open_withoutGuard() public {
        uint128 borrow = _open(60, address(0));
        require(USD.balanceOf(address(loan)) == borrow && loan.guard() == address(0), "plain loan failed");
        require(_signerIs(address(0)), "someone is linked");
    }

    function test_nadoRefusesTooMuchDebt_andBitcoinStaysSafe() public {
        _open(99, GUARD);
        require(USD.balanceOf(address(loan)) == 0 && _bal(0) >= 0, "lent too much");
        vm.prank(ANA);
        loan.withdraw(1, 0.1e8);
        _process();
        loan.collect(BTC);
        require(BTC.balanceOf(ANA) == 1e8, "bitcoin stuck");
    }

    function test_repayEverything_andGetAllBitcoinBack() public {
        _open(60, GUARD);
        loan.collect(USD);
        uint128 owed = uint128(uint256(-_bal(0)) / 1e12) + 10e6;
        vm.startPrank(ANA);
        loan.repay(owed);
        loan.withdraw(1, 0.1e8);
        vm.stopPrank();
        _process();
        loan.collect(BTC);
        require(BTC.balanceOf(ANA) == 1e8, "bitcoin not returned");
        uint128 left = uint128(uint256(_bal(0)) / 1e12);
        vm.prank(ANA);
        loan.withdraw(0, left);
        _process();
        require(USD.balanceOf(address(loan)) == left, "overpayment stuck");
    }

    function test_addBitcoin_thenBorrowMore() public {
        _open(90, GUARD);
        uint256 had = USD.balanceOf(address(loan));
        vm.startPrank(ANA);
        loan.addBitcoin(0.1e8);
        loan.withdraw(0, 1000e6);
        vm.stopPrank();
        _process();
        require(USD.balanceOf(address(loan)) == had + 1000e6 && _near(_bal(1), 0.2e18), "top-up failed");
    }

    function test_guardCanBeSwappedAndRemoved() public {
        _open(60, GUARD);
        vm.prank(ANA);
        loan.setGuard(ANA);
        _process();
        require(_signerIs(ANA) && !_signerIs(GUARD), "not swapped");
        vm.prank(ANA);
        loan.setGuard(address(0));
        _process();
        require(!_signerIs(ANA) && loan.guard() == address(0), "not removed");
    }

    /// Money moved to a second account under the loan's address must still be reachable.
    function test_borrowerCanEmptyAnyAccountName() public {
        _open(60, GUARD);
        _give(USD, address(this), 50e6);
        USD.approve(address(EP), 50e6);
        (bool ok,) = address(EP).call(abi.encodeWithSignature("depositCollateralWithReferral(bytes32,uint32,uint128,string)", loan.accountId("hidden"), uint32(0), uint128(50e6), "-1"));
        require(ok, "setup");
        _process();
        uint256 had = USD.balanceOf(address(loan));
        vm.prank(ANA);
        loan.withdrawFrom("hidden", 0, 50e6);
        _process();
        require(USD.balanceOf(address(loan)) == had + 50e6, "stuck in second account");
    }

    function test_nobodyElseCanTouchIt() public {
        _open(60, GUARD);
        address[2] memory who = [THIEF, GUARD];
        for (uint256 i; i < 2; i++) {
            vm.startPrank(who[i]);
            bytes4 e = FlinchLoan.NotBorrower.selector;
            vm.expectRevert(e); loan.withdraw(1, 1);
            vm.expectRevert(e); loan.withdrawFrom("default", 1, 1);
            vm.expectRevert(e); loan.setGuard(who[i]);
            vm.expectRevert(e); loan.repay(1);
            vm.expectRevert(e); loan.addBitcoin(1);
            vm.expectRevert(FlinchLoan.NotFactory.selector); loan.start(1, 1, who[i]);
            vm.stopPrank();
        }
        vm.prank(address(f));
        vm.expectRevert(FlinchLoan.AlreadyStarted.selector);
        loan.start(1, 1, THIEF);
    }

    function test_multicall_repaysAndSwapsTheKeyTogether() public {
        _open(60, GUARD);
        int256 owed = _bal(0);
        bytes[] memory c = new bytes[](2);
        c[0] = abi.encodeCall(FlinchLoan.repay, (1000e6));
        c[1] = abi.encodeCall(FlinchLoan.setGuard, (address(0xF4E5)));
        vm.prank(ANA);
        loan.multicall(c);
        _process();
        int256 off = _bal(0) - (owed + 1000e18); // Nado can round by a unit either way
        require(off > -1e6 && off < 1e6, "not repaid");
        require(_signerIs(address(0xF4E5)) && !_signerIs(GUARD), "key not swapped");
    }

    function test_multicall_isNotAWayIn() public {
        _open(60, GUARD);
        bytes[] memory c = new bytes[](1);
        c[0] = abi.encodeCall(FlinchLoan.withdraw, (1, 1e6));
        vm.prank(THIEF);
        vm.expectRevert(FlinchLoan.NotBorrower.selector);
        loan.multicall(c);
        c[0] = abi.encodeCall(FlinchLoan.start, (1, 1, THIEF));
        vm.prank(ANA);
        vm.expectRevert(FlinchLoan.NotFactory.selector);
        loan.multicall(c);
    }

    function test_factoryListsEveryLoan() public {
        _open(50, GUARD);
        address first = address(loan);
        _open(40, address(0));
        (address[] memory all, uint256 total) = f.allLoans(0, 10);
        require(total == 2 && all.length == 2 && all[0] == first && all[1] == address(loan), "wrong list");
        (all,) = f.allLoans(1, 1);
        require(all.length == 1 && all[0] == address(loan), "wrong page");
        (all,) = f.allLoans(5, 10);
        require(all.length == 0, "past the end");
    }

    // ---- the 1% ----

    /// A loan with its dollars in the borrower's wallet, and the clock started.
    function _drawn() internal returns (uint256 borrow) {
        borrow = _open(60, GUARD);
        require(loan.feeOwed() == 0, "charged before the dollars arrived");
        loan.collect(USD);
        require(uint256(loan.drawn()) == borrow && loan.feeOwed() == 0 && USD.balanceOf(FEES) == 0, "charged on day one");
    }

    function _about(uint256 a, uint256 b) internal pure returns (bool) { return a <= b + 2 && b <= a + 2; }

    function test_fee_isOnePercentAYear() public {
        uint256 borrow = _drawn();
        vm.warp(block.timestamp + 365 days);
        require(_about(loan.feeOwed(), borrow / 100), "not 1% a year");
        vm.warp(block.timestamp + 365 days);
        require(_about(loan.feeOwed(), borrow / 50), "should not compound");
    }

    function test_fee_comesOutOfRepayments_andOnlyCountsWhatsStillOut() public {
        uint256 borrow = _drawn();
        vm.warp(block.timestamp + 365 days);
        uint256 fee = loan.feeOwed();
        int256 debt = _bal(0);
        vm.prank(ANA);
        loan.repay(uint128(borrow / 2 + fee)); // half of it, plus the fee
        require(USD.balanceOf(FEES) == fee && loan.feeOwed() == 0, "fee not paid");
        require(_about(uint256(loan.drawn()), borrow - borrow / 2), "fee counted as repayment");
        _process();
        int256 off = _bal(0) - (debt + int256(borrow / 2) * 1e12);
        require(off > -1e6 && off < 1e6, "the rest did not reach the debt");
        uint256 was = loan.feeOwed(); // three days went by while Nado caught up
        vm.warp(block.timestamp + 365 days);
        require(_about(loan.feeOwed() - was, (borrow / 2) / 100), "still charging on what was repaid");
    }

    function test_fee_stopsWhenTheLoanIsPaidOff() public {
        _drawn();
        vm.warp(block.timestamp + 60 days);
        uint128 all = uint128(uint256(-_bal(0)) / 1e12 + loan.feeOwed() + 10e6); // a bit too much
        vm.startPrank(ANA);
        loan.repay(all);
        loan.withdraw(1, 0.1e8);
        vm.stopPrank();
        _process();
        loan.collect(BTC);
        require(BTC.balanceOf(ANA) == 1e8, "bitcoin not returned");
        uint128 change = uint128(uint256(_bal(0)) / 1e12);
        vm.prank(ANA);
        loan.withdraw(0, change);
        _process();
        uint256 before = USD.balanceOf(ANA);
        loan.collect(USD);
        vm.warp(block.timestamp + 365 days);
        require(USD.balanceOf(ANA) == before + change && loan.feeOwed() == 0, "charged on change");
    }

    function test_fee_neverStopsASmallRepayment() public {
        _drawn();
        vm.warp(block.timestamp + 3650 days);
        uint256 fee = loan.feeOwed();
        require(fee > 10e6, "setup");
        vm.startPrank(ANA);
        loan.repay(5e6);
        require(USD.balanceOf(FEES) == 0 && loan.feeOwed() == fee, "fee ate the repayment");
        loan.repay(6e6);
        vm.stopPrank();
        require(USD.balanceOf(FEES) == 1e6 && loan.feeOwed() == fee - 1e6, "wrong split");
    }

    /// If our wallet were blocked by the token, borrowers must not even notice.
    function test_fee_aBlockedWalletBlocksNobody() public {
        uint256 borrow = _drawn();
        vm.warp(block.timestamp + 365 days);
        uint256 fee = loan.feeOwed();
        vm.mockCallRevert(address(USD), abi.encodeWithSignature("transfer(address,uint256)", FEES), "blocked");
        int256 debt = _bal(0);
        vm.startPrank(ANA);
        loan.repay(uint128(borrow / 2));
        loan.withdraw(0, 20e6);
        vm.stopPrank();
        _process();
        uint256 before = USD.balanceOf(ANA);
        loan.collect(USD);
        require(USD.balanceOf(ANA) == before + 20e6 && loan.feeOwed() >= fee, "borrower paid for our problem");
        int256 off = _bal(0) - (debt + int256(borrow / 2 - 20e6) * 1e12);
        require(off > -1e6 && off < 1e6, "repayment lost");
    }

    /// Paying Nado straight, around us, leaves the fee unpaid. The bitcoin must still come home.
    function test_fee_neverHoldsBitcoinBack() public {
        _drawn();
        vm.warp(block.timestamp + 365 days);
        uint128 owed = uint128(uint256(-_bal(0)) / 1e12) + 1e6;
        _give(USD, address(this), owed);
        USD.approve(address(EP), owed);
        (bool ok,) = address(EP).call(abi.encodeWithSignature("depositCollateralWithReferral(bytes32,uint32,uint128,string)", loan.accountId("default"), uint32(0), owed, "-1"));
        require(ok, "setup");
        vm.prank(ANA);
        loan.withdraw(1, 0.1e8);
        _process();
        loan.collect(BTC);
        require(BTC.balanceOf(ANA) == 1e8 && loan.feeOwed() > 0, "held the bitcoin");
    }

    function test_fee_needsAWallet() public {
        vm.expectRevert(FlinchFactory.NoFeeWallet.selector);
        new FlinchFactory(EP, USD, BTC, 1, 1, address(0));
    }

    // ---- the limits ----

    function test_limits_onOneLoan() public {
        vm.prank(ANA);
        vm.expectRevert(FlinchFactory.LoanTooBig.selector);
        f.open(uint128(MAX_LOAN + 1), 100e6, GUARD);
        require(f.opened() == 0, "a refused loan used up room");
        _open(60, GUARD); // exactly the biggest allowed
        require(loan.bitcoinIn() == MAX_LOAN && loan.maxBitcoin() == 2 * MAX_LOAN, "wrong limit");
    }

    function test_limits_onAllLoans_stayUsedUpAfterClosing() public {
        _open(10, GUARD);
        vm.startPrank(ANA);
        loan.repay(uint128(uint256(-_bal(0)) / 1e12) + 10e6);
        loan.withdraw(1, 0.1e8);
        vm.stopPrank();
        _process();
        loan.collect(BTC);
        require(BTC.balanceOf(ANA) == 1e8, "not closed");
        _open(10, GUARD);
        require(f.room() == 0.05e8, "wrong room");
        vm.prank(ANA);
        vm.expectRevert(FlinchFactory.FactoryFull.selector);
        f.open(0.05e8 + 1, 100e6, GUARD);
        vm.prank(ANA);
        f.open(0.05e8, 100e6, GUARD);
        require(f.room() == 0, "should be full");
    }

    /// Otherwise lots of tiny loans could each grow big, and the limit on all loans would mean nothing.
    function test_limits_aSmallLoanStaysSmall() public {
        vm.prank(ANA);
        loan = f.open(0.01e8, 100e6, GUARD);
        require(loan.maxBitcoin() == 0.02e8, "wrong limit");
        vm.startPrank(ANA);
        BTC.approve(address(loan), type(uint256).max);
        loan.addBitcoin(0.01e8);
        vm.expectRevert(FlinchLoan.TooMuchBitcoin.selector);
        loan.addBitcoin(1);
        vm.stopPrank();
    }

    /// A full factory must never stop someone saving a loan they already have.
    function test_limits_neverBlockSavingALoan() public {
        _open(60, GUARD);
        FlinchLoan mine = loan;
        _open(10, GUARD);
        vm.prank(ANA);
        f.open(0.05e8, 100e6, GUARD);
        require(f.room() == 0, "should be full");
        loan = mine;
        vm.startPrank(ANA);
        loan.addBitcoin(uint128(MAX_LOAN)); // as much again
        vm.expectRevert(FlinchLoan.TooMuchBitcoin.selector);
        loan.addBitcoin(1);
        loan.repay(uint128(uint256(-_bal(0)) / 1e12) + 10e6); // all of it
        vm.stopPrank();
        _process();
        require(_near(_bal(1), 0.2e18) && _bal(0) > 0, "not saved");
        uint128 left = uint128(uint256(_bal(1)) / 1e10);
        vm.prank(ANA);
        loan.withdraw(1, left);
        _process();
        require(BTC.balanceOf(address(loan)) == left, "limit trapped the bitcoin");
    }
}

contract OnTestNetwork is FlinchLoanTest {
    function _network() internal override {
        vm.createSelectFork("https://rpc-gel-sepolia.inkonchain.com", 69274793);
        EP = IEndpointX(0x698D87105274292B5673367DEC81874Ce3633Ac2);
        SPOT = ISpot(0x3352b2fF0fAc4ce38A6eA1C188cF4F924df54E5D);
        USD = IERC20(0x60F50F902b2E91aef7D6c700Eb22599e297fa86F);
        BTC = IERC20(0x48C1dCfD50c2F19f1CF710Dd8e690ae900D0314A);
    }

    function _give(IERC20 token, address to, uint256 amount) internal override { IMock(address(token)).mint(to, amount); }
}

/// Real Nado, real kBTC and USDT0, on a private copy of the chain. Nothing is sent to Ink.
contract OnMainnet is FlinchLoanTest {
    address constant CLEARINGHOUSE = 0xD218103918C19D0A10cf35300E4CfAfbD444c5fE; // holds everyone's deposits

    function _network() internal override {
        vm.createSelectFork("https://rpc-qnd.inkonchain.com", 65133238);
        EP = IEndpointX(0x05ec92D78ED421f3D3Ada77FFdE167106565974E);
        SPOT = ISpot(0xFcD94770B95fd9Cc67143132BB172EB17A0907fE);
        USD = IERC20(0x0200C29006150606B650577BBE7B6248F58470c1);
        BTC = IERC20(0x73E0C0d45E048D25Fc26Fa3159b0aA04BfA4Db98);
    }

    function _give(IERC20 token, address to, uint256 amount) internal override {
        vm.prank(CLEARINGHOUSE);
        (bool ok,) = address(token).call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        require(ok, "no tokens");
    }
}
