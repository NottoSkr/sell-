// GET /api/digest — the latest daily digest. If none was made in the last 20 hours (first run, or the
// daily job missed), makes one now; the 20-hour rule keeps repeat visits from running the AI again.
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { latestDigest } from "./_lib/db.js";
import { makeDigest } from "./_lib/digest.js";

export const maxDuration = 60;

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  try {
    let d = await latestDigest();
    if (!d || Date.now() - d.at > 20 * 36e5) {
      await makeDigest();
      d = await latestDigest();
    }
    if (!d) return res.status(503).json({ error: "No database connected." });
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    return res.status(200).json(d);
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
}
