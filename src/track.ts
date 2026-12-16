// Visitor labels + action events for Vercel Web Analytics.
// "app" = opened inside the coinfyi dApp Store app (an Android WebView, or a link with ?src=app); else "web".
// Page views from the app get utm_source=coinfyi-app (Vercel can split page views by UTM source, not by custom
// labels); every custom event carries src: "app" | "web". No wallet addresses, IPs or search text ever go out.
import { track, type BeforeSendEvent } from "@vercel/analytics";

function detect(): "app" | "web" {
  try {
    const saved = sessionStorage.getItem("coinfyi-src");
    if (saved === "app" || saved === "web") return saved;
  } catch { /* storage blocked */ }
  const q = new URLSearchParams(location.search).get("src");
  const ua = navigator.userAgent;
  const app = q === "app" || document.referrer.startsWith("android-app://") || (/android/i.test(ua) && /; wv\)|WebView/i.test(ua));
  const src = app ? "app" : "web";
  try { sessionStorage.setItem("coinfyi-src", src); } catch { /* fine */ }
  return src;
}
export const SRC = detect();

type Props = Record<string, string | number | boolean | null>;
export function ev(name: string, props: Props = {}) {
  try { track(name, { ...props, src: SRC }); } catch { /* analytics must never break the app */ }
}

// every page view and event: drop wallet addresses and our own src flag from the URL; tag app page views
export function beforeSend(e: BeforeSendEvent): BeforeSendEvent {
  try {
    const u = new URL(e.url);
    u.searchParams.delete("wallet");
    u.searchParams.delete("src");
    if (u.pathname.startsWith("/w/")) u.pathname = "/w/wallet";
    if (e.type === "pageview" && SRC === "app") u.searchParams.set("utm_source", "coinfyi-app");
    return { ...e, url: u.toString() };
  } catch { return e; }
}
