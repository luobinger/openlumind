---
name: hooks
description: "Git hooks, webhooks, and event-driven automation: pre-commit, husky, lint-staged, CI/CD hooks, webhook development, signature verification, ngrok tunneling, and hook debugging. Use when the user asks to set up git hooks, configure pre-commit checks, build or debug webhooks, or wire up event-driven pipelines."
---

# Hooks & Event-Driven Automation

Use this skill when the user asks about git hooks, webhooks, CI/CD event hooks, or any form of event-driven automation.

## Git Hooks

### Available hooks (in execution order)

**Client-side (local):**

| Hook | Fires when | Common use |
|------|-----------|------------|
| `pre-commit` | Before commit is created | Lint, format, type-check staged files |
| `prepare-commit-msg` | After default message, before editor | Inject ticket number, template |
| `commit-msg` | After user writes message | Enforce conventional commits format |
| `post-commit` | After commit is created | Notify, trigger build |
| `pre-push` | Before push to remote | Run tests, check branch policy |
| `pre-rebase` | Before rebase starts | Warn on shared branches |
| `post-merge` | After merge completes | Reinstall deps if lockfile changed |
| `post-checkout` | After checkout/switch | Rebuild if config changed |
| `pre-auto-gc` | Before automatic GC | Skip if CI |

**Server-side:**

| Hook | Fires when | Common use |
|------|-----------|------------|
| `pre-receive` | Before refs updated | Enforce policy (branch protection, commit signing) |
| `update` | Per ref being updated | Per-branch rules |
| `post-receive` | After refs updated | Deploy, notify, trigger CI |

### Setting up git hooks manually

```bash
# Hooks live in .git/hooks/ — must be executable
cat > .git/hooks/pre-commit << 'EOF'
#!/bin/sh
set -e
npm run lint --quiet
npm run typecheck
EOF
chmod +x .git/hooks/pre-commit
```

### Husky (recommended for teams)

```bash
# Install and init
npm install --save-dev husky
npx husky init

# Creates .husky/ directory and sets core.hooksPath
# Add a hook:
echo "npm test" > .husky/pre-commit
```

### lint-staged (only check staged files — fast)

```bash
npm install --save-dev lint-staged

# package.json:
# "lint-staged": {
#   "*.{js,ts,jsx,tsx}": ["eslint --fix", "prettier --write"],
#   "*.{css,scss}": ["stylelint --fix"],
#   "*.{json,md}": ["prettier --write"]
# }

# .husky/pre-commit:
echo "npx lint-staged" > .husky/pre-commit
```

### pre-commit framework (Python ecosystem)

```bash
pip install pre-commit
pre-commit install

# .pre-commit-config.yaml:
# repos:
#   - repo: https://github.com/pre-commit/pre-commit-hooks
#     rev: v4.6.0
#     hooks:
#       - id: trailing-whitespace
#       - id: end-of-file-fixer
#       - id: check-yaml
#       - id: check-added-large-files
#   - repo: https://github.com/psf/black
#     rev: 24.4.2
#     hooks:
#       - id: black

pre-commit run --all-files  # test it
```

### commit-msg hook (conventional commits)

```bash
cat > .husky/commit-msg << 'EOF'
#!/bin/sh
MSG=$(cat "$1")
if ! echo "$MSG" | grep -qE '^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\(.+\))?: .+'; then
  echo "ERROR: Commit message must follow conventional commits format"
  echo "  e.g.: feat(auth): add OAuth2 login flow"
  exit 1
fi
EOF
```

### Debugging git hooks

```bash
# See which hooks exist
ls -la .git/hooks/ | grep -v '.sample'

# Check if husky is configured
git config core.hooksPath

# Run a hook manually
bash .git/hooks/pre-commit

# Skip hooks temporarily (for emergency)
git commit --no-verify -m "hotfix: ..."
git push --no-verify

# Verbose hook execution
GIT_TRACE=1 git commit -m "test"
```

