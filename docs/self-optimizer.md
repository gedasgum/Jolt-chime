# Jolt Chime Self-Optimizer Setup

Weekly automated UI/UX, accessibility, SEO, and sandbox polish loop powered by GitHub Actions + `@google/genai` (`gemini-4-hydrogen`).

## How It Works
1. **Measure (`scripts/optimize/measure.mjs`):** Builds Jolt Chime, serves `vite preview` on `http://127.0.0.1:4173`, launches headless Chromium with SwiftShader WebGL, captures desktop (`1440x900`) and mobile (`390x844`) screenshots + console errors, and runs 2-pass median Lighthouse audits.
2. **Diagnose & Edit (`scripts/optimize/agent.mjs`):** Sends metrics, screenshots, `OPTIMIZATION_LOG.md`, and allowlisted files to `gemini-4-hydrogen` via `@google/genai` Interactions API for **one** focused hypothesis (max 3 files, strictly inside `safePaths`).
3. **Verify Gate (`scripts/optimize/verify.mjs`):** Re-runs `npm test` (Vitest), `npm run build` (`tsc --noEmit && vite build`), and post-edit Lighthouse/console checks. Aborts if tests fail, build breaks, errors increase, or any gated Lighthouse category drops by > 2 points.
4. **Ship & Learn:** Opens one `ai-optimize` PR with before/after tables and your Vercel/Netlify/Cloudflare preview URL. Closing or merging the PR updates `OPTIMIZATION_LOG.md` via `.github/workflows/optimize-feedback.yml`.

## One-Time Setup Checklist
1. Initialize Git and push to a GitHub repository:
   ```bash
   git init -b main
   git add -A
   git commit -m "feat: initial jolt chime + self-optimizer"
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```
2. Connect the GitHub repo to **Vercel**, **Netlify**, or **Cloudflare Pages** so every PR automatically generates a live Preview URL.
3. In GitHub **Settings -> Secrets and variables -> Actions**, add `GEMINI_API_KEY`.
4. Under GitHub **Settings -> Actions -> General -> Workflow permissions**, enable **Read and write permissions** and **Allow GitHub Actions to create and approve pull requests**.
5. Open the **Actions** tab and run **Self-Optimize Jolt Chime** manually (`workflow_dispatch`) to verify your first PR end to end.
