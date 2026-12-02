import type { Producer } from '../contracts/index.js';
import { type BrokerConfig, BrokerConfigError, type KafkaBusConfig, parseBrokerConfig } from './kafka-config.js';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The bus rule of the separate processes (plan arch-microservices sections 2 and 5, T8). An in-memory bus lives inside
 * one process, so two services started on their own would never see each other's events (an accepted submission
 * would sit in "submitted" forever). Therefore a service entry point accepts only `BROKER_PROVIDER=kafka`, with no
 * default, and `BROKER_SELF_PRODUCER` must name the service itself. The in-memory bus stays available to the
 * test harness only, through a code-level override that no environment variable can switch on (`MessagingModule`).
 */
export function requireSeparateProcessBroker(env: Env, service: Producer): KafkaBusConfig {
  const config: BrokerConfig = parseBrokerConfig(env);
  if (config.provider !== 'kafka') {
    throw new BrokerConfigError(
      'broker.invalidProvider',
      `BROKER_PROVIDER must be "kafka" for ${service}: the in-memory bus cannot connect separate processes (it is for tests only).`,
    );
  }
  if (config.self !== service) {
    throw new BrokerConfigError('broker.invalidValue', `BROKER_SELF_PRODUCER must be "${service}" for this service.`);
  }
  return config;
}
