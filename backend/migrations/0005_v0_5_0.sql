-- 默认空间是账号偏好，独立于成员的直接授权和角色授权。
CREATE TABLE user_default_workspaces (
    id TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL,
    user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE
);

-- 每位成员在每个空间最多选择一个项目。成员可通过角色获得权限，无需直接成员记录。
CREATE TABLE workspace_default_projects (
    id TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    UNIQUE(user_id, workspace_id)
);
CREATE INDEX ix_workspace_default_projects_project ON workspace_default_projects(project_id);

-- 默认项属于原空间，删除后恢复或转移后转回均不应重新生效。
CREATE TRIGGER clear_default_project AFTER UPDATE OF workspace_id, deleted_at ON projects
WHEN NEW.workspace_id <> OLD.workspace_id OR NEW.deleted_at IS NOT NULL
BEGIN
    DELETE FROM workspace_default_projects WHERE project_id = OLD.id;
END;
