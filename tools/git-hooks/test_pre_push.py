import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


HOOKS = Path(__file__).resolve().parent
MAIN = "refs/heads/main"
DEV = "refs/heads/dev"


class PrePushTests(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory(prefix="openlumind push ")
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name).resolve()
        self.repo = self.root / "checkout"
        self.remote = self.root / "target.git"
        self.env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        self.env.update(
            GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_ALLOW_PROTOCOL="file",
            GIT_AUTHOR_NAME="Test", GIT_COMMITTER_NAME="Test",
            GIT_AUTHOR_EMAIL="test@example.org", GIT_COMMITTER_EMAIL="test@example.org",
        )
        self.git("init", "--template=", "-b", "feature", self.repo, cwd=self.root)
        self.git("init", "--template=", "--bare", self.remote)
        self.git("remote", "add", "origin", self.remote)
        self.base = self.commit("base")
        self.git("push", "origin", f"{self.base}:{MAIN}")
        self.feature = self.commit("feature", self.base)
        self.git("update-ref", "refs/heads/feature", self.feature)
        self.dev = self.commit("accepted", self.base)
        self.git("update-ref", DEV, self.dev)
        self.snapshot = self.commit("accepted", self.base, message="snapshot")
        self.hooks = self.repo / ".git" / "hooks"
        self.hooks.mkdir(exist_ok=True)
        self.hook = self.hooks / "pre-push"

    def command(self, *args, cwd=None, data=None, check=True):
        result = subprocess.run(args, cwd=cwd or self.repo, env=self.env, input=data,
                                text=True, capture_output=True, timeout=30)
        if check:
            self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def git(self, *args, **kwargs):
        return self.command("git", *args, **kwargs).stdout.strip()

    def commit(self, contents, *parents, message="change"):
        blob = self.git("hash-object", "-w", "--stdin", data=contents)
        tree = self.git("mktree", data=f"100644 blob {blob}\tREADME.md\n")
        parent_args = [arg for parent in parents for arg in ("-p", parent)]
        return self.git("commit-tree", tree, *parent_args, "-m", message)

    def enable(self, cwd=None):
        self.command(sys.executable, HOOKS / "install.py", cwd=cwd)
        self.git("push", "origin", f"{DEV}:{DEV}")
        self.assertEqual(self.git("rev-parse", DEV, cwd=self.remote), self.dev)

    def rejected(self, reason, *specs, cwd=None, destination="origin", remote=None):
        before = self.git("for-each-ref", cwd=remote or self.remote)
        result = self.command("git", "push", destination, *specs, cwd=cwd, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("[OpenLumind pre-push]", result.stderr)
        self.assertIn(reason, result.stderr)
        self.assertEqual(self.git("for-each-ref", cwd=remote or self.remote), before)

    def test_existing_and_future_worktrees_share_standalone_hook(self):
        existing = self.root / "existing"
        future = self.root / "future"
        self.git("worktree", "add", "--detach", existing)
        self.enable(cwd=existing)
        self.git("worktree", "add", "--detach", future)
        for checkout in (self.repo, existing, future):
            self.rejected("完整树", f"HEAD:{MAIN}", cwd=checkout)
        self.git("push", "origin", f"{self.snapshot}:{MAIN}", cwd=future)
        self.assertEqual(self.git("rev-parse", MAIN, cwd=self.remote), self.snapshot)

    def test_install_is_idempotent_and_preserves_other_hooks(self):
        for name in ("post-checkout", "post-commit"):
            (self.hooks / name).write_bytes(b"#!/bin/sh\nexit 0\n")
            (self.hooks / name).chmod(0o755)
        self.enable()
        self.command(sys.executable, HOOKS / "install.py")
        self.assertTrue(os.access(self.hook, os.X_OK))
        self.assertFalse(self.hook.is_symlink())
        self.assertEqual(self.hook.read_bytes(), (HOOKS / "pre-push").read_bytes())
        for name in ("post-checkout", "post-commit"):
            self.assertEqual((self.hooks / name).read_bytes(), b"#!/bin/sh\nexit 0\n")
            self.assertTrue(os.access(self.hooks / name, os.X_OK))
        self.assertEqual(self.command("git", "config", "--get", "core.hooksPath", check=False).returncode, 1)

    def test_install_refuses_foreign_file_and_symlink(self):
        self.hook.write_bytes(b"other hook")
        self.assertNotEqual(self.command(sys.executable, HOOKS / "install.py", check=False).returncode, 0)
        self.assertEqual(self.hook.read_bytes(), b"other hook")
        saved = self.hook.rename(self.hooks / "previous")
        self.hook.symlink_to(saved)
        self.assertNotEqual(self.command(sys.executable, HOOKS / "install.py", check=False).returncode, 0)
        self.assertTrue(self.hook.is_symlink())
        self.assertEqual(saved.read_bytes(), b"other hook")

    def test_custom_hooks_path_is_preserved(self):
        alternate = self.root / "custom hooks"
        self.git("config", "core.hooksPath", alternate)
        result = self.command(sys.executable, HOOKS / "install.py", check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.git("config", "--get", "core.hooksPath"), str(alternate))
        self.assertFalse(self.hook.exists())
        self.assertFalse(alternate.exists())

    def test_ordinary_refs_and_tag_named_main(self):
        self.enable()
        self.git("push", "origin", "HEAD:refs/heads/topic", "HEAD:refs/tags/main")
        self.assertEqual(self.git("rev-parse", "refs/tags/main", cwd=self.remote), self.feature)
        self.git("push", "origin", ":refs/heads/topic", ":refs/tags/main")
        self.assertEqual(self.git("rev-parse", MAIN, cwd=self.remote), self.base)

    def test_explicit_sources_and_deletion(self):
        self.enable()
        self.rejected("完整树", f"refs/heads/feature:{MAIN}")
        self.rejected("完整树", f"{self.feature}:{MAIN}", destination=str(self.remote))
        self.rejected("独立快照", f"{DEV}:{MAIN}")
        self.rejected("禁止删除", f":{MAIN}")

    def test_rejects_extra_history_and_merges_even_with_correct_tree(self):
        self.enable()
        for parents in [(self.feature,), (self.base, self.feature)]:
            commit = self.commit("accepted", *parents)
            self.rejected("单亲快照", f"{commit}:{MAIN}")

    def test_feature_already_in_dev_with_same_tree_needs_separate_snapshot(self):
        self.enable()
        merged = self.commit("feature", self.dev, self.feature)
        self.git("push", "origin", f"{merged}:{DEV}")
        self.rejected("独立快照", f"HEAD:{MAIN}")
        snapshot = self.commit("feature", self.base, message="publish")
        self.git("push", "origin", f"{snapshot}:{MAIN}")
        self.assertEqual(self.git("rev-parse", MAIN, cwd=self.remote), snapshot)

    def test_rejects_batch_even_when_snapshot_matches_previous_dev(self):
        self.enable()
        newer = self.commit("next", self.dev)
        self.rejected("分两次", f"{self.snapshot}:{MAIN}", f"{newer}:{DEV}", "HEAD:refs/tags/release")
        self.rejected("分两次", f":{DEV}", f"{self.snapshot}:{MAIN}")
        self.git("push", "origin", f"{self.snapshot}:{MAIN}", f"{self.snapshot}:refs/tags/release")
        self.assertEqual(self.git("rev-parse", MAIN, cwd=self.remote), self.snapshot)

    def test_ignores_stale_tracking_refs(self):
        self.enable()
        self.git("update-ref", "refs/remotes/origin/dev", self.feature)
        self.git("update-ref", "refs/remotes/origin/main", self.dev)
        self.rejected("完整树", f"{self.feature}:{MAIN}")
        self.git("push", "origin", f"{self.snapshot}:{MAIN}")
        self.assertEqual(self.git("rev-parse", MAIN, cwd=self.remote), self.snapshot)

    def test_uses_actual_push_url(self):
        self.enable()
        other = self.root / "push only.git"
        self.git("clone", "--bare", self.remote, other)
        newer = self.commit("next", self.dev)
        self.git("push", other, f"{newer}:{DEV}")
        self.git("remote", "set-url", "--push", "origin", other)
        self.rejected("完整树", f"{self.snapshot}:{MAIN}", remote=other)
        release = self.commit("next", self.base)
        self.git("push", "origin", f"{release}:{MAIN}")
        self.assertEqual(self.git("rev-parse", MAIN, cwd=other), release)
        self.assertEqual(self.git("rev-parse", MAIN, cwd=self.remote), self.base)

    def test_missing_remote_branch_or_local_object_fails_closed(self):
        self.command(sys.executable, HOOKS / "install.py")
        self.rejected("必须已有", f"{self.snapshot}:{MAIN}")
        empty = self.root / "empty.git"
        self.git("init", "--bare", empty)
        self.rejected("创建 main", f"{self.snapshot}:{MAIN}", destination=str(empty), remote=empty)
        self.enable()
        unseen = self.git("commit-tree", f"{DEV}^{{tree}}", "-p", self.dev, "-m", "new", cwd=self.remote)
        self.git("update-ref", DEV, unseen, self.dev, cwd=self.remote)
        self.rejected("无法核验", f"{self.snapshot}:{MAIN}")

    def test_non_fast_forward_stale_advertisement_and_lookup_error(self):
        self.enable()
        unrelated = self.commit("accepted")
        cases = [
            (unrelated, self.base, self.remote, "单亲快照"),
            (self.snapshot, self.feature, self.remote, "main 已变化"),
            (self.snapshot, self.base, self.root / "private-marker", "无法核验"),
        ]
        for new, old, destination, reason in cases:
            record = f"HEAD {new} {MAIN} {old}\n"
            result = self.command(self.hook, "origin", destination, data=record, check=False)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(reason, result.stderr)
            self.assertNotIn("private-marker", result.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
