/**
 * PURPOSE: Phase 44 — Auth-Gated Offline-First Firestore Cross-Device Sync Engine.
 * WHY THIS EXISTS: Keeps all 8 learner stores (progress, FSRS media cards, word stages,
 *                  word notes, bookmarks, tone stats, custom lessons, subtitle sync)
 *                  automatically synchronized across devices when signed in with Google,
 *                  while preserving 100% offline-first functionality and zero Firestore
 *                  network calls when signed out.
 */

import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe
} from 'firebase/firestore';
import {
  auth,
  db,
  FIREBASE_CONSOLE_QUOTA_URL,
  handleFirestoreError,
  isQuotaExceededError,
  logOut,
  OperationType,
  signInWithGoogle
} from './firebaseClient.ts';
import { progressStore, type ProgressSnapshot } from './progressStore.ts';
import { mediaCardStore, type MediaFlashcard } from './mediaCardStore.ts';
import { wordStatusStore } from './wordStatusStore.ts';
import { wordNotesStore } from './wordNotesStore.ts';
import { toneStatsStore } from './toneStatsStore.ts';
import { bookmarkStore, type SavedSentenceBookmark } from './bookmarkStore.ts';
import { customLessonStore, type CustomLessonRecord } from './customLessonStore.ts';
import { subtitleTimingStore } from './subtitleTimingOffset.ts';
import {
  buildProgressSectionFields,
  computeSyncDigest,
  fromCloudBookmarkDoc,
  fromCloudCustomLessonDoc,
  fromCloudMediaCardDoc,
  makeSafeDocId,
  mergeBookmarkLists,
  mergeCustomLessonLists,
  mergeMediaCardLists,
  mergeProgressSnapshots,
  mergeSubtitleSyncMaps,
  mergeToneStatsMaps,
  mergeWordNotesMaps,
  mergeWordStatusMaps,
  normalizeCustomLessonDocId,
  sanitizeHttpUrl,
  sanitizeSubtitleSyncMap,
  sanitizeToneStats,
  sanitizeWordNotes,
  sanitizeWordStatuses,
  SYNC_LIMITS,
  toCloudBookmarkPayload,
  toCloudCustomLessonPayload,
  toCloudMediaCardPayload,
  truncateStr,
  type SyncSectionId
} from './cloudSyncMerger.ts';

export type CloudSyncStatus = 'signed-out' | 'syncing' | 'synced' | 'offline' | 'error';

export interface CloudSyncState {
  authReady: boolean;
  user: {
    uid: string;
    email: string;
    displayName: string;
    photoURL: string;
    emailVerified: boolean;
  } | null;
  status: CloudSyncStatus;
  lastSyncedAt: number | null;
  errorMessage: string | null;
  quotaExceeded: boolean;
  quotaUpgradeUrl: string;
}

const DEBOUNCE_MS = 1800;

class CloudSyncEngine {
  private state: CloudSyncState = {
    authReady: false,
    user: null,
    status: 'signed-out',
    lastSyncedAt: null,
    errorMessage: null,
    quotaExceeded: false,
    quotaUpgradeUrl: FIREBASE_CONSOLE_QUOTA_URL
  };

  private initialized = false;
  private activeUid: string | null = null;
  private isApplyingRemote = false;
  private listeners: Array<(state: CloudSyncState) => void> = [];
  private remoteHydratedListeners: Array<() => void> = [];

  private firestoreUnsubs: Unsubscribe[] = [];
  private storeUnsubs: Array<() => void> = [];
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

  // Track known remote existence & digests to guarantee create-vs-update rules compliance and no-op skip
  private remoteSectionsExist = new Set<SyncSectionId>();
  private lastSectionDigest = new Map<SyncSectionId, string>();
  private remoteCardDigests = new Map<string, string>();
  private remoteBookmarkDigests = new Map<string, string>();
  private remoteLessonDigests = new Map<string, string>();

  public init(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    onAuthStateChanged(auth, (firebaseUser) => {
      void this.handleAuthChange(firebaseUser);
    });
  }

  public getState(): CloudSyncState {
    return { ...this.state };
  }

