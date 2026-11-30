"""app_run reconstruction (mdo 0.14.28): quit guard while tasks are running.

Behavior (inferred from module role "app launch/exit guard"): track active task
ids; while any are active, a quit request is blocked and reported; releasing all
lets the app quit. Pure state machine.

Verify: python test_app_run.py
"""
from __future__ import annotations


class QuitGuard:
    def __init__(self):
        self._active = []

    def acquire(self, task_id):
        if task_id not in self._active:
            self._active.append(task_id)

    def release(self, task_id):
        if task_id in self._active:
            self._active.remove(task_id)

    def active_count(self):
        return len(self._active)

    def can_quit(self):
        return not self._active

    def on_quit_requested(self):
        if self._active:
            return ("block", self.active_count())
        return ("quit", 0)
