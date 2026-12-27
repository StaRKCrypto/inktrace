/**
 * InkTrace TypeScript SDK (MIT License)
 * Live Smart-Money Wallet Forensics, Funding-Source & Deployer-Cluster Tracker
 * and AI Agent Counterparty Reputation API for Ink Mainnet (Chain ID 57073).
 */

export type WalletLabel =
  | "BUILDER"
  | "SMART MONEY"
  | "ACTIVE TRADER"
  | "FRESH WALLET"
  | "SERIAL DEPLOYER"
  | "CONTRACT / PROTOCOL";

export type AgentGate = "TRUSTED" | "NEUTRAL" | "CAUTION";

export interface ReputationSignal {
  id: string;
  severity: "high" | "medium" | "low" | "info" | "pass";
  title: string;
  detail: string;
  points: number;
}

export interface InkTraceReport {
  address: string;
  entity_label: string | null;
  chain: string;
  chain_id: number;
  block_number: number;
  trace_latency_ms: number;
  reputation_score: number;
  label: WalletLabel;
  agent_gate: AgentGate;
  summary: string;
  account: {
    is_contract: boolean;
    is_eip7702: boolean;
    bytecode_bytes: number;
    eth_balance: number;
    eth_usd: number;
    tokens_usd: number;
    total_portfolio_usd: number;
    tx_count: number;
    txs_24h: number;
    txs_7d: number;
  };
  funding_source: {
    block_number: number | null;
    timestamp: string | null;
    age_days: number | null;
    funder_address: string | null;
    funder_label: string | null;
    tx_hash: string | null;
    initial_eth: number | null;
    funding_type: string | null;
  };
  deployer_cluster: {
    scanned_nonces: number;
    contracts_deployed: number;
    contracts: Array<{
      nonce: number;
      address: string;
      bytecode_bytes: number;
      symbol: string | null;
      name: string | null;
      inkshield_url: string;
      explorer_url: string;
    }>;
  };
  holdings: Array<{
    address: string;
    symbol: string;
    name: string;
    decimals: number;
    balance: number;
    price_usd: number | null;
    value_usd: number;
    inkshield_url: string;
  }>;
  recent_activity: {
    scanned_blocks: number;
    transfer_count: number;
    unique_counterparties: number;
    top_counterparties: Array<{ address: string; interactions: number; label: string | null }>;
    transfers: Array<Record<string, unknown>>;
  };
  signals: ReputationSignal[];
  links: { explorer: string; inkshield: string };
  traced_at: string;
}

export interface CounterpartyPolicy {
  minReputationScore?: number; // default: 50
  blockSerialDeployers?: boolean; // default: true
  minAgeDays?: number; // default: 0
}

export class InkTraceClient {
  private readonly baseUrl: string;

  constructor(baseUrl = "https://inktrace-6zg.pages.dev") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async traceWallet(address: string): Promise<InkTraceReport> {
    const res = await fetch(`${this.baseUrl}/api/wallet?address=${encodeURIComponent(address)}`);
    if (!res.ok) throw new Error(`InkTrace API error: ${res.status}`);
    return (await res.json()) as InkTraceReport;
  }

  async getWhales(): Promise<unknown> {
    const res = await fetch(`${this.baseUrl}/api/whales`);
    if (!res.ok) throw new Error(`InkTrace Whales error: ${res.status}`);
    return res.json();
  }

  async checkCounterparty(
    address: string,
    policy: CounterpartyPolicy = {}
  ): Promise<{ trusted: boolean; gate: AgentGate; label: WalletLabel; score: number; reason: string; report: InkTraceReport }> {
    const report = await this.traceWallet(address);
    const minScore = policy.minReputationScore ?? 50;
    const blockSerial = policy.blockSerialDeployers ?? true;
    const minAge = policy.minAgeDays ?? 0;

    if (blockSerial && report.label === "SERIAL DEPLOYER") {
      return {
        trusted: false,
        gate: "CAUTION",
        label: report.label,
        score: report.reputation_score,
        reason: `Serial deployer cluster (${report.deployer_cluster.contracts_deployed} contracts deployed)`,
        report
      };
    }
    if (minAge > 0 && (report.funding_source.age_days ?? 0) < minAge) {
      return {
        trusted: false,
        gate: "CAUTION",
        label: report.label,
        score: report.reputation_score,
        reason: `Wallet age (${report.funding_source.age_days ?? 0}d) below policy minimum (${minAge}d)`,
        report
      };
    }
    if (report.reputation_score < minScore) {
      return {
        trusted: false,
        gate: report.agent_gate,
        label: report.label,
        score: report.reputation_score,
        reason: `Reputation score ${report.reputation_score}/100 below threshold ${minScore}`,
        report
      };
    }
    return {
      trusted: true,
      gate: report.agent_gate,
      label: report.label,
      score: report.reputation_score,
      reason: report.summary,
      report
    };
  }
}
