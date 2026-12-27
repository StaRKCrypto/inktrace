import {
  CHAIN_ID,
  EXPLORER,
  INKSHIELD_URL,
  RPCS,
  TRACKED_TOKENS,
  TOKEN_MAP,
  KNOWN_ENTITIES,
  TRANSFER_TOPIC,
  ZERO_ADDR,
  isValidAddress,
  normAddr,
  json,
  rpc,
  rpcBatch,
  hexNum,
  hexBig,
  toHex,
  formatUnits,
  formatUnitsNumber,
  decodeString,
  computeCreateAddress,
  findFirstActivityBlock,
  fetchLivePrices
} from "./_lib.js";

function padAddr(addr) {
  return "0x" + normAddr(addr).slice(2).padStart(64, "0");
}

async function fetchRecentTransfers(address, latestBlock) {
  const padded = padAddr(address);
  const windows = [
    { span: 4000, rpcs: ["https://rpc-qnd.inkonchain.com"] },
    { span: 900, rpcs: ["https://rpc-gel.inkonchain.com", "https://rpc-qnd.inkonchain.com"] }
  ];
  for (const w of windows) {
    try {
      const fromBlock = toHex(Math.max(1, latestBlock - w.span));
      const toBlock = toHex(latestBlock);
      const [outLogs, inLogs] = await rpcBatch([
        { method: "eth_getLogs", params: [{ fromBlock, toBlock, topics: [TRANSFER_TOPIC, padded] }] },
        { method: "eth_getLogs", params: [{ fromBlock, toBlock, topics: [TRANSFER_TOPIC, null, padded] }] }
      ], w.rpcs);
      if (Array.isArray(outLogs) || Array.isArray(inLogs)) {
        return {
          windowBlocks: w.span,
          outLogs: Array.isArray(outLogs) ? outLogs : [],
          inLogs: Array.isArray(inLogs) ? inLogs : []
        };
      }
    } catch {}
  }
  return { windowBlocks: 0, outLogs: [], inLogs: [] };
}

async function scanDeployedContracts(deployer, nonce) {
  if (nonce <= 0) return { scannedNonces: 0, contracts: [] };
  const nonces = [];
  const earlyMax = Math.min(nonce, 24);
  for (let n = 0; n < earlyMax; n++) nonces.push(n);
  if (nonce > 24) {
    const startRecent = Math.max(24, nonce - 8);
    for (let n = startRecent; n < nonce; n++) nonces.push(n);
  }
  const candidates = nonces.map((n) => ({ nonce: n, address: computeCreateAddress(deployer, n) }));
  const codes = await rpcBatch(candidates.map((c) => ({ method: "eth_getCode", params: [c.address, "latest"] })));

  const deployed = [];
  for (let i = 0; i < candidates.length; i++) {
    const code = codes[i];
    if (code && code !== "0x" && code.length > 2) {
      const byteSize = (code.length - 2) / 2;
      deployed.push({
        nonce: candidates[i].nonce,
        address: candidates[i].address,
        bytecode_bytes: byteSize,
        symbol: null,
        name: null,
        inkshield_url: `${INKSHIELD_URL}/?token=${candidates[i].address}`,
        explorer_url: `${EXPLORER}/address/${candidates[i].address}`
      });
    }
  }

  // Enrich up to 10 deployed contracts with ERC-20 symbol/name
  const toEnrich = deployed.slice(0, 10);
  if (toEnrich.length > 0) {
    const metaCalls = [];
    for (const c of toEnrich) {
      metaCalls.push({ method: "eth_call", params: [{ to: c.address, data: "0x95d89b41" }, "latest"] }); // symbol()
      metaCalls.push({ method: "eth_call", params: [{ to: c.address, data: "0x06fdde03" }, "latest"] }); // name()
    }
    try {
      const metaRes = await rpcBatch(metaCalls);
      for (let i = 0; i < toEnrich.length; i++) {
        toEnrich[i].symbol = decodeString(metaRes[i * 2]);
        toEnrich[i].name = decodeString(metaRes[i * 2 + 1]);
      }
    } catch {}
  }

  return { scannedNonces: nonces.length, contracts: deployed };
}

