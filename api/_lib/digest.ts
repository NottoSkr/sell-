// The daily "what got flagged today" digest: an X post and a longer Telegram post, written by Claude Haiku
// from the flag_log facts only. If the AI call fails (no credits, outage) or breaks a rule, a plain template
// built from the same facts is saved instead, so there is always a digest.
import { generateText } from "ai";
import { flaggedToday, saveDigest, type FlagRow } from "./db.js";

const MODEL = process.env.DIGEST_MODEL || "anthropic/claude-haiku-5.5";

const money = (n: number | null) =>
  n == null ? "?" : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(0)}`;
const tag = (c: FlagRow) => (c.symbol ? `$${c.symbol.replace(/[^A-Za-z0-9]/g, "").slice(0, 12) || c.mint.slice(0, 4)}` : c.mint.slice(0, 4));

// words that would turn a fact sheet into a call to trade: never allowed in a post
const BANNED = /\b(buy now|should buy|don't miss|dont miss|will pump|gonna pump|going to pump|moon|100x|1000x|ape in|load up|guaranteed|financial advice|not financial advice|nfa|dyor|sell now|get out now)\b/i;

function template(coins: FlagRow[]) {
  if (!coins.length) {
    return {
      x: "Quiet day on coinfyi. None of the trending Solana coins tripped a red flag in the last 24h. Check any coin before you ape: coinfyi.xyz",
      long: "Quiet day. coinfyi checked the trending Solana coins every 5 minutes and none of them tripped a red flag in the last 24 hours.\n\nPaste any coin at coinfyi.xyz to see who's really trading it.",
    };
  }
  const top = coins.slice(0, 3);
  const x = `${coins.length} trending Solana coin${coins.length === 1 ? "" : "s"} got flagged on coinfyi in the last 24h.\n\n` +
    top.map((c) => `${tag(c)}: ${c.flags[0]}`).join("\n") + "\n\nCheck before you buy: coinfyi.xyz";
  const long = `What got flagged on coinfyi today (last 24h)\n\n` +
    coins.map((c) => `${tag(c)} · MC ${money(c.mcap)}\n${c.flags.map((f) => `- ${f}`).join("\n")}`).join("\n\n") +
    "\n\nThese are facts from the coins' own trades, not calls. Look any coin up at coinfyi.xyz";
  return { x: x.length <= 280 ? x : `${coins.length} trending Solana coins got flagged on coinfyi today. ${tag(top[0])}: ${top[0].flags[0]} Check before you buy: coinfyi.xyz`.slice(0, 280), long };
}

const RULES = `You write the daily coinfyi digest for Michael, who runs the KY Crypto Degen account.
coinfyi is a Solana memecoin terminal that flags wash trading, bot groups and dead volume.

Voice: casual, plain, a real person posting, not a press release. No cussing. No hashtags. At most one emoji per post. Cashtags like $LUCI are fine.

Hard rules:
- Use ONLY the facts given. Never add numbers, names, reasons or predictions that are not in the facts.
- Describe what the trades show. Never tell anyone to buy, sell, ape, avoid or hold. No price predictions. No "NFA" or "DYOR".
- Flags are warnings, not proof. Say what was seen ("63x its market cap in volume"), not accusations ("this is a scam", "rug").
- Both posts end by pointing to coinfyi.xyz.

Reply in exactly this format and nothing else:
X:
<one post, 280 characters or fewer, covering the 2-3 biggest flags>
LONG:
<a Telegram post: one short opening line, then each coin as its own short paragraph with its cashtag, market cap and what was flagged>`;

function facts(coins: FlagRow[]) {
  return coins.map((c) => [
    `${tag(c)} (market cap ${money(c.mcap)}, 24h price ${c.change24 == null ? "?" : `${c.change24 >= 0 ? "+" : ""}${c.change24.toFixed(0)}%`}, 24h volume ${money(c.vol24)})`,
    ...c.flags.map((f) => `  - ${f}`),
    `  - flagged on ${c.times} of coinfyi's 5-minute checks`,
  ].join("\n")).join("\n");
}

export async function makeDigest() {
  const coins = await flaggedToday();
  const plain = template(coins);
  let out = plain, byAi = false;
  if (coins.length) {
    try {
      const { text } = await generateText({
        model: MODEL,
        instructions: RULES,
        prompt: `Coins flagged in the last 24 hours, most-flagged first:\n${facts(coins)}`,
        temperature: 0.4,
        maxOutputTokens: 900,
        maxRetries: 2,
        abortSignal: AbortSignal.timeout(40_000),
      });
      const m = text.match(/X:\s*([\s\S]*?)\s*LONG:\s*([\s\S]*)$/);
      const x = m?.[1].trim() ?? "", long = m?.[2].trim() ?? "";
      if (x && long && x.length <= 280 && !BANNED.test(x) && !BANNED.test(long) && /coinfyi\.xyz/i.test(x)) { out = { x, long }; byAi = true; }
      else console.error("digest: AI reply broke a rule, using the template", { len: x.length });
    } catch (e) {
      console.error("digest: AI call failed, using the template:", (e as Error).message);
    }
  }
  const coinList = coins.map((c) => ({ mint: c.mint, symbol: c.symbol, flags: c.flags, mcap: c.mcap }));
  await saveDigest(out.x, out.long, coinList, byAi);
  return { ...out, coins: coinList, byAi };
}
