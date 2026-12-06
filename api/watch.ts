// POST /api/watch?w=<wallet>&on=1|0 — watch or unwatch a wallet. Watching pulls its latest swaps right away;
// the 15-minute collector keeps them coming. Watching is per device in the app; here we only count watchers.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { setWatch, sql } from "./_lib/db.js";
import { collectWallet } from "./_lib/walletSwaps.js";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const w = String(req.query.w ?? "").trim();
  if (!B58.test(w)) return res.status(400).json({ error: "That doesn't look like a wallet address." });
  if (!sql) return res.status(200).json({ watching: req.query.on === "1", saved: 0, note: "No database connected." });
  const on = req.query.on === "1";
  try {
    await setWatch(w, on);
    const saved = on ? await collectWallet(w, null).catch((e) => { console.error("watch collect", e); return 0; }) : 0;
    return res.status(200).json({ watching: on, saved });
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
