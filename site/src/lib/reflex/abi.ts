import { parseAbi } from 'viem'
export const FACTORY_ABI = parseAbi([
  'function open(uint128 btcIn, uint128 borrow, address guard) returns (address)',
  'function loansOf(address borrower) view returns (address[])',
  'function allLoans(uint256 from, uint256 max) view returns (address[] page, uint256 total)',
  'function maxLoan() view returns (uint256)',
  'function maxTotal() view returns (uint256)',
  'function opened() view returns (uint256)',
  'function room() view returns (uint256)',
  'function feeTo() view returns (address)',
  'error LoanTooBig()',
  'error FactoryFull()',
  'event Opened(address indexed borrower, address loan, uint256 btcIn, uint256 borrow, address guard)',
])
export const LOAN_ABI = parseAbi([
  'function multicall(bytes[] calls)',
  'function addBitcoin(uint128 amount)',
  'function repay(uint128 amount)',
  'function withdraw(uint32 productId, uint128 amount)',
  'function setGuard(address guard)',
  'function collect(address token)',
  'function guard() view returns (address)',
  'function bitcoinIn() view returns (uint256)',
  'function maxBitcoin() view returns (uint256)',
  'function feeOwed() view returns (uint256)',
  'function drawn() view returns (int256)',
  'error TooMuchBitcoin()',
  'error NotBorrower()',
])
export const TOKEN_ABI = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function balanceOf(address who) view returns (uint256)',
])
