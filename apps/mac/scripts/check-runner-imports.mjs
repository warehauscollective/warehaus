// Checks that every relative import in a bundled runner resolves inside the
// bundle. A runner that imports a file bundle-runtime.sh left out exits on
// launch, and the app restarts it over and over (Local Preview, #277, imported
// scripts/preview-pr.mjs and the 1.3 app shipped without it).
//
//   node apps/mac/scripts/check-runner-imports.mjs <bundle root>
//
// Reads static `import … from`, `export … from` and `import('…')` with a
// literal path. Exits 1 and names each missing file, or 2 on bad usage.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)(['"])(\.{1,2}\/[^'"]+)\1/gm;

export function relativeImports(source) {
  return [...source.matchAll(SPECIFIER)].map((match) => match[2]);
}

function moduleFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return moduleFiles(path);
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
