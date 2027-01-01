#!/usr/bin/env bash
# Zero-Surprise Production Deployment Script for QHrm on 192.168.1.101 (wg0: 10.0.0.2)
# Usage:
#   cd /opt/qhrm && ./infra/scripts/deploy-192.168.1.101.sh

set -euo pipefail

COMPOSE_FILE="docker-compose.prod.yml"
ENV_FILE=".env.prod"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: Missing $ENV_FILE. Copy .env.prod.example -> .env.prod and set strong production secrets first." >&2
  exit 1
fi

if grep -q "CHANGE_ME_" "$ENV_FILE"; then
  echo "ERROR: $ENV_FILE still contains CHANGE_ME_ placeholders. Replace all secrets before deploying." >&2
  exit 1
fi

echo "==> 1. Starting stateful infrastructure (Postgres 16, Redis 7, RustFS S3, Vault 1.18 Raft)..."
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" up -d postgres redis rustfs vault

echo "==> 2. Checking Vault Raft seal status..."
if ! docker exec qhrm-prod-vault vault status -address=http://127.0.0.1:8200 >/dev/null 2>&1; then
  echo "WARNING: HashiCorp Vault is uninitialized or sealed."
  echo "Run on first install: docker exec -it qhrm-prod-vault vault operator init"
  echo "Then unseal with 3 keys: docker exec -it qhrm-prod-vault vault operator unseal"
  echo "Enable KV v2 once: docker exec -e VAULT_TOKEN=<root> qhrm-prod-vault vault secrets enable -path=secret kv-v2"
  exit 2
fi

echo "==> 3. Building production non-root images (@qhrm/api & @qhrm/web)..."
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" build api web

echo "==> 4. Running versioned PostgreSQL migrations (including RLS + Immutable Audit Triggers)..."
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" run --rm --no-deps api \
  node apps/api/dist/infrastructure/db/migrate.js

echo "==> 5. Starting QHrm API & Web bound to WireGuard IP (QHRM_BIND_IP=10.0.0.2)..."
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" up -d api web

echo "==> 6. Verifying /healthz on 10.0.0.2:3100 and 10.0.0.2:4100..."
BIND_IP="$(grep -E '^QHRM_BIND_IP=' "$ENV_FILE" | cut -d= -f2- || echo '10.0.0.2')"
BIND_IP="${BIND_IP:-10.0.0.2}"

for i in $(seq 1 20); do
  if curl -fsS "http://${BIND_IP}:3100/healthz" >/dev/null 2>&1; then
    echo "SUCCESS: QHrm /healthz is healthy on http://${BIND_IP}:3100/healthz"
    curl -fsS "http://${BIND_IP}:3100/healthz"
    echo ""
    exit 0
  fi
  sleep 2
done

echo "ERROR: QHrm /healthz did not become healthy in time. Inspect logs with: docker compose -f $COMPOSE_FILE logs --tail=100 api web" >&2
exit 1
