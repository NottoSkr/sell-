// A wallet's picture and name if it has them (known trader, pump.fun profile, CoinGecko label), else its short address.
import { useName, useX, useFollowers, BIG_FOLLOWING } from "./names";
import WAvatar from "./WAvatar";

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));

export default function WName({ w, label }: { w: string; label?: string | null }) {
  const n = useName(w);
  const x = useX(w); // has a public X account: an identified trader
  const f = useFollowers(w);
  const big = f != null && f >= BIG_FOLLOWING;
  const name = label || n;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <WAvatar w={w} />
      {name
        ? <span className="truncate font-sans font-semibold">{name}{x && <span className="ml-1 text-[10px] font-normal text-zinc-400" title={`@${x} on X`}>𝕏</span>}{big && <span className="ml-1 text-[10px] font-normal text-amber-200" title={`${f} followers on pump.fun`}>👥{compact(f!)}</span>}</span>
        : <span className="truncate">{short(w)}</span>}
    </span>
  );
}
