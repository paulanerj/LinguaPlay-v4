/**
 * PURPOSE: Phase 44 / Phase 66 — Lazy-Loading Facade for Auth-Gated Offline-First Cloud Sync.
 * WHY THIS EXISTS: Preserves 100% of the CloudSyncEngine public API while keeping `vendor-firebase`
 *                  (~732 kB) and `cloudSyncMerger` (~30 kB) strictly lazy-loaded off the initial
 *                  startup bundle. Offline-first signed-out sessions download 0 bytes of Firebase;
 *                  returning signed-in users reconnect automatically on idle via a lightweight hint.
 */

import { readStorageString, removeStorageKey, writeStorageString } from './sharedUtils.ts';
import type { CloudSyncRuntime } from './cloudSyncRuntime.ts';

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

const CLOUD_SYNC_SESSION_HINT_KEY = 'linguaplay_cloud_sync_hint_v1';

class CloudSyncEngineFacade {
  private state: CloudSyncState = {
    authReady: true,
    user: null,
    status: 'signed-out',
    lastSyncedAt: null,
    errorMessage: null,
    quotaExceeded: false,
    quotaUpgradeUrl: 'https://console.firebase.google.com/'
  };

  private initialized = false;
  private runtime: CloudSyncRuntime | null = null;
  private runtimePromise: Promise<CloudSyncRuntime> | null = null;
  private listeners: Array<(state: CloudSyncState) => void> = [];
  private remoteHydratedListeners: Array<() => void> = [];

  public init(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    const hasSessionHint = readStorageString(CLOUD_SYNC_SESSION_HINT_KEY) === '1';
    if (hasSessionHint) {
      this.scheduleIdleReconnect();
      return;
    }

    // Backwards-compatible check for learners already signed in before the hint key existed
    try {
      const idb = window.indexedDB as IDBFactory & {
        databases?: () => Promise<Array<{ name?: string }>>;
      };
      if (idb && typeof idb.databases === 'function') {
        void idb
          .databases()
          .then((dbs) => {
            if (dbs.some((entry) => entry.name === 'firebaseLocalStorageDb')) {
              this.scheduleIdleReconnect();
            }
          })
          .catch(() => {
            // Ignore in restricted iframe / Safari environments
          });
      }
    } catch {
      // Offline-first fallback — stay signed-out until explicit Sign-In
    }
  }

  private scheduleIdleReconnect(): void {
    const start = () => {
      void this.ensureRuntime()
        .then((rt) => rt.startAuthListener())
        .catch(() => {
          // Offline-first resilience: local progress remains intact
        });
    };
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof win.requestIdleCallback === 'function') {
      setTimeout(() => win.requestIdleCallback!(start, { timeout: 2500 }), 400);
    } else {
      setTimeout(start, 600);
    }
  }

  public preloadRuntime(): void {
    if (this.runtime || this.runtimePromise || typeof window === 'undefined') return;
    void this.ensureRuntime().catch(() => {
      // Ignore pre-warm network errors
    });
  }

  private ensureRuntime(): Promise<CloudSyncRuntime> {
    if (this.runtime) return Promise.resolve(this.runtime);
    if (this.runtimePromise) return this.runtimePromise;

    this.runtimePromise = import('./cloudSyncRuntime.ts')
      .then(({ createCloudSyncRuntime }) => {
        const rt = createCloudSyncRuntime({
          emitState: (patch) => this.emitState(patch),
          emitRemoteHydrated: () => this.emitRemoteHydrated(),
          setSignedInHint: (signedIn) => {
            if (signedIn) writeStorageString(CLOUD_SYNC_SESSION_HINT_KEY, '1');
            else removeStorageKey(CLOUD_SYNC_SESSION_HINT_KEY);
          },
          getState: () => this.getState()
        });
        this.runtime = rt;
        return rt;
      })
      .catch((err) => {
        this.runtimePromise = null;
        throw err;
      });

    return this.runtimePromise;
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
    this.emitState({ status: 'syncing', errorMessage: null, quotaExceeded: false });
    try {
      const rt = await this.ensureRuntime();
      await rt.signIn();
    } catch {
      this.emitState({
        status: this.state.user ? 'error' : 'signed-out',
        errorMessage: 'Cloud sync could not load right now. Local progress remains safely saved.'
      });
    }
  }

  public async signOutUser(): Promise<void> {
    removeStorageKey(CLOUD_SYNC_SESSION_HINT_KEY);
    if (!this.runtime) {
      this.emitState({
        user: null,
        status: 'signed-out',
        lastSyncedAt: null,
        errorMessage: null,
        quotaExceeded: false
      });
      return;
    }
    await this.runtime.signOutUser();
  }

  public async syncNow(): Promise<void> {
    if (!this.runtime || !this.state.user?.emailVerified) return;
    await this.runtime.syncNow();
  }
}

export const cloudSyncEngine = new CloudSyncEngineFacade();
