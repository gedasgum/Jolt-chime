import './styles/main.css';
import { injectSpeedInsights } from '@vercel/speed-insights';
import { SynthEngine } from './audio/synthEngine';
import { JoltWorld } from './physics/joltWorld';
import { WorldController } from './scene/worldController';
import { HudController } from './ui/hudController';

// Initialize Vercel Speed Insights
injectSpeedInsights();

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
    world.dispose();
    jolt.dispose();
    synth.dispose();
  });
}

bootstrap().catch((err) => {
  const overlay = document.getElementById('loading-overlay');
  if (overlay) {
    overlay.innerHTML = `<div class="loading-card"><p class="loading-title">ENGINE INIT FAILED</p><p class="loading-sub">${String(err)}</p></div>`;
  }
  console.error('Failed to initialize Jolt Chime:', err);
});
