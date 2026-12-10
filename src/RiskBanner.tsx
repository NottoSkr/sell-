// Prominent scam / risk banner. The server (`/api/risk` and the bag check) decides the level.

export type RiskReport = {
  level: "ok" | "warn" | "high" | "scam";
  title: string;
  summary: string;
  reasons: { id: string; text: string }[];
};

export function riskLabel(level: RiskReport["level"]) {
  if (level === "scam") return "Scam risk";
  if (level === "high") return "High risk";
  if (level === "warn") return "Risk";
  return "";
}

export default function RiskBanner({ risk }: { risk: RiskReport }) {
  if (risk.level === "ok" || !risk.reasons.length) return null;
  const hot = risk.level === "scam" || risk.level === "high";
  return (
    <div className={`rounded-xl p-3.5 ring-1 ring-inset ${hot ? "bg-red-500/15 ring-red-400/50" : "bg-amber-400/10 ring-amber-400/40"}`}>
      <div className={`font-display text-base font-bold leading-tight ${hot ? "text-red-200" : "text-amber-100"}`}>
        ⚠ {risk.title}
      </div>
      <p className={`mt-1 text-sm leading-snug ${hot ? "text-red-100" : "text-amber-50"}`}>{risk.summary}</p>
      <ul className="mt-2 space-y-1.5">
        {risk.reasons.map((r) => (
          <li key={r.id} className="flex gap-2 text-sm leading-snug text-zinc-100">
            <span className={hot ? "text-red-300" : "text-amber-300"}>•</span>
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[10px] leading-snug text-zinc-500">Pattern check from the pool, the trades, and the top holders. Not a guarantee.</p>
    </div>
  );
}
