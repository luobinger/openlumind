CREATE TABLE agent_runs (
 run_id TEXT NOT NULL PRIMARY KEY,
 session_id TEXT NOT NULL REFERENCES conversation_sessions(session_id) ON DELETE CASCADE,
 root_key TEXT NOT NULL, owner TEXT NOT NULL, window_key TEXT NOT NULL, origin TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('running','cancelling','cancelled','terminal','reconcile')),
 outcome TEXT, reason TEXT,
 generation INTEGER NOT NULL CHECK(generation>0),
 change_rev INTEGER NOT NULL DEFAULT 0 CHECK(change_rev>=0),
 last_seq INTEGER NOT NULL DEFAULT 0 CHECK(last_seq>=0),
 updated_ms INTEGER NOT NULL CHECK(updated_ms>=0),
 UNIQUE(session_id,generation)
);
CREATE UNIQUE INDEX agent_live_session ON agent_runs(session_id) WHERE state IN ('running','cancelling','reconcile');
CREATE TABLE agent_events (
 run_id TEXT NOT NULL REFERENCES agent_runs ON DELETE CASCADE,
 seq INTEGER NOT NULL CHECK(seq>0), event_id TEXT NOT NULL, digest TEXT NOT NULL,
 type TEXT NOT NULL CHECK(type IN ('begin','intent','receipt','finish','cancel','abandon')),
 at_ms INTEGER NOT NULL CHECK(at_ms>=0), details_json TEXT NOT NULL,
 PRIMARY KEY(run_id,seq), UNIQUE(run_id,event_id)
);
CREATE TABLE agent_steps (
 run_id TEXT NOT NULL REFERENCES agent_runs ON DELETE CASCADE,
 step_id TEXT NOT NULL, effect TEXT NOT NULL CHECK(effect IN ('read','write','command')),
 state TEXT NOT NULL CHECK(state IN ('intent','received','unknown','abandoned')),
 start_rev INTEGER NOT NULL CHECK(start_rev>=0), end_rev INTEGER CHECK(end_rev>=start_rev),
 receipt_ref INTEGER, PRIMARY KEY(run_id,step_id),
 FOREIGN KEY(run_id,receipt_ref) REFERENCES agent_events(run_id,seq) ON DELETE CASCADE
);
CREATE INDEX agent_pending ON agent_steps(run_id,state);
CREATE INDEX agent_receipt ON agent_steps(run_id,receipt_ref);
CREATE TABLE agent_schedules (
 schedule_id TEXT NOT NULL PRIMARY KEY,
 session_id TEXT NOT NULL REFERENCES conversation_sessions(session_id) ON DELETE CASCADE,
 root_key TEXT NOT NULL, job_ref TEXT NOT NULL, generation INTEGER NOT NULL CHECK(generation>0),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 state TEXT NOT NULL CHECK(state IN ('asleep','claimed','running','paused','waiting_user')),
 next_wake_ms INTEGER CHECK(next_wake_ms>=0), owner TEXT, lease_until_ms INTEGER,
 streak INTEGER NOT NULL DEFAULT 0 CHECK(streak>=0), errors INTEGER NOT NULL DEFAULT 0 CHECK(errors>=0), last_error TEXT
);
CREATE INDEX agent_schedule_session ON agent_schedules(session_id);
CREATE TABLE agent_wakes (
 schedule_id TEXT NOT NULL REFERENCES agent_schedules ON DELETE CASCADE,
 generation INTEGER NOT NULL, due_ms INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('claimed','running','reported','failed','unknown')),
 PRIMARY KEY(schedule_id,generation,due_ms)
);
