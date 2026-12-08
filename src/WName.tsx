// A wallet's picture and name if it has them (known trader, pump.fun profile, CoinGecko label), else its short address.
import { useName, useX } from "./names";
import WAvatar from "./WAvatar";

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

export default function WName({ w, label }: { w: string; label?: string | null }) {
  const n = useName(w);
  const x = useX(w); // has a public X account: an identified trader
  const name = label || n;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <WAvatar w={w} />
      {name
        ? <span className="truncate font-sans font-semibold">{name}{x && <span className="ml-1 text-[10px] font-normal text-zinc-400" title={`@${x} on X`}>𝕏</span>}</span>
        : <span className="truncate">{short(w)}</span>}
    </span>
  );
}
