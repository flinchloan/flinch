/** Makes throwaway TEST keys in .env if there aren't any. Prints addresses only. Never put real money on these. */
import { existsSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const file = fileURLToPath(new URL('../.env', import.meta.url))
if (existsSync(file)) process.loadEnvFile(file)
else {
  const b = generatePrivateKey(), g = generatePrivateKey()
  writeFileSync(file, `# Throwaway keys for Ink's TEST network. Never send real money here.\nBORROWER_KEY=${b}\nGUARD_KEY=${g}\n`, { mode: 0o600 })
  process.env.BORROWER_KEY = b
  process.env.GUARD_KEY = g
}
console.log('borrower (needs test ETH):', privateKeyToAccount(process.env.BORROWER_KEY as `0x${string}`).address)
console.log('guard (needs nothing):    ', privateKeyToAccount(process.env.GUARD_KEY as `0x${string}`).address)
