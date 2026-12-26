-- 已初始化实例和新实例默认展示分享页品牌信息，管理员可在基本设置中关闭。
ALTER TABLE system_config ADD COLUMN share_branding_enabled BOOLEAN NOT NULL DEFAULT 1;
