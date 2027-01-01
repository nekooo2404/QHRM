# HashiCorp Vault 1.18 Production Configuration (Raft Integrated Storage)
# Used by QHrm on 192.168.1.101 for per-Enterprise AES-256-GCM encryption keys & SSO HMAC secrets.
# Bound strictly to internal Docker bridge & 127.0.0.1:8209 on host.

ui = false
disable_mlock = false
cluster_name = "qhrm-vault-prod"

storage "raft" {
  path    = "/vault/file"
  node_id = "qhrm-vault-1"
}

listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = 1
}

api_addr     = "http://vault:8200"
cluster_addr = "https://vault:8201"

telemetry {
  prometheus_retention_time = "24h"
  disable_hostname          = true
}
