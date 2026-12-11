#!/usr/bin/env node
/**
 * DDoS Origin-Stealth Firewall, L7 Edge Mitigation & Breach Kill-Switch Engine (`perimeter_killswitch.mjs`).
 *
 * Covers heavy network/cloud attack scenarios:
 * 1) Origin-IP Stealth Lock: blocks direct-to-origin DDoS/bypass attacks by locking ports 80/443
 *    at kernel firewall (`nftables` / `ufw`) to official Cloudflare egress CIDRs only while
 *    strictly preserving the operator's SSH management port against lockout.
 * 2) L7 CC / Quota-Burn Edge Shield: generates Cloudflare WAF expressions + Nginx rate-limit
 *    zones tailored for expensive LLM/billing endpoints, datacenter ASN blocks, and spend circuit-breakers.
 * 3) Compromised Credential & Ransomware Kill-Switch Plan: ordered atomic containment sequence
 *    (sever C2 & revoke leaked keys BEFORE killing processes so ransomware dead-man triggers cannot fire).
 */
import fs from "node:fs";

// Official Cloudflare IPv4 & IPv6 origin-pull CIDR blocks (cloudflare.com/ips-v4 & ips-v6).
export const CLOUDFLARE_IPV4_CIDRS = Object.freeze([
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
]);

export const CLOUDFLARE_IPV6_CIDRS = Object.freeze([
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
]);

function validCidr(c) {
  return /^[0-9a-fA-F:.]+\/\d{1,3}$/.test(String(c || "").trim());
}

/**
 * Generate atomic kernel-level firewall configuration (`nftables` + `ufw`) so ports 80/443
 * accept packets ONLY from official CDN edge CIDRs (plus optional trusted monitoring IPs),
 * rendering historical-DNS origin-IP leaks immune to direct DDoS floods.
 */
export function generateOriginStealthFirewall({
  sshPort = 22,
  webPorts = [80, 443],
  extraAllowCidrs = [],
} = {}) {
  const safeSsh = Number.isInteger(sshPort) && sshPort >= 1 && sshPort <= 65535 ? sshPort : 22;
  const ports = webPorts.filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535);
  const customV4 = extraAllowCidrs.filter((c) => validCidr(c) && !c.includes(":"));
  const customV6 = extraAllowCidrs.filter((c) => validCidr(c) && c.includes(":"));

  const v4Set = [...CLOUDFLARE_IPV4_CIDRS, ...customV4].join(", ");
  const v6Set = [...CLOUDFLARE_IPV6_CIDRS, ...customV6].join(", ");
  const portSet = ports.join(", ");

  const nftablesConf = [
    "#!/usr/sbin/nft -f",
    "# Origin-Stealth Anti-DDoS Firewall — drops all non-CDN direct-to-origin traffic on web ports",
    "table inet openlumind_origin_shield {",
    `  set cdn_v4 { type ipv4_addr; flags interval; elements = { ${v4Set} } }`,
    `  set cdn_v6 { type ipv6_addr; flags interval; elements = { ${v6Set} } }`,
    "  chain input {",
    "    type filter hook input priority 0; policy accept;",
    "    iif \"lo\" accept",
    "    ct state established,related accept",
    `    tcp dport ${safeSsh} accept`,
    `    tcp dport { ${portSet} } ip saddr @cdn_v4 accept`,
    `    tcp dport { ${portSet} } ip6 saddr @cdn_v6 accept`,
    `    udp dport { ${portSet} } ip saddr @cdn_v4 accept`,
    `    udp dport { ${portSet} } ip6 saddr @cdn_v6 accept`,
    `    tcp dport { ${portSet} } drop`,
    `    udp dport { ${portSet} } drop`,
    "  }",
    "}",
  ].join("\n") + "\n";

  const ufwScript = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    `# Preserve SSH port ${safeSsh} first so operator session never locks out`,
    `ufw allow ${safeSsh}/tcp`,
    ...[...CLOUDFLARE_IPV4_CIDRS, ...customV4, ...CLOUDFLARE_IPV6_CIDRS, ...customV6].map(
      (cidr) => `ufw allow proto tcp from ${cidr} to any port ${ports.join(",")}`,
    ),
    ...ports.map((p) => `ufw deny ${p}/tcp`),
  ].join("\n") + "\n";

  return {
    sshPortPreserved: safeSsh,
    protectedWebPorts: ports,
    allowedIpv4Count: CLOUDFLARE_IPV4_CIDRS.length + customV4.length,
    allowedIpv6Count: CLOUDFLARE_IPV6_CIDRS.length + customV6.length,
    nftablesConf,
    ufwScript,
  };
}

/**
 * Generate multi-tier L7 CC / API-quota-burn defense rules for Cloudflare WAF & Nginx.
 */
