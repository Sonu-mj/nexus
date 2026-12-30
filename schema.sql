CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,goal TEXT,status TEXT,layer TEXT,steps TEXT,checkpoint TEXT,result TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS memory(id TEXT PRIMARY KEY,text TEXT,tags TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS workflows(id TEXT PRIMARY KEY,name TEXT,goal TEXT,layer TEXT,steps TEXT,validated INTEGER,created_at TEXT);
CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY,task_id TEXT,action TEXT,detail TEXT,status TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS logs(id TEXT PRIMARY KEY,event TEXT,detail TEXT,created_at TEXT);
