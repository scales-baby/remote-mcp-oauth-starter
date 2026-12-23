#!/bin/sh
# Hosts often mount the data disk as root. Hand it to the "node" user, then stop being root.
set -e
if [ "$(id -u)" = 0 ]; then
  chown -R node:node /data
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
