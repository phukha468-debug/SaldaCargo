import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Регрессионная защита (LL-DB-005):
 * Колонка `idempotency_key` в PostgreSQL имеет тип `UUID`.
 * Запрещено формировать её через сырую шаблонную строку (например, `` `debit-split:${id}:${i}` ``)
 * без обёртки в `generateDeterministicUuid(...)` / `toIdempotencyUuid(...)` или `crypto.randomUUID()`.
 */
function collectTsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('idempotency_key UUID static guard', () => {
  it('API routes must never assign raw template strings to idempotency_key', () => {
    const repoRoot = path.resolve(__dirname, '../../../..');
    const apiRoots = [
      path.join(repoRoot, 'apps/miniapp/app/api'),
      path.join(repoRoot, 'apps/web/app/api'),
    ];

    const directTemplateRegex = /\bidempotency_key\s*:\s*`/;
    const varTemplateRegex = /\bconst\s+(idempKey|idempotencyKey)\s*=\s*`/;

    const violations: string[] = [];

    for (const root of apiRoots) {
      for (const file of collectTsFiles(root)) {
        const content = fs.readFileSync(file, 'utf8');
        const lines = content.split(/\r?\n/);
        lines.forEach((line, idx) => {
          if (directTemplateRegex.test(line) || varTemplateRegex.test(line)) {
            violations.push(`${path.relative(repoRoot, file)}:${idx + 1}: ${line.trim()}`);
          }
        });
      }
    }

    expect(violations).toEqual([]);
  });
});
