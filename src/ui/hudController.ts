import { CATALOG, CatalogItem, ShapeKind, ToolMode, getCatalogItem } from '../core/catalog';
import {
  SavedCourseV1,
  clearDraftFromStorage,
  decodeCourseCode,
  deleteSavedCourse,
  encodeCourseCode,
  listSavedCourses,
  loadDraftFromStorage,
  saveCourseToStorage,
  saveDraftToStorage,
} from '../core/courseStorage';
import { ScaleId } from '../core/music';
import { SynthEngine } from '../audio/synthEngine';
import { COURSE_PRESETS, CoursePresetId } from '../scene/stageBuilder';
import { ObstacleSelectionInfo, WorldController } from '../scene/worldController';

interface UndoEntry {
  label: string;
  snapshot: SavedCourseV1;
  courseId: CoursePresetId;
  isCustom: boolean;
  activeCourseSelectValue: string;
  wasDirty: boolean;
  restoreDeletedCourse?: SavedCourseV1;
  deleteCourseOnApply?: string;
}

type PopoverKind = 'stage' | 'physics' | 'help' | null;
type ToastActionKind = 'undo' | 'redo' | 'reset';

function shapeIconSvg(shape: ShapeKind, color: string): string {
  switch (shape) {
    case 'sphere':
      return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="${color}" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8" /></svg>`;
    case 'box':
      return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="${color}" stroke-width="1.8" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" /></svg>`;
    case 'cylinder':
      return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="${color}" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="3" /></svg>`;
    case 'pad':
      return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="${color}" stroke-width="1.8" aria-hidden="true"><path d="M4 15h16M7 11l5-5 5 5" /></svg>`;
    case 'spinner':
      return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="${color}" stroke-width="1.8" aria-hidden="true"><line x1="4" y1="12" x2="20" y2="12" /><circle cx="12" cy="12" r="3" /></svg>`;
  }
}

export class HudController {
  private readonly world: WorldController;
  private readonly synth: SynthEngine;

  private readonly itemButtons = new Map<string, HTMLButtonElement>();
  private readonly hudHeader: HTMLElement;
  private readonly hudFooter: HTMLElement;
  private readonly toolSpawnBtn: HTMLButtonElement;
  private readonly toolSelectBtn: HTMLButtonElement;
  private readonly menuToggleBtn: HTMLButtonElement;
  private readonly drawerCloseBtn: HTMLButtonElement;
  private readonly armedPieceChip: HTMLElement;
  private readonly armedPieceIconEl: HTMLElement;
  private readonly armedPieceNameEl: HTMLElement;
  private readonly drawer: HTMLElement;
  private readonly drawerSubtitleEl: HTMLElement;
  private readonly kitTablist: HTMLElement;
  private readonly tabToysBtn: HTMLButtonElement;
  private readonly tabObstaclesBtn: HTMLButtonElement;
  private readonly toysPanel: HTMLElement;
  private readonly obstaclesPanel: HTMLElement;
  private readonly activeCountEl: HTMLElement;
  private readonly noteReadoutEl: HTMLElement;
  private readonly noteDotEl: HTMLElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly audioToggleBtn: HTMLButtonElement;
  private readonly audioIconOn: Element;
  private readonly audioIconOff: Element;
  private readonly audioLabelEl: HTMLElement;
  private readonly audioUnlockBanner: HTMLButtonElement;
  private readonly selectionPill: HTMLElement;
  private readonly selectionNameEl: HTMLElement;
  private readonly selectionNoteEl: HTMLElement;
  private readonly rotateSelectedBtn: HTMLButtonElement;
  private readonly rotateSelectedLabelEl: HTMLElement;
  private readonly undoToast: HTMLElement;
  private readonly undoToastMsgEl: HTMLElement;
  private readonly undoToastBtn: HTMLButtonElement;
  private readonly rainBtn: HTMLButtonElement;
  private readonly resetStageBtn: HTMLButtonElement;
  private readonly resetStageLabelEl: HTMLElement;
  private readonly courseSelect: HTMLSelectElement;
  private readonly courseSelectDisplayEl: HTMLElement;
  private readonly scaleSelect: HTMLSelectElement;
  private readonly scaleSelectDisplayEl: HTMLElement;
  private readonly scaleSelectShellEl: HTMLElement;
  private readonly gravitySlider: HTMLInputElement;
  private readonly gravityValue: HTMLElement;
  private readonly bounceSlider: HTMLInputElement;
  private readonly bounceValue: HTMLElement;
  private readonly mobileMoreBtn: HTMLButtonElement;
  private readonly footerSecondaryActions: HTMLElement;
  private readonly stageMenuBtn: HTMLButtonElement;
  private readonly physicsMenuBtn: HTMLButtonElement;
  private readonly helpBtn: HTMLButtonElement;
  private readonly stagePopover: HTMLElement;
  private readonly physicsPopover: HTMLElement;
  private readonly helpPopover: HTMLElement;
  private readonly saveCourseBtn: HTMLButtonElement;
  private readonly saveCourseForm: HTMLFormElement;
  private readonly saveCourseNameInput: HTMLInputElement;
  private readonly codePanel: HTMLFormElement;
  private readonly codeInput: HTMLTextAreaElement;
  private readonly codeActionBtn: HTMLButtonElement;
  private readonly deleteCourseBtn: HTMLButtonElement;
  private readonly customStatusEl: HTMLElement;

  private activeItemId = 'bouncy-ball';
  private lastToyId = 'bouncy-ball';
  private lastObstacleId = 'spring-bumper';
  private activeTool: ToolMode = 'spawn';
  private drawerOpen = true;
  private wasWideViewport = window.innerWidth >= 960;
  private mobileMoreOpen = false;
  private autoRain = false;
  private notesEnabled = true;
  private lastMusicalScale: ScaleId = 'pentatonic';
  private currentBounce = 0.85;
  private savedCourses: SavedCourseV1[] = [];
  private activeCourseSelectValue = 'chime-cascade';
  private codePanelMode: 'export' | 'import' = 'export';
  private openPopover: PopoverKind = null;

  private stageDirty = false;
  private readonly undoStack: UndoEntry[] = [];
  private readonly redoStack: UndoEntry[] = [];
  private toastAction: ToastActionKind = 'undo';
  private undoToastTimer: number | null = null;
  private draftSaveTimer: number | null = null;
  private resetConfirmTimer: number | null = null;
  private deleteCourseConfirmTimer: number | null = null;
  private pendingOverwriteName: string | null = null;
  private pendingImportOverwriteName: string | null = null;
  private hasSelectedObstacle = false;
  private lastSelection: ObstacleSelectionInfo | null = null;

  constructor(world: WorldController, synth: SynthEngine) {
    this.world = world;
    this.synth = synth;

    this.hudHeader = this.requireEl('hud-header');
    this.hudFooter = this.requireEl('hud-footer');
    this.toolSpawnBtn = this.requireEl('tool-spawn-btn');
    this.toolSelectBtn = this.requireEl('tool-select-btn');
    this.menuToggleBtn = this.requireEl('menu-toggle-btn');
    this.drawerCloseBtn = this.requireEl('drawer-close-btn');
    this.armedPieceChip = this.requireEl('armed-piece-chip');
    this.armedPieceIconEl = this.requireEl('armed-piece-icon');
    this.armedPieceNameEl = this.requireEl('armed-piece-name');
    this.drawer = this.requireEl('item-drawer');
    this.drawerSubtitleEl = this.requireEl('drawer-subtitle');
    this.kitTablist = this.requireEl('kit-tablist');
    this.tabToysBtn = this.requireEl('tab-toys-btn');
    this.tabObstaclesBtn = this.requireEl('tab-obstacles-btn');
    this.toysPanel = this.requireEl('toys-panel');
    this.obstaclesPanel = this.requireEl('obstacles-panel');
    this.activeCountEl = this.requireEl('active-count');
    this.noteReadoutEl = this.requireEl('note-readout');
    this.noteDotEl = this.requireEl('note-dot');
    this.undoBtn = this.requireEl('undo-btn');
    this.redoBtn = this.requireEl('redo-btn');
    this.audioToggleBtn = this.requireEl('audio-toggle-btn');
    this.audioIconOn = this.requireEl('audio-icon-on');
    this.audioIconOff = this.requireEl('audio-icon-off');
    this.audioLabelEl = this.requireEl('audio-label');
    this.audioUnlockBanner = this.requireEl('audio-unlock-banner');
    this.selectionPill = this.requireEl('selection-pill');
    this.selectionNameEl = this.requireEl('selection-name');
    this.selectionNoteEl = this.requireEl('selection-note');
    this.rotateSelectedBtn = this.requireEl('rotate-selected-btn');
    this.rotateSelectedLabelEl = this.requireEl('rotate-selected-label');
    this.undoToast = this.requireEl('undo-toast');
    this.undoToastMsgEl = this.requireEl('undo-toast-msg');
    this.undoToastBtn = this.requireEl('undo-toast-btn');
    this.rainBtn = this.requireEl('rain-btn');
    this.resetStageBtn = this.requireEl('reset-stage-btn');
    this.resetStageLabelEl = this.requireEl('reset-stage-label');
    this.courseSelect = this.requireEl<HTMLSelectElement>('course-select');
    this.courseSelectDisplayEl = this.requireEl('course-select-display');
    this.scaleSelect = this.requireEl<HTMLSelectElement>('scale-select');
    this.scaleSelectDisplayEl = this.requireEl('scale-select-display');
    this.scaleSelectShellEl = this.requireEl('scale-select-shell');
    this.gravitySlider = this.requireEl<HTMLInputElement>('gravity-slider');
    this.gravityValue = this.requireEl('gravity-value');
    this.bounceSlider = this.requireEl<HTMLInputElement>('bounce-slider');
    this.bounceValue = this.requireEl('bounce-value');
    this.mobileMoreBtn = this.requireEl('mobile-more-btn');
    this.footerSecondaryActions = this.requireEl('footer-secondary-actions');
    this.stageMenuBtn = this.requireEl('stage-menu-btn');
    this.physicsMenuBtn = this.requireEl('physics-menu-btn');
    this.helpBtn = this.requireEl('help-btn');
    this.stagePopover = this.requireEl('stage-popover');
    this.physicsPopover = this.requireEl('physics-popover');
    this.helpPopover = this.requireEl('help-popover');
    this.saveCourseBtn = this.requireEl('save-course-btn');
    this.saveCourseForm = this.requireEl<HTMLFormElement>('save-course-form');
    this.saveCourseNameInput = this.requireEl<HTMLInputElement>('save-course-name');
    this.codePanel = this.requireEl<HTMLFormElement>('code-panel');
    this.codeInput = this.requireEl<HTMLTextAreaElement>('course-code-input');
    this.codeActionBtn = this.requireEl<HTMLButtonElement>('code-action-btn');
    this.deleteCourseBtn = this.requireEl<HTMLButtonElement>('delete-course-btn');
    this.customStatusEl = this.requireEl('custom-status');

    this.savedCourses = listSavedCourses(window.localStorage);
    this.renderCourseMenu();
    this.renderItemMenu();
    this.setDrawerOpen(window.innerWidth >= 960);
    this.syncArmedPieceChip();
    this.syncAudioUI();
    this.syncUndoRedoButtons();
    this.synth.onReady(() => this.syncAudioUI());

    this.restoreDraftIfPresent();
    this.bindControls();
    this.bindKeyboard();

    const insetObserver = new ResizeObserver(() => {
      this.syncStageInsets();
      this.repositionActivePopover();
    });
    insetObserver.observe(this.hudHeader);
    insetObserver.observe(this.hudFooter);
    this.syncStageInsets();
  }

  private requireEl<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing HUD element #${id}`);
    return el as T;
  }

  private scheduleDraftSave(): void {
    if (!this.stageDirty) return;
    if (this.draftSaveTimer !== null) {
      window.clearTimeout(this.draftSaveTimer);
    }
    this.draftSaveTimer = window.setTimeout(() => {
      this.draftSaveTimer = null;
      this.flushDraftSaveNow();
    }, 450);
  }

  flushDraftSaveNow(): void {
    if (!this.stageDirty || this.world.isDisposed()) return;
    if (this.draftSaveTimer !== null) {
      window.clearTimeout(this.draftSaveTimer);
      this.draftSaveTimer = null;
    }
    const snapshot = this.world.exportCurrentCourse(this.world.getCurrentCourseName());
    saveDraftToStorage(window.localStorage, {
      version: 1,
      courseId: this.world.getCurrentCourseId(),
      activeCourseSelectValue: this.activeCourseSelectValue,
      bounce: this.currentBounce,
      snapshot,
    });
  }

  private clearDraft(): void {
    if (this.draftSaveTimer !== null) {
      window.clearTimeout(this.draftSaveTimer);
      this.draftSaveTimer = null;
    }
    clearDraftFromStorage(window.localStorage);
  }

  private restoreDraftIfPresent(): void {
    const draft = loadDraftFromStorage(window.localStorage);
    if (!draft) return;

    const courseId: CoursePresetId = COURSE_PRESETS.some((p) => p.id === draft.courseId)
      ? (draft.courseId as CoursePresetId)
      : 'chime-cascade';
    const isCustom = draft.activeCourseSelectValue.startsWith('custom:');

    this.world.restoreCourseSnapshot(draft.snapshot, courseId, isCustom);
    this.activeCourseSelectValue = draft.activeCourseSelectValue;
    this.renderCourseMenu();
    if (Array.from(this.courseSelect.options).some((opt) => opt.value === draft.activeCourseSelectValue)) {
      this.courseSelect.value = draft.activeCourseSelectValue;
    } else {
      this.activeCourseSelectValue = courseId;
      this.courseSelect.value = courseId;
    }
    this.lastMusicalScale = draft.snapshot.scale;
    this.scaleSelect.value = draft.snapshot.scale;

    const absGravity = Math.abs(draft.snapshot.gravity);
    this.gravitySlider.value = String(absGravity);
    this.gravityValue.textContent = absGravity.toFixed(1);

    this.applyBounceValue(draft.bounce);
    this.stageDirty = true;
    this.syncSelectDisplays();
    this.syncAudioUI();
    this.showActionToast('Restored last unsaved stage', 'reset');
  }

  private applyBounceValue(val: number): void {
    const clamped = Math.round(Math.max(0.3, Math.min(0.98, val)) * 100) / 100;
    this.currentBounce = clamped;
    this.bounceSlider.value = String(clamped);
    this.bounceValue.textContent = `${Math.round(clamped * 100)}%`;
    this.world.setBounce(clamped);
  }

  markStageDirty(): void {
    this.stageDirty = true;
    this.scheduleDraftSave();
  }

  pushUndoSnapshot(label: string): void {
    const snapshot = this.world.exportCurrentCourse(this.world.getCurrentCourseName());
    this.pushPreCapturedUndoSnapshot(snapshot, label);
  }

  pushPreCapturedUndoSnapshot(
    snapshot: SavedCourseV1,
    label: string,
    restoreDeletedCourse?: SavedCourseV1
  ): void {
    const isCustom = this.activeCourseSelectValue.startsWith('custom:');
    this.undoStack.push({
      label,
      snapshot,
      courseId: this.world.getCurrentCourseId(),
      isCustom,
      activeCourseSelectValue: this.activeCourseSelectValue,
      wasDirty: this.stageDirty,
      restoreDeletedCourse,
    });
    if (this.undoStack.length > 30) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.syncUndoRedoButtons();
  }

  private syncUndoRedoButtons(): void {
    const prevUndo = this.undoStack[this.undoStack.length - 1];
    this.undoBtn.disabled = !prevUndo;
    if (prevUndo) {
      this.undoBtn.title = `Undo: ${prevUndo.label} (Ctrl+Z)`;
      this.undoBtn.setAttribute('aria-label', `Undo: ${prevUndo.label}`);
    } else {
      this.undoBtn.title = 'Nothing to undo (Ctrl+Z)';
      this.undoBtn.setAttribute('aria-label', 'Undo');
    }

    const nextRedo = this.redoStack[this.redoStack.length - 1];
    this.redoBtn.disabled = !nextRedo;
    if (nextRedo) {
      this.redoBtn.title = `Redo: ${nextRedo.label} (Ctrl+Shift+Z)`;
      this.redoBtn.setAttribute('aria-label', `Redo: ${nextRedo.label}`);
    } else {
      this.redoBtn.title = 'Nothing to redo (Ctrl+Shift+Z)';
      this.redoBtn.setAttribute('aria-label', 'Redo');
    }
  }

  private syncArmedPieceChip(): void {
    const item = getCatalogItem(this.activeItemId);
    this.armedPieceIconEl.innerHTML = shapeIconSvg(item.shape, item.color);
    this.armedPieceNameEl.textContent = item.name;
    this.armedPieceChip.classList.toggle('is-hidden', this.drawerOpen);
    this.menuToggleBtn.setAttribute(
      'aria-label',
      `Toggle instrument kit (active: ${item.name})`
    );
  }

  private syncUnlockBannerVisibility(): void {
    const drawerBlocksBanner = this.drawerOpen && window.innerWidth < 960;
    const hideBanner =
      !this.notesEnabled || this.synth.isReady() || drawerBlocksBanner;
    this.audioUnlockBanner.classList.toggle('is-hidden', hideBanner);
  }

  private setDrawerOpen(open: boolean): void {
    this.drawerOpen = open;
    this.drawer.classList.toggle('is-collapsed', !open);
    this.drawer.inert = !open;
    this.drawer.setAttribute('aria-hidden', String(!open));
    this.menuToggleBtn.setAttribute('aria-expanded', String(open));
    this.syncArmedPieceChip();
    this.syncUnlockBannerVisibility();
    this.syncStageInsets();
  }

  private setMobileMoreOpen(open: boolean): void {
    this.mobileMoreOpen = open;
    this.footerSecondaryActions.classList.toggle('is-mobile-open', open);
    this.mobileMoreBtn.setAttribute('aria-expanded', String(open));
    this.mobileMoreBtn.setAttribute('aria-pressed', String(open));
    if (!open) {
      this.setOpenPopover(null);
    }
  }

  private syncStageInsets(): void {
    const wideViewport = window.innerWidth >= 960;
    const headerRect = this.hudHeader.getBoundingClientRect();
    const footerRect = this.hudFooter.getBoundingClientRect();
    this.world.setStageInsets({
      left: this.drawerOpen && wideViewport ? 268 : 0,
      top: Math.round(headerRect.height),
      bottom: Math.round(footerRect.height),
    });
  }

  private selectCatalogItem(itemId: string, autoCloseMobile: boolean): void {
    const item = getCatalogItem(itemId);
    this.activeItemId = item.id;
    if (item.category === 'toy') {
      this.lastToyId = item.id;
    } else {
      this.lastObstacleId = item.id;
    }
    this.world.setSelectedItem(item.id);
    this.setToolMode('spawn');
    this.updateItemSelectionUI();
    this.syncArmedPieceChip();
    if (autoCloseMobile && window.innerWidth < 960) {
      this.setDrawerOpen(false);
    }
  }

  private setKitTab(tab: 'toys' | 'obstacles'): void {
    const isToys = tab === 'toys';
    this.tabToysBtn.classList.toggle('is-active', isToys);
    this.tabToysBtn.setAttribute('aria-selected', String(isToys));
    this.tabToysBtn.tabIndex = isToys ? 0 : -1;
    this.tabObstaclesBtn.classList.toggle('is-active', !isToys);
    this.tabObstaclesBtn.setAttribute('aria-selected', String(!isToys));
    this.tabObstaclesBtn.tabIndex = !isToys ? 0 : -1;
    this.toysPanel.classList.toggle('is-hidden', !isToys);
    this.obstaclesPanel.classList.toggle('is-hidden', isToys);
    this.selectCatalogItem(isToys ? this.lastToyId : this.lastObstacleId, false);
  }

  private clearCustomStatus(): void {
    this.customStatusEl.textContent = '';
    this.customStatusEl.classList.remove('is-error');
    this.customStatusEl.classList.add('is-hidden');
    this.saveCourseNameInput.removeAttribute('aria-invalid');
    this.saveCourseNameInput.removeAttribute('aria-describedby');
    this.codeInput.removeAttribute('aria-invalid');
    this.codeInput.removeAttribute('aria-describedby');
  }

  private getPopoverNodes(kind: PopoverKind): { popover: HTMLElement; trigger: HTMLElement } | null {
    if (kind === 'stage') return { popover: this.stagePopover, trigger: this.stageMenuBtn };
    if (kind === 'physics') return { popover: this.physicsPopover, trigger: this.physicsMenuBtn };
    if (kind === 'help') return { popover: this.helpPopover, trigger: this.helpBtn };
    return null;
  }

  private positionOpenPopover(popover: HTMLElement, trigger: HTMLElement): void {
    if (window.innerWidth < 640 && this.mobileMoreOpen) {
      const trayHeight = Math.round(this.footerSecondaryActions.getBoundingClientRect().height);
      popover.style.bottom = `${Math.max(44, trayHeight + 18)}px`;
      popover.style.left = '0px';
      popover.style.right = '0px';
      return;
    }

    popover.style.right = '';
    popover.style.bottom = 'calc(100% + 10px)';

    const footerRect = this.hudFooter.getBoundingClientRect();
    const triggerRect = trigger.getBoundingClientRect();
    const popWidth = popover.offsetWidth || 300;
    const desiredLeft =
      triggerRect.left - footerRect.left + triggerRect.width / 2 - popWidth / 2;
    const maxLeft = Math.max(0, footerRect.width - popWidth);
    const clampedLeft = Math.max(0, Math.min(maxLeft, desiredLeft));
    popover.style.left = `${Math.round(clampedLeft)}px`;
  }

  private repositionActivePopover(): void {
    const active = this.getPopoverNodes(this.openPopover);
    if (active) {
      this.positionOpenPopover(active.popover, active.trigger);
    }
  }

  private setOpenPopover(kind: PopoverKind, restoreFocusTo?: HTMLElement): void {
    const prev = this.openPopover;
    this.openPopover = kind;

    this.stagePopover.classList.toggle('is-hidden', kind !== 'stage');
    this.physicsPopover.classList.toggle('is-hidden', kind !== 'physics');
    this.helpPopover.classList.toggle('is-hidden', kind !== 'help');

    this.stageMenuBtn.setAttribute('aria-expanded', String(kind === 'stage'));
    this.physicsMenuBtn.setAttribute('aria-expanded', String(kind === 'physics'));
    this.helpBtn.setAttribute('aria-expanded', String(kind === 'help'));

    if (kind !== 'stage') {
      this.pendingOverwriteName = null;
      this.pendingImportOverwriteName = null;
      this.clearDeleteCourseConfirm();
      this.clearCustomStatus();
    }

    const active = this.getPopoverNodes(kind);
    if (active) {
      this.positionOpenPopover(active.popover, active.trigger);
    }

    if (kind === 'stage') {
      this.saveCourseBtn.focus();
    } else if (kind === 'physics') {
      this.gravitySlider.focus();
    } else if (kind === 'help') {
      this.requireEl('help-popover-close').focus();
    } else if (prev && restoreFocusTo) {
      restoreFocusTo.focus();
    }
  }

  private captureCurrentEntry(
    label: string,
    wasDirty: boolean,
    restoreDeletedCourse?: SavedCourseV1,
    deleteCourseOnApply?: string
  ): UndoEntry {
    const isCustom = this.activeCourseSelectValue.startsWith('custom:');
    const snapshot = this.world.exportCurrentCourse(this.world.getCurrentCourseName());
    return {
      label,
      snapshot,
      courseId: this.world.getCurrentCourseId(),
      isCustom,
      activeCourseSelectValue: this.activeCourseSelectValue,
      wasDirty,
      restoreDeletedCourse,
      deleteCourseOnApply,
    };
  }

  private scheduleToastHide(): void {
    if (this.undoToastTimer !== null) {
      window.clearTimeout(this.undoToastTimer);
    }
    this.undoToastTimer = window.setTimeout(() => {
      this.hideActionToast();
    }, 6500);
  }

  private hideActionToast(): void {
    if (this.undoToastTimer !== null) {
      window.clearTimeout(this.undoToastTimer);
      this.undoToastTimer = null;
    }
    this.undoToast.classList.add('is-hidden');
  }

  private showActionToast(label: string, action: ToastActionKind): void {
    this.toastAction = action;
    this.undoToastMsgEl.textContent = label;
    this.undoToastBtn.textContent =
      action === 'undo' ? 'Undo' : action === 'redo' ? 'Redo' : 'Reset';
    this.undoToast.classList.remove('is-hidden');
    this.scheduleToastHide();
  }

  private applyCourseEntry(entry: UndoEntry): void {
    if (entry.restoreDeletedCourse) {
      try {
        this.savedCourses = saveCourseToStorage(window.localStorage, entry.restoreDeletedCourse);
      } catch {
        // Best-effort storage restore
      }
    }
    if (entry.deleteCourseOnApply) {
      try {
        this.savedCourses = deleteSavedCourse(window.localStorage, entry.deleteCourseOnApply);
      } catch {
        // Best-effort storage delete
      }
    }

    this.world.restoreCourseSnapshot(entry.snapshot, entry.courseId, entry.isCustom);
    this.activeCourseSelectValue = entry.activeCourseSelectValue;
    this.renderCourseMenu();
    this.courseSelect.value = entry.activeCourseSelectValue;
    this.lastMusicalScale = entry.snapshot.scale;
    this.scaleSelect.value = entry.snapshot.scale;

    const absGravity = Math.abs(entry.snapshot.gravity);
    this.gravitySlider.value = String(absGravity);
    this.gravityValue.textContent = absGravity.toFixed(1);
    this.stageDirty = entry.wasDirty;
    if (this.stageDirty) {
      this.scheduleDraftSave();
    } else {
      this.clearDraft();
    }
    this.syncSelectDisplays();
    this.syncAudioUI();
  }

  private performUndo(): void {
    const entry = this.undoStack.pop();
    if (!entry) return;

    const currentForRedo = this.captureCurrentEntry(
      entry.label,
      this.stageDirty,
      undefined,
      entry.restoreDeletedCourse?.name
    );
    this.redoStack.push(currentForRedo);
    if (this.redoStack.length > 30) {
      this.redoStack.shift();
    }

    this.applyCourseEntry(entry);
    this.syncUndoRedoButtons();
    this.showActionToast(`Undid: ${entry.label}`, 'redo');
  }

  private performRedo(): void {
    const entry = this.redoStack.pop();
    if (!entry) return;

    const deletedObj = entry.deleteCourseOnApply
      ? this.savedCourses.find(
          (c) => c.name.toLowerCase() === entry.deleteCourseOnApply?.toLowerCase()
        )
      : undefined;
    const currentForUndo = this.captureCurrentEntry(
      entry.label,
      this.stageDirty,
      deletedObj
    );
    this.undoStack.push(currentForUndo);
    if (this.undoStack.length > 30) {
      this.undoStack.shift();
    }

    this.applyCourseEntry(entry);
    this.syncUndoRedoButtons();
    this.showActionToast(`Redid: ${entry.label}`, 'undo');
  }

  private clearResetConfirm(): void {
    if (this.resetConfirmTimer !== null) {
      window.clearTimeout(this.resetConfirmTimer);
      this.resetConfirmTimer = null;
    }
    this.resetStageBtn.classList.remove('is-confirming');
    this.resetStageLabelEl.textContent = 'Reset Stage';
  }

  private clearDeleteCourseConfirm(): void {
    if (this.deleteCourseConfirmTimer !== null) {
      window.clearTimeout(this.deleteCourseConfirmTimer);
      this.deleteCourseConfirmTimer = null;
    }
    this.deleteCourseBtn.classList.remove('is-confirming');
    this.updateDeleteCourseButton();
  }

  private syncSelectDisplays(): void {
    const courseOpt = this.courseSelect.selectedOptions[0];
    this.courseSelectDisplayEl.textContent =
      courseOpt?.textContent || this.world.getCurrentCourseName();
    const scaleOpt = this.scaleSelect.selectedOptions[0];
    this.scaleSelectDisplayEl.textContent = scaleOpt?.textContent || 'Pentatonic · Bright';
  }

  private renderCourseMenu(): void {
    this.courseSelect.innerHTML = '';

    const presetGroup = document.createElement('optgroup');
    presetGroup.label = 'Presets';
    for (const preset of COURSE_PRESETS) {
      const option = document.createElement('option');
      option.value = preset.id;
      option.textContent = preset.name;
      presetGroup.appendChild(option);
    }
    this.courseSelect.appendChild(presetGroup);

    if (this.savedCourses.length > 0) {
      const customGroup = document.createElement('optgroup');
      customGroup.label = 'Custom Saved';
      for (const saved of this.savedCourses) {
        const option = document.createElement('option');
        option.value = `custom:${saved.name}`;
        option.textContent = saved.name;
        customGroup.appendChild(option);
      }
      this.courseSelect.appendChild(customGroup);
    }

    this.courseSelect.value = this.activeCourseSelectValue;
    this.syncSelectDisplays();
    this.updateDeleteCourseButton();
  }

  private updateDeleteCourseButton(): void {
    if (this.activeCourseSelectValue.startsWith('custom:')) {
      const name = this.activeCourseSelectValue.slice('custom:'.length);
      this.deleteCourseBtn.textContent = `Delete "${name}"`;
      this.deleteCourseBtn.classList.remove('is-hidden');
      return;
    }
    this.deleteCourseBtn.classList.add('is-hidden');
  }

  private selectCourse(id: CoursePresetId, recordUndo = true): void {
    if (recordUndo && this.stageDirty) {
      this.pushUndoSnapshot('Switch course');
      this.showActionToast('Switched course', 'undo');
    }
    void this.synth.unlock().then(() => this.syncAudioUI());
    const preset = this.world.loadCourse(id);
    this.activeCourseSelectValue = preset.id;
    this.courseSelect.value = preset.id;
    this.lastMusicalScale = preset.defaultScale;
    this.scaleSelect.value = preset.defaultScale;
    const absGravity = Math.abs(preset.defaultGravity);
    this.gravitySlider.value = String(absGravity);
    this.gravityValue.textContent = absGravity.toFixed(1);
    this.applyBounceValue(0.85);
    this.stageDirty = false;
    this.clearDraft();
    this.clearResetConfirm();
    this.syncSelectDisplays();
    this.updateDeleteCourseButton();
  }

  private loadSavedCourse(saved: SavedCourseV1, recordUndo = true): void {
    if (recordUndo && this.stageDirty) {
      this.pushUndoSnapshot('Switch course');
      this.showActionToast('Switched course', 'undo');
    }
    void this.synth.unlock().then(() => this.syncAudioUI());
    this.world.loadCustomCourse(saved);
    this.activeCourseSelectValue = `custom:${saved.name}`;
    this.courseSelect.value = this.activeCourseSelectValue;
    this.lastMusicalScale = saved.scale;
    this.scaleSelect.value = saved.scale;
    const absGravity = Math.abs(saved.gravity);
    this.gravitySlider.value = String(absGravity);
    this.gravityValue.textContent = absGravity.toFixed(1);
    this.applyBounceValue(0.85);
    this.stageDirty = false;
    this.clearDraft();
    this.clearResetConfirm();
    this.syncSelectDisplays();
    this.updateDeleteCourseButton();
  }

  private showCustomStatus(
    msg: string,
    isError = false,
    invalidTarget?: HTMLInputElement | HTMLTextAreaElement
  ): void {
    this.customStatusEl.textContent = msg;
    this.customStatusEl.classList.toggle('is-error', isError);
    this.customStatusEl.classList.remove('is-hidden');
    if (invalidTarget && isError) {
      invalidTarget.setAttribute('aria-invalid', 'true');
      invalidTarget.setAttribute('aria-describedby', 'custom-status');
    }
  }

  private syncAudioUI(): void {
    if (!this.notesEnabled) {
      this.audioToggleBtn.setAttribute('aria-pressed', 'false');
      this.audioToggleBtn.classList.remove('is-audio-locked');
      this.audioIconOn.classList.add('is-hidden');
      this.audioIconOff.classList.remove('is-hidden');
      this.audioLabelEl.textContent = 'Muted';
      this.scaleSelectShellEl.classList.add('opacity-50');
      this.syncUnlockBannerVisibility();
      this.noteReadoutEl.textContent = 'OFF';
      this.noteDotEl.style.background = '#78716c';
      return;
    }

    this.audioIconOn.classList.remove('is-hidden');
    this.audioIconOff.classList.add('is-hidden');
    this.scaleSelectShellEl.classList.remove('opacity-50');

    if (!this.synth.isReady()) {
      this.audioToggleBtn.setAttribute('aria-pressed', 'false');
      this.audioToggleBtn.classList.add('is-audio-locked');
      this.audioLabelEl.textContent = 'Sound';
      this.syncUnlockBannerVisibility();
      this.noteReadoutEl.textContent = '--';
      this.noteDotEl.style.background = '#f59e0b';
      return;
    }

    this.audioToggleBtn.setAttribute('aria-pressed', 'true');
    this.audioToggleBtn.classList.remove('is-audio-locked');
    this.audioLabelEl.textContent = 'Sound On';
    this.syncUnlockBannerVisibility();
    if (this.noteReadoutEl.textContent === 'OFF') {
      this.noteReadoutEl.textContent = '--';
    }
    this.noteDotEl.style.background = '#34d399';
  }

  private setNotesEnabled(enabled: boolean): void {
    this.notesEnabled = enabled;
    this.world.setNotesEnabled(enabled);
    this.syncAudioUI();
  }

  private renderItemMenu(): void {
    const toysList = this.requireEl('toys-list');
    const obstaclesList = this.requireEl('obstacles-list');

    toysList.innerHTML = '';
    obstaclesList.innerHTML = '';

    for (const item of CATALOG) {
      const btn = this.createItemButton(item);
      this.itemButtons.set(item.id, btn);
      if (item.category === 'toy') {
        toysList.appendChild(btn);
      } else {
        obstaclesList.appendChild(btn);
      }
    }

    this.updateItemSelectionUI();
  }

  private createItemButton(item: CatalogItem): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      'item-card touch-target flex items-center gap-2.5 w-full px-2.5 py-2 rounded-lg border border-white/10 bg-surface-raised/70 text-left transition-colors hover:bg-primary/15 hover:border-white/25';
    btn.dataset.itemId = item.id;
    btn.setAttribute('aria-pressed', String(item.id === this.activeItemId));
    btn.innerHTML = `
      <span class="inline-flex items-center justify-center w-8 h-8 shrink-0 rounded-md bg-white/6">${shapeIconSvg(item.shape, item.color)}</span>
      <span class="flex flex-col gap-0.5 min-w-0">
        <span class="text-[13px] font-semibold text-ink leading-tight">${item.name}</span>
        <span class="text-[12px] text-muted leading-tight">${item.tag}</span>
      </span>
    `;
    btn.addEventListener('click', () => {
      void this.synth.unlock().then(() => this.syncAudioUI());
      this.selectCatalogItem(item.id, true);
    });
    return btn;
  }

  private updateItemSelectionUI(): void {
    for (const [id, btn] of this.itemButtons) {
      const selected = id === this.activeItemId;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-pressed', String(selected));
    }
  }

  setToolMode(mode: ToolMode): void {
    this.activeTool = mode;
    this.world.setToolMode(mode);

    const isSpawn = mode === 'spawn';
    this.toolSpawnBtn.classList.toggle('is-active', isSpawn);
    this.toolSpawnBtn.setAttribute('aria-pressed', String(isSpawn));
    this.toolSelectBtn.classList.toggle('is-active', !isSpawn);
    this.toolSelectBtn.setAttribute('aria-pressed', String(!isSpawn));

    this.drawer.classList.toggle('is-select-mode', !isSpawn);
    this.drawerSubtitleEl.textContent = isSpawn
      ? 'Pick a piece, tap the stage'
      : 'Tap obstacle to tune · Drag toy to fling';

    if (!isSpawn && this.lastSelection) {
      this.updateSelectedObstacle(this.lastSelection);
    }
  }

  private bindControls(): void {
    this.toolSpawnBtn.addEventListener('click', () => {
      void this.synth.unlock().then(() => this.syncAudioUI());
      this.setToolMode('spawn');
    });

    this.toolSelectBtn.addEventListener('click', () => {
      void this.synth.unlock().then(() => this.syncAudioUI());
      this.setToolMode('select');
    });

    this.menuToggleBtn.addEventListener('click', () => {
      this.setDrawerOpen(!this.drawerOpen);
    });

    this.drawerCloseBtn.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.menuToggleBtn.focus();
    });

    window.addEventListener('resize', () => {
      const isWideNow = window.innerWidth >= 960;
      if (this.wasWideViewport && !isWideNow && this.drawerOpen) {
        this.setDrawerOpen(false);
      }
      this.wasWideViewport = isWideNow;

      if (window.innerWidth >= 640 && this.mobileMoreOpen) {
        this.setMobileMoreOpen(false);
      }

      this.syncUnlockBannerVisibility();
      this.syncStageInsets();
      this.repositionActivePopover();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.flushDraftSaveNow();
      }
    });

    this.tabToysBtn.addEventListener('click', () => this.setKitTab('toys'));
    this.tabObstaclesBtn.addEventListener('click', () => this.setKitTab('obstacles'));
    this.kitTablist.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        const nextTab = e.target === this.tabToysBtn ? 'obstacles' : 'toys';
        this.setKitTab(nextTab);
        (nextTab === 'toys' ? this.tabToysBtn : this.tabObstaclesBtn).focus();
      }
    });

    this.undoBtn.addEventListener('click', () => this.performUndo());
    this.redoBtn.addEventListener('click', () => this.performRedo());

    this.audioToggleBtn.addEventListener('click', async () => {
      if (!this.notesEnabled) {
        await this.synth.unlock();
        this.setNotesEnabled(true);
        return;
      }
      if (!this.synth.isReady()) {
        await this.synth.unlock();
        this.syncAudioUI();
        return;
      }
      this.setNotesEnabled(false);
    });

    this.audioUnlockBanner.addEventListener('click', async () => {
      await this.synth.unlock();
      if (!this.notesEnabled) {
        this.setNotesEnabled(true);
      } else {
        this.syncAudioUI();
      }
    });

    this.mobileMoreBtn.addEventListener('click', () => {
      this.setMobileMoreOpen(!this.mobileMoreOpen);
      this.repositionActivePopover();
    });

    this.stageMenuBtn.addEventListener('click', () => {
      this.setOpenPopover(this.openPopover === 'stage' ? null : 'stage', this.stageMenuBtn);
    });

    this.physicsMenuBtn.addEventListener('click', () => {
      this.setOpenPopover(this.openPopover === 'physics' ? null : 'physics', this.physicsMenuBtn);
    });

    this.helpBtn.addEventListener('click', () => {
      this.setOpenPopover(this.openPopover === 'help' ? null : 'help', this.helpBtn);
    });

    this.requireEl('stage-popover-close').addEventListener('click', () => {
      this.setOpenPopover(null, this.stageMenuBtn);
    });
    this.requireEl('physics-popover-close').addEventListener('click', () => {
      this.setOpenPopover(null, this.physicsMenuBtn);
    });
    this.requireEl('help-popover-close').addEventListener('click', () => {
      this.setOpenPopover(null, this.helpBtn);
    });

    this.requireEl('physics-reset-btn').addEventListener('click', () => {
      const defGravity = this.world.getCurrentCourseDefaultGravity();
      const absGravity = Math.abs(defGravity);
      this.gravitySlider.value = String(absGravity);
      this.gravityValue.textContent = absGravity.toFixed(1);
      this.world.setGravity(defGravity);
      this.applyBounceValue(0.85);
      this.markStageDirty();
    });

    document.addEventListener('pointerdown', (e) => {
      const target = e.target as Node | null;
      if (!target) return;

      if (
        window.innerWidth < 960 &&
        this.drawerOpen &&
        !this.drawer.contains(target) &&
        !this.menuToggleBtn.contains(target)
      ) {
        this.setDrawerOpen(false);
      }

      if (this.openPopover) {
        const inPopovers =
          this.stagePopover.contains(target) ||
          this.physicsPopover.contains(target) ||
          this.helpPopover.contains(target) ||
          this.stageMenuBtn.contains(target) ||
          this.physicsMenuBtn.contains(target) ||
          this.helpBtn.contains(target);
        if (!inPopovers) {
          this.setOpenPopover(null);
        }
      }

      if (
        this.mobileMoreOpen &&
        !this.footerSecondaryActions.contains(target) &&
        !this.mobileMoreBtn.contains(target)
      ) {
        this.setMobileMoreOpen(false);
      }
    });

    this.courseSelect.addEventListener('change', () => {
      const val = this.courseSelect.value;
      if (val.startsWith('custom:')) {
        const targetName = val.slice('custom:'.length);
        const found = this.savedCourses.find((c) => c.name === targetName);
        if (found) {
          this.loadSavedCourse(found);
        }
        return;
      }
      this.selectCourse(val as CoursePresetId);
    });

    this.scaleSelect.addEventListener('change', () => {
      void this.synth.unlock().then(() => this.syncAudioUI());
      this.lastMusicalScale = this.scaleSelect.value as ScaleId;
      this.world.setScale(this.lastMusicalScale);
      this.syncSelectDisplays();
      this.markStageDirty();
      if (!this.notesEnabled) {
        this.setNotesEnabled(true);
      }
    });

    this.gravitySlider.addEventListener('input', () => {
      const magnitude = Number(this.gravitySlider.value);
      this.gravityValue.textContent = magnitude.toFixed(1);
      this.world.setGravity(-magnitude);
      this.markStageDirty();
    });

    this.bounceSlider.addEventListener('input', () => {
      this.applyBounceValue(Number(this.bounceSlider.value));
      this.markStageDirty();
    });

    this.rainBtn.addEventListener('click', () => {
      void this.synth.unlock().then(() => this.syncAudioUI());
      this.autoRain = !this.autoRain;
      this.rainBtn.setAttribute('aria-pressed', String(this.autoRain));
      this.world.setAutoRain(this.autoRain);
    });

    this.requireEl('clear-toys-btn').addEventListener('click', () => {
      this.world.clearToys();
    });

    this.resetStageBtn.addEventListener('click', () => {
      if (this.stageDirty && !this.resetStageBtn.classList.contains('is-confirming')) {
        this.resetStageBtn.classList.add('is-confirming');
        this.resetStageLabelEl.textContent = 'Confirm Reset?';
        if (this.resetConfirmTimer !== null) {
          window.clearTimeout(this.resetConfirmTimer);
        }
        this.resetConfirmTimer = window.setTimeout(() => this.clearResetConfirm(), 4000);
        return;
      }

      if (this.stageDirty) {
        this.pushUndoSnapshot('Reset stage');
        this.showActionToast('Stage reset', 'undo');
      }
      this.clearResetConfirm();
      this.world.resetStage();
      this.applyBounceValue(0.85);
      this.stageDirty = false;
      this.clearDraft();
    });

    this.undoToastBtn.addEventListener('click', () => {
      if (this.toastAction === 'redo') {
        this.performRedo();
      } else if (this.toastAction === 'reset') {
        this.hideActionToast();
        this.world.resetStage();
        this.applyBounceValue(0.85);
        this.stageDirty = false;
        this.clearDraft();
      } else {
        this.performUndo();
      }
    });

    this.requireEl('undo-toast-close').addEventListener('click', () => {
      this.hideActionToast();
    });

    const pauseToast = () => {
      if (this.undoToastTimer !== null) {
        window.clearTimeout(this.undoToastTimer);
        this.undoToastTimer = null;
      }
    };
    const resumeToast = () => {
      if (!this.undoToast.classList.contains('is-hidden')) {
        this.scheduleToastHide();
      }
    };
    this.undoToast.addEventListener('pointerenter', pauseToast);
    this.undoToast.addEventListener('focusin', pauseToast);
    this.undoToast.addEventListener('pointerleave', resumeToast);
    this.undoToast.addEventListener('focusout', resumeToast);

    this.requireEl('pitch-down-btn').addEventListener('click', () => {
      void this.synth.unlock().then(() => this.syncAudioUI());
      this.world.shiftSelectedObstaclePitch(-1);
    });

    this.requireEl('pitch-up-btn').addEventListener('click', () => {
      void this.synth.unlock().then(() => this.syncAudioUI());
      this.world.shiftSelectedObstaclePitch(1);
    });

    this.rotateSelectedBtn.addEventListener('click', () => {
      this.world.rotateSelected();
    });

    this.requireEl('delete-selected-btn').addEventListener('click', () => {
      this.deleteSelectedWithUndo();
    });

    this.saveCourseBtn.addEventListener('click', () => {
      this.clearCustomStatus();
      this.codePanel.classList.add('is-hidden');
      this.saveCourseForm.classList.remove('is-hidden');
      this.pendingOverwriteName = null;
      this.saveCourseNameInput.value = this.activeCourseSelectValue.startsWith('custom:')
        ? this.activeCourseSelectValue.slice('custom:'.length)
        : '';
      this.saveCourseNameInput.focus();
    });

    this.saveCourseNameInput.addEventListener('input', () => {
      this.pendingOverwriteName = null;
      this.saveCourseNameInput.removeAttribute('aria-invalid');
      this.saveCourseNameInput.removeAttribute('aria-describedby');
    });

    this.codeInput.addEventListener('input', () => {
      this.pendingImportOverwriteName = null;
      this.codeInput.removeAttribute('aria-invalid');
      this.codeInput.removeAttribute('aria-describedby');
    });

    this.requireEl('save-course-cancel').addEventListener('click', () => {
      this.pendingOverwriteName = null;
      this.saveCourseForm.classList.add('is-hidden');
      this.clearCustomStatus();
    });

    this.saveCourseForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = this.saveCourseNameInput.value.trim();
      if (!name) {
        this.showCustomStatus('Enter a course name first.', true, this.saveCourseNameInput);
        return;
      }
      const existing = this.savedCourses.some(
        (c) => c.name.toLowerCase() === name.toLowerCase()
      );
      if (existing && this.pendingOverwriteName !== name.toLowerCase()) {
        this.pendingOverwriteName = name.toLowerCase();
        this.showCustomStatus(`"${name}" already exists — click OK again to overwrite.`, true);
        return;
      }

      this.pendingOverwriteName = null;
      const exported = this.world.exportCurrentCourse(name);
      try {
        this.savedCourses = saveCourseToStorage(window.localStorage, exported);
      } catch {
        this.showCustomStatus(
          'Browser storage is full or blocked — use Export to copy a share code instead.',
          true
        );
        return;
      }
      this.activeCourseSelectValue = `custom:${exported.name}`;
      this.renderCourseMenu();
      this.saveCourseForm.classList.add('is-hidden');
      this.stageDirty = false;
      this.clearDraft();
      this.showCustomStatus(`Saved "${exported.name}".`);
    });

    this.requireEl('export-course-btn').addEventListener('click', () => {
      this.clearCustomStatus();
      const baseName = this.world.getCurrentCourseName();
      const exported = this.world.exportCurrentCourse(baseName);
      const code = encodeCourseCode(exported);
      this.saveCourseForm.classList.add('is-hidden');
      this.codePanelMode = 'export';
      this.codeInput.readOnly = true;
      this.codeInput.value = code;
      this.codeActionBtn.textContent = 'Copy';
      this.codePanel.classList.remove('is-hidden');
      this.codeInput.focus();
      this.codeInput.select();
      void this.copyShareCode(
        code,
        `Copied share code for "${exported.name}".`,
        'Code ready — copy from box.'
      );
    });

    this.requireEl('import-course-btn').addEventListener('click', () => {
      this.clearCustomStatus();
      this.pendingImportOverwriteName = null;
      this.saveCourseForm.classList.add('is-hidden');
      this.codePanelMode = 'import';
      this.codeInput.readOnly = false;
      this.codeInput.value = '';
      this.codeActionBtn.textContent = 'Load';
      this.codePanel.classList.remove('is-hidden');
      this.codeInput.focus();
    });

    this.requireEl('code-close-btn').addEventListener('click', () => {
      this.pendingImportOverwriteName = null;
      this.codePanel.classList.add('is-hidden');
      this.clearCustomStatus();
    });

    this.deleteCourseBtn.addEventListener('click', () => {
      if (!this.activeCourseSelectValue.startsWith('custom:')) return;
      const name = this.activeCourseSelectValue.slice('custom:'.length);
      if (!this.deleteCourseBtn.classList.contains('is-confirming')) {
        this.deleteCourseBtn.classList.add('is-confirming');
        this.deleteCourseBtn.textContent = `Confirm delete "${name}"?`;
        if (this.deleteCourseConfirmTimer !== null) {
          window.clearTimeout(this.deleteCourseConfirmTimer);
        }
        this.deleteCourseConfirmTimer = window.setTimeout(
          () => this.clearDeleteCourseConfirm(),
          4000
        );
        return;
      }

      const deletedObj = this.savedCourses.find((c) => c.name === name);
      this.pushPreCapturedUndoSnapshot(
        this.world.exportCurrentCourse(name),
        `Delete "${name}"`,
        deletedObj
      );
      this.clearDeleteCourseConfirm();
      try {
        this.savedCourses = deleteSavedCourse(window.localStorage, name);
      } catch {
        this.undoStack.pop();
        this.syncUndoRedoButtons();
        this.showCustomStatus('Could not update browser storage.', true);
        return;
      }
      this.saveCourseForm.classList.add('is-hidden');
      this.codePanel.classList.add('is-hidden');
      this.selectCourse('chime-cascade', false);
      this.renderCourseMenu();
      this.showCustomStatus(`Deleted "${name}".`);
      this.showActionToast(`Deleted "${name}"`, 'undo');
    });

    this.codePanel.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.codePanelMode === 'export') {
        this.codeInput.focus();
        this.codeInput.select();
        void this.copyShareCode(
          this.codeInput.value,
          'Copied share code.',
          'Copy from box (Ctrl+C).'
        );
        return;
      }

      let parsed: SavedCourseV1;
      try {
        parsed = decodeCourseCode(this.codeInput.value);
      } catch {
        this.showCustomStatus(
          'That share code looks incomplete or invalid. Copy the full JC1-... code from Export and try again.',
          true,
          this.codeInput
        );
        return;
      }

      const exists = this.savedCourses.some(
        (c) => c.name.toLowerCase() === parsed.name.toLowerCase()
      );
      if (exists && this.pendingImportOverwriteName !== parsed.name.toLowerCase()) {
        this.pendingImportOverwriteName = parsed.name.toLowerCase();
        this.showCustomStatus(
          `"${parsed.name}" already exists — click Load again to overwrite it.`,
          true
        );
        return;
      }

      this.pendingImportOverwriteName = null;
      try {
        this.savedCourses = saveCourseToStorage(window.localStorage, parsed);
      } catch {
        this.showCustomStatus(
          'Browser storage is full or blocked — delete a saved course first to import.',
          true
        );
        return;
      }

      this.activeCourseSelectValue = `custom:${parsed.name}`;
      this.renderCourseMenu();
      this.loadSavedCourse(parsed, true);
      this.codePanel.classList.add('is-hidden');
      this.clearCustomStatus();
      this.showCustomStatus(`Loaded "${parsed.name}".`);
    });
  }

  private deleteSelectedWithUndo(): void {
    this.pushUndoSnapshot('Delete obstacle');
    const deletedName = this.world.deleteSelectedObstacle();
    if (!deletedName) {
      this.undoStack.pop();
      this.syncUndoRedoButtons();
      return;
    }
    this.showActionToast(`Removed ${deletedName}`, 'undo');
  }

  private async copyShareCode(
    code: string,
    copiedMessage: string,
    fallbackMessage: string
  ): Promise<void> {
    if (!navigator.clipboard?.writeText) {
      this.showCustomStatus(fallbackMessage);
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      this.showCustomStatus(copiedMessage);
    } catch {
      this.showCustomStatus(fallbackMessage);
    }
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!this.saveCourseForm.classList.contains('is-hidden')) {
          this.pendingOverwriteName = null;
          this.saveCourseForm.classList.add('is-hidden');
          this.clearCustomStatus();
          this.saveCourseBtn.focus();
          return;
        }
        if (!this.codePanel.classList.contains('is-hidden')) {
          this.pendingImportOverwriteName = null;
          this.codePanel.classList.add('is-hidden');
          this.clearCustomStatus();
          return;
        }
        if (this.openPopover) {
          const trigger =
            this.openPopover === 'stage'
              ? this.stageMenuBtn
              : this.openPopover === 'physics'
                ? this.physicsMenuBtn
                : this.helpBtn;
          this.setOpenPopover(null, trigger);
          return;
        }
        if (this.mobileMoreOpen) {
          this.setMobileMoreOpen(false);
          this.mobileMoreBtn.focus();
          return;
        }
        if (this.drawerOpen && window.innerWidth < 960) {
          this.setDrawerOpen(false);
          this.menuToggleBtn.focus();
          return;
        }
        if (this.hasSelectedObstacle) {
          this.world.deselectObstacle();
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (
          !(e.target instanceof HTMLInputElement) &&
          !(e.target instanceof HTMLTextAreaElement)
        ) {
          e.preventDefault();
          this.performUndo();
          return;
        }
      }

      if (
        (e.ctrlKey || e.metaKey) &&
        ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y')
      ) {
        if (
          !(e.target instanceof HTMLInputElement) &&
          !(e.target instanceof HTMLTextAreaElement)
        ) {
          e.preventDefault();
          this.performRedo();
          return;
        }
      }

      if (this.openPopover !== null) {
        return;
      }

      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if (e.key === '1') {
        this.setToolMode('spawn');
      } else if (e.key === '2') {
        this.setToolMode('select');
      } else if (e.key === 'n' || e.key === 'N') {
        const prevTool = this.activeTool;
        this.setToolMode('select');
        if (!this.world.cycleSelectedObstacle(e.shiftKey ? -1 : 1) && prevTool !== 'select') {
          this.setToolMode(prevTool);
        }
      } else if (e.key === 'r' || e.key === 'R') {
        this.world.rotateSelected();
      } else if (e.key === '-' || e.key === '_') {
        void this.synth.unlock().then(() => this.syncAudioUI());
        this.world.shiftSelectedObstaclePitch(-1);
      } else if (e.key === '=' || e.key === '+') {
        void this.synth.unlock().then(() => this.syncAudioUI());
        this.world.shiftSelectedObstaclePitch(1);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        this.deleteSelectedWithUndo();
      } else if (this.hasSelectedObstacle && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 0.1 : 0.35;
        if (e.key === 'ArrowLeft') this.world.nudgeSelectedObstacle(-step, 0);
        if (e.key === 'ArrowRight') this.world.nudgeSelectedObstacle(step, 0);
        if (e.key === 'ArrowUp') this.world.nudgeSelectedObstacle(0, step);
        if (e.key === 'ArrowDown') this.world.nudgeSelectedObstacle(0, -step);
      } else if (e.key === '[') {
        const idx = COURSE_PRESETS.findIndex((p) => p.id === this.world.getCurrentCourseId());
        const prev = COURSE_PRESETS[(idx - 1 + COURSE_PRESETS.length) % COURSE_PRESETS.length];
        this.selectCourse(prev.id);
      } else if (e.key === ']') {
        const idx = COURSE_PRESETS.findIndex((p) => p.id === this.world.getCurrentCourseId());
        const next = COURSE_PRESETS[(idx + 1) % COURSE_PRESETS.length];
        this.selectCourse(next.id);
      } else if (e.key === 'm' || e.key === 'M') {
        const nextEnabled = !this.notesEnabled;
        if (nextEnabled) {
          void this.synth.unlock().then(() => this.syncAudioUI());
        }
        this.setNotesEnabled(nextEnabled);
      } else if (e.code === 'Space') {
        if (
          e.target instanceof HTMLElement &&
          e.target.closest('button, [role="button"], [role="tab"], a, summary')
        ) {
          return;
        }
        e.preventDefault();
        void this.synth.unlock().then(() => this.syncAudioUI());
        this.world.dropQuickToy();
      }
    });
  }

  updateToyCount(count: number): void {
    this.activeCountEl.textContent = String(count);
  }

  updateNote(label: string, color: string): void {
    if (!this.notesEnabled || !this.synth.isReady()) return;
    this.noteReadoutEl.textContent = label;
    this.noteDotEl.style.background = color;
  }

  updateSelectedObstacle(selection: ObstacleSelectionInfo | null): void {
    this.lastSelection = selection;
    this.hasSelectedObstacle = Boolean(selection && this.activeTool === 'select');
    if (!this.hasSelectedObstacle || !selection) {
      this.selectionPill.classList.add('is-hidden');
      return;
    }
    this.selectionNameEl.textContent = selection.name;
    this.selectionNoteEl.textContent = selection.noteLabel;
    this.rotateSelectedLabelEl.innerHTML = selection.isSpinner
      ? 'Flip Spin<span class="kbd-hint"> (R)</span>'
      : 'Rotate<span class="kbd-hint"> (R)</span>';
    this.rotateSelectedBtn.classList.toggle('is-hidden', !selection.canRotate);
    this.selectionPill.classList.remove('is-hidden');
  }
}
