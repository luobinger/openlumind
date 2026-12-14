CREATE TABLE agent_progress (
 progress_id TEXT NOT NULL PRIMARY KEY,
 schedule_id TEXT REFERENCES agent_schedules(schedule_id) ON DELETE SET NULL,
 session_id TEXT REFERENCES conversation_sessions(session_id) ON DELETE CASCADE,
 root_key TEXT NOT NULL,
 generation INTEGER NOT NULL DEFAULT 0 CHECK(generation>=0),
 kind TEXT NOT NULL CHECK(kind IN ('progress','no_evidence','error','handover')),
 accepted INTEGER NOT NULL CHECK(accepted IN (0,1)),
 claimed TEXT NOT NULL,
 evidence TEXT,
 reason TEXT,
 context_summary TEXT,
 duration_ms INTEGER NOT NULL DEFAULT 0 CHECK(duration_ms>=0),
 created_ms INTEGER NOT NULL CHECK(created_ms>=0)
);
CREATE INDEX agent_progress_time ON agent_progress(created_ms DESC);
CREATE INDEX agent_progress_session ON agent_progress(session_id, created_ms DESC);
