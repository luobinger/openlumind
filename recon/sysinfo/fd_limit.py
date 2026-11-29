"""fd_limit reconstruction (mdo 0.14.30): raise RLIMIT_NOFILE at startup.

Verify: python test_fd_limit.py
"""
from __future__ import annotations
import resource


def get():
    soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    return {"soft": soft, "hard": hard}


def raise_to(target: int):
    soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    if hard != resource.RLIM_INFINITY and target > hard:
        target = hard
    if target < soft:
        target = soft  # never lower below current
    try:
        resource.setrlimit(resource.RLIMIT_NOFILE, (target, hard))
    except (ValueError, OSError):
        pass
    return get()
