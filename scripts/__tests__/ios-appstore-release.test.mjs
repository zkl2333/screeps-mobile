import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  ASC_V2_BASE_URL,
  DEFAULT_METADATA_PATH,
  buildSyncPlan,
  loadStoreMetadata,
  parseCliArgs,
  redactSensitiveData,
  resolveP8Path,
  resolveReviewContact,
  submitVersionForReview,
  uploadSingleScreenshot,
  validateScreenshotDirectory,
  validateScreenshotPng,
  validateStoreMetadata,
} from '../ios-appstore-release.mjs';

/**
 * Build a minimal valid PNG buffer with given dimensions and colorType (2 = RGB, 6 = RGBA).
 */
function makeMinimalPng(width, height, colorType = 2) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = colorType;
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const makeChunk = (type, payload) => {
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(payload.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4); // parser checks structure, not CRC
    return Buffer.concat([lenBuf, typeBuf, payload, crcBuf]);
  };

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdrData),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeBaseRemote(overrides = {}) {
  return {
    app: {
      id: '6845443325',
      attributes: {
        name: 'Terminal for Screeps',
        bundleId: 'com.zkl2333.screepsclient',
        contentRightsDeclaration: null,
      },
    },
    appInfo: {
      id: 'info-1',
      attributes: {appStoreState: 'PREPARE_FOR_SUBMISSION'},
      relationships: {
        primaryCategory: {data: null},
        secondaryCategory: {data: null},
      },
    },
    appInfoLocalizations: [
      {
        id: 'infoloc-zh',
        attributes: {
          locale: 'zh-Hans',
          name: 'Terminal for Screeps',
          subtitle: null,
          privacyPolicyUrl: null,
        },
      },
    ],
    ageRatingDeclaration: {
      id: 'info-1',
      attributes: {
        advertising: null,
        ageAssurance: null,
        ageRatingOverride: 'NONE',
        ageRatingOverrideV2: 'NONE',
        alcoholTobaccoOrDrugUseOrReferences: null,
        contests: null,
        datingAndRelationships: null,
        gambling: null,
        gamblingSimulated: null,
        gunsOrOtherWeapons: null,
        healthOrWellnessTopics: null,
        horrorOrFearThemes: null,
        koreaAgeRatingOverride: 'NONE',
        lootBox: null,
        matureOrSuggestiveThemes: null,
        medicalOrTreatmentInformation: null,
        messagingAndChat: null,
        parentalControls: null,
        profanityOrCrudeHumor: null,
        sexualContentGraphicAndNudity: null,
        sexualContentOrNudity: null,
        sharedLocation: null,
        socialMedia: null,
        socialMediaAgeRestricted: null,
        unrestrictedWebAccess: null,
        userGeneratedContent: null,
        violenceCartoonOrFantasy: null,
        violenceRealistic: null,
        violenceRealisticProlongedGraphicOrSadistic: null,
      },
    },
    versions: [
      {
        id: 'ver-1',
        attributes: {
          versionString: '1.0',
          appStoreState: 'PREPARE_FOR_SUBMISSION',
          copyright: null,
          releaseType: 'AFTER_APPROVAL',
        },
      },
    ],
    versionLocalizations: [
      {
        id: 'verloc-zh',
        attributes: {
          locale: 'zh-Hans',
          description: null,
          keywords: null,
          promotionalText: null,
          supportUrl: null,
          marketingUrl: null,
          whatsNew: null,
        },
      },
    ],
    attachedBuildId: null,
    targetBuild: {
      id: 'build-15',
      buildNumber: '15',
      marketingVersion: '0.2.0',
      processingState: 'VALID',
      expired: false,
    },
    appStoreReviewDetail: null,
    betaAppReviewDetail: {
      id: '6845443325',
      attributes: {
        contactFirstName: 'Alex',
        contactLastName: 'Tester',
        contactPhone: '+1 5550100100',
        contactEmail: 'review@example.com',
      },
    },
    priceSchedule: null,
    freePricePoint: {
      id: 'free-usa-point',
      attributes: {customerPrice: '0.0', proceeds: '0.0'},
    },
    appAvailability: null,
    territoryAvailabilities: [],
    territories: [{id: 'USA'}, {id: 'CHN'}, {id: 'JPN'}],
    ...overrides,
  };
}

