type Env = Readonly<Record<string, string | undefined>>;

export interface OutboxConfig {
  pollMs: number;
  batchSize: number;
  lockMs: number;
}

function readInt(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = (env[name] ?? '').trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return n;
}

/** OUTBOX_POLL_MS (plan section 12: <= 1 s), OUTBOX_BATCH_SIZE, OUTBOX_LOCK_MS; validated at boot. */
export function parseOutboxConfig(env: Env): OutboxConfig {
  return {
    pollMs: readInt(env, 'OUTBOX_POLL_MS', 500, 10, 60_000),
    batchSize: readInt(env, 'OUTBOX_BATCH_SIZE', 50, 1, 1000),
    lockMs: readInt(env, 'OUTBOX_LOCK_MS', 10_000, 100, 600_000),
  };
}
