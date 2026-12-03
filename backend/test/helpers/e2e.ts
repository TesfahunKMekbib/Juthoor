// Shared e2e helpers (Slice 2). Throwaway MongoDB database only: the name is random and dropped by the caller.
import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import mongoose, { type Connection } from 'mongoose';
import sharp from 'sharp';
import type { ParticipantResolver } from '../../libs/common/identity/participant.js';
import type { InMemoryEventBus } from '../../libs/messaging/index.js';

/** HTTP response bodies are untyped JSON; assertions check their shape explicitly. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- e2e assertions on parsed JSON bodies
export type Json = any;

const SERVER_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/x';
export const DB_NAME = `juthoor_e2e_${randomBytes(6).toString('hex')}`;
export const MONGODB_URI = SERVER_URI.replace(/\/[^/?]*(\?|$)/, `/${DB_NAME}$1`);
export const KEY = randomBytes(32).toString('hex');
export const uniq = () => `key-${randomBytes(6).toString('hex')}`;

/**
 * The services read part of their settings (keys, AI_*, VERIFY_*, OUTBOX_*) from process.env, so tests set the
 * variables they need with this helper and restore them in afterAll.
 */
export function setEnv(vars: Record<string, string | undefined>): () => void {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

// ---- The three services inside this Jest process (plan arch-microservices T8, section 6) ----------------------------
// Test-only wiring: gateway (plaintext loopback), activity-service and verification-service run as three Nest apps on
// random ports, each with its OWN throwaway database, sharing one in-memory bus. Production entry points refuse this
// path: they accept only BROKER_PROVIDER=kafka and the injected bus is rejected when NODE_ENV=production.
export const SIGNING_KEY = randomBytes(32).toString('hex');
export const SERVICE_KEY = randomBytes(32).toString('hex');
let stackSeq = 0;
const dbUri = (db: string) => SERVER_URI.replace(/\/[^/?]*(\?|$)/, `/${db}$1`);

export interface Stack {
  /** The one in-memory bus the three services share. */
  bus: InMemoryEventBus;
  gateway: INestApplication;
  /** Gateway base URL with a trailing slash; every participant request of a test goes here. */
  gw: string;
  activity: INestApplication;
  /** Activity-service base URL with a trailing slash (internal API and signature checks only). */
  activityUrl: string;
  /** All verification-service instances on the verification database (index 0 is the primary). */
  verification: INestApplication[];
  verificationUrl: string;
  activityConn: Connection;
  verificationConn: Connection;
  activityDb: string;
  verificationDb: string;
  /** Starts another gateway in front of this stack's services (closed by `close`). */
  startGateway(
    over?: Record<string, string | undefined>,
    resolver?: ParticipantResolver,
  ): Promise<{ app: INestApplication; base: string }>;
  /** Starts another verification-service instance on the same database (NFR-027). */
  startVerification(over?: Record<string, string | undefined>): Promise<INestApplication>;
  /** Closes every app, drops both databases and restores the environment. */
  close(): Promise<void>;
}

export interface StackOptions {
  gateway?: Record<string, string | undefined>;
  activity?: Record<string, string | undefined>;
  verification?: Record<string, string | undefined>;
  /** process.env overrides for this stack (AI_*, VERIFY_*, UPLOAD_*, OUTBOX_*). Restored by `close`. */
  processEnv?: Record<string, string | undefined>;
  resolver?: ParticipantResolver;
  /** Seed the activity types (default true). */
  seed?: boolean;
}

export async function bootStack(options: StackOptions = {}): Promise<Stack> {
  const n = ++stackSeq;
  const activityDb = `${DB_NAME}_a${n}`;
  const verificationDb = `${DB_NAME}_v${n}`;
  const closers: Array<() => Promise<void>> = [];
  // The services use the env object they are given; process.env only matters for values read when a module file
  // loads (the upload limits in the controller decorators), so both get the same settings.
  const shared: Record<string, string | undefined> = {
    UPLOAD_MAX_FILE_MB: '1',
    UPLOAD_MAX_FILES: '6',
    OUTBOX_POLL_MS: '50',
    AI_PROVIDER: 'mock',
    AI_MOCK_MODE: 'fixed',
    ...options.processEnv,
  };
  const restore = setEnv(shared);
  // Imported only now: the controllers read UPLOAD_* from process.env when their module loads.
  const { InMemoryEventBus } = await import('../../libs/messaging/index.js');
  const { createGatewayApp } = await import('../../apps/api-gateway/src/gateway.bootstrap.js');
  const { createActivityServiceApp } = await import('../../apps/activity-service/src/activity-service.bootstrap.js');
  const { createVerificationServiceApp } =
    await import('../../apps/verification-service/src/verification-service.bootstrap.js');
  const bus = new InMemoryEventBus();
  const dropDatabases = async () => {
    for (const db of [activityDb, verificationDb]) {
      const c = await mongoose.createConnection(dbUri(db)).asPromise();
      try {
        await c.dropDatabase();
      } finally {
        await c.close();
      }
    }
  };
  const cleanup = async () => {
    for (const close of closers.reverse()) await close().catch(() => undefined);
    restore();
    await dropDatabases().catch(() => undefined);
  };

  try {
    const activity = (
      await createActivityServiceApp(
        {
          ...shared,
          NODE_ENV: 'development',
          GATEWAY_SIGNING_KEY: SIGNING_KEY,
          INTERNAL_SERVICE_KEY: SERVICE_KEY,
          LOCATION_ENCRYPTION_KEY: KEY,
          MONGODB_URI: dbUri(activityDb),
          ...options.activity,
        },
        { eventBus: bus, logger: false },
      )
    ).app;
    await activity.listen(0, '127.0.0.1');
    closers.push(() => activity.close());
    const activityUrl = urlOf(activity);
    const activityBase = activityUrl.replace(/\/$/, '');
    const restoreUrl = setEnv({ ACTIVITY_SERVICE_URL: activityBase });
    closers.push(async () => restoreUrl());

    const verification: INestApplication[] = [];
    const startVerification = async (over: Record<string, string | undefined> = {}) => {
      const app = (
        await createVerificationServiceApp(
          {
            ...shared,
            NODE_ENV: 'development',
            INTERNAL_SERVICE_KEY: SERVICE_KEY,
            ACTIVITY_SERVICE_URL: activityBase,
            MONGODB_URI: dbUri(verificationDb),
            ...options.verification,
            ...over,
          },
          { eventBus: bus, logger: false },
        )
      ).app;
      await app.listen(0, '127.0.0.1');
      closers.push(() => app.close());
      verification.push(app);
      return app;
    };
    await startVerification();
    const verificationUrl = urlOf(verification[0]!);

    const gatewayEnv = (over: Record<string, string | undefined> = {}) => ({
      NODE_ENV: 'development',
      JUTHOOR_DEV_PARTICIPANT: 'true',
      GATEWAY_SIGNING_KEY: SIGNING_KEY,
      ACTIVITY_SERVICE_URL: activityBase,
      VERIFICATION_SERVICE_URL: verificationUrl.replace(/\/$/, ''),
      // Load-style suites share one dev participant; the rate-limit tests turn it back on (plan section 3.1).
      RATE_LIMIT_ENABLED: 'false',
      UPLOAD_MAX_FILE_MB: '1',
      UPLOAD_MAX_FILES: '6',
      ...options.gateway,
      ...over,
    });
    const startGateway = async (over?: Record<string, string | undefined>, resolver?: ParticipantResolver) => {
      const { app } = await createGatewayApp(gatewayEnv(over), {
        logger: false,
        ...((resolver ?? options.resolver) ? { resolver: (resolver ?? options.resolver)! } : {}),
      });
      await app.listen(0, '127.0.0.1');
      closers.push(() => app.close());
      return { app, base: urlOf(app) };
    };
    const { app: gateway, base: gw } = await startGateway();

    const activityConn = activity.get<Connection>(getConnectionToken());
    const verificationConn = verification[0]!.get<Connection>(getConnectionToken());
    if (options.seed !== false) {
      const { seedActivityTypes } = await import('../../apps/activity-service/src/dev/seed.js');
      await seedActivityTypes(activity.get(getModelToken('ActivityType')));
    }
    return {
      bus,
      gateway,
      gw,
      activity,
      activityUrl,
      verification,
      verificationUrl,
      activityConn,
      verificationConn,
      activityDb,
      verificationDb,
      startGateway,
      startVerification,
      async close() {
        // Apps first (no worker can recreate a dropped database), then drop only this stack's own random databases.
        await cleanup();
        expect(activityDb).toMatch(/^juthoor_e2e_[0-9a-f]{12}_a\d+$/);
        expect(verificationDb).toMatch(/^juthoor_e2e_[0-9a-f]{12}_v\d+$/);
      },
    };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

export const urlOf = (a: INestApplication) =>
  `http://127.0.0.1:${(a.getHttpServer().address() as { port: number }).port}/`;

/** Id of the seeded activity type with this code (read from the activity database). */
export async function typeIdOf(stack: Stack, code: string): Promise<string> {
  const t = await stack.activityConn.collection('activityTypes').findOne({ code });
  return String(t!._id);
}

export async function makeJpeg(): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 30, g: 140, b: 60 } } })
    .jpeg()
    .toBuffer();
}

