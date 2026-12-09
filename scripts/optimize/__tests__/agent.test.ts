import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EditValidationError, parseJsonResponse, stageEdits } from '../agent.mjs';

const TEST_CONFIG = {
  maxFilesPerPr: 3,
  safePaths: ['index.html', 'src/styles/main.css'],
  blockedPaths: ['.github/', 'src/physics/joltWorld.ts'],
};

describe('optimizer agent helpers', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempRoot(files: Record<string, string>): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolt-opt-test-'));
    tempDirs.push(dir);
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
    }
    return dir;
  }

  it('parses plain JSON and fenced markdown JSON responses', () => {
    expect(parseJsonResponse('{"slug":"a","edits":[]}')).toEqual({ slug: 'a', edits: [] });
    expect(parseJsonResponse('```json\n{"slug":"b","edits":[]}\n```')).toEqual({
      slug: 'b',
      edits: [],
    });
  });

  it('matches LF targets against CRLF files, preserves CRLF, and keeps $& literal', () => {
    const root = makeTempRoot({
      'index.html': '<!doctype html>\r\n<title>Old</title>\r\n<body>Hi</body>\r\n',
    });

    const staged = stageEdits(
      [
        {
          path: 'index.html',
          target: '<title>Old</title>\n<body>Hi</body>',
          replacement: '<title>New $& ${foo}</title>\n<body>Hi</body>',
        },
      ],
      root,
      TEST_CONFIG,
    );

    expect(staged.get('index.html')).toBe(
      '<!doctype html>\r\n<title>New $& ${foo}</title>\r\n<body>Hi</body>\r\n',
    );
  });

  it('rejects blocked paths and missing or non-unique target substrings', () => {
    const root = makeTempRoot({
      'index.html': '<div>dup</div>\n<div>dup</div>\n',
      'src/physics/joltWorld.ts': 'export const x = 1;\n',
    });

    expect(() =>
      stageEdits(
        [{ path: 'src/physics/joltWorld.ts', target: 'x = 1', replacement: 'x = 2' }],
        root,
        TEST_CONFIG,
      ),
    ).toThrow(EditValidationError);

    expect(() =>
      stageEdits(
        [{ path: 'index.html', target: '<div>dup</div>', replacement: '<div>one</div>' }],
        root,
        TEST_CONFIG,
      ),
    ).toThrow(/missing or non-unique/);

    expect(() =>
      stageEdits(
        [{ path: 'index.html', target: 'nonexistent', replacement: 'ok' }],
        root,
        TEST_CONFIG,
      ),
    ).toThrow(EditValidationError);
  });
});
