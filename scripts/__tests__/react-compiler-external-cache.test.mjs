import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

function compileWithReactCompiler(relPath) {
  const babel = require('@babel/core');
  const reactCompiler = require('babel-plugin-react-compiler');
  const absPath = path.join(REPO_ROOT, relPath);
  const code = fs.readFileSync(absPath, 'utf8');
  const result = babel.transformSync(code, {
    filename: absPath,
    presets: [],
    plugins: [
      [reactCompiler, {target: '19'}],
      ['@babel/plugin-syntax-typescript', {isTSX: relPath.endsWith('.tsx')}],
    ],
    babelrc: false,
    configFile: false,
  });
  assert.ok(result && typeof result.code === 'string', `Failed to compile ${relPath}`);
  return result.code;
}

test('React Compiler output for server-capabilities.ts uses useSyncExternalStore without freezing cache reads', () => {
  const compiled = compileWithReactCompiler('src/utils/server-capabilities.ts');
  const hookStart = compiled.indexOf('export function useServerCapabilities(');
  assert.ok(hookStart >= 0, 'useServerCapabilities must exist in compiled output');
  const hookEnd = compiled.indexOf('export function useServerMapTileBaseUrl(', hookStart);
  assert.ok(hookEnd > hookStart, 'useServerMapTileBaseUrl delimiter must exist');
  const hookBody = compiled.slice(hookStart, hookEnd);

  assert.match(hookBody, /useSyncExternalStore\(\s*subscribeServerCapabilities/);
  assert.doesNotMatch(hookBody, /getCachedServerMapTileBaseUrl\s*\(/);
  assert.doesNotMatch(hookBody, /getCachedServerMapScope\s*\(/);
  assert.match(hookBody, /hydrateServerCapabilitiesCache\s*\(/);
});

test('React Compiler output for RoomTerrainThumb.tsx keeps tileSyncKey in memo guard for tile snapshot reads', () => {
  const compiled = compileWithReactCompiler('src/components/RoomTerrainThumb.tsx');
  assert.doesNotMatch(compiled, /\bvoid\s+tileSyncKey\s*;/);
  assert.match(compiled, /useSyncExternalStore\(\s*subscribeMapTileCache/);

  const lines = compiled.split('\n');
  const callIdx = lines.findIndex(line =>
    line.includes('getMapTileSnapshotForSyncKey(tileSyncKey,'),
  );
  assert.ok(callIdx >= 0, 'compiled output must pass tileSyncKey directly to getMapTileSnapshotForSyncKey');

  const guardSlice = lines.slice(Math.max(0, callIdx - 4), callIdx).join('\n');
  assert.match(
    guardSlice,
    /if\s*\([^)]*tileSyncKey[^)]*\)/,
    'React Compiler memo cache condition must depend on tileSyncKey',
  );
});
