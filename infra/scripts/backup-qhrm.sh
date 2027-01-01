#!/usr/bin/env bash
# Automated Encrypted Daily Backup for QHrm Production (192.168.1.101)
# Backs up:
#   1. PostgreSQL 16 (custom compressed dump with full RLS policies & audit_logs)
#   2. HashiCorp Vault 1.18 Raft Integrated Storage Snapshot (per-Enterprise AES-256-GCM keys)
# Encrypts both artifacts with OpenSSL AES-256-CBC (PBKDF2) when BACKUP_ENCRYPTION_PASSPHRASE is set.
# Schedule via cron on 192.168.1.101:
#   0 2 * * * /opt/qhrm/infra/scripts/backup-qhrm.sh >> /var/log/qhrm-backup.log 2>&1

set -euo pipefail

APP_DIR="${QHRM_APP_DIR:-/opt/qhrm}"
ENV_FILE="${QHRM_ENV_FILE:-$APP_DIR/.env.prod}"
BACKUP_ROOT="${QHRM_BACKUP_DIR:-/opt/qhrm-backups}"
RETENTION_DAYS="${QHRM_BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="$BACKUP_ROOT/$STAMP"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: Missing $ENV_FILE" >&2
  exit 1
fi

set -a
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

mkdir -p "$DEST"
chmod 700 "$BACKUP_ROOT" "$DEST"

echo "[$STAMP] Starting QHrm PostgreSQL 16 dump..."
docker exec -e PGPASSWORD="$POSTGRES_ADMIN_PASSWORD" qhrm-prod-postgres \
  pg_dump -U "${POSTGRES_ADMIN_USER:-qhrm_admin}" -d "${POSTGRES_DB:-qhrm}" -Fc --no-owner \
  > "$DEST/qhrm-postgres.dump"

echo "[$STAMP] Capturing HashiCorp Vault Raft snapshot..."
docker exec -e VAULT_ADDR="http://127.0.0.1:8200" -e VAULT_TOKEN="$VAULT_TOKEN" qhrm-prod-vault \
  vault operator raft snapshot save /tmp/vault.snap
docker cp qhrm-prod-vault:/tmp/vault.snap "$DEST/qhrm-vault-raft.snap"
docker exec qhrm-prod-vault rm -f /tmp/vault.snap

if [ -n "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]; then
  echo "[$STAMP] Encrypting backup artifacts with AES-256-CBC (PBKDF2)..."
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
    -in "$DEST/qhrm-postgres.dump" \
    -out "$DEST/qhrm-postgres.dump.enc" \
    -pass env:BACKUP_ENCRYPTION_PASSPHRASE
  rm -f "$DEST/qhrm-postgres.dump"

  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
    -in "$DEST/qhrm-vault-raft.snap" \
    -out "$DEST/qhrm-vault-raft.snap.enc" \
    -pass env:BACKUP_ENCRYPTION_PASSPHRASE
  rm -f "$DEST/qhrm-vault-raft.snap"
fi

sha256sum "$DEST"/* > "$DEST/SHA256SUMS"

echo "[$STAMP] Pruning backups older than $RETENTION_DAYS days..."
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime "+$RETENTION_DAYS" -exec rm -rf {} +

echo "[$STAMP] QHrm backup completed cleanly at $DEST"
