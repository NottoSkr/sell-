// GET /api/cron/digest — once a day (vercel.json, 21:43 UTC = 4:43pm ET). Writes the daily flagged-coins digest.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { sql } from "../_lib/db.js";
import { makeDigest } from "../_lib/digest.js";

export const maxDuration = 60;

function allowed(req: VercelRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret) return req.headers.authorization === `Bearer ${secret}`;
  return String(req.headers["user-agent"] ?? "").startsWith("vercel-cron");
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!allowed(req)) return res.status(401).json({ error: "Not allowed." });
  if (!sql) return res.status(200).json({ skipped: "No database connected." });
  const d = await makeDigest();
  return res.status(200).json({ coins: d.coins.length, byAi: d.byAi });
}
