export const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
  description TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS projects_user_idx ON projects(user_id,created_at);
CREATE TABLE IF NOT EXISTS project_files (
  project_id TEXT NOT NULL, path TEXT NOT NULL, content TEXT NOT NULL,
  updated_at TEXT NOT NULL, PRIMARY KEY(project_id,path)
);
CREATE TABLE IF NOT EXISTS runtime_apps (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT NOT NULL UNIQUE,
  sandbox_id TEXT, port INTEGER NOT NULL, process_id TEXT,
  runtime_cpu REAL NOT NULL DEFAULT 1, runtime_memory_gb REAL NOT NULL DEFAULT 1,
  public_token_hash TEXT NOT NULL UNIQUE, public_token_encrypted TEXT NOT NULL,
  preview_url TEXT, preview_token_encrypted TEXT, root_path TEXT NOT NULL,
  status TEXT NOT NULL, last_request_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS runtime_apps_status_idx ON runtime_apps(status);
CREATE INDEX IF NOT EXISTS runtime_apps_user_idx ON runtime_apps(user_id);
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE, last_used_at TEXT, created_at TEXT NOT NULL, revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS api_keys_user_idx ON api_keys(user_id);
CREATE TABLE IF NOT EXISTS build_jobs (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT NOT NULL,
  status TEXT NOT NULL, logs TEXT NOT NULL DEFAULT '', exit_code INTEGER,
  billed_seconds INTEGER NOT NULL DEFAULT 0, started_at TEXT, finished_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS build_jobs_user_idx ON build_jobs(user_id,created_at);
CREATE TABLE IF NOT EXISTS build_usage (
  user_id TEXT NOT NULL, month TEXT NOT NULL, used_seconds INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL, PRIMARY KEY(user_id,month)
);
CREATE TABLE IF NOT EXISTS subscriptions (
  user_id TEXT PRIMARY KEY, membership_id TEXT, plan_id TEXT NOT NULL,
  status TEXT NOT NULL, current_period_end TEXT, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS webhook_events (
  provider TEXT NOT NULL, event_id TEXT NOT NULL, event_type TEXT NOT NULL,
  created_at TEXT NOT NULL, PRIMARY KEY(provider,event_id)
);
CREATE TABLE IF NOT EXISTS byoc_connections (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,name TEXT NOT NULL,provider TEXT NOT NULL,host TEXT NOT NULL,ssh_port INTEGER NOT NULL,username TEXT NOT NULL,private_key_encrypted TEXT NOT NULL,host_fingerprint TEXT NOT NULL,base_path TEXT NOT NULL,app_port INTEGER NOT NULL,public_url TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS byoc_connections_user_idx ON byoc_connections(user_id);
`;