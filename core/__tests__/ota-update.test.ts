import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decideUpdateOrchestration,
  formatOtaDate,
  formatOtaRuntimeInfo,
  formatOtaShortId,
  getPlatformUpdateUiPolicy,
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

test('formatOtaDate omits year within the same calendar year and includes HH:mm precision', () => {
  const now2026 = new Date(2026, 11, 11, 22, 0, 0);
  const sameYearDate = new Date(2026, 11, 11, 20, 5, 0);
  const prevYearDate = new Date(2025, 11, 11, 20, 5, 0);
  const nextYearDate = new Date(2027, 0, 2, 8, 15, 0);

  assert.equal(formatOtaDate(sameYearDate, now2026), '12-11 20:05');
  assert.equal(formatOtaDate(sameYearDate.getTime(), now2026), '12-11 20:05');
  assert.equal(formatOtaDate(prevYearDate, now2026), '2025-12-11 20:05');
  assert.equal(formatOtaDate(nextYearDate, now2026), '2027-01-02 08:15');
  assert.equal(formatOtaDate('not-a-date', now2026), null);
  assert.equal(formatOtaDate(null, now2026), null);
  assert.equal(formatOtaDate(undefined, now2026), null);
  assert.equal(formatOtaDate('', now2026), null);
  assert.equal(formatOtaDate('   ', now2026), null);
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

test('formatOtaRuntimeInfo exposes patchDisplayLabel only when an OTA patch is active', () => {
  const now2026 = new Date(2026, 11, 11, 22, 30, 0);

  // Disabled (dev / web / Updates.isEnabled === false) -> null
  const disabled = formatOtaRuntimeInfo(
    {
      isEnabled: false,
      isEmbeddedLaunch: false,
      updateId: '01a26557-e5f6-4789-9012-abcdefabcdef',
      createdAt: new Date(2026, 11, 11, 21, 40, 0),
    },
    {now: now2026},
  );
  assert.deepEqual(disabled, {
    mode: 'disabled',
    shortUpdateId: null,
    formattedDate: null,
    patchDisplayLabel: null,
  });

  // Embedded launch -> null even when updateId & createdAt exist
  const embedded = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: true,
      updateId: '0f7fea1b-d5c7-4ac6-ad62-cc01709d663d',
      createdAt: new Date(2026, 11, 11, 21, 0, 0),
    },
    {now: now2026},
  );
  assert.deepEqual(embedded, {
    mode: 'embedded',
    shortUpdateId: '0f7fea1b',
    formattedDate: '12-11 21:00',
    patchDisplayLabel: null,
  });

  // Non-embedded launch without a valid updateId degrades to embedded -> null
  const missingId = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: '   ',
      createdAt: new Date(2026, 11, 11, 21, 40, 0),
    },
    {now: now2026},
  );
  assert.deepEqual(missingId, {
    mode: 'embedded',
    shortUpdateId: null,
    formattedDate: '12-11 21:40',
    patchDisplayLabel: null,
  });

  // Active OTA patch within same year -> `<shortId> · MM-DD HH:mm`
  const otaSameYear = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: '01A26557-E5F6-4789-9012-ABCDEFABCDEF',
      createdAt: new Date(2026, 11, 11, 21, 40, 0),
    },
    {now: now2026},
  );
  assert.deepEqual(otaSameYear, {
    mode: 'ota',
    shortUpdateId: '01a26557',
    formattedDate: '12-11 21:40',
    patchDisplayLabel: '01a26557 · 12-11 21:40',
  });

  // Active OTA patch across calendar years -> `<shortId> · YYYY-MM-DD HH:mm`
  const otaCrossYear = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: '01a26557-e5f6-4789-9012-abcdefabcdef',
      createdAt: new Date(2025, 11, 11, 21, 40, 0),
    },
    {now: now2026},
  );
  assert.deepEqual(otaCrossYear, {
    mode: 'ota',
    shortUpdateId: '01a26557',
    formattedDate: '2025-12-11 21:40',
    patchDisplayLabel: '01a26557 · 2025-12-11 21:40',
  });

  // Active OTA patch with missing or invalid createdAt -> `<shortId>`
  const otaNoDate = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: '01a26557-e5f6-4789-9012-abcdefabcdef',
      createdAt: null,
    },
    {now: now2026},
  );
  assert.deepEqual(otaNoDate, {
    mode: 'ota',
    shortUpdateId: '01a26557',
    formattedDate: null,
    patchDisplayLabel: '01a26557',
  });

  const otaInvalidDate = formatOtaRuntimeInfo(
    {
      isEnabled: true,
      isEmbeddedLaunch: false,
      updateId: '01a26557-e5f6-4789-9012-abcdefabcdef',
      createdAt: 'invalid-date',
    },
    {now: now2026},
  );
  assert.deepEqual(otaInvalidDate, {
    mode: 'ota',
    shortUpdateId: '01a26557',
    formattedDate: null,
    patchDisplayLabel: '01a26557',
  });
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

test('getPlatformUpdateUiPolicy keeps iOS updates silent and enables interactive UI on Android', () => {
  assert.deepEqual(getPlatformUpdateUiPolicy('ios'), {
    showManualUpdateCheck: false,
    showOtaReadyBanner: false,
  });
  assert.deepEqual(getPlatformUpdateUiPolicy('android'), {
    showManualUpdateCheck: true,
    showOtaReadyBanner: true,
  });
  assert.deepEqual(getPlatformUpdateUiPolicy('web'), {
    showManualUpdateCheck: true,
    showOtaReadyBanner: true,
  });
});
