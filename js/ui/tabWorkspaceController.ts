/**
 * PURPOSE: Strictly scoped Tab Workspace Controller.
 * WHY THIS EXISTS: Enforces UI Contract V2 — tabs ONLY control #tab-content and synchronize
 *                  both Desktop/Tablet top #tab-bar and Phone fixed #mobile-tab-bar.
 */

export type WorkspaceTabId = 'transcript' | 'word' | 'lab' | 'saved' | 'progress' | 'dev';

export class TabWorkspaceController {
  private activeTab: WorkspaceTabId = 'transcript';
  private desktopButtons: HTMLButtonElement[] = [];
  private mobileButtons: HTMLButtonElement[] = [];
  private panes: Map<WorkspaceTabId, HTMLElement> = new Map();
  private devEnabled = false;
  private onTabChangeCallbacks: Set<(tab: WorkspaceTabId) => void> = new Set();

  constructor() {
    this.desktopButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('#tab-bar .workspace-tab-btn')
    );
    this.mobileButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('#mobile-tab-bar .mobile-tab-btn')
    );

    const tabIds: WorkspaceTabId[] = ['transcript', 'word', 'lab', 'saved', 'progress', 'dev'];
    tabIds.forEach((id) => {
      const pane = document.getElementById(`pane-${id}`);
      if (pane) this.panes.set(id, pane);
    });

    this.bindTabButtons(this.desktopButtons);
    this.bindTabButtons(this.mobileButtons);
    this.selectTab('transcript');
  }

  private bindTabButtons(buttons: HTMLButtonElement[]) {
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tabId = btn.dataset.tab as WorkspaceTabId | undefined;
        if (tabId) {
          this.selectTab(tabId);
        }
      });

      btn.addEventListener('keydown', (e) => {
        const visible = buttons.filter((b) => !b.classList.contains('hidden'));
        const idx = visible.indexOf(btn);
        if (idx === -1) return;

        let nextIdx: number | null = null;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % visible.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + visible.length) % visible.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = visible.length - 1;

        if (nextIdx !== null) {
          e.preventDefault();
          const target = visible[nextIdx];
          target.focus();
          const tabId = target.dataset.tab as WorkspaceTabId | undefined;
          if (tabId) this.selectTab(tabId);
        }
      });
    });
  }

  selectTab(tabId: WorkspaceTabId) {
    if (tabId === 'dev' && !this.devEnabled) {
      tabId = 'transcript';
    }
    this.activeTab = tabId;

    const updateButtons = (buttons: HTMLButtonElement[]) => {
      buttons.forEach((btn) => {
        const isSelected = btn.dataset.tab === tabId;
        btn.setAttribute('aria-selected', String(isSelected));
        btn.setAttribute('tabindex', isSelected ? '0' : '-1');
      });
    };

    updateButtons(this.desktopButtons);
    updateButtons(this.mobileButtons);

    this.panes.forEach((pane, id) => {
      pane.classList.toggle('is-active', id === tabId);
    });

    if (typeof document !== 'undefined' && document.body) {
      document.body.dataset.activeTab = tabId;
    }

    this.onTabChangeCallbacks.forEach((cb) => cb(tabId));

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('linguaplay:active-tab-changed', {
          detail: { tab: tabId }
        })
      );
    }
  }

  getActiveTab(): WorkspaceTabId {
    return this.activeTab;
  }

  setDevModeVisible(enabled: boolean) {
    this.devEnabled = enabled;
    const desktopDev = document.getElementById('tab-dev');
    const sheetDevBtn = document.getElementById('sheet-btn-open-dev');
    desktopDev?.classList.toggle('hidden', !enabled);
    sheetDevBtn?.classList.toggle('hidden', !enabled);

    if (!enabled && this.activeTab === 'dev') {
      this.selectTab('transcript');
    }
  }

  updateBadgeCounts(transcriptCount: number, savedCount: number) {
    const elTranscript = document.getElementById('transcript-count');
    const elSaved = document.getElementById('saved-count');
    if (elTranscript) elTranscript.textContent = String(transcriptCount);
    if (elSaved) elSaved.textContent = String(savedCount);
  }

  onTabChange(cb: (tab: WorkspaceTabId) => void) {
    this.onTabChangeCallbacks.add(cb);
    return () => this.onTabChangeCallbacks.delete(cb);
  }
}
