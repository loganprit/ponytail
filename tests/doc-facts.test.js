#!/usr/bin/env node
// Facts that docs and the help skill restate from the code. Fail when a named
// repo file is renamed or deleted, or a skill, mode or default drifts.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const skills = fs.readdirSync(path.join(root, 'skills'))
  .filter(n => fs.existsSync(path.join(root, 'skills', n, 'SKILL.md'))).sort();
const doc = fs.readFileSync(path.join(root, 'docs', 'agent-portability.md'), 'utf8');

test('every repo path in the adapter table exists', () => {
  const rows = doc.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| Host'));
  assert.ok(rows.length > 10, 'adapter table not found');
  for (const row of rows) {
    for (const [, p] of row.split('|')[2].matchAll(/`([^`]+)`/g)) {
      // ~/... and .swival/ are install destinations on the user's machine, not repo files.
      if (p.startsWith('~') || p.startsWith('.swival/')) continue;
      const rel = p.includes('*') ? p.slice(0, p.indexOf('*')) : p;
      assert.ok(fs.existsSync(path.join(root, rel)), `${p} named in docs/agent-portability.md is missing`);
    }
  }
});

test('Portable Behavior lists exactly the skills in skills/', () => {
  const listed = [...doc.matchAll(/^- `skills\/([^/]+)\/SKILL\.md`/gm)].map(m => m[1]).sort();
  assert.deepEqual(listed, skills);
});

test('ponytail-help card matches skills/ and the config resolver', () => {
  const help = fs.readFileSync(path.join(root, 'skills', 'ponytail-help', 'SKILL.md'), 'utf8');
  const { DEFAULT_MODE, RUNTIME_MODES } = require('../hooks/ponytail-config');
  const configSrc = fs.readFileSync(path.join(root, 'hooks', 'ponytail-config.js'), 'utf8');
  const listed = [...help.matchAll(/^\| \*\*(ponytail[\w-]*)\*\* \|/gm)].map(m => m[1]).sort();
  assert.deepEqual(listed, skills);
  for (const mode of RUNTIME_MODES.filter(m => m !== DEFAULT_MODE)) {
    assert.ok(help.includes(`/ponytail ${mode}`), `help card is missing /ponytail ${mode}`);
  }
  assert.ok(help.includes(`Default mode = \`${DEFAULT_MODE}\``), 'help card default mode drifted');
  assert.ok(configSrc.includes('process.env.PONYTAIL_DEFAULT_MODE') && help.includes('PONYTAIL_DEFAULT_MODE'));
});
