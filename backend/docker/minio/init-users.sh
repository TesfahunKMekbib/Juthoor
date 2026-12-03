#!/usr/bin/env bash
# One-shot (compose service `minio-users`, plan arch-microservices sections 5.4 and 7): creates the scoped identity that
# activity-service uses. It may only Get/Put/Delete objects in bucket `evidence`, plus ListBucket on that bucket (the
# adapter needs it: without it a missing photo is answered 403 instead of 404). It cannot create or delete buckets, nor
# touch users or policies. Runs with the root credential, which only minio, minio-init and this job receive.
set -euo pipefail
: "${MINIO_ROOT_USER:?}" "${MINIO_ROOT_PASSWORD:?}" "${STORAGE_ACCESS_KEY_ID:?}" "${STORAGE_SECRET_ACCESS_KEY:?}"
for v in MINIO_ROOT_PASSWORD STORAGE_SECRET_ACCESS_KEY; do
  [[ "${!v}" =~ ^[0-9a-f]{32,}$ ]] || { echo "$v must be at least 32 lowercase hex characters (openssl rand -hex 24)" >&2; exit 1; }
done
[ "$STORAGE_ACCESS_KEY_ID" != "$MINIO_ROOT_USER" ] || { echo "STORAGE_ACCESS_KEY_ID must differ from MINIO_ROOT_USER" >&2; exit 1; }

export MC_CONFIG_DIR=/tmp/mc SSL_CERT_FILE=/certs/ca.pem
export MC_HOST_local="https://${MINIO_ROOT_USER}:${MINIO_ROOT_PASSWORD}@minio:9000"

mc admin policy create local evidence-rw /policy/evidence-rw.json >/dev/null
mc admin user add local "$STORAGE_ACCESS_KEY_ID" "$STORAGE_SECRET_ACCESS_KEY" >/dev/null
if ! out=$(mc admin policy attach local evidence-rw --user "$STORAGE_ACCESS_KEY_ID" 2>&1); then
  [[ "$out" == *"already"* ]] || { echo "policy attach failed" >&2; exit 1; }
fi
echo "minio-users: user created, policy evidence-rw attached"
