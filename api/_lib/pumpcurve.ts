// pump.fun coin settings, read from the coin's bonding-curve account on chain (it stays after graduation).
// Layout from pump.fun's public IDL (github.com/pump-fun/pump-public-docs, idl/pump.json, BondingCurve).
import { PublicKey } from "@solana/web3.js";

const PUMP = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
const WSOL = "So11111111111111111111111111111111111111112";
const ZERO = "11111111111111111111111111111111";

export type PumpCoin = { holderRewards: boolean; cashback: boolean; mayhem: boolean; quoteMint: string | null };

// byte offsets: 8 discriminator, 5×u64 reserves/supply (8..48), complete (48), creator (49..81),
// is_mayhem_mode (81), is_cashback_coin (82), quote_mint (83..115), creator_fee_bps (115..123),
// can_edit_creator_fee (123), is_holder_reward (124)
export async function pumpCoin(mint: string, rpc: (m: string, p: unknown) => Promise<any>): Promise<PumpCoin | null> {
  let pda: PublicKey;
  try { pda = PublicKey.findProgramAddressSync([Buffer.from("bonding-curve"), new PublicKey(mint).toBuffer()], PUMP)[0]; } catch { return null; }
  const r = await rpc("getAccountInfo", [pda.toBase58(), { encoding: "base64" }]);
  const v = r?.value;
  if (!v || v.owner !== PUMP.toBase58()) return null; // not a pump.fun coin
  const b = Buffer.from(v.data?.[0] ?? "", "base64");
  if (b.length < 49) return null;
  const flag = (i: number) => b.length > i && b[i] === 1; // older curves are shorter: missing fields = off
  let quoteMint: string | null = null;
  if (b.length >= 115) {
    const q = new PublicKey(b.subarray(83, 115)).toBase58();
    quoteMint = q === ZERO ? WSOL : q;
  } else quoteMint = WSOL; // before custom pairs existed, every pump.fun coin traded against SOL
  return { mayhem: flag(81), cashback: flag(82), holderRewards: flag(124), quoteMint };
}
