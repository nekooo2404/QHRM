#!/usr/bin/env bash
# Automated Encrypted Daily Backup for QHRM Production (192.168.1.101)
# Backs up ALL 3 stateful layers:
#   1. PostgreSQL 16 (custom compressed dump with full RLS policies & immutable audit_logs)
#   2. HashiCorp Vault 1.18 Raft Integrated Storage Snapshot (per-Enterprise AES-256-GCM keys)
#   3. RustFS S3 encrypted document vault volume (/data -> tar.gz)
# Encrypts artifacts with OpenSSL AES-256-CBC (PBKDF2) when BACKUP_ENCRYPTION_PASSPHRASE is set.
# Supports automatic off-site sync via QHRM_OFFSITE_RSYNC_TARGET or QHRM_OFFSITE_RCLONE_REMOTE.
# Installed via /etc/cron.d/qhrm-ops (02:00 daily).

set -euo pipefail

APP_DIR="${QHRM_APP_DIR:-/opt/qhrm}"
ENV_FILE="${QHRM_ENV_FILE:-$APP_DIR/.env.prod}"
BACKUP_ROOT="${QHRM_BACKUP_DIR:-/opt/qhrm-backups}"
RETENTION_DAYS="${QHRM_BACKUP_RETENTION_DAYS:-30}"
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

send_failure_alert() {
  local err_msg="QHRM Backup FAILED at $(date -Iseconds) on $(hostname): $1"
  echo "ERROR: $err_msg" >&2
  if [ -n "${ALERT_TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${ALERT_TELEGRAM_CHAT_ID:-}" ]; then
    curl -fsS --max-time 10 -X POST \
      "https://api.telegram.org/bot${ALERT_TELEGRAM_BOT_TOKEN}/sendMessage" \
      -d "chat_id=${ALERT_TELEGRAM_CHAT_ID}" \
      --data-urlencode "text=🚨 ${err_msg}" >/dev/null 2>&1 || true
  fi
}

trap 'send_failure_alert "Exit code $? at line $LINENO"' ERR

mkdir -p "$DEST"
chmod 700 "$BACKUP_ROOT" "$DEST"

echo "[$STAMP] 1/3 Dumping PostgreSQL 16 (qhrm)..."
docker exec -e PGPASSWORD="$POSTGRES_ADMIN_PASSWORD" qhrm-prod-postgres \
  pg_dump -U "${POSTGRES_ADMIN_USER:-qhrm_admin}" -d "${POSTGRES_DB:-qhrm}" -Fc --no-owner \
  > "$DEST/qhrm-postgres.dump"
test -s "$DEST/qhrm-postgres.dump"

echo "[$STAMP] 2/3 Capturing HashiCorp Vault Raft snapshot..."
docker exec -e VAULT_ADDR="http://127.0.0.1:8200" -e VAULT_TOKEN="$VAULT_TOKEN" qhrm-prod-vault \
  vault operator raft snapshot save /tmp/vault.snap
docker cp qhrm-prod-vault:/tmp/vault.snap "$DEST/qhrm-vault-raft.snap"
docker exec qhrm-prod-vault rm -f /tmp/vault.snap
test -s "$DEST/qhrm-vault-raft.snap"

echo "[$STAMP] 3/3 Archiving RustFS S3 encrypted document vault (/data)..."
docker run --rm --volumes-from qhrm-prod-rustfs:ro alpine:3.20 \
  tar -czf - -C /data . > "$DEST/qhrm-rustfs-data.tar.gz"
test -s "$DEST/qhrm-rustfs-data.tar.gz"

if [ -n "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]; then
  echo "[$STAMP] Encrypting backup artifacts with AES-256-CBC (PBKDF2 200k)..."
  for f in qhrm-postgres.dump qhrm-vault-raft.snap qhrm-rustfs-data.tar.gz; do
    openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
      -in "$DEST/$f" \
      -out "$DEST/$f.enc" \
      -pass env:BACKUP_ENCRYPTION_PASSPHRASE
    rm -f "$DEST/$f"
  done
fi

(
  cd "$DEST"
  sha256sum * > SHA256SUMS
  sha256sum -c SHA256SUMS >/dev/null
)

# Optional automatic off-site replication (recommended for multi-year durability)
if [ -n "${QHRM_OFFSITE_RSYNC_TARGET:-}" ]; then
  echo "[$STAMP] Syncing backup off-site via rsync -> $QHRM_OFFSITE_RSYNC_TARGET ..."
  rsync -az --timeout=60 "$DEST" "$QHRM_OFFSITE_RSYNC_TARGET"
fi
if [ -n "${QHRM_OFFSITE_RCLONE_REMOTE:-}" ] && command -v rclone >/dev/null 2>&1; then
  echo "[$STAMP] Syncing backup off-site via rclone -> $QHRM_OFFSITE_RCLONE_REMOTE ..."
  rclone copy "$DEST" "${QHRM_OFFSITE_RCLONE_REMOTE%/}/$STAMP" --transfers 2 --timeout 60s
fi

echo "[$STAMP] Pruning local backups older than $RETENTION_DAYS days..."
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime "+$RETENTION_DAYS" -exec rm -rf {} +

ln -sfn "$DEST" "$BACKUP_ROOT/latest"
echo "[$STAMP] QHRM full backup completed & verified cleanly at $DEST"
ls -lh "$DEST"
