/**
 * Puts a fresh factory on Ink's TEST network and records its address in src/deployed.ts, which the site and watchdog read.
 * The real network isn't done from here, because this reads a key from a file. That one is signed in a wallet, on the page at site/ink/deploy.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, defineChain, formatEther, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { TESTNET as net } from '../src/nado.ts'

const LIMITS = [50_000_000n, 100_000_000_000n] as const // half a bitcoin a loan, 1,000 in all
const fees = privateKeyToAccount(process.env.GUARD_KEY as Hex).address // a second play wallet, so the 1% shows up somewhere separate
const chain = defineChain({ id: net.chainId, name: net.chain, nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [net.rpc] } } })
const me = privateKeyToAccount(process.env.BORROWER_KEY as Hex)
const pub = createPublicClient({ chain, transport: http() }), wallet = createWalletClient({ chain, transport: http(), account: me })
const { abi, bytecode } = JSON.parse(readFileSync(new URL('../../contracts/out/FlinchFactory.sol/FlinchFactory.json', import.meta.url), 'utf8'))
const before = await pub.getBalance({ address: me.address })
const hash = await wallet.deployContract({ abi, bytecode: bytecode.object, args: [net.endpoint, net.usdt0, net.btc, ...LIMITS, fees] })
const r = await pub.waitForTransactionReceipt({ hash })
if (r.status !== 'success' || !r.contractAddress) throw new Error('Deploy failed: ' + hash)
const file = new URL('../src/deployed.ts', import.meta.url), was = readFileSync(file, 'utf8')
const now = was.replace(/^  test: .*$/m, `  test: '${r.contractAddress}',`)
if (now === was) throw new Error(`Deployed at ${r.contractAddress}, but src/deployed.ts has no line to update`)
writeFileSync(file, now)
console.log({ factory: r.contractAddress, fees, block: r.blockNumber, gas: r.gasUsed, eth: `${formatEther(before)} -> ${formatEther(await pub.getBalance({ address: me.address }))}` })
