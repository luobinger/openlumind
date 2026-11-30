# 2026-11-30 — OpenLumind local login, prompt assembly, custom models

## Scope
Question: make OpenLumind run fully locally with a built-in super admin, complete prompts/tools/skills, custom-model management, isolation from Mr. Day One, and no cloud/account dependency.

## Observed evidence
- Installed OpenLumind binary sha256 `b38055865e4f715c7bd140b3e3ebc00c240c189f09e6e3782831c22d61232714`; mdo main binary remains `b5ebe7e31ec1b599342ea2161865c25962e6a1b28902e6af5da8756fc247a1d4`.
- Gateway logs initially showed `GET /api/me`, `GET /api/models`, `GET /api/ide-prompts` as `400 Bad Request`.
- Debug log: `[mse-debug] unseal failed GET /api/me: mse: envelope too short`, with `x-mse-q` present and empty body.
- Later gateway log: `POST /api/ide/assemble 500 Internal Server Error`, traceback `gzip.BadGzipFile: Not a gzipped file (b'{}')`.
- Frontend decoder: string table index 16099 maps to `localAssemble.fellBack`; `mve()` builds `/api/ide/assemble`, and `lve()` parses `messages` with `x_ide_k`.
- `i18n-Zx_10Oc8.js` MSE wrapper: `De(e)` originally exempted only `/api/crypto/`; sealed responses require `application/mse-sealed` and valid `aad_res`.
- `/api/ide-prompts` full payload: 26 prompts, 142 tools; chat without `x-ide-tools` measured `prompt_tokens=52516`.

## Reconstructed behavior / interpretation
- 0.14.31 does **not** require a cloud account for capability. It gates UI state on token/config fields and gates full prompt behavior on server-side assembly. Local single-user admin is enough.
- GET/HEAD MSE envelope lives in `x-mse-q`; treating it as a body is a protocol mismatch.
- `/api/ide/assemble` response must contain `messages`; each original message must be represented once with its original `x_ide_k`, while injected system prompt messages carry no key.
- `Load failed` in the toast came from the front-end catch around `gatewayFetch`. Server-side 200 alone did not prove the client accepted the response.
- SSE buffering delayed response headers until the full model turn completed; WKWebView then reported a dropped connection and displayed the reconnect toast.
- False `Content-Encoding:gzip` came from inner MSE header forwarding; body bytes are authoritative.

## Changes
- `product/local_brain_gateway/local_admin.py`: single built-in superadmin identity.
- `product/recon/frontend_extract/ol_bootstrap.js`: local-first identity, config-mirror, model seed, official-domain rewrite, prompt fetch fallback.
- `product/recon/frontend_extract/ol_agentbar.js`: no visible agent bar; force login UI correction; background tick/inbox.
- `product/local_brain_gateway/models.py`, `/api/custom-models`, `product/scripts/modelctl.py`: custom-model registry and CLI.
- `gateway.py`: `/api/ide/assemble`, `/v1/models`, `/models`, `x-mse-q` handling through `mse_server.py`, gzip-magic decode, streaming SSE frame emission.
- `patch_mse_exempt.py`: frontend bundle patch to exempt local assembly/model discovery from MSE wrapping.

## Verification
- `bash product/recon/run_all.sh`: 67 files, 256 Python assertions, 19 Node, combined 275, ALL GREEN.
- `product/recon/mse/test_mse_gateway.py`: 2/2.
- `product/recon/mse/test_mse_gateway_get.py`: sealed GET `/api/me`, sealed GET `/api/ide-prompts`, sealed POST `/api/ide/assemble`, false-gzip guard; all PASS.
- Runtime: app PID 66669; gateway PID 70053 listening on `127.0.0.1:8787`; `/health` OK.
- Rebuilt app embedded sha256 `b38055865e4f715c7bd140b3e3ebc00c240c189f09e6e3782831c22d61232714`.

## Open items
- GUI long-run observation of toast absence belongs to the next session.
- Docker daemon was unavailable at the end; compose config was built and verified once, then runtime continued on the host gateway.
- High-level browser tool wiring remains V2/unfinished; low-level CDP extension protocol is V2 and usable.
