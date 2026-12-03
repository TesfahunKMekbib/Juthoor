import https from 'node:https';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { aggregateHealth, httpHealthProbe, type HealthTarget } from './health.js';

const target = (name: string, url = 'http://svc:1'): HealthTarget => ({ name, url: new URL(url) });

describe('gateway health aggregation (plan section 3)', () => {
  it('is ok when every service is up', async () => {
    expect(await aggregateHealth([target('activity')], async () => true)).toEqual({
      status: 'ok',
      services: { activity: 'up' },
    });
  });

  it('is degraded when any service is down', async () => {
    const r = await aggregateHealth([target('activity'), target('verification')], async (t) => t.name === 'activity');
    expect(r).toEqual({ status: 'degraded', services: { activity: 'up', verification: 'down' } });
  });
});

describe('httpHealthProbe', () => {
  const servers: http.Server[] = [];
  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (s) =>
          new Promise<void>((r) => {
            s.closeAllConnections();
            s.close(() => r());
          }),
      ),
    );
  });
  const serve = async (handler: http.RequestListener): Promise<string> => {
    const s = http.createServer(handler);
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };

  it('is true for a 2xx /health, false for 5xx, hang and refused connections', async () => {
    const seen: string[] = [];
    const ok = await serve((req, res) => {
      seen.push(req.url ?? '');
      res.end('{}');
    });
    const bad = await serve((_req, res) => {
      res.statusCode = 500;
      res.end();
    });
    const hang = await serve(() => undefined);
    const probe = httpHealthProbe(undefined, 200);
    expect(await probe(target('a', ok))).toBe(true);
    expect(seen).toEqual(['/health']);
    expect(await probe(target('a', bad))).toBe(false);
    expect(await probe(target('a', hang))).toBe(false);
    expect(await probe(target('a', 'http://127.0.0.1:1'))).toBe(false);
  });

  it('applies the https agent to https targets only, so a mixed http/https setup still probes', async () => {
    const ok = await serve((_req, res) => res.end('{}'));
    expect(await httpHealthProbe(new https.Agent(), 500)(target('a', ok))).toBe(true);
  });
});
