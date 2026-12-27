const INKSHIELD = "https://inkshield-ogv.pages.dev";
const EXPLORER = "https://explorer.inkonchain.com";

const state = {
  tab: "forensics",
  whaleSub: "transfers",
  whalesData: null,
  currentAddress: null
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

function short(addr) {
  if (!addr || addr.length < 12) return addr || "—";
  return addr.slice(0, 6) + "…" + addr.slice(-4);
}

function fmtUsd(v) {
  if (v == null || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return "$" + n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return "$" + n.toFixed(2);
}

function fmtNum(v, dec = 4) {
  if (v == null || Number.isNaN(Number(v))) return "—";
  return Number(v).toLocaleString(undefined, { maximumFractionDigits: dec });
}

function switchTab(tab) {
  state.tab = tab;
  $$(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $$(".panel").forEach((p) => p.classList.toggle("active", p.id === "panel-" + tab));
}

async function loadStats() {
  try {
    const r = await fetch("/api/stats");
    const d = await r.json();
    if (d.status === "online") {
      $("#chainTelemetry").innerHTML = `<span class="dot-live"></span><span>INK 57073 · #${Number(d.block_number).toLocaleString()} · ${d.gas_price_gwei} gwei · ${d.rpc_latency_ms}ms</span>`;
    }
  } catch {}
}

function renderWallet(d) {
  const gateClass = d.agent_gate === "TRUSTED" ? "badge-trusted" : d.agent_gate === "CAUTION" ? "badge-caution" : "badge-neutral";
  const ringColor = d.agent_gate === "TRUSTED" ? "#00e599" : d.agent_gate === "CAUTION" ? "#ff2e55" : "#00f0ff";
  const deg = Math.round((d.reputation_score / 100) * 360);

  const ageStr = d.funding_source?.age_days != null
    ? (d.funding_source.age_days >= 1 ? `${d.funding_source.age_days.toFixed(1)}d` : `${(d.funding_source.age_days * 24).toFixed(1)}h`)
    : "No history";

  const funderHtml = d.funding_source?.funder_address
    ? `<button class="trace-link" data-trace="${esc(d.funding_source.funder_address)}">${esc(short(d.funding_source.funder_address))}</button>${d.funding_source.funder_label ? ` <span class="muted">(${esc(d.funding_source.funder_label)})</span>` : ""}`
    : `<span class="muted">${esc(d.funding_source?.funding_type || "None / Pre-genesis")}</span>`;

  const deployedRows = (d.deployer_cluster?.contracts || []).length
    ? `<div class="table-wrap"><table>
        <thead><tr><th>Nonce</th><th>Deployed Contract</th><th>Token / Meta</th><th>Bytecode</th><th>Security</th></tr></thead>
        <tbody>${d.deployer_cluster.contracts.map((c) => `
          <tr>
            <td class="mono">#${c.nonce}</td>
            <td class="mono"><button class="trace-link" data-trace="${esc(c.address)}">${esc(short(c.address))}</button></td>
            <td>${c.symbol ? `<strong>${esc(c.symbol)}</strong> <span class="muted">${esc(c.name || "")}</span>` : `<span class="muted">Contract</span>`}</td>
            <td class="mono">${c.bytecode_bytes.toLocaleString()} B</td>
            <td><a class="btn-ghost" href="${esc(c.inkshield_url)}" target="_blank" rel="noopener" style="padding:4px 9px;font-size:11px;">Audit on InkShield ↗</a></td>
          </tr>`).join("")}
        </tbody></table></div>`
    : `<div class="empty-state" style="padding:20px;">No CREATE contracts detected across ${d.deployer_cluster?.scanned_nonces || 0} scanned nonces.</div>`;

  const holdingsRows = [
    { symbol: "ETH", name: "Ink Native Ether", balance: d.account.eth_balance, value_usd: d.account.eth_usd, inkshield_url: null },
    ...(d.holdings || [])
  ].filter((h) => h.balance > 0);

  const holdingsHtml = holdingsRows.length
    ? `<div class="table-wrap"><table>
        <thead><tr><th>Asset</th><th>Balance</th><th>USD Value</th><th>Audit</th></tr></thead>
        <tbody>${holdingsRows.map((h) => `
          <tr>
            <td><strong>${esc(h.symbol)}</strong> <span class="muted">${esc(h.name || "")}</span></td>
            <td class="mono">${fmtNum(h.balance, 5)}</td>
            <td class="mono">${fmtUsd(h.value_usd)}</td>
            <td>${h.inkshield_url ? `<a class="btn-ghost" href="${esc(h.inkshield_url)}" target="_blank" rel="noopener" style="padding:4px 9px;font-size:11px;">InkShield ↗</a>` : `<span class="muted">Native</span>`}</td>
          </tr>`).join("")}
        </tbody></table></div>`
    : `<div class="empty-state" style="padding:20px;">Zero ETH and tracked canonical token balances.</div>`;

  const transfersHtml = (d.recent_activity?.transfers || []).length
    ? `<div class="table-wrap"><table>
        <thead><tr><th>Dir</th><th>Token</th><th>Amount</th><th>USD</th><th>Counterparty</th><th>Block</th></tr></thead>
        <tbody>${d.recent_activity.transfers.slice(0, 15).map((t) => `
          <tr>
            <td><span class="badge ${t.direction === "IN" ? "badge-trusted" : "badge-neutral"}">${t.direction}</span></td>
            <td class="mono">${esc(t.token_symbol)}</td>
            <td class="mono">${t.amount != null ? fmtNum(t.amount, 4) : "—"}</td>
            <td class="mono">${t.value_usd != null ? fmtUsd(t.value_usd) : "—"}</td>
            <td><button class="trace-link" data-trace="${esc(t.counterparty)}">${esc(short(t.counterparty))}</button>${t.counterparty_label ? ` <span class="muted">${esc(t.counterparty_label)}</span>` : ""}</td>
            <td class="mono"><a href="${EXPLORER}/tx/${esc(t.tx_hash)}" target="_blank" rel="noopener" style="color:var(--muted);text-decoration:none;">#${t.block_number.toLocaleString()} ↗</a></td>
          </tr>`).join("")}
        </tbody></table></div>`
    : `<div class="empty-state" style="padding:20px;">No ERC-20 transfers in the last ${(d.recent_activity?.scanned_blocks || 0).toLocaleString()} Ink blocks.</div>`;

  const cpPills = (d.recent_activity?.top_counterparties || []).length
    ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">${d.recent_activity.top_counterparties.map((c) => `
        <button class="pill" data-trace="${esc(c.address)}">${esc(c.label || short(c.address))} · ${c.interactions}x</button>
      `).join("")}</div>`
    : "";

  $("#walletOutput").innerHTML = `
    <div class="verdict-card">
      <div class="score-ring" style="background:conic-gradient(${ringColor} ${deg}deg, rgba(255,255,255,0.08) ${deg}deg);">
        <div class="score-ring-inner">
          <div class="score-num" style="color:${ringColor};">${d.reputation_score}</div>
          <div class="score-lbl">REP SCORE</div>
        </div>
      </div>

      <div class="verdict-main">
        <div class="badge-row">
          <span class="badge ${gateClass}">AGENT GATE: ${esc(d.agent_gate)}</span>
          <span class="badge badge-ink">${esc(d.label)}</span>
          ${d.entity_label ? `<span class="badge badge-trusted">${esc(d.entity_label)}</span>` : ""}
          <span class="mono muted" style="font-size:11.5px;">Block #${d.block_number.toLocaleString()} · ${d.trace_latency_ms}ms</span>
        </div>
        <div class="addr-line">${esc(d.address)}</div>
        <p class="muted" style="font-size:13.5px;line-height:1.5;">${esc(d.summary)}</p>
        <div class="verdict-actions">
          <button class="btn-ghost" id="copyAddrBtn">Copy Address</button>
          <a class="btn-ghost" href="${esc(d.links.explorer)}" target="_blank" rel="noopener">Ink Blockscout ↗</a>
          <a class="btn-ghost" href="${esc(d.links.inkshield)}" target="_blank" rel="noopener" style="border-color:rgba(124,77,255,0.5);">Audit on InkShield ↗</a>
        </div>
      </div>
    </div>

    <div class="grid-4">
      <div class="stat-card">
        <div class="stat-label">Portfolio Value</div>
        <div class="stat-val" style="color:var(--emerald);">${fmtUsd(d.account.total_portfolio_usd)}</div>
        <div class="stat-sub">${fmtNum(d.account.eth_balance, 4)} ETH (${fmtUsd(d.account.eth_usd)})</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Lifetime Transactions</div>
        <div class="stat-val">${d.account.tx_count.toLocaleString()}</div>
        <div class="stat-sub">24h: +${d.account.txs_24h} · 7d: +${d.account.txs_7d}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Ink Wallet Age</div>
        <div class="stat-val">${ageStr}</div>
        <div class="stat-sub">${d.funding_source?.block_number ? `First block #${d.funding_source.block_number.toLocaleString()}` : "Unfunded"}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Deployer Cluster</div>
        <div class="stat-val" style="color:${d.deployer_cluster.contracts_deployed >= 5 ? "var(--crit)" : "var(--cyan)"};">${d.deployer_cluster.contracts_deployed}</div>
        <div class="stat-sub">${d.deployer_cluster.scanned_nonces} CREATE nonces scanned</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title"><span>Funding Source &amp; Archive Origin</span><span class="muted">100% Pure Archive RPC</span></div>
        <div class="kv-list">
          <div class="kv-row"><span class="muted">First-Funder Address</span><span>${funderHtml}</span></div>
          <div class="kv-row"><span class="muted">Funding Type</span><span class="mono">${esc(d.funding_source?.funding_type || "—")}</span></div>
          <div class="kv-row"><span class="muted">Initial ETH</span><span class="mono">${d.funding_source?.initial_eth != null ? d.funding_source.initial_eth + " ETH" : "—"}</span></div>
          <div class="kv-row"><span class="muted">First Seen Timestamp</span><span class="mono">${d.funding_source?.timestamp ? new Date(d.funding_source.timestamp).toLocaleString() : "—"}</span></div>
          <div class="kv-row"><span class="muted">Origin Transaction</span><span class="mono">${d.funding_source?.tx_hash ? `<a href="${EXPLORER}/tx/${esc(d.funding_source.tx_hash)}" target="_blank" rel="noopener" style="color:var(--cyan);text-decoration:none;">${esc(short(d.funding_source.tx_hash))} ↗</a>` : "—"}</span></div>
        </div>
      </div>

      <div class="card">
        <div class="card-title"><span>Reputation &amp; Risk Signals</span><span class="muted">Deterministic Scoring</span></div>
        <div class="signal-list">
          ${(d.signals || []).map((s) => `
            <div class="signal-item ${esc(s.severity)}">
              <div>
                <div style="font-weight:600;font-size:13px;margin-bottom:3px;">${esc(s.title)}</div>
                <div class="muted" style="font-size:12px;">${esc(s.detail)}</div>
              </div>
              <div class="signal-pts" style="color:${s.points >= 0 ? "var(--emerald)" : "var(--crit)"};">${s.points >= 0 ? "+" + s.points : s.points}</div>
            </div>
          `).join("")}
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title"><span>Deployer Cluster (CREATE Contracts)</span><span class="muted">${d.deployer_cluster.contracts_deployed} found</span></div>
        ${deployedRows}
      </div>

      <div class="card">
        <div class="card-title"><span>Live Ink Holdings</span><span class="muted">${fmtUsd(d.account.total_portfolio_usd)} total</span></div>
        ${holdingsHtml}
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>Recent On-Chain ERC-20 Activity &amp; Counterparties</span>
        <span class="muted">${d.recent_activity.transfer_count} transfers · ${d.recent_activity.unique_counterparties} counterparties</span>
      </div>
      ${transfersHtml}
      ${cpPills}
    </div>
  `;

  $("#copyAddrBtn")?.addEventListener("click", () => {
    navigator.clipboard?.writeText(d.address);
    $("#copyAddrBtn").textContent = "Copied ✓";
    setTimeout(() => { if ($("#copyAddrBtn")) $("#copyAddrBtn").textContent = "Copy Address"; }, 1200);
  });

  $$("[data-trace]").forEach((el) => {
    el.addEventListener("click", () => traceWallet(el.dataset.trace));
  });
}

async function traceWallet(addr) {
  const clean = (addr || "").trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(clean)) {
    $("#walletOutput").innerHTML = `<div class="card empty-state" style="color:var(--crit);">Invalid EVM address. Enter a 42-character 0x... Ink Mainnet address.</div>`;
    return;
  }
  state.currentAddress = clean;
  $("#addrInput").value = clean;
  switchTab("forensics");

  const u = new URL(location.href);
  u.searchParams.set("address", clean);
  history.replaceState({}, "", u.toString());

  $("#traceBtn").disabled = true;
  $("#walletOutput").innerHTML = `<div class="card empty-state">Tracing ${esc(clean)} on Ink Mainnet archive RPC (funding origin, CREATE cluster, balances, counterparties)...</div>`;

  try {
    const r = await fetch(`/api/wallet?address=${encodeURIComponent(clean)}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.message || "Trace failed");
    renderWallet(d);
  } catch (err) {
    $("#walletOutput").innerHTML = `<div class="card empty-state" style="color:var(--crit);">Trace error: ${esc(err.message)}</div>`;
  } finally {
    $("#traceBtn").disabled = false;
  }
}

function renderWhales() {
  const d = state.whalesData;
  if (!d) return;
  const q = ($("#whaleSearch")?.value || "").trim().toLowerCase();
  const sub = state.whaleSub;

  if (sub === "transfers") {
    const rows = (d.whale_transfers || []).filter((t) =>
      !q || t.from.includes(q) || t.to.includes(q) || (t.symbol || "").toLowerCase().includes(q)
    );
    $("#whaleTableArea").innerHTML = rows.length ? `<table>
      <thead><tr><th>Type</th><th>Asset</th><th>Amount</th><th>USD Value</th><th>From</th><th>To</th><th>Block</th></tr></thead>
      <tbody>${rows.map((t) => `
        <tr>
          <td><span class="badge ${t.type === "ETH" ? "badge-ink" : "badge-neutral"}">${t.type}</span></td>
          <td class="mono"><strong>${esc(t.symbol)}</strong></td>
          <td class="mono">${fmtNum(t.amount, 4)}</td>
          <td class="mono" style="color:var(--emerald);font-weight:600;">${fmtUsd(t.value_usd)}</td>
          <td><button class="trace-link" data-trace="${esc(t.from)}">${esc(t.from_label || short(t.from))}</button></td>
          <td><button class="trace-link" data-trace="${esc(t.to)}">${esc(t.to_label || short(t.to))}</button></td>
          <td class="mono"><a href="${EXPLORER}/tx/${esc(t.tx_hash)}" target="_blank" rel="noopener" style="color:var(--muted);text-decoration:none;">#${t.block_number.toLocaleString()} ↗</a></td>
        </tr>`).join("")}
      </tbody></table>` : `<div class="empty-state">No matching transfers in latest blocks.</div>`;
  } else if (sub === "wallets") {
    const rows = (d.active_wallets || []).filter((w) => !q || w.address.includes(q) || (w.label || "").toLowerCase().includes(q));
    $("#whaleTableArea").innerHTML = rows.length ? `<table>
      <thead><tr><th>Wallet Address</th><th>Recent Txs</th><th>Est. Volume (USD)</th><th>Last Block</th><th>Action</th></tr></thead>
      <tbody>${rows.map((w) => `
        <tr>
          <td class="mono">${esc(w.address)}${w.label ? ` <span class="badge badge-ink">${esc(w.label)}</span>` : ""}</td>
          <td class="mono">${w.txs}</td>
          <td class="mono" style="color:var(--emerald);">${fmtUsd(w.usd_volume)}</td>
          <td class="mono">#${w.last_block.toLocaleString()}</td>
          <td><button class="btn-ghost" data-trace="${esc(w.address)}" style="padding:5px 10px;font-size:11.5px;">Trace Wallet →</button></td>
        </tr>`).join("")}
      </tbody></table>` : `<div class="empty-state">No matching active wallets.</div>`;
  } else if (sub === "deployments") {
    const rows = (d.recent_deployments || []).filter((x) => !q || x.deployer.includes(q) || x.tx_hash.includes(q));
    $("#whaleTableArea").innerHTML = rows.length ? `<table>
      <thead><tr><th>Deployer Wallet</th><th>Init Bytecode</th><th>Block</th><th>Tx</th><th>Action</th></tr></thead>
      <tbody>${rows.map((x) => `
        <tr>
          <td class="mono">${esc(x.deployer)}</td>
          <td class="mono">${x.input_bytes.toLocaleString()} B</td>
          <td class="mono">#${x.block_number.toLocaleString()}</td>
          <td class="mono"><a href="${EXPLORER}/tx/${esc(x.tx_hash)}" target="_blank" rel="noopener" style="color:var(--cyan);text-decoration:none;">${esc(short(x.tx_hash))} ↗</a></td>
          <td><button class="btn-ghost" data-trace="${esc(x.deployer)}" style="padding:5px 10px;font-size:11.5px;">Trace Deployer →</button></td>
        </tr>`).join("")}
      </tbody></table>` : `<div class="empty-state">No contract deployments in the last ${d.blocks_scanned} blocks. Click Refresh ↻ to scan new blocks.</div>`;
  } else if (sub === "pools") {
    const rows = (d.top_pools || []).filter((p) => !q || (p.name || "").toLowerCase().includes(q) || (p.base_token_address || "").includes(q));
    $("#whaleTableArea").innerHTML = rows.length ? `<table>
      <thead><tr><th>Pool</th><th>DEX</th><th>Price</th><th>Liquidity</th><th>24h Vol</th><th>24h Txs</th><th>Security</th></tr></thead>
      <tbody>${rows.map((p) => `
        <tr>
          <td><strong>${esc(p.name)}</strong></td>
          <td class="mono muted">${esc(p.dex)}</td>
          <td class="mono">${p.price_usd != null ? "$" + Number(p.price_usd).toPrecision(4) : "—"}</td>
          <td class="mono">${fmtUsd(p.liquidity_usd)}</td>
          <td class="mono" style="color:var(--emerald);">${fmtUsd(p.volume_24h_usd)}</td>
          <td class="mono">${(p.txs_24h || 0).toLocaleString()}</td>
          <td><a class="btn-ghost" href="${esc(p.inkshield_url)}" target="_blank" rel="noopener" style="padding:4px 9px;font-size:11px;">Audit on InkShield ↗</a></td>
        </tr>`).join("")}
      </tbody></table>` : `<div class="empty-state">No pool data matched filter.</div>`;
  }

  $$("#whaleTableArea [data-trace]").forEach((el) => {
    el.addEventListener("click", () => traceWallet(el.dataset.trace));
  });
}

async function loadWhales(autoTraceIfEmpty = false) {
  try {
    const r = await fetch("/api/whales");
    const d = await r.json();
    if (!r.ok) return;
    state.whalesData = d;
    $("#whaleBadge").textContent = `(${d.txs_scanned} txs)`;
    renderWhales();

    // Add top 2 live active wallets to quick pills
    const liveWallets = (d.active_wallets || []).slice(0, 2);
    const pills = $("#quickPills");
    liveWallets.forEach((w, idx) => {
      if (!pills.querySelector(`[data-addr="${w.address}"]`)) {
        const b = document.createElement("button");
        b.className = "pill";
        b.dataset.addr = w.address;
        b.textContent = `Live Whale #${idx + 1}: ${short(w.address)}`;
        b.addEventListener("click", () => traceWallet(w.address));
        pills.appendChild(b);
      }
    });

    if (autoTraceIfEmpty && !state.currentAddress) {
      const firstTarget = liveWallets[0]?.address || "0x360e68faccca8ca495c1b759fd9eee466db9fb32";
      traceWallet(firstTarget);
    }
  } catch {}
}

// Event bindings
$("#traceForm").addEventListener("submit", (e) => {
  e.preventDefault();
  traceWallet($("#addrInput").value);
});

$$(".pill[data-addr]").forEach((p) => {
  p.addEventListener("click", () => traceWallet(p.dataset.addr));
});

$$(".tab-btn").forEach((b) => {
  b.addEventListener("click", () => switchTab(b.dataset.tab));
});

$$("[data-sub]").forEach((b) => {
  b.addEventListener("click", () => {
    state.whaleSub = b.dataset.sub;
    $$("[data-sub]").forEach((x) => x.classList.toggle("active", x.dataset.sub === state.whaleSub));
    renderWhales();
  });
});

$("#whaleSearch").addEventListener("input", renderWhales);
$("#whaleRefreshBtn").addEventListener("click", () => loadWhales(false));

const bindCopy = (btnId, srcId) => {
  $(btnId)?.addEventListener("click", () => {
    navigator.clipboard?.writeText($(srcId).textContent);
    const orig = $(btnId).textContent;
    $(btnId).textContent = "Copied ✓";
    setTimeout(() => { $(btnId).textContent = orig; }, 1200);
  });
};
bindCopy("#copyCurlBtn", "#curlSnippet");
bindCopy("#copyTsBtn", "#tsSnippet");
bindCopy("#copyMcpBtn", "#mcpSnippet");

// Boot
loadStats();
setInterval(loadStats, 15000);

const urlAddr = new URLSearchParams(location.search).get("address") || new URLSearchParams(location.search).get("wallet");
if (urlAddr && /^0x[0-9a-fA-F]{40}$/.test(urlAddr)) {
  traceWallet(urlAddr);
  loadWhales(false);
} else {
  loadWhales(true);
}