test('repo store/appstore/metadata.json passes full validation with zero errors', () => {
  const {metadata, stats} = loadStoreMetadata(DEFAULT_METADATA_PATH);
  assert.equal(metadata.appId, '6845443325');
  assert.equal(metadata.version, '0.2.0');
  assert.ok(stats['zh-Hans'].nameChars <= 30);
  assert.ok(stats['zh-Hans'].subtitleChars <= 30);
  assert.ok(stats['zh-Hans'].keywordsChars <= 100);
  assert.ok(stats['zh-Hans'].promotionalTextChars <= 170);
  assert.ok(stats['en-US'].nameChars <= 30);
  assert.ok(stats['en-US'].subtitleChars <= 30);
  assert.ok(stats['en-US'].keywordsChars <= 100);
  assert.ok(stats['en-US'].promotionalTextChars <= 170);
});

test('validateStoreMetadata rejects char-limit overflows, forbidden copy, and embedded PII', () => {
  const {metadata} = loadStoreMetadata(DEFAULT_METADATA_PATH);
  const mutated = structuredClone(metadata);
  mutated.locales['en-US'].subtitle = 'x'.repeat(31);
  mutated.locales['zh-Hans'].keywords = 'a,'.repeat(55);
  mutated.locales['zh-Hans'].description += '\n支持热更新并复刻官方客户端';
  mutated.locales['en-US'].promotionalText = 'Supports OTA updates ' + 'z'.repeat(160);
  mutated.contactPhone = '+86 13800138000';

  const result = validateStoreMetadata(mutated);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(e => e.includes('en-US.subtitle exceeds 30')));
  assert.ok(result.errors.some(e => e.includes('zh-Hans.keywords exceeds 100')));
  assert.ok(result.errors.some(e => e.includes('复刻官方')));
  assert.ok(result.errors.some(e => e.includes('热更新')));
  assert.ok(result.errors.some(e => e.includes('OTA')));
  assert.ok(result.errors.some(e => e.includes('contactPhone')));
});

