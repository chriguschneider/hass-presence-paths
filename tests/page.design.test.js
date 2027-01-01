// The shared design goes in as it is (ADR-0011): DESIGN is design.css of
// repo-standard, byte for byte. A newer state replaces the whole file, and the
// commit in its first line and the hash here change with it.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DESIGN } from '../custom_components/silly_walks/frontend/page/design.js';

const SHA256 = 'f824e005a0fc07c39e2b4e0b21d043a5931dc55bd51c2abf1972a104f86d343c';

it('is the unchanged design.css of repo-standard', () => {
  expect(createHash('sha256').update(DESIGN).digest('hex')).toBe(SHA256);
});

it('says where it comes from', () => {
  const path = new URL('../custom_components/silly_walks/frontend/page/design.js', import.meta.url);
  const [first] = readFileSync(path, 'utf8').split('\n');
  expect(first).toMatch(/repo-standard, docs\/home-assistant-design\/design\.css at commit [0-9a-f]{7}, unchanged/);
});
