import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const SCAN_DIRS = ['apps/web', 'apps/miniapp', 'packages/service'];
const NON_TENANT_TABLES = new Set(['organizations', 'storage.buckets', 'storage.objects']);

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.next' ||
      entry.name === 'dist' ||
      entry.name === '.turbo'
    ) {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(fullPath, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

function extractCallExpression(lines: string[], startLineIdx: number): string {
  const line = lines[startLineIdx] ?? '';
  const startCol = line.search(/\.(insert|upsert)\s*\(/);
  if (startCol < 0) return '';
  const chunk = lines.slice(startLineIdx, Math.min(lines.length, startLineIdx + 55)).join('\n');
  const tail = chunk.slice(startCol);
  const openIdx = tail.indexOf('(');
  if (openIdx < 0) return '';

  let depth = 0;
  for (let i = openIdx; i < tail.length; i++) {
    const ch = tail[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) {
        return tail.slice(0, i + 1);
      }
    }
  }
  return tail;
}

describe('Multi-tenancy organization_id insert/upsert guard', () => {
  it('ensures every .insert() and .upsert() into tenant tables explicitly sets organization_id', () => {
    const files = SCAN_DIRS.flatMap((rel) => collectSourceFiles(path.join(REPO_ROOT, rel)));
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/);

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? '';
        if (!/\.(insert|upsert)\s*\(/.test(line)) continue;

        const contextBefore = lines.slice(Math.max(0, i - 6), i + 1).join('\n');
        const fromMatches = [...contextBefore.matchAll(/\.from\(\s*['"`]([^'"`]+)['"`]\s*\)/g)];
        const table = fromMatches.length > 0 ? fromMatches[fromMatches.length - 1]?.[1] : null;
        if (!table || NON_TENANT_TABLES.has(table)) continue;

        const callExpr = extractCallExpression(lines, i);
        if (/\borganization_id\b/.test(callExpr)) continue;

        const openIdx = callExpr.indexOf('(');
        const argInner = callExpr.slice(openIdx + 1, -1).trim();
        const isDirectLiteral =
          (argInner.startsWith('{') && !argInner.includes('...')) ||
          (argInner.startsWith('[') && !argInner.includes('...'));

        if (isDirectLiteral) {
          const relFile = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
          violations.push(`${relFile}:${i + 1} [${table}] missing organization_id in literal`);
          continue;
        }

        // Variable / spread payload: verify organization_id is assigned in the preceding 100 lines
        const lookback = lines.slice(Math.max(0, i - 100), i).join('\n');
        if (!/\borganization_id\s*:/.test(lookback)) {
          const relFile = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
          violations.push(
            `${relFile}:${i + 1} [${table}] missing organization_id in payload variable`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
