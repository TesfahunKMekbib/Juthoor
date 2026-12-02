import { matchRoute } from '../http/route-allowlist.js';
import type { ParticipantContext, ParticipantRequest, ParticipantResolver } from './participant.js';
import { ReplayGuard, verifyIdentity } from './gateway-signing.js';

/**
 * Service-side resolver: trusts only an identity the gateway signed for this method and route (plan section 3). A
 * missing, malformed, expired, forged, re-targeted or replayed signature identifies nobody, so the global guard
 * answers 401 `auth.required`. Controllers and ownership checks are unchanged; they keep using `@CurrentParticipant()`.
 */
export class GatewayParticipantResolver implements ParticipantResolver {
  constructor(
    private readonly key: string,
    private readonly replay: ReplayGuard = new ReplayGuard(),
    private readonly clock: () => number = Date.now,
  ) {}

  resolve(req: ParticipantRequest): ParticipantContext | null {
    const now = this.clock();
    const route = matchRoute(req.method ?? '', req.originalUrl ?? req.url ?? '');
    if (!route) return null; // only gateway-routed requests carry a gateway identity
    const result = verifyIdentity(this.key, req.headers, { method: req.method ?? '', route: route.template }, now);
    if (!result.ok) return null;
    if (!this.replay.firstUse(result.signature, now)) return null;
    return { participantId: result.participantId };
  }
}
