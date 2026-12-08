// Names for wallets: whatever we've saved (CoinGecko trader labels, plus any names saved earlier).
// No live lookups: pump.fun has no public API for profiles and blocks server requests.
import { labelsOf } from "./db.js";

export async function namesFor(wallets: string[]): Promise<{ names: Record<string, string> }> {
  const uniq = [...new Set(wallets)].filter(Boolean);
  const saved = await labelsOf(uniq).catch(() => new Map());
  const names: Record<string, string> = {};
  for (const w of uniq) {
    const s = saved.get(w);
    if (s?.label) names[w] = s.label;
  }
  return { names };
}
