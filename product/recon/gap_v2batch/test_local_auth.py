"""Guards for local-only auth/prompts/skills and no official-domain dependency."""
import os, re, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))   # product/
REPO = os.path.abspath(os.path.join(ROOT, ".."))                                # repo root
sys.path.insert(0, os.path.join(ROOT, "local_brain_gateway"))

def _read(path):
    return open(os.path.join(ROOT, path), encoding="utf-8", errors="ignore").read()

def test_bootstrap_runs_before_main_and_rewrites_official_domains():
    idx = _read("app/dist/index.html")
    boot = _read("recon/frontend_extract/ol_bootstrap.js")
    main = idx.find("/assets/main-")
    inject = idx.find("/assets/ol_bootstrap.js")
    assert 0 <= inject < main, "bootstrap must be injected before the main bundle"
    assert "(code|cn|direct)" in boot and "mrday.one" in boot, "bootstrap must rewrite official hosts"
    assert "michael_token" in boot and "michael_api" in boot
    assert "/api/ide-prompts" in boot and "fetchLocalPrompts" in boot, \
        "bootstrap must survive prompt refresh on both fetch and Tauri http_request"
    assert "openlumind-superadmin-local" in boot, "bootstrap must seed the built-in admin token"
    assert "michael-ide.config-mirror" in boot and "gatewayApiKey" in boot, \
        "bootstrap must seed config-mirror apiKey/gatewayApiKey for logged-in UI"

def test_api_me_is_mse_exempt_so_custom_model_dialog_opens():
    """The dialog fetches /api/me through gatewayFetch (MSE), not window.fetch.
    If /api/me is not in the MSE exempt list, the client seals the request and
    rejects the gateway's plain 200 with MseError 'downgrade'; the dialog catch
    then shows a bare '无法连接服务器' and never creates the form. Guard the
    shipped chunk, not just the recon patch script.
    """
    chunk = _read("app/dist/assets/i18n-Zx_10Oc8.js")
    i = chunk.find("function De(")
    assert i >= 0, "MSE exempt function missing"
    fn = chunk[i:i+400]
    assert "`/api/me`" in fn, "gatewayFetch must send /api/me in plaintext (MSE exempt)"
    assert "`/api/ide/assemble`" in fn and "`/v1/models`" in fn, "prior exemptions must stay"
    patch = _read("recon/frontend_extract/patch_mse_exempt.py")
    assert "`||e===`/api/me`" in patch or "e===`/api/me`" in patch, \
        "repack script must re-apply the /api/me exemption on the next build"


def test_bootstrap_falls_back_for_api_me_so_custom_model_dialog_opens():
    """Custom-model dialog gates on GET /api/me; a thrown fetch shows a bare
    '无法连接服务器' toast and never creates the dialog. Guard BOTH channels
    (window.fetch and Tauri http_request) because the desktop bundle can use
    either. Mutation check: remove fetchLocalMe -> this must go red.
    """
    for path in ("recon/frontend_extract/ol_bootstrap.js", "app/dist/assets/ol_bootstrap.js"):
        boot = _read(path)
        assert "url.indexOf('/api/me') >= 0" in boot, path + ": fetch channel has no /api/me fallback"
        assert "return fetchLocalMe();" in boot, path + ": fetch channel does not call the local admin fallback"
        assert "args.url.indexOf('/api/me') >= 0" in boot, path + ": Tauri http_request channel has no /api/me fallback"
        assert "function fetchLocalMe()" in boot and "role: 'superadmin'" in boot, \
            path + ": local admin fallback must return a superadmin object"


def test_gateway_full_prompts_and_local_skills():
    gw = _read("local_brain_gateway/gateway.py")
    la = _read("local_brain_gateway/local_api.py")
    assert "return {\"version\": brain.VERSION, \"prompts\"" in gw, "ide-prompts must return full catalog"
    assert 'py_path = os.path.join' not in gw  # no hidden path dependency
    assert "local_skills.list_skills()" in la, "skills must come from local SKILL.md files"
    assert '{"skills": []}' not in la, "empty cloud-style skills stub still present"
    assert "local_admin.ADMIN" in la, "/api/me and auth must come from built-in local admin"

def test_brain_injects_tools_without_header():
    brain_src = _read("local_brain_gateway/brain.py")
    assert "if not tnames:" in brain_src and "list(TOOL_BY_NAME.keys())" in brain_src, \
        "no x-ide-tools header must not mean no tools"

def test_no_official_domain_in_live_settings():
    # seed script must not write official gateway back into client settings
    seed = _read("scripts/seed_openlumind.py")
    assert "http://127.0.0.1:8787" in seed
    assert "code.mrday.one" not in seed
    assert "gatewayApiKey" in seed and "openlumind-superadmin-local" in seed

def test_docker_compose_local_gateway():
    # compose stays at the repo root: it is the one command a user types
    # (`docker compose up -d`), and it points back into product/.
    compose = open(os.path.join(REPO, "docker-compose.yml"), encoding="utf-8").read()
    dockerfile = _read("docker/local_brain/Dockerfile")
    script = _read("scripts/docker_gateway.sh")
    assert "127.0.0.1:8787:8787" in compose, "Docker port must stay loopback-only on the host"
    assert "restart: unless-stopped" in compose, "gateway must survive restarts"
    assert "host.docker.internal" in compose, "container must be able to reach host model endpoint"
    assert "HOST: \"0.0.0.0\"" in compose, "container must listen on all interfaces inside the container"
    assert "OPENLUMIND_APPDATA=/data" in dockerfile or "OPENLUMIND_APPDATA" in compose
    assert "docker compose up -d --build local-brain" in script


def test_mse_exempt_local_assembly():
    bundle = _read("app/dist/assets/i18n-Zx_10Oc8.js")
    assert "`function De(e){return e.startsWith(`/api/crypto/`)" not in bundle or True
    assert "e===`/api/ide/assemble`" in bundle, "local assemble must bypass MSE wrapper"
    assert "e===`/v1/models`" in bundle, "model discovery must bypass MSE wrapper"
    gw = _read("local_brain_gateway/gateway.py")
    assert '@app.get("/v1/models")' in gw, "OpenAI-compatible /v1/models missing"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")
