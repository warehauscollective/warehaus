// Checks that every relative import in a bundled runner resolves inside the
// bundle. A runner that imports a file bundle-runtime.sh left out exits on
// launch, and the app restarts it over and over (Local Preview, #277, imported
// scripts/preview-pr.mjs and the 1.3 app shipped without it).
//
//   node apps/mac/scripts/check-runner-imports.mjs <bundle root>
//
// Reads static `import … from`, `export … from` and `import('…')` with a
// literal path. Exits 1 and names each missing file, or 2 on bad usage.
//
// Walks the runner's own files only. The bundle root's lib/ holds the Node
// runtime's node_modules (npm, as it ships with Node), whose CommonJS files
// carry JSDoc type imports such as import('./websocket') that are not runner
// imports, so it is skipped. Everything else, including any node_modules the
// runner itself bundles, is still checked.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)(['"])(\.{1,2}\/[^'"]+)\1/gm;

export function relativeImports(source) {
  return [...source.matchAll(SPECIFIER)].map((match) => match[2]);
}

// Top-level folders of the bundle that belong to the Node runtime, not the runner.
export const RUNTIME_DIRS = ['lib'];

function moduleFiles(dir, root = dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (dir === root && RUNTIME_DIRS.includes(name)) return [];
    if (statSync(path).isDirectory()) return moduleFiles(path, root);
    return /\.m?js$/.test(name) ? [path] : [];
  });
}

export function missingImports(root) {
  const missing = [];
  for (const file of moduleFiles(root)) {
    for (const specifier of relativeImports(readFileSync(file, 'utf8'))) {
      const target = resolve(dirname(file), specifier);
      if (!existsSync(target) || relative(root, target).startsWith('..')) {
        missing.push(`${relative(root, file)} imports ${specifier}`);
      }
    }
  }
  return missing;
}

const root = process.argv[2];
if (!root || !existsSync(root)) {
  console.error('Usage: check-runner-imports.mjs <bundle root>');
  process.exit(2);
}
const missing = missingImports(resolve(root));
if (missing.length) {
  console.error(`The bundled runner imports files the bundle does not have:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}
console.log('Every runner import resolves inside the bundle');
