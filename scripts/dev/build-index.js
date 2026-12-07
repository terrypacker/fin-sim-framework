#!/usr/bin/env node

/**
 * build-index.js — regenerate src/index.js, the library entry point (`vite.lib.config.js`).
 *
 * Walks every module under src/, sorts each into a namespace (`NAMESPACE_MAP`) and imports
 * every name it exports. src/index.js is generated: never edit it by hand. To keep a
 * module out of the library, add it to `EXCLUDE_PATTERNS`.
 *
 * Two modules that both DECLARE one exported name fail the build: rename one, or have one
 * re-export the other's. `--check` writes nothing and exits 1 if src/index.js is not what
 * this run would produce; `npm test` runs it (#827).
 *
 *   node scripts/dev/build-index.js
 *   node scripts/dev/build-index.js --check
 */

import fs from 'fs';
import path from 'path';
import { parse } from '@babel/parser';
import { parseFlags } from '../lib/cli.mjs';

const SRC_DIR = path.resolve('./src');
const OUTPUT_FILE = path.join(SRC_DIR, 'index.js');

// `--check`: build the index in memory and exit 1 if it differs from the committed
// src/index.js, writing nothing. `npm test` runs it, so a hand edit to the generated
// file (or a new module nobody regenerated for) fails the suite instead of drifting (#827).
const { check: CHECK } = parseFlags(process.argv.slice(2), {
  usage: 'node scripts/dev/build-index.js [--check]\n\n'
       + 'build-index — regenerate src/index.js, the library entry point, from every module under src/.',
  check: { type: 'flag', help: 'write nothing; exit 1 if src/index.js is not what this run would produce' },
});

//
// =========================================================
// CONFIG
// =========================================================
//

/**
 * These names are promoted to the flat top-level `export { ... }` block
 * in addition to appearing in their namespace object.
 */
const TOP_LEVEL_EXPORT_NAMES = new Set([
  'Simulation',
  'Account',
  'InvestmentAccount',
  'Person',
  'BaseScenario',
]);

/**
 * Files whose paths (relative to src/) match any of these patterns are skipped entirely.
 * Checked before namespace assignment.
 */
const EXCLUDE_PATTERNS = [
  // Individual finance plugin shims — exposed via finance-plugin-package.js only
  /^visualization\/workbench\/plugins\/finance\/(?!finance-plugin-package\.js)/,
];

/**
 * Namespace assignments — ordered by specificity, first match wins.
 * Any file that doesn't match any entry is omitted from the output (no "Misc" bucket).
 */
const NAMESPACE_MAP = [
  // App-level classes (BaseApp, SimulationWorkbench, WorkbenchApp)
  { match: 'apps',                    name: 'Apps'           },
  // Finance workbench plugin package (must precede generic 'finance' and 'visualization' matches)
  { match: 'visualization/workbench/plugins/finance/finance-plugin-package', name: 'FinancePlugins' },
  // Workbench IDE framework (must precede generic 'visualization' match)
  { match: 'visualization/workbench', name: 'Workbench'      },
  // All other visualization components
  { match: 'visualization',           name: 'Visualization'  },
  // Simulation engine + support modules
  { match: 'simulation-framework',    name: 'Engine'         },
  { match: 'graph',                   name: 'Engine'         },
  { match: 'query',                   name: 'Engine'         },
  { match: 'storage',                 name: 'Engine'         },
  // Finance domain
  { match: 'finance',                 name: 'Finance'        },
  // Pre-built scenarios
  { match: 'scenarios',               name: 'Scenarios'      },
  // Application-level services
  { match: 'services',                name: 'Services'       },
];

//
// =========================================================
// HELPERS
// =========================================================
//

function walk(dir) {
  let results = [];
  // Sorted, so the output never depends on the filesystem's directory order.
  for (const file of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, file);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      results = results.concat(walk(full));
    } else if (file.endsWith('.js') && file !== 'index.js') {
      results.push(full);
    }
  }
  return results;
}

function importPath(filePath) {
  return './' + filePath.replace(SRC_DIR + path.sep, '').replace(/\\/g, '/');
}

function relPath(filePath) {
  return filePath.replace(SRC_DIR + path.sep, '').replace(/\\/g, '/');
}

function isExcluded(rel) {
  return EXCLUDE_PATTERNS.some(p => p.test(rel));
}

function getNamespace(rel) {
  for (const ns of NAMESPACE_MAP) {
    if (rel.startsWith(ns.match)) return ns.name;
  }
  return null; // not assigned to any namespace — skip
}

//
// =========================================================
// PARSE EXPORTS
// =========================================================
//

