-- 本机身份与执行记录独立于业务数据，避免恢复后误删原实例的远程备份。
CREATE TABLE IF NOT EXISTS identity (id INTEGER PRIMARY KEY, instance TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, started TEXT NOT NULL, finished TEXT,
    target TEXT NOT NULL, slot TEXT UNIQUE, status TEXT NOT NULL, stage TEXT NOT NULL,
    filename TEXT, etag TEXT, size INTEGER, removed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS jobs_target ON jobs(target, kind, removed);
