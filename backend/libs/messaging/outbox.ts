import { Logger } from '@nestjs/common';
import type { EventEnvelope } from '../contracts/index.js';
import type { EventBus } from './event-bus.js';

/** One pending event stored with its owning document (activity or job), plan section 3 "Outbox". */
export interface OutboxEntry {
  /** Id of the owning document; lets the store find the embedded entry to mark. */
  ownerId: string;
  envelope: EventEnvelope;
}

/**
 * Port over the persisted outbox. The Mongo adapter (T4) keeps entries as an embedded array written in the
 * same single-document update as the state change, so the write is atomic without transactions.
 */
export interface OutboxStore {
  /** Oldest unsent entries first. */
  findPending(limit: number): Promise<OutboxEntry[]>;
  /** Idempotent: marking an already-sent entry is a no-op. */
  markSent(ownerId: string, eventId: string, at: Date): Promise<void>;
  /**
   * Counts a failed publish. After `maxAttempts` failures the entry is parked (left unpublished, `failedAt` set) and
   * never returned by `findPending` again; returns true when this call parked it (poison entry, needs a human).
   */
  recordFailure?(ownerId: string, eventId: string, maxAttempts: number, at: Date): Promise<boolean>;
  /** Removes entries published before `olderThan` (data minimisation, NFR-004); returns how many were removed. */
  purgePublished?(olderThan: Date): Promise<number>;
}

export interface OutboxRelayOptions {
  pollMs: number;
  batchSize: number;
  /** Failed publishes before an entry is parked. Default 10. */
  maxAttempts?: number;
  /** Published entries older than this are removed. Default 24 h. */
  retentionMs?: number;
}

export const DEFAULT_OUTBOX_MAX_ATTEMPTS = 10;
export const DEFAULT_OUTBOX_RETENTION_MS = 24 * 60 * 60 * 1000;
/** Purging scans published entries, so it runs at most this often. */
const PURGE_EVERY_MS = 10 * 60 * 1000;

export interface RelayResult {
  sent: number;
  failed: number;
}

/**
 * Polls the outbox, publishes each pending event and then marks it sent: at-least-once delivery. If marking
 * fails after a successful publish the event is published again on the next run, so consumers must be
 * idempotent (activityId / eventId). A publish failure leaves the entry pending and is retried next run;
 * it never blocks the other entries. Logs only eventId, never the payload.
 */
export class OutboxRelay {
  private readonly logger = new Logger('OutboxRelay');
  private timer: NodeJS.Timeout | undefined;
  private current: Promise<RelayResult> | undefined;
  private lastPurge = 0;

  constructor(
    private readonly store: OutboxStore,
    private readonly bus: EventBus,
    private readonly options: OutboxRelayOptions,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** One relay pass. A call while a pass is running joins it instead of starting a second one. */
  runOnce(): Promise<RelayResult> {
    this.current ??= this.pass().finally(() => {
      this.current = undefined;
    });
    return this.current;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.runOnce().catch(() => undefined), this.options.pollMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.current?.catch(() => undefined);
  }

  private async pass(): Promise<RelayResult> {
    const result: RelayResult = { sent: 0, failed: 0 };
    let pending: OutboxEntry[];
    try {
      pending = await this.store.findPending(this.options.batchSize);
    } catch {
      this.logger.error('Outbox read failed');
      return result;
    }
    for (const entry of pending) {
      const { eventId } = entry.envelope;
      try {
        await this.bus.publish(entry.envelope);
        await this.store.markSent(entry.ownerId, eventId, this.now());
        result.sent += 1;
      } catch (err) {
        result.failed += 1;
        this.logger.error(`Outbox relay failed (eventId=${eventId}): ${err instanceof Error ? err.name : 'error'}`);
        await this.recordFailure(entry);
      }
    }
    await this.purge();
    return result;
  }

  /** Poison entries are parked after maxAttempts so one bad event cannot be retried forever. Logs the eventId only. */
  private async recordFailure(entry: OutboxEntry): Promise<void> {
    if (!this.store.recordFailure) return;
    const max = this.options.maxAttempts ?? DEFAULT_OUTBOX_MAX_ATTEMPTS;
    try {
      if (await this.store.recordFailure(entry.ownerId, entry.envelope.eventId, max, this.now())) {
        this.logger.error(`Outbox entry parked after ${max} failed publishes (eventId=${entry.envelope.eventId})`);
      }
    } catch {
      this.logger.error(`Outbox failure count not saved (eventId=${entry.envelope.eventId})`);
    }
  }

  private async purge(): Promise<void> {
    const at = this.now().getTime();
    if (!this.store.purgePublished || at - this.lastPurge < PURGE_EVERY_MS) return;
    this.lastPurge = at;
    try {
      const retention = this.options.retentionMs ?? DEFAULT_OUTBOX_RETENTION_MS;
      await this.store.purgePublished(new Date(at - retention));
    } catch {
      this.logger.error('Outbox purge failed');
    }
  }
}

/** Test and single-process store; the first-sent entry is never returned again. */
export class InMemoryOutboxStore implements OutboxStore {
  private readonly entries: { entry: OutboxEntry; sentAt: Date | null; failures: number; parked: boolean }[] = [];

  add(entry: OutboxEntry): void {
    this.entries.push({ entry, sentAt: null, failures: 0, parked: false });
  }

  findPending(limit: number): Promise<OutboxEntry[]> {
    return Promise.resolve(
      this.entries
        .filter((e) => e.sentAt === null && !e.parked)
        .slice(0, limit)
        .map((e) => e.entry),
    );
  }

  markSent(ownerId: string, eventId: string, at: Date): Promise<void> {
    const found = this.entries.find((e) => e.entry.ownerId === ownerId && e.entry.envelope.eventId === eventId);
    if (found) found.sentAt ??= at;
    return Promise.resolve();
  }

  recordFailure(ownerId: string, eventId: string, maxAttempts: number): Promise<boolean> {
    const found = this.entries.find((e) => e.entry.ownerId === ownerId && e.entry.envelope.eventId === eventId);
    if (!found || found.sentAt || found.parked) return Promise.resolve(false);
    found.failures += 1;
    found.parked = found.failures >= maxAttempts;
    return Promise.resolve(found.parked);
  }

  purgePublished(olderThan: Date): Promise<number> {
    const before = this.entries.length;
    this.entries.splice(0, before, ...this.entries.filter((e) => !(e.sentAt && e.sentAt < olderThan)));
    return Promise.resolve(before - this.entries.length);
  }

  isParked(eventId: string): boolean {
    return this.entries.find((e) => e.entry.envelope.eventId === eventId)?.parked ?? false;
  }

  sentAt(eventId: string): Date | null | undefined {
    return this.entries.find((e) => e.entry.envelope.eventId === eventId)?.sentAt;
  }
}
