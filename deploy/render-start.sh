#!/bin/sh
set -eu

FRONTEND_ORIGIN="${FRONTEND_ORIGIN:-${RENDER_EXTERNAL_URL:-}}"
if [ -z "$FRONTEND_ORIGIN" ] && [ -n "${RAILWAY_PUBLIC_DOMAIN:-}" ]; then
  FRONTEND_ORIGIN="https://${RAILWAY_PUBLIC_DOMAIN}"
fi
export FRONTEND_ORIGIN="${FRONTEND_ORIGIN:?Set FRONTEND_ORIGIN or generate a public service domain}"

if [ "${RENDER_UAT_BOOTSTRAP:-0}" = 1 ]; then
  node scripts/uat.cjs config-check
  node scripts/admin.cjs ensure-indexes
  node scripts/admin.cjs check-environment
  node scripts/admin.cjs seed-admin
  node scripts/admin.cjs seed-access
fi

exec node dist/main.js
