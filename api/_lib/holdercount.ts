// Live holder count straight from the chain: every token account for the coin with a balance above zero,
// counted by unique owner wallet (what pump.fun and Solscan show). Helius getProgramAccountsV2, 10,000 accounts
// per page at 1 credit a page, so even a coin with 50K holders is a handful of credits.
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MAX_PAGES = 40; // 400K token accounts; past that, leave it to CoinGecko

async function rpc(method: string, params: unknown) {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error("HELIUS_API_KEY is not set");
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(20000),
  });
  const j: any = await r.json();
  if (j.error) throw new Error(j.error.message ?? "RPC error");
  return j.result;
}

export async function countHolders(mint: string): Promise<number | null> {
  const info = await rpc("getAccountInfo", [mint, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
  const program: string | undefined = info?.value?.owner;
  if (!program) return null;
  const filters: unknown[] = [{ memcmp: { offset: 0, bytes: mint } }];
  if (program === TOKEN) filters.push({ dataSize: 165 }); // Token-2022 accounts vary in size
  const owners = new Set<string>();
  let key: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    // owner (32 bytes at 32) + balance (8 bytes at 64)
    const cfg: Record<string, unknown> = { encoding: "base64", filters, dataSlice: { offset: 32, length: 40 }, limit: 10000 };
    if (key) cfg.paginationKey = key;
    const res = await rpc("getProgramAccountsV2", [program, cfg]);
    const accounts: any[] = res?.accounts ?? res?.value?.accounts ?? [];
    for (const a of accounts) {
      const b = Buffer.from(a?.account?.data?.[0] ?? "", "base64");
      if (b.length < 40 || b.readBigUInt64LE(32) === 0n) continue;
      owners.add(b.subarray(0, 32).toString("base64"));
    }
    key = res?.paginationKey ?? res?.value?.paginationKey ?? null;
    if (!key || !accounts.length) return owners.size;
  }
  return null; // too big to count cheaply
}
