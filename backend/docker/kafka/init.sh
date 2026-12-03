#!/usr/bin/env bash
# One-shot (compose service `kafka-init`): creates the topics and the ACLs (plan arch-microservices section 7, NFR-033).
# Production brokers have BROKER_CREATE_TOPICS=false, so the platform creates topics: this is that step.
#  - every event topic and its `<topic>.dlq` twin (3 partitions, replication 1 on a single node)
#  - DLQ retention 7 days; nobody but the operator (`admin`) can read a DLQ
#  - per service: produce on its own topics AND on `<consumed topic>.dlq`; consume only the subscribed topics with its
#    own consumer group. Nothing else (no create, delete, alter).
# Idempotent: topics use --if-not-exists, ACL adds are no-ops when present. Runs as admin over SASL_SSL.
set -euo pipefail
umask 077
: "${KAFKA_ADMIN_PASSWORD:?}"
[[ "$KAFKA_ADMIN_PASSWORD" =~ ^[0-9a-f]{32,}$ ]] || { echo "KAFKA_ADMIN_PASSWORD must be at least 32 lowercase hex characters" >&2; exit 1; }

BOOT=kafka:9093
CMD=/tmp/admin.properties
cat >"$CMD" <<CONFIG
security.protocol=SASL_SSL
sasl.mechanism=SCRAM-SHA-512
sasl.jaas.config=org.apache.kafka.common.security.scram.ScramLoginModule required username="admin" password="${KAFKA_ADMIN_PASSWORD}";
ssl.truststore.type=PEM
ssl.truststore.location=/certs/ca.pem
CONFIG
export KAFKA_HEAP_OPTS="-Xmx128m"
export KAFKA_LOG4J_OPTS="-Dlog4j2.configurationFile=file:/etc/kafka/docker/tools-log4j2.yaml"
BIN=/opt/kafka/bin

SUBMITTED=juthoor.activity.submitted.v1
ACTIVITY_DECIDED=juthoor.activity.decided.v1
ACCEPTED=juthoor.activity.accepted.v1
VERIFIED=juthoor.verification.decided.v1
DEFERRED=juthoor.verification.deferred.v1
DLQ_RETENTION_MS=604800000

for i in $(seq 1 30); do
  "$BIN/kafka-topics.sh" --bootstrap-server "$BOOT" --command-config "$CMD" --list >/dev/null 2>&1 && break
  [ "$i" = 30 ] && { echo "kafka-init: broker not reachable" >&2; exit 1; }
  sleep 2
done

for t in "$SUBMITTED" "$ACTIVITY_DECIDED" "$ACCEPTED" "$VERIFIED" "$DEFERRED"; do
  "$BIN/kafka-topics.sh" --bootstrap-server "$BOOT" --command-config "$CMD" --create --if-not-exists \
    --topic "$t" --partitions 3 --replication-factor 1
  "$BIN/kafka-topics.sh" --bootstrap-server "$BOOT" --command-config "$CMD" --create --if-not-exists \
    --topic "$t.dlq" --partitions 3 --replication-factor 1 --config "retention.ms=$DLQ_RETENTION_MS"
done

acl() { # principal, then operations/resources
  local who="$1"; shift
  "$BIN/kafka-acls.sh" --bootstrap-server "$BOOT" --command-config "$CMD" --add --force --allow-principal "User:$who" "$@"
}
produce() { acl "$1" --operation Write --operation Describe --topic "$2"; }
consume() { acl "$1" --operation Read --operation Describe --topic "$2"; acl "$1" --operation Read --group "$1"; }

# activity-service: publishes ActivitySubmitted/ActivityDecided/ActivityAccepted; consumes VerificationDecided/Deferred.
for t in "$SUBMITTED" "$ACTIVITY_DECIDED" "$ACCEPTED" "$VERIFIED.dlq" "$DEFERRED.dlq"; do produce activity-service "$t"; done
for t in "$VERIFIED" "$DEFERRED"; do consume activity-service "$t"; done

# verification-service: publishes VerificationDecided/Deferred; consumes ActivitySubmitted.
for t in "$VERIFIED" "$DEFERRED" "$SUBMITTED.dlq"; do produce verification-service "$t"; done
consume verification-service "$SUBMITTED"

echo "kafka-init: topics and ACLs in place"
"$BIN/kafka-acls.sh" --bootstrap-server "$BOOT" --command-config "$CMD" --list 2>/dev/null | grep -c "ALLOW" | sed 's/^/kafka-init: ACL entries: /'
