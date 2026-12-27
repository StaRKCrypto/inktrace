// InkTrace Core Library — 100% Live On-Chain Ink Mainnet (Chain ID 57073)
// Pure-JS archive RPC forensics, deterministic CREATE deployer-cluster tracing, and live whale tape.

export const CHAIN_ID = 57073;
export const RPCS = [
  "https://rpc-qnd.inkonchain.com",
  "https://rpc-gel.inkonchain.com",
  "https://ink.drpc.org"
];
export const EXPLORER = "https://explorer.inkonchain.com";
export const INKSHIELD_URL = "https://inkshield-ogv.pages.dev";
export const WETH = "0x4200000000000000000000000000000000000006";
export const ZERO_ADDR = "0x0000000000000000000000000000000000000000";
export const DEAD_ADDR = "0x000000000000000000000000000000000000dead";
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export const TRACKED_TOKENS = [
  { address: "0x4200000000000000000000000000000000000006", symbol: "WETH", name: "Wrapped Ether", decimals: 18, stable: false, ethPeg: true },
  { address: "0x0200c29006150606b650577bbe7b6248f58470c1", symbol: "USDT0", name: "USDT0", decimals: 6, stable: true },
  { address: "0x2d270e6886d130d724215a266106e6832161eaed", symbol: "USDC", name: "USD Coin", decimals: 6, stable: true },
  { address: "0xe343167631d89b6ffc58b88d6b7fb0228795491d", symbol: "USDG", name: "Global Dollar", decimals: 6, stable: true },
  { address: "0xf1815bd50389c46847f0bda824ec8da914045d14", symbol: "USDC.e", name: "Bridged USDC", decimals: 6, stable: true },
  { address: "0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98", symbol: "kBTC", name: "Kraken Wrapped BTC", decimals: 8, stable: false },
  { address: "0xc7d264d906b488ef6660005af5450c979f58006c", symbol: "WIRED", name: "WIRED", decimals: 18, stable: false }
];

export const TOKEN_MAP = Object.fromEntries(TRACKED_TOKENS.map((t) => [t.address.toLowerCase(), t]));

export const KNOWN_ENTITIES = {
  "0xdeaddeaddeaddeaddeaddeaddeaddeaddead0001": { name: "OP Stack L1 Attributes Depositor", category: "system" },
  "0x4200000000000000000000000000000000000006": { name: "Ink Canonical WETH", category: "canonical" },
  "0x4200000000000000000000000000000000000007": { name: "L2CrossDomainMessenger", category: "bridge" },
  "0x4200000000000000000000000000000000000010": { name: "L2StandardBridge", category: "bridge" },
  "0x4200000000000000000000000000000000000015": { name: "L1Block Predeploy", category: "system" },
  "0x4200000000000000000000000000000000000016": { name: "L2ToL1MessagePasser", category: "bridge" },
  "0x360e68faccca8ca495c1b759fd9eee466db9fb32": { name: "Uniswap v4 PoolManager", category: "dex" },
  "0x0200c29006150606b650577bbe7b6248f58470c1": { name: "USDT0 Token Contract", category: "canonical" },
  "0x2d270e6886d130d724215a266106e6832161eaed": { name: "USDC Token Contract", category: "canonical" },
  "0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98": { name: "Kraken kBTC Contract", category: "canonical" }
};

export function isValidAddress(addr) {
  return typeof addr === "string" && /^0x[0-9a-fA-F]{40}$/.test(addr.trim());
}

export function normAddr(addr) {
  return (addr || "").trim().toLowerCase();
}

export function shortAddr(addr) {
  if (!addr || addr.length < 12) return addr || "";
  return addr.slice(0, 6) + "..." + addr.slice(-4);
}

export function json(obj, status = 200, maxAge = 15) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "cache-control": `public, max-age=${maxAge}`,
      "x-inktrace-chain": String(CHAIN_ID),
      "x-powered-by": "InkTrace/1.0 (MIT Open Source)"
    }
  });
}

export async function fetchWithTimeout(url, opts = {}, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(id);
  }
}

