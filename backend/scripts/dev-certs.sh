#!/usr/bin/env bash
# Throwaway DEVELOPMENT certificates for the compose stack (NFR-005, plan arch-microservices section 5.1).
# Runs inside the one-shot `certs-init` container (compose.yml), never on the host, so no openssl is needed there.
#
#   dev-certs.sh <output-dir>
#
# Creates one local CA and one server certificate per compose hostname. Each hostname gets its OWN directory, which
# compose mounts (subpath) into that container only, so no container sees another one's private key:
#   <out>/<name>/ca.pem                     the CA certificate (0444)
#   <out>/<name>/cert.pem, key.pem          server certificate and PKCS#8 key (key 0400)
#   <out>/mongo-*/mongo.pem                 certificate + key in one file, as mongod expects
#   <out>/kafka/keystore.pem                PKCS#8 key + certificate chain, as the Kafka PEM keystore expects
#   <out>/minio/public.crt, private.key     as MinIO's --certs-dir expects, plus CAs/ca.crt
# Keys are mode 0400 and owned by the uid of the container that reads them. Nothing here is a secret worth keeping:
# `docker compose down -v` deletes the volume, the next `up` makes new ones. The CA key is not kept at all.
# Production certificates come from the hosting platform (ADR-0009).
set -euo pipefail
umask 077

OUT="${1:?usage: dev-certs.sh <output-dir>}"
DAYS="${CERT_DAYS:-90}"
APP_UID="${APP_UID:-10001}"    # node services (see apps/*/Dockerfile)
KAFKA_UID="${KAFKA_UID:-1000}" # apache/kafka image: appuser
MONGO_UID="${MONGO_UID:-999}"  # mongo image: mongodb
MINIO_UID="${MINIO_UID:-65532}" # chainguard/minio: nonroot

# Keep existing certificates only while the CA and every server certificate stay valid for at least 7 more days;
# otherwise regenerate everything (the CA key is not kept, so partial renewal is impossible).
RENEW_SECS=604800
if [ -e "$OUT/.complete" ]; then
  valid=yes
  for crt in "$OUT"/*/cert.pem "$OUT"/api-gateway/ca.pem; do
    openssl x509 -in "$crt" -noout -checkend "$RENEW_SECS" >/dev/null 2>&1 || valid=no
  done
  if [ "$valid" = yes ]; then
    echo "certs: already generated and valid for more than 7 days, keeping them"
    exit 0
  fi
  echo "certs: expiring or unreadable, regenerating"
  # the folders are group-0 writable (see issue()), so this works with CAP_CHOWN only
  find "$OUT" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

openssl ecparam -name prime256v1 -genkey -noout -out "$WORK/ca.key"
openssl req -x509 -new -key "$WORK/ca.key" -sha256 -days "$DAYS" -subj "/CN=Juthoor dev CA (do not trust)" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -out "$WORK/ca.pem"

# issue <name> <uid> <extra SANs, comma separated, may be empty>
issue() {
  local name="$1" uid="$2" extra="${3:-}" dir="$OUT/$1" san="DNS:$1"
  [ -n "$extra" ] && san="$san,$extra"
  mkdir -p "$dir"
  openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out "$WORK/$name.key"
  openssl req -new -key "$WORK/$name.key" -subj "/CN=$name" -out "$WORK/$name.csr"
  printf 'subjectAltName=%s\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n' "$san" >"$WORK/$name.ext"
  openssl x509 -req -in "$WORK/$name.csr" -CA "$WORK/ca.pem" -CAkey "$WORK/ca.key" -CAcreateserial \
    -days "$DAYS" -sha256 -extfile "$WORK/$name.ext" -out "$WORK/$name.crt" 2>/dev/null

  cp "$WORK/ca.pem" "$dir/ca.pem"
  cp "$WORK/$name.crt" "$dir/cert.pem"
  cp "$WORK/$name.key" "$dir/key.pem"
  case "$name" in
    mongo-*) cat "$WORK/$name.crt" "$WORK/$name.key" >"$dir/mongo.pem" ;;
    kafka) cat "$WORK/$name.key" "$WORK/$name.crt" >"$dir/keystore.pem" ;;
    minio)
      cp "$WORK/$name.crt" "$dir/public.crt"
      cp "$WORK/$name.key" "$dir/private.key"
      mkdir -p "$dir/CAs"
      cp "$WORK/ca.pem" "$dir/CAs/ca.crt"
      ;;
  esac
  # Keys readable by the container's user only, the CA and certificates by everyone; then hand the folder over.
  # (chmod first, while root still owns the files; chown last keeps the modes.)
  # Directories 0575: read-only for the owning container, but group 0 (this root job, no DAC_OVERRIDE needed) can renew them.
  find "$dir" -type d -exec chmod 0575 {} +
  find "$dir" -type f -exec chmod 0400 {} +
  chmod 0444 "$dir/ca.pem" "$dir/cert.pem"
  [ -f "$dir/public.crt" ] && chmod 0444 "$dir/public.crt" "$dir/CAs/ca.crt"
  chown -R "$uid:0" "$dir"
  return 0
}

# The gateway is also reached from the host as https://localhost:3000 / 127.0.0.1 (production posture, compose.yml).
issue api-gateway "$APP_UID" "DNS:localhost,IP:127.0.0.1"
issue activity-service "$APP_UID"
issue verification-service "$APP_UID"
issue kafka "$KAFKA_UID"
issue mongo-activity "$MONGO_UID"
issue mongo-verification "$MONGO_UID"
issue minio "$MINIO_UID"

# Tools that only need to trust the CA (health checks, one-shot init jobs) read it from their own folders.
touch "$OUT/.complete"
chmod 0444 "$OUT/.complete"
echo "certs: generated a CA and $(ls "$OUT" | wc -l) service folders, valid ${DAYS} days"
