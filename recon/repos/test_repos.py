"""Behavioural tests for the repos.py port (mapping + request shape + errors)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import repos as R  # noqa: E402


def test_github_mapping_and_request_shape():
    seen = {}

    def http(url, headers):
        seen["url"] = url
        seen["headers"] = headers
        return 200, [{"full_name": "me/proj", "private": True, "default_branch": "main",
                      "html_url": "https://github.com/me/proj"}]

    out = R.list_repositories("github", "  ghp_x  ", http=http)
    assert out == [{"full_name": "me/proj", "private": True, "default_branch": "main",
                    "url": "https://github.com/me/proj"}]
    assert seen["url"] == R.GH_URL
    assert seen["headers"]["Authorization"] == "Bearer ghp_x"  # token trimmed
    assert seen["headers"]["Accept"] == "application/vnd.github+json"


def test_gitlab_private_from_visibility_and_request_shape():
    seen = {}

    def http(url, headers):
        seen["url"] = url
        seen["headers"] = headers
        return 200, [{"path_with_namespace": "grp/sub", "visibility": "private",
                      "default_branch": "dev", "web_url": "https://gitlab.com/grp/sub"},
                     {"path_with_namespace": "grp/pub", "visibility": "public",
                      "default_branch": "main", "web_url": "https://gitlab.com/grp/pub"}]

    out = R.list_repositories("gitlab", "glpat-1", http=http)
    assert out[0]["private"] is True and out[1]["private"] is False
    assert seen["url"] == R.GL_URL
    assert seen["headers"]["PRIVATE-TOKEN"] == "glpat-1"


def test_empty_token_errors():
    for t in ("", "   ", None):
        try:
            R.list_repositories("github", t, http=lambda u, h: (200, [])); raise AssertionError("must raise")
        except R.RepoError as e:
            assert "尚未连接账号" in str(e)


def test_provider_status_errors():
    try:
        R.list_repositories("github", "t", http=lambda u, h: (401, None)); raise AssertionError("must raise")
    except R.RepoError as e:
        assert "GitHub 返回 401" in str(e)
    try:
        R.list_repositories("gitlab", "t", http=lambda u, h: (403, None)); raise AssertionError("must raise")
    except R.RepoError as e:
        assert "GitLab 返回 403" in str(e)


def test_unsupported_kind():
    try:
        R.list_repositories("bitbucket", "t", http=lambda u, h: (200, [])); raise AssertionError("must raise")
    except R.RepoError as e:
        assert "不支持的代码托管平台" in str(e)


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