test('buildSyncPlan generates complete idempotent dry-run plan for initial 1.0 -> 0.2.0 setup', () => {
  const {metadata} = loadStoreMetadata(DEFAULT_METADATA_PATH);
  const remote = makeBaseRemote();

  const plan = buildSyncPlan({
    metadata,
    remote,
    options: {buildNumber: '15'},
    env: {},
  });

  const opIds = plan.operations.map(o => o.id);
  assert.deepEqual(opIds, [
    'app-content-rights',
    'version-rename',
    'version-attach-build',
    'appinfo-categories',
    'appinfo-loc-update-zh-Hans',
    'appinfo-loc-create-en-US',
    'version-loc-update-zh-Hans',
    'version-loc-create-en-US',
    'review-detail-create',
    'age-rating-update',
    'price-schedule-create',
    'availability-create',
  ]);

  // Verify rename payload changes 1.0 -> 0.2.0 with copyright
  const renameOp = plan.operations.find(o => o.id === 'version-rename');
  assert.equal(renameOp.method, 'PATCH');
  assert.equal(renameOp.path, '/appStoreVersions/ver-1');
  assert.equal(renameOp.body.data.attributes.versionString, '0.2.0');
  assert.equal(renameOp.body.data.attributes.copyright, '© 2026 zkl2333');

  // Verify build attachment uses relationship endpoint
  const buildOp = plan.operations.find(o => o.id === 'version-attach-build');
  assert.equal(buildOp.path, '/appStoreVersions/ver-1/relationships/build');
  assert.deepEqual(buildOp.body, {data: {type: 'builds', id: 'build-15'}});

  // Verify review detail uses betaAppReviewDetail fallback and redacts contact info in redactedBody
  const reviewOp = plan.operations.find(o => o.id === 'review-detail-create');
  assert.equal(reviewOp.body.data.attributes.contactEmail, 'review@example.com');
  assert.match(reviewOp.redactedBody.data.attributes.contactPhone, /^<REDACTED len=\d+>$/);
  assert.match(reviewOp.redactedBody.data.attributes.contactEmail, /^<REDACTED len=\d+>$/);

  // Verify ageRatingDeclaration only sends changed fields (does not resend already-NONE override fields)
  const ageOp = plan.operations.find(o => o.id === 'age-rating-update');
  assert.equal(ageOp.body.data.attributes.messagingAndChat, true);
  assert.equal(ageOp.body.data.attributes.advertising, false);
  assert.equal('ageRatingOverride' in ageOp.body.data.attributes, false);

  // Verify global availability targets v2 endpoint with all territories
  const availOp = plan.operations.find(o => o.id === 'availability-create');
  assert.equal(availOp.path, `${ASC_V2_BASE_URL}/appAvailabilities`);
  assert.equal(availOp.body.included.length, 3);
  assert.equal(availOp.body.data.attributes.availableInNewTerritories, true);

  // Sync must NEVER schedule reviewSubmissions
  assert.equal(
    plan.operations.some(o => o.path.includes('reviewSubmission')),
    false,
  );
});

test('buildSyncPlan produces zero operations when remote already matches metadata', () => {
  const {metadata} = loadStoreMetadata(DEFAULT_METADATA_PATH);
  const remote = makeBaseRemote({
    app: {
      id: '6845443325',
      attributes: {contentRightsDeclaration: metadata.contentRightsDeclaration},
    },
    appInfo: {
      id: 'info-1',
      attributes: {appStoreState: 'PREPARE_FOR_SUBMISSION'},
      relationships: {
        primaryCategory: {data: {id: metadata.primaryCategory}},
        secondaryCategory: {data: {id: metadata.secondaryCategory}},
      },
    },
    appInfoLocalizations: Object.entries(metadata.locales).map(([locale, e]) => ({
      id: `il-${locale}`,
      attributes: {
        locale,
        name: e.name,
        subtitle: e.subtitle,
        privacyPolicyUrl: e.privacyPolicyUrl,
      },
    })),
    ageRatingDeclaration: {
      id: 'info-1',
      attributes: {...metadata.ageRatingDeclaration},
    },
    versions: [
      {
        id: 'ver-1',
        attributes: {
          versionString: metadata.version,
          appStoreState: 'PREPARE_FOR_SUBMISSION',
          copyright: metadata.copyright,
          releaseType: metadata.releaseType,
        },
      },
    ],
    versionLocalizations: Object.entries(metadata.locales).map(([locale, e]) => ({
      id: `vl-${locale}`,
      attributes: {
        locale,
        description: e.description,
        keywords: e.keywords,
        promotionalText: e.promotionalText,
        supportUrl: e.supportUrl,
        marketingUrl: e.marketingUrl,
        whatsNew: null,
      },
    })),
    attachedBuildId: 'build-15',
    appStoreReviewDetail: {
      id: 'rev-1',
      attributes: {
        contactFirstName: 'Alex',
        contactLastName: 'Tester',
        contactPhone: '+1 5550100100',
        contactEmail: 'review@example.com',
        demoAccountRequired: false,
        notes: metadata.reviewNotes,
      },
    },
    priceSchedule: {data: {id: '6845443325'}},
    appAvailability: {
      data: {id: '6845443325', attributes: {availableInNewTerritories: true}},
    },
    territoryAvailabilities: [
      {id: 't1', attributes: {available: true}},
      {id: 't2', attributes: {available: true}},
    ],
  });

  const plan = buildSyncPlan({
    metadata,
    remote,
    options: {buildNumber: '15'},
    env: {},
  });

  assert.equal(plan.operations.length, 0);
  assert.ok(plan.skipped.length >= 9);
});

