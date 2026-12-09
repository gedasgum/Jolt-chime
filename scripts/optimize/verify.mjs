import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--before') args.before = argv[++i];
    else if (a === '--after') args.after = argv[++i];
    else if (a === '--plan') args.plan = argv[++i];
    else if (a === '--pr-body') args.prBody = argv[++i];
  }
  if (!args.before || !args.after || !args.plan || !args.prBody) {
    throw new Error('Usage: node verify.mjs --before <path> --after <path> --plan <path> --pr-body <path>');
  }
  return args;
}

function deltaStr(before, after, suffix = '') {
  const diff = Math.round((after - before) * 1000) / 1000;
  const sign = diff > 0 ? '+' : '';
  return `${sign}${diff}${suffix}`;
}

function buildScoreRows(beforeSection, afterSection, label) {
  const rows = [
    ['Performance (info)', beforeSection.scores.performance, afterSection.scores.performance, ''],
    ['Accessibility', beforeSection.scores.accessibility, afterSection.scores.accessibility, ''],
    ['Best Practices', beforeSection.scores['best-practices'], afterSection.scores['best-practices'], ''],
    ['SEO', beforeSection.scores.seo, afterSection.scores.seo, ''],
    ['LCP', beforeSection.vitals.lcpMs, afterSection.vitals.lcpMs, ' ms'],
    ['CLS', beforeSection.vitals.cls, afterSection.vitals.cls, ''],
    ['TBT', beforeSection.vitals.tbtMs, afterSection.vitals.tbtMs, ' ms'],
  ];
  return rows
    .map(
      ([metric, b, a, unit]) =>
        `| ${label} — ${metric} | ${b}${unit} | ${a}${unit} | ${deltaStr(b, a, unit)} |`,
    )
    .join('\n');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = process.cwd();
  const config = JSON.parse(fs.readFileSync(path.join(root, 'scripts/optimize/config.json'), 'utf8'));

  // 1. Deterministic Vitest suite + TypeScript & Vite build gate
  execSync(config.testCommand, { stdio: 'inherit', cwd: root });
  execSync(config.buildCommand, { stdio: 'inherit', cwd: root });

  // 2. Re-measure post-edit build without rebuilding twice
  const afterPath = path.resolve(root, args.after);
  execSync(`node scripts/optimize/measure.mjs --skip-build --out "${afterPath}"`, {
    stdio: 'inherit',
    cwd: root,
  });

  const before = JSON.parse(fs.readFileSync(path.resolve(root, args.before), 'utf8'));
  const after = JSON.parse(fs.readFileSync(afterPath, 'utf8'));
  const plan = JSON.parse(fs.readFileSync(path.resolve(root, args.plan), 'utf8'));

  const failures = [];
  if (after.consoleErrors.length > before.consoleErrors.length) {
    failures.push(
      `Console errors increased (${before.consoleErrors.length} -> ${after.consoleErrors.length}): ${after.consoleErrors.join('; ')}`,
    );
  }
  if (after.pageErrors.length > 0) {
    failures.push(`Uncaught page errors detected: ${after.pageErrors.join('; ')}`);
  }

  for (const ff of ['desktop', 'mobile']) {
    for (const cat of config.gatedCategories) {
      const b = before[ff].scores[cat];
      const a = after[ff].scores[cat];
      if (a < b - config.maxRegressionPoints) {
        failures.push(`${ff} ${cat} regressed from ${b} to ${a} (max drop ${config.maxRegressionPoints})`);
      }
    }
  }

  if (failures.length > 0) {
    console.error('Verification gate FAILED:\n- ' + failures.join('\n- '));
    process.exit(1);
  }

  const prBodyPath = path.resolve(root, args.prBody);
  fs.mkdirSync(path.dirname(prBodyPath), { recursive: true });
  const body = [
    `## Hypothesis`,
    `- **Category:** \`${plan.category}\``,
    `- **Hypothesis:** ${plan.hypothesis}`,
    `- **Expected Impact:** ${plan.expectedImpact}`,
    '',
    `## Verification`,
    `- \`${config.testCommand}\`: passed`,
    `- \`${config.buildCommand}\`: passed`,
    `- Console errors: ${before.consoleErrors.length} -> ${after.consoleErrors.length} | Uncaught page errors: ${after.pageErrors.length}`,
    '',
    `## Lighthouse & Web Vitals`,
    `| Metric | Before | After | Delta |`,
    `| :--- | ---: | ---: | ---: |`,
    buildScoreRows(before.desktop, after.desktop, 'Desktop'),
    buildScoreRows(before.mobile, after.mobile, 'Mobile'),
    '',
    `## Files Changed`,
    plan.filesChanged.map((f) => `- \`${f}\``).join('\n'),
  ].join('\n');

  fs.writeFileSync(prBodyPath, body, 'utf8');
  console.log(`Verification PASSED. PR body written to ${prBodyPath}`);
}

main();
