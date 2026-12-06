import { useEffect, useState } from "react";

// Wallets this device is watching (kept on the phone; the server only counts watchers).
export type Watched = { w: string; name: string | null };
const KEY = "cf-watched";
const read = (): Watched[] => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
const write = (l: Watched[]) => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* private mode */ } window.dispatchEvent(new Event(KEY)); };

export function useWatched() {
  const [list, setList] = useState<Watched[]>(read);
  useEffect(() => {
    const f = () => setList(read());
    window.addEventListener(KEY, f);
    return () => window.removeEventListener(KEY, f);
  }, []);
  return list;
}

/** Watch / unwatch. Watching asks the server to pull the wallet's latest swaps; resolves to how many were saved. */
export async function toggleWatch(w: string, name: string | null, on: boolean): Promise<number> {
  const l = read().filter((x) => x.w !== w);
  write(on ? [{ w, name }, ...l].slice(0, 30) : l);
  try {
    const r = await fetch(`/api/watch?w=${encodeURIComponent(w)}&on=${on ? 1 : 0}`, { method: "POST" });
    const j = await r.json();
    return j.saved ?? 0;
  } catch { return 0; }
}
