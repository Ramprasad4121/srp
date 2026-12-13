// Small fictional projects for trying the review flow. Never mixed with personal records.
const samples = [
  ["Meridian Vault", "Ethereum", "7d31a6f", 4, ["Vault", "Deposit", "Withdrawal", "Asset", "Shares", "Balance"]],
  ["Tidal Finance", "Solana", "ae28d45", 2, ["pool", "position", "quote", "token", "ledger"]],
  ["Prism Bridge", "Base", "4b09c72", 4, ["Bridge", "Route", "Message", "Receipt"]],
  ["Vertex Staking", "Arbitrum", "c37a891", 0, ["Stake", "Epoch", "Reward"]]
];

export function sampleAudits() {
  return samples.map(([name, network, revision, count, modules], index) => ({
    schemaVersion: "srp.review/v1",
    id: "sample-" + index,
    name, network, revision,
    updatedAt: new Date(Date.now() - [720, 10800, 86400, 259200][index] * 1000).toISOString(),
    receipt: null,
    files: modules.map((module, i) => {
      const rust = network === "Solana";
      const source = rust
        ? `// Example accounting record in base units.\n#[derive(Clone, Debug)]\npub struct ${module[0].toUpperCase() + module.slice(1)} {\n    pub id: u64,\n    pub amount: u64,\n}\n`
        : `// SPDX-License-Identifier: MIT\npragma solidity ^0.8.24;\n\n/// Example interface. Amounts use asset base units.\ninterface I${module} {\n    event ${module}Updated(\n        bytes32 indexed id,\n        uint256 amount\n    );\n\n    function amountOf(bytes32 id)\n        external view returns (uint256);\n}\n`;
      return {
        path: "src/" + module + (rust ? ".rs" : ".sol"),
        source, reviewed: i < count,
        note: i === 0 && count ? "Amounts are in base units. Confirm the display precision with the client team." : ""
      };
    })
  }));
}
