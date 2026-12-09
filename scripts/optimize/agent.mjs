import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { GoogleGenAI } from '@google/genai';

export class EditValidationError extends Error {}

const TRANSIENT_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

function getErrorStatus(err) {
  return err?.status ?? err?.statusCode ?? err?.cause?.statusCode;
}

export function isTransientApiError(err) {
  return TRANSIENT_STATUS_CODES.has(getErrorStatus(err));
}

export function getRetryDelayMs(err, fallbackMs = 5000) {
  const rawHeader =
    err?.headers?.get?.('retry-after') ?? err?.rawResponse?.headers?.get?.('retry-after');
  const parsedSec = Number(rawHeader);
  if (Number.isFinite(parsedSec) && parsedSec > 0) {
    return Math.max(2000, Math.min(35000, Math.round(parsedSec * 1000)));
  }
  return fallbackMs;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function createInteractionWithFallback({
  createCall,
  models,
  maxTransientRetriesPerModel = 2,
  sleep = defaultSleep,
}) {
  const uniqueModels = Array.from(new Set(models.filter(Boolean)));
  if (uniqueModels.length === 0) {
    throw new Error('No candidate models configured');
  }

  let lastError = null;

  for (let mIdx = 0; mIdx < uniqueModels.length; mIdx += 1) {
    const model = uniqueModels[mIdx];
    const hasNextModel = mIdx < uniqueModels.length - 1;

    for (let attempt = 1; attempt <= maxTransientRetriesPerModel; attempt += 1) {
      try {
        const interaction = await createCall(model);
        return { interaction, model };
      } catch (err) {
        lastError = err;
        const status = getErrorStatus(err);

        if (status === 404 && hasNextModel) {
          console.warn(`Model ${model} unavailable (404); falling back to next model...`);
          break;
        }

        if (!isTransientApiError(err)) {
          throw err;
        }

        if (attempt < maxTransientRetriesPerModel) {
          const delayMs = getRetryDelayMs(err, attempt * 5000);
          console.warn(
            `Model ${model} returned ${status} (attempt ${attempt}/${maxTransientRetriesPerModel}); retrying in ${delayMs}ms...`,
          );
          await sleep(delayMs);
        } else if (hasNextModel) {
          console.warn(
            `Model ${model} stayed busy (${status}); falling back to next model...`,
          );
        }
      }
    }
  }

  throw lastError;
}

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

export function normRel(p) {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isAllowedPath(relPath, config) {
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

export function parseJsonResponse(rawText) {
  const trimmed = String(rawText ?? '').trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  const jsonText = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(jsonText);
}

export function stageEdits(edits, root, config) {
  if (!Array.isArray(edits) || edits.length === 0) {
    throw new EditValidationError('Gemini returned zero edits');
  }

  const uniqueFiles = new Set(edits.map((e) => normRel(e.path)));
  if (uniqueFiles.size > config.maxFilesPerPr) {
    throw new EditValidationError(
      `Proposal touched ${uniqueFiles.size} files, exceeding maxFilesPerPr (${config.maxFilesPerPr})`,
    );
  }

  const staged = new Map();
  const useCrlfByFile = new Map();

  for (const edit of edits) {
    const rel = normRel(edit.path);
    if (!isAllowedPath(rel, config)) {
      throw new EditValidationError(`Edit path rejected by allowlist/blocklist: ${rel}`);
    }
    const full = path.join(root, rel);
    if (!fs.existsSync(full)) {
      throw new EditValidationError(`Target file does not exist: ${rel}`);
    }

    let currentNormalized;
    if (staged.has(rel)) {
      currentNormalized = staged.get(rel);
    } else {
      const raw = fs.readFileSync(full, 'utf8');
      useCrlfByFile.set(rel, raw.includes('\r\n'));
      currentNormalized = raw.replace(/\r\n/g, '\n');
    }

    const targetNorm = typeof edit.target === 'string' ? edit.target.replace(/\r\n/g, '\n') : '';
    const replacementNorm =
      typeof edit.replacement === 'string' ? edit.replacement.replace(/\r\n/g, '\n') : '';

    if (!targetNorm || currentNormalized.split(targetNorm).length - 1 !== 1) {
      throw new EditValidationError(`Target substring missing or non-unique in ${rel}`);
    }

    staged.set(
      rel,
      currentNormalized.replace(targetNorm, () => replacementNorm),
    );
  }

  const finalFiles = new Map();
  for (const [rel, textLf] of staged.entries()) {
    finalFiles.set(rel, useCrlfByFile.get(rel) ? textLf.replace(/\n/g, '\r\n') : textLf);
  }
  return finalFiles;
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

  const basePrompt = [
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
  const candidateModels = [config.model, ...(config.fallbackModels || [])];
  const maxAttempts = 2;
  let lastRetryReason = null;
  let proposal = null;
  let staged = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const promptWithFeedback =
      lastRetryReason === null
        ? basePrompt
        : `${basePrompt}\n\n## Retry Feedback (Previous attempt failed validation)\nFix this error and return valid JSON with exact unique \`target\` substrings:\n${lastRetryReason}`;

    const { interaction, model: usedModel } = await createInteractionWithFallback({
      models: candidateModels,
      createCall: (model) =>
        ai.interactions.create({
          model,
          system_instruction: systemInstruction,
          input: [
            {
              type: 'user_input',
              content: [
                { type: 'text', text: promptWithFeedback },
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
        }),
    });
    console.log(`Using model: ${usedModel}`);

    try {
      if (!interaction.output_text) {
        throw new EditValidationError('Gemini interaction returned empty output_text');
      }
      proposal = parseJsonResponse(interaction.output_text);
      staged = stageEdits(proposal.edits, root, config);
      break;
    } catch (err) {
      const isRetryableValidation = err instanceof EditValidationError || err instanceof SyntaxError;
      if (!isRetryableValidation || attempt >= maxAttempts) {
        throw err;
      }
      lastRetryReason = err.message;
      console.warn(`Attempt ${attempt} failed validation (${err.message}); retrying once...`);
    }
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
  console.log(`Applied ${proposal.edits.length} edit(s) across ${planOut.filesChanged.join(', ')}`);
}

const isEntryPoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntryPoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