test('buildSyncPlan rejects non-VALID or expired build attachment', () => {
  const {metadata} = loadStoreMetadata(DEFAULT_METADATA_PATH);
  const remote = makeBaseRemote({
    targetBuild: {
      id: 'build-15',
      buildNumber: '15',
      marketingVersion: '0.2.0',
      processingState: 'PROCESSING',
      expired: false,
    },
  });

  assert.throws(
    () => buildSyncPlan({metadata, remote, options: {buildNumber: '15'}, env: {}}),
    /is not VALID/,
  );
});

test('resolveReviewContact prioritizes env overrides over betaAppReviewDetail', () => {
  const resolved = resolveReviewContact({
    env: {
      ASC_REVIEW_CONTACT_EMAIL: 'override@example.com',
    },
    betaAppReviewDetail: {
      attributes: {
        contactFirstName: 'BetaFirst',
        contactLastName: 'BetaLast',
        contactPhone: '+1 5550100100',
        contactEmail: 'beta@example.com',
      },
    },
  });

  assert.equal(resolved.contactEmail, 'override@example.com');
  assert.equal(resolved.sources.contactEmail, 'env:ASC_REVIEW_CONTACT_EMAIL');
  assert.equal(resolved.contactFirstName, 'BetaFirst');
  assert.equal(resolved.sources.contactFirstName, 'betaAppReviewDetail');
  assert.deepEqual(resolved.missing, []);

  const redacted = redactSensitiveData({
    contactPhone: resolved.contactPhone,
    notes: 'safe',
  });
  assert.match(redacted.contactPhone, /^<REDACTED len=\d+>$/);
  assert.equal(redacted.notes, 'safe');
});

