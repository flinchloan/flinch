# Flinch

The bitcoin loan with reflexes, on [Ink](https://inkonchain.com). When the price dives, it opens its own short.

It runs on Ink's test network with test money. Nobody outside has audited it, so don't put real money in it.

- Try it: https://flinchloan.xyz/loan
- How it works: https://flinchloan.xyz/how-it-works
- What can go wrong: https://flinchloan.xyz/risks
- X: https://x.com/flinchloan

## How it works

1. You put up bitcoin and borrow dollars. Each borrower gets their own contract, and that contract holds its own account on [Nado](https://nado.xyz).
2. A one-time key, made in your browser, signs a single order in advance: if the loan's debt reaches 78% of the bitcoin's value, open a short the size of the bitcoin. Nado holds the order and your browser deletes the key.
3. If the price falls that far, Nado opens the short. From then on the loan and the short move in opposite directions. It stays open until you say so.

## Limits and our fee

A factory is given two limits when it's put up: the most bitcoin one loan can open with, and the most all of its loans can ever open with. Nobody can change them, including us. A loan can always be repaid, and it can add as much bitcoin again as it opened with.

We charge 1% a year on the dollars a borrower has received and not yet paid back. It only comes out of repayments and payouts, it can't stop either one, and it never holds bitcoin back. If the fee can't be sent, it stays owed and the borrower carries on.

There's no factory on the real network yet, so the page for it in `site/ink/` says it isn't open.

## What's here

| Folder | What's in it |
|---|---|
| `contracts/` | The loan contract and the factory that opens loans (Foundry) |
| `reflex/` | The one-time key and order code, plus the watchdog that checks every loan |
| `site/` | The website, the crash replay and the test loan page |

## Run it

You need Node 26 and [Foundry](https://getfoundry.sh).

```sh
cd contracts && forge test
cd ../reflex && npm install && npm test
cd ../site && npm install && npm test && npm run dev
```

`forge test` runs every contract test twice: on a private copy of Ink's test network, and on a private copy of the real one, with Nado's own contracts. `npm run facts` in `reflex/` checks every address and rule we rely on against the chain and against Nado. `npm run rehearse` takes one test loan from open to close on Nado's test exchange.

To deploy your own factory on Ink Sepolia, run `forge build` in `contracts/`. Then put a throwaway key with some test ETH in `reflex/.env` as `BORROWER_KEY=0x...` and run `npm run deploy` in `reflex/`. If you change the shared code in `reflex/src/`, run `npm run sync` in `site/`.

## Found a hole?

Please message [@flinchloan](https://x.com/flinchloan) before posting about it.

## Credits

Octopus and squid art: Ernst Haeckel, 1904, public domain. Fonts: Anybody and Instrument Sans. Bitcoin prices: Nado's hourly history. The contracts are marked MIT.
