import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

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
  decryptMatchPayload,
  ensureAppStoreProfile,
  patchPbxprojManualSigning,
  upsertBetaBuildLocalization,
  ascRequestRaw,
} from '../ios-testflight-asc.mjs';

const SCRIPT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'ios-testflight-asc.mjs',
);

function encryptMatchV2(plainBuffer, password, {base64Wrap = false} = {}) {
  const prefix = Buffer.from('match_encrypted_v2__', 'ascii');
  const salt = crypto.randomBytes(8);
  const derived = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, 10000, 68, 'sha256');
  const key = derived.subarray(0, 32);
  const iv = derived.subarray(32, 44);
  const aad = derived.subarray(44, 68);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const rawBlob = Buffer.concat([prefix, salt, authTag, ciphertext]);
  if (!base64Wrap) {
    return rawBlob;
  }
  const b64 = rawBlob.toString('base64');
  const wrapped = b64.match(/.{1,60}/g)?.join('\n') ?? b64;
  return Buffer.from(`${wrapped}\n`, 'ascii');
}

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

test('buildExportOptionsPlist supports manual signing mode, defaults, XML escaping, and rejects invalid arguments', () => {
  const manualPlist = buildExportOptionsPlist({
    teamId: 'FF626RNCT6',
    signingStyle: 'manual',
    bundleId: 'com.zkl2333.screepsclient',
    profileName: 'match AppStore com.zkl2333.screepsclient',
  });
  assert.match(manualPlist, /<key>destination<\/key>\s*<string>export<\/string>/);
  assert.match(manualPlist, /<key>method<\/key>\s*<string>app-store-connect<\/string>/);
  assert.match(manualPlist, /<key>signingStyle<\/key>\s*<string>manual<\/string>/);
  assert.match(
    manualPlist,
    /<key>signingCertificate<\/key>\s*<string>Apple Distribution<\/string>/,
  );
  assert.match(manualPlist, /<key>stripSwiftSymbols<\/key>\s*<true\/>/);
  assert.match(manualPlist, /<key>uploadSymbols<\/key>\s*<true\/>/);
  assert.match(manualPlist, /<key>manageAppVersionAndBuildNumber<\/key>\s*<false\/>/);
  assert.match(manualPlist, /<key>teamID<\/key>\s*<string>FF626RNCT6<\/string>/);
  assert.match(
    manualPlist,
    /<key>provisioningProfiles<\/key>\s*<dict>\s*<key>com\.zkl2333\.screepsclient<\/key>\s*<string>match AppStore com\.zkl2333\.screepsclient<\/string>\s*<\/dict>/,
  );

  const escapedManualPlist = buildExportOptionsPlist({
    teamId: 'FF626RNCT6',
    signingStyle: 'manual',
    destination: 'upload',
    bundleId: 'com.example.app&test',
    profileName: 'Profile <"1"> \'ok\'',
    signingCertificate: 'Apple Distribution: Org & Co',
    stripSwiftSymbols: false,
    uploadSymbols: false,
    manageAppVersionAndBuildNumber: true,
  });
  assert.match(escapedManualPlist, /<key>destination<\/key>\s*<string>upload<\/string>/);
  assert.match(escapedManualPlist, /<key>com\.example\.app&amp;test<\/key>/);
  assert.match(
    escapedManualPlist,
    /<string>Profile &lt;&quot;1&quot;&gt; &apos;ok&apos;<\/string>/,
  );
  assert.match(
    escapedManualPlist,
    /<string>Apple Distribution: Org &amp; Co<\/string>/,
  );
  assert.match(escapedManualPlist, /<key>stripSwiftSymbols<\/key>\s*<false\/>/);
  assert.match(escapedManualPlist, /<key>uploadSymbols<\/key>\s*<false\/>/);
  assert.match(escapedManualPlist, /<key>manageAppVersionAndBuildNumber<\/key>\s*<true\/>/);

  assert.throws(
    () =>
      buildExportOptionsPlist({
        teamId: 'FF626RNCT6',
        signingStyle: 'manual',
        profileName: 'match AppStore com.example',
      }),
    /bundleId/,
  );
  assert.throws(
    () =>
      buildExportOptionsPlist({
        teamId: 'FF626RNCT6',
        signingStyle: 'manual',
        bundleId: 'com.example',
      }),
    /profileName/,
  );
  assert.throws(
    () =>
      buildExportOptionsPlist({
        teamId: 'FF626RNCT6',
        signingStyle: 'hybrid',
      }),
    /Invalid signingStyle/,
  );
});

