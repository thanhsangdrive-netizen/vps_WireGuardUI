'use strict';
// The version: a semantic version in package.json with a CHANGELOG entry, and the build (git commit)
// that git archive fills into server/build.json.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const pkg = JSON.parse(read('package.json'));
const { parseBuild, version, build } = require('../server/version');

test('the version is a semantic version and the web package matches it', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(version, pkg.version);
  assert.equal(JSON.parse(read('web/package.json')).version, pkg.version, 'web/package.json has the same version');
});

test('CHANGELOG.md starts with an entry for the current version', () => {
  const first = read('CHANGELOG.md').split('\n').find((l) => /^## \d/.test(l));
  assert.ok(first, 'CHANGELOG.md has a "## x.y.z (date)" heading');
  assert.match(first, new RegExp(`^## ${pkg.version.replace(/\./g, '\\.')} \\(\\d{4}-\\d{2}-\\d{2}\\)$`),
    `the newest CHANGELOG entry is for ${pkg.version}: bump package.json and add an entry together`);
});

test('server/build.json keeps the placeholders that git archive fills in', () => {
  const text = read('server/build.json');
  assert.match(text, /"\$Format:%h\$"/);
  assert.match(text, /"\$Format:%cI\$"/);
  assert.match(read('.gitattributes'), /^server\/build\.json export-subst$/m);
  assert.equal(parseBuild(text), null, 'placeholders are not taken for a build');
});

test('a filled-in build is read, anything else is not', () => {
  assert.deepEqual(parseBuild('{ "commit": "e4d9444", "date": "2026-11-29T21:10:00+07:00" }\n'),
    { commit: 'e4d9444', date: '2026-11-29T21:10:00+07:00' });
  assert.deepEqual(parseBuild('{ "commit": "e4d9444", "date": "$Format:%cI$" }'), { commit: 'e4d9444', date: null });
  assert.equal(parseBuild('{ "commit": "not-a-hash" }'), null);
  assert.equal(parseBuild(''), null);
  assert.equal(parseBuild('{'), null);
});

test('from a git checkout the build is the current commit', (t) => {
  let head;
  try {
    head = execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    t.skip('not a git checkout');
    return;
  }
  assert.ok(build.commit && head.startsWith(build.commit), `${build.commit} is a prefix of ${head}`);
  assert.ok(build.date && !Number.isNaN(Date.parse(build.date)));
});
