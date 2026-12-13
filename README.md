# coinfyi

Live tape for Solana memecoin traders.

See who’s really moving any Solana coin: every buy and sell on the main pool, net money flow, known KOL and whale tags, and a warning when money and price disagree. Paste a wallet to check whether you can actually exit your bags, with risk flags and an exit estimate from pool depth. Then swap on Jupiter if you decide to.

**Live app:** [https://coinfyi.xyz](https://coinfyi.xyz)  
**Repo:** [https://github.com/NottoSkr/sell-](https://github.com/NottoSkr/sell-)  
**Demo video (60s):** [https://x.com/kycryptodegen/status/2132244913508999625](https://x.com/kycryptodegen/status/2132244913508999625)

Built for the [Long Tail hackathon](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/) (CoinGecko API × Superteam on Solana), Dec 2026. Track: **Trading & Financial Markets**.

On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com) / [Coingecko API](https://www.coingecko.com/en/api). Follows the [Coingecko attribution guide](https://brand.coingecko.com/resources/attribution-guide). Not financial advice.

## Features

- **One box for coins and wallets.** Paste a Solana coin to watch it, or a wallet to open its track record. coinfyi tells them apart (a CoinGecko token lookup that comes back empty means it's a wallet).
- **Live tape (Watch).** Paste a Solana token mint (or tap BONK / WIF to try it). coinfyi loads every trade on that token’s main pool for the last 24 hours, then streams new trades live over Coingecko’s WebSocket as they happen (falling back to a check every 10 seconds if the stream is unavailable). Each row shows buy or sell, the wallet, the USD size, and a Solscan link to the transaction.
- **Price and chart.** Current price, market cap and 24h change at the top of every coin. The chart is built with TradingView Lightweight Charts on Coingecko's pool OHLCV candles: market cap or price, candles or line, 1m / 5m / 15m / 1H / 4H / 1D, full screen, and it updates live from the trade stream between refreshes. A **Launch** marker shows the first candle, older candles load as you scroll back, the price axis can be dragged to stretch, **Lifespan** fits the whole history, and quiet periods get flat candles so the time axis is real. A slim coin bar (logo, price, MC, change) stays pinned under the header while you scroll. Holdings in My Bags show price per token.
- **Clean coin page.** Header, chart, Buy / Sell, then five sections — Overview · Traders · Holders · Trades · About — and only the one you tap is shown.
- **Quick read.** A few plain facts at the top of each coin, worst news first: brand new, top-10 share, holders growing or shrinking, sellers outweighing buyers, and what the creator (dev) still holds and has sold in the feed. No verdict labels: it states numbers and lets the trader decide.
- **Red flags, as facts.** Lines that turn the Quick read red when the numbers are extreme: 24h volume many times the market cap, a handful of wallets doing most of the trading, wallets buying and selling the same coin **inside one transaction** (pump.fun's site can't do that; see *Meme Coin Factories*, [arXiv 2609.10246](https://arxiv.org/abs/2609.10246)), almost no money traded, and far more holders than wallets that ever bought (tokens sent, not bought). The header shows the same-transaction buy+sell count next to the trade count.
- **Off-site deploy chip.** A pump.fun coin whose address doesn't end in `pump` was created by a script or contract, not pump.fun's site. coinfyi confirms the bonding curve on chain before showing it.
- **pump.fun coin facts.** Read straight from the bonding-curve account: holder rewards, cashback, and what the coin is paired with (tap to open the paired token).
- **Possibly linked wallets → really linked?** coinfyi flags groups of 3+ wallets that buy the same size within 2 seconds of each other, with what they put in, took out, still hold, and whether they're buying, holding or selling now. One tap on **Check if they're really linked** traces who sent each wallet its first SOL; wallets with the same (non-exchange) funder are grouped and color-coded. Funders are saved for good, so each wallet is traced once.
- **About tab.** The coin's own description and links (website, X, Telegram, Discord), plus mint and freeze authority, creator holdings, bonding-curve status, GeckoTerminal score and categories, from Coingecko token info.
- **Wallet names.** Wherever a wallet appears it shows a name when one is known — our hand-checked trader list, or Coingecko trader labels — otherwise the short address.
- **Trending ticker.** A slim row under the header with the top 10 trending Solana coins over 24h (price and 24h change). Tap one to open it. SOL and stablecoins are skipped.
- **Net flow.** Dollars bought minus sold over 5 minutes, 1 hour, 6 hours, and 24 hours, with a buy/sell share bar, unique wallets in vs out, and the price change over the same window.
- **Money-vs-price warning.** If buyers are up net but price is down, or sellers are out net but price is up, the UI says so in plain language (for example: lots of small sells soaking up a few big buys). Shown when the 1h or 6h window has at least 10 trades and the disagreement is more than 1%.
- **KOL and whale tags.** A hand-verified list of known traders (checked against each wallet’s public Pump.fun profile) is labeled on the tape. Helius tags top holders (share of supply), brand-new or barely used wallets, and repeat buyers.
- **Holder tags.** Each top-10 holder gets plain tags: creator, same funder as another holder, how fast it bought after launch, buying or selling in the last hour, "down, still buying", bought N× / sold N× / hasn't sold, and dollars in vs out. On brand-new coins (before Coingecko has per-holder data) these come from coinfyi's own feed, and a big holder that never bought is tagged "got tokens by transfer". Optional Mobula wallet labels (bundler, sniper, insider, fresh wallet) appear when `MOBULA_API_KEY` is on a plan with API access.
- **Live holder count.** Counted from the chain (every token account with a balance), tap to refresh, with the change over the last hour.
- **Top traders and holders.** *All time*: Coingecko’s top traders for the coin — total profit, average buy, and whether each is still holding or sold out. *Today*: wallets ranked by 24h profit only if they both bought and sold in the window, with leftover tokens marked to the latest price coinfyi saw. Buyers and sellers sit in the same section; live and biggest trades share the Trades section. **Holders**: the top 10 are read live from the chain every 20 seconds (so they match Solscan and pump.fun's "All" tab), with holder count and its trend from Coingecko.
- **Token age.** When the token’s oldest pool was created, shown on the coin view (with a caution if it’s under a day old).
- **My Bags.** Paste a Solana wallet. Holdings come from Helius. SOL, wrapped SOL, USDC, and USDT are shown as cash. Other tokens are priced and sized against their main pool. The summary contrasts the on-paper total with the value sitting in thin pools (“Exit trap” / “Sell in pieces” / “Easy exit”).
- **Exit estimate.** For each bag: estimated price impact of selling the whole bag, and how much USD you could sell before a 5% hit, from a constant-product approximation of the main pool’s USD reserve. These are estimates from pool depth, not a quote. The UI says so.
- **Risk flags.** On an expanded bag: GeckoTerminal score, holder count, top-10 holder share, honeypot flag, mint and freeze authority, dev holdings, and 7-day liquidity added vs pulled on the main pool (PumpSwap and Meteora DAMM v2 pools only). Flags are labeled bad / warn / ok.
- **Jupiter swaps.** Buy or Sell opens Jupiter’s swap plugin as a modal (falls back to jup.ag if the plugin hasn’t loaded). Wallets connect through the Solana wallet adapter, including the **Solana Mobile Wallet Adapter** on Android / Seeker, and the user signs every swap. An optional referral fee is disclosed under the buttons when configured. My Bags refreshes live balances after a swap.
- **Wallet track records.** Click a wallet anywhere to see total profit, coins won, early buys (first hour of a coin), typical hold time, and a coin-by-coin result. Coins are tappable and open on the Watch screen. Where Coingecko's full trader list has the wallet, its complete numbers are used (marked “✓ full history”); otherwise it's built from trades coinfyi has saved, and the UI says so. **Watch** a wallet and its swaps on any coin are collected every 15 minutes.
- **Installable.** A lightweight PWA so you can add coinfyi to your home screen.

**Data window:** the live tape covers the last 24 hours (or fewer, if the token is so active that 12 pages of 300 trades don’t reach 24h — the UI shows “full 24h” or “last Xh”). A Neon database stores every trade coinfyi sees, and a 15-minute cron also collects trades on trending Solana coins, so wallet records can grow beyond a single session. An hourly job folds trades older than 26 hours into one row per wallet per coin (totals, counts, first/last trade), so track records keep every number while the database stays inside Neon's free storage. That history starts from 3 Dec 2026 and is still being built.

## Track

Entered in **Long Tail: Trading & Financial Markets with Coingecko Data**.

coinfyi is a tool for Solana memecoin traders to see who is actually buying and selling, whether price agrees with the money, whether a bag can be exited, and what risk flags sit on the token — then to size or execute a swap. Numbers are taken from Coingecko onchain data and Solana RPC; exit impact is shown as an estimate; track records disclose their limited sample.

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
| `HELIUS_API_KEY` | Yes | Server (`api/bags.ts`, `api/tags.ts`, `api/holders.ts`, `api/_lib/funders.ts`, `api/_lib/walletSwaps.ts`) | Helius mainnet RPC key: wallet holdings, live top holders, wallet age, wallet funders, and watched-wallet swaps. |
| `DATABASE_URL` | No | Server (`api/_lib/db.ts`) | Neon Postgres connection string. If unset, trade saving and track records are skipped and the rest of the app works as before. |
| `CRON_SECRET` | No | Server (`api/cron/collect.ts`, `api/cron/compact.ts`) | If set, the cron jobs require `Authorization: Bearer $CRON_SECRET`. |
| `MOBULA_API_KEY` | No | Server (`api/wallet-labels.ts`) | Mobula wallet labels (bundler, sniper, insider, fresh wallet) on holders and linked wallets. Needs a Mobula plan with API access; without it the labels simply don't show. |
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
| `GET /tokens/{mint}/info` | `api/check.ts` | Risk flags on an expanded bag: GeckoTerminal score and details, honeypot, mint/freeze authority, holder count, top-10 distribution, developer holding percentage, and verified status. |
| `GET /pools/{pool}/liquidity_events?per_page=50` | `api/check.ts` | Liquidity added vs removed on the main pool over the last 7 days, plus the three largest removes. CoinGecko supports this for PumpSwap and Meteora DAMM v2 pools; other pool types return 400 and the UI hides the 7-day row (`supported: false`). |
| `GET /trending_pools?include=base_token&page=1` | `api/cron/collect.ts` | Background collector (every 15 minutes). Picks up to 10 trending Solana coins (skips SOL and stables) and saves new main-pool trades so wallet track records cover more than the coins a visitor happens to open. |

Derived features that still rest on this data:

- **Money-vs-price warning** compares net USD flow to the price change implied by trade prices in the same window.
- **Exit estimates** use the top pool’s `reserve_in_usd` (or the token’s `total_reserve_in_usd`) with a constant-product approximation: about half the reserve sits on the side you sell into; selling `V` into depth `D` moves price by roughly `V / (D + V)`.
- **Wallet track records** are computed from trades originally fetched from the pool-trades endpoint and saved to Postgres, including token age at the time of the trade.

The chart is drawn with TradingView Lightweight Charts (open source) from the OHLCV endpoint above.

Other APIs (Helius, Jupiter) are supplementary. They do not replace Coingecko for prices, trades, pools, or token info.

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
- **8 Dec** — Chart rework (launch marker, scroll back to launch, stretchable price axis, Lifespan, short subscript prices); in-app wallet connect with the Solana Mobile Wallet Adapter; holder tags (P/L, bought/sold amounts, bought N×, "down, still buying"); live holder count from the chain; 24h volume; market cap that moves with price; pump.fun holder rewards and paired-with; Mobula wallet labels; dev line in the Quick read; red flags (wash-trading numbers, almost no trading, airdropped holders); holder tags on brand-new coins from the feed; flat candles in quiet periods.
- **9 Dec** — Hourly database compaction (keeps track records, stays in Neon's free tier); no false wash-trading flags on big coins with market makers; My Bags live balances after a swap.
- **11 Dec** — Token amounts held by wallets; same-transaction buy+sell count and off-site deploy chip (from *Meme Coin Factories*, arXiv 2609.10246); Quick read reworded to facts only.

## Roadmap

- Grow the trade-history database so wallet track records cover more than the last 24 hours and the coins collected since 3 Dec 2026.
- Keep collecting trending Solana coins on the 15-minute cron, and keep saving every tape a visitor opens.
- Only claim longer history once the database actually has it. The UI already discloses the current window.

## Stack

Vite + React + TypeScript + Tailwind. Serverless functions in `api/` on Vercel. Data: Coingecko onchain API (REST + WebSocket) and Helius. Charts: TradingView Lightweight Charts. Optional Neon Postgres for trade history, wallet names and wallet funders. Swaps via the Jupiter Plugin.

## License

MIT. See [LICENSE](LICENSE).
