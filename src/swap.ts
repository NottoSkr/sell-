// Buy or sell a token with Jupiter's swap box (Jupiter Plugin), opened as a pop-up, using our own wallet connection (walletSwap.tsx).
// If VITE_JUP_REFERRAL is set, swaps pay a small fee (VITE_JUP_FEE_BPS, default 50 = 0.5%) to that referral account.
declare global {
  interface Window { Jupiter?: { init: (o: Record<string, unknown>) => void } }
}

const SOL = "So11111111111111111111111111111111111111112";
const REF = import.meta.env.VITE_JUP_REFERRAL as string | undefined;
const FEE = Number(import.meta.env.VITE_JUP_FEE_BPS ?? 50);

const BPS = Math.min(255, Math.max(50, FEE));
// shown under the buttons so users always know the fee before they swap
export const SWAP_FEE_NOTE = REF ? `Swaps by Jupiter · includes a ${(BPS / 100).toFixed(2).replace(/0$/, "")}% coinfyi fee` : "";

import { ev } from "./track";

export function openSwap(mint: string, side: "buy" | "sell", symbol?: string) {
  ev(side === "buy" ? "Buy tapped" : "Sell tapped", { coin: symbol ?? null });
  if (!window.Jupiter) { window.open(`https://jup.ag/swap/${side === "buy" ? `SOL-${mint}` : `${mint}-SOL`}`, "_blank"); return; }
  const formProps = {
    initialInputMint: side === "buy" ? SOL : mint,
    initialOutputMint: side === "buy" ? mint : SOL,
    ...(REF ? { referralAccount: REF, referralFee: BPS } : {}),
  };
  const done = () => ev("Swap completed", { coin: symbol ?? null, side });
  // our own wallet connection (works with the phone's wallet app), loaded on first tap
  import("./walletSwap")
    .then((m) => m.swapWithWallet(formProps, done))
    .catch(() => window.Jupiter?.init({ displayMode: "modal", formProps, onSuccess: done }));
}
