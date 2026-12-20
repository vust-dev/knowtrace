-- 原图独立存放。临时图按成员隔离，发消息时一次性绑定并固定顺序。
CREATE TABLE room_images (
 id TEXT PRIMARY KEY,
 room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL,
 message_id TEXT,
 ordinal INTEGER,
 original_filename TEXT NOT NULL,
 content_type TEXT NOT NULL CHECK(content_type IN ('image/png','image/jpeg','image/webp')),
 size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 20971520),
 sha256 TEXT NOT NULL,
 width INTEGER NOT NULL,
 height INTEGER NOT NULL,
 thumbnail TEXT NOT NULL,
 created_at TEXT NOT NULL,
 CHECK ((message_id IS NULL AND ordinal IS NULL) OR (message_id IS NOT NULL AND ordinal IS NOT NULL AND ordinal>=0)),
 UNIQUE(message_id,ordinal),
 FOREIGN KEY(room_id,member_id) REFERENCES room_members(room_id,id) ON DELETE CASCADE,
 FOREIGN KEY(room_id,message_id) REFERENCES room_messages(room_id,id) ON DELETE CASCADE
);
CREATE INDEX ix_room_image_owner ON room_images(room_id,member_id);
CREATE INDEX ix_room_image_pending ON room_images(created_at) WHERE message_id IS NULL;