## Webhooks

### Receiving webhooks (development)

```bash
# Expose local server to the internet
ngrok http 3000
# or
npx localtunnel --port 3000

# Test with curl
curl -X POST http://localhost:3000/webhook \
  -H "Content-Type: application/json" \
  -H "X-Hub-Signature-256: sha256=..." \
  -d '{"event": "push", "ref": "refs/heads/main"}'
```

### Signature verification patterns

**GitHub (HMAC-SHA256):**
```javascript
const crypto = require('crypto');
function verifyGitHubSignature(payload, signature, secret) {
  const expected = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(payload, 'utf8')
    .digest('hex');
  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(expected)
  );
}
```

**Stripe:**
```javascript
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const event = stripe.webhooks.constructEvent(
  rawBody, sig, process.env.STRIPE_WEBHOOK_SECRET
);
```

**Generic HMAC:**
```bash
# Verify from command line
echo -n "$PAYLOAD" | openssl dgst -sha256 -hmac "$SECRET" -hex
```

### Webhook debugging

```bash
# Capture and inspect with the IDE's capture tool:
# capture(action='start', mode='isolated_browser')
# then trigger the webhook, then:
# capture(action='flows')

# Or use http_request to replay:
# http_request(method='POST', url='http://localhost:3000/webhook',
#   headers={'Content-Type': 'application/json', 'X-Hub-Signature-256': '...'},
#   body='{"event": "push"}')

# Log incoming webhooks
npx http-echo-server 3000  # echoes back everything received
```

### Common webhook providers

| Provider | Signature header | Algorithm | Docs URL path |
|----------|-----------------|-----------|---------------|
| GitHub | `X-Hub-Signature-256` | HMAC-SHA256 | /webhooks |
| GitLab | `X-Gitlab-Token` | Token match | /webhooks |
| Stripe | `Stripe-Signature` | HMAC-SHA256 + timestamp | /webhooks/signatures |
| Slack | `X-Slack-Signature` | HMAC-SHA256 + timestamp | /authentication/verifying-requests |
| Discord | `X-Signature-Ed25519` | Ed25519 | /interactions |
| Twilio | `X-Twilio-Signature` | HMAC-SHA1 | /security |

### Retry and idempotency

Webhooks can fire more than once. Always:
1. Store a processed event ID and check before acting
2. Make handlers idempotent (same input → same outcome)
3. Respond 2xx quickly, process async
4. Log the raw payload before parsing

## CI/CD Hooks

### GitHub Actions events

```yaml
on:
  push:
    branches: [main]
  pull_request:
    types: [opened, synchronize, reopened]
  release:
    types: [published]
  workflow_dispatch:  # manual trigger
  schedule:
    - cron: '0 6 * * 1'  # Monday 6am
```

### GitLab CI triggers

```yaml
workflow:
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == "main"

deploy:
  stage: deploy
  environment: production
  rules:
    - if: $CI_COMMIT_TAG =~ /^v\d+/
      when: manual
```

### Post-deploy hooks

```bash
# After deployment, verify the service is healthy
curl -sf https://api.example.com/health || {
  echo "Health check failed — rolling back"
  ./rollback.sh
  exit 1
}

# Notify Slack
curl -X POST "$SLACK_WEBHOOK_URL" \
  -H 'Content-Type: application/json' \
  -d "{\"text\": \"Deployed $VERSION to production\"}"
```

## Tool availability

For webhook development and testing, the IDE has:
- `bash` — run scripts, curl, ngrok, test hooks
- `http_request` — send HTTP requests with custom headers/cookies for webhook testing
- `capture` — intercept HTTP traffic (MITM proxy) to inspect webhook payloads in flight

For git hooks:
- `bash` — install, configure, test hooks
- `git` — status, commit (triggers hooks), push
- `edit_file` / `write_file` — create hook scripts
