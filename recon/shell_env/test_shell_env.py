import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shell_env as S

def table(pairs): return {k.upper(): v for k, v in pairs}

def test_merge_path_dedupes_case_insensitively():
    assert S.merge_path(r"C:\a;C:\b", r"C:\B;C:\c") == r"C:\a;C:\b;C:\c"
    assert S.merge_path(r"C:\a\\", r"C:\a") == r"C:\a"
    assert S.merge_path(r";C:\a;;", "") == r"C:\a"

def test_expand_percent_leaves_undefined():
    t = table([("SYSTEMROOT", r"C:\Windows")])
    assert S.expand_percent(r"%SystemRoot%\system32", t) == r"C:\Windows\system32"
    assert S.expand_percent("%systemroot%", t) == r"C:\Windows"
    assert S.expand_percent(r"%NOPE%\x", t) == r"%NOPE%\x"
    assert S.expand_percent("50% done", t) == "50% done"

def test_merge_env_user_override_path_merge():
    base = table([("SYSTEMROOT", r"C:\Windows")])
    sysv = [("Path", r"%SystemRoot%\system32"), ("FOO", "sys")]
    usr = [("Path", r"C:\Users\m\bin"), ("FOO", "user")]
    out = dict(S.merge_env(sysv, usr, base))
    assert out["FOO"] == "user"
    assert out["PATH"] == r"C:\Windows\system32;C:\Users\m\bin"

def test_windows_apps_stub():
    assert S.is_windows_apps_stub(r"C:\Users\m\AppData\Local\Microsoft\WindowsApps\bash.exe")
    assert S.is_windows_apps_stub("C:/Users/m/AppData/Local/Microsoft/WindowsApps/bash.exe")
    assert not S.is_windows_apps_stub(r"C:\Program Files\Git\bin\bash.exe")

def test_pick_shell_skips_stubs_and_dead():
    cands = [r"C:\Users\m\AppData\Local\Microsoft\WindowsApps\bash.exe",
             r"C:\Program Files\Git\bin\bash.exe",
             r"C:\Program Files (x86)\Git\bin\bash.exe"]
    assert S.pick_shell(cands, lambda c: True) == r"C:\Program Files\Git\bin\bash.exe"
    assert S.pick_shell(cands, lambda c: "(x86)" in c) == r"C:\Program Files (x86)\Git\bin\bash.exe"
    assert S.pick_shell(cands, lambda c: False) is None

def test_shell_label():
    assert S.shell_label("/bin/zsh") == "zsh"
    assert S.shell_label(r"C:\Program Files\Git\bin\bash.exe") == "bash"
    assert S.shell_label(r"C:\WINDOWS\system32\cmd.exe") == "cmd"

def test_msys_shims_only_for_windows_bash():
    assert S.posix_shim_env("posix", "/bin/zsh") == []
    assert S.posix_shim_env("cmd", r"C:\WINDOWS\system32\cmd.exe") == []
    shims = S.posix_shim_env("posix", r"C:\Program Files\Git\bin\bash.exe")
    assert [k for k, _ in shims] == ["MSYS_NO_PATHCONV", "MSYS2_ARG_CONV_EXCL", "MSYSTEM"]
    assert shims[2][1] == ""

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
