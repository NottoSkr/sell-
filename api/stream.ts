// wss://<site>/api/stream — live trades and live prices, pushed the moment they happen.
//
// Browser → this function → CoinGecko's WebSocket. The API key never leaves the server.
// Each function instance keeps ONE upstream connection shared by all of its viewers, with two channels:
//   OnchainTrade            — trades on the pools people are watching (set_pools)
//   OnchainSimpleTokenPrice — prices of the coins people are looking at (set_tokens)
// CoinGecko limits: 10 sockets on our plan, up to 100 pools / tokens per channel per socket.
//
// Client → server (either or both, any time):
//   {"pool":"<pool address>","base":true}   watch one pool's trades (base = coin is the pool's base token)
//   {"prices":["<mint>", ...]}              price updates for these coins (replaces the previous list, max 40)
// Server → client:
//   {"type":"live"} / {"type":"down"}       trade stream up / unavailable (fall back to polling)
//   {"type":"trade","t","k","usd","w","tx","p"}
//   {"type":"price","mint","p","ch","mc","v"} ch = 24h change in %
//
// Connections close when the function hits its max duration; the client reconnects.
import http from "node:http";
import { WebSocketServer, WebSocket } from "ws";

const UPSTREAM = process.env.CG_STREAM_URL || "wss://stream.coingecko.com/v1";
const TRADES = JSON.stringify({ channel: "OnchainTrade" });
const PRICES = JSON.stringify({ channel: "OnchainSimpleTokenPrice" });
const MAX = 100;
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

type Viewer = { ws: WebSocket; pool: string | null; base: boolean; mints: Set<string> };
const viewers = new Set<Viewer>();
const pools = new Map<string, Set<Viewer>>();  // pool -> who's watching its trades
const tokens = new Map<string, Set<Viewer>>(); // mint -> who wants its price

let up: WebSocket | null = null;
const ready = { trades: false, prices: false };
let retry = 1000;
let idleTimer: NodeJS.Timeout | null = null;

const send = (ws: WebSocket, m: object) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
const msg = (identifier: string, data?: object) =>
  JSON.stringify(data ? { command: "message", identifier, data: JSON.stringify(data) } : { command: "subscribe", identifier });
const setPools = (list: string[], action: "set_pools" | "unset_pools") => {
  if (up && ready.trades && list.length) up.send(msg(TRADES, { "network_id:pool_addresses": list.map((p) => `solana:${p}`), action }));
};
const setTokens = (list: string[], action: "set_tokens" | "unset_tokens") => {
  if (up && ready.prices && list.length) up.send(msg(PRICES, { "network_id:token_addresses": list.map((t) => `solana:${t}`), action }));
};

function connectUpstream() {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) { for (const v of viewers) send(v.ws, { type: "down" }); return; }
  if (up) return;
  const ws = new WebSocket(UPSTREAM, { headers: { "x-cg-pro-api-key": key } });
  up = ws;
  ws.on("open", () => { ws.send(msg(TRADES)); ws.send(msg(PRICES)); });
  ws.on("message", (raw) => {
    let m: any;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (m.type === "ping" || m.type === "welcome") return;
    if (m.type === "confirm_subscription" || m.type === "reject_subscription") {
      const ok = m.type === "confirm_subscription";
      if (m.identifier === PRICES) {
        ready.prices = ok;
        if (ok) setTokens([...tokens.keys()], "set_tokens");
      } else {
        ready.trades = ok;
        if (ok) { retry = 1000; setPools([...pools.keys()], "set_pools"); }
        for (const v of viewers) if (v.pool) send(v.ws, { type: ok ? "live" : "down" });
      }
      return;
    }
    // price update (has a token address and a price)
    if (m.ta && m.p != null) {
      const who = tokens.get(m.ta);
      if (who) for (const v of who) send(v.ws, { type: "price", mint: m.ta, p: Number(m.p), ch: m.pp == null ? null : Number(m.pp), mc: m.m ?? null, v: m.v ?? null });
      return;
    }
    // trade
    if (!m.pa || !m.tx) return;
    const watching = pools.get(m.pa);
    if (!watching) return;
    for (const v of watching) {
      const t = toTrade(m, v.base);
      if (t) send(v.ws, { type: "trade", ...t });
    }
  });
  ws.on("close", () => {
    if (up === ws) { up = null; ready.trades = false; ready.prices = false; }
    if (!viewers.size) return;
    for (const v of viewers) if (v.pool) send(v.ws, { type: "down" });
    setTimeout(connectUpstream, retry);          // back off: 1s, 2s, 4s … 30s
    retry = Math.min(retry * 2, 30000);
  });
  ws.on("error", () => { /* "close" follows and handles retry */ });
}