test('decryptMatchPayload decrypts raw and Base64-wrapped Match v2 payloads, validates magic bytes, and never leaks passwords', () => {
  const secretPass = ' s3cr3t match pass! ';
  const fakeDerCert = Buffer.concat([Buffer.from([0x30, 0x82, 0x01, 0x22]), crypto.randomBytes(120)]);
  const fakePemCert = Buffer.from(
    `-----BEGIN CERTIFICATE-----\n${'A'.repeat(80)}\n-----END CERTIFICATE-----\n`,
    'ascii',
  );
  const fakeProvision = Buffer.from(
    'DERHEADER<?xml version="1.0"?><plist><dict><key>UUID</key><string>1111-2222</string></dict></plist>',
    'utf8',
  );

  // Raw binary Match v2 (.cer) with leading/trailing CRLF on password stripped only
  const encDerRaw = encryptMatchV2(fakeDerCert, secretPass, {base64Wrap: false});
  const decDer = decryptMatchPayload(encDerRaw, `\r\n${secretPass}\r\n`, '.cer');
  assert.deepEqual(decDer, fakeDerCert);

  // Base64-wrapped Match v2 (.p12) with DER payload
  const encP12B64 = encryptMatchV2(fakeDerCert, secretPass, {base64Wrap: true});
  const decP12 = decryptMatchPayload(encP12B64, `${secretPass}\n`, '.p12');
  assert.deepEqual(decP12, fakeDerCert);

  // PEM payload accepted for .cer
  const encPemB64 = encryptMatchV2(fakePemCert, secretPass, {base64Wrap: true});
  const decPem = decryptMatchPayload(encPemB64, secretPass, '.CER');
  assert.deepEqual(decPem, fakePemCert);

  // .mobileprovision payload
  const encProv = encryptMatchV2(fakeProvision, secretPass, {base64Wrap: true});
  const decProv = decryptMatchPayload(encProv, secretPass, '.mobileprovision');
  assert.deepEqual(decProv, fakeProvision);

  // Wrong password fails and does not echo password
  const wrongPassword = 'TOP_SECRET_WRONG_PASSWORD_999';
  assert.throws(
    () => decryptMatchPayload(encP12B64, wrongPassword, '.p12'),
    error => {
      assert.match(error.message, /Failed to decrypt Match v2 payload/);
      assert.equal(error.message.includes(wrongPassword), false);
      return true;
    },
  );

  // Tampered auth tag fails
  const tampered = Buffer.from(encDerRaw);
  tampered[30] ^= 0xff;
  assert.throws(() => decryptMatchPayload(tampered, secretPass, '.cer'), /Failed to decrypt/);

  // Invalid magic for .p12 (too short or wrong leading byte)
  const badP12 = encryptMatchV2(Buffer.from('not-a-p12-payload-at-all'), secretPass, {
    base64Wrap: true,
  });
  assert.throws(() => decryptMatchPayload(badP12, secretPass, '.p12'), /failed \.p12 validation/);

  // Invalid magic for .mobileprovision
  const badProv = encryptMatchV2(Buffer.from('<?xml version="1.0"?><plist/>'), secretPass);
  assert.throws(
    () => decryptMatchPayload(badProv, secretPass, '.mobileprovision'),
    /failed \.mobileprovision validation/,
  );

  // Empty password or invalid header
  assert.throws(() => decryptMatchPayload(encDerRaw, '\r\n\n', '.cer'), /empty/);
  assert.throws(() => decryptMatchPayload(Buffer.from('not-base64!!!'), secretPass), /Invalid Match v2/);
  assert.throws(
    () => decryptMatchPayload(Buffer.from('match_encrypted_v2__short'), secretPass),
    /at least 45 bytes/,
  );
});

