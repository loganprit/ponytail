#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8').replace(/\r\n/g, '\n').trim();
}

function stripFrontmatter(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n*/, '').trim();
}

// AGENTS.md = shipped ruleset body + a repo-only tail (the "(Yes, this file also
// applies..." paragraph and any `## ` section after the body). Host copies carry
// only the body.
function canonicalBody(agentsText) {
  return agentsText.split(/\n\n(?:\(Yes, this file also applies|## )/)[0].trim();
}

if (require.main !== module) {
  module.exports = { canonicalBody, read };
  return;
}

const agents = read('AGENTS.md');
const canonical = canonicalBody(agents);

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
const sources = [['skills/ponytail/SKILL.md', skill], ['AGENTS.md', agents]];
for (const phrase of INVARIANTS) {
  for (const [label, text] of sources) {
    if (!text.includes(phrase)) {
      console.error(`${label} is missing rule invariant: "${phrase}"`);
      failed = true;
    }
  }
}

// Paraphrased fallbacks, used when SKILL.md can't be read. They can't be compared
// byte for byte, so pin only the safety carve-outs. A new rule may belong here too.
const FALLBACKS = [
  ['hooks/ponytail-instructions.js', /function getFallbackInstructions[\s\S]*?\n}\n/],
  ['__init__.py', /def _fallback_instructions[\s\S]*?\n\n\n/],
];
const FALLBACK_INVARIANTS = [/trust.boundar/i, /data.loss/i, /security/i, /accessibility/i, /runnable check/i];
for (const [relPath, fnPattern] of FALLBACKS) {
  const fn = (read(relPath).match(fnPattern) || [''])[0];
  if (!fn) {
    console.error(`${relPath}: fallback instructions function not found`);
    failed = true;
  }
  for (const re of FALLBACK_INVARIANTS) {
    if (fn && !re.test(fn)) {
      console.error(`${relPath} fallback is missing safety carve-out ${re}`);
      failed = true;
    }
  }
}

if (failed) {
  console.error('Update the copied rule text, AGENTS.md, or SKILL.md so the shared rules match.');
  process.exit(1);
}

console.log(`Rule copies match AGENTS.md; ${INVARIANTS.length} rule invariants present in SKILL.md and AGENTS.md.`);
console.log(`Not byte-checked: the paraphrased fallbacks in ${FALLBACKS.map(([p]) => p).join(' and ')}. A rule change may belong there too.`);
