import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';
import lighthouse from 'lighthouse';

function parseArgs(argv) {
  const args = { skipBuild: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out') {
      args.out = argv[++i];
    } else if (a === '--screenshots-dir') {
      args.screenshotsDir = argv[++i];
    } else if (a === '--skip-build') {
      args.skipBuild = true;
    }
  }
  if (!args.out) {
    throw new Error('Missing required --out <path> argument');
  }
  return args;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForServer(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status === 200) return;
    } catch {
      // Server not listening yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Preview server at ${url} did not return HTTP 200 within ${timeoutMs}ms`);
}

function killServerTree(proc) {
  if (!proc || proc.pid == null) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(-proc.pid, 'SIGKILL');
    }
  } catch {
    try {
      proc.kill('SIGTERM');
    } catch {
      // Ignore already exited
    }
  }
}

function median(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 0 ? Math.round(((nums[mid - 1] + nums[mid]) / 2) * 1000) / 1000 : nums[mid];
}

async function captureViewport(browser, url, viewport, isMobile, outPath) {
  const consoleErrors = [];
  const pageErrors = [];
  const context = await browser.newContext({ viewport, isMobile, hasTouch: isMobile });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
  await page
    .waitForFunction(
      () => {
        const el = document.querySelector('#loading-overlay');
        if (!el) return true;
        const style = window.getComputedStyle(el);
        return (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          el.classList.contains('is-hidden') ||
          el.hidden ||
          Number(style.opacity) === 0
        );
      },
      { timeout: 12000 },
    )
    .catch(() => {});

  await page.waitForTimeout(800);
  await page.screenshot({ path: outPath, fullPage: true });
  await context.close();

  return { consoleErrors, pageErrors };
}

async function runLighthousePasses(url, port, formFactor, runs) {
  const isDesktop = formFactor === 'desktop';
  const flags = {
    port,
    output: 'json',
    logLevel: 'error',
    onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
    formFactor,
    screenEmulation: isDesktop
      ? { mobile: false, width: 1440, height: 900, deviceScaleFactor: 1, disabled: false }
      : { mobile: true, width: 390, height: 844, deviceScaleFactor: 3, disabled: false },
  };

  const categoryBuckets = {
    performance: [],
    accessibility: [],
    'best-practices': [],
    seo: [],
  };
  const lcpBuckets = [];
  const clsBuckets = [];
  const tbtBuckets = [];
  let lastAudits = {};

  for (let i = 0; i < runs; i += 1) {
    const res = await lighthouse(url, flags);
    const lhr = res?.lhr;
    if (!lhr) throw new Error(`Lighthouse returned empty LHR for ${formFactor} pass ${i + 1}`);

    for (const key of Object.keys(categoryBuckets)) {
      const raw = lhr.categories?.[key]?.score;
      if (typeof raw === 'number') categoryBuckets[key].push(Math.round(raw * 100));
    }
    const lcp = lhr.audits?.['largest-contentful-paint']?.numericValue;
    const cls = lhr.audits?.['cumulative-layout-shift']?.numericValue;
    const tbt = lhr.audits?.['total-blocking-time']?.numericValue;
    if (typeof lcp === 'number') lcpBuckets.push(Math.round(lcp));
    if (typeof cls === 'number') clsBuckets.push(cls);
    if (typeof tbt === 'number') tbtBuckets.push(Math.round(tbt));
    lastAudits = lhr.audits || {};
  }

  const failingAudits = Object.values(lastAudits)
    .filter((a) => a && typeof a.score === 'number' && a.score < 0.9)
    .sort((a, b) => a.score - b.score)
    .slice(0, 15)
    .map((a) => ({
      id: a.id,
      title: a.title,
      score: Math.round(a.score * 100),
      displayValue: a.displayValue || null,
    }));

  return {
    scores: {
      performance: Math.round(median(categoryBuckets.performance) ?? 0),
      accessibility: Math.round(median(categoryBuckets.accessibility) ?? 0),
      'best-practices': Math.round(median(categoryBuckets['best-practices']) ?? 0),
      seo: Math.round(median(categoryBuckets.seo) ?? 0),
    },
    vitals: {
      lcpMs: Math.round(median(lcpBuckets) ?? 0),
      cls: median(clsBuckets) ?? 0,
      tbtMs: Math.round(median(tbtBuckets) ?? 0),
    },
    failingAudits,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = process.cwd();
  const config = JSON.parse(fs.readFileSync(path.join(root, 'scripts/optimize/config.json'), 'utf8'));
  const outPath = path.resolve(root, args.out);
  const screenshotsDir = path.resolve(root, args.screenshotsDir || path.dirname(outPath));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.mkdirSync(screenshotsDir, { recursive: true });

  if (!args.skipBuild) {
    execSync(config.buildCommand, { stdio: 'inherit', cwd: root });
  }

  const debugPort = await getFreePort();
  const server = spawn(config.startCommand, {
    cwd: root,
    shell: true,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  try {
    await waitForServer(config.url, config.startupTimeoutMs);

    browser = await chromium.launch({
      headless: true,
      args: [
        '--headless=new',
        '--no-sandbox',
        `--remote-debugging-port=${debugPort}`,
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    });

    const desktopShot = path.join(screenshotsDir, 'desktop.png');
    const mobileShot = path.join(screenshotsDir, 'mobile.png');

    const deskRes = await captureViewport(browser, config.url, { width: 1440, height: 900 }, false, desktopShot);
    const mobRes = await captureViewport(browser, config.url, { width: 390, height: 844 }, true, mobileShot);

    const runs = Number(config.lighthouseRuns) || 2;
    const desktop = await runLighthousePasses(config.url, debugPort, 'desktop', runs);
    const mobile = await runLighthousePasses(config.url, debugPort, 'mobile', runs);

    const payload = {
      measuredAt: new Date().toISOString(),
      url: config.url,
      desktop,
      mobile,
      consoleErrors: [...deskRes.consoleErrors, ...mobRes.consoleErrors],
      pageErrors: [...deskRes.pageErrors, ...mobRes.pageErrors],
      screenshots: {
        desktop: desktopShot,
        mobile: mobileShot,
      },
    };

    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2));
    console.log(`Saved metrics to ${outPath}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    killServerTree(server);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
