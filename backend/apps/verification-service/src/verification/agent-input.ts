import type { VerificationSubjectDto } from '../../../../libs/contracts/index.js';
import type { AgentInput } from './agent/prompts/index.js';

/** Only the subject fields the agent uses; no user id, status or photo refs reach it (NFR-007). */
export type AgentSubject = Pick<
  VerificationSubjectDto,
  'description' | 'answers' | 'amount' | 'doneAt' | 'emirate' | 'type'
>;

/**
 * Evidence for the agent (ADR-0012 section 6). Pure. Never includes coordinates, user ids or file names
 * (NFR-007, NFR-008). The activity type has no separate criteria list yet, so its English description is the
 * single evidence criterion `c1`; before/after is required when the type needs both photo kinds (FR-011).
 */
export function buildAgentInput(
  subject: AgentSubject,
  photos: { kind: string; mimeType: string; data: Uint8Array }[],
): AgentInput {
  const { type } = subject;
  return {
    type: {
      code: type.code,
      category: type.category,
      criteria: [{ id: 'c1', text: type.descriptionEn }],
      requiresBeforeAfter: type.neededKinds.includes('before') && type.neededKinds.includes('after'),
      environmentalCheck: type.category === 'other',
    },
    photos,
    description: subject.description,
    answers: Object.entries(subject.answers).map(([key, value]) => ({ key, value: String(value) })),
    amount: subject.amount,
    doneAtDate: subject.doneAt.slice(0, 10),
    emirate: subject.emirate,
  };
}
