// GET /api/cron/deep — runs every minute (vercel.json). Moves the oldest active full-history scan forward by
// one step (~4 minutes of work), saving progress, so big wallets finish over several runs.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { sql } from "../_lib/db.js";
import { nextJob, tick } from "../_lib/deep.js";

export const maxDuration = 300;

function allowed(req: VercelRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret) return req.headers.authorization === `Bearer ${secret}`;
  return String(req.headers["user-agent"] ?? "").startsWith("vercel-cron");
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!allowed(req)) return res.status(401).json({ error: "Not allowed." });
  if (!sql) return res.status(200).json({ skipped: "No database connected." });
  const job = await nextJob();
  if (!job) return res.status(200).json({ idle: true });
  const done = await tick(job);
  return res.status(200).json({ wallet: done.wallet, status: done.status, phase: done.phase });
}
