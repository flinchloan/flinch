/** Checks our order format and signature against Nado's test gateway, using a throwaway key and an account that holds nothing. */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { accountId, market, position, TESTNET as net, trade } from '../src/nado.ts'
const m = await market(net)
console.log('market', { ...m, tick: m.tick.toString(), lot: m.lot.toString() })
const key = privateKeyToAccount(generatePrivateKey()), other = privateKeyToAccount(generatePrivateKey())
console.log('empty account', await position(net, accountId(key.address), m.oracle))
const say = async (label: string, f: () => Promise<unknown>) => { try { console.log(label, 'ACCEPTED', await f()) } catch (e: any) { console.log(label, '→', e.code, e.message) } }
await say('signed by the owner', () => trade(net, key, accountId(key.address), -0.01, m))
await say('signed by a stranger', () => trade(net, other, accountId(key.address), -0.01, m))
await say('signed for the wrong chain', () => trade({ ...net, chainId: 1 }, key, accountId(key.address), -0.01, m))
