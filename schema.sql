CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,goal TEXT,status TEXT,layer TEXT,steps TEXT,checkpoint TEXT,result TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS memory(id TEXT PRIMARY KEY,text TEXT,tags TEXT,created_at TEXT,enabled INTEGER,updated_at TEXT);
CREATE TABLE IF NOT EXISTS workflows(id TEXT PRIMARY KEY,name TEXT,goal TEXT,layer TEXT,steps TEXT,validated INTEGER,created_at TEXT);
CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY,task_id TEXT,action TEXT,detail TEXT,status TEXT,created_at TEXT,detail_hash TEXT,expires_at TEXT,workflow_instance_id TEXT,decided_at TEXT);
CREATE TABLE IF NOT EXISTS orchestration_state(id INTEGER PRIMARY KEY,stopped INTEGER,updated_at TEXT);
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

-- Phase 2: 3-tier personal memory + perfection loop support
CREATE TABLE IF NOT EXISTS owner_profile(id INTEGER PRIMARY KEY,identity TEXT,priorities TEXT,style_rules TEXT,heuristics TEXT,non_negotiables TEXT,updated_at TEXT);
CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(source_type UNINDEXED,source_id UNINDEXED,text,tags);
CREATE TABLE IF NOT EXISTS entities(id TEXT PRIMARY KEY,type TEXT,name TEXT,aliases TEXT,state TEXT,constraints TEXT,status TEXT,created_at TEXT,updated_at TEXT);
CREATE INDEX IF NOT EXISTS idx_entities_status ON entities(status,type);
CREATE TABLE IF NOT EXISTS entity_links(id TEXT PRIMARY KEY,entity_id TEXT,target_type TEXT,target_id TEXT,relation TEXT,created_at TEXT,UNIQUE(entity_id,target_type,target_id,relation));
CREATE TABLE IF NOT EXISTS memory_proposals(id TEXT PRIMARY KEY,text TEXT,source TEXT,confidence REAL,hash TEXT UNIQUE,status TEXT,created_at TEXT,decided_at TEXT);
CREATE INDEX IF NOT EXISTS idx_proposals_status ON memory_proposals(status,created_at);
CREATE TABLE IF NOT EXISTS ai_usage(day TEXT PRIMARY KEY,neurons_est REAL,embedding_calls INTEGER,input_tokens_est INTEGER,updated_at TEXT);
-- embedding columns (quantized int8 base64, @cf/baai/bge-small-en-v1.5):
-- ALTER TABLE memory ADD COLUMN embedding TEXT; embedding_model; embedding_hash
-- ALTER TABLE learning_entries ADD COLUMN embedding TEXT; embedding_model; embedding_hash

-- Phase 4: declarative playbooks + NEXUS-created Google Docs tracking
CREATE TABLE IF NOT EXISTS playbooks(id TEXT PRIMARY KEY,name TEXT,origin TEXT,description TEXT,steps TEXT,created_at TEXT,updated_at TEXT);
CREATE TABLE IF NOT EXISTS google_docs(id TEXT PRIMARY KEY,title TEXT,created_at TEXT);

-- Drive-first encrypted chat storage (DRIVE_CHAT_STORAGE.md): D1 is the
-- hot cache, Drive holds immutable encrypted revision bundles. Columns
-- are added by tolerant ALTERs in worker ensureSchema on existing DBs.
-- ALTER TABLE conversations ADD COLUMN revision INTEGER;
-- ALTER TABLE conversations ADD COLUMN sync_status TEXT;
-- ALTER TABLE conversations ADD COLUMN drive_file_id TEXT;
-- ALTER TABLE conversations ADD COLUMN drive_checksum TEXT;
-- ALTER TABLE conversations ADD COLUMN drive_revision INTEGER;
-- ALTER TABLE conversations ADD COLUMN synced_at TEXT;
-- ALTER TABLE conversations ADD COLUMN last_active_at TEXT;
-- ALTER TABLE conversations ADD COLUMN hot_pruned_at TEXT;
-- ALTER TABLE conversations ADD COLUMN deleted_at TEXT;
CREATE TABLE IF NOT EXISTS chat_drive_manifest(id INTEGER PRIMARY KEY,file_id TEXT,checksum TEXT,revision INTEGER,updated_at TEXT);
CREATE TABLE IF NOT EXISTS drive_queue(id TEXT PRIMARY KEY,op TEXT,payload TEXT,status TEXT,attempts INTEGER,last_error TEXT,next_retry_at TEXT,dedupe_key TEXT UNIQUE,created_at TEXT,updated_at TEXT);

-- Android companion: hash-only single-use pairing codes + live policy.
-- Device tokens live hashed in devices (kind='android-companion').
CREATE TABLE IF NOT EXISTS android_pair_codes(id TEXT PRIMARY KEY,code_hash TEXT,attempts INTEGER,expires_at TEXT,consumed_at TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS android_policy(id INTEGER PRIMARY KEY,config TEXT,updated_at TEXT);
