// Mutations that scripts/check-rule-copies.js must catch (or must not flag),
// each run against a scratch copy of the files it reads.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const COPIES = [
  '.cursor/rules/ponytail.mdc', '.windsurf/rules/ponytail.md', '.clinerules/ponytail.md',
  '.agents/rules/ponytail.md', '.qoder/rules/ponytail.md', '.github/copilot-instructions.md',
  '.kiro/steering/ponytail.md',
];
const FILES = ['AGENTS.md', 'skills/ponytail/SKILL.md', 'hooks', '__init__.py', 'scripts/check-rule-copies.js', ...COPIES];

function check(mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ponytail-rules-'));
  try {
    for (const f of FILES) fs.cpSync(path.join(root, f), path.join(dir, f), { recursive: true });
    const edit = (rel, fn) => fs.writeFileSync(path.join(dir, rel), fn(fs.readFileSync(path.join(dir, rel), 'utf8')));
    mutate(edit);
    return spawnSync(process.execPath, [path.join(dir, 'scripts', 'check-rule-copies.js')], { encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const SELF_APPLY = '\n(Yes, this file also applies';
const CEILING_LINE = /^- Mark deliberate simplifications.*\n/m; // holds the "naive heuristic" invariant

test('clean tree passes', () => {
  const r = check(() => {});
  assert.equal(r.status, 0, r.stderr);
});

test('a ## section added to the AGENTS.md body is drift', () => {
  const r = check(edit => edit('AGENTS.md', t => t.replace(SELF_APPLY, '\n## New Section\n\nNew rule.\n' + SELF_APPLY)));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /drifted from AGENTS\.md/);
});

test('an invariant moved out of the body into the repo-only tail fails', () => {
  const r = check(edit => {
    let moved;
    edit('AGENTS.md', t => {
      moved = t.match(CEILING_LINE)[0];
      return t.replace(CEILING_LINE, '') + '\n## Ceilings\n\n' + moved;
    });
    for (const c of COPIES) edit(c, t => t.replace(CEILING_LINE, ''));
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /AGENTS\.md body is missing rule invariant: "naive heuristic"/);
});

test('Rules: renamed to ## Rules everywhere still matches', () => {
  const r = check(edit => {
    for (const f of ['AGENTS.md', ...COPIES]) edit(f, t => t.replace('\nRules:\n', '\n## Rules\n'));
  });
  assert.equal(r.status, 0, r.stderr);
});

test('a missing tail marker fails loudly', () => {
  const r = check(edit => edit('AGENTS.md', t => t.replace(SELF_APPLY, '\n(This file applies')));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /missing the repo-only tail marker/);
});

test('a carve-out dropped from either fallback fails', () => {
  const js = check(edit => edit('hooks/ponytail-instructions.js', t => t.replace('accessibility basics, ', '')));
  assert.match(js.stderr, /ponytail-instructions\.js fallback is missing safety carve-out \/accessibility\/i/);
  const py = check(edit => edit('__init__.py', t => t.replace('security, accessibility, ', 'security, ')));
  assert.match(py.stderr, /__init__\.py fallback is missing safety carve-out \/accessibility\/i/);
});

test('fallback layout does not matter: moved to EOF, blank lines collapsed', () => {
  const r = check(edit => edit('__init__.py', t => {
    const fn = t.match(/^def _fallback_instructions[\s\S]*?\n(?=\S)/m)[0];
    return t.replace(fn, '').replace(/\n{3,}/g, '\n\n') + '\n' + fn;
  }));
  assert.equal(r.status, 0, r.stderr);
});