test('decrypt-match CLI reads password from env, writes 0600 output, and rejects --password flag', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-match-cli-'));
  try {
    const fakeP12 = Buffer.concat([Buffer.from([0x30, 0x82, 0x02, 0x00]), crypto.randomBytes(128)]);
    const password = 'cli-match-password-42';
    const inputPath = path.join(tempDir, '7YGJB8CG56.p12');
    const outputPath = path.join(tempDir, 'private', '7YGJB8CG56.p12');
    fs.writeFileSync(inputPath, encryptMatchV2(fakeP12, password, {base64Wrap: true}));

    const stdout = execFileSync(
      process.execPath,
      [
        SCRIPT_PATH,
        'decrypt-match',
        '--input',
        inputPath,
        '--output',
        outputPath,
        '--env-var',
        'TEST_MATCH_PW',
      ],
      {
        env: {...process.env, TEST_MATCH_PW: `${password}\n`},
        encoding: 'utf8',
      },
    );
    assert.equal(stdout.trim(), outputPath);
    assert.deepEqual(fs.readFileSync(outputPath), fakeP12);
    const stat = fs.statSync(outputPath);
    assert.equal(stat.mode & 0o777, 0o600);

    // Reject plaintext --password CLI flag
    assert.throws(() => {
      execFileSync(
        process.execPath,
        [
          SCRIPT_PATH,
          'decrypt-match',
          '--input',
          inputPath,
          '--output',
          outputPath,
          '--password',
          password,
        ],
        {encoding: 'utf8', stdio: 'pipe'},
      );
    });
  } finally {
    fs.rmSync(tempDir, {recursive: true, force: true});
  }
});

test('ensureAppStoreProfile reuses active non-expired matching profile (inline certificates)', async () => {
  const requests = [];
  const profileContentB64 = Buffer.from('<plist><key>UUID</key><string>ABC</string></plist>').toString(
    'base64',
  );
  const fetchImpl = async (url, init) => {
    requests.push({method: init.method, url});
    if (url.includes('/bundleIds?')) {
      return new Response(
        JSON.stringify({
          data: [
            {id: 'bid-other', attributes: {identifier: 'com.zkl2333.other'}},
            {id: 'bid-main', attributes: {identifier: 'com.zkl2333.screepsclient'}},
          ],
        }),
        {status: 200},
      );
    }
    if (url.includes('/bundleIds/bid-main/profiles')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'prof-valid',
              attributes: {
                name: 'match AppStore com.zkl2333.screepsclient',
                profileType: 'IOS_APP_STORE',
                profileState: 'ACTIVE',
                expirationDate: '2027-06-01T00:00:00.000+00:00',
                profileContent: profileContentB64,
              },
              relationships: {
                certificates: {
                  data: [{type: 'certificates', id: '7YGJB8CG56'}],
                },
              },
            },
          ],
        }),
        {status: 200},
      );
    }
    throw new Error(`Unexpected request: ${init.method} ${url}`);
  };

  const result = await ensureAppStoreProfile({
    bundleId: 'com.zkl2333.screepsclient',
    certId: '7YGJB8CG56',
    token: 'jwt-token',
    nowMs: Date.parse('2026-12-10T00:00:00Z'),
    fetchImpl,
    sleepImpl: async () => {},
  });

  assert.deepEqual(result, {
    profileId: 'prof-valid',
    name: 'match AppStore com.zkl2333.screepsclient',
    bundleId: 'com.zkl2333.screepsclient',
    profileContentBase64: profileContentB64,
    created: false,
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url.includes('include='), false);
  assert.ok(requests[1].url.endsWith('/bundleIds/bid-main/profiles?limit=50'));
});