export async function postActivity(
  base: string,
  data: unknown,
  photos: Buffer[],
  key: string | undefined,
): Promise<{ status: number; body: Json }> {
  const form = new FormData();
  form.append('data', JSON.stringify(data));
  photos.forEach((p, i) => form.append('photos', new Blob([new Uint8Array(p)], { type: 'image/jpeg' }), `p${i}.jpg`));
  const headers: Record<string, string> = {};
  if (key !== undefined) headers['Idempotency-Key'] = key;
  const res = await fetch(`${base}api/activities`, { method: 'POST', body: form, headers });
  return { status: res.status, body: await res.json() };
}

export async function getJson(base: string, path: string): Promise<{ status: number; body: Json }> {
  const res = await fetch(`${base}api${path}`);
  return { status: res.status, body: await res.json() };
}

/** Polls `read` until `done` accepts the value; fails with the last value after `timeoutMs` (no fixed sleeps). */
export async function waitFor<T>(
  read: () => Promise<T>,
  done: (v: T) => boolean,
  timeoutMs = 10_000,
  stepMs = 25,
): Promise<T> {
  const end = Date.now() + timeoutMs;
  let last = await read();
  while (!done(last)) {
    if (Date.now() > end) throw new Error(`waitFor timed out; last value: ${JSON.stringify(last)}`);
    await new Promise((r) => setTimeout(r, stepMs));
    last = await read();
  }
  return last;
}
