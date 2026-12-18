#!/bin/sh
set -eu

export FRONTEND_ORIGIN="${FRONTEND_ORIGIN:-${RENDER_EXTERNAL_URL:?RENDER_EXTERNAL_URL must be set}}"

if [ "${RENDER_UAT_BOOTSTRAP:-0}" = 1 ]; then
  node scripts/uat.cjs config-check
  node scripts/admin.cjs ensure-indexes
  node scripts/admin.cjs check-environment
  node scripts/admin.cjs seed-admin
  node scripts/admin.cjs seed-access
fi

exec node dist/main.js
