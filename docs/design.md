# Jolt Chime — Design Doc

## Intent & Why
Tactile 3D browser playground powered by **Jolt Physics** (`jolt-physics` WASM, the rigid-body engine used in *Death Stranding 2*) where dropping, flinging, and routing bouncy balls down a kinetic stage turns real 3D collisions into live harmonic music.

## Goals
- Instant musical play: click anywhere above the **Chime Cascade** stage to drop bouncy balls, or hold to stream a cascade.
- Explicit **Left Item Menu** (5 dynamic toys, 3 placeable obstacles) paired with top **Spawn** and **Select / Grab** tools.
- Direct manipulation: pick up and fling live balls via a Jolt Physics spring tether, or reposition, rotate (`R`), and delete (`Del`) obstacles.
- Always harmonious: velocity-mapped Web Audio synth with procedural stereo reverb and selectable scales (`Pentatonic`, `Lydian`, `Hirajoshi`, `Minor`).
- Synesthetic feedback (inspired by *Electroplankton*, *Tenori-On*, *Wintergatan Marble Machine*, *Gravity Drops*): stereo spatial panning by world X, expanding 3D impact ripple rings, emissive hit-flashes, and ghost placement previews.

## Non-Goals & Anti-Goals
- Non-goals: DAW timeline/MIDI export, multiplayer, cloud save/load, mobile-app chrome.
- Anti-goals: audio clipping on ball swarms, un-disposed Three.js/Jolt memory leaks, cluttered controls blocking the 3D stage, emoji icons.

## Approach Chosen
**Approach A — Vite + Vanilla TypeScript + Three.js + `jolt-physics` (WASM) + Web Audio API** inside `jolt-chime/`.
- Direct access to Jolt's `JoltInterface` and `ContactListenerJS` for exact collision velocities, world contact points, and non-blocking spring grab interaction.
- Zero external audio files; low-latency procedural Web Audio synthesis.

## Visual & UI System (`ui-ux-pro-max`)
- **Theme:** *Music Creation & Beat Maker* + *Dark Mode OLED*
  - Backdrop: `#090D16` to `#0F172A` radial studio vignette
  - Floating HUD: `rgba(25, 33, 52, 0.84)` with `backdrop-filter: blur(12px)`, border `rgba(255, 255, 255, 0.08)`
  - Accents: `#7C3AED` (Studio Purple), `#6366F1` (Indigo), `#22C55E` (Waveform Green), `#DC2626` (Destructive)
  - Text: `#FFFFFF` primary, `#94A3B8` muted (`>= 4.5:1` contrast)
- **Typography (*Kinetic Motion*):** `Syncopate` (700) for headers, `Space Mono` (400/700) for controls and numeric readouts.
- **Icons & Accessibility:** Inline SVG icons (`1.75px` stroke, zero emojis), `cursor-pointer`, visible `:focus-visible` outlines, `aria-pressed` states, `prefers-reduced-motion` support, mouse + touch pointer normalization, and `ResizeObserver` on the 3D viewport.
