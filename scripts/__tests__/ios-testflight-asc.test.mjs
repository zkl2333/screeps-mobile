import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_APP_JSON_PATH,
  DEFAULT_ICON_PATH,
  normalizePemPrivateKey,
  createAscJwt,
  readIosAppConfig,
  inspectPngOpaque,
  computeNextBuildNumber,
  selectExternalBetaGroup,
  buildExportOptionsPlist,
  ascRequestRaw,
} from '../ios-testflight-asc.mjs';

function makePngChunk(type, data = Buffer.alloc(0)) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4); // CRC not needed by header/chunk-type inspection
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makeSyntheticPng({width = 1024, height = 1024, colorType = 2, includeTrns = false} = {}) {
  const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = colorType;
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace

  const chunks = [magic, makePngChunk('IHDR', ihdrData)];
  if (includeTrns) {
    chunks.push(makePngChunk('tRNS', Buffer.from([0x00, 0xff])));
  }
  chunks.push(makePngChunk('IEND'));
  return Buffer.concat(chunks);
}

test('normalizePemPrivateKey handles raw PEM, CRLF PEM, Base64 PEM, and rejects invalid keys', () => {
  const {privateKey} = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'});
  const rawPem = privateKey.export({type: 'pkcs8', format: 'pem'}).toString();

  // Raw PEM
  assert.equal(normalizePemPrivateKey(rawPem), `${rawPem.trim()}\n`);

  // CRLF PEM with outer whitespace
  const crlfPem = `  \r\n${rawPem.replace(/\n/g, '\r\n')}\r\n  `;
  assert.equal(normalizePemPrivateKey(crlfPem), `${rawPem.trim()}\n`);

  // Base64-encoded PEM with line wraps
  const b64 = Buffer.from(rawPem, 'utf8').toString('base64');
  const wrappedB64 = `${b64.slice(0, 40)}\n${b64.slice(40, 80)}\r\n${b64.slice(80)}`;
  assert.equal(normalizePemPrivateKey(wrappedB64), `${rawPem.trim()}\n`);

  // Invalid inputs
  assert.throws(() => normalizePemPrivateKey(''), /empty/);
  assert.throws(() => normalizePemPrivateKey('   \n  '), /empty/);
  assert.throws(() => normalizePemPrivateKey(null), /non-empty string/);
  assert.throws(() => normalizePemPrivateKey('not-a-valid-key!@#'), /Invalid ASC \.p8/);
  assert.throws(
    () => normalizePemPrivateKey(Buffer.from('hello world', 'utf8').toString('base64')),
    /BEGIN PRIVATE KEY/,
  );
  assert.throws(
    () => normalizePemPrivateKey('-----BEGIN PRIVATE KEY-----\nabc123'),
    /END PRIVATE KEY/,
  );
});

test('createAscJwt signs a valid ES256 JWT verifiable with the matching P-256 public key', () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'});
  const privateKeyPem = privateKey.export({type: 'pkcs8', format: 'pem'}).toString();
  const nowSeconds = 1770000000;

  const jwt = createAscJwt({
    keyId: 'KEY1234567',
    issuerId: '11111111-2222-3333-4444-555555555555',
    privateKeyPem,
    nowSeconds,
  });

  const parts = jwt.split('.');
  assert.equal(parts.length, 3);

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));

  assert.deepEqual(header, {
    alg: 'ES256',
    kid: 'KEY1234567',
    typ: 'JWT',
  });
  assert.deepEqual(payload, {
    iss: '11111111-2222-3333-4444-555555555555',
    iat: nowSeconds - 30,
    exp: nowSeconds + 900,
    aud: 'appstoreconnect-v1',
  });

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = Buffer.from(signatureB64, 'base64url');
  assert.equal(signature.length, 64);

  const verified = crypto.verify(
    'sha256',
    signingInput,
    {key: publicKey, dsaEncoding: 'ieee-p1363'},
    signature,
  );
  assert.equal(verified, true);

  // Also works when given Base64-encoded PEM
  const b64Pem = Buffer.from(privateKeyPem, 'utf8').toString('base64');
  const jwtFromB64 = createAscJwt({
    keyId: 'KEY1234567',
    issuerId: '11111111-2222-3333-4444-555555555555',
    privateKeyPem: b64Pem,
    nowSeconds,
  });
  const [h2, p2, s2] = jwtFromB64.split('.');
  assert.equal(
    crypto.verify(
      'sha256',
      Buffer.from(`${h2}.${p2}`, 'utf8'),
      {key: publicKey, dsaEncoding: 'ieee-p1363'},
      Buffer.from(s2, 'base64url'),
    ),
    true,
  );
});

