/**
 * PURPOSE: Progressive Web App Controller (Phase 16).
 * WHY THIS EXISTS: Registers the VitePWA service worker for offline study caching,
 *                  manages in-app install prompts (Chromium + iOS Safari fallback guide),
 *                  suppresses prompts in standalone mode, and displays an offline connectivity banner.
 */

import { registerSW } from 'virtual:pwa-register';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export class PWAController {
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private isInstalled = false;
  private isIOS = false;

  private installWrap: HTMLElement | null;
  private installBtn: HTMLButtonElement | null;
  private installSubtext: HTMLElement | null;
  private iosModal: HTMLElement | null;
  private iosBackdrop: HTMLElement | null;
  private offlineBanner: HTMLElement | null;

  constructor() {
    this.installWrap = document.getElementById('pwa-install-section');
    this.installBtn = document.getElementById('btn-pwa-install') as HTMLButtonElement | null;
    this.installSubtext = document.getElementById('pwa-install-subtext');
    this.iosModal = document.getElementById('ios-install-modal');
    this.iosBackdrop = document.getElementById('ios-install-backdrop');
    this.offlineBanner = document.getElementById('offline-banner');

    this.detectEnvironment();
    this.registerServiceWorker();
    this.bindInstallEvents();
    this.bindConnectivityEvents();
    this.renderInstallUI();
  }

  private detectEnvironment() {
    if (typeof window === 'undefined') return;
    try {
      this.isInstalled =
        (typeof window.matchMedia === 'function' &&
          window.matchMedia('(display-mode: standalone)').matches) ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    } catch {
      this.isInstalled = false;
    }

    const ua = (window.navigator?.userAgent || '').toLowerCase();
    this.isIOS = /iphone|ipad|ipod/.test(ua);
  }

  private registerServiceWorker() {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    if (import.meta.env.DEV) {
      // Unregister ALL stale service workers (sw.js or dev-sw) on preview/dev origins so cached chunks never hijack Vite dev
      try {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => {
            regs.forEach((reg) => {
              void reg.unregister().catch(() => {});
            });
          })
          .catch(() => {});
      } catch {
        // Ignore in restricted iframe previews
      }
      return;
    }
    try {
      registerSW({
        immediate: true,
        onOfflineReady() {
          // App shell & assets cached cleanly for offline review
        }
      });
    } catch {
      // Ignore in restricted iframe previews
    }
  }

  private bindInstallEvents() {
    if (typeof window === 'undefined') return;

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredPrompt = e as BeforeInstallPromptEvent;
      this.renderInstallUI();
    });

    window.addEventListener('appinstalled', () => {
      this.isInstalled = true;
      this.deferredPrompt = null;
      this.renderInstallUI();
    });

    this.installBtn?.addEventListener('click', () => {
      void this.handleInstallClick();
    });

    document.getElementById('btn-close-ios-guide')?.addEventListener('click', () => this.closeIOSGuide());
    this.iosBackdrop?.addEventListener('click', () => this.closeIOSGuide());
  }

  private bindConnectivityEvents() {
    if (typeof window === 'undefined') return;
    const syncOnline = () => {
      const offline = !navigator.onLine;
      this.offlineBanner?.classList.toggle('hidden', !offline);
    };
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    syncOnline();
  }

  private async handleInstallClick() {
    if (this.deferredPrompt) {
      await this.deferredPrompt.prompt();
      const { outcome } = await this.deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        this.isInstalled = true;
        this.deferredPrompt = null;
        this.renderInstallUI();
      }
      return;
    }

    if (this.isIOS) {
      this.openIOSGuide();
    }
  }

  private openIOSGuide() {
    this.iosBackdrop?.classList.add('is-open');
    this.iosModal?.classList.add('is-open');
    this.iosModal?.setAttribute('aria-hidden', 'false');
  }

  private closeIOSGuide() {
    this.iosBackdrop?.classList.remove('is-open');
    this.iosModal?.classList.remove('is-open');
    this.iosModal?.setAttribute('aria-hidden', 'true');
  }

  private renderInstallUI() {
    if (!this.installWrap || !this.installBtn) return;

    if (this.isInstalled) {
      this.installWrap.classList.add('hidden');
      return;
    }

    if (this.deferredPrompt) {
      this.installWrap.classList.remove('hidden');
      this.installBtn.textContent = 'Install LinguaPlay App';
      if (this.installSubtext) {
        this.installSubtext.textContent = 'Add to your home screen for offline study & full-screen video.';
      }
      return;
    }

    if (this.isIOS) {
      this.installWrap.classList.remove('hidden');
      this.installBtn.textContent = 'Install on iPhone / iPad';
      if (this.installSubtext) {
        this.installSubtext.textContent = 'View Safari Share -> Add to Home Screen steps.';
      }
      return;
    }

    // Hide when browser cannot install right now (e.g. non-installable desktop context)
    this.installWrap.classList.add('hidden');
  }
}
