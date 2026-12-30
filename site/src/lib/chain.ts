/** The wallet and the chain. Everything that costs gas goes through `send`. */
import { createPublicClient, createWalletClient, custom, defineChain, encodeFunctionData, http, numberToHex, zeroAddress, type Abi, type Address, type EIP1193Provider, type Hex } from 'viem'
import { FACTORY_ABI, LOAN_ABI, TOKEN_ABI } from './reflex/abi.ts'
import { FACTORIES } from './reflex/deployed.ts'
import { netFor } from './reflex/nado.ts'

/** The page says which network it's for, with <body data-net="ink">. Without that it's the test one. */
export const net = netFor(document.body.dataset.net), test = net.name === 'test'
export const LIMITS = FACTORIES[net.name]?.limits ?? false, FACTORY = FACTORIES[net.name]?.address ?? zeroAddress

export const chain = defineChain({ id: net.chainId, name: net.chain, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [net.rpc] } }, blockExplorers: { default: { name: 'Ink explorer', url: net.explorer } } })
export const pub = createPublicClient({ chain, transport: http(net.rpc, { retryCount: 4 }), pollingInterval: 1000 })

export type Found = { name: string; icon?: string; provider: EIP1193Provider }
/** Wallets announce themselves (EIP-6963). Older ones only leave window.ethereum behind. */
export function findWallets(): Promise<Found[]> {
  const found = new Map<string, Found>()
  const hear = (e: any) => found.set(e.detail.info.uuid, { name: e.detail.info.name, icon: /^data:image\//.test(e.detail.info.icon ?? '') ? e.detail.info.icon : undefined, provider: e.detail.provider })
  addEventListener('eip6963:announceProvider', hear)
  dispatchEvent(new Event('eip6963:requestProvider'))
  return new Promise((done) => setTimeout(() => {
    removeEventListener('eip6963:announceProvider', hear)
    const old = (window as any).ethereum
    done(found.size ? [...found.values()] : old ? [{ name: 'your wallet', provider: old }] : [])
  }, 250))
}

let wallet: { provider: EIP1193Provider; me: Address } | null = null
export const me = () => wallet!.me
export async function connect(provider: EIP1193Provider, ask = true): Promise<Address | null> {
  const [a] = (await provider.request({ method: ask ? 'eth_requestAccounts' : 'eth_accounts' })) as Address[]
  wallet = a ? { provider, me: a } : null
  return a ?? null
}
async function onInk(provider: EIP1193Provider) {
  const id = numberToHex(chain.id)
  if (Number(await provider.request({ method: 'eth_chainId' })) === chain.id) return
  try { await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: id }] }) }
  catch (e: any) {
    if (e?.code === 4001) throw e
    await provider.request({ method: 'wallet_addEthereumChain', params: [{ chainId: id, chainName: chain.name, nativeCurrency: chain.nativeCurrency, rpcUrls: [net.rpc], blockExplorerUrls: [chain.blockExplorers.default.url] }] })
    if (Number(await provider.request({ method: 'eth_chainId' })) !== chain.id) await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: id }] })
  }
}

/** Puts a new contract on the chain and returns its address. Only the deploy page uses it. */
export async function create(abi: Abi, bytecode: Hex, args: unknown[]) {
  const { provider, me } = wallet!
  await onInk(provider)
  const hash = await createWalletClient({ chain, transport: custom(provider), account: me }).deployContract({ abi, bytecode, args } as any)
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 })
  if (r.status !== 'success' || !r.contractAddress) throw new Error('The transaction failed on Ink. Nothing was put up.')
  return r.contractAddress
}

export async function send(address: Address, abi: Abi, functionName: string, args: unknown[]) {
  const { provider, me } = wallet!
  await onInk(provider)
  // The public server can lag a block behind our last transaction, so give a failing dry run a few chances
  let gas = 0n
  for (let i = 0; !gas; i++) {
    try { gas = ((await pub.estimateContractGas({ account: me, address, abi, functionName, args } as any)) * 13n) / 10n }
    catch (e) { if (i === 4) throw e; await new Promise((r) => setTimeout(r, 1500)) }
  }
  const hash = await createWalletClient({ chain, transport: custom(provider), account: me }).writeContract({ address, abi, functionName, args, gas } as any)
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 })
  if (r.status !== 'success') throw new Error('The transaction failed on Ink. Nothing changed.')
  return r
}
export const read = (address: Address, abi: Abi, functionName: string, args: unknown[] = []) => pub.readContract({ address, abi, functionName, args }) as Promise<any>
export const balance = (token: Address, who: Address): Promise<bigint> => read(token, TOKEN_ABI, 'balanceOf', [who])
/** Lets `spender` take this much and no more. */
export async function allow(token: Address, spender: Address, amount: bigint) {
  if ((await read(token, TOKEN_ABI, 'allowance', [me(), spender])) < amount) await send(token, TOKEN_ABI, 'approve', [spender, amount])
}
export const call = (functionName: string, args: unknown[]): Hex => encodeFunctionData({ abi: LOAN_ABI, functionName, args } as any)
export { FACTORY_ABI, LOAN_ABI, TOKEN_ABI }

/** Wallet and network errors, in words. */
export function plainError(e: any): string {
  const all = [e, e?.cause, e?.cause?.cause, e?.walk?.()].filter(Boolean), text = all.map((x) => x.shortMessage ?? x.message ?? '').join(' ')
  if (all.some((x) => x.code === 4001) || /user rejected|denied/i.test(text)) return 'You said no in your wallet, so nothing happened.'
  if (/insufficient funds|gas required exceeds/i.test(text)) return `Not enough ${test ? 'test ' : ''}ETH for the network fee.`
  if (/LoanTooBig/.test(text)) return 'That’s more bitcoin than one loan can open with.'
  if (/FactoryFull/.test(text)) return 'Flinch has taken in all the bitcoin it’s allowed for now, so no new loan can open.'
  if (/TooMuchBitcoin/.test(text)) return 'This loan can’t take any more bitcoin. Repaying has no limit.'
  if (/timed? ?out|failed to fetch|http request failed/i.test(text)) return 'Couldn’t reach the network. Check your connection and try again.'
  return (e?.shortMessage ?? e?.message ?? String(e)).slice(0, 240)
}