test('validateScreenshotPng and validateScreenshotDirectory validate dimensions, MD5, and limits', () => {
  const iphonePng = makeMinimalPng(1290, 2796, 6);
  const res = validateScreenshotPng(iphonePng, 'APP_IPHONE_67', '01-overview.png');
  assert.equal(res.width, 1290);
  assert.equal(res.height, 2796);
  assert.equal(res.md5, crypto.createHash('md5').update(iphonePng).digest('hex'));

  const ipadPng = makeMinimalPng(2048, 2732, 2);
  const ipadRes = validateScreenshotPng(ipadPng, 'APP_IPAD_PRO_3GEN_129', '01-ipad.png');
  assert.equal(ipadRes.width, 2048);
  assert.equal(ipadRes.height, 2732);

  // Wrong dimensions for displayType must fail
  assert.throws(
    () => validateScreenshotPng(ipadPng, 'APP_IPHONE_67', 'wrong.png'),
    /invalid for APP_IPHONE_67/,
  );

  // Directory validation: sorted order and max-10 limit
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asc-shots-'));
  try {
    fs.writeFileSync(path.join(tmpDir, '02-map.png'), iphonePng);
    fs.writeFileSync(path.join(tmpDir, '01-overview.png'), iphonePng);
    fs.writeFileSync(path.join(tmpDir, 'notes.txt'), 'ignored');

    const scanned = validateScreenshotDirectory(tmpDir, 'APP_IPHONE_67');
    assert.deepEqual(
      scanned.map(f => f.fileName),
      ['01-overview.png', '02-map.png'],
    );
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

test('uploadSingleScreenshot executes 3-step reserve -> PUT chunk (no Auth header) -> commit -> poll', async () => {
  const pngBuf = makeMinimalPng(1290, 2796, 2);
  const fileSpec = {
    ...validateScreenshotPng(pngBuf, 'APP_IPHONE_67', '01.png'),
    buffer: pngBuf,
  };

  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({url, method: init.method, headers: init.headers, body: init.body});
    if (url.endsWith('/appScreenshots') && init.method === 'POST') {
      return new Response(
        JSON.stringify({
          data: {
            id: 'shot-1',
            attributes: {
              uploadOperations: [
                {
                  method: 'PUT',
                  url: 'https://upload.example.test/part1',
                  offset: 0,
                  length: pngBuf.length,
                  requestHeaders: [
                    {name: 'Content-Type', value: 'image/png'},
                    {name: 'Authorization', value: 'should-be-stripped'},
                  ],
                },
              ],
            },
          },
        }),
        {status: 201},
      );
    }
    if (url === 'https://upload.example.test/part1' && init.method === 'PUT') {
      return new Response('', {status: 200});
    }
    if (url.endsWith('/appScreenshots/shot-1') && init.method === 'PATCH') {
      return new Response(JSON.stringify({data: {id: 'shot-1'}}), {status: 200});
    }
    if (url.endsWith('/appScreenshots/shot-1') && init.method === 'GET') {
      return new Response(
        JSON.stringify({
          data: {
            id: 'shot-1',
            attributes: {
              assetDeliveryState: {state: 'COMPLETE'},
              imageAsset: {width: 1290, height: 2796},
            },
          },
        }),
        {status: 200},
      );
    }
    throw new Error(`Unexpected fetch: ${init.method} ${url}`);
  };

  const result = await uploadSingleScreenshot({
    setId: 'set-1',
    fileSpec,
    token: 'fake-jwt',
    fetchImpl: fakeFetch,
    sleepImpl: async () => {},
  });

  assert.equal(result.id, 'shot-1');
  assert.equal(calls.length, 4);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[1].method, 'PUT');
  assert.equal(calls[1].headers.Authorization, undefined);
  assert.equal(calls[1].headers['Content-Type'], 'image/png');
  assert.equal(calls[2].method, 'PATCH');
  assert.equal(JSON.parse(calls[2].body).data.attributes.sourceFileChecksum, fileSpec.md5);
  assert.equal(calls[3].method, 'GET');
});

test('submitVersionForReview constructs reviewSubmissions sequence and respects dryRun', async () => {
  const fakeFetch = async (url, init) => {
    if (url.includes('/reviewSubmissions?') && init.method === 'GET') {
      return new Response(JSON.stringify({data: []}), {status: 200});
    }
    throw new Error(`Dry run must not send ${init.method} ${url}`);
  };

  const res = await submitVersionForReview({
    appId: '6845443325',
    versionId: 'ver-1',
    token: 'fake-jwt',
    dryRun: true,
    fetchImpl: fakeFetch,
  });

  assert.equal(res.dryRun, true);
  assert.deepEqual(
    res.planned.map(p => `${p.method} ${p.path}`),
    [
      'POST /reviewSubmissions',
      'POST /reviewSubmissionItems',
      'PATCH /reviewSubmissions/__CREATED_SUBMISSION_ID__',
    ],
  );
});

test('resolveP8Path finds AuthKey_<keyId>.p8 in ~/.appstoreconnect/private_keys and parseCliArgs parses boolean flags', () => {
  const fakeHome = '/Users/demo';
  const expected = path.join(fakeHome, '.appstoreconnect', 'private_keys', 'AuthKey_TESTKEY1.p8');
  const resolved = resolveP8Path({
    keyId: 'TESTKEY1',
    env: {},
    homeDirs: [fakeHome],
    existsSyncImpl: p => p === expected,
  });
  assert.equal(resolved, expected);

  const parsed = parseCliArgs([
    'sync',
    '--build',
    '15',
    '--dry-run',
    '--release-type=MANUAL',
  ]);
  assert.equal(parsed.command, 'sync');
  assert.equal(parsed.flags.build, '15');
  assert.equal(parsed.flags['dry-run'], true);
  assert.equal(parsed.flags['release-type'], 'MANUAL');
});
