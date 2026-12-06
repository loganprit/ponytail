#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8').replace(/\r\n/g, '\n').trim();
}

function stripFrontmatter(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n*/, '').trim();
}

// AGENTS.md = shipped ruleset body + a repo-only tail that starts at the
// "(Yes, this file also applies..." paragraph. Host copies carry only the body.
// Anything before that marker, `## ` sections included, is body and must match.
const TAIL_MARKER = '\n\n(Yes, this file also applies';
function canonicalBody(agentsText) {
  const end = agentsText.indexOf(TAIL_MARKER);
  if (end === -1) throw new Error(`AGENTS.md is missing the repo-only tail marker "${TAIL_MARKER.trim()}"`);
  return agentsText.slice(0, end).trim();
}

// Compact copies: same body as AGENTS.md, host-specific frontmatter stripped.
const copies = [
  ['.cursor/rules/ponytail.mdc', stripFrontmatter],
  ['.windsurf/rules/ponytail.md', text => text.trim()],
  ['.clinerules/ponytail.md', text => text.trim()],
  ['.agents/rules/ponytail.md', text => text.trim()],
  ['.qoder/rules/ponytail.md', text => text.trim()],
  ['.github/copilot-instructions.md', text => text.trim()],
  ['.kiro/steering/ponytail.md', stripFrontmatter],
];

if (require.main !== module) {
  module.exports = { canonicalBody, read, copies };
  return;
}

let canonical;
try {
  canonical = canonicalBody(read('AGENTS.md'));
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

let failed = false;

for (const [relPath, normalize] of copies) {
  const actual = normalize(read(relPath));
  if (actual !== canonical) {
    console.error(`${relPath} drifted from AGENTS.md`);
    failed = true;
  }
}

// SKILL.md is the runtime source of truth and is longer than the compact body,
// so it cannot be byte-compared. ponytail: canary, not full equality. Assert the
// load-bearing rules survive verbatim in both the source and AGENTS.md. Changing
// a rule's wording trips this, which is the reminder to propagate it everywhere.
// Upgrade path: generate the copies from SKILL.md if this ever misses a real drift.
const INVARIANTS = [
  'in this codebase',                      // ladder rung: reuse what already exists (#217)
  'naive heuristic',                       // ceiling-comment rule
  'ONE runnable check',                    // test reflex
  'flimsier algorithm',                    // robust-variant rule
  // the four "not lazy about" safety carve-outs: pin each so a reword in either
  // file can't silently drop one. Only validation was pinned before. These are the
  // continuous substrings present in both files ("prevents data loss" because the
  // full "error handling that prevents data loss" wraps a line in SKILL.md).
  'input validation at trust boundaries',
  'prevents data loss',
  'security',
  'accessibility',
  'Lazy code without its check is unfinished', // one-check promoted to headline
];

const skill = read('skills/ponytail/SKILL.md');
const sources = [['skills/ponytail/SKILL.md', skill], ['AGENTS.md body', canonical]];
for (const phrase of INVARIANTS) {
  for (const [label, text] of sources) {
    if (!text.includes(phrase)) {
      console.error(`${label} is missing rule invariant: "${phrase}"`);
      failed = true;
    }
  }
}

// Paraphrased fallbacks, used when SKILL.md can't be read. Their wording is
// upstream's to change, so only check that each still builds non-empty text.
// Both are called rather than parsed, so file layout can't hide them.
function findPython() {
  for (const cmd of ['python3', 'python']) {
    if (spawnSync(cmd, ['-c', 'import sys'], { stdio: 'ignore' }).status === 0) return cmd;
  }
  return null;
}
const PY_FALLBACK = "import importlib.util as u, sys; s = u.spec_from_file_location('ponytail_hermes', sys.argv[1]); " +
  "m = u.module_from_spec(s); s.loader.exec_module(m); print(m._fallback_instructions('full'))";
const python = findPython();
const FALLBACKS = [
  ['hooks/ponytail-instructions.js', () => require('../hooks/ponytail-instructions').getFallbackInstructions('full')],
  ['__init__.py', () => {
    const r = spawnSync(python, ['-I', '-c', PY_FALLBACK, path.join(root, '__init__.py')], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.error ? r.error.message : r.stderr.trim());
    return r.stdout;
  }],
].filter(([relPath]) => {
  if (relPath.endsWith('.py') && !python) {
    console.warn(`${relPath}: skipped, no python3 or python on PATH`);
    return false;
  }
  return true;
});
for (const [relPath, getText] of FALLBACKS) {
  try {
    const text = getText();
    if (typeof text !== 'string' || !text.trim()) throw new Error('returned no text');
  } catch (e) {
    console.error(`${relPath}: could not build fallback instructions: ${e.message}`);
    failed = true;
  }
}

if (failed) {
  console.error('Update the copied rule text, AGENTS.md, or SKILL.md so the shared rules match.');
  process.exit(1);
}

console.log(`Rule copies match AGENTS.md; ${INVARIANTS.length} rule invariants present in SKILL.md and AGENTS.md.`);
console.log(`Fallbacks in ${FALLBACKS.map(([p]) => p).join(' and ')} build; their wording is paraphrased and unchecked, so a rule change may belong there too.`);
