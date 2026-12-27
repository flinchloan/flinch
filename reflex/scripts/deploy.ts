/** Puts a fresh factory on Ink's test network and records its address in src/deployed.ts, which the site and watchdog read. */
import { readFileSync, writeFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, defineChain, formatEther, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { TESTNET as net } from '../src/nado.ts'

const chain = defineChain({ id: net.chainId, name: 'Ink Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [net.rpc] } } })
const me = privateKeyToAccount(process.env.BORROWER_KEY as Hex)
const pub = createPublicClient({ chain, transport: http() }), wallet = createWalletClient({ chain, transport: http(), account: me })
const { abi, bytecode } = JSON.parse(readFileSync(new URL('../../contracts/out/FlinchFactory.sol/FlinchFactory.json', import.meta.url), 'utf8'))
const before = await pub.getBalance({ address: me.address })
const hash = await wallet.deployContract({ abi, bytecode: bytecode.object, args: [net.endpoint, net.usdt0, net.btc] })
const r = await pub.waitForTransactionReceipt({ hash })
if (r.status !== 'success' || !r.contractAddress) throw new Error('Deploy failed: ' + hash)
writeFileSync(new URL('../src/deployed.ts', import.meta.url), `/** Written by scripts/deploy.ts. Ink's test network. */\nexport const FACTORY = '${r.contractAddress}' as const\nexport const FACTORY_BLOCK = ${r.blockNumber}n\n`)
console.log({ factory: r.contractAddress, block: r.blockNumber, gas: r.gasUsed, eth: `${formatEther(before)} -> ${formatEther(await pub.getBalance({ address: me.address }))}` })
