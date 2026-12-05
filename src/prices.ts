import { useEffect, useState } from "react";

// Live prices for the whole page over ONE connection to /api/stream (CoinGecko OnchainSimpleTokenPrice).
// Any component can ask for coins with useLivePrices(mints); the page subscribes to the union.
export type Live = { p: number; ch: number | null; at: number };

const wanted = new Map<string, number>();   // mint -> how many components want it
const live = new Map<string, Live>();
const listeners = new Set<() => void>();
let ws: WebSocket | null = null;
let delay = 1000, timer: ReturnType<typeof setTimeout> | undefined, sendTimer: ReturnType<typeof setTimeout> | undefined;

const emit = () => listeners.forEach((f) => f());
const subscribe = () => {
  clearTimeout(sendTimer);
  sendTimer = setTimeout(() => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ prices: [...wanted.keys()] })); }, 150);
};

function connect() {
  if (ws || !wanted.size) return;
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/stream`);
  ws.onopen = () => { delay = 1000; subscribe(); };
  ws.onmessage = (e) => {
    let m: any;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.type !== "price" || !Number.isFinite(m.p)) return;
    live.set(m.mint, { p: m.p, ch: m.ch, at: Date.now() });
    emit();
  };
  ws.onclose = () => {
    ws = null;
    if (!wanted.size) return;
    timer = setTimeout(connect, delay);           // 1s, 2s, 4s … 30s
    delay = Math.min(delay * 2, 30000);
  };
}

export function useLivePrices(mints: string[]) {
  const key = [...new Set(mints)].sort().join(",");
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
  useEffect(() => {
    const list = key ? key.split(",") : [];
    for (const m of list) wanted.set(m, (wanted.get(m) ?? 0) + 1);
    if (ws) subscribe(); else { clearTimeout(timer); connect(); }
    return () => {
      for (const m of list) {
        const n = (wanted.get(m) ?? 1) - 1;
        if (n <= 0) { wanted.delete(m); live.delete(m); } else wanted.set(m, n);
      }
      if (!wanted.size) { ws?.close(); ws = null; } else subscribe();
    };
  }, [key]);
  return live;
}