test('ensureAppStoreProfile falls back to /profiles/{id}/certificates and /profiles/{id} when omitted inline', async () => {
  const calls = [];
  const profileContentB64 = Buffer.from('fetched-profile-bytes').toString('base64');
  const fetchImpl = async (url, init) => {
    calls.push(`${init.method} ${url}`);
    if (url.includes('/bundleIds?')) {
      return new Response(
        JSON.stringify({
          data: [{id: 'bid-1', attributes: {identifier: 'com.zkl2333.screepsclient'}}],
        }),
        {status: 200},
      );
    }
    if (url.includes('/bundleIds/bid-1/profiles')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'prof-no-inline',
              attributes: {
                name: 'Existing AppStore Profile',
                profileType: 'IOS_APP_STORE',
                profileState: 'ACTIVE',
                expirationDate: '2028-01-01T00:00:00Z',
              },
              relationships: {
                certificates: {links: {related: '/v1/profiles/prof-no-inline/certificates'}},
              },
            },
          ],
        }),
        {status: 200},
      );
    }
    if (url.includes('/profiles/prof-no-inline/certificates')) {
      return new Response(
        JSON.stringify({data: [{id: '7YGJB8CG56', type: 'certificates'}]}),
        {status: 200},
      );
    }
    if (url.endsWith('/profiles/prof-no-inline')) {
      return new Response(
        JSON.stringify({
          data: {
            id: 'prof-no-inline',
            attributes: {
              name: 'Existing AppStore Profile',
              profileContent: profileContentB64,
            },
          },
        }),
        {status: 200},
      );
    }
    throw new Error(`Unexpected call: ${init.method} ${url}`);
  };

  const result = await ensureAppStoreProfile({
    bundleId: 'com.zkl2333.screepsclient',
    certId: '7YGJB8CG56',
    token: 'jwt-token',
    nowMs: Date.parse('2026-12-10T00:00:00Z'),
    fetchImpl,
    sleepImpl: async () => {},
  });

  assert.equal(result.created, false);
  assert.equal(result.profileId, 'prof-no-inline');
  assert.equal(result.name, 'Existing AppStore Profile');
  assert.equal(result.profileContentBase64, profileContentB64);
  assert.equal(calls.length, 4);
  assert.ok(calls[1].endsWith('/bundleIds/bid-1/profiles?limit=50'));
});

