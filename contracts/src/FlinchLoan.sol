// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20, INadoEndpoint, SafeToken} from "./Nado.sol";

/// @title One borrower's bitcoin loan. UNAUDITED. Not for other people's money until an outside audit is done.
/// @notice This contract owns a Nado account that holds the bitcoin and the debt. Only the borrower can move money.
///
/// The reflex is an order signed in advance: "short this much if the price falls to here". Nado holds it.
/// Orders need a key that Nado lets trade on this account (`guard`). It's meant to be used once: made in the
/// borrower's browser, linked, used to sign the order, then deleted. Linking a new one cancels the old one's orders.
/// By Nado's rules, whoever holds a linked key:
///   - can place trades, and CAN lose the money through bad ones. That's why nobody should keep it.
///   - can start withdrawals, but they only ever arrive here, and from here money only goes to the borrower
///   - can move dollars between accounts under THIS address, so `withdrawFrom` takes any account name
contract FlinchLoan {
    using SafeToken for IERC20;

    uint32 internal constant USDT0_ID = 0;
    uint32 internal constant BTC_ID = 1;
    uint8 internal constant WITHDRAW = 2;
    uint8 internal constant LINK_SIGNER = 13;
    /// Nado charges 1 USDT0 for each queued request.
    uint256 public constant REQUEST_FEE = 1e6;
    bytes12 public constant MAIN = "default";

    INadoEndpoint public immutable endpoint;
    IERC20 public immutable usdt0;
    IERC20 public immutable btc;
    address public immutable factory;
    address public immutable borrower;
    /// The most bitcoin this loan will ever take in: twice what it opened with, so there's always room to add
    /// bitcoin and save it. Repaying has no limit. Anyone can still send bitcoin to Nado for this account
    /// without asking us, so this caps what goes through Flinch, not what a determined borrower can do.
    uint256 public immutable maxBitcoin;

    /// The key last linked. Zero means none, and no reflex.
    address public guard;
    bool public started;
    /// Every bitcoin put in so far. It doesn't go down when bitcoin is taken back.
    uint256 public bitcoinIn;

    event Started(uint256 btcIn, uint256 borrowed, address guard);
    event GuardSet(address guard);
    event WithdrawRequested(bytes12 account, uint32 productId, uint256 amount);
    event Deposited(uint32 productId, uint256 amount);
    event Collected(address token, uint256 amount);

    error NotBorrower();
    error NotFactory();
    error AlreadyStarted();
    error TooMuchBitcoin();

    modifier onlyBorrower() {
        if (msg.sender != borrower) revert NotBorrower();
        _;
    }

    constructor(INadoEndpoint endpoint_, IERC20 usdt0_, IERC20 btc_, address borrower_, uint256 maxBitcoin_) {
        endpoint = endpoint_;
        usdt0 = usdt0_;
        btc = btc_;
        borrower = borrower_;
        maxBitcoin = maxBitcoin_;
        factory = msg.sender;
    }

    /// The factory has already sent the bitcoin and the request fees here.
    /// Order matters: Nado runs these in turn. The deposit creates the account, and the key is linked last, so
    /// once Nado shows the key, the debt it has to protect is already there.
    function start(uint128 btcIn, uint128 borrow, address guard_) external {
        if (msg.sender != factory) revert NotFactory();
        if (started) revert AlreadyStarted();
        started = true;
        _depositBitcoin(btcIn);
        _requestWithdraw(MAIN, USDT0_ID, borrow);
        if (guard_ != address(0)) _setGuard(guard_);
        emit Started(btcIn, borrow, guard_);
    }

    // ---- the borrower's controls ----

    /// Several of the calls below in one transaction, such as repaying and linking a fresh key.
    /// Nado runs them in the same order. Each one still checks who is asking.
    function multicall(bytes[] calldata calls) external {
        for (uint256 i; i < calls.length; i++) {
            (bool ok, bytes memory out) = address(this).delegatecall(calls[i]);
            if (!ok) {
                assembly {
                    revert(add(out, 32), mload(out))
                }
            }
        }
    }

    function addBitcoin(uint128 amount) external onlyBorrower {
        btc.pull(msg.sender, address(this), amount);
        _depositBitcoin(amount);
    }

    /// Nado turns away deposits worth less than $5.
    function repay(uint128 amount) external onlyBorrower {
        usdt0.pull(msg.sender, address(this), amount);
        _deposit(USDT0_ID, usdt0, amount);
    }

    /// Borrow more dollars (product 0) or take bitcoin back (product 1). Nado drops the request, without an
    /// error, if it would leave the debt too large. Money arrives here first: call `collect` once it does.
    function withdraw(uint32 productId, uint128 amount) external onlyBorrower {
        _payFee();
        _requestWithdraw(MAIN, productId, amount);
    }

    /// Same, for any account name under this address. See the note about the guard at the top.
    function withdrawFrom(bytes12 account, uint32 productId, uint128 amount) external onlyBorrower {
        _payFee();
        _requestWithdraw(account, productId, amount);
    }

    /// Link a fresh key, or none with address(0). Either way Nado cancels every order the last key left waiting,
    /// so the reflex is off until the new key signs again. This does not close a short that's already open.
    /// Pointing this at the borrower's own wallet lets them sign for the account directly.
    function setGuard(address guard_) external onlyBorrower {
        _payFee();
        _setGuard(guard_);
    }

    /// Sends everything of one token held here to the borrower. Anyone may call it; it can only pay the borrower.
    function collect(IERC20 token) external {
        uint256 amount = token.balanceOf(address(this));
        token.send(borrower, amount);
        emit Collected(address(token), amount);
    }

    // ---- views ----

    /// Nado's id for an account: this address, then a 12-byte name.
    function accountId(bytes12 name) public view returns (bytes32) {
        return bytes32(abi.encodePacked(address(this), name));
    }

    // ---- internals ----

    function _payFee() private {
        usdt0.pull(msg.sender, address(this), REQUEST_FEE);
    }

    function _depositBitcoin(uint128 amount) private {
        bitcoinIn += amount;
        if (bitcoinIn > maxBitcoin) revert TooMuchBitcoin();
        _deposit(BTC_ID, btc, amount);
    }

    function _deposit(uint32 productId, IERC20 token, uint128 amount) private {
        token.allow(address(endpoint), amount);
        endpoint.depositCollateral(MAIN, productId, amount);
        emit Deposited(productId, amount);
    }

    function _request(bytes memory transaction) private {
        usdt0.allow(address(endpoint), REQUEST_FEE);
        endpoint.submitSlowModeTransaction(transaction);
    }

    function _requestWithdraw(bytes12 account, uint32 productId, uint128 amount) private {
        _request(abi.encodePacked(WITHDRAW, abi.encode(accountId(account), productId, amount, uint64(0))));
        emit WithdrawRequested(account, productId, amount);
    }

    function _setGuard(address guard_) private {
        guard = guard_;
        _request(abi.encodePacked(LINK_SIGNER, abi.encode(accountId(MAIN), bytes32(bytes20(guard_)), uint64(0))));
        emit GuardSet(guard_);
    }
}
