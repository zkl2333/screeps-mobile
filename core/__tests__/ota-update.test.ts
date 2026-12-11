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

test('formatOtaTimestamp omits year within the same calendar year and keeps year across years', () => {
  const now2026 = new Date(2026, 11, 11, 22, 0, 0);
  const sameYearDate = new Date(2026, 11, 11, 20, 5, 0);
  const prevYearDate = new Date(2025, 11, 11, 20, 5, 0);
  const nextYearDate = new Date(2027, 0, 2, 8, 15, 0);

  assert.equal(formatOtaTimestamp(sameYearDate, now2026), '12-11 20:05');
  assert.equal(formatOtaTimestamp(sameYearDate.getTime(), now2026), '12-11 20:05');
  assert.equal(formatOtaTimestamp(prevYearDate, now2026), '2025-12-11 20:05');
  assert.equal(formatOtaTimestamp(nextYearDate, now2026), '2027-01-02 08:15');
  assert.equal(formatOtaTimestamp('not-a-date', now2026), null);
  assert.equal(formatOtaTimestamp(null, now2026), null);
  assert.equal(formatOtaTimestamp('', now2026), null);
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

test('formatOtaRuntimeInfo builds compact non-redundant summaries and appends mismatched runtime', () => {
  const now2026 = new Date(2026, 11, 11, 22, 30, 0);

  const disabledEn = formatOtaRuntimeInfo(
    {
      isEnabled: false,
      isEmbeddedLaunch: true,
      updateId: null,
      createdAt: null,
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    {locale: 'en', installedVersionName: '0.2.0', now: now2026},
  );
  assert.equal(disabledEn.mode, 'disabled');
  assert.equal(disabledEn.shortUpdateId, null);
  assert.equal(disabledEn.runtimeDisplayLabel, '0.2.0 · production');
  assert.equal(disabledEn.bundleSummaryLabel, 'Dev mode / OTA disabled');

  const disabledZh = formatOtaRuntimeInfo(
    {
      isEnabled: false,
      isEmbeddedLaunch: true,
      updateId: null,
      createdAt: null,
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    {locale: 'zh-Hans', installedVersionName: 'v0.2.0', now: now2026},
  );
  assert.equal(disabledZh.bundleSummaryLabel, '开发模式 / 未启用');

  const embeddedCreatedAt = new Date(2026, 11, 11, 21, 0, 0);
  const embeddedZh = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: true,
      updateId: '0f7fea1b-d5c7-4ac6-ad62-cc01709d663d',
      createdAt: embeddedCreatedAt,
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    {locale: 'zh-Hans', installedVersionName: '0.2.0', now: now2026},
  );
  assert.equal(embeddedZh.mode, 'embedded');
  assert.equal(embeddedZh.bundleSummaryLabel, '内嵌底座 · 12-11 21:00 · production');

  const embeddedEn = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: true,
      updateId: null,
      createdAt: embeddedCreatedAt,
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    {locale: 'en', installedVersionName: '0.2.0', now: now2026},
  );
  assert.equal(embeddedEn.bundleSummaryLabel, 'Embedded · 12-11 21:00 · production');

  const otaCreatedAt = new Date(2026, 11, 11, 21, 40, 0);
  const otaInfoEn = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: '01a26557-e5f6-4789-9012-abcdefabcdef',
      createdAt: otaCreatedAt,
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    {locale: 'en', installedVersionName: '0.2.0', now: now2026},
  );
  assert.equal(otaInfoEn.mode, 'ota');
  assert.equal(otaInfoEn.shortUpdateId, '01a26557');
  assert.equal(otaInfoEn.formattedCreatedAt, '12-11 21:40');
  assert.equal(otaInfoEn.bundleSummaryLabel, 'OTA #01a26557 · 12-11 21:40 · production');

  const otaInfoZh = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: '01a26557-e5f6-4789-9012-abcdefabcdef',
      createdAt: otaCreatedAt,
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    {locale: 'zh-Hans', installedVersionName: '0.2.0', now: now2026},
  );
  assert.equal(otaInfoZh.bundleSummaryLabel, 'OTA #01a26557 · 12-11 21:40 · production');

  // Cross-year timestamp keeps full YYYY-MM-DD HH:mm
  const otaCrossYear = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: '01a26557-e5f6-4789-9012-abcdefabcdef',
      createdAt: new Date(2025, 11, 11, 21, 40, 0),
      runtimeVersion: '0.2.0',
      channel: 'production',
    },
    {locale: 'en', installedVersionName: '0.2.0', now: now2026},
  );
  assert.equal(otaCrossYear.formattedCreatedAt, '2025-12-11 21:40');
  assert.equal(otaCrossYear.bundleSummaryLabel, 'OTA #01a26557 · 2025-12-11 21:40 · production');

  // Runtime mismatch appends `runtime <value>` automatically without duplicating normal appVersion runtime
  const mismatchedOta = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: '01a26557-e5f6-4789-9012-abcdefabcdef',
      createdAt: otaCreatedAt,
      runtimeVersion: 'native-1',
      channel: 'production',
    },
    {locale: 'zh-Hans', installedVersionName: '0.2.0', now: now2026},
  );
  assert.equal(
    mismatchedOta.bundleSummaryLabel,
    'OTA #01a26557 · 12-11 21:40 · production · runtime native-1',
  );

  const mismatchedDisabled = formatOtaRuntimeInfo(
    {
      isEnabled: false,
      isEmbeddedLaunch: true,
      updateId: null,
      createdAt: null,
      runtimeVersion: 'native-1',
      channel: 'production',
    },
    {locale: 'en', installedVersionName: '0.2.0', now: now2026},
  );
  assert.equal(mismatchedDisabled.bundleSummaryLabel, 'Dev mode / OTA disabled · runtime native-1');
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
