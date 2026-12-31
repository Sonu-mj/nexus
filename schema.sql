CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,goal TEXT,status TEXT,layer TEXT,steps TEXT,checkpoint TEXT,result TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS memory(id TEXT PRIMARY KEY,text TEXT,tags TEXT,created_at TEXT,enabled INTEGER,updated_at TEXT);
CREATE TABLE IF NOT EXISTS workflows(id TEXT PRIMARY KEY,name TEXT,goal TEXT,layer TEXT,steps TEXT,validated INTEGER,created_at TEXT);
CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY,task_id TEXT,action TEXT,detail TEXT,status TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS logs(id TEXT PRIMARY KEY,event TEXT,detail TEXT,created_at TEXT);

-- Durable router usage (optional D1 binding env.DB in wrangler.toml)
CREATE TABLE IF NOT EXISTS provider_usage (
  provider TEXT NOT NULL, model TEXT NOT NULL,
  requests INTEGER DEFAULT 0, success INTEGER DEFAULT 0, errors INTEGER DEFAULT 0,
  rate_limited INTEGER DEFAULT 0, tokens_est INTEGER DEFAULT 0,
  total_latency_ms INTEGER DEFAULT 0, last_error TEXT,
  cooldown_until INTEGER DEFAULT 0, updated_at TEXT,
  PRIMARY KEY (provider, model)
);

-- Autonomous agent persistence (conversations, messages, task checkpoints)
CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY,title TEXT,created_at TEXT,updated_at TEXT);
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,conversation_id TEXT,role TEXT,content TEXT,provider TEXT,model TEXT,created_at TEXT);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id,created_at);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status,created_at);
CREATE INDEX IF NOT EXISTS idx_memory_created ON memory(created_at);

-- Software engineering module + demo app
CREATE TABLE IF NOT EXISTS dev_projects(id TEXT PRIMARY KEY,name TEXT,description TEXT,stack TEXT,repo TEXT,status TEXT,created_at TEXT,updated_at TEXT);
CREATE TABLE IF NOT EXISTS dev_files(id TEXT PRIMARY KEY,project_id TEXT,path TEXT,content TEXT,version INTEGER,updated_at TEXT,UNIQUE(project_id,path));
CREATE TABLE IF NOT EXISTS dev_versions(id TEXT PRIMARY KEY,project_id TEXT,path TEXT,content TEXT,version INTEGER,note TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS dev_runs(id TEXT PRIMARY KEY,project_id TEXT,kind TEXT,status TEXT,detail TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS demo_items(id TEXT PRIMARY KEY,title TEXT,done INTEGER,created_at TEXT);

-- Continuous Improvement Engine
CREATE TABLE IF NOT EXISTS experience(id TEXT PRIMARY KEY,kind TEXT,task TEXT,detail TEXT,error TEXT,strategy TEXT,provider TEXT,model TEXT,task_type TEXT,latency_ms INTEGER,tokens_est INTEGER,verified INTEGER,created_at TEXT);
CREATE TABLE IF NOT EXISTS model_benchmarks(id TEXT PRIMARY KEY,provider TEXT,model TEXT,task_type TEXT,dimension TEXT,score REAL,ok INTEGER,latency_ms INTEGER,tokens_est INTEGER,verified INTEGER,created_at TEXT);
CREATE TABLE IF NOT EXISTS improvement_proposals(id TEXT PRIMARY KEY,title TEXT,detail TEXT,branch TEXT,security_sensitive INTEGER,status TEXT,regression TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS improvement_reports(id TEXT PRIMARY KEY,report_date TEXT,body TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS provider_discoveries(id TEXT PRIMARY KEY,provider TEXT,model TEXT,status TEXT,evidence TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS deployment_versions(id TEXT PRIMARY KEY,version TEXT,note TEXT,status TEXT,created_at TEXT);
CREATE INDEX IF NOT EXISTS idx_experience_kind ON experience(kind,created_at);
CREATE INDEX IF NOT EXISTS idx_bench_model ON model_benchmarks(provider,model,task_type);

-- Adaptive learning: five systems (preference/correction/experience/approval/performance)
CREATE TABLE IF NOT EXISTS learning_entries(id TEXT PRIMARY KEY,system TEXT,key TEXT,learned TEXT,evidence TEXT,confidence REAL,context TEXT,source TEXT,risk TEXT,scope TEXT,scope_detail TEXT,decision TEXT,one_time INTEGER,mistake TEXT,status TEXT,applied_count INTEGER,success_count INTEGER,failure_count INTEGER,consumed_at TEXT,expires_at TEXT,created_at TEXT,updated_at TEXT);
CREATE INDEX IF NOT EXISTS idx_learning_system ON learning_entries(system,status,updated_at);

-- Storage Intelligence: registry is METADATA ONLY (never content/credentials)
CREATE TABLE IF NOT EXISTS storage_registry(id TEXT PRIMARY KEY,name TEXT,size_bytes INTEGER,type TEXT,project TEXT,importance TEXT,location TEXT,content_hash TEXT,retention TEXT,backup_status TEXT,sensitivity TEXT,status TEXT,notes TEXT,created_at TEXT,last_accessed_at TEXT,updated_at TEXT,storage_class TEXT,account_id TEXT,compressed_bytes INTEGER);
CREATE INDEX IF NOT EXISTS idx_storage_hash ON storage_registry(content_hash,status);
CREATE INDEX IF NOT EXISTS idx_storage_loc ON storage_registry(location,status);
CREATE TABLE IF NOT EXISTS storage_accounts(id TEXT PRIMARY KEY,provider TEXT,label TEXT,authorized INTEGER,quota_bytes INTEGER,used_bytes INTEGER,status TEXT,created_at TEXT,updated_at TEXT,verified_available_bytes INTEGER,verified_at TEXT);

-- Intelligent File Organization: central index + project continuity + versions
CREATE TABLE IF NOT EXISTS file_projects(id TEXT PRIMARY KEY,name TEXT,objective TEXT,progress TEXT,next_steps TEXT,status TEXT,created_at TEXT,updated_at TEXT);
CREATE TABLE IF NOT EXISTS file_index(id TEXT PRIMARY KEY,name TEXT,logical_path TEXT,location TEXT,account_id TEXT,project TEXT,category TEXT,purpose TEXT,type TEXT,size_bytes INTEGER,content_hash TEXT,tags TEXT,version INTEGER,retention TEXT,storage_class TEXT,importance TEXT,task_id TEXT,status TEXT,content_text TEXT,created_at TEXT,updated_at TEXT,last_accessed_at TEXT);
CREATE INDEX IF NOT EXISTS idx_file_project ON file_index(project,category,status);
CREATE INDEX IF NOT EXISTS idx_file_hash ON file_index(content_hash,status);
CREATE TABLE IF NOT EXISTS file_versions(id TEXT PRIMARY KEY,file_id TEXT,version INTEGER,content_hash TEXT,size_bytes INTEGER,content_text TEXT,note TEXT,created_at TEXT);

CREATE TABLE IF NOT EXISTS backup_records(id TEXT PRIMARY KEY,drive_file_id TEXT,checksum TEXT,size_bytes INTEGER,tables TEXT,status TEXT,created_at TEXT);

CREATE TABLE IF NOT EXISTS admin_sessions(id TEXT PRIMARY KEY,token_hash TEXT UNIQUE,label TEXT,created_at TEXT,expires_at TEXT,last_seen_at TEXT,revoked_at TEXT,ua_hash TEXT);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_hash ON admin_sessions(token_hash);
