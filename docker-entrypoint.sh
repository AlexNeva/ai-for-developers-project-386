#!/bin/sh
set -eu

if [ -z "${HOST_SECRET:-}" ]; then
  HOST_SECRET="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  export HOST_SECRET
  echo "WARNING: HOST_SECRET is not set; generated an ephemeral secret for this container: $HOST_SECRET. Set HOST_SECRET explicitly for persistent deployments." >&2
fi

exec "$@"
