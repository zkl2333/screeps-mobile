import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decideUpdateOrchestration,
  formatOtaRuntimeInfo,
  formatOtaShortId,
  formatOtaTimestamp,
  formatRuntimeBaseLabel,
  resolveConfiguredRuntimeVersion,
  shouldCheckNativePackageFirst,
} from '../ota-update.ts';

test('formatOtaShortId extracts lowercase compact prefix from UUIDs and rejects blanks', () => {
  assert.equal(formatOtaShortId('0F7FEA1B-D5C7-4AC6-AD62-CC01709D663D'), '0f7fea1b');
  assert.equal(formatOtaShortId('  abcdef123456  ', 6), 'abcdef');
  assert.equal(formatOtaShortId(''), null);
  assert.equal(formatOtaShortId('   '), null);
  assert.equal(formatOtaShortId('---'), null);
  assert.equal(formatOtaShortId(null), null);
  assert.equal(formatOtaShortId(undefined), null);
});

test('formatOtaTimestamp formats valid dates cleanly and returns null on invalid inputs', () => {
  const sampleDate = new Date(2026, 11, 11, 20, 5, 0);
  assert.equal(formatOtaTimestamp(sampleDate), '2026-12-11 20:05');
  assert.equal(formatOtaTimestamp(sampleDate.getTime()), '2026-12-11 20:05');
  assert.equal(formatOtaTimestamp('not-a-date'), null);
  assert.equal(formatOtaTimestamp(null), null);
  assert.equal(formatOtaTimestamp(''), null);
});

test('resolveConfiguredRuntimeVersion supports literal strings, appVersion policy, and invalid inputs', () => {
  assert.equal(resolveConfiguredRuntimeVersion({runtimeVersion: '0.2.0', version: '0.1.0'}), '0.2.0');
  assert.equal(resolveConfiguredRuntimeVersion({runtimeVersion: '  0.2.0  '}), '0.2.0');
  assert.equal(
    resolveConfiguredRuntimeVersion({runtimeVersion: {policy: 'appVersion'}, version: '0.2.0'}),
    '0.2.0',
  );
  assert.equal(
    resolveConfiguredRuntimeVersion({
      runtimeVersion: {policy: ' appVersion '},
      version: ' 0.2.0 ',
    }),
    '0.2.0',
  );

  assert.equal(
    resolveConfiguredRuntimeVersion({runtimeVersion: {policy: 'appVersion'}, version: ''}),
    null,
  );
  assert.equal(
    resolveConfiguredRuntimeVersion({runtimeVersion: {policy: 'appVersion'}, version: '   '}),
    null,
  );
  assert.equal(
    resolveConfiguredRuntimeVersion({runtimeVersion: {policy: 'appVersion'}}),
    null,
  );
  assert.equal(
    resolveConfiguredRuntimeVersion({runtimeVersion: {policy: 'fingerprint'}, version: '0.2.0'}),
    null,
  );
  assert.equal(
    resolveConfiguredRuntimeVersion({runtimeVersion: {policy: 'sdkVersion'}, version: '0.2.0'}),
    null,
  );
  assert.equal(resolveConfiguredRuntimeVersion({runtimeVersion: '   ', version: '0.2.0'}), null);
  assert.equal(resolveConfiguredRuntimeVersion({runtimeVersion: ['0.2.0'], version: '0.2.0'}), null);
  assert.equal(resolveConfiguredRuntimeVersion({runtimeVersion: null, version: '0.2.0'}), null);
  assert.equal(resolveConfiguredRuntimeVersion(null), null);
  assert.equal(resolveConfiguredRuntimeVersion(undefined), null);
});

test('formatRuntimeBaseLabel combines runtime version and channel across locales', () => {
  assert.equal(formatRuntimeBaseLabel('0.2.0', 'production', 'en'), '0.2.0 · production');
  assert.equal(formatRuntimeBaseLabel('0.2.0', null, 'zh-Hans'), '0.2.0');
  assert.equal(formatRuntimeBaseLabel('', 'production', 'en'), 'Unknown · production');
  assert.equal(formatRuntimeBaseLabel(null, null, 'zh-Hans'), '未知');
});

test('formatOtaRuntimeInfo distinguishes disabled, embedded, and active OTA bundles', () => {
  const disabledInfo = formatOtaRuntimeInfo(
    {
      isEnabled: false,
      isEmbeddedLaunch: true,
      updateId: null,
      createdAt: null,
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    'en',
  );
  assert.equal(disabledInfo.mode, 'disabled');
  assert.equal(disabledInfo.shortUpdateId, null);
  assert.equal(disabledInfo.runtimeDisplayLabel, '0.2.0 · production');
  assert.equal(disabledInfo.bundleSummaryLabel, 'Dev / Disabled');

  const embeddedInfo = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: true,
      updateId: '0f7fea1b-d5c7-4ac6-ad62-cc01709d663d',
      createdAt: null,
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    'zh-Hans',
  );
  assert.equal(embeddedInfo.mode, 'embedded');
  assert.equal(embeddedInfo.bundleSummaryLabel, '内嵌底座包');

  const createdAt = new Date(2026, 11, 11, 9, 30, 0);
  const otaInfoEn = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: 'a1b2c3d4-e5f6-4789-9012-abcdefabcdef',
      createdAt,
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    'en',
  );
  assert.equal(otaInfoEn.mode, 'ota');
  assert.equal(otaInfoEn.shortUpdateId, 'a1b2c3d4');
  assert.equal(otaInfoEn.formattedCreatedAt, '2026-12-11 09:30');
  assert.equal(otaInfoEn.bundleSummaryLabel, 'OTA #a1b2c3d4 · 2026-12-11 09:30');

  const otaInfoZh = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: 'a1b2c3d4-e5f6-4789-9012-abcdefabcdef',
      createdAt,
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    'zh-Hans',
  );
  assert.equal(otaInfoZh.bundleSummaryLabel, '热更新 #a1b2c3d4 · 2026-12-11 09:30');
});

test('decideUpdateOrchestration prioritizes native APK on Android and checks OTA directly on iOS', () => {
  assert.equal(shouldCheckNativePackageFirst('android'), true);
  assert.equal(shouldCheckNativePackageFirst('ios'), false);
  assert.equal(shouldCheckNativePackageFirst('web'), false);

  assert.deepEqual(
    decideUpdateOrchestration({
      platform: 'android',
      otaEnabled: true,
      nativeOutcome: 'available',
    }),
    {shouldCheckOta: false, reason: 'native-update-takes-priority'},
  );

  for (const nativeOutcome of ['up-to-date', 'no-release', 'error', 'skipped'] as const) {
    assert.deepEqual(
      decideUpdateOrchestration({
        platform: 'android',
        otaEnabled: true,
        nativeOutcome,
      }),
      {shouldCheckOta: true, reason: 'android-no-native-update'},
    );
  }

  assert.deepEqual(
    decideUpdateOrchestration({
      platform: 'ios',
      otaEnabled: true,
      nativeOutcome: 'skipped',
    }),
    {shouldCheckOta: true, reason: 'ios-direct-ota'},
  );

  assert.deepEqual(
    decideUpdateOrchestration({
      platform: 'ios',
      otaEnabled: false,
      nativeOutcome: 'skipped',
    }),
    {shouldCheckOta: false, reason: 'ota-disabled'},
  );

  assert.deepEqual(
    decideUpdateOrchestration({
      platform: 'web',
      otaEnabled: true,
      nativeOutcome: 'skipped',
    }),
    {shouldCheckOta: false, reason: 'unsupported-platform'},
  );
});
