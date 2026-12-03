#!/usr/bin/env bash
# Kafka broker for compose (plan arch-microservices sections 5.1 and 7). KRaft, one combined node.
#  - Only one network listener: CLIENT on 9093 = SASL_SSL (SCRAM-SHA-512, TLS 1.2+). No PLAINTEXT listener is reachable
#    from other containers: the controller (9094) and inter-broker (9095) listeners are bound to 127.0.0.1 inside this
#    container, so only a process in this container can use them (also the health check).
#  - SCRAM users (admin + one per service) are written into the cluster metadata when the data directory is first
#    formatted. Changing a password later needs `docker compose down -v` (or kafka-configs).
#  - ACLs are enforced (StandardAuthorizer, deny by default). They are created by the `kafka-init` service.
# The config file is written to /tmp (tmpfs); passwords come from the environment, never from files in the image.
set -euo pipefail
umask 077

: "${KAFKA_ADMIN_PASSWORD:?}" "${KAFKA_ACTIVITY_PASSWORD:?}" "${KAFKA_VERIFICATION_PASSWORD:?}"
# Passwords go into a SCRAM spec and a JAAS line: only lowercase hex (openssl rand -hex 24), 32+ characters, is accepted.
for v in KAFKA_ADMIN_PASSWORD KAFKA_ACTIVITY_PASSWORD KAFKA_VERIFICATION_PASSWORD; do
  [[ "${!v}" =~ ^[0-9a-f]{32,}$ ]] || { echo "$v must be at least 32 lowercase hex characters (openssl rand -hex 24)" >&2; exit 1; }
done
CONF=/tmp/server.properties
cat >"$CONF" <<CONFIG
process.roles=broker,controller
node.id=1
controller.quorum.voters=1@127.0.0.1:9094
listeners=CLIENT://0.0.0.0:9093,CONTROLLER://127.0.0.1:9094,BROKER://127.0.0.1:9095
advertised.listeners=CLIENT://kafka:9093,BROKER://127.0.0.1:9095
inter.broker.listener.name=BROKER
controller.listener.names=CONTROLLER
listener.security.protocol.map=CLIENT:SASL_SSL,CONTROLLER:PLAINTEXT,BROKER:PLAINTEXT
sasl.enabled.mechanisms=SCRAM-SHA-512
listener.name.client.scram-sha-512.sasl.jaas.config=org.apache.kafka.common.security.scram.ScramLoginModule required;
ssl.keystore.type=PEM
ssl.keystore.location=/certs/keystore.pem
ssl.enabled.protocols=TLSv1.3,TLSv1.2
authorizer.class.name=org.apache.kafka.metadata.authorizer.StandardAuthorizer
allow.everyone.if.no.acl.found=false
super.users=User:admin;User:ANONYMOUS
auto.create.topics.enable=false
delete.topic.enable=true
log.dirs=/var/lib/kafka/data
num.partitions=3
offsets.topic.replication.factor=1
transaction.state.log.replication.factor=1
transaction.state.log.min.isr=1
share.coordinator.state.topic.replication.factor=1
share.coordinator.state.topic.min.isr=1
group.initial.rebalance.delay.ms=0
log.retention.hours=168
CONFIG

export LOG_DIR=/tmp/kafka-logs
export KAFKA_LOG4J_OPTS="-Dlog4j2.configurationFile=file:/etc/kafka/docker/log4j2.yaml -Dkafka.logs.dir=/tmp/kafka-logs"
export KAFKA_HEAP_OPTS="${KAFKA_HEAP_OPTS:--Xms384m -Xmx384m}"

# Format only on first start. Kafka 4.x rejects `--ignore-formatted` when the (random) cluster id differs from the one
# already stored, so a recreated container on an existing volume must skip formatting altogether.
if [[ ! -f /var/lib/kafka/data/meta.properties ]]; then
  /opt/kafka/bin/kafka-storage.sh format -t "$(/opt/kafka/bin/kafka-storage.sh random-uuid | tail -n 1)" -c "$CONF" \
    --add-scram "SCRAM-SHA-512=[name=admin,password=${KAFKA_ADMIN_PASSWORD}]" \
    --add-scram "SCRAM-SHA-512=[name=activity-service,password=${KAFKA_ACTIVITY_PASSWORD}]" \
    --add-scram "SCRAM-SHA-512=[name=verification-service,password=${KAFKA_VERIFICATION_PASSWORD}]" >/dev/null
fi

exec /opt/kafka/bin/kafka-server-start.sh "$CONF"
