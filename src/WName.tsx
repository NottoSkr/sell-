// A wallet's name if it has one (known trader, pump.fun username, CoinGecko label), else its short address.
import { useName } from "./names";

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

export default function WName({ w, label }: { w: string; label?: string | null }) {
  const n = useName(w);
  const name = label || n;
  return name
    ? <span className="truncate font-sans font-semibold">{name}</span>
    : <span className="truncate">{short(w)}</span>;
}
