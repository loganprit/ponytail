// Mutations that scripts/check-rule-copies.js must catch (or must not flag),
// each run against a synthetic tree, so upstream rewording its rules can't
// break these tests. Only the script itself is copied from the repo.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'check-rule-copies.js');
const { copies } = require(SCRIPT);
const COPIES = copies.map(([p]) => p);
const TAIL = '\n\n(Yes, this file also applies to this repo.)\n\n## Keep going\n\nRepo-only tail.\n';

function run(dir, env = process.env) {
  return spawnSync(process.execPath, [path.join(dir, 'scripts', 'check-rule-copies.js')], { encoding: 'utf8', env });
}

// Write a tree whose body is the given lines, with fallbacks that build text.
function tree(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ponytail-rules-'));
  const body = `# Fixture\n\nRules:\n${lines.map(l => `- ${l}`).join('\n')}`;
  const files = {
    'scripts/check-rule-copies.js': fs.readFileSync(SCRIPT, 'utf8'),
    'AGENTS.md': body + TAIL,
    'skills/ponytail/SKILL.md': `---\nname: ponytail\n---\n\n${body}\n`,
    'hooks/ponytail-instructions.js': "exports.getFallbackInstructions = mode => 'fallback ' + mode;\n",
    '__init__.py': 'def _fallback_instructions(mode):\n    return "fallback " + mode\n',
  };
  // Give frontmatter only to the hosts whose copies the script strips it from.
  const fm = '---\nhost: x\n---\n';
  for (const [c, normalize] of copies) files[c] = (normalize(fm + 'Z') === 'Z' ? fm : '') + body + '\n';
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

// The invariants live in the script; learn them from what it reports missing.
const INVARIANTS = (() => {
  const dir = tree(['nothing']);
  try {
    return [...new Set([...run(dir).stderr.matchAll(/missing rule invariant: "(.*)"$/gm)].map(m => m[1]))];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();

function check(mutate, env) {
  const dir = tree(INVARIANTS);
  try {
    const edit = (rel, fn) => fs.writeFileSync(path.join(dir, rel), fn(fs.readFileSync(path.join(dir, rel), 'utf8')));
    if (mutate) mutate(edit, dir);
    return run(dir, env);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const MARKER = '\n(Yes, this file also applies';

test('invariants were discovered', () => {
  assert.ok(INVARIANTS.length > 3, `found ${INVARIANTS.length}`);
});

test('clean tree passes', () => {
  const r = check();
  assert.equal(r.status, 0, r.stderr);
});

test('a ## section added to the AGENTS.md body is drift', () => {
  const r = check(edit => edit('AGENTS.md', t => t.replace(MARKER, '\n## New Section\n\nNew rule.\n' + MARKER)));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /drifted from AGENTS\.md/);
});

test('an invariant moved out of the body into the repo-only tail fails', () => {
  const line = `- ${INVARIANTS[0]}\n`;
  const r = check(edit => {
    edit('AGENTS.md', t => t.replace(line, '') + `\n## Moved\n\n${line}`);
    for (const c of COPIES) edit(c, t => t.replace(line, ''));
  });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes(`AGENTS.md body is missing rule invariant: "${INVARIANTS[0]}"`), r.stderr);
});

test('Rules: renamed to ## Rules everywhere still matches', () => {
  const r = check(edit => {
    for (const f of ['AGENTS.md', ...COPIES]) edit(f, t => t.replace('\nRules:\n', '\n## Rules\n'));
  });
  assert.equal(r.status, 0, r.stderr);
});

test('a missing tail marker fails loudly', () => {
  const r = check(edit => edit('AGENTS.md', t => t.replace(MARKER, '\n(This file applies')));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /missing the repo-only tail marker/);
});

test('CRLF checkouts pass', () => {
  const r = check(edit => {
    for (const f of ['AGENTS.md', 'skills/ponytail/SKILL.md', ...COPIES]) edit(f, t => t.replace(/\n/g, '\r\n'));
  });
  assert.equal(r.status, 0, r.stderr);
});

test('a JS fallback that is gone, throws or returns nothing fails', () => {
  for (const src of ['exports.other = 1;\n', "exports.getFallbackInstructions = () => { throw new Error('x'); };\n", "exports.getFallbackInstructions = () => '  ';\n"]) {
    const r = check(edit => edit('hooks/ponytail-instructions.js', () => src));
    assert.notEqual(r.status, 0, src);
    assert.match(r.stderr, /ponytail-instructions\.js: could not build fallback instructions/, src);
  }
});

test('a Python fallback that is gone, raises or returns nothing fails', () => {
  for (const src of ['X = 1\n', 'def _fallback_instructions(mode):\n    raise ValueError(mode)\n', 'def _fallback_instructions(mode):\n    return ""\n']) {
    const r = check(edit => edit('__init__.py', () => src));
    assert.notEqual(r.status, 0, src);
    assert.match(r.stderr, /__init__\.py: could not build fallback instructions/, src);
  }
});

test('fallback wording is not checked', () => {
  const r = check(edit => {
    edit('hooks/ponytail-instructions.js', () => "exports.getFallbackInstructions = () => 'anything';\n");
    edit('__init__.py', () => 'def _fallback_instructions(mode):\n    return "anything"\n');
  });
  assert.equal(r.status, 0, r.stderr);
});

// PATH holding only the named interpreters, linked to whichever Python this machine has.
function pathWith(names) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ponytail-bin-'));
  const real = ['python3', 'python'].map(c => spawnSync(c, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }))
    .find(r => r.status === 0)?.stdout.trim();
  for (const n of names) fs.symlinkSync(real, path.join(bin, n));
  return { bin, env: { ...process.env, PATH: bin } };
}

test('Python found as python when python3 is absent', { skip: process.platform === 'win32' }, () => {
  const { bin, env } = pathWith(['python']);
  try {
    const r = check(edit => edit('__init__.py', () => 'X = 1\n'), env);
    assert.notEqual(r.status, 0, 'the python fallback must still run');
    assert.match(r.stderr, /__init__\.py: could not build fallback instructions/, 'the python fallback must still run');
    assert.equal(check(null, env).status, 0);
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

test('no Python at all skips the Python fallback with a warning', { skip: process.platform === 'win32' }, () => {
  const { bin, env } = pathWith([]);
  try {
    const r = check(null, env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /__init__\.py: skipped, no python3 or python on PATH/);
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
});
