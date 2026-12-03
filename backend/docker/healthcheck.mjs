// Container HEALTHCHECK (plan arch-microservices section 5): GET the service's own health URL on loopback.
// HTTPS (verified against TLS_CA_FILE, TLS 1.2+, certificate name = SERVICE_NAME) when TLS_CERT_FILE is set, else HTTP.
// Exits 0 on a 2xx answer, 1 otherwise. Prints nothing (no values, no paths).
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const port = Number(process.env.HEALTH_PORT ?? process.env.PORT ?? '3000');
const path = process.env.HEALTH_PATH ?? '/health';
const tls = Boolean(process.env.TLS_CERT_FILE);
const options = { host: '127.0.0.1', port, path, method: 'GET', timeout: 4000 };
let request;
try {
  request = tls
    ? https.request(
        {
          ...options,
          ca: readFileSync(process.env.TLS_CA_FILE ?? ''),
          servername: process.env.SERVICE_NAME,
          minVersion: 'TLSv1.2',
          rejectUnauthorized: true,
        },
        (res) => {
          res.resume();
          process.exit(res.statusCode >= 200 && res.statusCode < 300 ? 0 : 1);
        },
      )
    : http.request(options, (res) => {
        res.resume();
        process.exit(res.statusCode >= 200 && res.statusCode < 300 ? 0 : 1);
      });
} catch {
  process.exit(1);
}
request.on('timeout', () => request.destroy());
request.on('error', () => process.exit(1));
request.end();
