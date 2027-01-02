# QHRM — Tài liệu Vận hành Production (Day-2 Operations Runbook)

Áp dụng cho cụm production **https://hrm.qtsgroup.vn** triển khai tại `/opt/qhrm` trên máy chủ **`192.168.1.101`** (WireGuard `10.0.0.2`, Edge Caddy `103.75.185.136`).

---

## 1. Lịch tự động đang chạy trên `192.168.1.101`

Cấu hình tại `/etc/cron.d/qhrm-ops` và xoay log tại `/etc/logrotate.d/qhrm-ops`:

| Lịch chạy | Script | Nhiệm vụ | Log |
| :--- | :--- | :--- | :--- |
| **02:00 hàng ngày** | `/opt/qhrm/infra/scripts/backup-qhrm.sh` | Sao lưu toàn bộ **PostgreSQL 16 + Vault Raft Snapshot + RustFS S3**, kiểm tra `SHA256SUMS`, giữ 30 ngày gần nhất (và tự đẩy off-site nếu cấu hình). | `/var/log/qhrm-backup.log` |
| **Mỗi 5 phút** | `/opt/qhrm/infra/scripts/health-watchdog.sh` | Kiểm tra 6/6 container `(healthy)`, trạng thái Vault Unsealed, HTTPS `200`, dung lượng ổ đĩa `< 85%`, tuổi bản backup `< 30h`, SSO Outbox DLQ `= 0`. Tự bắn cảnh báo chống spam nếu có lỗi. | `/var/log/qhrm-watchdog.log` |

---

## 2. Xử lý nhanh sau khi mất điện / khởi động lại server (30 giây)

Sau khi máy chủ `192.168.1.101` reboot, Docker tự bật lại 6 container, nhưng **HashiCorp Vault mặc định ở trạng thái Sealed** để bảo vệ khóa mã hóa. Chạy 2 bước sau:

```bash
# Bước 1: Kiểm tra trạng thái container & Vault
sudo docker ps --format 'table {{.Names}}\t{{.Status}}' | grep qhrm-prod
sudo docker exec -e VAULT_ADDR=http://127.0.0.1:8200 qhrm-prod-vault vault status

# Bước 2: Nếu Sealed = true, chạy unseal bằng các khóa Unseal Key đã lưu ngoại tuyến (đủ threshold)
sudo docker exec -e VAULT_ADDR=http://127.0.0.1:8200 qhrm-prod-vault vault operator unseal <UNSEAL_KEY_1>
sudo docker exec -e VAULT_ADDR=http://127.0.0.1:8200 qhrm-prod-vault vault operator unseal <UNSEAL_KEY_2>
sudo docker exec -e VAULT_ADDR=http://127.0.0.1:8200 qhrm-prod-vault vault operator unseal <UNSEAL_KEY_3>

# Bước 3: Xác minh toàn hệ thống xanh
sudo /opt/qhrm/infra/scripts/health-watchdog.sh
```

> [!CAUTION]
> Tuyệt đối lưu trữ bản sao **Vault Unseal Keys** và `BACKUP_ENCRYPTION_PASSPHRASE` tách biệt ngoài máy chủ `192.168.1.101` (VD: Password Manager doanh nghiệp / két sắt vật lý).

---

## 3. Kích hoạt Cảnh báo Telegram / Email & Backup Off-site

Thêm các biến tùy chọn vào `/opt/qhrm/.env.prod` (không cần rebuild image, cron tự đọc ngay kỳ chạy kế tiếp):

```bash
# Cảnh báo Telegram tức thì khi watchdog phát hiện sự cố hoặc backup lỗi
ALERT_TELEGRAM_BOT_TOKEN=123456:ABC...
ALERT_TELEGRAM_CHAT_ID=-100...

# Cảnh báo qua Email nội bộ (dùng thẳng SMTP mail.qtsgroup.vn của qhrm-prod-api)
ALERT_EMAIL_TO=hoabd@qtsgroup.vn

# Mã hóa file backup bằng AES-256-CBC (PBKDF2 200.000 vòng)
BACKUP_ENCRYPTION_PASSPHRASE=<mat-khau-manh-32-ky-tu>

# Tự động đẩy backup sang máy chủ NAS / S3 / cloud thứ hai (khuyến nghị bắt buộc cho vận hành nhiều năm)
QHRM_OFFSITE_RSYNC_TARGET=backup@192.168.1.200:/volume1/qhrm-backups/
# hoặc dùng rclone:
# QHRM_OFFSITE_RCLONE_REMOTE=r2:qts-qhrm-backups
```

---

## 4. Khôi phục dữ liệu khi gặp sự cố (Disaster Recovery)

```bash
# Liệt kê các bản sao lưu gần nhất
ls -lh /opt/qhrm-backups/

# Kiểm tra tính toàn vẹn SHA-256 của 1 bản backup
(cd /opt/qhrm-backups/latest && sha256sum -c SHA256SUMS)

# Khôi phục toàn bộ PostgreSQL + Vault Raft + RustFS S3
sudo /opt/qhrm/infra/scripts/restore-qhrm.sh /opt/qhrm-backups/<TIMESTAMP> --confirm
```

---

## 5. Giám sát Prometheus / Grafana (`postgres-exporter`)

Container `qhrm-prod-pg-exporter` chạy trên `127.0.0.1:9187/metrics` (bật bằng `--profile observability`):

```bash
cd /opt/qhrm
sudo docker compose -f docker-compose.prod.yml --env-file .env.prod --profile observability up -d postgres-exporter
curl -fsS http://127.0.0.1:9187/metrics | grep '^pg_up '
```

File scrape config & alert rules mẫu nằm tại:
- `infra/observability/prometheus-qhrm.yml`
- `infra/observability/alerts-qhrm.yml`

---

## 6. Checklist chạy song song kỳ lương đầu tiên (Parallel Run)

Trước khi bỏ hoàn toàn bảng Excel lương cũ:
1. Kiểm tra **Cài đặt → Chính sách bảo hiểm & thuế**: đúng mức trần BHXH, lương tối thiểu vùng (I/II/III/IV), giảm trừ bản thân & người phụ thuộc.
2. Kiểm tra **Chấm công → Chốt công tháng**: đối chiếu tổng công chuẩn, công thực tế, giờ OT ngày thường/cuối tuần/lễ/đêm.
3. Chạy tính lương nháp (`CALCULATED`) → đối chiếu 100% số tiền **Thực nhận**, **BHXH/BHYT/BHTN**, **Thuế TNCN** với file Excel cũ trên toàn bộ nhân sự.
4. Xuất thử **UNC Ngân hàng (VCB/TCB/BIDV)**, **BHXH D02-LT**, **Thuế 05/KK-TNCN**, và **Bút toán TT200/TT133** để kế toán xác nhận khớp mẫu nhập hệ thống ngân hàng & phần mềm kế toán.
5. Chuyển trạng thái **Duyệt → Khóa sổ (`LOCKED`)** và gửi phiếu lương PDF mã hóa hàng loạt cho nhân viên kiểm tra mật khẩu mở file.
