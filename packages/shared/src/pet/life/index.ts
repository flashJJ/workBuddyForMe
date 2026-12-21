export * from './bible';
export * from './book';
export * from './book-actions';
export * from './decision';
export * from './decision-log';

export const PET_LIFE_BIBLE_KEY_PREFIX = 'pet-life.bible.';
export const PET_LIFE_BOOK_KEY_PREFIX = 'pet-life.book.';
export const PET_LIFE_DECISIONS_KEY_PREFIX = 'pet-life.decisions.';

export function petLifeBibleKey(selfKey: string): string {
  return `${PET_LIFE_BIBLE_KEY_PREFIX}${selfKey}`;
}

export function petLifeBookKey(selfKey: string): string {
  return `${PET_LIFE_BOOK_KEY_PREFIX}${selfKey}`;
}

export function petLifeDecisionsKey(selfKey: string): string {
  return `${PET_LIFE_DECISIONS_KEY_PREFIX}${selfKey}`;
}
