import { CATALOG, CatalogItem, ShapeKind, ToolMode } from '../core/catalog';
import { ScaleId } from '../core/music';
import { SynthEngine } from '../audio/synthEngine';
import { COURSE_PRESETS, CoursePresetId } from '../scene/stageBuilder';
import { WorldController } from '../scene/worldController';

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
  private readonly rainBtn: HTMLButtonElement;
  private readonly courseSelect: HTMLSelectElement;
  private readonly scaleSelect: HTMLSelectElement;
  private readonly gravitySlider: HTMLInputElement;
  private readonly gravityValue: HTMLElement;

  private activeItemId = 'bouncy-ball';
  private activeTool: ToolMode = 'spawn';
  private drawerOpen = true;
  private autoRain = false;
  private notesEnabled = true;
  private lastMusicalScale: ScaleId = 'pentatonic';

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
    this.rainBtn = this.requireEl('rain-btn');
    this.courseSelect = this.requireEl<HTMLSelectElement>('course-select');
    this.scaleSelect = this.requireEl<HTMLSelectElement>('scale-select');
    this.gravitySlider = this.requireEl<HTMLInputElement>('gravity-slider');
    this.gravityValue = this.requireEl('gravity-value');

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
    for (const preset of COURSE_PRESETS) {
      const option = document.createElement('option');
      option.value = preset.id;
      option.textContent = preset.name;
      this.courseSelect.appendChild(option);
    }
    this.courseSelect.value = this.world.getCurrentCourseId();
  }

  private selectCourse(id: CoursePresetId): void {
    void this.synth.unlock();
    const preset = this.world.loadCourse(id);
    this.courseSelect.value = preset.id;
    this.lastMusicalScale = preset.defaultScale;
    this.scaleSelect.value = this.notesEnabled ? preset.defaultScale : 'off';
    this.gravitySlider.value = String(preset.defaultGravity);
    this.gravityValue.textContent = preset.defaultGravity.toFixed(1);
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
      this.selectCourse(this.courseSelect.value as CoursePresetId);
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

    this.requireEl('rotate-selected-btn').addEventListener('click', () => {
      this.world.rotateSelected();
    });

    this.requireEl('delete-selected-btn').addEventListener('click', () => {
      this.world.deleteSelectedObstacle();
    });
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      if (e.key === '1') {
        this.setToolMode('spawn');
      } else if (e.key === '2') {
        this.setToolMode('select');
      } else if (e.key === 'r' || e.key === 'R') {
        this.world.rotateSelected();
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

  updateSelectedObstacle(selection: { id: number; name: string } | null): void {
    if (!selection || this.activeTool !== 'select') {
      this.selectionPill.classList.add('is-hidden');
      return;
    }
    this.selectionNameEl.textContent = selection.name;
    this.selectionPill.classList.remove('is-hidden');
  }
}