  public subscribe(fn: (state: CloudSyncState) => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  public onRemoteHydrated(fn: () => void): () => void {
    this.remoteHydratedListeners.push(fn);
    return () => {
      this.remoteHydratedListeners = this.remoteHydratedListeners.filter((l) => l !== fn);
    };
  }

  private emitState(patch: Partial<CloudSyncState>) {
    this.state = { ...this.state, ...patch };
    const snap = this.getState();
    this.listeners.forEach((fn) => fn(snap));
  }

  private emitRemoteHydrated() {
    this.remoteHydratedListeners.forEach((fn) => fn());
  }

  public async signIn(): Promise<void> {
    this.emitState({ errorMessage: null, quotaExceeded: false });
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/popup-closed-by-user|cancelled-popup-request/i.test(msg)) {
        return;
      }
      this.emitState({
        status: this.activeUid ? 'error' : 'signed-out',
        errorMessage: 'Sign-in could not complete. Please allow the Google popup and try again.'
      });
    }
  }

  public async signOutUser(): Promise<void> {
    this.teardownSession();
    try {
      await logOut();
    } catch (err) {
      this.emitState({
        errorMessage: err instanceof Error ? err.message : 'Sign-out failed.'
      });
    }
  }

  public async syncNow(): Promise<void> {
    if (!this.activeUid || !this.state.user?.emailVerified) return;
    this.emitState({ status: 'syncing', errorMessage: null, quotaExceeded: false });
    try {
      await this.hydrateAndMergeAll(this.activeUid);
      this.emitState({
        status: 'synced',
        lastSyncedAt: Date.now(),
        errorMessage: null,
        quotaExceeded: false
      });
    } catch (err) {
      this.surfaceSyncError(err);
    }
  }

  private async handleAuthChange(firebaseUser: User | null): Promise<void> {
    this.teardownSession();

    if (!firebaseUser) {
      this.emitState({
        authReady: true,
        user: null,
        status: 'signed-out',
        lastSyncedAt: null,
        errorMessage: null,
        quotaExceeded: false
      });
      return;
    }

    const userView = {
      uid: firebaseUser.uid,
      email: firebaseUser.email || '',
      displayName: firebaseUser.displayName || firebaseUser.email || 'LinguaPlay Learner',
      photoURL: sanitizeHttpUrl(firebaseUser.photoURL, SYNC_LIMITS.maxPhotoUrlLen),
      emailVerified: Boolean(firebaseUser.emailVerified)
    };

    if (!userView.emailVerified) {
      this.emitState({
        authReady: true,
        user: userView,
        status: 'error',
        errorMessage: 'Please verify your Google account email to enable Cloud Sync.'
      });
      return;
    }

    this.activeUid = firebaseUser.uid;
    this.emitState({
      authReady: true,
      user: userView,
      status: 'syncing',
      errorMessage: null,
      quotaExceeded: false
    });

    try {
      await this.ensureUserProfileDoc(firebaseUser);
      if (this.activeUid !== firebaseUser.uid) return;

      await this.hydrateAndMergeAll(firebaseUser.uid);
      if (this.activeUid !== firebaseUser.uid) return;

      this.attachLiveSnapshots(firebaseUser.uid);
      this.attachLocalStoreListeners(firebaseUser.uid);

      this.emitState({
        status: 'synced',
        lastSyncedAt: Date.now(),
        errorMessage: null,
        quotaExceeded: false
      });
    } catch (err) {
      if (this.activeUid !== firebaseUser.uid) return;
      this.surfaceSyncError(err);
    }
  }

  private teardownSession() {
    this.activeUid = null;
    this.firestoreUnsubs.forEach((u) => {
      try {
        u();
      } catch {
        // Ignore teardown errors
      }
    });
    this.firestoreUnsubs = [];

    this.storeUnsubs.forEach((u) => {
      try {
        u();
      } catch {
        // Ignore
      }
    });
    this.storeUnsubs = [];

    this.debounceTimers.forEach((timer) => clearTimeout(timer));
    this.debounceTimers.clear();

    this.remoteSectionsExist.clear();
    this.lastSectionDigest.clear();
    this.remoteCardDigests.clear();
    this.remoteBookmarkDigests.clear();
    this.remoteLessonDigests.clear();
  }

  private surfaceSyncError(err: unknown) {
    const quota = isQuotaExceededError(err);
    const offline =
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      /offline|network-request-failed|unavailable/i.test(err instanceof Error ? err.message : String(err));
    if (quota) {
      this.emitState({
        status: 'error',
        quotaExceeded: true,
        errorMessage: 'Firestore daily free-tier quota exceeded. Local study progress remains saved offline.'
      });
    } else if (offline) {
      this.emitState({
        status: 'offline',
        quotaExceeded: false,
        errorMessage: 'Offline — changes are saved locally and will sync when reconnected.'
      });
    } else {
      this.emitState({
        status: 'error',
        quotaExceeded: false,
        errorMessage: 'Cloud sync paused due to a permissions or connection issue. Local data is safe.'
      });
    }
  }

  private runRemoteApply(fn: () => boolean): boolean {
    this.isApplyingRemote = true;
    try {
      return fn();
    } finally {
      this.isApplyingRemote = false;
    }
  }

  // ==========================================================================
  // ROOT PROFILE DOCUMENT (/users/{uid})
  // ==========================================================================
  private async ensureUserProfileDoc(firebaseUser: User): Promise<void> {
    const path = `users/${firebaseUser.uid}`;
    const ref = doc(db, 'users', firebaseUser.uid);
    let snap;
    try {
      snap = await getDoc(ref);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }

    const displayName = truncateStr(firebaseUser.displayName || '', SYNC_LIMITS.maxDisplayNameLen);
    const photoURL = sanitizeHttpUrl(firebaseUser.photoURL, SYNC_LIMITS.maxPhotoUrlLen);

    if (!snap.exists()) {
      const email = truncateStr(firebaseUser.email || '', SYNC_LIMITS.maxEmailLen);
      try {
        await setDoc(ref, {
          uid: firebaseUser.uid,
          email,
          displayName,
          photoURL,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    } else {
      const data = snap.data();
      if (data.displayName !== displayName || data.photoURL !== photoURL) {
        try {
          await updateDoc(ref, {
            displayName,
            photoURL,
            updatedAt: serverTimestamp()
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      }
    }
  }

  // ==========================================================================
  // INITIAL HYDRATION & CONFLICT-FREE MERGE (ALL 8 STORES)
  // ==========================================================================
  private async hydrateAndMergeAll(uid: string): Promise<void> {
    let anyLocalUpdated = false;

    const sectionResults = await Promise.all([
      this.hydrateSyncSection(uid, 'progress'),
      this.hydrateSyncSection(uid, 'wordStatuses'),
      this.hydrateSyncSection(uid, 'wordNotes'),
      this.hydrateSyncSection(uid, 'toneStats'),
      this.hydrateSyncSection(uid, 'subtitleSync')
    ]);
    if (sectionResults.some(Boolean)) anyLocalUpdated = true;

    const collectionResults = await Promise.all([
      this.hydrateMediaCards(uid),
      this.hydrateBookmarks(uid),
      this.hydrateCustomLessons(uid)
    ]);
    if (collectionResults.some(Boolean)) anyLocalUpdated = true;

    if (anyLocalUpdated) {
      this.emitRemoteHydrated();
    }
  }

  private async hydrateSyncSection(uid: string, sectionId: SyncSectionId): Promise<boolean> {
    const path = `users/${uid}/syncState/${sectionId}`;
    const ref = doc(db, 'users', uid, 'syncState', sectionId);
    let snap;
    try {
      snap = await getDoc(ref);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }

    const remoteExists = snap.exists();
    if (remoteExists) {
      this.remoteSectionsExist.add(sectionId);
    }
    const remoteData = remoteExists ? (snap.data() as Record<string, unknown>) : null;

    const changedLocally = this.applyRemoteSectionMerge(sectionId, remoteData);
    const localFields = this.getSectionFieldsForCloud(sectionId);
    const mergedDigest = computeSyncDigest(localFields);
    const remoteFieldsDigest = remoteData ? computeSyncDigest(this.extractRemoteSectionFields(sectionId, remoteData)) : '';

    if (!remoteExists || mergedDigest !== remoteFieldsDigest) {
      await this.writeSyncSection(uid, sectionId, localFields);
    } else {
      this.lastSectionDigest.set(sectionId, mergedDigest);
    }

    return changedLocally;
  }

  private extractRemoteSectionFields(sectionId: SyncSectionId, remoteData: Record<string, unknown>): Record<string, unknown> {
    if (sectionId === 'progress') {
      return buildProgressSectionFields({
        dailyGoalReviews: Number(remoteData.dailyGoalReviews) || 15,
        dailyGoalMinutes: Number(remoteData.dailyGoalMinutes) || 10,
        activityByDate: (remoteData.activityByDate as ProgressSnapshot['activityByDate']) || {},
        completedLessonIds: Array.isArray(remoteData.completedLessonIds) ? (remoteData.completedLessonIds as string[]) : [],
        lastActiveDate: typeof remoteData.lastActiveDate === 'string' && remoteData.lastActiveDate ? remoteData.lastActiveDate : null,
        lessonProgress: (remoteData.lessonProgress as ProgressSnapshot['lessonProgress']) || {}
      });
    }
    if (sectionId === 'wordStatuses') {
      return { statuses: sanitizeWordStatuses(remoteData.statuses as Record<string, unknown> | undefined) };
    }
    if (sectionId === 'wordNotes') {
      return { notes: sanitizeWordNotes(remoteData.notes as Record<string, unknown> | undefined) };
    }
    if (sectionId === 'toneStats') {
      return { stats: sanitizeToneStats(remoteData.stats as Record<string, unknown> | undefined) };
    }
    return { configs: sanitizeSubtitleSyncMap(remoteData.configs as Record<string, unknown> | undefined) };
  }

  private getSectionFieldsForCloud(sectionId: SyncSectionId): Record<string, unknown> {
    if (sectionId === 'progress') {
      return buildProgressSectionFields(progressStore.getSnapshot());
    }
    if (sectionId === 'wordStatuses') {
      return { statuses: sanitizeWordStatuses(wordStatusStore.exportMap()) };
    }
    if (sectionId === 'wordNotes') {
      return { notes: sanitizeWordNotes(wordNotesStore.exportMap()) };
    }
    if (sectionId === 'toneStats') {
      return { stats: sanitizeToneStats(toneStatsStore.exportMap()) };
    }
    return { configs: sanitizeSubtitleSyncMap(subtitleTimingStore.exportMap()) };
  }

  private applyRemoteSectionMerge(sectionId: SyncSectionId, remoteData: Record<string, unknown> | null): boolean {
    if (!remoteData) return false;
    return this.runRemoteApply(() => {
      if (sectionId === 'progress') {
        const merged = mergeProgressSnapshots(progressStore.getSnapshot(), {
          dailyGoalReviews: typeof remoteData.dailyGoalReviews === 'number' ? remoteData.dailyGoalReviews : undefined,
          dailyGoalMinutes: typeof remoteData.dailyGoalMinutes === 'number' ? remoteData.dailyGoalMinutes : undefined,
          activityByDate: remoteData.activityByDate as ProgressSnapshot['activityByDate'],
          completedLessonIds: Array.isArray(remoteData.completedLessonIds) ? (remoteData.completedLessonIds as string[]) : undefined,
          lastActiveDate: typeof remoteData.lastActiveDate === 'string' && remoteData.lastActiveDate ? remoteData.lastActiveDate : null,
          lessonProgress: remoteData.lessonProgress as ProgressSnapshot['lessonProgress']
        });
        return progressStore.applyMergedSnapshot(merged);
      }

      if (sectionId === 'wordStatuses') {
        const before = wordStatusStore.exportMap();
        const merged = mergeWordStatusMaps(before, remoteData.statuses as Record<string, unknown> | undefined);
        if (computeSyncDigest(before) === computeSyncDigest(merged)) return false;
        wordStatusStore.importMap(merged);
        return true;
      }

      if (sectionId === 'wordNotes') {
        const merged = mergeWordNotesMaps(wordNotesStore.exportMap(), remoteData.notes as Record<string, unknown> | undefined);
        return wordNotesStore.applyMergedMap(merged);
      }

      if (sectionId === 'toneStats') {
        const before = toneStatsStore.exportMap();
        const merged = mergeToneStatsMaps(before, remoteData.stats as Record<string, unknown> | undefined);
        if (computeSyncDigest(before) === computeSyncDigest(merged)) return false;
        toneStatsStore.importMap(merged);
        return true;
      }

      const beforeSync = subtitleTimingStore.exportMap();
      const mergedSync = mergeSubtitleSyncMaps(beforeSync, remoteData.configs as Record<string, unknown> | undefined);
      if (computeSyncDigest(beforeSync) === computeSyncDigest(mergedSync)) return false;
      subtitleTimingStore.importMap(mergedSync);
      return true;
    });
  }

  private async writeSyncSection(uid: string, sectionId: SyncSectionId, fields: Record<string, unknown>): Promise<void> {
    const digest = computeSyncDigest(fields);
    if (this.lastSectionDigest.get(sectionId) === digest && this.remoteSectionsExist.has(sectionId)) {
      return;
    }

    const path = `users/${uid}/syncState/${sectionId}`;
    const ref = doc(db, 'users', uid, 'syncState', sectionId);
    const exists = this.remoteSectionsExist.has(sectionId);

    if (exists) {
      try {
        await updateDoc(ref, {
          ...fields,
          updatedAt: serverTimestamp()
        });
        this.lastSectionDigest.set(sectionId, digest);
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/not-found|no document to update/i.test(msg)) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
        this.remoteSectionsExist.delete(sectionId);
      }
    }

    try {
      await setDoc(ref, {
        ownerId: uid,
        section: sectionId,
        schemaVersion: 1,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      this.remoteSectionsExist.add(sectionId);
      this.lastSectionDigest.set(sectionId, digest);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  // ==========================================================================
  // SUBCOLLECTION HYDRATION & MERGE (MEDIA CARDS, BOOKMARKS, CUSTOM LESSONS)
  // ==========================================================================
  private async hydrateMediaCards(uid: string): Promise<boolean> {
    const path = `users/${uid}/mediaCards`;
    const q = query(
      collection(db, 'users', uid, 'mediaCards'),
      where('ownerId', '==', uid),
      limit(SYNC_LIMITS.maxMediaCards)
    );
    let snap;
    try {
      snap = await getDocs(q);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }

    const remoteCards: MediaFlashcard[] = [];
    this.remoteCardDigests.clear();
    snap.forEach((docSnap) => {
      const parsed = fromCloudMediaCardDoc(docSnap.data() as Record<string, unknown>);
      if (parsed) {
        remoteCards.push(parsed);
        this.remoteCardDigests.set(docSnap.id, computeSyncDigest(toCloudMediaCardPayload(uid, parsed)));
      }
    });

    const merged = mergeMediaCardLists(mediaCardStore.getAllCards(), remoteCards);
    const changedLocally = this.runRemoteApply(() => mediaCardStore.applyMergedCards(merged));
    await this.pushMediaCardsDiff(uid, merged, false);
    return changedLocally;
  }

  private async pushMediaCardsDiff(uid: string, cards: MediaFlashcard[], allowDelete: boolean): Promise<void> {
    const activeIds = new Set<string>();
    const bounded = cards.slice(0, SYNC_LIMITS.maxMediaCards);

    for (const card of bounded) {
      if (!card.token) continue;
      const docId = makeSafeDocId('card', card.token);
      activeIds.add(docId);
      const payload = toCloudMediaCardPayload(uid, card);
      const digest = computeSyncDigest(payload);
      const prevDigest = this.remoteCardDigests.get(docId);
      if (prevDigest === digest) continue;

      const path = `users/${uid}/mediaCards/${docId}`;
      const ref = doc(db, 'users', uid, 'mediaCards', docId);
      if (prevDigest !== undefined) {
        const { ownerId: _o, token: _t, ...updatable } = payload;
        void _o;
        void _t;
        try {
          await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
          this.remoteCardDigests.set(docId, digest);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      } else {
        try {
          await setDoc(ref, {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          this.remoteCardDigests.set(docId, digest);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, path);
        }
      }
    }

    if (allowDelete) {
      for (const knownId of Array.from(this.remoteCardDigests.keys())) {
        if (!activeIds.has(knownId)) {
          const path = `users/${uid}/mediaCards/${knownId}`;
          try {
            await deleteDoc(doc(db, 'users', uid, 'mediaCards', knownId));
            this.remoteCardDigests.delete(knownId);
          } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
          }
        }
      }
    }
  }

  private async hydrateBookmarks(uid: string): Promise<boolean> {
    const path = `users/${uid}/bookmarks`;
    const q = query(
      collection(db, 'users', uid, 'bookmarks'),
      where('ownerId', '==', uid),
      limit(SYNC_LIMITS.maxBookmarks)
    );
    let snap;
    try {
      snap = await getDocs(q);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }

    const remoteItems: SavedSentenceBookmark[] = [];
    this.remoteBookmarkDigests.clear();
    snap.forEach((docSnap) => {
      const parsed = fromCloudBookmarkDoc(docSnap.data() as Record<string, unknown>);
      if (parsed) {
        remoteItems.push(parsed);
        this.remoteBookmarkDigests.set(docSnap.id, computeSyncDigest(toCloudBookmarkPayload(uid, parsed)));
      }
    });

    const merged = mergeBookmarkLists(bookmarkStore.getAll(), remoteItems);
    const changedLocally = this.runRemoteApply(() => bookmarkStore.applyMergedItems(merged));
    await this.pushBookmarksDiff(uid, merged, false);
    return changedLocally;
  }

  private async pushBookmarksDiff(uid: string, items: SavedSentenceBookmark[], allowDelete: boolean): Promise<void> {
    const activeIds = new Set<string>();
    const bounded = items.slice(0, SYNC_LIMITS.maxBookmarks);

    for (const item of bounded) {
      if (!item.key) continue;
      const docId = makeSafeDocId('bm', item.key);
      activeIds.add(docId);
      const payload = toCloudBookmarkPayload(uid, item);
      const digest = computeSyncDigest(payload);
      const prevDigest = this.remoteBookmarkDigests.get(docId);
      if (prevDigest === digest) continue;

      const path = `users/${uid}/bookmarks/${docId}`;
      const ref = doc(db, 'users', uid, 'bookmarks', docId);
      if (prevDigest !== undefined) {
        const { ownerId: _o, bookmarkKey: _k, lessonId: _l, subtitleId: _s, ...updatable } = payload;
        void _o;
        void _k;
        void _l;
        void _s;
        try {
          await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
          this.remoteBookmarkDigests.set(docId, digest);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      } else {
        try {
          await setDoc(ref, {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          this.remoteBookmarkDigests.set(docId, digest);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, path);
        }
      }
    }

    if (allowDelete) {
      for (const knownId of Array.from(this.remoteBookmarkDigests.keys())) {
        if (!activeIds.has(knownId)) {
          const path = `users/${uid}/bookmarks/${knownId}`;
          try {
            await deleteDoc(doc(db, 'users', uid, 'bookmarks', knownId));
            this.remoteBookmarkDigests.delete(knownId);
          } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
          }
        }
      }
    }
  }

  private async hydrateCustomLessons(uid: string): Promise<boolean> {
    const path = `users/${uid}/customLessons`;
    const q = query(
      collection(db, 'users', uid, 'customLessons'),
      where('ownerId', '==', uid),
      limit(SYNC_LIMITS.maxCustomLessons)
    );
    let snap;
    try {
      snap = await getDocs(q);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }

    const remoteLessons: CustomLessonRecord[] = [];
    this.remoteLessonDigests.clear();
    snap.forEach((docSnap) => {
      const parsed = fromCloudCustomLessonDoc(docSnap.data() as Record<string, unknown>);
      if (parsed) {
        remoteLessons.push(parsed);
        this.remoteLessonDigests.set(docSnap.id, computeSyncDigest(toCloudCustomLessonPayload(uid, parsed)));
      }
    });

    const merged = mergeCustomLessonLists(customLessonStore.getAll(), remoteLessons);
    const changedLocally = this.runRemoteApply(() => customLessonStore.applyMergedLessons(merged));
    await this.pushCustomLessonsDiff(uid, merged, false);
    return changedLocally;
  }

  private async pushCustomLessonsDiff(uid: string, lessons: CustomLessonRecord[], allowDelete: boolean): Promise<void> {
    const activeIds = new Set<string>();
    const bounded = lessons.slice(0, SYNC_LIMITS.maxCustomLessons);

    for (const lesson of bounded) {
      if (!lesson.id || !lesson.inlineSrt) continue;
      const docId = normalizeCustomLessonDocId(lesson.id);
      activeIds.add(docId);
      const payload = toCloudCustomLessonPayload(uid, lesson);
      const digest = computeSyncDigest(payload);
      const prevDigest = this.remoteLessonDigests.get(docId);
      if (prevDigest === digest) continue;

      const path = `users/${uid}/customLessons/${docId}`;
      const ref = doc(db, 'users', uid, 'customLessons', docId);
      if (prevDigest !== undefined) {
        const { ownerId: _o, lessonId: _l, ...updatable } = payload;
        void _o;
        void _l;
        try {
          await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
          this.remoteLessonDigests.set(docId, digest);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      } else {
        try {
          await setDoc(ref, {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          this.remoteLessonDigests.set(docId, digest);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, path);
        }
      }
    }

    if (allowDelete) {
      for (const knownId of Array.from(this.remoteLessonDigests.keys())) {
        if (!activeIds.has(knownId)) {
          const path = `users/${uid}/customLessons/${knownId}`;
          try {
            await deleteDoc(doc(db, 'users', uid, 'customLessons', knownId));
            this.remoteLessonDigests.delete(knownId);
          } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
          }
        }
      }
    }
  }

  // ==========================================================================
  // LIVE CROSS-DEVICE onSnapshot LISTENERS (NEVER WRITE BACK!)
  // ==========================================================================
  private attachLiveSnapshots(uid: string) {
    const sections: SyncSectionId[] = ['progress', 'wordStatuses', 'wordNotes', 'toneStats', 'subtitleSync'];

    for (const sectionId of sections) {
      const path = `users/${uid}/syncState/${sectionId}`;
      const ref = doc(db, 'users', uid, 'syncState', sectionId);
      const unsub = onSnapshot(
        ref,
        (snap) => {
          if (snap.metadata.hasPendingWrites || !snap.exists()) return;
          this.remoteSectionsExist.add(sectionId);
          const data = snap.data() as Record<string, unknown>;
          const remoteFields = this.extractRemoteSectionFields(sectionId, data);
          this.lastSectionDigest.set(sectionId, computeSyncDigest(remoteFields));
          const changed = this.applyRemoteSectionMerge(sectionId, data);
          if (changed) {
            this.emitRemoteHydrated();
            this.emitState({ status: 'synced', lastSyncedAt: Date.now() });
          }
        },
        (err) => {
          this.surfaceSyncError(err);
          try {
            handleFirestoreError(err, OperationType.GET, path);
          } catch {
            // Structured error already logged by handleFirestoreError
          }
        }
      );
      this.firestoreUnsubs.push(unsub);
    }

    // Media Cards live snapshot
    const cardsPath = `users/${uid}/mediaCards`;
    const cardsQuery = query(
      collection(db, 'users', uid, 'mediaCards'),
      where('ownerId', '==', uid),
      limit(SYNC_LIMITS.maxMediaCards)
    );
    this.firestoreUnsubs.push(
      onSnapshot(
        cardsQuery,
        (snap) => {
          if (snap.metadata.hasPendingWrites) return;
          const remoteCards: MediaFlashcard[] = [];
          this.remoteCardDigests.clear();
          snap.forEach((docSnap) => {
            const parsed = fromCloudMediaCardDoc(docSnap.data() as Record<string, unknown>);
            if (parsed) {
              remoteCards.push(parsed);
              this.remoteCardDigests.set(docSnap.id, computeSyncDigest(toCloudMediaCardPayload(uid, parsed)));
            }
          });
          const merged = mergeMediaCardLists(mediaCardStore.getAllCards(), remoteCards);
          const changed = this.runRemoteApply(() => mediaCardStore.applyMergedCards(merged));
          if (changed) {
            this.emitRemoteHydrated();
            this.emitState({ status: 'synced', lastSyncedAt: Date.now() });
          }
        },
        (err) => {
          this.surfaceSyncError(err);
          try {
            handleFirestoreError(err, OperationType.LIST, cardsPath);
          } catch {
            // Logged
          }
        }
      )
    );

    // Bookmarks live snapshot
    const bmPath = `users/${uid}/bookmarks`;
    const bmQuery = query(
      collection(db, 'users', uid, 'bookmarks'),
      where('ownerId', '==', uid),
      limit(SYNC_LIMITS.maxBookmarks)
    );
    this.firestoreUnsubs.push(
      onSnapshot(
        bmQuery,
        (snap) => {
          if (snap.metadata.hasPendingWrites) return;
          const remoteItems: SavedSentenceBookmark[] = [];
          this.remoteBookmarkDigests.clear();
          snap.forEach((docSnap) => {
            const parsed = fromCloudBookmarkDoc(docSnap.data() as Record<string, unknown>);
            if (parsed) {
              remoteItems.push(parsed);
              this.remoteBookmarkDigests.set(docSnap.id, computeSyncDigest(toCloudBookmarkPayload(uid, parsed)));
            }
          });
          const merged = mergeBookmarkLists(bookmarkStore.getAll(), remoteItems);
          const changed = this.runRemoteApply(() => bookmarkStore.applyMergedItems(merged));
          if (changed) {
            this.emitRemoteHydrated();
            this.emitState({ status: 'synced', lastSyncedAt: Date.now() });
          }
        },
        (err) => {
          this.surfaceSyncError(err);
          try {
            handleFirestoreError(err, OperationType.LIST, bmPath);
          } catch {
            // Logged
          }
        }
      )
    );

    // Custom Lessons live snapshot
    const lessonsPath = `users/${uid}/customLessons`;
    const lessonsQuery = query(
      collection(db, 'users', uid, 'customLessons'),
      where('ownerId', '==', uid),
      limit(SYNC_LIMITS.maxCustomLessons)
    );
    this.firestoreUnsubs.push(
      onSnapshot(
        lessonsQuery,
        (snap) => {
          if (snap.metadata.hasPendingWrites) return;
          const remoteLessons: CustomLessonRecord[] = [];
          this.remoteLessonDigests.clear();
          snap.forEach((docSnap) => {
            const parsed = fromCloudCustomLessonDoc(docSnap.data() as Record<string, unknown>);
            if (parsed) {
              remoteLessons.push(parsed);
              this.remoteLessonDigests.set(docSnap.id, computeSyncDigest(toCloudCustomLessonPayload(uid, parsed)));
            }
          });
          const merged = mergeCustomLessonLists(customLessonStore.getAll(), remoteLessons);
          const changed = this.runRemoteApply(() => customLessonStore.applyMergedLessons(merged));
          if (changed) {
            this.emitRemoteHydrated();
            this.emitState({ status: 'synced', lastSyncedAt: Date.now() });
          }
        },
        (err) => {
          this.surfaceSyncError(err);
          try {
            handleFirestoreError(err, OperationType.LIST, lessonsPath);
          } catch {
            // Logged
          }
        }
      )
    );
  }

  // ==========================================================================
  // DEBOUNCED LOCAL STORE LISTENERS (QUOTA-EFFICIENT PUSH)
  // ==========================================================================
  private schedulePush(key: string, task: () => Promise<void>) {
    if (this.isApplyingRemote || !this.activeUid) return;
    const prev = this.debounceTimers.get(key);
    if (prev) clearTimeout(prev);

    const uid = this.activeUid;
    const timer = setTimeout(() => {
      this.debounceTimers.delete(key);
      if (this.activeUid !== uid) return;
      this.emitState({ status: 'syncing' });
      void task()
        .then(() => {
          if (this.activeUid === uid) {
            this.emitState({
              status: 'synced',
              lastSyncedAt: Date.now(),
              errorMessage: null,
              quotaExceeded: false
            });
          }
        })
        .catch((err) => {
          if (this.activeUid === uid) {
            this.surfaceSyncError(err);
          }
        });
    }, DEBOUNCE_MS);

    this.debounceTimers.set(key, timer);
  }

  private attachLocalStoreListeners(uid: string) {
    this.storeUnsubs.push(
      progressStore.subscribe(() => {
        this.schedulePush('progress', () =>
          this.writeSyncSection(uid, 'progress', this.getSectionFieldsForCloud('progress'))
        );
      }),
      wordStatusStore.subscribe(() => {
        this.schedulePush('wordStatuses', () =>
          this.writeSyncSection(uid, 'wordStatuses', this.getSectionFieldsForCloud('wordStatuses'))
        );
      }),
      wordNotesStore.subscribe(() => {
        this.schedulePush('wordNotes', () =>
          this.writeSyncSection(uid, 'wordNotes', this.getSectionFieldsForCloud('wordNotes'))
        );
      }),
      toneStatsStore.subscribe(() => {
        this.schedulePush('toneStats', () =>
          this.writeSyncSection(uid, 'toneStats', this.getSectionFieldsForCloud('toneStats'))
        );
      }),
      subtitleTimingStore.subscribe(() => {
        this.schedulePush('subtitleSync', () =>
          this.writeSyncSection(uid, 'subtitleSync', this.getSectionFieldsForCloud('subtitleSync'))
        );
      }),
      mediaCardStore.subscribe(() => {
        this.schedulePush('mediaCards', () =>
          this.pushMediaCardsDiff(uid, mediaCardStore.getAllCards(), true)
        );
      }),
      bookmarkStore.subscribe(() => {
        this.schedulePush('bookmarks', () =>
          this.pushBookmarksDiff(uid, bookmarkStore.getAll(), true)
        );
      }),
      customLessonStore.subscribe(() => {
        this.schedulePush('customLessons', () =>
          this.pushCustomLessonsDiff(uid, customLessonStore.getAll(), true)
        );
      })
    );
  }
}

export const cloudSyncEngine = new CloudSyncEngine();
