import fs from 'node:fs';
import path from 'node:path';
import {
  buildProgressSectionFields,
  computeSyncDigest,
  fromCloudBookmarkDoc,
  fromCloudCustomLessonDoc,
  fromCloudMediaCardDoc,
  isValidFirestoreId,
  makeSafeDocId,
  mergeBookmarkLists,
  mergeCustomLessonLists,
  mergeMediaCardLists,
  mergeProgressSnapshots,
  mergeSubtitleSyncMaps,
  mergeToneStatsMaps,
  mergeWordNotesMaps,
  mergeWordStatusMaps,
  SYNC_LIMITS,
  toCloudBookmarkPayload,
  toCloudCustomLessonPayload,
  toCloudMediaCardPayload
} from '../js/engine/cloudSyncMerger.ts';
import type { ProgressSnapshot } from '../js/engine/progressStore.ts';
import type { MediaFlashcard } from '../js/engine/mediaCardStore.ts';
import type { SavedSentenceBookmark } from '../js/engine/bookmarkStore.ts';
import type { CustomLessonRecord } from '../js/engine/customLessonStore.ts';
import { renderCloudSyncCard } from '../js/ui/cloudSyncView.ts';

describe('Phase 44 — Pure Cloud Sync Merger & Blueprint Sanitizer', () => {
  test('makeSafeDocId maps arbitrary Mandarin tokens and bookmark keys to valid Firestore IDs deterministically', () => {
    const id1 = makeSafeDocId('card', '学习中文');
    const id2 = makeSafeDocId('card', '学习中文');
    const id3 = makeSafeDocId('card', '北京地铁');
    const bmId = makeSafeDocId('bm', 'morning_commute::42');

    expect(id1).toBe(id2);
    expect(id1).not.toBe(id3);
    expect(isValidFirestoreId(id1)).toBe(true);
    expect(isValidFirestoreId(bmId)).toBe(true);
    expect(isValidFirestoreId('../evil$id')).toBe(false);
    expect(isValidFirestoreId('')).toBe(false);
  });

  test('mergeProgressSnapshots preserves offline progress by taking max counters per date and newest lesson position', () => {
    const local: ProgressSnapshot = {
      dailyGoalReviews: 20,
      dailyGoalMinutes: 15,
      activityByDate: {
        '2026-12-20': {
          date: '2026-12-20',
          reviews: 8,
          wordsInspected: 12,
          studySeconds: 400,
          lessonsOpened: 1,
          charsImmersed: 120,
          wordsMastered: 3,
          drillsCompleted: 1
        },
        '2026-12-21': {
          date: '2026-12-21',
          reviews: 5,
          wordsInspected: 4,
          studySeconds: 180,
          lessonsOpened: 1
        }
      },
      completedLessonIds: ['morning_commute'],
      lastActiveDate: '2026-12-21',
      lessonProgress: {
        morning_commute: {
          lessonId: 'morning_commute',
          lastTimeSec: 45,
          durationSec: 120,
          percent: 38,
          updatedAt: 2000
        }
      }
    };

    const remote: Partial<ProgressSnapshot> = {
      dailyGoalReviews: 15,
      dailyGoalMinutes: 10,
      activityByDate: {
        '2026-12-20': {
          date: '2026-12-20',
          reviews: 14,
          wordsInspected: 6,
          studySeconds: 600,
          lessonsOpened: 2,
          charsImmersed: 90,
          wordsMastered: 5,
          drillsCompleted: 0
        },
        '2026-12-22': {
          date: '2026-12-22',
          reviews: 10,
          wordsInspected: 9,
          studySeconds: 300,
          lessonsOpened: 1
        }
      },
      completedLessonIds: ['coffee_shop', 'morning_commute'],
      lastActiveDate: '2026-12-22',
      lessonProgress: {
        morning_commute: {
          lessonId: 'morning_commute',
          lastTimeSec: 90,
          durationSec: 120,
          percent: 75,
          updatedAt: 5000
        }
      }
    };

    const merged = mergeProgressSnapshots(local, remote);
    expect(merged.dailyGoalReviews).toBe(20);
    expect(merged.activityByDate['2026-12-20'].reviews).toBe(14);
    expect(merged.activityByDate['2026-12-20'].wordsInspected).toBe(12);
    expect(merged.activityByDate['2026-12-20'].charsImmersed).toBe(120);
    expect(merged.activityByDate['2026-12-20'].wordsMastered).toBe(5);
    expect(merged.activityByDate['2026-12-21'].reviews).toBe(5);
    expect(merged.activityByDate['2026-12-22'].reviews).toBe(10);
    expect(merged.completedLessonIds).toEqual(expect.arrayContaining(['morning_commute', 'coffee_shop']));
    expect(merged.lastActiveDate).toBe('2026-12-22');
    expect(merged.lessonProgress.morning_commute.lastTimeSec).toBe(90);

    const fields = buildProgressSectionFields(merged);
    expect(fields.lastActiveDate).toBe('2026-12-22');
    expect(computeSyncDigest(fields)).toBe(computeSyncDigest(buildProgressSectionFields(merged)));
  });

  test('mergeWordStatusMaps, mergeWordNotesMaps, mergeToneStatsMaps & mergeSubtitleSyncMaps merge cleanly without data loss', () => {
    const statuses = mergeWordStatusMaps(
      { 你好: 2, 学习: 3, 跳过: 4 },
      { 你好: 3, 北京: 1, invalid: 99 }
    );
    expect(statuses['你好']).toBe(3);
    expect(statuses['学习']).toBe(3);
    expect(statuses['北京']).toBe(1);
    expect(statuses['跳过']).toBe(4);
    expect(statuses['invalid']).toBeUndefined();

    const notes = mergeWordNotesMaps(
      { 学习: 'Local mnemonic' },
      { 学习: 'Old remote', 北京: 'Capital city' }
    );
    expect(notes['学习']).toBe('Local mnemonic');
    expect(notes['北京']).toBe('Capital city');

    const tones = mergeToneStatsMaps(
      { '2-3': { correct: 8, attempts: 10 } },
      { '2-3': { correct: 3, attempts: 4 }, '1-4': { correct: 6, attempts: 7 } }
    );
    expect(tones['2-3']).toEqual({ correct: 8, attempts: 10 });
    expect(tones['1-4']).toEqual({ correct: 6, attempts: 7 });

    const syncMap = mergeSubtitleSyncMaps(
      { lesson_a: { offsetMs: 500, scale: 1 } },
      { lesson_b: { offsetMs: -250, scale: 1.02 } }
    );
    expect(syncMap.lesson_a.offsetMs).toBe(500);
    expect(syncMap.lesson_b.offsetMs).toBe(-250);
  });

  test('MediaCard cloud serialization strips thumbnailDataUrl while mergeMediaCardLists preserves local thumbnail', () => {
    const localCard: MediaFlashcard = {
      token: '咖啡',
      pinyin: 'kā fēi',
      meaning: 'coffee',
      sentence: '我要一杯冰咖啡。',
      translation: 'I want an iced coffee.',
      clipStart: 12.5,
      clipEnd: 16.0,
      lessonTitle: 'Beijing Coffee Shop',
      thumbnailDataUrl: 'data:image/jpeg;base64,LOCAL_THUMB_BYTES',
      note: 'Loanword',
      createdAt: 1000,
      fsrs: {
        state: 'learning',
        stability: 1.2,
        difficulty: 5.0,
        reps: 1,
        lapses: 0,
        lastReviewAt: 2000,
        dueAt: 5000
      }
    };

    const payload = toCloudMediaCardPayload('user_123', localCard);
    expect('thumbnailDataUrl' in payload).toBe(false);
    expect(payload.ownerId).toBe('user_123');
    expect(payload.token).toBe('咖啡');

    const remoteCard = fromCloudMediaCardDoc({
      ...payload,
      fsrs: {
        ...payload.fsrs,
        state: 'review',
        stability: 8.5,
        reps: 4,
        lastReviewAt: 9000,
        dueAt: 99000
      }
    })!;

    const merged = mergeMediaCardLists([localCard], [remoteCard]);
    expect(merged).toHaveLength(1);
    expect(merged[0].fsrs.reps).toBe(4);
    expect(merged[0].fsrs.stability).toBe(8.5);
    expect(merged[0].thumbnailDataUrl).toBe('data:image/jpeg;base64,LOCAL_THUMB_BYTES');
  });

  test('CustomLesson cloud serialization strips transient blob: URLs and preserves YouTube paired lessons', () => {
    const blobLesson: CustomLessonRecord = {
      id: 'custom_1700000001',
      title: 'Local Audio Podcast',
      subtitle: 'Audio immersion',
      level: 'HSK 3',
      category: 'Audio Podcast',
      videoUrl: 'blob:https://linguaplay.app/transient-audio-123',
      inlineSrt: '1\n00:00:01,000 --> 00:00:03,000\n你好',
      lineCount: 1,
      mediaKind: 'audio',
      audioFileName: 'morning.mp3',
      isCustom: true,
      createdAt: '2026-12-22T01:00:00.000Z'
    };

    const ytLesson: CustomLessonRecord = {
      id: 'custom_1700000002',
      title: 'YouTube Beijing Vlog',
      subtitle: 'YouTube immersion',
      level: 'HSK 4',
      category: 'YouTube',
      videoUrl: '',
      coverImage: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      inlineSrt: '1\n00:00:01,000 --> 00:00:04,000\n大家好',
      lineCount: 1,
      mediaKind: 'youtube',
      youtubeVideoId: 'dQw4w9WgXcQ',
      youtubeStartSec: 90,
      isCustom: true,
      createdAt: '2026-12-22T02:00:00.000Z'
    };

    const cloudBlob = toCloudCustomLessonPayload('uid_1', blobLesson);
    expect(cloudBlob.videoUrl).toBe('');
    expect(cloudBlob.mediaKind).toBe('audio');

    const cloudYt = toCloudCustomLessonPayload('uid_1', ytLesson);
    expect(cloudYt.mediaKind).toBe('youtube');
    expect(cloudYt.youtubeVideoId).toBe('dQw4w9WgXcQ');
    expect(cloudYt.youtubeStartSec).toBe(90);

    const hydratedYt = fromCloudCustomLessonDoc(cloudYt as unknown as Record<string, unknown>);
    expect(hydratedYt?.youtubeVideoId).toBe('dQw4w9WgXcQ');
    expect(hydratedYt?.youtubeStartSec).toBe(90);

    const merged = mergeCustomLessonLists([blobLesson], [hydratedYt!]);
    expect(merged.map((l) => l.id)).toEqual(['custom_1700000002', 'custom_1700000001']);
  });

  test('Bookmarks round-trip cleanly and enforce volumetric truncation limits', () => {
    const overlong = '字'.repeat(1500);
    const bm: SavedSentenceBookmark = {
      key: 'morning_commute::5',
      lessonId: 'morning_commute',
      lessonTitle: 'Morning Commute',
      subtitleId: 5,
      start: 10,
      end: 14,
      text: overlong,
      translation: 'Long translation',
      note: 'Favorite line',
      createdAt: 4200
    };
    const payload = toCloudBookmarkPayload('uid_1', bm);
    expect(payload.text.length).toBe(SYNC_LIMITS.maxTextLen);
    const parsed = fromCloudBookmarkDoc(payload as unknown as Record<string, unknown>)!;
    const merged = mergeBookmarkLists([], [parsed]);
    expect(merged).toHaveLength(1);
    expect(merged[0].key).toBe('morning_commute::5');
    expect(merged[0].note).toBe('Favorite line');
  });

  test('renderCloudSyncCard renders escaped signed-out, signed-in, and quota-exceeded states safely', () => {
    const signedOutHtml = renderCloudSyncCard({
      authReady: true,
      user: null,
      status: 'signed-out',
      lastSyncedAt: null,
      errorMessage: null,
      quotaExceeded: false,
      quotaUpgradeUrl: 'https://console.firebase.google.com'
    });
    expect(signedOutHtml).toContain('id="cloud-sync-card"');
    expect(signedOutHtml).toContain('id="btn-cloud-signin"');
    expect(signedOutHtml).toContain('Sign in with Google');

    const signedInHtml = renderCloudSyncCard({
      authReady: true,
      user: {
        uid: 'u1',
        email: 'learner@example.com',
        displayName: '<script>alert(1)</script>Lin',
        photoURL: '',
        emailVerified: true
      },
      status: 'error',
      lastSyncedAt: Date.now(),
      errorMessage: 'Quota exceeded',
      quotaExceeded: true,
      quotaUpgradeUrl: 'https://console.firebase.google.com/upgrade'
    });
    expect(signedInHtml).not.toContain('<script>');
    expect(signedInHtml).toContain('&lt;script&gt;');
    expect(signedInHtml).toContain('Upgrade in Firebase Console');
    expect(signedInHtml).toContain('id="btn-cloud-sync-now"');
    expect(signedInHtml).toContain('id="btn-cloud-signout"');
  });

  test('firestore.rules and firebase-blueprint.json enforce Eight Pillars & Dirty Dozen security invariants', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const blueprint = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
    );

    // Pillar 1: Default-deny catch-all
    expect(rules).toContain('match /{document=**}');
    expect(rules).toContain('allow read, write: if false;');

    // Pillar 2: Master gate & verified email gate
    expect(rules).toContain('request.auth.token.email_verified == true');
    expect(rules).toContain('exists(/databases/$(database)/documents/users/$(userId))');

    // Pillar 4 & 6: PII isolation (no user/syncState list), path ID regex hardening
    expect(rules).toContain('allow list: if false;');
    expect(rules).toContain("id.matches('^[a-zA-Z0-9_-]+$')");

    // Pillar 8: Temporal integrity
    expect(rules).toContain('incoming().createdAt == request.time');
    expect(rules).toContain('incoming().createdAt == existing().createdAt');
    expect(rules).toContain('incoming().updatedAt == request.time');

    // Zero base64 thumbnails or blob URLs in Firestore rules
    expect(rules).not.toContain('thumbnailDataUrl');
    expect(rules).toContain("val.matches('^https?://.*')");

    // Blueprint synchronicity checks
    expect(blueprint.entities.MediaCardDoc.properties.token.maxLength).toBe(SYNC_LIMITS.maxTokenLen);
    expect(blueprint.entities.CustomLessonDoc.properties.inlineSrt.maxLength).toBe(SYNC_LIMITS.maxInlineSrtLen);
    expect(blueprint.firestore['/users/{userId}'].schema).toBe('UserProfile');
  });
});
