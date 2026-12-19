#!/bin/sh
# 在独立卷模拟 root 解压恢复，不访问开发机和 Compose 的真实数据。
set -eu
image=${1:-knowtrace:latest}
volume=$(docker volume create)
container="knowtrace-restore-$$"

# 失败时也只删除本次创建的临时容器与数据卷。
cleanup() {
  docker rm -f "$container" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null
}
trap cleanup EXIT

# 准备和检查夹具时跳过待测入口。
fixture() {
  docker run --rm --network none -v "$volume:/data" --entrypoint sh "$image" -ec "$1"
}

docker run --rm --network none -v "$volume:/data" "$image" knowtrace migrate
fixture '
  cd /data
  mkdir -p attachments/ab backup/work logs
  touch attachments/ab/ab000000-0000-0000-0000-000000000000 backup/state.db logs/access.2026-12-12.log
  head -c 32 /dev/urandom > share.key
  chown -R 0:0 .
  chmod 755 .
  chmod 644 knowtrace.db share.key
  touch unrelated
  chmod 640 unrelated
  ln -s unrelated other-link
'
docker run -d --network none --name "$container" -v "$volume:/data" "$image" >/dev/null
# 通过真实健康接口确认日志、数据库和服务启动都成功。
wait_ready() {
  for i in $(seq 1 30); do
    if docker exec -u 10001 "$container" knowtrace health >/dev/null 2>&1; then return; fi
    sleep 1
  done
  docker logs "$container"
  exit 1
}
wait_ready
docker exec -u 10001 "$container" sh -ec '
  grep -Eq "^Uid:[[:space:]]+10001[[:space:]]+10001" /proc/1/status
  test -w /data/logs && test -w /data/knowtrace.db
  test "$(stat -c %u:%g:%a /data)" = 10001:10001:750
  test "$(stat -c %u:%g:%a /data/backup)" = 10001:10001:700
  for file in /data/knowtrace.db /data/share.key /data/attachments/ab/*; do
    test "$(stat -c %u:%g:%a "$file")" = 10001:10001:600
  done
  test "$(stat -c %u:%g:%a /data/unrelated)" = 0:0:640
'
before=$(fixture 'stat -c %z /data/share.key')
docker restart "$container" >/dev/null
wait_ready
test "$before" = "$(fixture 'stat -c %z /data/share.key')"
docker rm -f "$container" >/dev/null

# 已识别路径上的异常链接必须拒绝，不能变更链接目标的权限。
for kind in symbolic hard; do
  fixture 'rm -f /data/share.key'
  if [ "$kind" = symbolic ]; then
    fixture 'cd /data; ln -s unrelated share.key'
  else
    fixture 'cd /data; ln unrelated share.key'
  fi
  if docker run --rm --network none -v "$volume:/data" "$image" knowtrace migrate; then exit 1; fi
  test "$(fixture 'stat -c %u:%g:%a /data/unrelated')" = 0:0:640
done

# 存储只读或被指定为无权写入的非 root 用户时，提供可操作的诊断。
fixture 'rm -f /data/share.key'
for user in 0 12345; do
  if output=$(docker run --rm --network none --user "$user" -v "$volume:/data:ro" "$image" knowtrace migrate 2>&1); then
    exit 1
  fi
  echo "$output" | grep -q '请检查挂载是否可写'
done
