# coinfyi demo script

**Hackathon:** Long Tail: Trading & Financial Markets with Coingecko Data
**Listing:** https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/
**Length:** target ~2:40, hard cap 3:00. Host on YouTube, Loom, or X; anyone with the link must be able to watch it.
**Record on:** the live app, [https://coinfyi.xyz](https://coinfyi.xyz)
**Goal:** a clear 3-minute story. Hit usefulness, Coingecko data at work, end-to-end execution, Solana integration, and this track’s lens — *are the numbers right, and is the risk handled?*

Do not claim profits. The listing says you don’t need to show profits. Show how the tool works and the data behind it. If a money-vs-price warning or a KOL tag is on screen, linger on it. If a token has no warning that day, still show net flow vs price change and say what the warning would look like.

**Before you record**

- Use a desktop browser, dark UI, hide bookmarks. Start on the Watch tab (`?token=` is fine).
- Pick a token that is actively trading. Prefer one that currently shows the money-vs-price warning and a known trader on the tape (the Cupsey / “buyers up net, price still down” shot is ideal if it’s still up). Otherwise use the on-site BONK or WIF try-it button.
- Have a Solana wallet address ready for My Bags (yours or a public wallet you’re comfortable showing). Don’t show seed phrases or private keys.
- You can open the Jupiter swap modal; you do not need to complete a swap (paper trading is allowed).
- Confirm the footer credit is visible in at least one wide shot.

Spoken lines are a guide, not a teleprompter. Talk like yourself. If you run long, cut the track-record coin list, not the warning or the risk flags.

---

### 0:00–0:18 — Hook

**On screen:** coinfyi.xyz, Watch tab, empty or with a token already loading.

**Voiceover:**
“If you trade Solana memecoins, price and money don’t always agree — and a bag that looks fine on paper can be unsellable. coinfyi is a live tape for those traders. It shows who’s actually buying and selling, flags when the money and the price disagree, and tells you whether you can exit.”

### 0:18–0:32 — What it is, where it runs

**On screen:** Paste a mint (or tap BONK / WIF). Show the loading state: “Pulling every trade from the last 24h…” then the coin header with symbol, age, and trade count.

**Voiceover:**
“This is the live app at coinfyi.xyz. I’m entering it in the Trading and Financial Markets track. All of the market data is Coingecko’s Solana onchain API — the same trades, prices, and pool depth the product runs on.”

### 0:32–1:12 — Live tape, net flow, warning, tags

**On screen:**

1. The price, 24h change, and GeckoTerminal chart at the top. Then the four net-flow windows (5m, 1h, 6h, 24h): net dollars, buy/sell bar, wallets in vs out, price change.
2. If the amber warning is up, fill the frame and read it.
3. Scroll the live tape. Point out a BUY/SELL, a dollar size, a Solscan link. If a known KOL, whale, or new-wallet tag is on a row, stop there.
4. Tap through the tabs (Top traders, Buyers, Sellers, Live) — don’t linger. Point at the 🔥 trending ticker under the logo once.

**Voiceover:**
“Here’s the last 24 hours on the main pool, with the price and Coingecko’s GeckoTerminal chart up top. New trades stream in live, the second they happen. Net flow is dollars bought minus sold, next to the price change over the same window. When those disagree — buyers up net but price still down, or the other way around — coinfyi warns you, in plain language. On this tape you can also see known KOLs, top holders, and new wallets. I want the numbers to be right, and the risk visible, before anyone hits buy or sell.”

*(If no warning is showing: “No disagreement on this window right now. When buyers are up net and price is still down, or sellers are out and price is up, that warning appears here.”)*

### 1:12–1:52 — My Bags, exit estimate, risk flags

**On screen:** Switch to **My bags**. Paste the wallet, hit Check. Show the on-paper total vs “Stuck in thin pools,” then open one token bag: Sell whole bag impact, Max at 5% hit, pool depth, 24h volume, GT score, holders, top 10, 7-day liquidity if present, and the risk-flag chips. Pause on the line “Exit numbers are estimates from pool depth, not a quote.”

**Voiceover:**
“Paste a Solana wallet and you get My Bags. Holdings come from Helius on Solana mainnet; prices and pool depth come from Coingecko. The top of the screen is the honest split: what’s on paper, versus what’s stuck in thin pools. Open a bag and you get an exit estimate — what selling the whole thing would do to the price, and how much you can sell before a 5% hit. Those are estimates from pool depth, not a quote. Underneath are the risk flags: honeypot, freeze or mint authority, holder concentration, dev holdings, and whether liquidity is leaving the main pool.”

### 1:52–2:18 — Wallet track record and honest limits

**On screen:** Go back to Watch (or open flow from the bag). Click a wallet on the tape. Show the track-record modal: PnL, wins, early buys, typical hold, one or two coin rows. Make sure the footer is readable: “From trades coinfyi has seen… main pool only. Not this wallet’s full history.”

**Voiceover:**
“Click any wallet and you get a track record — but only from trades coinfyi has actually seen, on the main pool, starting December 3rd. We’re building a database in the background, including trending Solana coins every fifteen minutes, so that history can get longer. We’re not going to pretend it’s a full wallet history until it is.”

### 2:18–2:32 — Solana wallet and Jupiter swap

**On screen:** Click **Buy** or **Sell**. Jupiter modal opens. Do not complete a transaction unless you want to. Show the fee note if it’s visible. Close the modal.

**Voiceover:**
“If you decide to act, Buy and Sell open Jupiter. You connect a Solana wallet and sign the swap yourself. I’m not going to complete a trade here — the listing doesn’t require it.”

### 2:32–2:40 — Close

**On screen:** Zoom out so the UI and the footer credit are visible: “Data provided by CoinGecko · On-chain data provided by GeckoTerminal.” End on https://coinfyi.xyz.

**Voiceover:**
“coinfyi: live tape, real Coingecko onchain data, Solana wallets and swaps. Try it on your bag at coinfyi.xyz.”

---

### Timing check

| Block | Time | Running |
| --- | --- | --- |
| Hook | 0:18 | 0:18 |
| What it is | 0:14 | 0:32 |
| Tape / warning / tags | 0:40 | 1:12 |
| My Bags / risk | 0:40 | 1:52 |
| Track record | 0:26 | 2:18 |
| Jupiter | 0:14 | 2:32 |
| Close | 0:08 | **2:40** |

If you’re over 2:50, skip Top traders and the Jupiter click; keep the warning, the exit estimate, and the risk flags. If you’re under 2:20, slowly reread the warning and one risk-flag chip.

### Judging criteria this script hits

- **Usefulness:** a specific user (Solana memecoin traders) and a problem they’d have next week (who’s moving the coin, can I exit).
- **Coingecko data at work:** tape, prices, pool depth, token info, liquidity events — say the source out loud.
- **Execution:** the live app, walked end to end. README + `.env.example` cover running it locally.
- **Solana integration:** onchain Solana data, Helius RPC, Jupiter wallet connect / signed swap, Solscan links.
- **Design and demo:** one path through Watch → warning → Bags → risk → record → swap.
- **Track lens:** estimates are labeled estimates; risk flags are on screen; track records disclose their sample.

### Upload

YouTube, Loom, or X. Set the video to public, or “anyone with the link.” Title suggestion: `coinfyi — live tape for Solana memecoin traders (Long Tail demo)`.
