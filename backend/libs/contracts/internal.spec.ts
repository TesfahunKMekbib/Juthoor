import { parseVerificationSubject, type VerificationSubjectDto } from './internal.js';

const subject = (): VerificationSubjectDto => ({
  id: 'a1',
  status: 'submitted',
  description: 'd',
  doneAt: '2026-11-24T00:00:00.000Z',
  answers: { n: 1, s: 'x' },
  amount: { value: 2, unit: 'trees' },
  emirate: 'Dubai',
  photos: [{ id: 'p1', kind: 'photo', mimeType: 'image/jpeg' }],
  type: { code: 'TREE', category: 'planting', descriptionEn: 'Plant', neededKinds: ['photo'] },
});

describe('parseVerificationSubject', () => {
  it('accepts a well-formed subject and drops unknown fields (no coordinates or user ids pass through)', () => {
    const parsed = parseVerificationSubject({ ...subject(), userId: 'u', coordinates: { lat: 1 } });
    expect(parsed).toEqual(subject());
    expect(JSON.stringify(parsed)).not.toMatch(/coordinates|userId/);
  });

  it('accepts a null amount (category other without a quantity)', () => {
    expect(parseVerificationSubject({ ...subject(), amount: null })?.amount).toBeNull();
  });

  it.each([
    ['not an object', 'x'],
    ['null', null],
    ['missing id', { ...subject(), id: undefined }],
    ['bad date', { ...subject(), doneAt: 'nope' }],
    ['non-record answers', { ...subject(), answers: [] }],
    ['object answer value', { ...subject(), answers: { a: {} } }],
    ['bad amount', { ...subject(), amount: { value: 'x', unit: 'u' } }],
    ['undefined amount', { ...subject(), amount: undefined }],
    ['photos not an array', { ...subject(), photos: {} }],
    ['bad photo ref', { ...subject(), photos: [{ id: 1 }] }],
    ['missing type', { ...subject(), type: undefined }],
    ['bad neededKinds', { ...subject(), type: { ...subject().type, neededKinds: [1] } }],
    ['type missing code', { ...subject(), type: { ...subject().type, code: 1 } }],
  ])('rejects %s', (_n, value) => {
    expect(parseVerificationSubject(value)).toBeNull();
  });
});
