-- 只有已获得的勋章可以佩戴，精选展示顺序与佩戴状态相互独立。
ALTER TABLE user_badges ADD COLUMN worn INTEGER CHECK (worn = 1);
CREATE UNIQUE INDEX user_badges_one_frame ON user_badges(user_id) WHERE worn = 1;
