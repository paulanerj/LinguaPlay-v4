/**
 * PURPOSE: Slide-up Media & Studio Options Bottom Sheet Controller.
 * WHY THIS EXISTS: Keeps phone & tablet headers clean and clutter-free while providing
 *                  one-tap access to media loading, layout modes, speed, and developer inspector.
 */

export class MobileSheetController {
  private backdrop: HTMLElement | null;
  private sheet: HTMLElement | null;
  private openBtn: HTMLElement | null;
  private closeBtn: HTMLElement | null;
  private isOpen = false;

  constructor() {
    this.backdrop = document.getElementById('mobile-sheet-backdrop');
    this.sheet = document.getElementById('mobile-sheet');
    this.openBtn = document.getElementById('btn-open-sheet');
    this.closeBtn = document.getElementById('btn-close-sheet');

    this.openBtn?.addEventListener('click', () => this.toggle());
    this.closeBtn?.addEventListener('click', () => this.close());
    this.backdrop?.addEventListener('click', () => this.close());

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });
  }

  open() {
    this.isOpen = true;
    this.backdrop?.classList.add('is-open');
    this.sheet?.classList.add('is-open');
    this.sheet?.setAttribute('aria-hidden', 'false');
    this.openBtn?.setAttribute('aria-expanded', 'true');
  }

  close() {
    this.isOpen = false;
    this.backdrop?.classList.remove('is-open');
    this.sheet?.classList.remove('is-open');
    this.sheet?.setAttribute('aria-hidden', 'true');
    this.openBtn?.setAttribute('aria-expanded', 'false');
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }
}
