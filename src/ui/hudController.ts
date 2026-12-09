import { CATALOG, CatalogItem, ShapeKind, ToolMode } from '../core/catalog';
import {
  SavedCourseV1,
  decodeCourseCode,
  deleteSavedCourse,
  encodeCourseCode,
  listSavedCourses,
  saveCourseToStorage,
} from '../core/courseStorage';
import { ScaleId } from '../core/music';
import { SynthEngine } from '../audio/synthEngine';
import { COURSE_PRESETS, CoursePresetId } from '../scene/stageBuilder';
import { ObstacleSelectionInfo, WorldController } from '../scene/worldController';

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
  private readonly toolSpawnBtn: HTMLButtonElement;
  private readonly toolSelectBtn: HTMLButtonElement;
  private readonly menuToggleBtn: HTMLButtonElement;
  private readonly drawer: HTMLElement;
  private readonly activeCountEl: HTMLElement;
  private readonly noteReadoutEl: HTMLElement;
  private readonly noteDotEl: HTMLElement;
  private readonly audioToggleBtn: HTMLButtonElement;
  private readonly audioIconOn: Element;
  private readonly audioIconOff: Element;
  private readonly audioLabelEl: HTMLElement;
  private readonly selectionPill: HTMLElement;
  private readonly selectionNameEl: HTMLElement;
  private readonly selectionNoteEl: HTMLElement;
  private readonly rotateSelectedLabelEl: HTMLElement;
  private readonly rainBtn: HTMLButtonElement;
  private readonly courseSelect: HTMLSelectElement;
  private readonly scaleSelect: HTMLSelectElement;
  private readonly gravitySlider: HTMLInputElement;
  private readonly gravityValue: HTMLElement;
  private readonly saveCourseForm: HTMLFormElement;
  private readonly saveCourseNameInput: HTMLInputElement;
  private readonly codePanel: HTMLFormElement;
  private readonly codeInput: HTMLTextAreaElement;
  private readonly codeActionBtn: HTMLButtonElement;
  private readonly deleteCourseBtn: HTMLButtonElement;
  private readonly customStatusEl: HTMLElement;

  private activeItemId = 'bouncy-ball';
  private activeTool: ToolMode = 'spawn';
  private drawerOpen = true;
  private autoRain = false;
  private notesEnabled = true;
  private lastMusicalScale: ScaleId = 'pentatonic';
  private savedCourses: SavedCourseV1[] = [];
  private activeCourseSelectValue = 'chime-cascade';
  private codePanelMode: 'export' | 'import' = 'export';

  constructor(world: WorldController, synth: SynthEngine) {
    this.world = world;
    this.synth = synth;

    this.toolSpawnBtn = this.requireEl('tool-spawn-btn');
    this.toolSelectBtn = this.requireEl('tool-select-btn');
    this.menuToggleBtn = this.requireEl('menu-toggle-btn');
    this.drawer = this.requireEl('item-drawer');
    this.activeCountEl = this.requireEl('active-count');
    this.noteReadoutEl = this.requireEl('note-readout');
    this.noteDotEl = this.requireEl('note-dot');
    this.audioToggleBtn = this.requireEl('audio-toggle-btn');
    this.audioIconOn = this.requireEl('audio-icon-on');
    this.audioIconOff = this.requireEl('audio-icon-off');
    this.audioLabelEl = this.requireEl('audio-label');
    this.selectionPill = this.requireEl('selection-pill');
    this.selectionNameEl = this.requireEl('selection-name');
    this.selectionNoteEl = this.requireEl('selection-note');
    this.rotateSelectedLabelEl = this.requireEl('rotate-selected-label');
    this.rainBtn = this.requireEl('rain-btn');
    this.courseSelect = this.requireEl<HTMLSelectElement>('course-select');
    this.scaleSelect = this.requireEl<HTMLSelectElement>('scale-select');
    this.gravitySlider = this.requireEl<HTMLInputElement>('gravity-slider');
    this.gravityValue = this.requireEl('gravity-value');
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
    this.bindControls();
    this.bindKeyboard();
  }

  private requireEl<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing HUD element #${id}`);
    return el as T;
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

  private selectCourse(id: CoursePresetId): void {
    void this.synth.unlock();
    const preset = this.world.loadCourse(id);
    this.activeCourseSelectValue = preset.id;
    this.courseSelect.value = preset.id;
    this.lastMusicalScale = preset.defaultScale;
    this.scaleSelect.value = this.notesEnabled ? preset.defaultScale : 'off';
    this.gravitySlider.value = String(preset.defaultGravity);
    this.gravityValue.textContent = preset.defaultGravity.toFixed(1);
    this.updateDeleteCourseButton();
  }

  private loadSavedCourse(saved: SavedCourseV1): void {
    void this.synth.unlock();
    this.world.loadCustomCourse(saved);
    this.activeCourseSelectValue = `custom:${saved.name}`;
    this.courseSelect.value = this.activeCourseSelectValue;
    this.lastMusicalScale = saved.scale;
    this.scaleSelect.value = this.notesEnabled ? saved.scale : 'off';
    this.gravitySlider.value = String(saved.gravity);
    this.gravityValue.textContent = saved.gravity.toFixed(1);
    this.updateDeleteCourseButton();
  }

  private showCustomStatus(msg: string, isError = false): void {
    this.customStatusEl.textContent = msg;
    this.customStatusEl.classList.toggle('is-error', isError);
    this.customStatusEl.classList.remove('is-hidden');
  }

  private setNotesEnabled(enabled: boolean): void {
    this.notesEnabled = enabled;
    this.world.setNotesEnabled(enabled);
    this.audioToggleBtn.setAttribute('aria-pressed', String(enabled));
    this.audioIconOn.classList.toggle('is-hidden', !enabled);
    this.audioIconOff.classList.toggle('is-hidden', enabled);
    this.audioLabelEl.textContent = enabled ? 'Notes On' : 'Notes Off';
    this.scaleSelect.value = enabled ? this.lastMusicalScale : 'off';

    if (!enabled) {
      this.noteReadoutEl.textContent = 'OFF';
      this.noteDotEl.style.background = '#64748B';
      this.noteDotEl.style.boxShadow = 'none';
    } else if (this.noteReadoutEl.textContent === 'OFF') {
      this.noteReadoutEl.textContent = '--';
      this.noteDotEl.style.background = '#22C55E';
      this.noteDotEl.style.boxShadow = '0 0 8px #22C55E';
    }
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
    btn.className = 'item-card';
    btn.dataset.itemId = item.id;
    btn.setAttribute('aria-pressed', String(item.id === this.activeItemId));
    btn.innerHTML = `
      <span class="item-swatch">${shapeIconSvg(item.shape, item.color)}</span>
      <span class="item-meta">
        <span class="item-name">${item.name}</span>
        <span class="item-tag">${item.tag}</span>
      </span>
    `;
    btn.addEventListener('click', () => {
      void this.synth.unlock();
      this.activeItemId = item.id;
      this.world.setSelectedItem(item.id);
      this.setToolMode('spawn');
      this.updateItemSelectionUI();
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
  }

  private bindControls(): void {
    this.toolSpawnBtn.addEventListener('click', () => {
      void this.synth.unlock();
      this.setToolMode('spawn');
    });

    this.toolSelectBtn.addEventListener('click', () => {
      void this.synth.unlock();
      this.setToolMode('select');
    });

    this.menuToggleBtn.addEventListener('click', () => {
      this.drawerOpen = !this.drawerOpen;
      this.drawer.classList.toggle('is-collapsed', !this.drawerOpen);
      this.menuToggleBtn.setAttribute('aria-expanded', String(this.drawerOpen));
    });

    this.audioToggleBtn.addEventListener('click', async () => {
      const nextEnabled = !this.notesEnabled;
      if (nextEnabled) {
        await this.synth.unlock();
      }
      this.setNotesEnabled(nextEnabled);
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
      if (this.scaleSelect.value === 'off') {
        this.setNotesEnabled(false);
        return;
      }
      void this.synth.unlock();
      this.lastMusicalScale = this.scaleSelect.value as ScaleId;
      this.world.setScale(this.lastMusicalScale);
      if (!this.notesEnabled) {
        this.setNotesEnabled(true);
      }
    });

    this.gravitySlider.addEventListener('input', () => {
      const val = Number(this.gravitySlider.value);
      this.gravityValue.textContent = val.toFixed(1);
      this.world.setGravity(val);
    });

    const bounceSlider = this.requireEl<HTMLInputElement>('bounce-slider');
    const bounceValue = this.requireEl('bounce-value');
    bounceSlider.addEventListener('input', () => {
      const val = Number(bounceSlider.value);
      bounceValue.textContent = val.toFixed(2);
      this.world.setBounce(val);
    });

    this.rainBtn.addEventListener('click', () => {
      void this.synth.unlock();
      this.autoRain = !this.autoRain;
      this.rainBtn.setAttribute('aria-pressed', String(this.autoRain));
      this.world.setAutoRain(this.autoRain);
    });

    this.requireEl('clear-toys-btn').addEventListener('click', () => {
      this.world.clearToys();
    });

    this.requireEl('reset-stage-btn').addEventListener('click', () => {
      this.world.resetStage();
    });

    this.requireEl('pitch-down-btn').addEventListener('click', () => {
      void this.synth.unlock();
      this.world.shiftSelectedObstaclePitch(-1);
    });

    this.requireEl('pitch-up-btn').addEventListener('click', () => {
      void this.synth.unlock();
      this.world.shiftSelectedObstaclePitch(1);
    });

    this.requireEl('rotate-selected-btn').addEventListener('click', () => {
      this.world.rotateSelected();
    });

    this.requireEl('delete-selected-btn').addEventListener('click', () => {
      this.world.deleteSelectedObstacle();
    });

    this.requireEl('save-course-btn').addEventListener('click', () => {
      this.codePanel.classList.add('is-hidden');
      this.saveCourseForm.classList.remove('is-hidden');
      this.saveCourseNameInput.value = '';
      this.saveCourseNameInput.focus();
    });

    this.requireEl('save-course-cancel').addEventListener('click', () => {
      this.saveCourseForm.classList.add('is-hidden');
    });

    this.saveCourseForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = this.saveCourseNameInput.value.trim();
      if (!name) {
        this.showCustomStatus('Enter a course name.', true);
        return;
      }
      const exported = this.world.exportCurrentCourse(name);
      this.savedCourses = saveCourseToStorage(window.localStorage, exported);
      this.activeCourseSelectValue = `custom:${exported.name}`;
      this.renderCourseMenu();
      this.saveCourseForm.classList.add('is-hidden');
      this.showCustomStatus(`Saved "${exported.name}".`);
    });

    this.requireEl('export-course-btn').addEventListener('click', () => {
      const baseName = this.activeCourseSelectValue.startsWith('custom:')
        ? this.activeCourseSelectValue.slice('custom:'.length)
        : this.world.getCurrentCourseId();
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
      void this.copyShareCode(code, `Copied share code for "${exported.name}".`, 'Code ready — copy from box.');
    });

    this.requireEl('import-course-btn').addEventListener('click', () => {
      this.saveCourseForm.classList.add('is-hidden');
      this.codePanelMode = 'import';
      this.codeInput.readOnly = false;
      this.codeInput.value = '';
      this.codeActionBtn.textContent = 'Load';
      this.codePanel.classList.remove('is-hidden');
      this.codeInput.focus();
    });

    this.requireEl('code-close-btn').addEventListener('click', () => {
      this.codePanel.classList.add('is-hidden');
    });

    this.deleteCourseBtn.addEventListener('click', () => {
      if (!this.activeCourseSelectValue.startsWith('custom:')) return;
      const name = this.activeCourseSelectValue.slice('custom:'.length);
      this.savedCourses = deleteSavedCourse(window.localStorage, name);
      this.saveCourseForm.classList.add('is-hidden');
      this.codePanel.classList.add('is-hidden');
      this.selectCourse('chime-cascade');
      this.renderCourseMenu();
      this.showCustomStatus(`Deleted "${name}".`);
    });

    this.codePanel.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.codePanelMode === 'export') {
        this.codeInput.focus();
        this.codeInput.select();
        void this.copyShareCode(
          this.codeInput.value,
          'Copied share code.',
          'Copy from box (Ctrl+C).',
        );
        return;
      }
      try {
        const parsed = decodeCourseCode(this.codeInput.value);
        this.savedCourses = saveCourseToStorage(window.localStorage, parsed);
        this.activeCourseSelectValue = `custom:${parsed.name}`;
        this.renderCourseMenu();
        this.loadSavedCourse(parsed);
        this.codePanel.classList.add('is-hidden');
        this.showCustomStatus(`Loaded "${parsed.name}".`);
      } catch (err) {
        this.showCustomStatus(err instanceof Error ? err.message : 'Invalid course code', true);
      }
    });
  }

  private async copyShareCode(
    code: string,
    copiedMessage: string,
    fallbackMessage: string,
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
      } else if (e.key === 'r' || e.key === 'R') {
        this.world.rotateSelected();
      } else if (e.key === '-' || e.key === '_') {
        void this.synth.unlock();
        this.world.shiftSelectedObstaclePitch(-1);
      } else if (e.key === '=' || e.key === '+') {
        void this.synth.unlock();
        this.world.shiftSelectedObstaclePitch(1);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        this.world.deleteSelectedObstacle();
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
          void this.synth.unlock();
        }
        this.setNotesEnabled(nextEnabled);
      } else if (e.code === 'Space') {
        e.preventDefault();
        void this.synth.unlock();
        this.world.dropQuickToy();
      }
    });
  }

  updateToyCount(count: number): void {
    this.activeCountEl.textContent = String(count);
  }

  updateNote(label: string, color: string): void {
    if (!this.notesEnabled) return;
    this.noteReadoutEl.textContent = label;
    this.noteDotEl.style.background = color;
    this.noteDotEl.style.boxShadow = `0 0 10px ${color}`;
  }

  updateSelectedObstacle(selection: ObstacleSelectionInfo | null): void {
    if (!selection || this.activeTool !== 'select') {
      this.selectionPill.classList.add('is-hidden');
      return;
    }
    this.selectionNameEl.textContent = selection.name;
    this.selectionNoteEl.textContent = selection.noteLabel;
    this.rotateSelectedLabelEl.textContent = selection.isSpinner ? 'Flip Spin (R)' : 'Rotate (R)';
    this.selectionPill.classList.remove('is-hidden');
  }
}
