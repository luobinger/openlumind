import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gap_v2batch as G

def test_github():
    assert G.repo_slug("git@github.com:foo/bar.git") == "foo/bar"
    assert G.repo_slug("https://github.com/foo/bar") == "foo/bar"
    assert G.github_event_kind("workflow_run") == "ci"
    assert G.github_event_kind("??") == "unknown"

def test_mail():
    assert G.normalize_addr("A <A@Example.COM>") == "a@example.com"
    p = G.mail_plan("friend@example.com", "hi", ["me@example.com"])
    assert p["ok"] and p["send"] is False
    p = G.mail_plan("me@example.com", "hi", ["me@example.com"])
    assert p["send"] is True
    assert G.mail_plan("bad", "x", [])["ok"] is False

def test_pay_wallet():
    assert G.payment_plan(10, "cny")["local"] is True
    w = G.wallet_address("0x" + "a" * 40, "evm")
    assert w["valid"] is True
    assert G.wallet_address("0x123", "evm")["valid"] is False

def test_mcp_and_skills():
    s = G.normalize_mcp_server("fs", "npx", ["-y", "srv"], {"A": "1"})
    assert s["id"].startswith("mcp:") and s["args"][0] == "-y"
    assert G.skill_key("My Skill!") == "skill:my-skill"
    assert G.validate_skill("x", "short")["ok"] is False

def test_dialect():
    assert G.mode_for("ask") == "chat"
    assert G.message_shape("chat")["write"] is False
    assert G.message_shape("plan")["write"] is False
    assert G.message_shape("agent")["write"] is True

def test_debug_game_lsp_watcher():
    assert G.dap_config("lldb", "a.out")["request"] == "launch"
    assert "project.godot" in G.game_scaffold_plan("godot")["files"]
    assert G.lsp_for("Python") == "pyright"
    assert G.watch_paths(["a/../b", "b", ""]) == ["b"]

def test_git_login_lsp():
    r = G.parse_remote("git@github.com:foo/bar.git")
    assert r["slug"] == "foo/bar" and r["host"] == "github.com"
    assert G.login_key("s", "a").startswith("login:")
    assert G.install_plan("python")["server"] == "pyright"

def test_oauth_media_mid():
    a = G.oauth_state("c", "http://x")
    b = G.oauth_state("c", "http://y")
    assert a != b and len(a) == 24
    assert G.media_kind(".PNG") == "image" and G.media_kind("mp4") == "video"
    assert G.sanitize_context("  a \n  b  ") == "a b"

def test_mobile_music_window():
    assert G.device_kind("0" * 36) == "simulator"
    assert G.device_kind("serial-1") == "device"
    assert G.album_query(999)["limit"] == 200
    assert G.helper_push("x")["bytes"] == 1
    assert G.ios_target("simulator", "u")["target"] == "simulator"
    assert G.now_playing("t", "a")["status"] == "playing"
    w = G.window_config("", 10, 99999)
    assert w["width"] == 320 and w["height"] == 4096

def test_office_ssh_web():
    assert G.addin_manifest("a", "https://x")["scheme"] == "https"
    assert G.preview_ext("docx") == "preview"
    assert any(a.startswith("--print-to-pdf=") for a in G.deck_pdf_args("a.html", "a.pdf"))
    t = G.ssh_target("user@host:2222")
    assert t["user"] == "user" and t["port"] == 2222
    assert G.normalize_wire("Anthropic") == "anthropic"
    assert G.local_port(0) == 8787
    assert G.snapshot_path("").endswith("openlumind-snapshot.png")

if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
