/* 第 06 章迷你 BM25 实验的语料：从提交 1dcc582 的知识库里取 11 段真实片段，各截取前 360 个字符。 */
window.OLKnowledgeMini = [
   {
    "domain": "backend-api",
    "topic": "api-design",
    "section": "Authentication vs authorization",
    "full": 1865,
    "text": "These are different. Conflating them causes real breaches.\n\n- **Authentication (authN)** = *who are you?* Verifying identity (login, token, API key). Failure → **401**.\n- **Authorization (authZ)** = *what are you allowed to do?* Checking permissions on a specific resource/action. Failure → **403**.\n\nYou always do authN first, then authZ. A valid token (authN"
   },
   {
    "domain": "security",
    "topic": "appsec",
    "section": "Authorization: Check on Every Request (IDOR is the #1 bug)",
    "full": 3377,
    "text": "**Every request that touches data must verify, server-side, that the authenticated caller is allowed to perform that action on that specific resource.** Authentication (\"who are you\") is not authorization (\"are you allowed\"). This is the most common serious real-world vuln.\n\n- **IDOR / BOLA (Broken Object Level Authorization)**: never fetch a resource by an "
   },
   {
    "domain": "backend-api",
    "topic": "auth-patterns",
    "section": "Authentication & Authorization Patterns",
    "full": 41,
    "text": "# Authentication & Authorization Patterns"
   },
   {
    "domain": "backend-api",
    "topic": "api-design",
    "section": "SQL injection and safe database queries",
    "full": 2355,
    "text": "**Never build queries by string concatenation/interpolation with untrusted input.** This is SQL injection — among the oldest and most devastating vulnerabilities (data theft, deletion, auth bypass, RCE).\n\n- **Always use parameterized queries / prepared statements.** The driver sends the SQL and the values separately, so input can never change the query struc"
   },
   {
    "domain": "database",
    "topic": "optimization",
    "section": "SQL Injection Prevention",
    "full": 259,
    "text": "- ALL queries use parameterized statements / prepared statements\n- NEVER concatenate user input into SQL\n- NEVER pass LLM output into SQL without parameterization\n- Use ORM query builders for complex queries\n- Validate input types at API boundary (not in SQL)"
   },
   {
    "domain": "systems-programming",
    "topic": "rust",
    "section": "Ownership & Borrowing Quick Reference",
    "full": 484,
    "text": "```rust\n// Prefer borrowing over cloning\nfn process(data: &[u8]) -> Result<()> { ... }  // Good: borrows\nfn process(data: Vec<u8>) -> Result<()> { ... } // Bad: takes ownership unnecessarily\n\n// Use Cow for conditional ownership\nfn normalize(s: &str) -> Cow<'_, str> {\n    if s.contains('\\n') { Cow::Owned(s.replace('\\n', \" \")) }\n    else { Cow::Borrowed(s) }\n"
   },
   {
    "domain": "blockchain",
    "topic": "smart-contracts-and-defi",
    "section": "DeFi Patterns",
    "full": 2330,
    "text": "### AMM (Automated Market Maker) — Uniswap V2 Style\n```solidity\n// Constant product: x * y = k\n// Price impact: larger trade → more slippage\n\nfunction getAmountOut(\n    uint256 amountIn,\n    uint256 reserveIn,\n    uint256 reserveOut\n) public pure returns (uint256) {\n    uint256 amountInWithFee = amountIn * 997;  // 0.3% fee\n    uint256 numerator = amountInWi"
   },
   {
    "domain": "web-frontend",
    "topic": "react-nextjs",
    "section": "Forms: controlled vs uncontrolled, and react-hook-form + zod (the default)",
    "full": 2065,
    "text": "- **Controlled** = React state is the source of truth (`value` + `onChange`). Use for live validation, dependent fields, formatting-as-you-type. Cost: a render per keystroke (fine for small forms).\n- **Uncontrolled** = the DOM holds the value; you read it on submit (via refs / `FormData`). Cheaper, fewer renders. Good for simple forms and file inputs (file i"
   },
   {
    "domain": "devops",
    "topic": "cicd-iac",
    "section": "CI/CD Pipeline Patterns",
    "full": 1113,
    "text": "### GitHub Actions Structure\n```yaml\nname: CI\non:\n  push: { branches: [main] }\n  pull_request: { branches: [main] }\n\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with: { node-version: 22, cache: npm }\n      - run: npm ci\n      - run: npm test\n      - run: npm run lint\n      "
   },
   {
    "domain": "web-frontend",
    "topic": "accessibility",
    "section": "Common Failures (89% of axe failures are these)",
    "full": 463,
    "text": "| Issue | Fix |\n|-------|-----|\n| Color contrast | Use design tokens with pre-verified contrast ratios |\n| Missing alt text | Add descriptive alt; decorative images get `alt=\"\"` |\n| Missing form labels | Add `<label>` or `aria-label` |\n| Missing landmark regions | Wrap in `<main>`, `<nav>`, `<header>`, `<footer>` |\n| No skip navigation | Add skip link as fir"
   },
   {
    "domain": "backend-api",
    "topic": "error-handling",
    "section": "Retry Strategy",
    "full": 603,
    "text": "```\nwait_time = (base_delay × 2^attempt) + random(0, jitter_max)\n```\n\n| Failure Type | Base Delay | Max Retries | Notes |\n|-------------|-----------|-------------|-------|\n| 429 Rate Limit | 1-2s | 5-7 | Use `retry_after_ms` from response |\n| 5xx Server Error | 2s | 3-5 | Exponential backoff |\n| Timeout | 5s fixed | 2-3 | Don't exponential — already slow |\n|"
   }
  ];
