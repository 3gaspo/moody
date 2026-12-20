import assert from 'node:assert/strict';
import test from 'node:test';
import { changeEntry, EntryConflict, entryFields } from '../src/lib/journal';

const date = '2026-12-31';
const base = changeEntry(date, undefined, undefined, { moodId: 'tired', note: 'Morning' })!;
const mood = { ...entryFields(base), moodId: 'happy' };
const note = { ...entryFields(base), note: 'Evening' };

test('independent edits to the same date converge in either order', () => {
  for (const [first, second] of [[mood, note], [note, mood]]) {
    const current = changeEntry(date, base, base, first);
    const saved = changeEntry(date, current, base, second);
    assert.deepEqual(entryFields(saved), { moodId: 'happy', note: 'Evening' });
    assert.equal(changeEntry(date, saved, base, second), saved);
  }
});

test('a stale draft cannot overwrite, delete or recreate another revision', () => {
  const saved = changeEntry(date, base, base, note);
  assert.throws(() => changeEntry(date, saved, base, { ...note, note: 'Night' }), EntryConflict);
  assert.throws(() => changeEntry(date, saved, base), EntryConflict);
  assert.throws(() => changeEntry(date, undefined, base, mood), EntryConflict);
  assert.equal(changeEntry(date, saved, saved), undefined);
});