test('ensureAppStoreProfile deletes stale/conflicting same-name profiles and creates a fresh IOS_APP_STORE profile', async () => {
  const deletedIds = [];
  let createdPayload = null;
  const freshContentB64 = Buffer.from('fresh-profile-content').toString('base64');

  const fetchImpl = async (url, init) => {
    if (init.method === 'GET' && url.includes('/bundleIds?')) {
      return new Response(
        JSON.stringify({
          data: [{id: 'bid-main', attributes: {identifier: 'com.zkl2333.screepsclient'}}],
        }),
        {status: 200},
      );
    }
    if (init.method === 'GET' && url.includes('/bundleIds/bid-main/profiles')) {
      return new Response(
        JSON.stringify({
          data: [
            // Wrong profileType
            {
              id: 'prof-dev',
              attributes: {
                name: 'Dev Profile',
                profileType: 'IOS_APP_DEVELOPMENT',
                profileState: 'ACTIVE',
                expirationDate: '2028-01-01T00:00:00Z',
              },
              relationships: {certificates: {data: [{id: '7YGJB8CG56'}]}},
            },
            // Expired same-name profile
            {
              id: 'prof-expired',
              attributes: {
                name: 'match AppStore com.zkl2333.screepsclient',
                profileType: 'IOS_APP_STORE',
                profileState: 'ACTIVE',
                expirationDate: '2026-01-01T00:00:00Z',
              },
              relationships: {certificates: {data: [{id: '7YGJB8CG56'}]}},
            },
            // Wrong certificate same-name profile
            {
              id: 'prof-wrong-cert',
              attributes: {
                name: 'match AppStore com.zkl2333.screepsclient',
                profileType: 'IOS_APP_STORE',
                profileState: 'ACTIVE',
                expirationDate: '2028-01-01T00:00:00Z',
              },
              relationships: {certificates: {data: [{id: 'OTHERCERT1'}]}},
            },
            // Invalid state
            {
              id: 'prof-invalid',
              attributes: {
                name: 'Other Invalid',
                profileType: 'IOS_APP_STORE',
                profileState: 'INVALID',
                expirationDate: '2028-01-01T00:00:00Z',
              },
              relationships: {certificates: {data: [{id: '7YGJB8CG56'}]}},
            },
          ],
        }),
        {status: 200},
      );
    }
    if (init.method === 'GET' && url.includes('/profiles?')) {
      return new Response(
        JSON.stringify({
          data: [
            // Duplicate of prof-expired + an orphaned same-name profile from elsewhere
            {
              id: 'prof-expired',
              attributes: {name: 'match AppStore com.zkl2333.screepsclient'},
            },
            {
              id: 'prof-orphan',
              attributes: {name: 'match AppStore com.zkl2333.screepsclient'},
            },
            {
              id: 'prof-partial-name',
              attributes: {name: 'match AppStore com.zkl2333.screepsclient extra'},
            },
          ],
        }),
        {status: 200},
      );
    }
    if (init.method === 'DELETE' && url.includes('/profiles/')) {
      const id = url.split('/profiles/')[1];
      deletedIds.push(id);
      return new Response(null, {status: id === 'prof-orphan' ? 404 : 204});
    }
    if (init.method === 'POST' && url.endsWith('/profiles')) {
      createdPayload = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          data: {
            id: 'prof-new-123',
            attributes: {
              name: 'match AppStore com.zkl2333.screepsclient',
              profileContent: freshContentB64,
            },
          },
        }),
        {status: 201},
      );
    }
    throw new Error(`Unexpected call: ${init.method} ${url}`);
  };

  const result = await ensureAppStoreProfile({
    bundleId: 'com.zkl2333.screepsclient',
    certId: '7YGJB8CG56',
    token: 'jwt-token',
    nowMs: Date.parse('2026-12-10T00:00:00Z'),
    fetchImpl,
    sleepImpl: async () => {},
  });

  assert.deepEqual(result, {
    profileId: 'prof-new-123',
    name: 'match AppStore com.zkl2333.screepsclient',
    bundleId: 'com.zkl2333.screepsclient',
    profileContentBase64: freshContentB64,
    created: true,
  });
  assert.deepEqual(deletedIds.sort(), ['prof-expired', 'prof-orphan', 'prof-wrong-cert']);
  assert.deepEqual(createdPayload, {
    data: {
      type: 'profiles',
      attributes: {
        name: 'match AppStore com.zkl2333.screepsclient',
        profileType: 'IOS_APP_STORE',
      },
      relationships: {
        bundleId: {data: {type: 'bundleIds', id: 'bid-main'}},
        certificates: {data: [{type: 'certificates', id: '7YGJB8CG56'}]},
      },
    },
  });
});

test('ensureAppStoreProfile throws when bundleId is not registered in App Store Connect', async () => {
  await assert.rejects(
    () =>
      ensureAppStoreProfile({
        bundleId: 'com.zkl2333.missing',
        certId: '7YGJB8CG56',
        token: 'jwt-token',
        fetchImpl: async () => new Response(JSON.stringify({data: []}), {status: 200}),
        sleepImpl: async () => {},
      }),
    /No App Store Connect bundleId resource found/,
  );
});

