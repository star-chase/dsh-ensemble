#!/bin/sh
# First-run: a mounted empty DSH_HOME volume hides any profile created at build time.
# Add (or refresh the path link of) the plugin, then serve the web profile.
set -eu

export DSH_HOME="${DSH_HOME:-/data/dsh-home}"
mkdir -p "$DSH_HOME"

PORT="${DSH_PORT:-3085}"
PUBLIC_URL="${DSH_PUBLIC_URL:-http://127.0.0.1:${PORT}}"

if [ -z "${DSH_BIND_HOST:-}" ] || [ -z "${DSH_ENSEMBLE_TRUSTED_CIDRS:-}" ]; then
  _NIC_INFO="$(node -e '
    const os = require("os");
    const nets = os.networkInterfaces();
    for (const addrs of Object.values(nets || {})) {
      for (const a of addrs || []) {
        const family = a.family === "IPv4" || a.family === 4;
        if (family && !a.internal) { process.stdout.write(a.address + " " + (a.cidr || a.address + "/32")); process.exit(0); }
      }
    }
    process.stdout.write("127.0.0.1 127.0.0.1/32");
  ')"
  if [ -z "${DSH_BIND_HOST:-}" ]; then
    DSH_BIND_HOST="${_NIC_INFO%% *}"
  fi
  if [ -z "${DSH_ENSEMBLE_TRUSTED_CIDRS:-}" ]; then
    export DSH_ENSEMBLE_TRUSTED_CIDRS="${_NIC_INFO#* }"
  fi
fi

echo "dsh-ensemble: DSH_HOME=$DSH_HOME bind=$DSH_BIND_HOST:$PORT public-url=$PUBLIC_URL trusted-cidrs=${DSH_ENSEMBLE_TRUSTED_CIDRS:-loopback}"
echo "dsh-ensemble: dsh $(dsh --version 2>/dev/null || echo unknown)"

dsh plugin --profile web add /opt/dsh-ensemble

# DSH rejects wildcard bind addresses. Host publish must be loopback, e.g.
# -p 127.0.0.1:3085:3085. --public-url / --trusted-host make the browser origin
# http://127.0.0.1:<port> work with a bind address that is the container NIC.
exec dsh --profile web --no-open \
  --host "$DSH_BIND_HOST" \
  --port "$PORT" \
  --public-url "$PUBLIC_URL" \
  --trusted-host 127.0.0.1 \
  --trusted-host "127.0.0.1:${PORT}"
