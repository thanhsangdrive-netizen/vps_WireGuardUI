'use strict';
// The version the panel shows: the release number from package.json (semantic versioning, see
// CHANGELOG.md) and the build, the git commit it was made from and that commit's date.
//
// Where the build comes from, in order:
//   1. server/build.json, filled in by `git archive` and GitHub's download tarballs (export-subst in
//      .gitattributes), or written by install.sh when it installs from a git checkout;
//   2. git itself, when running straight from a checkout (development, `npm run demo`);
//   3. nothing: the version alone (for example a Docker image).

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

/** { commit, date } from the text of build.json, or null while it still holds the placeholders. */
function parseBuild(text) {
  try {
    const b = JSON.parse(text);
    if (!/^[0-9a-f]{7,40}$/.test(b.commit || '')) return null;
    const date = typeof b.date === 'string' && !Number.isNaN(Date.parse(b.date)) ? b.date : null;
    return { commit: b.commit, date };
  } catch {
    return null;
  }
}

function fromGit() {
  if (!fs.existsSync(path.join(ROOT, '.git'))) return null;
  try {
    const out = execFileSync('git', ['-C', ROOT, 'log', '-1', '--format={ "commit": "%h", "date": "%cI" }'], {
      encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    });
    return parseBuild(out);
  } catch {
    return null;
  }
}

function readBuild() {
  let text = '';
  try { text = fs.readFileSync(path.join(__dirname, 'build.json'), 'utf8'); } catch { /* not there */ }
  return parseBuild(text) || fromGit() || { commit: null, date: null };
}

module.exports = {
  version: require('../package.json').version,
  build: readBuild(),
  parseBuild,
};
