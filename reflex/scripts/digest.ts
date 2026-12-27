/** Asks Nado's deployed contract to hash an order, and checks we hash it the same way. Reads only. */
import { createPublicClient, hashTypedData, http, parseAbi } from 'viem'
import { accountId, PERP, TESTNET as net, typedOrder } from '../src/nado.ts'
const c = createPublicClient({ transport: http(net.rpc) })
const ex = await c.readContract({ address: net.endpoint, abi: parseAbi(['function getOffchainExchange() view returns (address)']), functionName: 'getOffchainExchange' })
const abi = parseAbi(['struct Order { bytes32 sender; int128 priceX18; int128 amount; uint64 expiration; uint64 nonce; uint128 appendix; }', 'function getDigest(uint32, Order) view returns (bytes32)'])
const e = 10n ** 18n
let bad = 0
for (const o of [
  { priceX18: 48000n * e, amount: -e / 100n, expiration: 1800000000n, nonce: 123n << 20n, appendix: 513n },
  { priceX18: 51234n * e, amount: e, expiration: 1900000000n, nonce: (1n << 63n) + 7n, appendix: 2561n },
]) {
  const order = { sender: accountId('0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb6'), ...o }
  const theirs = await c.readContract({ address: ex, abi, functionName: 'getDigest', args: [PERP, order] }), ours = hashTypedData(typedOrder(net, order))
  console.log(ours === theirs ? 'same' : 'DIFFERENT', ours, theirs); if (ours !== theirs) bad++
}
process.exit(bad)
