import './styles/main.css';
import { SynthEngine } from './audio/synthEngine';
import { JoltWorld } from './physics/joltWorld';
import { WorldController } from './scene/worldController';
import { HudController } from './ui/hudController';

async function bootstrap(): Promise<void> {
  const viewport = document.getElementById('viewport');
  const loadingOverlay = document.getElementById('loading-overlay');
  if (!viewport) {
    throw new Error('Missing #viewport element');
  }

  const synth = new SynthEngine();
  const jolt = await JoltWorld.create();

  let hud: HudController | null = null;
  const world = new WorldController(viewport, jolt, synth, {
    onToyCountChange: (count) => hud?.updateToyCount(count),
    onNotePlayed: (label, color) => hud?.updateNote(label, color),
    onSelectedObstacleChange: (selection) => hud?.updateSelectedObstacle(selection),
    onStageMutated: () => hud?.markStageDirty(),
    onBeforeStageMutate: (label) => hud?.pushUndoSnapshot(label),
    onObstacleDragCommitted: (snapshot, label) =>
      hud?.pushPreCapturedUndoSnapshot(snapshot, label),
  });

  hud = new HudController(world, synth);

  // Drop 2 starter balls so the user sees live Jolt physics immediately on load
  world.dropQuickToy();
  window.setTimeout(() => world.dropQuickToy(), 260);

  if (loadingOverlay) {
    loadingOverlay.classList.add('is-ready');
    window.setTimeout(() => loadingOverlay.remove(), 260);
  }

  window.addEventListener('beforeunload', () => {
    hud?.flushDraftSaveNow();
    world.dispose();
    jolt.dispose();
    synth.dispose();
  });
}

bootstrap().catch((err) => {
  const overlay = document.getElementById('loading-overlay');
  if (overlay) {
    overlay.innerHTML = `<div class="loading-card"><p class="loading-title">Could not start the physics stage</p><p class="loading-sub">The WebAssembly audio or physics engine failed to initialize in this browser tab. Reload to try again.</p><button id="reload-engine-btn" class="loading-reload-btn" type="button">Reload Engine</button></div>`;
    document.getElementById('reload-engine-btn')?.addEventListener('click', () => {
      window.location.reload();
    });
  }
  console.error('Failed to initialize Jolt Chime:', err);
});
