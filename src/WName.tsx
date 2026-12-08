// A wallet's picture and name if it has them (known trader, pump.fun profile, CoinGecko label), else its short address.
import { useName } from "./names";
import WAvatar from "./WAvatar";

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

export default function WName({ w, label }: { w: string; label?: string | null }) {
  const n = useName(w);
  const name = label || n;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <WAvatar w={w} />
      {name
        ? <span className="truncate font-sans font-semibold">{name}</span>
        : <span className="truncate">{short(w)}</span>}
    </span>
  );
}
