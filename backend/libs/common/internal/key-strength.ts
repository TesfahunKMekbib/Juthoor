export const MIN_DISTINCT_KEY_CHARS = 10;

/** A guessable key (one repeated character, a few distinct characters) is no secret at all. */
export const isLowEntropyKey = (key: string): boolean => new Set(key).size < MIN_DISTINCT_KEY_CHARS;