// CoinGecko sides/prices are relative to the pool's base token; flip them when our coin is the quote.
function toTrade(m: any, base: boolean) {
  const usd = Number(m.vo);
  if (!Number.isFinite(usd) || !m.txf) return null;
  const amt = Number(base ? m.to : m.toq);
  const p = Number.isFinite(amt) && amt > 0 ? usd / amt : base && Number.isFinite(Number(m.pu)) ? Number(m.pu) : null;
  const buyBase = m.ty === "b";
  return { t: Number(m.t) || Date.now(), k: (base ? buyBase : !buyBase) ? "b" : "s", usd, w: m.txf, tx: m.tx, p };
}

const keepAlive = () => {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  if (!up) connectUpstream();
};

function watchPool(v: Viewer, pool: string, base: boolean) {
  if (v.pool) return; // one pool per connection
  let set = pools.get(pool);
  if (!set) {
    if (pools.size >= MAX) return send(v.ws, { type: "down" });
    set = new Set(); pools.set(pool, set); setPools([pool], "set_pools");
  }
  v.pool = pool; v.base = base; set.add(v);
  keepAlive();
  if (up && ready.trades) send(v.ws, { type: "live" });
}

function watchPrices(v: Viewer, mints: string[]) {
  const next = new Set(mints.filter((x) => B58.test(x)).slice(0, 40));
  for (const old of v.mints) if (!next.has(old)) dropToken(v, old);
  for (const mint of next) {
    if (v.mints.has(mint)) continue;
    let set = tokens.get(mint);
    if (!set) {
      if (tokens.size >= MAX) continue; // full: that coin just won't tick live
      set = new Set(); tokens.set(mint, set); setTokens([mint], "set_tokens");
    }
    set.add(v);
  }
  v.mints = next;
  keepAlive();
}

function dropToken(v: Viewer, mint: string) {
  const set = tokens.get(mint);
  if (!set) return;
  set.delete(v);
  if (!set.size) { tokens.delete(mint); setTokens([mint], "unset_tokens"); }
}

function leave(v: Viewer) {
  viewers.delete(v);
  if (v.pool) {
    const set = pools.get(v.pool);
    if (set) { set.delete(v); if (!set.size) { pools.delete(v.pool); setPools([v.pool], "unset_pools"); } }
  }
  for (const mint of v.mints) dropToken(v, mint);
  // nobody watching for 30s: drop the upstream socket so it doesn't cost credits
  if (!viewers.size && !idleTimer) idleTimer = setTimeout(() => { idleTimer = null; if (!viewers.size) up?.close(); }, 30000);
}

const server = http.createServer((_req, res) => { res.writeHead(426, { "content-type": "text/plain" }); res.end("WebSocket only"); });
const wss = new WebSocketServer({ server, maxPayload: 4096 });

wss.on("connection", (ws) => {
  const v: Viewer = { ws, pool: null, base: true, mints: new Set() };
  viewers.add(v);
  ws.on("message", (raw) => {
    let m: any;
    try { m = JSON.parse(raw.toString()); } catch { return ws.close(); }
    if (typeof m.pool === "string") {
      if (!B58.test(m.pool)) return ws.close();
      watchPool(v, m.pool, m.base !== false);
    }
    if (Array.isArray(m.prices)) watchPrices(v, m.prices.map(String));
  });
  ws.on("close", () => leave(v));
});

export default server;
