/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { appStorage, guestUser, isGuestSession } from '@3gaspo/app-ui/guestSession';
import { clearAccountOnboarding, startAccountOnboarding } from '@3gaspo/app-ui/accountOnboarding';
import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';
import { DEFAULT_THEME } from '@3gaspo/app-ui/themePreference';
import {
  Mood,
  MoodEntry,
  AppSettings,
  UserSession,
  AuthProviderInterface,
  DataProviderInterface
} from '../types';
import { firebaseReady, auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { changeJournal, changeEntry, EntryConflict, entryFields, journalKey, readJournal, type EntryFields } from '../lib/journal';
import {
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut as fbSignOut
} from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  runTransaction,
  query,
  orderBy,
  getDocs,
  getDoc,
  limit,
  writeBatch,
  setDoc,
  updateDoc,
  deleteDoc,
  where
} from 'firebase/firestore';

const AuthContext = createContext<AuthProviderInterface | null>(null);
const DataContext = createContext<DataProviderInterface | null>(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};

export const useData = () => {
  const context = useContext(DataContext);
  if (!context) throw new Error('useData must be used within a DataProvider');
  return context;
};

type Draft = EntryFields & {
  revision: number;
  origin: { entry?: MoodEntry };
  error?: string;
  conflict?: boolean;
};

// One instance per authenticated session and tab, shared by Home and Calendar.
function useJournalEditor() {
  const { saveEntry } = useData();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [pending, setPending] = useState<Record<string, number>>({});
  const revision = React.useRef(0);
  const writes = React.useRef(new Map<string, { revision: number; result: Promise<boolean> }>());
  const active = React.useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function edit(date: string, fields: EntryFields, original: MoodEntry | undefined) {
    const draft: Draft = { ...fields, revision: ++revision.current, origin: drafts[date]?.origin ?? { entry: original } };
    setDrafts(all => ({ ...all, [date]: draft }));
    return draft;
  }

  // Rebase only after the user has seen the saved version and chosen their edits.
  // Saving still compares against this exact version in case it changes again.
  function keepChanges(date: string, saved: MoodEntry) {
    const draft = drafts[date];
    const before = entryFields(draft.origin.entry);
    const next: Draft = {
      revision: ++revision.current, origin: { entry: saved },
      note: draft.note.trim() === before.note ? saved.note : draft.note,
      moodId: draft.moodId === before.moodId ? saved.moodId : draft.moodId,
    };
    setDrafts(all => ({ ...all, [date]: next }));
    return next;
  }

  function discard(date: string) {
    setDrafts(all => {
      const next = { ...all };
      delete next[date];
      return next;
    });
  }

  function commit(date: string, draft = drafts[date]): Promise<boolean> {
    if (!draft) return Promise.resolve(true);
    const prior = writes.current.get(date);
    if (prior?.revision === draft.revision) return prior.result;
    setPending(all => ({ ...all, [date]: draft.revision }));
    const result = (prior?.result ?? Promise.resolve()).then(async () => {
      if (!active.current) return false;
      const previous = draft.origin.entry;
      const requested = entryFields(previous);
      // A newer revision may share an earlier in-flight edit. Only rebase fields we submitted.
      const saved = await saveEntry(date, draft.moodId, draft.note, previous);
      draft.origin.entry = saved && {
        ...saved,
        moodId: draft.moodId === requested.moodId ? requested.moodId : saved.moodId,
        note: draft.note.trim() === requested.note ? requested.note : saved.note,
      };
      setDrafts(all => {
        if (all[date]?.revision !== draft.revision) return all;
        const next = { ...all };
        delete next[date];
        return next;
      });
      return true;
    }).catch(error => {
      const message = error instanceof EntryConflict ? error.message : 'Could not save entry. Try again.';
      setDrafts(all => all[date]?.revision !== draft.revision ? all
        : { ...all, [date]: { ...draft, error: message, conflict: error instanceof EntryConflict } });
      return false;
    }).finally(() => {
      if (writes.current.get(date)?.revision === draft.revision) {
        writes.current.delete(date);
        setPending(all => ({ ...all, [date]: 0 }));
      }
    });
    writes.current.set(date, { revision: draft.revision, result });
    return result;
  }

  return { drafts, pending, edit, discard, commit, keepChanges };
}