test('patchPbxprojManualSigning patches only matching target buildSettings, preserves other targets, and is idempotent', () => {
  const samplePbxproj = `// !$*UTF8*$!
{
\tarchiveVersion = 1;
\tobjects = {
\t\t13B07F861A680F5B00A75B9A /* Terminal */ = {
\t\t\tisa = PBXProject;
\t\t\tattributes = {
\t\t\t\tTargetAttributes = {
\t\t\t\t\t13B07F861A680F5B00A75B9A = {
\t\t\t\t\t\tProvisioningStyle = Automatic;
\t\t\t\t\t};
\t\t\t\t};
\t\t\t};
\t\t};
\t\t13B07F941A680F5B00A75B9A /* Debug */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;
\t\t\t\tCODE_SIGN_ENTITLEMENTS = Terminal/Terminal.entitlements;
\t\t\t\tCODE_SIGN_IDENTITY = "iPhone Developer";
\t\t\t\t"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "iPhone Developer";
\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tDEVELOPMENT_TEAM = OLDTEAM123;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = com.zkl2333.screepsclient;
\t\t\t\tPROVISIONING_PROFILE = "old-uuid";
\t\t\t\tPROVISIONING_PROFILE_SPECIFIER = "Old Profile";
\t\t\t};
\t\t\tname = Debug;
\t\t};
\t\t13B07F951A680F5B00A75B9A /* Release */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = "com.zkl2333.screepsclient";
\t\t\t\tSWIFT_VERSION = 5.0;
\t\t\t};
\t\t\tname = Release;
\t\t};
\t\t999999991A680F5B00A75B9A /* OtherTarget */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tDEVELOPMENT_TEAM = OTHERTEAM;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = com.zkl2333.screepsclient.widget;
\t\t\t};
\t\t\tname = Release;
\t\t};
\t};
}
`;

  const patched = patchPbxprojManualSigning(samplePbxproj, {
    bundleId: 'com.zkl2333.screepsclient',
    teamId: 'FF626RNCT6',
    profileName: 'match AppStore com.zkl2333.screepsclient',
  });

  // ProvisioningStyle flipped to Manual
  assert.match(patched, /ProvisioningStyle = Manual;/);
  assert.doesNotMatch(patched, /ProvisioningStyle = Automatic;/);

  // Old signing keys removed in matched blocks while entitlements preserved
  assert.match(patched, /CODE_SIGN_ENTITLEMENTS = Terminal\/Terminal\.entitlements;/);
  assert.doesNotMatch(patched, /OLDTEAM123/);
  assert.doesNotMatch(patched, /Old Profile/);
  assert.doesNotMatch(patched, /old-uuid/);
  assert.doesNotMatch(patched, /iPhone Developer/);

  // Both Debug & Release blocks for main bundleId received exact manual signing keys
  assert.equal((patched.match(/CODE_SIGN_STYLE = Manual;/g) ?? []).length, 2);
  assert.equal((patched.match(/CODE_SIGN_IDENTITY = "Apple Distribution";/g) ?? []).length, 2);
  assert.equal(
    (patched.match(/"CODE_SIGN_IDENTITY\[sdk=iphoneos\*\]" = "Apple Distribution";/g) ?? []).length,
    2,
  );
  assert.equal((patched.match(/DEVELOPMENT_TEAM = FF626RNCT6;/g) ?? []).length, 2);
  assert.equal(
    (patched.match(/PROVISIONING_PROFILE_SPECIFIER = "match AppStore com\.zkl2333\.screepsclient";/g) ?? [])
      .length,
    2,
  );

  // Unmatched target block left completely untouched
  assert.match(
    patched,
    /CODE_SIGN_STYLE = Automatic;\n\t\t\t\tDEVELOPMENT_TEAM = OTHERTEAM;\n\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = com\.zkl2333\.screepsclient\.widget;/,
  );

  // Idempotent when applied twice
  const patchedTwice = patchPbxprojManualSigning(patched, {
    bundleId: 'com.zkl2333.screepsclient',
    teamId: 'FF626RNCT6',
    profileName: 'match AppStore com.zkl2333.screepsclient',
  });
  assert.equal(patchedTwice, patched);

  // Throws when no buildSettings block matches bundleId
  assert.throws(
    () =>
      patchPbxprojManualSigning(samplePbxproj, {
        bundleId: 'com.zkl2333.nonexistent',
        teamId: 'FF626RNCT6',
        profileName: 'match AppStore com.zkl2333.nonexistent',
      }),
    /No buildSettings block/,
  );
});

