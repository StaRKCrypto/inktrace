import {
  CHAIN_ID,
  EXPLORER,
  INKSHIELD_URL,
  TRACKED_TOKENS,
  TOKEN_MAP,
  KNOWN_ENTITIES,
  TRANSFER_TOPIC,
  ZERO_ADDR,
  normAddr,
  json,
  rpc,
  rpcBatch,
  hexNum,
  hexBig,
  toHex,
  formatUnitsNumber,
  fetchWithTimeout,
  fetchLivePrices
} from "./_lib.js";

const GT_TRENDING = "https://api.geckoterminal.com/api/v2/networks/ink/trending_pools";

async function fetchTopPools() {
  try {
    const r = await fetchWithTimeout(GT_TRENDING, { headers: { accept: "application/json" } }, 4500);
    if (r.ok) {
      const d = await r.json();
      const items = (d.data || []).slice(0, 15).map((p) => {
        const a = p.attributes || {};
        const baseId = p.relationships?.base_token?.data?.id || "";
        const baseAddr = baseId.includes("_") ? baseId.split("_")[1] : null;
        return {
          name: a.name || "Unknown Pool",
          pool_address: a.address || null,
          base_token_address: baseAddr ? normAddr(baseAddr) : null,
          dex: p.relationships?.dex?.data?.id || "ink-dex",
          price_usd: a.base_token_price_usd ? Number(a.base_token_price_usd) : null,
          price_change_24h: a.price_change_percentage?.h24 ? Number(a.price_change_percentage.h24) : null,
          liquidity_usd: Number(a.reserve_in_usd || 0),
          volume_24h_usd: Number(a.volume_usd?.h24 || 0),
          txs_24h: (a.transactions?.h24?.buys || 0) + (a.transactions?.h24?.sells || 0),
          inkshield_url: baseAddr ? `${INKSHIELD_URL}/?token=${normAddr(baseAddr)}` : INKSHIELD_URL
        };
      });
      if (items.length > 0) return items;
    }
  } catch {}

  // DexScreener v1 Ink tokens endpoint (reliable from Cloudflare Edge)
  try {
    const r = await fetchWithTimeout("https://api.dexscreener.com/tokens/v1/ink/0x4200000000000000000000000000000000000006,0x0200c29006150606b650577bbe7b6248f58470c1,0x2d270e6886d130d724215a266106e6832161eaed,0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98,0xc7d264d906b488ef6660005af5450c979f58006c", {
      headers: { accept: "application/json", "user-agent": "InkTrace/1.0" }
    }, 4500);
    if (r.ok) {
      const d = await r.json();
      const arr = Array.isArray(d) ? d : (d.pairs || []);
      const seen = new Set();
      return arr
        .filter((p) => p.chainId === "ink" && !seen.has(p.pairAddress) && seen.add(p.pairAddress))
        .sort((a, b) => Number(b.volume?.h24 || 0) - Number(a.volume?.h24 || 0))
        .slice(0, 15)
        .map((p) => ({
          name: `${p.baseToken?.symbol || "?"} / ${p.quoteToken?.symbol || "?"}`,
          pool_address: normAddr(p.pairAddress),
          base_token_address: normAddr(p.baseToken?.address),
          dex: p.dexId || "ink-dex",
          price_usd: p.priceUsd ? Number(p.priceUsd) : null,
          price_change_24h: p.priceChange?.h24 != null ? Number(p.priceChange.h24) : null,
          liquidity_usd: Number(p.liquidity?.usd || 0),
          volume_24h_usd: Number(p.volume?.h24 || 0),
          txs_24h: (p.txns?.h24?.buys || 0) + (p.txns?.h24?.sells || 0),
          inkshield_url: `${INKSHIELD_URL}/?token=${normAddr(p.baseToken?.address)}`
        }));
    }
  } catch {}

  return [];
}

