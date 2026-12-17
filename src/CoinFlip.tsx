// Loading animation: the coinfyi ? coin tossed in the air, flipping end over end (? on both sides, upside down on the back),
// with its shadow shrinking as it rises. Pure CSS 3D (styles in index.css), no images loaded but the coin face.
export default function CoinFlip({ label, size = 72 }: { label?: string; size?: number }) {
  const t = Math.max(4, Math.round(size / 12)); // coin thickness
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-6" role="status" aria-label={label ?? "Loading"}>
      <div className="coin-stage" style={{ width: size, height: size * 2.1 }}>
        <div className="coin-toss" style={{ width: size, height: size }}>
          <div className="coin-spin" style={{ width: size, height: size }}>
            {/* edge: stacked discs give the coin real thickness while it turns */}
            {Array.from({ length: t }, (_, i) => (
              <div key={i} className="coin-layer" style={{ transform: `translateZ(${i - t / 2}px)` }} />
            ))}
            <img src="/coin-face.png" alt="" className="coin-face" style={{ transform: `translateZ(${t / 2}px)` }} />
            {/* back side: same face turned upside down, so the ? lands upside down when it flips over */}
            <img src="/coin-face.png" alt="" className="coin-face" style={{ transform: `rotateX(180deg) rotateZ(180deg) translateZ(${t / 2}px)` }} />
          </div>
        </div>
        <div className="coin-shadow" style={{ width: size * 0.8 }} />
      </div>
      {label && <div className="text-sm text-zinc-400">{label}</div>}
    </div>
  );
}