const EditorContext = createContext<ReturnType<typeof useJournalEditor> | null>(null);
function JournalEditor({ children }: { children: React.ReactNode }) {
  const editor = useJournalEditor();
  return <EditorContext.Provider value={editor}>{children}</EditorContext.Provider>;
}
export function useEditor() {
  const editor = useContext(EditorContext);
  if (!editor) throw Error('Missing journal editor');
  return editor;
}

export const Providers: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // --- AUTH STATE ---
  const [user, setUser] = useState<UserSession | null>(null);
  const session = React.useRef(user);
  session.current = user;
  const [journalGeneration, resetEditor] = useState(0);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionLoadError, setSessionLoadError] = useState(false);

  // --- DATA STATE ---
  const [moods, setMoods] = useState<Mood[]>([]);
  const [entries, setEntries] = useState<Record<string, MoodEntry>>({});
  const [settings, setSettings] = useState<AppSettings>({ theme: DEFAULT_THEME });
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  // --- DETERMINATION OF MODE ---
  const isFirebaseMode = firebaseReady && auth !== null && db !== null;

  // --- LOCAL AUTH IMPLEMENTATION ---
  useEffect(() => {
    try {
      if (isGuestSession) {
        setUser(guestUser);
        setAuthLoading(false);
        return;
      }
      if (!isFirebaseMode) {
        // Local Auth initialization
        const signedOutFlag = appStorage.getItem('moody_local_signed_out');
        const savedUser = appStorage.getItem('moody_local_user');

        if (signedOutFlag === 'true') {
          setUser(null);
        } else if (savedUser) {
          setUser(JSON.parse(savedUser));
        } else {
          // First launch: Create default local user and sign them in
          const defaultUser = { uid: 'local-user-id', email: 'local-user@example.com' };
          appStorage.setItem('moody_local_user', JSON.stringify(defaultUser));
          appStorage.removeItem('moody_local_signed_out');
          setUser(defaultUser);
        }
        setAuthLoading(false);
      } else {
        // Firebase Auth initialization
        const unsubscribe = onAuthStateChanged(auth!, (firebaseUser: any) => {
          if (firebaseUser) {
            setUser({
              uid: firebaseUser.uid,
              email: firebaseUser.email || 'user@firebase.com'
            });
          } else {
            setUser(null);
          }
          setAuthLoading(false);
        }, (err: any) => {
          setSessionLoadError(true);
          setAuthLoading(false);
        });
        return () => unsubscribe();
      }
    } catch (error) {
      console.error("Could not load session:", error);
      setSessionLoadError(true);
      setAuthLoading(false);
    }
  }, [isFirebaseMode]);

  const signUp = async (email: string, password: string): Promise<UserSession> => {
    setAuthError(null);
    if (!isFirebaseMode) {
      const newUser = { uid: `local-${Date.now()}`, email };
      appStorage.setItem('moody_local_user', JSON.stringify(newUser));
      appStorage.removeItem('moody_local_signed_out');
      startAccountOnboarding(newUser.uid);
      setUser(newUser);
      return newUser;
    } else {
      try {
        const result = await createUserWithEmailAndPassword(auth!, email, password);
        const newUser = {
          uid: result.user.uid,
          email: result.user.email || email
        };
        startAccountOnboarding(newUser.uid);
        setUser(newUser);
        return newUser;
      } catch (err: any) {
        setAuthError(err.message);
        throw err;
      }
    }
  };

  const signIn = async (email: string, password: string): Promise<UserSession> => {
    setAuthError(null);
    if (!isFirebaseMode) {
      const existingUser = { uid: `local-${email.replace(/[^a-zA-Z0-9]/g, '')}`, email };
      appStorage.setItem('moody_local_user', JSON.stringify(existingUser));
      appStorage.removeItem('moody_local_signed_out');
      setUser(existingUser);
      return existingUser;
    } else {
      try {
        const result = await signInWithEmailAndPassword(auth!, email, password);
        const loggedUser = {
          uid: result.user.uid,
          email: result.user.email || email
        };
        setUser(loggedUser);
        return loggedUser;
      } catch (err: any) {
        setAuthError(err.message);
        throw err;
      }
    }
  };

  const signOut = async (): Promise<void> => {
    setAuthError(null);
    if (!isFirebaseMode) {
      appStorage.setItem('moody_local_signed_out', 'true');
      appStorage.removeItem('moody_local_user');
      clearAccountOnboarding();
      setUser(null);
    } else {
      try {
        await fbSignOut(auth!);
        clearAccountOnboarding();
        setUser(null);
      } catch (err: any) {
        setAuthError(err.message);
        throw err;
      }
    }
  };

  const clearError = () => {
    setAuthError(null);
  };

  // --- DATA SYNCHRONIZATION AND MUTATIONS ---
  const defaultMoodsSeed = useMemo(() => [
    { id: 'happy', name: 'Happy', color: '#22c55e', order: 0 },
    { id: 'good', name: 'Good', color: '#84cc16', order: 1 },
    { id: 'okay', name: 'Okay', color: '#fef08a', order: 2 },
    { id: 'bad', name: 'Bad', color: '#f97316', order: 3 },
    { id: 'tired', name: 'Tired', color: '#3b82f6', order: 4 },
    { id: 'sad', name: 'Sad', color: '#a855f7', order: 5 },
    { id: 'depressed', name: 'Depressed', color: '#6b7280', order: 6 },
    { id: 'stressed', name: 'Stressed', color: '#facc15', order: 7 },
    { id: 'angry', name: 'Angry', color: '#ef4444', order: 8 },
  ], []);

  // Sync data whenever user or database changes
  useEffect(() => {
    if (!user) {
      setMoods([]);
      setEntries({});
      setSettings({ theme: DEFAULT_THEME });
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    setDataError(null);

    if (!isFirebaseMode) {
      try {
        // Local Database initialization & sync
        const uid = user.uid;
        const moodsKey = `moody_moods_${uid}`;
        const entriesKey = journalKey(uid);
        const settingsKey = `moody_settings_${uid}`;

        // Initialize Settings
        let localSettings: AppSettings = { theme: DEFAULT_THEME };
        const savedSettings = appStorage.getItem(settingsKey);
        if (savedSettings) {
          const saved: Partial<AppSettings> = JSON.parse(savedSettings);
          localSettings = { ...saved, theme: saved.theme ?? DEFAULT_THEME };
        } else {
          appStorage.setItem(settingsKey, JSON.stringify(localSettings));
        }
        setSettings(localSettings);

        // Only a new account gets defaults. An empty saved palette is intentional.
        const savedMoods = appStorage.getItem(moodsKey);
        const firstConnection = savedSettings === null && savedMoods === null && appStorage.getItem(entriesKey) === null;
        const now = new Date().toISOString();
        const localMoods: Mood[] = savedMoods !== null
          ? JSON.parse(savedMoods)
          : firstConnection ? defaultMoodsSeed.map(m => ({ ...m, createdAt: now, updatedAt: now })) : [];
        if (savedMoods === null) appStorage.setItem(moodsKey, JSON.stringify(localMoods));
        setMoods(localMoods);

        // Initialize Entries
        setEntries(readJournal(uid));
        setDataLoading(false);

        if (!isGuestSession) {
          const syncJournal = (event: StorageEvent) => {
            if (event.storageArea !== localStorage || (event.key !== entriesKey && event.key !== moodsKey && event.key !== null)) return;
            try {
              if (event.key === entriesKey || event.key === null) setEntries(readJournal(uid));
              if (event.key === moodsKey || event.key === null) setMoods(JSON.parse(appStorage.getItem(moodsKey) ?? '[]'));
            } catch (error) {
              console.error('Could not reload Moody data:', error);
              setDataError('Could not load data.');
            }
          };
          window.addEventListener('storage', syncJournal);
          return () => window.removeEventListener('storage', syncJournal);
        }
      } catch (error) {
        console.error("Could not load Moody data:", error);
        setDataError("Could not load data.");
        setDataLoading(false);
      }
    } else {
      const uid = user.uid;
      let active = true;
      const unsubscribers: (() => void)[] = [];
      const loaded = new Set<string>();
      const ready = (name: string) => {
        if (!active) return;
        loaded.add(name);
        if (loaded.size === 3) setDataLoading(false);
      };
      const fail = (error: unknown) => {
        if (!active) return;
        console.error('Could not load Moody data:', error);
        setDataError('Could not load data.');
        setDataLoading(false);
      };
      const initialize = async () => {
        const settingsRef = doc(db!, 'users', uid, 'settings', 'main');
        const savedSettings = await getDoc(settingsRef);
        if (!active) return;
        if (!savedSettings.exists()) {
          const [existingMoods, existingEntries] = await Promise.all([
            getDocs(query(collection(db!, 'users', uid, 'moods'), limit(1))),
            getDocs(query(collection(db!, 'users', uid, 'entries'), limit(1))),
          ]);
          if (!active) return;
          const batch = writeBatch(db!);
          if (existingMoods.empty && existingEntries.empty) {
            const now = new Date().toISOString();
            defaultMoodsSeed.forEach(m => batch.set(doc(db!, 'users', uid, 'moods', m.id), { ...m, createdAt: now, updatedAt: now }));
          }
          batch.set(settingsRef, { theme: DEFAULT_THEME }, { merge: true });
          await batch.commit();
        }
        if (!active) return;
        unsubscribers.push(onSnapshot(settingsRef, snapshot => {
          if (!active) return;
          const saved = snapshot.data() as Partial<AppSettings> | undefined;
          setSettings({ ...saved, theme: saved?.theme ?? DEFAULT_THEME });
          ready('settings');
        }, fail));
        unsubscribers.push(onSnapshot(query(collection(db!, 'users', uid, 'moods'), orderBy('order')), snapshot => {
          if (!active) return;
          setMoods(snapshot.docs.map(item => item.data() as Mood));
          ready('moods');
        }, fail));
        unsubscribers.push(onSnapshot(collection(db!, 'users', uid, 'entries'), snapshot => {
          if (!active) return;
          setEntries(Object.fromEntries(snapshot.docs.map(item => [item.id, item.data() as MoodEntry])));
          ready('entries');
        }, fail));
      };
      initialize().catch(fail);
      return () => { active = false; unsubscribers.forEach(unsubscribe => unsubscribe()); };
    }
  }, [user, isFirebaseMode, defaultMoodsSeed]);

  // --- MUTATION IMPLEMENTATIONS ---

  const addMood = async (name: string, color: string): Promise<void> => {
    if (!user) return;
    const uid = user.uid;
    const nameLower = name.trim().toLowerCase();

    // Validate uniqueness case-insensitively
    const isDuplicate = moods.some(m => m.name.toLowerCase() === nameLower);
    if (isDuplicate) {
      throw new Error('A mood with this name already exists.');
    }

    const newId = `mood-${Date.now()}`;
    const now = new Date().toISOString();
    const newMood: Mood = {
      id: newId,
      name: name.trim(),
      color,
      order: moods.length,
      createdAt: now,
      updatedAt: now
    };

    if (!isFirebaseMode) {
      const moodsKey = `moody_moods_${uid}`;
      const updatedMoods = [...moods, newMood];
      appStorage.setItem(moodsKey, JSON.stringify(updatedMoods));
      setMoods(updatedMoods);
    } else {
      const { doc, setDoc } = await import('firebase/firestore');
      try {
        await setDoc(doc(db!, 'users', uid, 'moods', newId), newMood);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/moods/${newId}`);
      }
    }
  };

  const updateMood = async (id: string, name: string, color: string): Promise<void> => {
    if (!user) return;
    const uid = user.uid;
    const nameLower = name.trim().toLowerCase();

    // Validate uniqueness case-insensitively excluding itself
    const isDuplicate = moods.some(m => m.id !== id && m.name.toLowerCase() === nameLower);
    if (isDuplicate) {
      throw new Error('A mood with this name already exists.');
    }

    const now = new Date().toISOString();

    if (!isFirebaseMode) {
      const moodsKey = `moody_moods_${uid}`;
      const updatedMoods = moods.map(m => {
        if (m.id === id) {
          return { ...m, name: name.trim(), color, updatedAt: now };
        }
        return m;
      });
      appStorage.setItem(moodsKey, JSON.stringify(updatedMoods));
      setMoods(updatedMoods);
    } else {
      const { doc, updateDoc } = await import('firebase/firestore');
      try {
        await updateDoc(doc(db!, 'users', uid, 'moods', id), {
          name: name.trim(),
          color,
          updatedAt: now
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/moods/${id}`);
      }
    }
  };

  const deleteMood = async (id: string): Promise<void> => {
    if (!user) return;
    const uid = user.uid;

    if (!isFirebaseMode) {
      const moodsKey = `moody_moods_${uid}`;
      setEntries(await changeJournal(uid, current => {
        const savedMoods: Mood[] = JSON.parse(appStorage.getItem(moodsKey) ?? '[]');
        const remainingMoods = savedMoods.filter(mood => mood.id !== id)
          .map((mood, order) => ({ ...mood, order }));
        const updatedAt = new Date().toISOString();
        for (const [date, entry] of Object.entries(current)) {
          if (entry.moodId === id) current[date] = { ...entry, moodId: null, updatedAt };
        }
        appStorage.setItem(moodsKey, JSON.stringify(remainingMoods));
        setMoods(remainingMoods);
      }));
    } else {
      try {
        const writes: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];

        // Fetch affected historical entries to update their moodId to null
        const entriesQuery = query(
          collection(db!, 'users', uid, 'entries'),
          where('moodId', '==', id)
        );
        const querySnapshot = await getDocs(entriesQuery);
        const now = new Date().toISOString();
        
        querySnapshot.forEach((docSnap: any) => {
          writes.push(batch => batch.update(docSnap.ref, {
            moodId: null,
            updatedAt: now
          }));
        });

        // Reorder remaining moods to avoid order breakage
        const remaining = moods.filter(m => m.id !== id);
        remaining.forEach((m, index) => {
          const mRef = doc(db!, 'users', uid, 'moods', m.id);
          writes.push(batch => batch.update(mRef, { order: index }));
        });

        // Keep the mood until its history has been neutralized; rejected batches can be retried.
        writes.push(batch => batch.delete(doc(db!, 'users', uid, 'moods', id)));
        for (let offset = 0; offset < writes.length; offset += 400) {
          const batch = writeBatch(db!);
          writes.slice(offset, offset + 400).forEach(write => write(batch));
          await batch.commit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/moods`);
      }
    }
  };

  const writeEntry = async (date: string, previous?: MoodEntry, fields?: EntryFields) => {
    if (!user || session.current !== user) throw new Error('Session changed.');
    const uid = user.uid;
    if (!isFirebaseMode) {
      let saved: MoodEntry | undefined;
      const journal = await changeJournal(uid, current => {
        if (session.current !== user) throw new Error('Session changed.');
        saved = changeEntry(date, current[date], previous, fields);
        if (saved) current[date] = saved;
        else delete current[date];
      });
      if (session.current === user) setEntries(journal);
      return saved;
    }
    const ref = doc(db!, 'users', uid, 'entries', date);
    return runTransaction(db!, async tx => {
      const snapshot = await tx.get(ref);
      if (session.current !== user) throw new Error('Session changed.');
      const current = snapshot.data() as MoodEntry | undefined;
      const next = changeEntry(date, current, previous, fields);
      if (next !== current) {
        if (next) tx.set(ref, next);
        else tx.delete(ref);
      }
      return next;
    });
  };

  const saveEntry: DataProviderInterface['saveEntry'] = (date, moodId, note, previous) =>
    writeEntry(date, previous, { moodId, note });
  const deleteEntry: DataProviderInterface['deleteEntry'] = async (date, previous) => {
    await writeEntry(date, previous);
  };

  const resetMoods = async (): Promise<void> => {
    if (!user) return;
    const uid = user.uid;

    const now = new Date().toISOString();
    const reseededMoods = defaultMoodsSeed.map(m => ({
      ...m,
      createdAt: now,
      updatedAt: now
    }));

    if (!isFirebaseMode) {
      const moodsKey = `moody_moods_${uid}`;
      appStorage.setItem(moodsKey, JSON.stringify(reseededMoods));
      setMoods(reseededMoods);
    } else {
      try {
        const moodsSnap = await getDocs(collection(db!, 'users', uid, 'moods'));
        const batch = writeBatch(db!);

        moodsSnap.forEach((docSnap: any) => {
          batch.delete(docSnap.ref);
        });

        defaultMoodsSeed.forEach(m => {
          const mRef = doc(db!, 'users', uid, 'moods', m.id);
          batch.set(mRef, {
            id: m.id,
            name: m.name,
            color: m.color,
            order: m.order,
            createdAt: now,
            updatedAt: now
          });
        });

        await batch.commit();
        setMoods(reseededMoods);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/moods`);
      }
    }
  };

  const updateThemeSetting = async (theme: 'light' | 'dark'): Promise<void> => {
    if (!user) return;
    const uid = user.uid;

    if (!isFirebaseMode) {
      const settingsKey = `moody_settings_${uid}`;
      const newSettings = { ...settings, theme };
      appStorage.setItem(settingsKey, JSON.stringify(newSettings));
      setSettings(newSettings);
    } else {
      try {
        await setDoc(doc(db!, 'users', uid, 'settings', 'main'), { theme }, { merge: true });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/settings/main`);
      }
    }
  };

  const clearHistory = async (): Promise<void> => {
    if (!user) return;
    const uid = user.uid;

    if (!isFirebaseMode) {
      setEntries(await changeJournal(uid, current => {
        for (const date of Object.keys(current)) delete current[date];
      }));
    } else {
      try {
        const querySnapshot = await getDocs(collection(db!, 'users', uid, 'entries'));
        const chunks: any[] = [];
        let currentChunk: any[] = [];
        
        querySnapshot.forEach((docSnap: any) => {
          currentChunk.push(docSnap.ref);
          if (currentChunk.length >= 400) {
            chunks.push(currentChunk);
            currentChunk = [];
          }
        });
        if (currentChunk.length > 0) {
          chunks.push(currentChunk);
        }

        for (const chunk of chunks) {
          const batch = writeBatch(db!);
          chunk.forEach((ref: any) => batch.delete(ref));
          await batch.commit();
        }
        setEntries({});
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/entries`);
      }
    }
  };

  const resetAll = async (): Promise<void> => {
    if (!user) return;
    const uid = user.uid;

    const now = new Date().toISOString();
    const reseededMoods = defaultMoodsSeed.map(m => ({
      ...m,
      createdAt: now,
      updatedAt: now
    }));

    if (!isFirebaseMode) {
      const moodsKey = `moody_moods_${uid}`;
      const settingsKey = `moody_settings_${uid}`;

      const emptyJournal = await changeJournal(uid, current => {
        appStorage.setItem(moodsKey, JSON.stringify(reseededMoods));
        appStorage.setItem(settingsKey, JSON.stringify({ theme: DEFAULT_THEME }));
        for (const date of Object.keys(current)) delete current[date];
      });

      setMoods(reseededMoods);
      setEntries(emptyJournal);
      setSettings({ theme: DEFAULT_THEME });
    } else {
      try {
        // Delete all entries and moods
        const entriesSnap = await getDocs(collection(db!, 'users', uid, 'entries'));
        const moodsSnap = await getDocs(collection(db!, 'users', uid, 'moods'));

        const batch = writeBatch(db!);

        entriesSnap.forEach((docSnap: any) => {
          batch.delete(docSnap.ref);
        });

        moodsSnap.forEach((docSnap: any) => {
          batch.delete(docSnap.ref);
        });

        // Reseed default moods and reset theme in the same batch
        defaultMoodsSeed.forEach(m => {
          const mRef = doc(db!, 'users', uid, 'moods', m.id);
          batch.set(mRef, {
            id: m.id,
            name: m.name,
            color: m.color,
            order: m.order,
            createdAt: now,
            updatedAt: now
          });
        });

        const settingsRef = doc(db!, 'users', uid, 'settings', 'main');
        batch.set(settingsRef, { theme: DEFAULT_THEME });

        await batch.commit();
        setMoods(reseededMoods);
        setEntries({});
        setSettings({ theme: DEFAULT_THEME });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
      }
    }
  };

  // --- THEME REFLECTION ---
  useEffect(() => {
    if (settings.theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [settings.theme]);

  const authValue = useMemo<AuthProviderInterface>(() => ({
    user,
    loading: authLoading,
    error: authError,
    loadError: sessionLoadError,
    signUp,
    signIn,
    resetPassword: isFirebaseMode ? email => sendPasswordResetEmail(auth!, email) : undefined,
    signOut,
    clearError
  }), [user, authLoading, authError, sessionLoadError]);

  const dataValue = useMemo<DataProviderInterface>(() => ({
    moods,
    entries,
    loading: dataLoading,
    error: dataError,
    settings,
    addMood,
    updateMood,
    deleteMood,
    resetMoods,
    saveEntry,
    deleteEntry,
    updateThemeSetting,
    clearHistory: async () => { await clearHistory(); if (session.current === user) resetEditor(n => n + 1); },
    resetAll: async () => { await resetAll(); if (session.current === user) resetEditor(n => n + 1); }
  }), [user, moods, entries, dataLoading, dataError, settings]);

  return (
    <AuthContext.Provider value={authValue}>
      <DataContext.Provider value={dataValue}>
        <React.Fragment key={JSON.stringify([isFirebaseMode, user?.uid, journalGeneration])}>
          <JournalEditor>{children}</JournalEditor>
        </React.Fragment>
      </DataContext.Provider>
    </AuthContext.Provider>
  );
};
