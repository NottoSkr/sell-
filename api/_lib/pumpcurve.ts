// pump.fun coin settings, read from the coin's bonding-curve account on chain (it stays after graduation).
// Layout from pump.fun's public IDL (github.com/pump-fun/pump-public-docs, idl/pump.json, BondingCurve).
// No @solana/web3.js here: it failed to load in the serverless function. The PDA is derived by hand
// (sha256 + "is it off the ed25519 curve?"), the same way Solana does it.
import { sha256 } from "@noble/hashes/sha2.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import bs58 from "bs58";

const onCurve = (b: Uint8Array) => { try { ed25519.Point.fromBytes(b); return true; } catch { return false; } };
function findPda(seeds: Uint8Array[], program: Uint8Array): Uint8Array {
  const tag = new TextEncoder().encode("ProgramDerivedAddress");
  for (let bump = 255; bump >= 0; bump--) {
    const parts = [...seeds, Uint8Array.of(bump), program, tag];
    const buf = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
    const h = sha256(buf);
    if (!onCurve(h)) return h;
  }
  throw new Error("no PDA");
}

const PUMP = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const WSOL = "So11111111111111111111111111111111111111112";
const ZERO = "11111111111111111111111111111111";

export type PumpCoin = { holderRewards: boolean; cashback: boolean; mayhem: boolean; quoteMint: string | null };

// byte offsets: 8 discriminator, 5×u64 reserves/supply (8..48), complete (48), creator (49..81),
// is_mayhem_mode (81), is_cashback_coin (82), quote_mint (83..115), creator_fee_bps (115..123),
// can_edit_creator_fee (123), is_holder_reward (124)
export async function pumpCoin(mint: string, rpc: (m: string, p: unknown) => Promise<any>): Promise<PumpCoin | null> {
  let pda: string;
  try { pda = bs58.encode(findPda([new TextEncoder().encode("bonding-curve"), bs58.decode(mint)], bs58.decode(PUMP))); } catch { return null; }
  const r = await rpc("getAccountInfo", [pda, { encoding: "base64" }]);
  const v = r?.value;
  if (!v || v.owner !== PUMP) return null; // not a pump.fun coin
  const b = Buffer.from(v.data?.[0] ?? "", "base64");
  if (b.length < 49) return null;
  const flag = (i: number) => b.length > i && b[i] === 1; // older curves are shorter: missing fields = off
  let quoteMint: string | null = null;
  if (b.length >= 115) {
    const q = bs58.encode(b.subarray(83, 115));
    quoteMint = q === ZERO ? WSOL : q;
  } else quoteMint = WSOL; // before custom pairs existed, every pump.fun coin traded against SOL
  return { mayhem: flag(81), cashback: flag(82), holderRewards: flag(124), quoteMint };
}
