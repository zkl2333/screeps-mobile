import test from 'node:test';
import assert from 'node:assert/strict';

import {
  canDeleteBranch,
  createDemoBranchCode,
  createDemoBranches,
  filterModuleLines,
  normalizeBranchModules,
  normalizeBranchesList,
  validateBranchName,
} from '../code-branches.ts';

test('normalizeBranchesList prioritizes activeWorld, activeSim, default, then timestamp desc', () => {
  const list = normalizeBranchesList([
    {branch: 'old-exp', timestamp: 1000},
    {branch: 'default', timestamp: 500},
    {branch: 'sim-dev', activeSim: true, timestamp: 200},
    {branch: 'new-exp', timestamp: 5000, modules: {main: '', a: ''}},
    {branch: 'prod', activeWorld: true, timestamp: 100},
  ]);

  assert.deepEqual(
    list.map(b => b.branch),
    ['prod', 'sim-dev', 'default', 'new-exp', 'old-exp'],
  );
  assert.equal(list[3].moduleCount, 2);
});

test('normalizeBranchModules separates JS and WASM modules and puts main first', () => {
  // 'AGFzbQE=' is 5 decoded bytes (0x00 0x61 0x73 0x6d 0x01)
  const normalized = normalizeBranchModules(
    {
      'zeta.js': 'const x = "中文";\nconsole.log(x);',
      main: 'module.exports.loop = () => {};',
      'algo.wasm': {binary: 'AGFzbQE='},
    },
    'main',
  );

  assert.equal(normalized.branch, 'main');
  assert.equal(normalized.jsCount, 2);
  assert.equal(normalized.wasmCount, 1);
  assert.equal(normalized.modules[0].name, 'main');
  assert.equal(normalized.modules[1].name, 'algo.wasm');
  assert.equal(normalized.modules[1].kind, 'wasm');
  assert.equal(normalized.modules[1].bytes, 5);
  assert.equal(normalized.modules[1].content, null);
  assert.equal(normalized.modules[2].name, 'zeta.js');
  assert.equal(normalized.modules[2].lineCount, 2);
  assert.ok(normalized.totalBytes > 40);
});

test('filterModuleLines filters by keyword and safely truncates huge single-line bundles', () => {
  const normal = ['const a = 1;', 'function attackTower() {}', 'const b = 2;', 'attackTower();'].join('\n');
  const searched = filterModuleLines(normal, 'tower', 100);
  assert.equal(searched.totalLines, 4);
  assert.equal(searched.totalMatches, 2);
  assert.deepEqual(
    searched.lines.map(l => l.lineNumber),
    [2, 4],
  );
  assert.equal(searched.hasMore, false);

  // Huge minified single-line bundle (~200KB on 1 line)
  const minified = `${'var a=1;'.repeat(12_000)}function findMyTarget(){return 42;}${'var b=2;'.repeat(12_000)}`;
  const preview = filterModuleLines(minified, '', 400, 500);
  assert.equal(preview.isMinifiedBundle, true);
  assert.equal(preview.truncatedLongLines, 1);
  assert.equal(preview.lines.length, 1);
  assert.equal(preview.lines[0].truncated, true);
  assert.ok(preview.lines[0].text.length <= 502);

  // Searching inside minified line extracts centered snippet containing match
  const matchedMin = filterModuleLines(minified, 'findMyTarget', 400, 200);
  assert.equal(matchedMin.totalMatches, 1);
  assert.ok(matchedMin.lines[0].text.includes('findMyTarget'));
  assert.ok(matchedMin.lines[0].text.length <= 205);

  // Pagination cap
  const manyLines = Array.from({length: 650}, (_, i) => `line_${i + 1}`).join('\n');
  const paged = filterModuleLines(manyLines, '', 400);
  assert.equal(paged.lines.length, 400);
  assert.equal(paged.totalMatches, 650);
  assert.equal(paged.hasMore, true);
});

test('validateBranchName and canDeleteBranch enforce official safety constraints', () => {
  const branches = createDemoBranches();

  assert.equal(validateBranchName('', branches).ok, false);
  assert.equal(validateBranchName('has space', branches).ok, false);
  assert.equal(validateBranchName('a'.repeat(31), branches).ok, false);
  assert.equal(validateBranchName('MAIN', branches).ok, false);

  const ok = validateBranchName('release-v4', branches);
  assert.equal(ok.ok, true);
  assert.equal(ok.value, 'release-v4');

  assert.equal(canDeleteBranch({branch: 'main', activeWorld: true, activeSim: false}).ok, false);
  assert.equal(canDeleteBranch({branch: 'sim-test', activeWorld: false, activeSim: true}).ok, false);
  assert.equal(canDeleteBranch({branch: 'backup-v3', activeWorld: false, activeSim: false}).ok, true);
});

test('demo branches and demo branch code provide JS and WASM samples', () => {
  const branches = createDemoBranches();
  assert.equal(branches.length, 3);
  assert.equal(branches[0].branch, 'main');
  assert.equal(branches[0].activeWorld, true);

  const code = createDemoBranchCode('main');
  assert.ok(code.jsCount >= 3);
  assert.equal(code.wasmCount, 1);
  assert.equal(code.modules[0].name, 'main');
});
