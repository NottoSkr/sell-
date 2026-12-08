// A wallet's profile picture (pump.fun profile, or a known trader's X avatar). Renders nothing if there isn't one.
import { useState } from "react";
import { usePfp } from "./names";

export default function WAvatar({ w, size = 16 }: { w: string; size?: number }) {
  const src = usePfp(w);
  const [bad, setBad] = useState<string | null>(null);
  if (!src || bad === src) return null;
  return (
    <img src={src} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer"
      onError={() => setBad(src)}
      className="shrink-0 rounded-full bg-white/10 object-cover" style={{ width: size, height: size }} />
  );
}
