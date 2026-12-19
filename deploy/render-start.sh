#!/bin/sh
set -eu

seed_mode="${1:-}"
if [ "$seed_mode" = --seed ] && [ "${UAT_DEMO_SEED:-}" != ALLOW_DEMO_ONLY ] && [ "${UAT_CHATBOT_SEED:-}" != ALLOW_DEMO_ONLY ] && [ "${UAT_FILL_SEED:-}" != ALLOW_DEMO_ONLY ]; then
  exit 0
fi

FRONTEND_ORIGIN="${FRONTEND_ORIGIN:-${RENDER_EXTERNAL_URL:-}}"
if [ -z "$FRONTEND_ORIGIN" ] && [ -n "${RAILWAY_PUBLIC_DOMAIN:-}" ]; then
  FRONTEND_ORIGIN="https://${RAILWAY_PUBLIC_DOMAIN}"
fi
export FRONTEND_ORIGIN="${FRONTEND_ORIGIN:?Set FRONTEND_ORIGIN or generate a public service domain}"

if { [ "$seed_mode" = --seed ] && { [ "${UAT_DEMO_SEED:-}" = ALLOW_DEMO_ONLY ] || [ "${UAT_CHATBOT_SEED:-}" = ALLOW_DEMO_ONLY ]; }; } ||
   [ "${RENDER_UAT_BOOTSTRAP:-0}" = 1 ]; then
  node scripts/uat.cjs config-check
  node scripts/admin.cjs ensure-indexes
  node scripts/admin.cjs check-environment
  node scripts/admin.cjs seed-admin
  node scripts/admin.cjs seed-access
fi

if [ "$seed_mode" = --seed ]; then
  if [ "${UAT_DEMO_SEED:-}" = ALLOW_DEMO_ONLY ]; then
    node scripts/uat.cjs seed-demo
  fi
  if [ "${UAT_CHATBOT_SEED:-}" = ALLOW_DEMO_ONLY ]; then
    node scripts/seed-chatbot-knowledge.cjs --publish
  fi
  if [ "${UAT_FILL_SEED:-}" = ALLOW_DEMO_ONLY ]; then
    node scripts/uat.cjs fill-demo
  fi
  exit 0
fi

exec node dist/main.js
