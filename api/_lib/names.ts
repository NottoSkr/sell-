// Names for wallets: anything we've saved (CoinGecko trader labels, earlier pump.fun lookups), then
// pump.fun profile usernames for the rest. pump.fun has no official API for this, so it's best-effort:
// if the lookup fails the wallet just shows its address. Misses are remembered for a day.
import { labelsOf, saveLabels, saveNoName, pfpsOf, savePfps } from "./db.js";

const DAY = 864e5;

type Profile = { name: string | null; pfp: string | null; x: string | null; followers: number | null };

// undefined = couldn't ask (blocked/down); otherwise what the profile has (both null = no profile)
async function pumpProfile(w: string): Promise<Profile | undefined> {
  try {
    const r = await fetch(`https://frontend-api-v3.pump.fun/users/${w}`, {
      headers: { Accept: "application/json", Origin: "https://pump.fun", Referer: "https://pump.fun/" },
      signal: AbortSignal.timeout(2500),
    });
    if (r.status === 404) return { name: null, pfp: null, x: null, followers: null }; // no pump.fun profile
    if (!r.ok) return undefined;                  // blocked / down: don't remember, try again later
    const j: any = await r.json();
    const u = j?.user ?? j;
    const name = u?.username ?? null;
    const img = u?.profile_image ?? u?.profileImage ?? u?.image ?? null;
    const xh = u?.x_username ?? null; // the X account linked on their pump.fun profile
    const fl = Number(u?.followers);
    return {
      name: typeof name === "string" && name.trim() && name !== w ? name.trim().slice(0, 40) : null,
      pfp: typeof img === "string" && /^https:\/\//.test(img) ? img : null,
      x: typeof xh === "string" && /^[A-Za-z0-9_]{1,15}$/.test(xh) ? xh : null,
      followers: Number.isFinite(fl) && fl >= 0 ? Math.min(Math.round(fl), 2e9) : null,
    };
  } catch { return undefined; }
}

export async function namesFor(wallets: string[], lookUp = 12): Promise<{ names: Record<string, string>; pfps: Record<string, string>; xs: Record<string, string>; followers: Record<string, number> }> {
  const uniq = [...new Set(wallets)].filter(Boolean);
  const [saved, savedPfp] = await Promise.all([
    labelsOf(uniq).catch(() => new Map()),
    pfpsOf(uniq).catch(() => new Map<string, { url: string; x: string | null; followers: number | null; at: number }>()),
  ]);
  const names: Record<string, string> = {}, pfps: Record<string, string> = {}, xs: Record<string, string> = {}, followers: Record<string, number> = {};
  const todo: string[] = [];
  for (const w of uniq) {
    const s = saved.get(w), p = savedPfp.get(w);
    if (s?.label) names[w] = s.label;
    if (p?.url) pfps[w] = p.url;
    if (p?.x) xs[w] = p.x;
    if (p?.followers) followers[w] = p.followers;
    const needName = !s?.label && (!s || Date.now() - s.at > DAY);
    const needPfp = !p || (!p.url && Date.now() - p.at > DAY) || Date.now() - p.at > 7 * DAY;
    if (needName || needPfp) todo.push(w);
  }
  const ask = todo.slice(0, lookUp);
  const got = await Promise.all(ask.map(pumpProfile));
  const found: { wallet: string; label: string }[] = [], none: string[] = [], pics: { wallet: string; url: string; x: string | null; followers: number | null }[] = [];
  ask.forEach((w, i) => {
    const g = got[i];
    if (!g) return; // couldn't ask: try again next time
    if (!names[w]) {
      if (g.name) { names[w] = g.name; found.push({ wallet: w, label: g.name }); }
      else none.push(w);
    }
    if (g.pfp) pfps[w] = g.pfp;
    if (g.x) xs[w] = g.x;
    if (g.followers) followers[w] = g.followers;
    pics.push({ wallet: w, url: g.pfp ?? "", x: g.x, followers: g.followers });
  });
  await Promise.all([
    saveLabels(found, "pumpfun").catch(() => {}),
    saveNoName(none, "pumpfun").catch(() => {}),
    savePfps(pics).catch(() => {}),
  ]);
  return { names, pfps, xs, followers };
}