export async function rpc(method, params = [], rpcList = RPCS) {
  let lastErr;
  for (const url of rpcList) {
    try {
      const r = await fetchWithTimeout(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
      }, 6500);
      if (!r.ok) { lastErr = new Error("rpc_" + r.status); continue; }
      const d = await r.json();
      if (d.error) { lastErr = new Error(d.error.message || "rpc_error"); continue; }
      return d.result;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("rpc_failed");
}

export async function rpcBatch(calls, rpcList = RPCS) {
  if (!calls.length) return [];
  const payload = calls.map((c, i) => ({
    jsonrpc: "2.0",
    id: i,
    method: c.method,
    params: c.params || []
  }));
  let lastErr;
  for (const url of rpcList) {
    try {
      const r = await fetchWithTimeout(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      }, 7500);
      if (!r.ok) { lastErr = new Error("rpc_batch_" + r.status); continue; }
      const arr = await r.json();
      if (!Array.isArray(arr)) { lastErr = new Error("batch_invalid"); continue; }
      const out = new Array(calls.length).fill(null);
      for (const item of arr) {
        if (typeof item.id === "number") out[item.id] = item.error ? null : item.result;
      }
      return out;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("rpc_batch_failed");
}

export function hexNum(h) {
  return h && h !== "0x" ? parseInt(h, 16) : 0;
}

export function hexBig(h) {
  try {
    return h && h !== "0x" ? BigInt(h) : 0n;
  } catch {
    return 0n;
  }
}

export function toHex(n) {
  return "0x" + Math.max(0, Math.floor(n)).toString(16);
}

export function formatUnits(val, decimals = 18, maxFrac = 6) {
  if (val == null) return "0";
  const d = Math.max(0, Math.min(36, Number(decimals) || 0));
  const neg = val < 0n;
  const v = neg ? -val : val;
  const base = 10n ** BigInt(d);
  const whole = v / base;
  const frac = (v % base).toString().padStart(d, "0").replace(/0+$/, "").slice(0, maxFrac);
  return (neg ? "-" : "") + whole.toString() + (frac ? "." + frac : "");
}

export function formatUnitsNumber(val, decimals = 18) {
  return Number(formatUnits(val, decimals, 8)) || 0;
}

export function decodeString(hex) {
  if (!hex || hex === "0x" || hex.length < 66) return null;
  try {
    const b = hex.slice(2);
    let rawHex = "";
    if (b.length === 64) {
      rawHex = b;
    } else if (b.length >= 128) {
      const offset = parseInt(b.slice(0, 64), 16) * 2;
      if (offset + 64 <= b.length) {
        const len = parseInt(b.slice(offset, offset + 64), 16);
        rawHex = b.slice(offset + 64, offset + 64 + len * 2);
      } else {
        rawHex = b.slice(0, 64);
      }
    }
    const bytes = [];
    for (let i = 0; i < rawHex.length; i += 2) {
      const v = parseInt(rawHex.slice(i, i + 2), 16);
      if (v !== 0) bytes.push(v);
    }
    const str = new TextDecoder().decode(new Uint8Array(bytes)).replace(/[\x00-\x1f\x7f]/g, "").trim();
    return str || null;
  } catch {
    return null;
  }
}

// ---------- Pure-JS Keccak-256 (Ethereum / EIP-compliant) + RLP for deterministic CREATE addresses ----------
const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
];
const KECCAK_ROT = [
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14
];
const KECCAK_PI = [
  0, 10, 20, 5, 15, 16, 1, 11, 21, 6, 7, 17, 2, 12, 22, 23, 8, 18, 3, 13, 14, 24, 9, 19, 4
];
const MASK64 = 0xffffffffffffffffn;

function rotl64(x, n) {
  if (n === 0) return x;
  const bn = BigInt(n);
  return ((x << bn) | (x >> (64n - bn))) & MASK64;
}

function keccakF1600(s) {
  const b = new Array(25);
  const c = new Array(5);
  for (let r = 0; r < 24; r++) {
    for (let x = 0; x < 5; x++) {
      c[x] = s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20];
    }
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl64(c[(x + 1) % 5], 1);
      for (let y = 0; y < 25; y += 5) s[x + y] ^= d;
    }
    for (let i = 0; i < 25; i++) {
      b[KECCAK_PI[i]] = rotl64(s[i], KECCAK_ROT[i]);
    }
    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x++) {
        s[y + x] = b[y + x] ^ ((~b[y + ((x + 1) % 5)] & MASK64) & b[y + ((x + 2) % 5)]);
      }
    }
    s[0] ^= KECCAK_RC[r];
  }
}

export function keccak256(bytes) {
  const rate = 136; // 1088 bits
  const s = new Array(25).fill(0n);
  const padLen = rate - (bytes.length % rate);
  const buf = new Uint8Array(bytes.length + padLen);
  buf.set(bytes);
  buf[bytes.length] ^= 0x01;
  buf[buf.length - 1] ^= 0x80;

  for (let off = 0; off < buf.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let j = 0; j < 8; j++) {
        lane |= BigInt(buf[off + i * 8 + j]) << BigInt(j * 8);
      }
      s[i] ^= lane;
    }
    keccakF1600(s);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    let lane = s[i];
    for (let j = 0; j < 8; j++) {
      out[i * 8 + j] = Number((lane >> BigInt(j * 8)) & 0xffn);
    }
  }
  return out;
}

function rlpEncodeBytes(b) {
  if (b.length === 1 && b[0] < 0x80) return b;
  if (b.length < 56) return new Uint8Array([0x80 + b.length, ...b]);
  const lenHex = b.length.toString(16);
  const lenBytes = hexToBytes(lenHex.length % 2 ? "0" + lenHex : lenHex);
  return new Uint8Array([0xb7 + lenBytes.length, ...lenBytes, ...b]);
}