test('upsertBetaBuildLocalization writes zh-Hans and en-US independently, is idempotent, and handles pagination', async () => {
  // In-memory mock ASC betaBuildLocalizations store for build-99
  const store = new Map([
    [
      'loc-en-default',
      {
        id: 'loc-en-default',
        type: 'betaBuildLocalizations',
        attributes: {locale: 'en-US', whatsNew: 'Initial placeholder'},
      },
    ],
  ]);
  let createdSeq = 0;
  const requests = [];

  const fetchImpl = async (url, init) => {
    const method = init.method;
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({method, url, body});

    if (method === 'GET' && url.includes('/builds/build-99/betaBuildLocalizations')) {
      const items = Array.from(store.values());
      // Simulate 2-page pagination when >= 2 items exist
      if (!url.includes('page=2') && items.length >= 2) {
        return new Response(
          JSON.stringify({
            data: [items[0]],
            links: {next: `${url}&page=2`},
          }),
          {status: 200},
        );
      }
      if (url.includes('page=2')) {
        return new Response(
          JSON.stringify({
            data: items.slice(1),
            links: {},
          }),
          {status: 200},
        );
      }
      return new Response(JSON.stringify({data: items, links: {}}), {status: 200});
    }

    if (method === 'POST' && url.endsWith('/betaBuildLocalizations')) {
      createdSeq += 1;
      const id = `loc-created-${createdSeq}`;
      const record = {
        id,
        type: 'betaBuildLocalizations',
        attributes: {
          locale: body.data.attributes.locale,
          whatsNew: body.data.attributes.whatsNew,
        },
      };
      store.set(id, record);
      return new Response(JSON.stringify({data: record}), {status: 201});
    }

    if (method === 'PATCH' && url.includes('/betaBuildLocalizations/')) {
      const id = url.split('/betaBuildLocalizations/')[1];
      const existing = store.get(id);
      if (!existing) {
        return new Response(JSON.stringify({errors: [{title: 'Not Found'}]}), {status: 404});
      }
      existing.attributes.whatsNew = body.data.attributes.whatsNew;
      return new Response(JSON.stringify({data: existing}), {status: 200});
    }

    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  // First pass: zh-Hans does not exist -> POST; en-US exists -> PATCH
  const zhFirst = await upsertBetaBuildLocalization({
    buildId: 'build-99',
    locale: 'zh-Hans',
    notes: '• 中文更新说明',
    token: 'jwt-token',
    fetchImpl,
    sleepImpl: async () => {},
  });
  assert.deepEqual(zhFirst, {
    action: 'created',
    localizationId: 'loc-created-1',
    locale: 'zh-Hans',
  });

  const enFirst = await upsertBetaBuildLocalization({
    buildId: 'build-99',
    locale: 'en-US',
    notes: '• English release notes',
    token: 'jwt-token',
    fetchImpl,
    sleepImpl: async () => {},
  });
  assert.deepEqual(enFirst, {
    action: 'updated',
    localizationId: 'loc-en-default',
    locale: 'en-US',
  });

  // Both locales coexist independently with exact notes
  assert.equal(store.size, 2);
  assert.equal(store.get('loc-created-1')?.attributes.whatsNew, '• 中文更新说明');
  assert.equal(store.get('loc-en-default')?.attributes.whatsNew, '• English release notes');

  // Second pass (idempotency across paginated GET): both PATCH existing IDs, no extra POST
  const zhSecond = await upsertBetaBuildLocalization({
    buildId: 'build-99',
    locale: 'zh-Hans',
    notes: '• 更新后的中文说明',
    token: 'jwt-token',
    fetchImpl,
    sleepImpl: async () => {},
  });
  assert.deepEqual(zhSecond, {
    action: 'updated',
    localizationId: 'loc-created-1',
    locale: 'zh-Hans',
  });

  const enSecond = await upsertBetaBuildLocalization({
    buildId: 'build-99',
    locale: 'en-US',
    notes: '• Updated English notes',
    token: 'jwt-token',
    fetchImpl,
    sleepImpl: async () => {},
  });
  assert.deepEqual(enSecond, {
    action: 'updated',
    localizationId: 'loc-en-default',
    locale: 'en-US',
  });

  assert.equal(store.size, 2);
  assert.equal(store.get('loc-created-1')?.attributes.whatsNew, '• 更新后的中文说明');
  assert.equal(store.get('loc-en-default')?.attributes.whatsNew, '• Updated English notes');
  assert.equal(requests.filter(req => req.method === 'POST').length, 1);

  // Empty notes skips cleanly without making any HTTP request
  const requestCountBeforeSkip = requests.length;
  const skipped = await upsertBetaBuildLocalization({
    buildId: 'build-99',
    locale: 'en-US',
    notes: '   \n  ',
    token: 'jwt-token',
    fetchImpl,
    sleepImpl: async () => {},
  });
  assert.deepEqual(skipped, {
    action: 'skipped',
    localizationId: null,
    locale: 'en-US',
  });
  assert.equal(requests.length, requestCountBeforeSkip);
});
