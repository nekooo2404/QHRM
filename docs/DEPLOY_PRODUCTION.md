# QHrm Production Deployment Runbook — `hrm.qtsgroup.vn` (`192.168.1.101` ↔ `103.75.185.136`)

## 1. Kiến trúc Triển khai Thực tế

```text
Internet / Người dùng & SSO (https://sso.qtsgroup.vn)
        │ HTTPS :443 (Let's Encrypt)
        ▼
[103.75.185.136] Edge Caddy Server (wg0 = 10.0.0.1)
        │ WireGuard Tunnel (10.0.0.1 -> 10.0.0.2, ~3ms)
        ├── /healthz    -> http://10.0.0.2:3100/healthz
        ├── /api/v1/*   -> http://10.0.0.2:4100 (NestJS API + Webhooks)
        └── /*          -> http://10.0.0.2:3100 (Next.js Web + BFF OIDC PKCE)
        ▼
[192.168.1.101] App Server qtsserver (wg0 = 10.0.0.2)
        ├── qhrm-prod-web      (non-root, 10.0.0.2:3100 -> :3000)
        ├── qhrm-prod-api      (non-root + LibreOffice/Poppler, 10.0.0.2:4100)
        ├── qhrm-prod-postgres (Postgres 16 RLS, 127.0.0.1:5439 ONLY)
        ├── qhrm-prod-redis    (Redis 7 AOF + auth, 127.0.0.1:6389 ONLY)
        ├── qhrm-prod-rustfs   (S3 Encrypted Vault, 127.0.0.1:9009 ONLY)
        └── qhrm-prod-vault    (Vault 1.18 Raft, 127.0.0.1:8209 ONLY)
```

---

## 2. Triển khai lần đầu trên App Server `192.168.1.101`

### Bước 1: Clone repo & tạo `.env.prod`
```bash
sudo mkdir -p /opt/qhrm && sudo chown $USER:$USER /opt/qhrm
git clone https://github.com/nekooo2404/QHRM.git /opt/qhrm
cd /opt/qhrm

cp .env.prod.example .env.prod
chmod 600 .env.prod
# Điền toàn bộ mật khẩu mạnh & OIDC_CLIENT_SECRET từ SSO Control Plane (Client ID: qts-hrm-prod)
# Gợi ý sinh secret: openssl rand -hex 32
nano .env.prod
```

### Bước 2: Khởi động hạ tầng & Khởi tạo HashiCorp Vault 1.18 Raft (chỉ làm 1 lần duy nhất)
```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d postgres redis rustfs vault

# Khởi tạo Vault Raft (LƯU KỸ 5 Unseal Keys & Root Token vào Password Manager offline!)
docker exec -it qhrm-prod-vault vault operator init

# Unseal Vault (nhập 3 trong 5 Unseal Keys)
docker exec -it qhrm-prod-vault vault operator unseal
docker exec -it qhrm-prod-vault vault operator unseal
docker exec -it qhrm-prod-vault vault operator unseal

# Bật KV v2 engine & tạo Service Token riêng cho QHrm API
docker exec -e VAULT_TOKEN="<ROOT_TOKEN>" qhrm-prod-vault vault secrets enable -path=secret kv-v2
docker exec -e VAULT_TOKEN="<ROOT_TOKEN>" qhrm-prod-vault vault token create -display-name=qhrm-api -orphan -period=720h
# Copy service token vừa sinh vào biến VAULT_TOKEN trong .env.prod
```

### Bước 3: Chạy Migrations, Build & Start `api` + `web`
```bash
chmod +x infra/scripts/deploy-192.168.1.101.sh infra/scripts/backup-qhrm.sh
./infra/scripts/deploy-192.168.1.101.sh
```

Script tự động:
1. Build 2 image non-root (`qhrm-api:prod` có sẵn LibreOffice + Poppler + BeVietnamPro, `qhrm-web:prod` Next.js standalone).
2. Chạy toàn bộ versioned SQL migrations (`0001..0006`, bật `ENABLE + FORCE RLS` 23 bảng và trigger `audit_logs` bất biến).
3. Khởi động `api` và `web` bind riêng lên `10.0.0.2:4100` và `10.0.0.2:3100`.
4. Kiểm tra `http://10.0.0.2:3100/healthz` trả `200 OK`.

---

## 3. Chuyển Traffic trên Edge Caddy Server `103.75.185.136`

1. Kiểm tra từ `103.75.185.136` gọi qua WireGuard tới `10.0.0.2`:
   ```bash
   curl -fsS http://10.0.0.2:3100/healthz
   ```
2. Sao lưu `/etc/caddy/Caddyfile` hiện tại:
   ```bash
   cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak.$(date +%Y%m%d%H%M%S)"
   ```
3. Thay thế block `hrm.qtsgroup.vn { reverse_proxy localhost:5175 ... }` bằng nội dung trong [infra/caddy/hrm.qtsgroup.vn.caddy](../infra/caddy/hrm.qtsgroup.vn.caddy).
4. Kiểm tra cú pháp & reload không gián đoạn:
   ```bash
   caddy validate --config /etc/caddy/Caddyfile
   systemctl reload caddy
   curl -fsS https://hrm.qtsgroup.vn/healthz
   ```

---

## 4. Sao lưu tự động (Backup) & Giám sát (Observability)

- **Lịch sao lưu mã hóa mỗi ngày lúc 02:00 UTC** trên `192.168.1.101`:
  ```cron
  0 2 * * * /opt/qhrm/infra/scripts/backup-qhrm.sh >> /var/log/qhrm-backup.log 2>&1
  ```
- **Bật Prometheus Postgres Exporter** (tích hợp Grafana của hệ thống SSO):
  ```bash
  docker compose -f docker-compose.prod.yml --env-file .env.prod --profile observability up -d postgres-exporter
  ```
  Sử dụng cấu hình scrape mẫu tại [infra/observability/prometheus-qhrm.yml](../infra/observability/prometheus-qhrm.yml) và cảnh báo tại [infra/observability/alerts-qhrm.yml](../infra/observability/alerts-qhrm.yml).
