import { useEffect, useState } from "react";

// "Add coinfyi to your home screen" pop-up.
// Android/Chrome: one-tap install button. iPhone: shows the Share → Add to Home Screen steps.
// Hidden once installed, and stays hidden for a week after "Not now".
const KEY = "cf-install-dismissed";
const WEEK = 7 * 864e5;

export default function Install() {
  const [evt, setEvt] = useState<any>(null);
  const [show, setShow] = useState(false);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const installed = matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone;
  const snoozed = () => Date.now() - Number(localStorage.getItem(KEY) || 0) < WEEK;

  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    if (installed || snoozed()) return;
    const onPrompt = (e: Event) => { e.preventDefault(); setEvt(e); setShow(true); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    const done = () => setShow(false);
    window.addEventListener("appinstalled", done);
    // iPhone has no install event, so show the steps after a few seconds
    const t = ios ? setTimeout(() => setShow(true), 4000) : undefined;
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", done); clearTimeout(t); };
  }, []);

  if (!show) return null;
  const close = () => { localStorage.setItem(KEY, String(Date.now())); setShow(false); };
  const install = async () => { evt.prompt(); await evt.userChoice; setEvt(null); setShow(false); };

  return (
    <div className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-xl rounded-2xl bg-zinc-900/95 p-4 text-sm shadow-2xl ring-1 ring-white/10 backdrop-blur-xl">
      <div className="flex items-center gap-3">
        <img src="/coin-192.png" alt="" className="h-11 w-11 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <div className="font-display font-bold">Add coinfyi to your home screen</div>
          <div className="text-xs text-zinc-400">
            {ios ? <>Tap <b>Share</b> ⬆️ then <b>Add to Home Screen</b>.</> : "Opens like an app, one tap away."}
          </div>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        {!ios && evt && <button onClick={install} className="flex-1 rounded-xl bg-emerald-500 py-2 font-semibold text-zinc-950">Install</button>}
        <button onClick={close} className="flex-1 rounded-xl bg-white/[0.06] py-2 font-semibold text-zinc-300">{ios ? "Got it" : "Not now"}</button>
      </div>
    </div>
  );
}