test('readIosAppConfig reads repository app.json, handles versionOverride, and rejects invalid configs', () => {
  const repoConfig = readIosAppConfig(DEFAULT_APP_JSON_PATH);
  assert.equal(repoConfig.scheme, 'Terminal');
  assert.equal(repoConfig.bundleId, 'com.zkl2333.screepsclient');
  assert.match(repoConfig.marketingVersion, /^\d+\.\d+\.\d+$/);
  assert.ok(Number.isInteger(repoConfig.floorBuildNumber) && repoConfig.floorBuildNumber >= 1);

  const overridden = readIosAppConfig(DEFAULT_APP_JSON_PATH, '0.2.5');
  assert.equal(overridden.marketingVersion, '0.2.5');

  for (const invalidVersion of ['v0.2.0', '0.2', '01.2.3', '0.2.0-beta.1', 'abc']) {
    assert.throws(
      () => readIosAppConfig(DEFAULT_APP_JSON_PATH, invalidVersion),
      /Invalid version override/,
    );
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-asc-config-'));
  try {
    const customPath = path.join(tempDir, 'custom-app.json');
    fs.writeFileSync(
      customPath,
      JSON.stringify({
        expo: {
          name: 'Screeps Mobile!',
          version: '1.3.0',
          ios: {
            bundleIdentifier: 'com.example.screeps',
          },
        },
      }),
      'utf8',
    );
    const parsedCustom = readIosAppConfig(customPath);
    assert.deepEqual(parsedCustom, {
      appName: 'Screeps Mobile!',
      scheme: 'ScreepsMobile',
      bundleId: 'com.example.screeps',
      marketingVersion: '1.3.0',
      floorBuildNumber: 0,
    });

    const missingBundlePath = path.join(tempDir, 'missing-bundle.json');
    fs.writeFileSync(
      missingBundlePath,
      JSON.stringify({
        expo: {
          name: 'Terminal',
          version: '0.1.0',
          ios: {},
        },
      }),
      'utf8',
    );
    assert.throws(() => readIosAppConfig(missingBundlePath), /bundleIdentifier/);
  } finally {
    fs.rmSync(tempDir, {recursive: true, force: true});
  }
});

test('inspectPngOpaque detects dimensions, alpha color types, tRNS chunks, invalid PNGs, and validates repo icon', () => {
  const rgbPng = makeSyntheticPng({width: 1024, height: 1024, colorType: 2, includeTrns: false});
  assert.deepEqual(inspectPngOpaque(rgbPng), {
    width: 1024,
    height: 1024,
    colorType: 2,
    hasAlpha: false,
    hasTrnsChunk: false,
  });

  const rgbaPng = makeSyntheticPng({width: 1024, height: 1024, colorType: 6, includeTrns: false});
  assert.deepEqual(inspectPngOpaque(rgbaPng), {
    width: 1024,
    height: 1024,
    colorType: 6,
    hasAlpha: true,
    hasTrnsChunk: false,
  });

  const grayAlphaPng = makeSyntheticPng({width: 512, height: 512, colorType: 4, includeTrns: false});
  assert.equal(inspectPngOpaque(grayAlphaPng).hasAlpha, true);

  const trnsPng = makeSyntheticPng({width: 1024, height: 1024, colorType: 3, includeTrns: true});
  assert.deepEqual(inspectPngOpaque(trnsPng), {
    width: 1024,
    height: 1024,
    colorType: 3,
    hasAlpha: false,
    hasTrnsChunk: true,
  });

  assert.throws(() => inspectPngOpaque(Buffer.from('not a png file at all')), /Invalid PNG/);
  assert.throws(() => inspectPngOpaque(Buffer.alloc(10)), /Invalid PNG/);

  // Real repository icon check
  const repoIconBuf = fs.readFileSync(DEFAULT_ICON_PATH);
  const repoIconInfo = inspectPngOpaque(repoIconBuf);
  assert.equal(repoIconInfo.width, 1024);
  assert.equal(repoIconInfo.height, 1024);
  assert.equal(repoIconInfo.hasAlpha, false);
  assert.equal(repoIconInfo.hasTrnsChunk, false);
});

test('computeNextBuildNumber computes first build, sequential increments, floor overrides, and ignores non-numeric entries', () => {
  // First release with no existing builds
  assert.equal(computeNextBuildNumber([], 1), 1);
  assert.equal(computeNextBuildNumber([], 0), 1);
  assert.equal(computeNextBuildNumber([], 5), 5);

  // Existing build 1 -> 2
  assert.equal(computeNextBuildNumber([{attributes: {version: '1'}}], 1), 2);

  // Existing build 5, floor 1 -> 6
  assert.equal(computeNextBuildNumber([{attributes: {version: '5'}}], 1), 6);

  // Existing build 2, floor 10 -> 10
  assert.equal(computeNextBuildNumber([{attributes: {version: '2'}}], 10), 10);

  // Unordered + non-numeric values mixed
  const messyBuilds = [
    {attributes: {version: 'abc'}},
    {attributes: {version: '3'}},
    {attributes: {version: '12'}},
    {attributes: {version: '4.5'}},
    {attributes: {}},
    {attributes: {version: ' 7 '}},
  ];
  assert.equal(computeNextBuildNumber(messyBuilds, 1), 13);
});

test('selectExternalBetaGroup filters internal groups, prefers 外部测试, falls back, or throws on missing requested group', () => {
  const groups = [
    {id: 'g-int', attributes: {name: '内部开发', isInternalGroup: true}},
    {id: 'g-beta', attributes: {name: 'Public Beta', isInternalGroup: false}},
    {id: 'g-ext', attributes: {name: '外部测试', isInternalGroup: false}},
  ];

  // Unspecified prefers '外部测试'
  assert.equal(selectExternalBetaGroup(groups)?.id, 'g-ext');

  // Explicit match
  assert.equal(selectExternalBetaGroup(groups, 'Public Beta')?.id, 'g-beta');

  // Falls back to first external group when '外部测试' is absent
  const noDefaultNameGroups = [
    {id: 'g-int', attributes: {name: 'Internal', isInternalGroup: true}},
    {id: 'g-first', attributes: {name: 'Early Testers', isInternalGroup: false}},
    {id: 'g-second', attributes: {name: 'Community', isInternalGroup: false}},
  ];
  assert.equal(selectExternalBetaGroup(noDefaultNameGroups)?.id, 'g-first');

  // Returns null when no external groups exist and none requested
  assert.equal(
    selectExternalBetaGroup([{id: 'g-int', attributes: {name: 'Internal', isInternalGroup: true}}]),
    null,
  );
  assert.equal(selectExternalBetaGroup([]), null);

  // Throws listing available external groups when requested name is missing (and ignores internal group names)
  assert.throws(
    () => selectExternalBetaGroup(groups, '不存在的组'),
    /不存在的组.*Public Beta.*外部测试/,
  );
  assert.throws(
    () => selectExternalBetaGroup(groups, '内部开发'),
    /内部开发/,
  );
});

test('buildExportOptionsPlist outputs Apple Cloud Signing upload plist with XML escaping', () => {
  const plist = buildExportOptionsPlist({teamId: 'FF626RNCT6'});
  assert.match(plist, /<key>method<\/key>\s*<string>app-store-connect<\/string>/);
  assert.match(plist, /<key>destination<\/key>\s*<string>upload<\/string>/);
  assert.match(plist, /<key>signingStyle<\/key>\s*<string>automatic<\/string>/);
  assert.match(plist, /<key>teamID<\/key>\s*<string>FF626RNCT6<\/string>/);
  assert.match(plist, /<key>uploadSymbols<\/key>\s*<true\/>/);
  assert.match(plist, /<key>manageAppVersionAndBuildNumber<\/key>\s*<false\/>/);

  const customPlist = buildExportOptionsPlist({
    teamId: 'A&B<C>"D\'',
    uploadSymbols: false,
    manageAppVersionAndBuildNumber: true,
  });
  assert.match(customPlist, /<string>A&amp;B&lt;C&gt;&quot;D&apos;<\/string>/);
  assert.match(customPlist, /<key>uploadSymbols<\/key>\s*<false\/>/);
  assert.match(customPlist, /<key>manageAppVersionAndBuildNumber<\/key>\s*<true\/>/);
});

test('ascRequestRaw retries GET on transient 503, does not retry POST on 500, and honors allowedStatuses', async () => {
  let getCalls = 0;
  const mockGetFetch = async () => {
    getCalls += 1;
    if (getCalls === 1) {
      return new Response(JSON.stringify({errors: [{title: 'Temp Unavailable'}]}), {status: 503});
    }
    return new Response(JSON.stringify({data: [{id: 'app-1'}]}), {status: 200});
  };
  const getResult = await ascRequestRaw({
    method: 'GET',
    apiPath: '/apps',
    token: 'dummy-token',
    fetchImpl: mockGetFetch,
    sleepImpl: async () => {},
  });
  assert.equal(getCalls, 2);
  assert.equal(getResult.status, 200);
  assert.deepEqual(getResult.data, {data: [{id: 'app-1'}]});

  let postCalls = 0;
  const mockPostFailFetch = async () => {
    postCalls += 1;
    return new Response(JSON.stringify({errors: [{title: 'Server Error'}]}), {status: 500});
  };
  await assert.rejects(
    () =>
      ascRequestRaw({
        method: 'POST',
        apiPath: '/betaAppReviewSubmissions',
        token: 'dummy-token',
        body: {data: {}},
        fetchImpl: mockPostFailFetch,
        sleepImpl: async () => {},
      }),
    /HTTP 500/,
  );
  assert.equal(postCalls, 1);

  const conflictResult = await ascRequestRaw({
    method: 'POST',
    apiPath: '/betaGroups/g1/relationships/builds',
    token: 'dummy-token',
    body: {data: []},
    allowedStatuses: [409],
    fetchImpl: async () => new Response(JSON.stringify({errors: [{code: 'CONFLICT'}]}), {status: 409}),
    sleepImpl: async () => {},
  });
  assert.equal(conflictResult.status, 409);
});