function rlpEncodeUint(n) {
  if (n === 0) return new Uint8Array([0x80]);
  const hex = n.toString(16);
  const bytes = hexToBytes(hex.length % 2 ? "0" + hex : hex);
  return rlpEncodeBytes(bytes);
}

function hexToBytes(hex) {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes) {
  let s = "0x";
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i].toString(16).padStart(2, "0");
  }
  return s;
}

export function computeCreateAddress(deployer, nonce) {
  const addrBytes = hexToBytes(deployer);
  const encAddr = rlpEncodeBytes(addrBytes);
  const encNonce = rlpEncodeUint(nonce);
  const payloadLen = encAddr.length + encNonce.length;
  const list = new Uint8Array(1 + payloadLen);
  list[0] = 0xc0 + payloadLen;
  list.set(encAddr, 1);
  list.set(encNonce, 1 + encAddr.length);
  const hash = keccak256(list);
  return bytesToHex(hash.slice(12));
}

// ---------- K-ary Archive Binary Search for First-Funded / First-Active Block ----------
export async function findFirstActivityBlock(address, latestBlock, hasBalance, hasNonce) {
  // Check if wallet ever had balance or nonce. We search for earliest block where balance > 0 OR nonce > 0.
  if (!hasBalance && !hasNonce) return null;
  const method = hasBalance ? "eth_getBalance" : "eth_getTransactionCount";
  let lo = 1;
  let hi = latestBlock;

  // Quick check at block 1
  const [b1] = await rpcBatch([{ method, params: [address, "0x1"] }]);
  if (hexBig(b1) > 0n) return 1;

  // 16-way parallel batch search: narrows 65M -> 1 in <= 7 RPC batch rounds (~450ms)
  const WAYS = 16;
  for (let round = 0; round < 9 && hi - lo > 1; round++) {
    const span = hi - lo;
    const steps = Math.min(WAYS - 1, span - 1);
    const probes = [];
    for (let k = 1; k <= steps; k++) {
      const blk = lo + Math.floor((span * k) / (steps + 1));
      if (blk > lo && blk < hi && probes[probes.length - 1] !== blk) probes.push(blk);
    }
    if (!probes.length) break;
    const res = await rpcBatch(probes.map((blk) => ({ method, params: [address, toHex(blk)] })));
    let newLo = lo;
    let newHi = hi;
    for (let i = 0; i < probes.length; i++) {
      if (hexBig(res[i]) > 0n) {
        newHi = probes[i];
        break;
      } else {
        newLo = probes[i];
      }
    }
    lo = newLo;
    hi = newHi;
  }
  return hi;
}

// ---------- Live USD Prices via DexScreener + GeckoTerminal ----------
export async function fetchLivePrices() {
  const prices = {
    eth: 0,
    "0x4200000000000000000000000000000000000006": 0,
    "0x0200c29006150606b650577bbe7b6248f58470c1": 1,
    "0x2d270e6886d130d724215a266106e6832161eaed": 1,
    "0xe343167631d89b6ffc58b88d6b7fb0228795491d": 1,
    "0xf1815bd50389c46847f0bda824ec8da914045d14": 1,
    "0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98": 0,
    "0xc7d264d906b488ef6660005af5450c979f58006c": 0
  };
  try {
    const addrs = [
      "0x4200000000000000000000000000000000000006",
      "0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98",
      "0xc7d264d906b488ef6660005af5450c979f58006c"
    ].join(",");
    const r = await fetchWithTimeout(`https://api.dexscreener.com/latest/dex/tokens/${addrs}`, {
      headers: { accept: "application/json" }
    }, 4500);
    if (r.ok) {
      const d = await r.json();
      const pairs = (d.pairs || []).filter((p) => p.chainId === "ink");
      // Pick highest liquidity pair per baseToken
      const best = {};
      for (const p of pairs) {
        const base = normAddr(p.baseToken?.address);
        const liq = Number(p.liquidity?.usd || 0);
        const px = Number(p.priceUsd || 0);
        if (px > 0 && (!best[base] || liq > best[base].liq)) {
          best[base] = { px, liq };
        }
      }
      for (const [k, v] of Object.entries(best)) {
        prices[k] = v.px;
      }
      if (prices[WETH] > 0) prices.eth = prices[WETH];
    }
  } catch {}

  if (!prices.eth) {
    try {
      const r = await fetchWithTimeout("https://coins.llama.fi/prices/current/coingecko:ethereum,coingecko:bitcoin", {}, 3500);
      if (r.ok) {
        const d = await r.json();
        const ethPx = d?.coins?.["coingecko:ethereum"]?.price;
        const btcPx = d?.coins?.["coingecko:bitcoin"]?.price;
        if (ethPx) {
          prices.eth = ethPx;
          prices[WETH] = ethPx;
        }
        if (btcPx && !prices["0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98"]) {
          prices["0x73e0c0d45e048d25fc26fa3159b0aa04bfa4db98"] = btcPx;
        }
      }
    } catch {}
  }
  return prices;
}
