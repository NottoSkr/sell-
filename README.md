# coinfyi

The trading terminal that gives retail traders an edge.

Other terminals show you the price. CoinFYI tells you whether that price is even real, and whether you can actually exit.

Paste a Solana coin. You get the live tape, the wallets behind the trades, the top holders, and a plain-language warning when the market cap on screen cannot be sold. Paste a wallet. My Bags prices every holding against the cash in its pool and says whether selling the bag would trap you. If you still want to trade, Buy and Sell open Jupiter in the app and you sign the swap yourself.

**Live app:** [https://coinfyi.xyz](https://coinfyi.xyz)
**Repo:** [https://github.com/NottoSkr/sell-](https://github.com/NottoSkr/sell-)

Built for the [Long Tail hackathon](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/) (CoinGecko API × Superteam on Solana), Dec 2026. Track: **Trading & Financial Markets**.

On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com) / [Coingecko API](https://www.coingecko.com/en/api). Follows the [Coingecko attribution guide](https://brand.coingecko.com/resources/attribution-guide). Not financial advice.

## Whether the price is real

The scam check is the edge. It sits on the coin page under the price, and on My Bags: on the row, and again when you open the exit check. Three levels:

- **Likely a scam.** The displayed cap cannot be real, or selling may be blocked.
- **High risk.** The cap is far above the cash in the pool. That price is easy to print and hard to sell into.
- **Risk warning.** Something is off. Read it before you buy or try to sell.

What it catches, in plain language:

- **Fake market cap.** The number on screen is many times the dollars sitting in the pool, and the coin’s oldest pool is still under 30 days. A pool under a week old whose cap is hundreds of times the cash is called a scam on its own.
- **Sybil splits.** Several of the biggest wallets hold almost the same amount, so a tiny top-10 looks healthy because the supply was split on purpose.
- **Transferred-in bags.** A top holder has far more tokens than they ever bought. The bag was sent to them.
- **Drained side pools.** Another pool traded hard in the last day and now has almost nothing left.
- **Bot-like buys.** Tens of thousands of tiny buys, and far fewer sells.
- **Freeze authority.** The creator can freeze your tokens so you cannot move or sell them. Wrapped SOL, USDC, and USDT are skipped.
- **Honeypot.** CoinGecko flags the coin: buys can go through while sells are blocked.

Identical holders, transferred bags, drained pools, and bot-like buys only count once the cap is already far above the pool. A normal new coin with a bundle, an extra empty pool, or a hot open does not get a banner. No website, and an open mint authority, are extra lines on a banner that is already showing. They do not start one.

**Example: UNITED GOLD RESERVE ($AU79).** Mint `dzs7u3RWCYPg9d5qM9CaJsKso5c4nkKaT95P6Hspump`, read on 10 Dec 2026. The screen showed about a **$978M** market cap. The main pool held about **$2.0M** (about **485×**), and about **0.10%** of supply. Nine of the top wallets each held about **0.04%**. One of them held about **$435K** after buying **$8** and selling **$861**. Another pool had traded about **$2.8M** and was empty. About **35,000** buys against about **10,000** sells, around **$23** a trade. The pool was hours old, with no website or socials. CoinFYI labels it **Likely a scam**.

**What stays quiet.** SOL, JUP, and BONK do not get this banner. JUP and BONK can look expensive next to any one pool, because their liquidity is years old and split across many pools. The cap check only runs while the oldest pool is under 30 days. A normal pump.fun coin, with the cap close to the cash in the pool and holders of different sizes, stays quiet too.

It is a pattern check, not a guarantee.

## Features

- **One box for coins and wallets.** Paste a Solana coin to watch it, or a wallet to open its track record. coinfyi tells them apart (a CoinGecko token lookup that comes back empty means it's a wallet).
- **Live tape (Watch).** Paste a Solana token mint (or tap BONK / WIF to try it). coinfyi loads every trade on that token’s main pool for the last 24 hours, then streams new trades live over Coingecko’s WebSocket as they happen (falling back to a check every 10 seconds if the stream is unavailable). Each row shows buy or sell, the wallet, the USD size, and a Solscan link to the transaction.
- **Price and chart.** Current price, market cap and 24h change at the top of every coin. The chart is built with TradingView Lightweight Charts on Coingecko's pool OHLCV candles: market cap or price, candles or line, 1m / 5m / 15m / 1H / 4H / 1D, full screen, and it updates live from the trade stream between refreshes. A slim coin bar (logo, price, MC, change) stays pinned under the header while you scroll. Holdings in My Bags show price per token.
- **Clean coin page.** Header, chart, Buy / Sell, then five sections — Overview · Traders · Holders · Trades · About — and only the one you tap is shown.
- **Quick read.** A one-to-three line verdict on each coin, worst news first: brand new, top-10 concentration, holders growing or shrinking, sellers outweighing buyers.
- **Scam check.** The banner in [Whether the price is real](#whether-the-price-is-real): fake cap, identical holders, transferred-in bags, drained side pools, bot-like buys, freeze authority, and honeypots. Shown on the coin and in the My Bags exit check.
- **Possibly linked wallets → really linked?** coinfyi flags groups of 3+ wallets that buy the same size within 2 seconds of each other, with what they put in, took out, still hold, and whether they're buying, holding or selling now. One tap on **Check if they're really linked** traces who sent each wallet its first SOL; wallets with the same (non-exchange) funder are grouped and color-coded. Funders are saved for good, so each wallet is traced once.
- **About tab.** The coin's own description and links (website, X, Telegram, Discord), plus mint and freeze authority, creator holdings, bonding-curve status, GeckoTerminal score and categories, from Coingecko token info.
- **Wallet names.** Wherever a wallet appears it shows a name when one is known — our hand-checked trader list, Coingecko trader labels, or the wallet's pump.fun username (best-effort, saved once found) — otherwise the short address.
- **Trending ticker.** A slim row under the header with the top 10 trending Solana coins (price and change). Tap the flame to switch 1h / 6h / 24h. Tap a coin to open it. SOL and stablecoins are skipped.
- **Net flow.** Dollars bought minus sold over 5 minutes, 1 hour, 6 hours, and 24 hours, with a buy/sell share bar, unique wallets in vs out, and the price change over the same window.
- **Money-vs-price warning.** If buyers are up net but price is down, or sellers are out net but price is up, the UI says so in plain language (for example: lots of small sells soaking up a few big buys). Shown when the 1h or 6h window has at least 10 trades and the disagreement is more than 1%.
- **KOL and whale tags.** A hand-verified list of known traders (checked against each wallet’s public Pump.fun profile) is labeled on the tape. Helius tags top holders (share of supply), brand-new or barely used wallets, and repeat buyers.
- **Top traders and holders.** *All time*: Coingecko’s top traders for the coin — total profit, average buy, and whether each is still holding or sold out. *Today*: wallets ranked by 24h profit only if they both bought and sold in the window, with leftover tokens marked to the latest price coinfyi saw. Buyers and sellers sit in the same section; live and biggest trades share the Trades section. **Holders**: the top 10 are read live from the chain every 20 seconds (so they match Solscan and pump.fun's "All" tab), with holder count and its trend from Coingecko.
- **Token age.** When the token’s oldest pool was created, shown on the coin view (with a caution if it’s under a day old).
- **My Bags.** Paste a Solana wallet. Holdings come from Helius. SOL, wrapped SOL, USDC, and USDT are shown as cash. Other tokens are priced and sized against their main pool. The summary contrasts the on-paper total with the value sitting in thin pools (“Exit trap” / “Sell in pieces” / “Easy exit”).
- **Exit estimate.** For each bag: estimated price impact of selling the whole bag, and how much USD you could sell before a 5% hit, from a constant-product approximation of the main pool’s USD reserve. These are estimates from pool depth, not a quote. The UI says so.
- **Risk flags.** On an expanded bag: GeckoTerminal score, holder count, top-10 holder share, honeypot flag, mint and freeze authority, dev holdings, and 7-day liquidity added vs pulled on the main pool (PumpSwap and Meteora DAMM v2 pools only). Flags are labeled bad / warn / ok. The same check shows the scam warning when the coin matches one (also shown on the coin page).
- **Jupiter swaps.** Buy or Sell opens Jupiter’s swap plugin as a modal (falls back to jup.ag if the plugin hasn’t loaded). The user connects a Solana wallet and signs the transaction in the plugin. An optional referral fee is disclosed under the buttons when configured.
- **Wallet track records.** Click a wallet anywhere to see total profit, coins won, early buys (first hour of a coin), typical hold time, and a coin-by-coin result. Coins are tappable and open on the Watch screen. Where Coingecko's full trader list has the wallet, its complete numbers are used (marked “✓ full history”); otherwise it's built from trades coinfyi has saved, and the UI says so. **Watch** a wallet and its swaps on any coin are collected every 15 minutes.
- **Installable.** A lightweight PWA so you can add coinfyi to your home screen.

**Data window:** the live tape covers the last 24 hours, or fewer if the coin is so active that 30 pages of 300 trades don’t reach 24h. The coin page says “in 24h” when the window is complete and “in X.Xh” when it is not. A Neon database stores every trade coinfyi sees, and a 15-minute cron also collects trades on trending Solana coins, so wallet records can grow beyond a single session. That history starts from 3 Dec 2026 and is still being built.

## Track

Entered in **Long Tail: Trading & Financial Markets with Coingecko Data**.

coinfyi is a trading terminal for retail Solana traders. Other terminals show the price. This one says whether that price is real and whether a bag can actually be exited — who is buying and selling, whether the cap matches the cash in the pool, and an exit estimate from pool depth — then a Jupiter swap if you decide to act. Numbers come from the CoinGecko onchain API and Solana RPC. Exit impact is an estimate. The scam banner is a pattern check. Track records disclose their limited sample.

## Setup

Judges: the live app at [https://coinfyi.xyz](https://coinfyi.xyz) is the fastest way to try it. To run the project end to end from this README, use `vercel dev` so the serverless functions in `api/` are served next to the Vite app. Plain `npm run dev` starts only the frontend; `/api/*` calls will fail.

### Requirements

- Node.js 22 or later
- npm (this repo includes `package-lock.json`)
- A [Coingecko API](https://www.coingecko.com/en/api) key with onchain access (Analyst or above; hackathon builders can claim complimentary Analyst access from the listing). Live streaming uses Coingecko’s WebSocket API (Basic plan and above); without it, the app falls back to polling.
- A [Helius](https://www.helius.dev/) API key (Solana mainnet RPC / DAS)
- [Vercel CLI](https://vercel.com/docs/cli) (`npm i -g vercel`) to run the API routes locally
- Optional: a Neon Postgres database (`DATABASE_URL`) for trade history and wallet track records. Without it, Watch and My Bags still work; saving and track records are skipped.

### Clone and install

```bash
git clone https://github.com/NottoSkr/sell-.git
cd sell-
npm install
cp .env.example .env.local
```

Fill in `.env.local` (see [Environment variables](#environment-variables)). Never commit that file or real keys.

### Run locally

```bash
npx vercel dev
```

Open the URL the CLI prints (usually `http://localhost:3000`).

Frontend only, if you are working on UI and already have a deployed API:

```bash
npm run dev
```

### Production build

```bash
npm run build
npm run preview
```

`npm run build` typechecks with `tsc --noEmit`, then builds the Vite app. Preview still does not serve `/api/*`.

### Deploy

The production app is deployed on Vercel (live at https://coinfyi.xyz).

1. Import [NottoSkr/sell-](https://github.com/NottoSkr/sell-) into a Vercel project.
2. Set `COINGECKO_API_KEY` and `HELIUS_API_KEY` in the project’s Environment Variables. Do not prefix them with `VITE_` — that would ship them to the browser.
3. Optional: connect a Neon database in the Vercel dashboard so `DATABASE_URL` is set automatically. This enables trade history, `/api/stats`, wallet track records, and the collector cron.
4. Optional: set `CRON_SECRET` so `/api/cron/collect` only accepts Vercel Cron (or a bearer token). If it is unset, the handler accepts requests whose User-Agent starts with `vercel-cron`.
5. Optional: set `VITE_JUP_REFERRAL` and `VITE_JUP_FEE_BPS` if you want a Jupiter referral fee on in-app swaps. The fee is disclosed in the UI when a referral account is set.
6. Deploy. `vercel.json` already schedules `GET /api/cron/collect` every 15 minutes.

## Environment variables

Copy `.env.example` to `.env.local` for local development. On Vercel, set the same names in Project → Settings → Environment Variables. Values in this repo are placeholders only.

| Name | Required | Where it is read | Purpose |
| --- | --- | --- | --- |
| `COINGECKO_API_KEY` | Yes | Server (`api/_lib/cg.ts`) | Coingecko Pro API key, sent as `x-cg-pro-api-key`. Used for every onchain call. |
| `HELIUS_API_KEY` | Yes | Server (`api/bags.ts`, `api/tags.ts`, `api/holders.ts`, `api/_lib/funders.ts`, `api/_lib/walletSwaps.ts`, `api/_lib/riskLoad.ts`) | Helius mainnet RPC key: wallet holdings, live top holders (including the scam check), wallet age, wallet funders, and watched-wallet swaps. |
| `MOBULA_API_KEY` | No | Server (`api/wallet-labels.ts`) | Mobula labels on holders and linked wallets (bundler, sniper, insider, and similar). Estimates from on-chain behavior, not proof. If unset, those labels are skipped and the rest of the app works. |
| `DATABASE_URL` | No | Server (`api/_lib/db.ts`) | Neon Postgres connection string. If unset, trade saving and track records are skipped and the rest of the app works as before. |
| `CRON_SECRET` | No | Server (`api/cron/collect.ts`) | If set, the collector requires `Authorization: Bearer $CRON_SECRET`. |
| `VITE_JUP_REFERRAL` | No | Client (`src/swap.ts`) | Jupiter referral account. If unset, swaps have no coinfyi fee. |
| `VITE_JUP_FEE_BPS` | No | Client (`src/swap.ts`) | Referral fee in basis points (default `50` = 0.5%, clamped between 50 and 255). Only used when `VITE_JUP_REFERRAL` is set. |

## How Coingecko API is used

Coingecko API data is the core of the product. All market, pool, trade, token-info, and trending data comes from the **Coingecko Pro onchain API** (GeckoTerminal data), scoped to Solana:

`https://pro-api.coingecko.com/api/v3/onchain/networks/solana`

The key stays on the server (`COINGECKO_API_KEY`). The browser talks only to coinfyi’s `/api/*` routes.

| Endpoint | Used by | What it drives |
| --- | --- | --- |
| `GET /tokens/multi/{addresses}?include=top_pools` | `api/bags.ts` | My Bags. Up to 30 mints per call (capped at 93 mints). USD price, name, symbol, image, 24h volume, total reserve, and the top pool’s reserve for exit estimates. SOL is priced via the wrapped-SOL mint. |
| `GET /tokens/{mint}?include=top_pools` | `api/_lib/trades.ts` (`topPool`), called from `api/flow.ts` | Watch / live flow. Token name, symbol, image, USD price, main pool address, `pool_created_at` on included pools (the oldest is shown as token age), and the main pool’s 24h price change. |
| `GET /trending_pools?include=base_token&duration=24h` | `api/trending.ts` | Trending ticker. Top 10 Solana coins by 24h trend (deduped by token, SOL and stables skipped) with price and 24h change. Cached 5 minutes. |
| `wss://stream.coingecko.com/v1` — `OnchainTrade` channel (`set_pools`) | `api/stream.ts` | Live tape. A server-side relay holds one Coingecko WebSocket per function instance, subscribed to the pools people are watching, and pushes each trade (side, USD volume, wallet, signature, price) to the browser the moment it happens. The key never reaches the browser. Disconnects after 30s with no viewers to save credits. |
| `GET /pools/{pool}/trades?token={mint}&per_page=300` (`cursor` for paging) | `api/_lib/trades.ts` (`fetchTrades`), used by `api/flow.ts` and `api/cron/collect.ts` | The live tape and net-flow windows. Each trade’s side, USD volume, wallet (`tx_from_address`), signature, timestamp, and token USD price. First load pages up to 30 × 300 trades or 24 hours (older trades on very busy coins are filled in from coinfyi's own database); live refresh asks only for trades newer than the latest one already shown. |
| `GET /tokens/{mint}/top_traders?traders=10&sort=realized_pnl_usd_desc&include_address_label=true` | `api/insights.ts` | Top traders → **All time**. Profit since each wallet first traded the coin (realized + unrealized), average buy price, buys/sells, and whether the wallet is still holding or sold out. |
| `GET /tokens/{mint}/top_traders?traders=max` | `api/history.ts` | Wallet track record. For each of a wallet’s recent coins, finds the wallet on the coin’s full trader list and uses Coingecko’s complete buy/sell totals and profit (marked “✓ full history”) instead of only the trades coinfyi saved. Cached 10 minutes per coin. |
| `GET /pools/{pool}/ohlcv/{minute|hour|day}?aggregate=…&token={mint}&currency=usd&limit=300` | `api/chart.ts` | The coin chart. Candles for 1m / 5m / 15m / 1H / 4H / 1D, priced for this coin even when it's the pool's quote token; multiplied by supply for the market-cap view. |
| `GET /tokens/{mint}/info` | `api/about.ts` | **About** tab and the description under the coin header; also tells the Watch box a pasted address is a wallet (no token found). |
| `GET /tokens/{mint}/top_holders` | `api/insights.ts`, `api/holders.ts` | **Holders** section: names/labels for top holders, and the fallback top-10 list if the live chain read fails. |
| `GET /tokens/{mint}/holders_chart?days=7` | `api/insights.ts` | **Holders** section and Quick read. Holder count, change over 7 days (or since launch for younger coins), and a sparkline. |
| `wss://stream.coingecko.com/v1` — `OnchainSimpleTokenPrice` channel (`set_tokens`) | `api/stream.ts` | Live prices on the trending ticker and My Bags, over the same server-side relay. |
| `GET /tokens/{mint}/info` | `api/check.ts`, `api/risk.ts` | Risk flags on an expanded bag, and the scam warning: GeckoTerminal score, honeypot, mint/freeze authority, holder count, socials. |
| `GET /tokens/{mint}/pools` | `api/risk.ts` | Every pool on the coin. The scam warning compares market cap to the deepest pool and flags side pools that traded and are now empty. |
| `GET /tokens/{mint}/top_traders?traders=50&sort=token_balance_desc` | `api/risk.ts` | Whether a top holder actually bought the bag they hold. |
| `GET /pools/{pool}/liquidity_events?per_page=50` | `api/check.ts` | Liquidity added vs removed on the main pool over the last 7 days, plus the three largest removes. CoinGecko supports this for PumpSwap and Meteora DAMM v2 pools; other pool types return 400 and the UI hides the 7-day row (`supported: false`). |
| `GET /trending_pools?include=base_token&page=1` | `api/cron/collect.ts` | Background collector (every 15 minutes). Picks up to 10 trending Solana coins (skips SOL and stables) and saves new main-pool trades so wallet track records cover more than the coins a visitor happens to open. |

Derived features that still rest on this data:

- **Scam check** compares market cap (or fully diluted value, when CoinGecko has no market cap) to pool reserves, reads every pool on the coin, and checks whether top holders actually bought what they hold. Holder lists come from Helius. See [Whether the price is real](#whether-the-price-is-real).
- **Money-vs-price warning** compares net USD flow to the price change implied by trade prices in the same window.
- **Exit estimates** use the top pool’s `reserve_in_usd` (or the token’s `total_reserve_in_usd`) with a constant-product approximation: about half the reserve sits on the side you sell into; selling `V` into depth `D` moves price by roughly `V / (D + V)`.
- **Wallet track records** are computed from trades originally fetched from the pool-trades endpoint and saved to Postgres, including token age at the time of the trade.

The chart is drawn with TradingView Lightweight Charts (open source) from the OHLCV endpoint above.

Other APIs (Helius, Mobula, Jupiter) are supplementary. They do not replace CoinGecko for prices, trades, pools, or token info. Mobula adds wallet labels. Jupiter is the swap.

## How Solana is used

- **Solana onchain market data.** Every Coingecko call is made on `networks/solana` (network id `solana`): pool trades, pool reserves, token info, liquidity events, and trending Solana pools.
- **Solana RPC / DAS via Helius** (`https://mainnet.helius-rpc.com`):
  - `getBalance` and `getTokenAccountsByOwner` (SPL Token and Token-2022, `commitment: confirmed`) — fungible tokens, native SOL, and wrapped SOL in a pasted wallet (My Bags). Read live on every load; the response is `Cache-Control: no-store`. Native SOL and wSOL are counted separately under SOL & stables.
  - `getTokenLargestAccounts`, `getTokenSupply`, and `getMultipleAccounts` — top 20 holders and their share of supply, used to tag whales on the tape.
  - `getSignaturesForAddress` — up to 1,000 recent signatures, used to tag a wallet as new (first transaction visible and less than 3 days old) or barely used (under 25 signatures).
  - `getTokenLargestAccounts` + `getTokenSupply` + `getMultipleAccounts` (again, `api/holders.ts`) — the live top-10 holders list.
  - Wallet funding source (`api/funders.ts`): Helius Wallet API `GET /v1/wallet/{wallet}/funded-by` where the plan allows it, otherwise the wallet's first transaction via `getSignaturesForAddress` + `getTransaction`, reading which address sent it SOL.
  - Parsed transaction history (`/v1/parsed-events/transaction-history`) — swaps for wallets people choose to watch.
- **Wallet connect and signed swaps.** Buy / Sell opens the [Jupiter Plugin](https://plugin.jup.ag/plugin-v1.js). The user connects a Solana wallet in that modal and signs a swap transaction. If the plugin is not loaded, the button opens `https://jup.ag/swap/...` instead. No swap is submitted without the user signing.
- **Explorer links.** Token, wallet, and transaction links go to Solscan (`solscan.io/token`, `/account`, `/tx`).

The project does not deploy its own onchain program. Solana use is onchain data, wallet connection, and user-signed swaps.

## Screenshots

<p>
<img src="docs/screenshots/01-home.png" width="200" alt="Home">
<img src="docs/screenshots/02-coin-chart.png" width="200" alt="Coin page with chart">
<img src="docs/screenshots/03-linked-wallets.png" width="200" alt="Linked wallets check">
<img src="docs/screenshots/04-wallet-track-record.png" width="200" alt="Wallet track record">
</p>

1. **Home** — paste a coin or a wallet. Recent coins and watched wallets sit one tap away.
2. **Coin page** — price, market cap, pool age and a TradingView chart (candles or line, price or MCap). Coins 30 days old or younger open from launch.
3. **Linked wallets** — wallets buying same-size bags within seconds of each other, then a funder check (who sent each wallet its first SOL) to show which ones really share an owner.
4. **Wallet track record** — profit, coins won, how early it buys, how long it holds, and every coin it traded. Tap a coin to open it.

## Built during the Long Tail hackathon (1–15 Dec 2026)

This is a new project, started during the build window. The public repo was created on 1 Dec 2026. There is no pre-hackathon codebase; the section the listing asks for on existing projects (“what was built from 1 Dec onwards”) is the whole product.

Short timeline (America/New_York):

- **1 Dec** — Repo created. v0.1: My Bags exit checker (wallet holdings + Coingecko pool depth).
- **2 Dec** — Live money flow (tape, net flow, money-vs-price warning); UI refresh; top traders.
- **3 Dec** — Jupiter Buy/Sell; rename to coinfyi; token age; PWA install; trade-history database (Neon); Coingecko attribution in the footer; known-trader tags; judge-facing try-it buttons and error copy.
- **3 Dec, evening** — Wallet track records: 15-minute trending-coin collector, record page, and badges on the tape.
- **4 Dec** — Token price everywhere; top-10 trending ticker; clearer wallet tags; GeckoTerminal chart; tabbed coin view; live trade streaming over Coingecko’s WebSocket.
- **5 Dec** — Polish pass; 1h / 6h / 24h trending switch; full coin names; all-time top traders, top holders, and holder-count trend from Coingecko.
- **6 Dec** — Full wallet history from Coingecko's complete trader lists; wallet names; watch any wallet (its swaps on every coin get collected); Vercel Analytics; bigger chart with full screen.
- **7 Dec** — Quick read and possibly-linked-wallets detector; OpenAEO audit and a crawlable homepage, FAQ, `/can-i-sell/` page, sitemap and `llms.txt`; own chart on Coingecko OHLCV (market cap / price, candles / line); About tab; five-section coin page; one box for coins or wallets; live on-chain top holders; pump.fun usernames; **Check if they're really linked** (wallet funders); tappable coins on wallet pages.
- **8 Dec** — Mobula labels on holders and linked wallets (bundler, sniper, insider, and similar). Estimates, not proof.
- **10 Dec** — Scam check: fake market cap versus pool cash, identical holder splits, transferred-in bags, drained side pools, bot-like buys, freeze authority, and honeypots. Shown on the coin page and in the My Bags exit check. AU79 (`dzs7u3RWCYPg9d5qM9CaJsKso5c4nkKaT95P6Hspump`) is the case it was tuned on.

## Roadmap

- Grow the trade-history database so wallet track records cover more than the last 24 hours and the coins collected since 3 Dec 2026.
- Keep collecting trending Solana coins on the 15-minute cron, and keep saving every tape a visitor opens.
- Only claim longer history once the database actually has it. The UI already discloses the current window.

## Stack

Vite + React + TypeScript + Tailwind. Serverless functions in `api/` on Vercel. Data: CoinGecko onchain API (REST + WebSocket), Helius, and optional Mobula wallet labels. Charts: TradingView Lightweight Charts. Optional Neon Postgres for trade history, wallet names and wallet funders. Swaps via the Jupiter Plugin.

## License

The repository does not currently declare a license.
