#!/usr/bin/env bash
# Broker is ready when it answers on the loopback-only inter-broker listener (inside this container).
KAFKA_HEAP_OPTS="-Xmx128m" KAFKA_LOG4J_OPTS="-Dlog4j2.configurationFile=file:/etc/kafka/docker/tools-log4j2.yaml" \
  /opt/kafka/bin/kafka-broker-api-versions.sh --bootstrap-server 127.0.0.1:9095 >/dev/null 2>&1
