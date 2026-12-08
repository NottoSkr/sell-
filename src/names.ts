// Wallet names and profile pictures shown instead of addresses. Asks /api/names in small batches and
// remembers answers. Known traders (kols.ts) keep their hand-checked name; the picture still comes from
// their pump.fun profile, with their X avatar as a fallback.
import { useEffect, useState } from "react";
import { KOLS } from "./kols";

const known = new Map<string, string | null>();
const pics = new Map<string, string | null>();
const xs = new Map<string, string | null>();
const fols = new Map<string, number>();
const asked = new Set<string>();
const waiting = new Set<string>();
const subs = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  timer = null;
  const batch = [...waiting].slice(0, 40);
  batch.forEach((w) => waiting.delete(w));
  if (waiting.size) timer = setTimeout(flush, 60);
  if (!batch.length) return;
  fetch(`/api/names?w=${batch.join(",")}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
    .then((j: { names?: Record<string, string>; pfps?: Record<string, string>; xs?: Record<string, string>; followers?: Record<string, number> }) => {
      for (const w of batch) { known.set(w, j.names?.[w] ?? null); pics.set(w, j.pfps?.[w] ?? null); xs.set(w, j.xs?.[w] ?? null); const f = j.followers?.[w]; if (f) fols.set(w, f); }
      subs.forEach((f) => f());
    });
}

export function nameOf(w: string): string | null {
  return KOLS[w]?.name ?? known.get(w) ?? null;
}

// X handle: hand-checked list first, else the one linked on their pump.fun profile
export function xOf(w: string): string | null {
  return KOLS[w]?.x ?? xs.get(w) ?? null;
}

export function pfpOf(w: string): string | null {
  const p = pics.get(w);
  if (p) return p;
  const x = xOf(w);
  return x && pics.has(w) ? `https://unavatar.io/x/${x}?fallback=false` : null;
}

function useLookup(w: string) {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!w) return;
    const f = () => bump((n) => n + 1);
    subs.add(f);
    if (!asked.has(w)) {
      asked.add(w);
      waiting.add(w);
      if (!timer) timer = setTimeout(flush, 60);
    }
    return () => { subs.delete(f); };
  }, [w]);
}

export function useName(w: string): string | null {
  useLookup(w);
  return nameOf(w);
}

export function usePfp(w: string): string | null {
  useLookup(w);
  return pfpOf(w);
}

export function useX(w: string): string | null {
  useLookup(w);
  return xOf(w);
}

// pump.fun followers. Plenty of big pump.fun traders have no X account; this is how they show up.
export const BIG_FOLLOWING = 1000;
export function followersOf(w: string): number | null {
  return fols.get(w) ?? null;
}
export function useFollowers(w: string): number | null {
  useLookup(w);
  return followersOf(w);
}
