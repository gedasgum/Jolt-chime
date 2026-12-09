import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--metrics') args.metrics = argv[++i];
    else if (a === '--plan') args.plan = argv[++i];
  }
  if (!args.metrics || !args.plan) {
    throw new Error('Usage: node agent.mjs --metrics <path> --plan <path>');
  }
  return args;
}

function normRel(p) {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function isAllowedPath(relPath, config) {
  const norm = normRel(relPath);
  if (config.blockedPaths.some((b) => norm === normRel(b) || norm.startsWith(normRel(b)))) {
    return false;
  }
  return config.safePaths.includes(norm);
}

function loadSafeFiles(root, config) {
  const chunks = [];
  let totalChars = 0;

  for (const rel of config.safePaths) {
    if (!isAllowedPath(rel, config)) continue;
    const full = path.join(root, rel);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, 'utf8');
    if (totalChars + text.length > config.maxSourceChars) break;
    totalChars += text.length;
    chunks.push(`=== FILE: ${rel} ===\n${text}`);
  }

  return chunks.join('\n\n');
}

function sanitizeSlug(slug) {
  return (
    String(slug || 'update')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'update'
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = process.cwd();
  const config = JSON.parse(fs.readFileSync(path.join(root, 'scripts/optimize/config.json'), 'utf8'));
  const metrics = JSON.parse(fs.readFileSync(path.resolve(root, args.metrics), 'utf8'));
  const logPath = path.join(root, 'OPTIMIZATION_LOG.md');
  const historyLog = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
  const sourceBundle = loadSafeFiles(root, config);

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    throw new Error('Missing GEMINI_API_KEY (or GOOGLE_API_KEY) environment variable');
  }

  const desktopB64 = fs.readFileSync(metrics.screenshots.desktop).toString('base64');
  const mobileB64 = fs.readFileSync(metrics.screenshots.mobile).toString('base64');

  const systemInstruction = [
    'You are an autonomous web quality, UI/UX, accessibility, and SEO optimizer for Jolt Chime (a 3D Three.js + Jolt Physics musical sandbox built with Vite + TypeScript).',
    'Inspect the Lighthouse JSON metrics, console/page errors, desktop/mobile screenshots, past experiment history, and allowlisted source files.',
    'Propose ONE focused, high-leverage improvement (one clear hypothesis per PR).',
    'Never repeat any rejected idea from OPTIMIZATION_LOG.md.',
    `Strict rules: edit at most ${config.maxFilesPerPr} files; ONLY edit files listed in safePaths; NEVER modify physics collision math, public exported types tested by Vitest unless keeping tests passing, or blocked files.`,
    'For every edit, `target` must match an exact verbatim substring that occurs ONCE in the current file, and `replacement` must be complete, valid TypeScript/HTML/CSS.',
  ].join('\n');

  const userPrompt = [
    '## Lighthouse & Runtime Snapshot',
    JSON.stringify(
      {
        desktop: metrics.desktop,
        mobile: metrics.mobile,
        consoleErrors: metrics.consoleErrors,
        pageErrors: metrics.pageErrors,
      },
      null,
      2,
    ),
    '\n## Past Experiments (OPTIMIZATION_LOG.md)',
    historyLog,
    '\n## Allowlisted Source Files',
    sourceBundle,
  ].join('\n');

  const schema = {
    type: 'object',
    properties: {
      slug: { type: 'string', description: 'Short kebab-case branch slug (max 40 chars)' },
      title: { type: 'string', description: 'Concise PR title' },
      category: {
        type: 'string',
        enum: ['accessibility', 'best-practices', 'seo', 'ui-ux', 'audio-visual', 'performance'],
      },
      hypothesis: { type: 'string', description: 'Single clear hypothesis and why it improves Jolt Chime' },
      expectedImpact: { type: 'string', description: 'Measurable outcome expected' },
      edits: {
        type: 'array',
        maxItems: config.maxFilesPerPr,
        items: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            target: { type: 'string' },
            replacement: { type: 'string' },
          },
          required: ['path', 'target', 'replacement'],
        },
      },
    },
    required: ['slug', 'title', 'category', 'hypothesis', 'expectedImpact', 'edits'],
  };

  const ai = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
  const interaction = await ai.interactions.create({
    model: config.model,
    system_instruction: systemInstruction,
    input: [
      {
        type: 'user_input',
        content: [
          { type: 'text', text: userPrompt },
          { type: 'image', data: desktopB64, mime_type: 'image/png' },
          { type: 'image', data: mobileB64, mime_type: 'image/png' },
        ],
      },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema,
    },
    store: false,
  });

  if (!interaction.output_text) {
    throw new Error('Gemini interaction returned empty output_text');
  }

  const proposal = JSON.parse(interaction.output_text);
  const edits = Array.isArray(proposal.edits) ? proposal.edits : [];
  if (edits.length === 0) {
    throw new Error('Gemini returned zero edits');
  }

  const uniqueFiles = new Set(edits.map((e) => normRel(e.path)));
  if (uniqueFiles.size > config.maxFilesPerPr) {
    throw new Error(`Proposal touched ${uniqueFiles.size} files, exceeding maxFilesPerPr (${config.maxFilesPerPr})`);
  }

  // Validate every edit before writing any file
  const staged = new Map();
  for (const edit of edits) {
    const rel = normRel(edit.path);
    if (!isAllowedPath(rel, config)) {
      throw new Error(`Edit path rejected by allowlist/blocklist: ${rel}`);
    }
    const full = path.join(root, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`Target file does not exist: ${rel}`);
    }
    const current = staged.has(rel) ? staged.get(rel) : fs.readFileSync(full, 'utf8');
    if (!edit.target || current.split(edit.target).length - 1 !== 1) {
      throw new Error(`Target substring missing or non-unique in ${rel}`);
    }
    staged.set(rel, current.replace(edit.target, edit.replacement));
  }

  for (const [rel, updatedText] of staged.entries()) {
    fs.writeFileSync(path.join(root, rel), updatedText, 'utf8');
  }

  const planPath = path.resolve(root, args.plan);
  fs.mkdirSync(path.dirname(planPath), { recursive: true });
  const planOut = {
    slug: sanitizeSlug(proposal.slug),
    title: String(proposal.title || 'chore(opt): automated improvement'),
    category: proposal.category,
    hypothesis: proposal.hypothesis,
    expectedImpact: proposal.expectedImpact,
    filesChanged: Array.from(staged.keys()),
  };
  fs.writeFileSync(planPath, JSON.stringify(planOut, null, 2));
  console.log(`Applied ${edits.length} edit(s) across ${planOut.filesChanged.join(', ')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