export async function onRequestGet() {
  const t0 = Date.now();
  try {
    const [latestHex, prices, topPools] = await Promise.all([
      rpc("eth_blockNumber"),
      fetchLivePrices(),
      fetchTopPools()
    ]);

    const latestBlock = hexNum(latestHex);
    const BLOCK_COUNT = 14;
    const blockCalls = [];
    for (let i = 0; i < BLOCK_COUNT; i++) {
      blockCalls.push({ method: "eth_getBlockByNumber", params: [toHex(latestBlock - i), true] });
    }

    const tokenAddrs = TRACKED_TOKENS.map((t) => t.address);
    const [blocks, transferLogs] = await Promise.all([
      rpcBatch(blockCalls),
      rpc("eth_getLogs", [{
        fromBlock: toHex(Math.max(1, latestBlock - 60)),
        toBlock: toHex(latestBlock),
        address: tokenAddrs,
        topics: [TRANSFER_TOPIC]
      }]).catch(() => [])
    ]);

    const ethTransfers = [];
    const deployments = [];
    const walletActivity = new Map();
    let totalTxsScanned = 0;

    for (const blk of blocks) {
      if (!blk || !Array.isArray(blk.transactions)) continue;
      const blkNum = hexNum(blk.number);
      const tsIso = new Date(hexNum(blk.timestamp) * 1000).toISOString();
      for (const tx of blk.transactions) {
        totalTxsScanned++;
        const from = normAddr(tx.from);
        const to = tx.to ? normAddr(tx.to) : null;
        if (from === "0xdeaddeaddeaddeaddeaddeaddeaddeaddead0001") continue;

        const valEth = formatUnitsNumber(hexBig(tx.value), 18);
        const valUsd = valEth * (prices.eth || 0);

        // Track active wallets
        const cur = walletActivity.get(from) || { address: from, txs: 0, eth_volume: 0, usd_volume: 0, last_block: blkNum, label: KNOWN_ENTITIES[from]?.name || null };
        cur.txs += 1;
        cur.eth_volume += valEth;
        cur.usd_volume += valUsd;
        if (blkNum > cur.last_block) cur.last_block = blkNum;
        walletActivity.set(from, cur);

        if (!to) {
          deployments.push({
            tx_hash: tx.hash,
            deployer: from,
            block_number: blkNum,
            timestamp: tsIso,
            input_bytes: tx.input ? (tx.input.length - 2) / 2 : 0
          });
        } else if (valEth > 0) {
          ethTransfers.push({
            type: "ETH",
            tx_hash: tx.hash,
            block_number: blkNum,
            timestamp: tsIso,
            from,
            from_label: KNOWN_ENTITIES[from]?.name || null,
            to,
            to_label: KNOWN_ENTITIES[to]?.name || null,
            symbol: "ETH",
            amount: Number(valEth.toFixed(5)),
            value_usd: Number(valUsd.toFixed(2))
          });
        }
      }
    }

    // Process canonical ERC-20 whale transfers over last 60 blocks
    const tokenTransfers = [];
    for (const log of Array.isArray(transferLogs) ? transferLogs : []) {
      const tokenAddr = normAddr(log.address);
      const tok = TOKEN_MAP[tokenAddr];
      if (!tok) continue;
      const from = "0x" + (log.topics?.[1] || "").slice(-40).toLowerCase();
      const to = "0x" + (log.topics?.[2] || "").slice(-40).toLowerCase();
      const amt = formatUnitsNumber(hexBig(log.data), tok.decimals);
      const px = prices[tokenAddr] || (tok.stable ? 1 : 0);
      const usd = amt * px;
      if (usd < 25) continue;

      if (from !== ZERO_ADDR) {
        const cur = walletActivity.get(from) || { address: from, txs: 0, eth_volume: 0, usd_volume: 0, last_block: hexNum(log.blockNumber), label: KNOWN_ENTITIES[from]?.name || null };
        cur.txs += 1;
        cur.usd_volume += usd;
        walletActivity.set(from, cur);
      }

      tokenTransfers.push({
        type: "ERC20",
        tx_hash: log.transactionHash,
        block_number: hexNum(log.blockNumber),
        timestamp: null,
        from,
        from_label: KNOWN_ENTITIES[from]?.name || null,
        to,
        to_label: KNOWN_ENTITIES[to]?.name || null,
        token_address: tokenAddr,
        symbol: tok.symbol,
        amount: Number(amt.toFixed(4)),
        value_usd: Number(usd.toFixed(2))
      });
    }

    const whaleTransfers = [...ethTransfers, ...tokenTransfers]
      .sort((a, b) => b.value_usd - a.value_usd)
      .slice(0, 30);

    const activeWallets = Array.from(walletActivity.values())
      .filter((w) => w.address !== ZERO_ADDR)
      .sort((a, b) => (b.usd_volume - a.usd_volume) || (b.txs - a.txs))
      .slice(0, 20)
      .map((w) => ({
        ...w,
        eth_volume: Number(w.eth_volume.toFixed(5)),
        usd_volume: Number(w.usd_volume.toFixed(2))
      }));

    return json({
      chain: "Ink Mainnet",
      chain_id: CHAIN_ID,
      latest_block: latestBlock,
      blocks_scanned: BLOCK_COUNT,
      txs_scanned: totalTxsScanned,
      eth_price_usd: prices.eth ? Number(prices.eth.toFixed(2)) : null,
      latency_ms: Date.now() - t0,
      whale_transfers: whaleTransfers,
      active_wallets: activeWallets,
      recent_deployments: deployments.slice(0, 15),
      top_pools: topPools,
      explorer: EXPLORER,
      timestamp: new Date().toISOString()
    }, 200, 10);
  } catch (err) {
    return json({
      error: "whales_failed",
      message: String(err?.message || err)
    }, 502, 0);
  }
}
