# coinfyi

Live at [coinfyi.xyz](https://coinfyi.xyz). See who’s really moving any Solana coin: live buys and sells, top traders, wallet tags, and a warning when money and price disagree.


**My bags:** can you actually exit? Paste a Solana wallet and see, for every token:

- **Exit estimate** — how big a price hit selling your whole bag would cause, and how much you can sell before a 5% hit, from the main pool's depth.
- **Liquidity moves** — liquidity added vs pulled from the main pool over the last 7 days (PumpSwap and Meteora DAMM v2 pools).
- **Risk flags** — honeypot, freeze/mint authority, top-10 holder share, dev holdings, GeckoTerminal score.

Built for the Long Tail hackathon (Solana × CoinGecko × Superteam), Dec 2026.

## Stack
Vite + React + TypeScript + Tailwind. Serverless functions in `api/` on Vercel.
Data: CoinGecko onchain API (prices, pools, token info, liquidity events) and Helius (wallet holdings).

## Env vars (Vercel)
See `.env.example`: `COINGECKO_API_KEY`, `HELIUS_API_KEY`.

Data provided by [CoinGecko](https://www.coingecko.com/en/api).
