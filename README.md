# InkTrace — Open-Source Smart-Money Wallet Forensics & AI Agent Reputation API for Ink

**InkTrace** is a 100% live on-chain wallet forensics, funding-source origin, deployer-cluster tracker, and AI-agent counterparty reputation API for **Ink Mainnet (Chain ID `57073`)**.

Part of the **StaRK Ink Open-Source Security & Intelligence Suite** alongside [**InkShield**](https://github.com/StaRKCrypto/inkshield) (EVM bytecode & anti-grifter token auditor).

## Live App & API
- **Live HUD:** https://inktrace-6zg.pages.dev (custom domain: `inktrace.stark-bot.com`)
- **Companion Token Auditor:** https://tools.stark-bot.com/inkshield/

## Core Capabilities (100% Live Ink Mainnet RPC — Zero Mock Data)
1. **Archive-Node First-Funder & Wallet Age Tracer (`GET /api/wallet?address=0x...`)**
   - Uses 16-way parallel `eth_getBalance` / `eth_getTransactionCount` archive binary search directly against Ink Mainnet RPCs to pinpoint the exact first-funded block, funder address, initial ETH, and wallet age.
2. **Deterministic `CREATE` Deployer-Cluster Scanner**
   - Pure-JS Keccak-256 + RLP `CREATE` address derivation across wallet nonces + batched `eth_getCode` verification to detect all contracts deployed by an EOA, with one-click **Audit on InkShield** links.
3. **Deterministic Reputation Score (0–100) & AI Agent Gate**
   - Classifies wallets as `BUILDER`, `SMART MONEY`, `ACTIVE TRADER`, `FRESH WALLET`, `SERIAL DEPLOYER`, or `CONTRACT / PROTOCOL`, outputting an AI-agent counterparty decision: `TRUSTED`, `NEUTRAL`, or `CAUTION`.
4. **Live Ink Whale & Smart-Money Tape (`GET /api/whales`)**
   - Scans the latest 14 Ink Mainnet blocks + recent canonical ERC-20 whale transfers + top Ink DEX pools in real time.
5. **TypeScript SDK & MCP Tool Schema (`sdk/`)**
   - Drop `sdk/mcp-tool.json` or `sdk/index.ts` into any AI agent to pre-screen Ink counterparties before transacting.

## API Endpoints
- `GET /api/stats` — Live Ink Mainnet block height, gas price, and RPC latency
- `GET /api/wallet?address=0x...` — Full wallet forensics, funding origin, holdings, deployer cluster, recent activity, and AI agent gate
- `GET /api/whales` — Live whale transfers, active smart-money wallets, new deployments, and top Ink DEX pools

## Local Development
```bash
npm run dev
```

## License
MIT License © 2026 StaRKCrypto / StaRK Systems
