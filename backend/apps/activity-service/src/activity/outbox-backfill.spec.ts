import { jest } from '@jest/globals';
import { OutboxBackfill } from './outbox-backfill.js';

describe('OutboxBackfill', () => {
  it('repeats the batch until nothing is left and logs only a count', async () => {
    const backfill = jest
      .fn<() => Promise<number>>()
      .mockResolvedValueOnce(500)
      .mockResolvedValueOnce(3)
      .mockResolvedValue(0);
    await new OutboxBackfill({ backfillSubmittedEvents: backfill }).onApplicationBootstrap();
    expect(backfill).toHaveBeenCalledTimes(3);
  });

  it('never fails the boot: an error is logged and retried at the next boot', async () => {
    const backfill = jest.fn<() => Promise<number>>().mockRejectedValue(new Error('db'));
    await expect(
      new OutboxBackfill({ backfillSubmittedEvents: backfill }).onApplicationBootstrap(),
    ).resolves.toBeUndefined();
  });
});