function getExports(filePath) {
  const code = fs.readFileSync(filePath, 'utf-8');
  const ast = parse(code, { sourceType: 'module', plugins: ['classProperties'] });

  // Names this file IMPORTS. A name that is imported and then exported again is a
  // pass-through re-export, not this file's own export — see `reExported` below.
  const importedHere = new Set();
  for (const node of ast.program.body) {
    if (node.type !== 'ImportDeclaration') continue;
    for (const spec of node.specifiers ?? []) importedHere.add(spec.local.name);
  }

  const exports = [];
  const reExported = new Set();
  for (const node of ast.program.body) {
    if (node.type === 'ExportNamedDeclaration') {
      if (node.declaration) {
        if (node.declaration.id) {
          exports.push(node.declaration.id.name);
        }
        if (node.declaration.declarations) {
          for (const decl of node.declaration.declarations) {
            exports.push(decl.id.name);
          }
        }
      }
      if (node.specifiers) {
        for (const spec of node.specifiers) {
          const name = spec.exported.name;
          exports.push(name);
          // `export { X } from './y.js'` (node.source) is definitionally a re-export.
          // `import { X } ...; export { X };` is the same thing spelled in two
          // statements — indistinguishable from a local declaration by syntax alone,
          // which is why the imported-name check above exists.
          if (node.source != null || importedHere.has(spec.local?.name ?? name)) {
            reExported.add(name);
          }
        }
      }
    }
  }
  return { exports, reExported };
}

//
// =========================================================
// BUILD
// =========================================================
//

const files = walk(SRC_DIR);

const imports = [];
const namespaces = {};
const topLevel = [];

// Every exported name must be imported EXACTLY ONCE. Two modules offering the same
// name — almost always because one re-exports the other's — used to emit two imports
// of the same identifier, which is a duplicate binding: a hard SyntaxError that fails
// every module load in the suite, from a file nobody edits by hand. Attribute each
// name to a single origin first, preferring the module that actually declares it over
// any module that merely passes it through.
const originOf = new Map();   // exported name → { file, isReExport }
const collisions = [];
for (const file of files) {
  const rel = relPath(file);
  if (isExcluded(rel) || !getNamespace(rel)) continue;
  const { exports, reExported } = getExports(file);
  for (const name of exports) {
    const isReExport = reExported.has(name);
    const prev = originOf.get(name);
    if (!prev) { originOf.set(name, { file, isReExport }); continue; }
    if (prev.isReExport && !isReExport) { originOf.set(name, { file, isReExport }); continue; }
    if (!prev.isReExport && !isReExport) {
      collisions.push(`  '${name}' is declared by both ${relPath(prev.file)} and ${rel}`);
    }
  }
}

// Two modules DECLARING one name is an error, not a warning: the index can import only
// one of them, so `Finance.<name>` would silently mean whichever the walk met first. Rename
// one, or have one re-export the other's (`export { x } from …`), which is not a collision.
if (collisions.length > 0) {
  console.error(`❌ build-index: ${collisions.length} exported name(s) declared by two modules:\n`
    + collisions.join('\n'));
  process.exit(1);
}

for (const file of files) {
  const rel = relPath(file);
  if (isExcluded(rel)) continue;

  const namespace = getNamespace(rel);
  if (!namespace) continue; // no namespace match → skip

  const { exports } = getExports(file);
  if (exports.length === 0) continue;

  if (!namespaces[namespace]) namespaces[namespace] = [];

  // Import only the names this file OWNS. A name it re-exports is imported from its
  // origin instead; the namespace object below still lists it either way, since one
  // import can be referenced from as many namespaces as claim it.
  const owned = exports.filter(name => originOf.get(name)?.file === file);
  if (owned.length > 0) {
    imports.push(`import { ${owned.join(', ')} } from '${importPath(file)}';`);
  }

  for (const exp of exports) {
    namespaces[namespace].push(exp);
    if (TOP_LEVEL_EXPORT_NAMES.has(exp)) topLevel.push(exp);
  }
}

// Deduplicate (a name may appear in multiple files within the same namespace)
for (const key in namespaces) {
  namespaces[key] = [...new Set(namespaces[key])];
}

//
// =========================================================
// OUTPUT
// =========================================================
//

let out = `/**
 * AUTO-GENERATED FILE - DO NOT EDIT
 * Run: npm run build:index
 */

`;

out += imports.join('\n') + '\n\n';

out += `// =========================================================\n`;
out += `// TOP-LEVEL EXPORTS\n`;
out += `// =========================================================\n\n`;
out += `export {\n  ${[...new Set(topLevel)].join(',\n  ')}\n};\n\n`;

out += `// =========================================================\n`;
out += `// NAMESPACES\n`;
out += `// =========================================================\n\n`;

for (const [ns, exports] of Object.entries(namespaces)) {
  out += `export const ${ns} = {\n`;
  for (const e of exports) {
    out += `  ${e},\n`;
  }
  out += `};\n\n`;
}

out += `// =========================================================\n`;
out += `// DEFAULT EXPORT\n`;
out += `// =========================================================\n\n`;

out += `export default {\n`;
for (const t of [...new Set(topLevel)]) out += `  ${t},\n`;
for (const ns of Object.keys(namespaces))  out += `  ${ns},\n`;
out += `};\n`;

if (CHECK) {
  const committed = fs.existsSync(OUTPUT_FILE) ? fs.readFileSync(OUTPUT_FILE, 'utf-8') : '';
  if (committed !== out) {
    console.error('❌ src/index.js is stale or hand-edited: it differs from what build-index generates.\n'
      + '   Run `npm run build:index` and commit the result. Never edit src/index.js by hand;\n'
      + '   to keep a module out of the library, add it to EXCLUDE_PATTERNS in scripts/dev/build-index.js.');
    process.exit(1);
  }
  console.log('✅ src/index.js is up to date');
} else {
  fs.writeFileSync(OUTPUT_FILE, out);
  console.log(`✅ index.js generated — ${Object.keys(namespaces).join(', ')}`);
}
