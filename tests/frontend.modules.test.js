// The rules for the modules below frontend/ (AGENTS.md, ADR-0011): imports are
// relative, with the file ending and without a query, stay inside frontend/,
// point to a file that exists, and never form a circle.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'custom_components',
  'silly_walks',
  'frontend',
);

/** Every .js file below `dir` as {relative/path.js: source}. */
function readSources(dir) {
  const sources = {};
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.js')) {
        sources[relative(dir, path).split('\\').join('/')] = readFileSync(path, 'utf8');
      }
    }
  };
  walk(dir);
  return sources;
}

// import x from '…', import '…', export … from '…' and import('…').
const SPECIFIER =
  /(?:\bimport\s*(?:[^'"();]*?\sfrom\s*)?|\bexport\s[^'"();]*?\sfrom\s*|\bimport\s*\(\s*)(['"])(.*?)\1/g;

/** The specifiers of a source, without comments. */
function specifiers(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(SPECIFIER)].map((m) => m[2]);
}

/** The problems of `sources` ({name: source}); an empty list means all is well. */
export function checkModules(sources) {
  const problems = [];
  const graph = {};
  for (const [name, source] of Object.entries(sources)) {
    graph[name] = [];
    for (const spec of specifiers(source)) {
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        problems.push(`${name}: "${spec}" is not relative`);
        continue;
      }
      if (/[?#]/.test(spec)) {
        problems.push(`${name}: "${spec}" has a query`);
        continue;
      }
      if (!spec.endsWith('.js')) {
        problems.push(`${name}: "${spec}" has no file ending`);
        continue;
      }
      const target = posix.normalize(posix.join(posix.dirname(name), spec));
      if (target.startsWith('../')) {
        problems.push(`${name}: "${spec}" points outside frontend/`);
      } else if (!(target in sources)) {
        problems.push(`${name}: "${spec}" points to a file that does not exist`);
      } else {
        graph[name].push(target);
      }
    }
  }
  const state = {};
  const visit = (name, trail) => {
    if (state[name] === 'done') return;
    if (state[name] === 'open') {
      problems.push(`circle: ${[...trail.slice(trail.indexOf(name)), name].join(' -> ')}`);
      return;
    }
    state[name] = 'open';
    for (const next of graph[name]) visit(next, [...trail, next]);
    state[name] = 'done';
  };
  for (const name of Object.keys(graph)) visit(name, [name]);
  return problems;
}

it('the files of frontend/ follow the rules', () => {
  const sources = readSources(ROOT);
  expect(Object.keys(sources).length).toBeGreaterThan(0);
  expect(checkModules(sources)).toEqual([]);
});

it('accepts small valid sources', () => {
  expect(
    checkModules({
      'a.js': "import { b } from './sub/b.js';\nexport { b } from './sub/b.js';",
      'sub/b.js': "// import './nothing.js';\nimport './c.js';",
      'sub/c.js': 'export const c = 1;',
    }),
  ).toEqual([]);
});

const BROKEN = {
  'a bare specifier': { 'a.js': "import x from 'lit';" },
  'an absolute path': { 'a.js': "import x from '/silly_walks_static/x/b.js';" },
  'a query': { 'a.js': "import x from './b.js?v=1';", 'b.js': '' },
  'no file ending': { 'a.js': "import x from './b';", 'b.js': '' },
  'a missing file': { 'a.js': "import './gone.js';" },
  'a path outside frontend/': { 'sub/a.js': "import '../../x.js';" },
  'a re-export that is not relative': { 'a.js': "export * from 'lit';" },
  'a re-export with a query': { 'a.js': "export { b } from './b.js?x';", 'b.js': '' },
  'a dynamic import with a query': { 'a.js': "import('./b.js?x');", 'b.js': '' },
  'a circle': { 'a.js': "import './b.js';", 'b.js': "import './a.js';" },
  'a circle with itself': { 'a.js': "import './a.js';" },
};

for (const [what, sources] of Object.entries(BROKEN)) {
  it(`fails on ${what}`, () => {
    expect(checkModules(sources)).not.toEqual([]);
  });
}
