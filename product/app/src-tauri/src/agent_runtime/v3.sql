ALTER TABLE agent_runs ADD COLUMN goal_rev INTEGER NOT NULL DEFAULT 1 CHECK(goal_rev>=1);
CREATE TABLE agent_tasks (
 run_id TEXT NOT NULL REFERENCES agent_runs(run_id) ON DELETE CASCADE,
 task_id TEXT NOT NULL,
 goal_rev INTEGER NOT NULL DEFAULT 1 CHECK(goal_rev>=1),
 baseline_rev INTEGER NOT NULL DEFAULT 0 CHECK(baseline_rev>=0),
 work_state TEXT NOT NULL CHECK(work_state IN ('open','verifying','done','blocked','cancelled','reconcile')),
 verdict TEXT NOT NULL CHECK(verdict IN ('pending','pass','fail','stale','unknown','unavailable')),
 reason TEXT,
 updated_ms INTEGER NOT NULL CHECK(updated_ms>=0),
 PRIMARY KEY(run_id, task_id)
);
CREATE INDEX agent_tasks_state ON agent_tasks(run_id, work_state);
CREATE TABLE agent_checks (
 run_id TEXT NOT NULL,
 task_id TEXT NOT NULL,
 goal_rev INTEGER NOT NULL DEFAULT 1 CHECK(goal_rev>=1),
 check_id TEXT NOT NULL,
 kind TEXT NOT NULL,
 subject_key TEXT NOT NULL,
 required INTEGER NOT NULL DEFAULT 1 CHECK(required IN (0,1)),
 expected_json TEXT NOT NULL DEFAULT '{}',
 updated_ms INTEGER NOT NULL CHECK(updated_ms>=0),
 PRIMARY KEY(run_id, task_id, goal_rev, check_id),
 FOREIGN KEY(run_id, task_id) REFERENCES agent_tasks(run_id, task_id) ON DELETE CASCADE
);
CREATE TABLE agent_evidence (
 run_id TEXT NOT NULL,
 evidence_id TEXT NOT NULL,
 task_id TEXT NOT NULL,
 goal_rev INTEGER NOT NULL DEFAULT 1 CHECK(goal_rev>=1),
 check_id TEXT NOT NULL,
 step_id TEXT,
 change_rev INTEGER NOT NULL DEFAULT 0 CHECK(change_rev>=0),
 snapshot_key TEXT NOT NULL DEFAULT '',
 verdict TEXT NOT NULL CHECK(verdict IN ('pass','fail','stale','unknown','unavailable')),
 facts_json TEXT NOT NULL DEFAULT '{}',
 captured_ms INTEGER NOT NULL CHECK(captured_ms>=0),
 PRIMARY KEY(run_id, evidence_id),
 FOREIGN KEY(run_id, task_id, goal_rev, check_id) REFERENCES agent_checks(run_id, task_id, goal_rev, check_id) ON DELETE CASCADE
);
CREATE INDEX agent_evidence_lookup ON agent_evidence(run_id, task_id, change_rev, check_id, captured_ms);
