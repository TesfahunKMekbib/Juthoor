import { jest } from '@jest/globals';
import { Types } from 'mongoose';
import { createEnvelope } from '../../../../libs/contracts/index.js';
import { InMemoryEventBus } from '../../../../libs/messaging/index.js';
import { VerificationConsumer } from './verification-consumer.js';

const id = String(new Types.ObjectId());
const decided = (status: 'accepted' | 'rejected' = 'accepted', activityId = id) =>
  createEnvelope('VerificationDecided', activityId, 'verification-service', {
    status,
    reasonCode: status === 'accepted' ? null : 'verification.lowRelevance',
    decidedAt: '2026-11-25T10:00:00.000Z',
  });
const deferred = (attempt: number, reasonCode = 'processing.retrying') =>
  createEnvelope(
    'VerificationDeferred',
    id,
    'verification-service',
    { reasonCode, attempt },
    { eventIdSuffix: attempt },
  );
const tick = () => new Promise((r) => setImmediate(r));

/** Stands in for the conditional updates: first winning decide per activity, markPending only while waiting. */
function fakeActivities() {
  const state = { status: 'submitted', reason: null as string | null, decides: 0 };
  return {
    state,
    decide: jest.fn((_id: Types.ObjectId, to: string, reason: string | null) => {
      if (state.status === 'submitted' || state.status === 'pending_technical_processing') {
        state.status = to;
        state.reason = reason;
        state.decides += 1;
        return Promise.resolve({});
      }
      return Promise.resolve(null);
    }),
    markPending: jest.fn((_id: Types.ObjectId, reason: string) => {
      if (state.status === 'submitted') state.status = 'pending_technical_processing';
      else if (state.status !== 'pending_technical_processing' || state.reason === 'processing.failedPermanently') {
        return Promise.resolve(null);
      }
      state.reason = reason;
      return Promise.resolve({});
    }),
  };
}

function setup() {
  const bus = new InMemoryEventBus();
  const activities = fakeActivities();
  const consumer = new VerificationConsumer(activities as never, bus);
  consumer.onModuleInit();
  return { bus, activities, consumer };
}

describe('VerificationConsumer (plan step 5, FR-026-028)', () => {
  it('applies the decision from a delivered VerificationDecided event', async () => {
    const { bus, activities } = setup();
    await bus.publish(decided('rejected'));
    await tick();
    expect(activities.decide).toHaveBeenCalledWith(new Types.ObjectId(id), 'rejected', 'verification.lowRelevance');
    expect(activities.state.status).toBe('rejected');
  });

  it('is idempotent: a duplicate delivery decides once', async () => {
    const { bus, activities } = setup();
    await bus.publish(decided());
    await bus.publish(decided());
    await tick();
    expect(activities.decide).toHaveBeenCalledTimes(2);
    expect(activities.state.decides).toBe(1);
  });

  it('is order-insensitive: a Deferred arriving after the decision changes nothing', async () => {
    const { bus, activities } = setup();
    await bus.publish(decided());
    await bus.publish(deferred(1));
    await tick();
    expect(activities.state).toMatchObject({ status: 'accepted', reason: null });
  });

  it('is order-insensitive: Deferred before Decided still ends decided', async () => {
    const { bus, activities } = setup();
    await bus.publish(deferred(1));
    await bus.publish(decided());
    await tick();
    expect(activities.state.status).toBe('accepted');
  });

  it('a late "retrying" never overwrites failedPermanently, in any delivery order', async () => {
    const { bus, activities } = setup();
    await bus.publish(deferred(3, 'processing.failedPermanently'));
    await bus.publish(deferred(2));
    await bus.publish(deferred(1));
    await tick();
    expect(activities.state).toMatchObject({
      status: 'pending_technical_processing',
      reason: 'processing.failedPermanently',
    });
  });

  it('ignores events with an invalid activity id and unsubscribes on destroy', async () => {
    const { bus, activities, consumer } = setup();
    await consumer.onDecided(decided('accepted', 'not-an-id'));
    await consumer.onDeferred({ ...deferred(1), activityId: 'x' });
    expect(activities.decide).not.toHaveBeenCalled();
    expect(activities.markPending).not.toHaveBeenCalled();
    consumer.onModuleDestroy();
    await bus.publish(decided());
    await tick();
    expect(activities.decide).not.toHaveBeenCalled();
  });
});
