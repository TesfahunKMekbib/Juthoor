import http from 'node:http';
import https from 'node:https';

export type ServiceState = 'up' | 'down';

export interface HealthTarget {
  name: string;
  /** Fixed from configuration (never from a request). */
  url: URL;
}

export interface HealthReport {
  status: 'ok' | 'degraded';
  services: Record<string, ServiceState>;
}

export type HealthProbe = (target: HealthTarget) => Promise<boolean>;

/** `GET <service>/health` must answer 2xx within the timeout. Bodies are drained and never logged. */
export function httpHealthProbe(agent: http.Agent | https.Agent | undefined, timeoutMs = 2000): HealthProbe {
  return (target) =>
    new Promise<boolean>((resolve) => {
      const url = new URL('/health', target.url);
      const lib = url.protocol === 'https:' ? https : http;
      const req = lib.request(
        url,
        { method: 'GET', ...(agent && url.protocol === 'https:' ? { agent } : {}), timeout: timeoutMs },
        (res) => {
          res.resume();
          resolve((res.statusCode ?? 500) >= 200 && (res.statusCode ?? 500) < 300);
        },
      );
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve(false));
      req.end();
    });
}

/** Aggregates the probes: any service down means `degraded` (served as 503). */
export async function aggregateHealth(targets: readonly HealthTarget[], probe: HealthProbe): Promise<HealthReport> {
  const states = await Promise.all(targets.map(async (t) => [t.name, (await probe(t)) ? 'up' : 'down'] as const));
  const services = Object.fromEntries(states) as Record<string, ServiceState>;
  const allUp = states.every(([, s]) => s === 'up');
  return { status: allUp ? 'ok' : 'degraded', services };
}