export function generateEdgeDdosRules({
  highCostPaths = ["/api/chat", "/api/v1/completions", "/api/auth/login", "/api/pay/checkout"],
  rpsPerIp = 5,
  burst = 12,
  suspiciousAsns = [14061, 16509, 14618, 24940, 16276, 63949],
} = {}) {
  const pathExpr = highCostPaths.map((p) => `http.request.uri.path eq "${p}"`).join(" or ");
  const asnList = suspiciousAsns.join(" ");

  const cloudflareWaf = {
    datacenterChallengeExpression: `(${pathExpr}) and (ip.geoip.asnum in {${asnList}} or not ssl.handshake.ja4_signals.browser_ratio gt 0.2)`,
    action: "managed_challenge",
    rateLimitRule: {
      expression: `(${pathExpr})`,
      periodSeconds: 10,
      requestsPerPeriod: rpsPerIp * 10,
      mitigationTimeoutSeconds: 600,
      characteristics: ["cf.colo.id", "ip.src"],
    },
    originErrorCircuitBreaker:
      "When 5xx ratio > 15% or upstream token spend spikes > 3x 10-min baseline, flip highCostPaths to interactive challenge + read-only degraded cache.",
  };

  const nginxSnippet = [
    "# True client IP restoration behind Cloudflare + L7 burst limiter",
    ...CLOUDFLARE_IPV4_CIDRS.map((c) => `set_real_ip_from ${c};`),
    "real_ip_header CF-Connecting-IP;",
    `limit_req_zone $binary_remote_addr zone=high_cost_api:20m rate=${rpsPerIp}r/s;`,
    "limit_conn_zone $binary_remote_addr zone=per_ip_conn:10m;",
    "",
    "# Inside server {} block for high-cost / auth / billing routes:",
    `# location ~ ^(${highCostPaths.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")}) {`,
    `#   limit_req zone=high_cost_api burst=${burst} nodelay;`,
    "#   limit_conn per_ip_conn 15;",
    "#   limit_req_status 429;",
    "# }",
  ].join("\n");

  return { cloudflareWaf, nginxSnippet };
}

/**
 * Build an ordered emergency Kill-Switch sequence for active breaches, ransomware, or leaked keys.
 * Order matters: severing outbound C2 & revoking IAM/DB credentials MUST precede killing malware
 * processes so watchdog threads cannot exfiltrate remaining secrets or trigger destructive wipe hooks.
 */
export function buildBreachKillSwitchPlan({
  incidentType = "credential_leak_or_intrusion",
  compromisedC2Ips = [],
  leakedKeyScopes = ["cloud_iam", "upstream_llm_api", "jwt_signing_secret", "database_password"],
} = {}) {
  const steps = [
    {
      order: 1,
      phase: "sever_c2_and_exfil_egress",
      why: "Cut attacker remote control and data exfiltration channel first without alerting local watchdog processes",
      commands: compromisedC2Ips.length
        ? compromisedC2Ips.map((ip) => `nft add rule inet filter output ip daddr ${ip} drop || iptables -I OUTPUT -d ${ip} -j DROP`)
        : ["# Lock outbound traffic to allowlisted upstream services only while preserving current SSH session"],
    },
    {
      order: 2,
      phase: "freeze_immutable_snapshot_and_db_drop_guard",
      why: "Preserve clean recovery point and revoke DROP/TRUNCATE privileges before touching attacker processes",
      commands: [
        "# Trigger cloud volume / RDS point-in-time snapshot immediately via cloud CLI",
        "# Revoke destructive DDL permissions on live application DB role",
      ],
    },
    {
      order: 3,
      phase: "atomic_credential_and_session_invalidation",
      why: `Invalidate compromised scopes (${leakedKeyScopes.join(", ")}) and rotate JWT/Session signing secret to kick all stolen cookies simultaneously`,
      scopes: leakedKeyScopes,
    },
    {
      order: 4,
      phase: "simultaneous_process_and_persistence_eradication",
      why: "Kill main implant PIDs and persistence hooks (cron, systemd, LaunchAgents, authorized_keys, ld.so.preload) in one atomic batch so mutual-respawn daemons cannot revive",
      commands: [
        "# Dump /proc/<pid>/exe to quarantine folder for Ghidra C2/key dissection before SIGKILL",
        "# Kill process group (`kill -9 -<pgid>`) simultaneously with cron/systemd unit removal",
      ],
    },
  ];
  return { incidentType, totalPhases: steps.length, orderedSteps: steps };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2] || "stealth-fw";
  const sshIdx = process.argv.indexOf("--ssh-port");
  const sshPort = sshIdx > 0 ? Number(process.argv[sshIdx + 1]) || 22 : 22;
  const outIdx = process.argv.indexOf("--out");
  let res;
  if (mode === "stealth-fw") res = generateOriginStealthFirewall({ sshPort });
  else if (mode === "edge-ddos") res = generateEdgeDdosRules();
  else res = buildBreachKillSwitchPlan();
  const json = JSON.stringify(res, null, 2);
  if (outIdx > 0 && process.argv[outIdx + 1]) fs.writeFileSync(process.argv[outIdx + 1], json, "utf8");
  console.log(json);
}
