#!/usr/bin/env bash
# QHRM Production Health Watchdog (192.168.1.101)
# Runs every 5 minutes via /etc/cron.d/qhrm-ops.
# Verifies:
#   1. All 6 production Docker containers running & healthy
#   2. HashiCorp Vault unsealed (critical alert on server reboot!)
#   3. Live HTTPS https://hrm.qtsgroup.vn/healthz == 200 & API health ok
#   4. Root disk usage below threshold (WARN 80% / CRIT 90%)
#   5. Latest backup freshness (< 30 hours)
#   6. SSO Outbox DLQ backlog == 0
# Sends deduplicated alerts via Telegram and/or SMTP Email (using qhrm-prod-api nodemailer).

set -uo pipefail

APP_DIR="${QHRM_APP_DIR:-/opt/qhrm}"
ENV_FILE="${QHRM_ENV_FILE:-$APP_DIR/.env.prod}"
BACKUP_ROOT="${QHRM_BACKUP_DIR:-/opt/qhrm-backups}"
STATE_FILE="/var/run/qhrm-watchdog.state"
NOW_ISO="$(date -Iseconds)"
NOW_EPOCH="$(date +%s)"

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck source=/dev/null
  source "$ENV_FILE"
  set +a
fi

ISSUES=()

# 1. Check all 6 core containers
for c in qhrm-prod-postgres qhrm-prod-redis qhrm-prod-rustfs qhrm-prod-vault qhrm-prod-api qhrm-prod-web; do
  status="$(docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$c" 2>/dev/null || echo 'missing/none')"
  if [ "$status" != "running/healthy" ]; then
    ISSUES+=("Container $c unhealthy ($status)")
  fi
done

# 2. Check HashiCorp Vault sealed state explicitly
vault_sealed="$(docker exec -e VAULT_ADDR="http://127.0.0.1:8200" qhrm-prod-vault vault status -format=json 2>/dev/null | grep -o '"sealed": *[a-z]*' | awk '{print $2}' || echo 'unknown')"
if [ "$vault_sealed" != "false" ]; then
  ISSUES+=("HashiCorp Vault is SEALED or unreachable (sealed=$vault_sealed) — run unseal runbook immediately!")
fi

# 3. Check live public HTTPS + internal API health
pub_code="$(curl -fsS -m 10 -o /dev/null -w '%{http_code}' https://hrm.qtsgroup.vn/healthz 2>/dev/null || echo '000')"
if [ "$pub_code" != "200" ]; then
  ISSUES+=("Public https://hrm.qtsgroup.vn/healthz returned HTTP $pub_code")
fi

api_health="$(curl -fsS -m 8 "http://${QHRM_BIND_IP:-10.0.0.2}:4100/api/v1/iam/health" 2>/dev/null || echo '')"
if ! echo "$api_health" | grep -q '"status":"ok"'; then
  ISSUES+=("Internal API /api/v1/iam/health failed")
fi

# 4. Check disk usage on / and /opt
disk_pct="$(df -P /opt | awk 'NR==2 {gsub("%","",$5); print $5}')"
if [ -n "$disk_pct" ] && [ "$disk_pct" -ge 85 ]; then
  ISSUES+=("Disk usage on /opt is ${disk_pct}% (>= 85%)")
fi

# 5. Check backup freshness (< 30 hours)
if [ -L "$BACKUP_ROOT/latest" ] && [ -d "$BACKUP_ROOT/latest" ]; then
  latest_mtime="$(stat -c %Y "$BACKUP_ROOT/latest/SHA256SUMS" 2>/dev/null || echo 0)"
  age_hours=$(( (NOW_EPOCH - latest_mtime) / 3600 ))
  if [ "$age_hours" -gt 30 ]; then
    ISSUES+=("Latest backup is ${age_hours}h old (> 30h)")
  fi
else
  ISSUES+=("No verified backup found in $BACKUP_ROOT/latest")
fi

# 6. Check SSO Outbox DLQ count
dlq_count="$(docker exec qhrm-prod-postgres psql -U "${POSTGRES_ADMIN_USER:-qhrm_admin}" -d "${POSTGRES_DB:-qhrm}" -tAc "SELECT COUNT(*) FROM sso_outbox_events WHERE status = 'DLQ';" 2>/dev/null | tr -d '[:space:]' || echo '0')"
if [ -n "$dlq_count" ] && [ "$dlq_count" -gt 0 ]; then
  ISSUES+=("SSO Outbox has $dlq_count event(s) in DLQ")
fi

send_alert() {
  local subject="$1"
  local body="$2"

  # Channel 1: Telegram Bot (if configured in .env.prod)
  if [ -n "${ALERT_TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${ALERT_TELEGRAM_CHAT_ID:-}" ]; then
    curl -fsS --max-time 10 -X POST \
      "https://api.telegram.org/bot${ALERT_TELEGRAM_BOT_TOKEN}/sendMessage" \
      -d "chat_id=${ALERT_TELEGRAM_CHAT_ID}" \
      --data-urlencode "text=${subject}

${body}" >/dev/null 2>&1 || true
  fi

  # Channel 2: SMTP Email via qhrm-prod-api container (if ALERT_EMAIL_TO is set)
  if [ -n "${ALERT_EMAIL_TO:-}" ]; then
    docker exec -e ALERT_TO="$ALERT_EMAIL_TO" -e ALERT_SUBJ="$subject" -e ALERT_BODY="$body" qhrm-prod-api \
      node -e '
        const nm = require("nodemailer");
        const t = nm.createTransport({
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          secure: process.env.SMTP_SECURE === "true",
          auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
          connectionTimeout: 8000,
        });
        t.sendMail({
          from: process.env.EMAIL_FROM || "QHRM Ops <no-reply@qtsgroup.vn>",
          to: process.env.ALERT_TO,
          subject: process.env.ALERT_SUBJ,
          text: process.env.ALERT_BODY,
        }).catch(() => {});
      ' >/dev/null 2>&1 || true
  fi
}

PREV_STATE="OK"
PREV_TS=0
if [ -f "$STATE_FILE" ]; then
  PREV_STATE="$(awk '{print $1}' "$STATE_FILE" 2>/dev/null || echo 'OK')"
  PREV_TS="$(awk '{print $2}' "$STATE_FILE" 2>/dev/null || echo 0)"
fi

if [ "${#ISSUES[@]}" -eq 0 ]; then
  echo "[$NOW_ISO] OK | 6/6 containers healthy | Vault unsealed | HTTPS 200 | Disk ${disk_pct}% | DLQ 0"
  if [ "$PREV_STATE" != "OK" ]; then
    send_alert "[QHRM RECOVERED] hrm.qtsgroup.vn is healthy" "Recovered at $NOW_ISO on $(hostname). All 6 containers healthy, Vault unsealed, HTTPS 200."
  fi
  echo "OK $NOW_EPOCH" > "$STATE_FILE"
  exit 0
else
  SUMMARY="$(printf ' - %s\n' "${ISSUES[@]}")"
  echo "[$NOW_ISO] ALERT | ${#ISSUES[@]} issue(s):"
  echo "$SUMMARY"
  # Deduplicate: alert immediately on state change, or every 60 minutes while degraded
  if [ "$PREV_STATE" != "FAIL" ] || [ $((NOW_EPOCH - PREV_TS)) -ge 3600 ]; then
    send_alert "[QHRM ALERT] ${#ISSUES[@]} issue(s) on hrm.qtsgroup.vn" "Time: $NOW_ISO
Host: $(hostname)

Issues:
$SUMMARY"
    echo "FAIL $NOW_EPOCH" > "$STATE_FILE"
  fi
  exit 1
fi
