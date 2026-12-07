// Names for wallets: anything we've saved (CoinGecko trader labels, earlier pump.fun lookups), then
// pump.fun profile usernames for the rest. pump.fun has no official API for this, so it's best-effort:
// if the lookup fails the wallet just shows its address. Misses are remembered for a day.
import { labelsOf, saveLabels, saveNoName } from "./db.js";

const DAY = 864e5;

async function pumpName(w: string): Promise<string | null | undefined> {
  try {
    const r = await fetch(`https://frontend-api-v3.pump.fun/users/${w}`, {
      headers: { Accept: "application/json", Origin: "https://pump.fun", Referer: "https://pump.fun/" },
      signal: AbortSignal.timeout(2500),
    });
    if (r.status === 404) return null;            // no pump.fun profile
    if (!r.ok) return undefined;                  // blocked / down: don't remember, try again later
    const j: any = await r.json();
    const name = j?.username ?? j?.user?.username ?? null;
    return typeof name === "string" && name.trim() && name !== w ? name.trim().slice(0, 40) : null;
  } catch { return undefined; }
}

export async function namesFor(wallets: string[], lookUp = 12): Promise<Record<string, string>> {
  const uniq = [...new Set(wallets)].filter(Boolean);
  const saved = await labelsOf(uniq).catch(() => new Map());
  const out: Record<string, string> = {};
  const todo: string[] = [];
  for (const w of uniq) {
    const s = saved.get(w);
    if (s?.label) out[w] = s.label;
    else if (!s || Date.now() - s.at > DAY) todo.push(w);
  }
  const ask = todo.slice(0, lookUp);
  const got = await Promise.all(ask.map(pumpName));
  const found: { wallet: string; label: string }[] = [], none: string[] = [];
  ask.forEach((w, i) => {
    const n = got[i];
    if (n) { out[w] = n; found.push({ wallet: w, label: n }); }
    else if (n === null) none.push(w);
  });
  await Promise.all([saveLabels(found, "pumpfun").catch(() => {}), saveNoName(none, "pumpfun").catch(() => {})]);
  return out;
}
