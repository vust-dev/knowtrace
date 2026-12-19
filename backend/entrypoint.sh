#!/bin/sh
set -eu

# 无法自动准备目录时，指出需要在挂载端检查的权限。
fail_permissions() {
  echo "KnowTrace 无法准备 /data。请检查挂载是否可写、NAS 权限及文件属主（默认 10001:10001），并排除数据路径中的链接。请勿使用 chmod 777。" >&2
  exit 1
}

# 只处理服务自己使用的路径。跳过无关子树，不跟随符号链接或跨文件系统。
prepare_data() {
  directories='/data(/logs|/attachments(/[0-9a-f]{2})?)?'
  private='/data/backup(/work)?'
  database='knowtrace\.db(-wal|-shm|-journal)?|share\.key'
  backup='backup/(config\.json|state\.db(-wal|-shm|-journal)?)'
  logs='logs/access\.[0-9]{4}-[0-9]{2}-[0-9]{2}(\.log|\.[0-9]{6,}\.log\.gz)'
  attachment='attachments/[0-9a-f]{2}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
  files="/data/($database|$backup|$logs|$attachment)"

  # 异常类型和多重硬链接不能安全地改属主。先检查，再批量处理权限不匹配的条目。
  invalid=$(find -P /data -xdev -regextype posix-extended \
    \( -regex "$directories|$private" ! -type d -o -regex "$files" \( ! -type f -o ! -links 1 \) \) -print -quit \
    -o ! -regex "$directories|$private" -prune) || return 1
  if [ -n "$invalid" ]; then
    echo "KnowTrace 数据路径类型异常或存在链接：$invalid" >&2
    return 1
  fi
  find -P /data -xdev -regextype posix-extended \
    ! -regex "$directories|$private|$files" -prune -o \
    \( \( ! -uid 10001 -o ! -gid 10001 \) -execdir chown -h 10001:10001 -- {} + , \
       -regex "$directories" ! -perm 0750 -execdir chmod -h 0750 -- {} + , \
       -regex "$private" ! -perm 0700 -execdir chmod -h 0700 -- {} + , \
       -regex "$files" ! -perm 0600 -execdir chmod -h 0600 -- {} + \)
}

# 仅服务启动及迁移需要写入现有数据，健康检查和版本查询不扫描数据卷。
if [ "${KNOWTRACE_DATA:-/data}" = /data ] && [ "${1:-}" = knowtrace ] && { [ "$#" = 1 ] || [ "${2:-}" = migrate ]; }; then
  umask 077
  if [ "$(id -u)" = 0 ]; then
    prepare_data || fail_permissions
    setpriv --reuid=knowtrace --regid=knowtrace --clear-groups test -w /data || fail_permissions
  else
    [ -w /data ] && [ -x /data ] || fail_permissions
  fi
fi
if [ "$(id -u)" = 0 ]; then
  exec setpriv --reuid=knowtrace --regid=knowtrace --clear-groups "$@"
fi
exec "$@"
