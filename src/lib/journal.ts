import { appStorage, isGuestSession } from '@3gaspo/app-ui/guestSession';
import type { MoodEntry } from '../types';

export type EntryFields = Pick<MoodEntry, 'moodId' | 'note'>;

export class EntryConflict extends Error {
  constructor() {
    super('This entry changed in another tab. Your edits are still here.');
  }
}

export function journalKey(uid: string): string {
  return `moody_entries_${uid}`;
}

export function readJournal(uid: string): Record<string, MoodEntry> {
  return JSON.parse(appStorage.getItem(journalKey(uid)) ?? '{}');
}

export async function changeJournal(
  uid: string,
  change: (entries: Record<string, MoodEntry>) => void,
): Promise<Record<string, MoodEntry>> {
  const key = journalKey(uid);
  const write = () => {
    const entries = readJournal(uid);
    change(entries);
    appStorage.setItem(key, JSON.stringify(entries));
  };
  if (!isGuestSession && navigator.locks) await navigator.locks.request(key, write);
  else write();
  return readJournal(uid);
}

export function entryFields(entry?: MoodEntry): EntryFields {
  return { moodId: entry?.moodId ?? null, note: entry?.note ?? '' };
}

export function changeEntry(date: string, existing: MoodEntry | undefined, previous: MoodEntry | undefined, requested?: EntryFields): MoodEntry | undefined {
  if (!requested) {
    if (existing && (!previous || existing.createdAt !== previous.createdAt || existing.updatedAt !== previous.updatedAt
      || existing.note !== previous.note || existing.moodId !== previous.moodId)) throw new EntryConflict();
    return undefined;
  }
  if (previous && (!existing || existing.createdAt !== previous.createdAt)) throw new EntryConflict();
  const fields = editEntry(entryFields(existing), entryFields(previous), requested);
  if (!fields.note && !fields.moodId) return undefined;
  if (existing && existing.note === fields.note && existing.moodId === fields.moodId) return existing;
  const now = new Date().toISOString();
  return { id: date, date, ...fields, createdAt: existing?.createdAt ?? now, updatedAt: now };
}

export function editEntry(current: EntryFields, previous: EntryFields, requested: EntryFields): EntryFields {
  function apply<T>(saved: T, before: T, after: T): T {
    if (after === before) return saved;
    if (saved !== before && saved !== after) throw new EntryConflict();
    return after;
  }
  return {
    moodId: apply(current.moodId, previous.moodId, requested.moodId),
    note: apply(current.note, previous.note, requested.note.trim()),
  };
}
