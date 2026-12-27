import { CHAIN_ID, EXPLORER, json, rpcBatch, hexNum } from "./_lib.js";

export async function onRequestGet() {
  const t0 = Date.now();
  try {
    const [blockHex, gasHex, latestBlock] = await rpcBatch([
      { method: "eth_blockNumber" },
      { method: "eth_gasPrice" },
      { method: "eth_getBlockByNumber", params: ["latest", false] }
    ]);
    const latencyMs = Date.now() - t0;
    const blockNumber = hexNum(blockHex);
    const gasWei = hexNum(gasHex);
    const txCount = Array.isArray(latestBlock?.transactions) ? latestBlock.transactions.length : 0;
    return json({
      chain: "Ink Mainnet",
      chain_id: CHAIN_ID,
      status: "online",
      block_number: blockNumber,
      gas_price_gwei: Number((gasWei / 1e9).toFixed(6)),
      latest_block_txs: txCount,
      rpc_latency_ms: latencyMs,
      explorer: EXPLORER,
      timestamp: new Date().toISOString()
    }, 200, 5);
  } catch (err) {
    return json({
      chain: "Ink Mainnet",
      chain_id: CHAIN_ID,
      status: "degraded",
      error: String(err?.message || err)
    }, 502, 0);
  }
}
