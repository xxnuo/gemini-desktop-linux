// SPDX-License-Identifier: MIT
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');

const application = path.resolve(process.argv[2]);
const rules = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const mainPath = path.join(application, 'src/main.js');
const main = fs.readFileSync(mainPath);
const actual = createHash('sha256').update(main).digest('hex');
const expected = '88f1abed3c9540e446ecae6d045acaa00e5e328a6ae9ce6e0b8220b2d0c2daf1';
if (actual !== expected) {
  throw new Error(
    `The upstream src/main.js bundle changed (expected sha256=${expected}, got ${actual}). Review the ast-grep rules.`
  );
}

const ruleFiles = [...new Set(rules.flatMap(rule => rule.files))];
const inlineRules = rules.map(rule => JSON.stringify(rule)).join('\n---\n');
function scan(mode) {
  return execFileSync('ast-grep', [
    'scan', '--inline-rules', inlineRules, mode, ...ruleFiles
  ], {cwd: application, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024});
}

// ast-grep can skip overlapping fixes during a batch update.
const matches = JSON.parse(scan('--json=compact'));
matches.sort((a, b) => a.file.localeCompare(b.file) || a.replacementOffsets.start - b.replacementOffsets.start);
const counts = new Map();
let previous;
for (const match of matches) {
  if (previous && previous.file === match.file && previous.replacementOffsets.end > match.replacementOffsets.start) {
    throw new Error(`Overlapping fixes in ${match.file}: ${previous.ruleId} and ${match.ruleId}`);
  }
  counts.set(match.ruleId, (counts.get(match.ruleId) || 0) + 1);
  previous = match;
}
for (const rule of rules) {
  const count = counts.get(rule.id) || 0;
  const expectedCount = Number(rule.metadata.expectedMatches);
  if (count !== expectedCount) {
    throw new Error(`${rule.id}: expected ${expectedCount} matches, found ${count}`);
  }
}

scan('--update-all');
console.log(`Applied ${matches.length} fixes from ${rules.length} ast-grep rules`);

function resolveUpstreamVersion() {
  if (process.env.GEMINI_PKGVER && /^\d+(\.\d+)+/.test(process.env.GEMINI_PKGVER.trim())) {
    return process.env.GEMINI_PKGVER.trim();
  }
  const buildInfoCandidates = [
    path.join(application, '..', 'GEMINI_BUILD_INFO.txt'),
    path.join(application, '..', '..', 'GEMINI_BUILD_INFO.txt'),
  ];
  for (const candidate of buildInfoCandidates) {
    try {
      const text = fs.readFileSync(candidate, 'utf8');
      const match = /^version\s*=\s*([^\r\n]+)/m.exec(text);
      if (match && match[1].trim()) return match[1].trim();
    } catch {}
  }
  return '1.27.2';
}

const packageJsonPath = path.join(application, 'package.json');
const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
const patchedPkg = {
  name: pkg.name || 'gemini',
  version: pkg.version || resolveUpstreamVersion(),
  description: 'Google Gemini desktop client with Linux integration',
  main: pkg.main || 'src/main.js',
  private: true,
  author: pkg.author || 'Google',
  license: pkg.license || 'UNLICENSED',
  desktopName: 'com.google.Gemini.desktop',
  productName: 'Gemini',
};
fs.writeFileSync(packageJsonPath, `${JSON.stringify(patchedPkg, null, 2)}\n`, 'utf8');
console.log(`Patched package.json (version=${patchedPkg.version})`);

for (const filename of [...ruleFiles, 'package.json']) {
  if (filename.endsWith('.json')) {
    JSON.parse(fs.readFileSync(path.join(application, filename), 'utf8'));
  }
}
