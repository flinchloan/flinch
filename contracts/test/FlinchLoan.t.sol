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

/// Runs against a copy of Ink's test chain, with Nado's own deployed contracts doing the lending.
contract FlinchLoanTest {
    VM constant vm = VM(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);
    IEndpointX constant EP = IEndpointX(0x698D87105274292B5673367DEC81874Ce3633Ac2);
    ISpot constant SPOT = ISpot(0x3352b2fF0fAc4ce38A6eA1C188cF4F924df54E5D);
    IMock constant USD = IMock(0x60F50F902b2E91aef7D6c700Eb22599e297fa86F);
    IMock constant BTC = IMock(0x48C1dCfD50c2F19f1CF710Dd8e690ae900D0314A);
    address constant ANA = address(0xA11A);
    address constant THIEF = address(0xBAD);
    address constant GUARD = address(0x6A6D);
    FlinchFactory f;
    FlinchLoan loan;
    uint256 price;

    function setUp() public {
        vm.createSelectFork("https://rpc-gel-sepolia.inkonchain.com", 69274793);
        f = new FlinchFactory(EP, USD, BTC);
        BTC.mint(ANA, 1e8);
        USD.mint(ANA, 100_000e6);
        vm.startPrank(ANA);
        BTC.approve(address(f), type(uint256).max);
        USD.approve(address(f), type(uint256).max);
        vm.stopPrank();
        price = uint256(int256(EP.getPriceX18(1))) / 1e18;
    }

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
        USD.mint(address(this), 50e6);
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
}
