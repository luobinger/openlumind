# Infrastructure, Cloud, Container & Post-Exploitation Playbook

Read this reference when moving beyond web endpoints into exposed network services, cloud credentials, containers, or shell post-exploitation.

---

## 1. Exposed Infrastructure & Origin IP Discovery

When a web target sits behind Cloudflare/CDN WAF:
1. Check sibling subdomains found by `fast_recon.py` (`mail.*`, `direct.*`, `dev.*`, `api.*`, `ws.*`) — non-proxied subdomains frequently resolve directly to the origin VPS IP.
2. Check leaked origin IPs in OOB callbacks (`capture(action="oob")`): trigger a password-reset email, webhook test, or avatar URL fetch; the outbound request `remote_address` reveals the real backend server IP!
3. Check exposed ops/storage ports on direct IPs: `8080`, `8443`, `8888`, `9000` (MinIO / Portainer / PHP-FPM), `9090` (Prometheus), `3000` (Grafana), `5601` (Kibana), `6379` (Redis), `2375`/`2376` (Docker API), `10250` (Kubelet).

---

## 2. Cloud Credentials & Bucket / CI Leaks

When `.env`, JS bundles, SSRF, or error dumps expose cloud artifacts:
- **AWS (`AKIA...` / `ASIA...`)**: Verify non-destructively with `aws sts get-caller-identity`; check S3 bucket ACLs / public listing (`https://<bucket>.s3.amazonaws.com/?max-keys=5`).
- **Cloudflare / Aliyun / Tencent COS**: Check OSS/COS bucket anonymous listing and CORS PUT upload policies; never run destructive delete operations.
- **Git / Source exposures (`/.git/HEAD`, `/.svn/entries`, `/docker-compose.yml`, `/backup.zip`)**: Check HTTP status + non-HTML `Content-Type` (`ref: refs/heads/` for `/.git/HEAD`); reconstruct leaked source code into workspace `recon/git-dump/` to audit real backend auth logic directly.

---

## 3. Linux / Container / Windows Post-Exploitation Triage

Once RCE or shell access is confirmed, collect deterministic impact proof with minimal footprint:
1. **Context & container check**:
   `id; hostname; uname -a; cat /proc/1/cgroup 2>/dev/null; ls -la /.dockerenv /var/run/docker.sock /var/run/secrets/kubernetes.io/serviceaccount 2>/dev/null`
2. **Application secrets & lateral database/Redis credentials**:
   - Inspect process environment & working directory configs: `env`, `.env`, `config.yaml`, `docker-compose.yml`, PM2 / systemd unit environment variables.
   - Test discovered DB/Redis credentials locally to prove data boundary impact without modifying production records.
3. **Privilege escalation high-signal checks**:
   - **Linux**: `sudo -l`, SUID/capabilities (`find / -perm -4000 2>/dev/null`, `getcap -r / 2>/dev/null`), writable cron/systemd scripts, mounted `docker.sock` or privileged container `capsh --print`.
   - **Windows**: `whoami /priv` (`SeImpersonatePrivilege` / `SeAssignPrimaryTokenPrivilege`), unquoted service paths, stored credentials (`cmdkey /list`), PowerShell history & IIS `web.config` / DPAPI keys.
   - **Active Directory**: Enumerate SPNs (Kerberoasting), AS-REP roastable accounts, ACL/GPO delegation, and ADCS templates (ESC1–ESC8).
