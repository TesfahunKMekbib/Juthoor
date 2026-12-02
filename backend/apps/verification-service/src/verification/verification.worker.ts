import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { EventBus } from '../../../../libs/messaging/index.js';
import type { VerificationService } from './verification.service.js';

/**
 * ActivitySubmitted consumer plus background loop (FR-015, FR-028). The consumer always enqueues the job (idempotent:
 * one job per activity); only when the worker is enabled does it also attempt it immediately and sweep due jobs every
 * VERIFY_POLL_MS. Never starts the loop by itself in unit tests: only `start()` or Nest's onModuleInit (when enabled)
 * does, and `stop()` / onModuleDestroy (enableShutdownHooks) ends it after in-flight work finishes.
 */
export class VerificationWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('VerificationWorker');
  private timer: NodeJS.Timeout | undefined;
  private unsubscribe: (() => void) | undefined;
  private readonly inFlight = new Set<Promise<unknown>>();

  constructor(
    private readonly service: VerificationService,
    private readonly events: EventBus,
    private readonly options: { enabled: boolean; pollMs: number },
  ) {}

  onModuleInit(): void {
    if (this.options.enabled) this.start();
    else this.subscribe();
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  start(): void {
    if (this.timer) return;
    this.subscribe();
    this.timer = setInterval(() => void this.track(this.service.sweep()), this.options.pollMs);
    this.timer.unref();
    this.logger.log(`Verification worker started (poll ${this.options.pollMs} ms)`);
  }

  /** Idempotent. The handler decides per event whether the loop runs, so `start()` after a disabled boot works. */
  private subscribe(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.events.subscribe('ActivitySubmitted', (e) =>
      this.track(this.timer ? this.service.onSubmitted(e.activityId) : this.service.enqueue(e.activityId)),
    );
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    await Promise.allSettled([...this.inFlight]);
  }

  private track<T>(work: Promise<T>): Promise<T> {
    this.inFlight.add(work);
    const done = () => this.inFlight.delete(work);
    work.then(done, done);
    return work;
  }
}
