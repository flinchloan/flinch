/**
 * Claims free test ETH for the borrower from the faucet Ink's docs link to (https://docs.inkonchain.com/tools/faucets).
 * It pays 0.001 test ETH for about a minute of computing. No account and no key: it only ever sees the address.
 * Each claim doubles the work of the next one for a day, so only run it when the wallet is empty.
 */
import { argon2Sync } from 'node:crypto'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { privateKeyToAccount } from 'viem/accounts'

const SITE = 'https://faucet.inkfnd.com', THREADS = 4
const hash = (password: string, salt: string) => argon2Sync('argon2id', { message: password, nonce: salt, parallelism: 1, tagLength: 32, memory: 4096, passes: 1 }).toString('hex')

if (!isMainThread) {
  const { id, threshold, n } = workerData
  for (let i = 0; ; i++) { const nonce = `${n}-${i}`; if (hash(`${id}:${nonce}`, id) <= threshold) parentPort!.postMessage(nonce) }
} else {
  // The faucet's own test vector: stop here if this machine hashes differently
  if (hash('x1234567:299', '0123456789abcdef0123456789abcdef') !== '44b88c71c95cbf90f046092cbd2738ebe92d4633122fc51251f3d383685eff5f') throw new Error('Argon2id gives the wrong answer here')
  const api = async (path: string, body?: unknown) => {
    const r = await fetch(SITE + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(40_000) })
    const j: any = await r.json()
    if (!r.ok) throw new Error(`${j.errorCode}: ${j.message} ${j.hint ?? ''}`)
    return j
  }
  const { address } = privateKeyToAccount(process.env.BORROWER_KEY as `0x${string}`)
  const c = await api('/api/challenge', { address })
  console.log(`${c.puzzles} puzzles, about ${c.totalWork} hashes, pays ${c.dropAmountEth} test ETH, difficulty x${c.difficultyMultiplier}`)
  if (c.difficultyMultiplier > 4) throw new Error('Too much work right now, try again tomorrow')
  const t0 = Date.now(), found = new Set<string>(), workers: Worker[] = []
  await new Promise<void>((done, fail) => {
    for (let n = 0; n < THREADS; n++) {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { id: c.challengeId, threshold: c.threshold, n } })
      w.on('error', fail)
      w.on('message', (nonce: string) => { found.add(nonce); if (found.size % 16 === 0) console.log(`  ${found.size} solved, ${((Date.now() - t0) / 1000).toFixed(0)}s`); if (found.size >= c.puzzles) done() })
      workers.push(w)
    }
  }).finally(() => Promise.all(workers.map((w) => w.terminate())))
  let r = await api('/api/claim', { challengeId: c.challengeId, nonces: [...found].slice(0, c.puzzles) })
  for (let i = 0; r.status === 'pending' && i < 20; i++) { await new Promise((ok) => setTimeout(ok, 3000)); r = await api(`/api/claim/${c.challengeId}`) }
  console.log(r.status, r.amountEth, r.explorerUrl)
  process.exit(r.status === 'success' ? 0 : 1)
}
