#!/usr/bin/env bash
# Safe Disaster Recovery Restore Script for QHRM Production (192.168.1.101)
# Usage:
#   /opt/qhrm/infra/scripts/restore-qhrm.sh /opt/qhrm-backups/20270102T190000Z --confirm
# Restores:
#   1. Integrity check via SHA256SUMS
#   2. PostgreSQL 16 full database (with RLS policies & audit_logs)
#   3. HashiCorp Vault Raft snapshot
#   4. RustFS S3 encrypted document blobs

set -euo pipefail

if [ "${1:-}" = "" ] || [ "${2:-}" != "--confirm" ]; then
  echo "Usage: $0 <backup-directory> --confirm" >&2
  echo "WARNING: This overwrites live PostgreSQL, Vault Raft, and RustFS data." >&2
  exit 1
fi

SRC="$1"
APP_DIR="${QHRM_APP_DIR:-/opt/qhrm}"
ENV_FILE="${QHRM_ENV_FILE:-$APP_DIR/.env.prod}"

if [ ! -d "$SRC" ] || [ ! -f "$SRC/SHA256SUMS" ]; then
  echo "ERROR: Invalid backup directory (missing SHA256SUMS): $SRC" >&2
  exit 1
fi

set -a
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

echo "[1/5] Verifying SHA-256 integrity checksums..."
(cd "$SRC" && sha256sum -c SHA256SUMS)

WORK="$(mktemp -d /tmp/qhrm-restore-XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

decrypt_or_copy() {
  local base="$1"
  if [ -f "$SRC/$base.enc" ]; then
    if [ -z "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]; then
      echo "ERROR: Backup is encrypted but BACKUP_ENCRYPTION_PASSPHRASE is not set." >&2
      exit 1
    fi
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
      -in "$SRC/$base.enc" -out "$WORK/$base" -pass env:BACKUP_ENCRYPTION_PASSPHRASE
  else
    cp "$SRC/$base" "$WORK/$base"
  fi
}

decrypt_or_copy "qhrm-postgres.dump"
decrypt_or_copy "qhrm-vault-raft.snap"
decrypt_or_copy "qhrm-rustfs-data.tar.gz"

echo "[2/5] Stopping api & web temporarily during restore..."
cd "$APP_DIR"
docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" stop api web

echo "[3/5] Restoring PostgreSQL 16 database..."
docker exec -i -e PGPASSWORD="$POSTGRES_ADMIN_PASSWORD" qhrm-prod-postgres \
  pg_restore -U "${POSTGRES_ADMIN_USER:-qhrm_admin}" -d "${POSTGRES_DB:-qhrm}" --clean --if-exists --no-owner \
  < "$WORK/qhrm-postgres.dump"

echo "[4/5] Restoring HashiCorp Vault Raft snapshot..."
docker cp "$WORK/qhrm-vault-raft.snap" qhrm-prod-vault:/tmp/restore-vault.snap
docker exec -e VAULT_ADDR="http://127.0.0.1:8200" -e VAULT_TOKEN="$VAULT_TOKEN" qhrm-prod-vault \
  vault operator raft snapshot restore -force /tmp/restore-vault.snap
docker exec qhrm-prod-vault rm -f /tmp/restore-vault.snap

echo "[5/5] Restoring RustFS S3 encrypted document vault..."
docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" stop rustfs
docker run --rm -i --volumes-from qhrm-prod-rustfs alpine:3.20 \
  sh -c 'rm -rf /data/* && tar -xzf - -C /data' < "$WORK/qhrm-rustfs-data.tar.gz"
docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" start rustfs api web

echo "Restore completed. Verify Vault unseal status and https://hrm.qtsgroup.vn/healthz!"
