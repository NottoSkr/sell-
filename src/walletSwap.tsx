// Our own wallet connection for Jupiter's swap box. Jupiter Plugin's built-in wallet picker could start
// Mobile Wallet Adapter on Android but never open the wallet app, so we connect the wallet ourselves
// (Solana wallet adapter, which includes Mobile Wallet Adapter on Android) and hand it to Jupiter
// ("wallet passthrough"). Loaded only when someone taps Buy or Sell, so it adds nothing to page load.
import { useEffect, useMemo, useRef, useState } from "react";
import { ev } from "./track";
import { createRoot } from "react-dom/client";
import { ConnectionProvider, WalletProvider, useWallet, type WalletContextState } from "@solana/wallet-adapter-react";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import {
  SolanaMobileWalletAdapter, createDefaultAddressSelector, createDefaultAuthorizationResultCache, createDefaultWalletNotFoundHandler,
} from "@solana-mobile/wallet-adapter-mobile";

type JupiterPlugin = {
  init: (o: Record<string, unknown>) => void;
  syncProps?: (p: { passthroughWalletContextState?: WalletContextState }) => void;
};
const jup = () => (window as unknown as { Jupiter?: JupiterPlugin }).Jupiter;

// "mainnet" in the address tells Mobile Wallet Adapter which network to ask the wallet for
const RPC = "https://api.mainnet-beta.solana.com";

let latest: WalletContextState | null = null;
let showPicker: (v: boolean) => void = () => {};
let started: Promise<void> | null = null;

function Bridge({ ready }: { ready: () => void }) {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { showPicker = (v) => { setErr(null); setOpen(v); }; ready(); }, []);
  // keep Jupiter's swap box in step with our wallet (connected, switched, disconnected)
  useEffect(() => {
    latest = w;
    jup()?.syncProps?.({ passthroughWalletContextState: w });
    if (w.connected) setOpen(false);
  }, [w.connected, w.publicKey, w.wallet, w.connecting]);
  // "Wallet connected": the wallet app's name only, never the address; once per connection
  const was = useRef(false);
  useEffect(() => {
    if (w.connected && !was.current) ev("Wallet connected", { wallet: w.wallet?.adapter.name ?? "unknown" });
    was.current = w.connected;
  }, [w.connected]);

  const list = useMemo(() => w.wallets
    .filter((x) => x.readyState === WalletReadyState.Installed || x.readyState === WalletReadyState.Loadable)
    .sort((a, b) => (a.adapter.name === "Mobile Wallet Adapter" ? -1 : b.adapter.name === "Mobile Wallet Adapter" ? 1 : 0)), [w.wallets]);

  // connect straight from the tap: Android only lets a page open the wallet app during a user tap
  const pick = (name: WalletName) => {
    setErr(null);
    const target = w.wallets.find((x) => x.adapter.name === name)?.adapter;
    if (!target) return;
    w.select(name);
    target.connect().catch((e: Error) => setErr(e?.message || "The wallet didn’t connect. Try again."));
  };

  if (!open) return null;
  const here = typeof location !== "undefined" ? location.href : "https://www.coinfyi.xyz";
  return (
    <div className="fixed inset-0 z-[2147483000] flex items-end justify-center bg-black/70 sm:items-center" onClick={() => setOpen(false)}>
      <div className="w-full max-w-sm space-y-3 rounded-t-3xl bg-[#0f1216] p-5 text-sm ring-1 ring-white/10 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="font-display text-lg font-bold">Connect a wallet</div>
          <button onClick={() => setOpen(false)} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.06] text-zinc-300 ring-1 ring-inset ring-white/10">✕</button>
        </div>
        {list.length === 0 && <p className="text-zinc-400">No Solana wallet found on this device.</p>}
        {list.map((x) => (
          <button key={x.adapter.name} onClick={() => pick(x.adapter.name)} disabled={w.connecting}
            className="flex w-full items-center gap-3 rounded-xl bg-white/[0.05] px-4 py-3 text-left font-semibold ring-1 ring-inset ring-white/10 active:bg-white/10 disabled:opacity-60">
            {x.adapter.icon && <img src={x.adapter.icon} alt="" className="h-7 w-7 rounded-lg" />}
            <span className="flex-1">{x.adapter.name === "Mobile Wallet Adapter" ? "Wallet on this phone" : x.adapter.name}</span>
            <span className="text-zinc-500">›</span>
          </button>
        ))}
        {w.connecting && <p className="text-center text-xs text-zinc-400">Approve in your wallet app…</p>}
        {err && <p className="rounded-lg bg-red-400/10 px-3 py-2 text-xs text-red-300">{err}</p>}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <a href={`https://phantom.app/ul/browse/${encodeURIComponent(here)}?ref=${encodeURIComponent(location.origin)}`}
            className="rounded-xl bg-white/[0.05] py-2.5 text-center text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">Open in Phantom</a>
          <a href="https://jup.ag" target="_blank" rel="noreferrer"
            className="rounded-xl bg-white/[0.05] py-2.5 text-center text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-white/10 active:bg-white/10">Swap on jup.ag</a>
        </div>
      </div>
    </div>
  );
}

// Inside the coinfyi Android app (a WebView), the wallet adapter leaves out Mobile Wallet Adapter on purpose,
// so "wallet on this phone" never shows. The app shell passes wallet intents to the wallet app, so add it ourselves.
function inAndroidApp() {
  const ua = navigator.userAgent;
  return /android/i.test(ua) && /; wv\)|WebView/i.test(ua);
}
function appWallets() {
  if (!inAndroidApp()) return [];
  return [new SolanaMobileWalletAdapter({
    addressSelector: createDefaultAddressSelector(),
    appIdentity: { name: "coinfyi", uri: "https://www.coinfyi.xyz", icon: "/coin-192.png" },
    authorizationResultCache: createDefaultAuthorizationResultCache(),
    cluster: "mainnet-beta",
    onWalletNotFound: createDefaultWalletNotFoundHandler(),
  })];
}

function start() {
  if (!started) started = new Promise<void>((done) => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    createRoot(el).render(
      <ConnectionProvider endpoint={RPC}>
        <WalletProvider wallets={appWallets()} autoConnect={false}>
          <Bridge ready={done} />
        </WalletProvider>
      </ConnectionProvider>,
    );
  });
  return started;
}

export async function swapWithWallet(formProps: Record<string, unknown>, onSuccess?: () => void) {
  await start();
  jup()?.init({
    displayMode: "modal",
    formProps,
    enableWalletPassthrough: true,
    passthroughWalletContextState: latest ?? undefined,
    onRequestConnectWallet: () => showPicker(true),
    onSuccess,
  });
}