export async function onRequestGet(context) {
  const t0 = Date.now();
  const url = new URL(context.request.url);
  const rawAddr = url.searchParams.get("address") || url.searchParams.get("wallet") || "";

  if (!isValidAddress(rawAddr)) {
    return json({
      error: "invalid_address",
      message: "Provide a valid 42-character EVM address via ?address=0x...",
      example: "/api/wallet?address=0x4200000000000000000000000000000000000006"
    }, 400, 0);
  }

  const address = normAddr(rawAddr);
  const balCallData = "0x70a08231" + address.slice(2).padStart(64, "0");

  try {
    // 1. Core state + canonical token balances in ONE RPC batch
    const coreCalls = [
      { method: "eth_blockNumber" },
      { method: "eth_getBalance", params: [address, "latest"] },
      { method: "eth_getTransactionCount", params: [address, "latest"] },
      { method: "eth_getCode", params: [address, "latest"] },
      ...TRACKED_TOKENS.map((t) => ({
        method: "eth_call",
        params: [{ to: t.address, data: balCallData }, "latest"]
      }))
    ];

    const [coreRes, prices] = await Promise.all([
      rpcBatch(coreCalls),
      fetchLivePrices()
    ]);

    const latestBlock = hexNum(coreRes[0]);
    const ethWei = hexBig(coreRes[1]);
    const ethBalance = formatUnitsNumber(ethWei, 18);
    const txCount = hexNum(coreRes[2]);
    const codeHex = coreRes[3] || "0x";
    const isContract = codeHex !== "0x" && codeHex.length > 2;
    const isEip7702 = isContract && codeHex.toLowerCase().startsWith("0xef0100");
    const bytecodeBytes = isContract ? (codeHex.length - 2) / 2 : 0;

    // 2. Parallel deep forensics: historical velocity, archive first-funder search, deployer cluster, recent ERC-20 logs
    const blk24h = Math.max(1, latestBlock - 86400);
    const blk7d = Math.max(1, latestBlock - 604800);

    const [histNonces, firstBlock, deployerScan, transferData] = await Promise.all([
      rpcBatch([
        { method: "eth_getTransactionCount", params: [address, toHex(blk24h)] },
        { method: "eth_getTransactionCount", params: [address, toHex(blk7d)] }
      ]).catch(() => [null, null]),
      findFirstActivityBlock(address, latestBlock, ethWei > 0n, txCount > 0).catch(() => null),
      !isContract ? scanDeployedContracts(address, txCount).catch(() => ({ scannedNonces: 0, contracts: [] })) : Promise.resolve({ scannedNonces: 0, contracts: [] }),
      fetchRecentTransfers(address, latestBlock).catch(() => ({ windowBlocks: 0, outLogs: [], inLogs: [] }))
    ]);

    const nonce24hAgo = histNonces[0] != null ? hexNum(histNonces[0]) : txCount;
    const nonce7dAgo = histNonces[1] != null ? hexNum(histNonces[1]) : txCount;
    const txs24h = Math.max(0, txCount - nonce24hAgo);
    const txs7d = Math.max(0, txCount - nonce7dAgo);

    // 3. Extract exact first-funder tx from firstBlock
    let firstFunding = {
      block_number: firstBlock,
      timestamp: null,
      age_days: null,
      funder_address: null,
      funder_label: null,
      tx_hash: null,
      initial_eth: null,
      funding_type: null
    };

    if (firstBlock) {
      try {
        const blkObj = await rpc("eth_getBlockByNumber", [toHex(firstBlock), true]);
        if (blkObj) {
          const tsSec = hexNum(blkObj.timestamp);
          const ageDays = tsSec > 0 ? Math.max(0, (Date.now() / 1000 - tsSec) / 86400) : null;
          firstFunding.timestamp = tsSec > 0 ? new Date(tsSec * 1000).toISOString() : null;
          firstFunding.age_days = ageDays != null ? Number(ageDays.toFixed(2)) : null;

          const txs = Array.isArray(blkObj.transactions) ? blkObj.transactions : [];
          // Direct ETH transfer to address
          const directFund = txs.find((tx) => normAddr(tx.to) === address && hexBig(tx.value) > 0n);
          // Or deposit/self tx involving address
          const anyTouch = directFund || txs.find((tx) => normAddr(tx.to) === address || normAddr(tx.from) === address);
          if (directFund) {
            const funder = normAddr(directFund.from);
            firstFunding.funder_address = funder;
            firstFunding.funder_label = KNOWN_ENTITIES[funder]?.name || (funder === address ? "L1->L2 Bridge / Self Deposit" : null);
            firstFunding.tx_hash = directFund.hash;
            firstFunding.initial_eth = Number(formatUnitsNumber(hexBig(directFund.value), 18).toFixed(6));
            firstFunding.funding_type = funder === address ? "bridge_deposit" : "direct_eth_transfer";
          } else if (anyTouch) {
            const funder = normAddr(anyTouch.from);
            firstFunding.funder_address = funder;
            firstFunding.funder_label = KNOWN_ENTITIES[funder]?.name || null;
            firstFunding.tx_hash = anyTouch.hash;
            firstFunding.initial_eth = Number(formatUnitsNumber(hexBig(anyTouch.value), 18).toFixed(6));
            firstFunding.funding_type = "first_seen_tx";
          } else {
            firstFunding.funding_type = "internal_tx_or_bridge";
          }
        }
      } catch {}
    }

    // 4. Token Holdings & USD Valuation
    const ethUsd = ethBalance * (prices.eth || 0);
    const holdings = [];
    let tokensUsd = 0;

    for (let i = 0; i < TRACKED_TOKENS.length; i++) {
      const t = TRACKED_TOKENS[i];
      const rawBal = hexBig(coreRes[4 + i]);
      if (rawBal > 0n) {
        const amt = formatUnitsNumber(rawBal, t.decimals);
        const px = prices[t.address.toLowerCase()] || (t.stable ? 1 : 0);
        const usd = amt * px;
        tokensUsd += usd;
        holdings.push({
          address: t.address,
          symbol: t.symbol,
          name: t.name,
          decimals: t.decimals,
          balance: Number(amt.toFixed(6)),
          price_usd: px > 0 ? Number(px.toFixed(6)) : null,
          value_usd: Number(usd.toFixed(2)),
          inkshield_url: `${INKSHIELD_URL}/?token=${t.address}`
        });
      }
    }
    holdings.sort((a, b) => b.value_usd - a.value_usd);
    const totalPortfolioUsd = Number((ethUsd + tokensUsd).toFixed(2));

    // 5. Recent ERC-20 Transfers & Counterparties
    const seenKeys = new Set();
    const allTransfers = [];
    const counterpartyCounts = new Map();

    const processLog = (log, dir) => {
      const key = `${log.transactionHash}-${log.logIndex}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      const tokenAddr = normAddr(log.address);
      const tok = TOKEN_MAP[tokenAddr];
      const from = "0x" + (log.topics?.[1] || "").slice(-40).toLowerCase();
      const to = "0x" + (log.topics?.[2] || "").slice(-40).toLowerCase();
      const counterparty = dir === "OUT" ? to : from;
      if (counterparty && counterparty !== ZERO_ADDR && counterparty !== address) {
        counterpartyCounts.set(counterparty, (counterpartyCounts.get(counterparty) || 0) + 1);
      }
      const rawVal = hexBig(log.data);
      const decimals = tok ? tok.decimals : 18;
      const amount = tok ? Number(formatUnitsNumber(rawVal, decimals).toFixed(6)) : null;
      const px = tok ? (prices[tokenAddr] || (tok.stable ? 1 : 0)) : 0;
      allTransfers.push({
        direction: dir,
        block_number: hexNum(log.blockNumber),
        tx_hash: log.transactionHash,
        token_address: tokenAddr,
        token_symbol: tok ? tok.symbol : "ERC20",
        amount,
        value_usd: amount != null && px > 0 ? Number((amount * px).toFixed(2)) : null,
        from,
        to,
        counterparty,
        counterparty_label: KNOWN_ENTITIES[counterparty]?.name || null
      });
    };

    for (const l of transferData.outLogs) processLog(l, "OUT");
    for (const l of transferData.inLogs) processLog(l, "IN");
    allTransfers.sort((a, b) => b.block_number - a.block_number);

    const topCounterparties = Array.from(counterpartyCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([cp, count]) => ({
        address: cp,
        interactions: count,
        label: KNOWN_ENTITIES[cp]?.name || null
      }));

    // 6. Deterministic Reputation & Cluster Scoring (0–100)
    let score = 50;
    const signals = [];

    if (KNOWN_ENTITIES[address]) {
      score += 35;
      signals.push({ id: "known_entity", severity: "pass", title: `Canonical Ink Entity: ${KNOWN_ENTITIES[address].name}`, detail: `Verified ${KNOWN_ENTITIES[address].category} address on Ink Mainnet.`, points: 35 });
    }

    if (isContract && !isEip7702) {
      score += 5;
      signals.push({ id: "smart_contract", severity: "info", title: `Smart Contract (${bytecodeBytes.toLocaleString()} bytes)`, detail: "Address holds deployed EVM bytecode. Audit token/contract safety directly on InkShield.", points: 5 });
    } else if (isEip7702) {
      signals.push({ id: "eip7702", severity: "info", title: "EIP-7702 Delegated Smart EOA", detail: "Account uses EIP-7702 bytecode delegation.", points: 0 });
    }

    const ageDays = firstFunding.age_days;
    if (ageDays != null) {
      if (ageDays >= 90) {
        score += 16;
        signals.push({ id: "age_veteran", severity: "pass", title: `Established Ink History (${Math.round(ageDays)}d old)`, detail: `First funded at Ink block #${firstBlock.toLocaleString()}.`, points: 16 });
      } else if (ageDays >= 30) {
        score += 12;
        signals.push({ id: "age_mature", severity: "pass", title: `Mature Ink Wallet (${Math.round(ageDays)}d old)`, detail: `First funded at Ink block #${firstBlock.toLocaleString()}.`, points: 12 });
      } else if (ageDays >= 7) {
        score += 6;
        signals.push({ id: "age_week", severity: "info", title: `Active Ink Wallet (${ageDays.toFixed(1)}d old)`, detail: `First funded at Ink block #${firstBlock.toLocaleString()}.`, points: 6 });
      } else if (ageDays < 1) {
        score -= 14;
        signals.push({ id: "age_fresh", severity: "high", title: `Fresh Burner / Brand-New Wallet (${(ageDays * 24).toFixed(1)}h old)`, detail: "Funded less than 24 hours ago on Ink Mainnet — elevated sybil/grifter risk.", points: -14 });
      } else {
        score -= 6;
        signals.push({ id: "age_new", severity: "medium", title: `New Ink Wallet (${ageDays.toFixed(1)}d old)`, detail: "Less than 7 days of on-chain Ink history.", points: -6 });
      }
    } else {
      score -= 12;
      signals.push({ id: "no_history", severity: "medium", title: "No Prior On-Chain Activity", detail: "Zero ETH balance and zero outgoing transactions on Ink Mainnet.", points: -12 });
    }

    if (totalPortfolioUsd >= 50000) {
      score += 16;
      signals.push({ id: "whale_balance", severity: "pass", title: `Whale Capital ($${totalPortfolioUsd.toLocaleString()})`, detail: "Significant liquid ETH + canonical Ink asset holdings.", points: 16 });
    } else if (totalPortfolioUsd >= 5000) {
      score += 10;
      signals.push({ id: "smart_capital", severity: "pass", title: `Substantial Balance ($${totalPortfolioUsd.toLocaleString()})`, detail: "Meaningful on-chain balance across ETH & Ink assets.", points: 10 });
    } else if (totalPortfolioUsd >= 250) {
      score += 5;
      signals.push({ id: "funded_wallet", severity: "info", title: `Funded Balance ($${totalPortfolioUsd.toLocaleString()})`, detail: "Active capital held on Ink Mainnet.", points: 5 });
    } else if (totalPortfolioUsd < 5 && !isContract) {
      score -= 6;
      signals.push({ id: "dust_balance", severity: "low", title: "Dust / Depleted Balance", detail: "Holds less than $5 in ETH + canonical Ink tokens.", points: -6 });
    }

    if (!isContract) {
      if (txCount >= 500) {
        score += 12;
        signals.push({ id: "high_nonce", severity: "pass", title: `Heavy On-Chain Operator (${txCount.toLocaleString()} txs)`, detail: `${txs24h} txs in 24h · ${txs7d} txs in 7d.`, points: 12 });
      } else if (txCount >= 50) {
        score += 8;
        signals.push({ id: "active_nonce", severity: "pass", title: `Active Trader (${txCount.toLocaleString()} txs)`, detail: `${txs24h} txs in 24h · ${txs7d} txs in 7d.`, points: 8 });
      } else if (txCount >= 10) {
        score += 4;
        signals.push({ id: "moderate_nonce", severity: "info", title: `Moderate Activity (${txCount} txs)`, detail: `${txs24h} txs in 24h · ${txs7d} txs in 7d.`, points: 4 });
      } else if (txCount === 0) {
        score -= 8;
        signals.push({ id: "zero_nonce", severity: "low", title: "Zero Outgoing Transactions", detail: "Wallet has never signed an outgoing Ink transaction.", points: -8 });
      }
    }

    const deployedCount = deployerScan.contracts.length;
    if (deployedCount >= 5 || (deployedCount >= 3 && ageDays != null && ageDays < 7)) {
      score -= 22;
      signals.push({
        id: "serial_deployer",
        severity: "high",
        title: `Serial Deployer Cluster (${deployedCount} Contracts Detected)`,
        detail: `Detected ${deployedCount} CREATE deployments across ${deployerScan.scannedNonces} scanned nonces. Audit every deployed contract on InkShield before interacting.`,
        points: -22
      });
    } else if (deployedCount >= 1) {
      score += 8;
      signals.push({
        id: "builder_deployer",
        severity: "pass",
        title: `On-Chain Builder (${deployedCount} Contract${deployedCount > 1 ? "s" : ""} Deployed)`,
        detail: `Verified ${deployedCount} live CREATE deployment${deployedCount > 1 ? "s" : ""} directly via Ink Mainnet RPC.`,
        points: 8
      });
    }

    if (firstFunding.funding_type === "bridge_deposit" || (firstFunding.funder_address && KNOWN_ENTITIES[firstFunding.funder_address])) {
      score += 6;
      signals.push({
        id: "clean_funding",
        severity: "pass",
        title: "Clean Bridge / Known Entity Funding",
        detail: `Initial funding traced to ${firstFunding.funder_label || firstFunding.funder_address}.`,
        points: 6
      });
    }

    score = Math.max(0, Math.min(100, Math.round(score)));

    let label = "FRESH WALLET";
    if (isContract && !isEip7702) {
      label = "CONTRACT / PROTOCOL";
    } else if (deployedCount >= 5 || (deployedCount >= 3 && ageDays != null && ageDays < 7)) {
      label = "SERIAL DEPLOYER";
    } else if (deployedCount >= 1) {
      label = "BUILDER";
    } else if (totalPortfolioUsd >= 10000 || ethBalance >= 5) {
      label = "SMART MONEY";
    } else if (txCount >= 20) {
      label = "ACTIVE TRADER";
    }

    let agentGate = "NEUTRAL";
    if (score >= 70 && label !== "SERIAL DEPLOYER") agentGate = "TRUSTED";
    else if (score < 45 || label === "SERIAL DEPLOYER") agentGate = "CAUTION";

    const summary = `${label} on Ink Mainnet (score ${score}/100, gate: ${agentGate}). Holds ${ethBalance.toFixed(4)} ETH ($${totalPortfolioUsd.toLocaleString()} total), ${txCount.toLocaleString()} lifetime txs, ${deployedCount} deployed contract${deployedCount === 1 ? "" : "s"} detected.`;

    return json({
      address,
      entity_label: KNOWN_ENTITIES[address]?.name || null,
      chain: "Ink Mainnet",
      chain_id: CHAIN_ID,
      block_number: latestBlock,
      trace_latency_ms: Date.now() - t0,
      reputation_score: score,
      label,
      agent_gate: agentGate,
      summary,
      account: {
        is_contract: isContract,
        is_eip7702: isEip7702,
        bytecode_bytes: bytecodeBytes,
        eth_balance: Number(ethBalance.toFixed(6)),
        eth_usd: Number(ethUsd.toFixed(2)),
        tokens_usd: Number(tokensUsd.toFixed(2)),
        total_portfolio_usd: totalPortfolioUsd,
        tx_count: txCount,
        txs_24h: txs24h,
        txs_7d: txs7d
      },
      funding_source: firstFunding,
      deployer_cluster: {
        scanned_nonces: deployerScan.scannedNonces,
        contracts_deployed: deployedCount,
        contracts: deployerScan.contracts
      },
      holdings,
      recent_activity: {
        scanned_blocks: transferData.windowBlocks,
        transfer_count: allTransfers.length,
        unique_counterparties: counterpartyCounts.size,
        top_counterparties: topCounterparties,
        transfers: allTransfers.slice(0, 25)
      },
      signals,
      links: {
        explorer: `${EXPLORER}/address/${address}`,
        inkshield: `${INKSHIELD_URL}/?token=${address}`
      },
      traced_at: new Date().toISOString()
    }, 200, 15);
  } catch (err) {
    return json({
      error: "trace_failed",
      address,
      message: String(err?.message || err)
    }, 502, 0);
  }
}
