'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { main } = require('../demo');

test('demo.js walks through blocks, the lock and the result, and cleans up', () => {
  const lines = [];
  assert.strictEqual(main((s) => lines.push(s)), 0, lines.join('\n'));
  const text = lines.join('\n');
  assert.strictEqual((text.match(/ ok  BLOCKED  /g) || []).length, 7);
  assert.match(text, /last commit contains: mine\.txt/);
  assert.match(text, /cart\.js: still there, uncommitted, untouched/);
  assert.doesNotMatch(text, /!! /);
  const repo = /Throwaway repo: (.+)/.exec(text)[1];
  assert.ok(!require('fs').existsSync(repo), 'the throwaway repo is deleted');
});
