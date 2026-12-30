/** Puts the factory on the real network from the borrower's own wallet, then reads it back to check it. Only runs on this computer: no build includes it. */
import { formatEther, keccak256, encodeDeployData, isAddress, isAddressEqual, parseAbi, parseUnits, type Abi, type Address, type Hex } from 'viem'
import { common } from './common'
import { $, usd } from './lib/util'
import { chain, connect, create, FACTORY_ABI, findWallets, me, net, plainError, pub, read } from './lib/chain'
import { market } from './lib/reflex/nado.ts'

common()
const { abi, bytecode } = (await (await fetch('/__factory')).json()) as { abi: Abi; bytecode: Hex }
const OWN = parseAbi(['function endpoint() view returns (address)', 'function usdt0() view returns (address)', 'function btc() view returns (address)'])
const one = $<HTMLInputElement>('#one'), total = $<HTMLInputElement>('#total'), fees = $<HTMLInputElement>('#fees'), go = $<HTMLButtonElement>('#open .btn'), oops = $('#oops')
const sats = (s: string) => (/^\d+(\.\d{1,8})?$/.test(s.trim()) ? parseUnits(s.trim(), 8) : 0n), fail = (e: unknown) => { console.error(e); oops.textContent = plainError(e); oops.hidden = false }
const args = () => [net.endpoint, net.usdt0, net.btc, sats(one.value), sats(total.value), fees.value.trim() as Address] as const
let price = 0

async function draw() {
  const [, , , a, b, to] = args(), ok = a > 0n && b >= a
  if (!isAddress(to)) { go.disabled = true; $('#say').textContent = 'The fee wallet isn’t a proper address.'; return }
  go.disabled = !ok
  if (!ok) { $('#say').textContent = 'Both need to be more than zero, and the second can’t be smaller than the first.'; return }
  const worth = (n: bigint) => usd((Number(n) / 1e8) * price)
  let cost = ''
  try {
    const gas = await pub.estimateGas({ account: me(), data: encodeDeployData({ abi, bytecode, args: args() as any }) }), each = await pub.getGasPrice(), have = await pub.getBalance({ address: me() })
    cost = ` The network fee is about ${(+formatEther(gas * each)).toFixed(6)} ETH, and you have ${(+formatEther(have)).toFixed(6)}.`
  } catch (e) { cost = ` We couldn’t work out the fee: ${plainError(e)}` }
  $('#say').textContent = `One loan can open with up to ${worth(a)} of bitcoin, and all of them with ${worth(b)}. Each can add as much again to save itself, so the most that could ever be at risk is about ${worth(2n * b)}. The 1% goes to ${to}, for good: check every character.${cost}`
}
one.oninput = total.oninput = fees.oninput = () => { draw() }

$('#open').onsubmit = async (e) => {
  e.preventDefault(); oops.hidden = true; go.disabled = true; $('#say').textContent = 'Confirm it in your wallet, then give Ink a few seconds.'
  try {
    const want = args(), at = await create(abi, bytecode, [...want])
    const [endpoint, usdt0, btc, maxLoan, maxTotal, opened, feeTo] = await Promise.all([read(at, OWN, 'endpoint'), read(at, OWN, 'usdt0'), read(at, OWN, 'btc'), read(at, FACTORY_ABI, 'maxLoan'), read(at, FACTORY_ABI, 'maxTotal'), read(at, FACTORY_ABI, 'opened'), read(at, FACTORY_ABI, 'feeTo')])
    const same = (a: Address, b: Address) => isAddressEqual(a, b)
    const proof: [string, boolean][] = [['Points at Nado', same(endpoint, want[0])], ['Lends USDT0', same(usdt0, want[1])], ['Holds kBTC', same(btc, want[2])], [`One loan: ${one.value} bitcoin`, maxLoan === want[3]], [`All loans: ${total.value} bitcoin`, maxTotal === want[4]], [`The 1% goes to ${feeTo}`, same(feeTo, want[5])], ['No loans yet', opened === 0n]]
    $('#open').hidden = true; $('#done').hidden = false
    $('#where').innerHTML = `<a href="${chain.blockExplorers.default.url}/address/${at}" target="_blank" rel="noopener">${at}</a><br>Put this address in reflex/src/deployed.ts, so the loan page can use it.`
    $('#proof').replaceChildren(...proof.map(([t, ok]) => { const li = document.createElement('li'); li.textContent = `${ok ? 'Right' : 'WRONG'}: ${t}`; return li }))
  } catch (x) { fail(x); draw() }
}

const row = $('#wallets')
console.log('contract fingerprint', keccak256(bytecode))
for (const w of await findWallets()) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = `Connect ${w.name}`; row.append(b)
  b.onclick = async () => { try { if (!(await connect(w.provider))) return; price = (await market(net)).oracle; fees.value = me(); $('#wallet').hidden = true; $('#open').hidden = false; await draw() } catch (e) { fail(e) } }
}
if (!row.children.length) row.innerHTML = '<p class="lead"><b>We can’t find one in this browser.</b> Install one, then refresh.</p>'
