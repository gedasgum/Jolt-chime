# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Casual browser visitors and interactive music-toy fans opening the page for instant, playful stress relief and musical discovery. They should be able to drop toys, hear harmonious results in seconds, and explore without needing music theory or setup.

## Product Purpose

Jolt Chime is a playable 2.5D/3D browser physics music sandbox. Clicking or dragging drops bouncy toys onto acoustic obstacles powered by Jolt Physics WASM so every collision triggers velocity-mapped Web Audio notes. Success means a first-time visitor gets gratifying, always-harmonious audio-visual play within seconds on either desktop or touch web.

## Positioning

Real rigid-body simulation (`jolt-physics` WASM) paired with zero-asset procedural Web Audio synthesis and stereo spatialization directly in the browser—no downloads, no sign-up, no DAW timeline complexity, and every bounce stays in key.

## Operating Context

- Runs client-side in desktop and mobile web browsers (`npm run dev` via Vite on `http://127.0.0.1:5173`).
- Core play loop: click or hold above the stage to spawn toys, switch between **Spawn** (`1`) and **Select / Grab** (`2`) modes, grab and fling live toys via a spring tether, or place, pitch-tune (`+`/`-`), rotate (`R`), and delete (`Del`) obstacles.
- Stage exploration: switch across 6 built-in courses (`[ / ]`), pick a harmonic scale (`Pentatonic`, `Lydian`, `Hirajoshi`, `Minor`, or `Off`), tweak live Gravity and Bounce, toggle Auto-Rain or Notes (`M`), or Save / Export / Import custom stages via `JC1-...` share codes.

## Capabilities and Constraints

- **Toys (5):** Bouncy Ball (Bell), Superball (Chime), Heavy Brass (Bass), Tumble Cube (Marimba), Mini Swarm (5x Sparkle cluster).
- **Placeable obstacles (4):** Spring Bumper, Chime Ramp, Trampoline Pad, Spinner Paddle.
- **Built-in courses (6):** Chime Cascade, Plinko Tower, Pinball Orbit, Harmonic Arpeggio, Bumper Arena, Empty Floor.
- **Hard constraints (confirmed):** Zero-signup, client-only web app; no backend, cloud save, multiplayer, or DAW/MIDI bloat; must work smoothly across desktop mouse/keyboard and touch screens without audio clipping or WebGL/WASM memory leaks.
- **Undecided:** Hosting/deploy target and any future landing page or recording/export feature remain undecided.

## Brand Commitments

- Product name: **Jolt Chime**.
- Existing icon asset: `public/favicon.svg`.
- No emoji icons in controls.

## Evidence on Hand

- Runnable interactive sandbox (`index.html`, `src/`) with 27 passing Vitest unit tests (`npm test`).
- Existing technical design notes in `docs/design.md`.
- **Absences (do not fabricate):** No testimonials, user counts, press quotes, benchmarks, pricing, or hosted analytics exist.

## Product Principles

1. **Play in one click:** Every visitor gets immediate, harmonious cause-and-effect before reading instructions.
2. **Stage leads, controls stay light:** Controls support direct manipulation without crowding or obscuring the playable stage.
3. **Always musical, never punishing:** Scale quantization, velocity mapping, and safe polyphony keep chaos pleasant rather than harsh.
4. **Client-only simplicity:** Keep persistence portable (`localStorage` + `JC1-...` share codes) with zero account friction.

## Accessibility & Inclusion

- Mouse, touch, and keyboard operation (`1`, `2`, `Space`, `M`, `[`, `]`, `R`, `Del`, `+`, `-`).
- Focus-visible controls, `aria-pressed` toggles, `aria-live` readouts, and `prefers-reduced-motion` support.
- No formal WCAG certification target has been set.
