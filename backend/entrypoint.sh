#!/bin/sh
set -eu
if [ "$(id -u)" = 0 ]; then
  # Compose creates missing bind mount directories as root.
  if [ -z "$(ls -A /data)" ]; then
    chmod 750 /data
    chown knowtrace:knowtrace /data
  fi
  exec setpriv --reuid=knowtrace --regid=knowtrace --clear-groups "$@"
fi
exec "$@"
