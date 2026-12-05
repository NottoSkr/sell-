// wss://<site>/api/stream — live trades, pushed the moment they happen.
//
// Browser → this function → CoinGecko's WebSocket (OnchainTrade channel).
// The API key never leaves the server. Each function instance keeps ONE upstream
// connection shared by all of its viewers (CoinGecko allows 10 sockets on our plan,
// up to 100 pools each), subscribed to the union of pools being watched.
//
// Client → server:  {"pool":"<pool address>","base":true}   (base = the coin is the pool's base token)
// Server → client:  {"type":"live"}              stream is up for your pool
//                   {"type":"down"}              stream unavailable, fall back to polling
//                   {"type":"trade","t","k","usd","w","tx","p"}
//
// Connections close when the function hits its max duration; the client reconnects.
import http from "node:http";
import { WebSocketServer, WebSocket } from "ws";

const UPSTREAM = process.env.CG_STREAM_URL || "wss://stream.coingecko.com/v1";
const CHANNEL = JSON.stringify({ channel: "OnchainTrade" });
const MAX_POOLS = 100;
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

type Viewer = { ws: WebSocket; pool: string; base: boolean };
const viewers = new Set<Viewer>();
const pools = new Map<string, Set<Viewer>>(); // pool -> who's watching

let up: WebSocket | null = null;
let upReady = false;               // channel subscription confirmed
let retry = 1000;
let idleTimer: NodeJS.Timeout | null = null;

const send = (ws: WebSocket, m: object) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
const cmd = (data?: object) =>
  JSON.stringify(data ? { command: "message", identifier: CHANNEL, data: JSON.stringify(data) } : { command: "subscribe", identifier: CHANNEL });
const setPools = (list: string[], action: "set_pools" | "unset_pools") => {
  if (up && upReady && list.length) up.send(cmd({ "network_id:pool_addresses": list.map((p) => `solana:${p}`), action }));
};

function connectUpstream() {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) { for (const v of viewers) send(v.ws, { type: "down" }); return; }
  if (up) return;
  const ws = new WebSocket(UPSTREAM, { headers: { "x-cg-pro-api-key": key } });
  up = ws;
  ws.on("open", () => ws.send(cmd()));
  ws.on("message", (raw) => {
    let m: any;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (m.type === "ping" || m.type === "welcome") return;
    if (m.type === "confirm_subscription") {
      upReady = true; retry = 1000;
      setPools([...pools.keys()], "set_pools");
      for (const v of viewers) send(v.ws, { type: "live" });
      return;
    }
    if (m.type === "reject_subscription") { ws.close(); return; }
    if (!m.pa || !m.tx) return; // not a trade
    const watching = pools.get(m.pa);
    if (!watching) return;
    for (const v of watching) {
      const t = toTrade(m, v.base);
      if (t) send(v.ws, { type: "trade", ...t });
    }
  });
  ws.on("close", () => {
    if (up === ws) { up = null; upReady = false; }
    if (!viewers.size) return;
    for (const v of viewers) send(v.ws, { type: "down" });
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

function watch(v: Viewer) {
  let set = pools.get(v.pool);
  if (!set) {
    if (pools.size >= MAX_POOLS) return send(v.ws, { type: "down" });
    set = new Set();
    pools.set(v.pool, set);
    setPools([v.pool], "set_pools");
  }
  set.add(v);
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  if (!up) connectUpstream();
  else if (upReady) send(v.ws, { type: "live" });
}

function unwatch(v: Viewer) {
  viewers.delete(v);
  const set = pools.get(v.pool);
  if (set) {
    set.delete(v);
    if (!set.size) { pools.delete(v.pool); setPools([v.pool], "unset_pools"); }
  }
  // nobody watching for 30s: drop the upstream socket so it doesn't cost credits
  if (!viewers.size && !idleTimer) idleTimer = setTimeout(() => { idleTimer = null; if (!viewers.size) up?.close(); }, 30000);
}

const server = http.createServer((_req, res) => { res.writeHead(426, { "content-type": "text/plain" }); res.end("WebSocket only"); });
const wss = new WebSocketServer({ server, maxPayload: 1024 });

wss.on("connection", (ws) => {
  let v: Viewer | null = null;
  ws.on("message", (raw) => {
    if (v) return; // one pool per connection
    let m: any;
    try { m = JSON.parse(raw.toString()); } catch { return ws.close(); }
    if (typeof m.pool !== "string" || !B58.test(m.pool)) return ws.close();
    v = { ws, pool: m.pool, base: m.base !== false };
    viewers.add(v);
    watch(v);
  });
  ws.on("close", () => { if (v) unwatch(v); });
});

export default server;
