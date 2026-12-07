// Wallet names shown instead of addresses. Asks /api/names in small batches and remembers answers.
import { useEffect, useState } from "react";
import { KOLS } from "./kols";

const known = new Map<string, string | null>();
const waiting = new Set<string>();
const subs = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  timer = null;
  const batch = [...waiting].slice(0, 40);
  batch.forEach((w) => waiting.delete(w));
  if (waiting.size) timer = setTimeout(flush, 60);
  if (!batch.length) return;
  fetch(`/api/names?w=${batch.join(",")}`).then((r) => (r.ok ? r.json() : { names: {} })).catch(() => ({ names: {} }))
    .then((j: { names?: Record<string, string> }) => {
      for (const w of batch) known.set(w, j.names?.[w] ?? null);
      subs.forEach((f) => f());
    });
}

export function nameOf(w: string): string | null {
  return KOLS[w]?.name ?? known.get(w) ?? null;
}

export function useName(w: string): string | null {
  const [, bump] = useState(0);
  useEffect(() => {
    if (KOLS[w] || known.has(w)) return;
    const f = () => bump((n) => n + 1);
    subs.add(f);
    waiting.add(w);
    if (!timer) timer = setTimeout(flush, 60);
    return () => { subs.delete(f); };
  }, [w]);
  return nameOf(w);
}
