import test from 'node:test';
import assert from 'node:assert/strict';

import withAndroidCleartextTraffic from '../with-android-cleartext-traffic.js';

const {applyAndroidCleartextTraffic} = withAndroidCleartextTraffic;

function createManifestFixture(applicationOverrides = {}) {
  return {
    manifest: {
      $: {
        'xmlns:android': 'http://schemas.android.com/apk/res/android',
        package: 'com.example.app',
      },
      'uses-permission': [
        {$: {'android:name': 'android.permission.INTERNET'}},
      ],
      application: [
        {
          $: {
            'android:name': '.MainApplication',
            'android:label': '@string/app_name',
            'android:allowBackup': 'true',
          },
          activity: [
            {
              $: {
                'android:name': '.MainActivity',
                'android:exported': 'true',
              },
            },
          ],
          'meta-data': [
            {
              $: {
                'android:name': 'expo.modules.updates.ENABLED',
                'android:value': 'true',
              },
            },
          ],
          ...applicationOverrides,
        },
      ],
    },
  };
}

test('applyAndroidCleartextTraffic sets android:usesCleartextTraffic="true" and preserves attributes and children without mutating input', () => {
  const input = createManifestFixture();
  const snapshot = structuredClone(input);

  const output = applyAndroidCleartextTraffic(input);

  assert.deepEqual(input, snapshot);

  const app = output.manifest.application[0];
  assert.equal(app.$['android:usesCleartextTraffic'], 'true');
  assert.equal(app.$['android:name'], '.MainApplication');
  assert.equal(app.$['android:label'], '@string/app_name');
  assert.equal(app.$['android:allowBackup'], 'true');
  assert.deepEqual(app.activity, snapshot.manifest.application[0].activity);
  assert.deepEqual(
    app['meta-data'],
    snapshot.manifest.application[0]['meta-data'],
  );
  assert.deepEqual(
    output.manifest['uses-permission'],
    snapshot.manifest['uses-permission'],
  );
});

test('applyAndroidCleartextTraffic overwrites existing "false" with "true"', () => {
  const input = createManifestFixture({
    $: {
      'android:name': '.MainApplication',
      'android:usesCleartextTraffic': 'false',
      'android:theme': '@style/AppTheme',
    },
  });

  const output = applyAndroidCleartextTraffic(input);
  const app = output.manifest.application[0];

  assert.equal(app.$['android:usesCleartextTraffic'], 'true');
  assert.equal(app.$['android:theme'], '@style/AppTheme');
});

test('applyAndroidCleartextTraffic is strictly idempotent across repeated invocations', () => {
  const firstPass = applyAndroidCleartextTraffic(createManifestFixture());
  const secondPass = applyAndroidCleartextTraffic(firstPass);
  const thirdPass = applyAndroidCleartextTraffic(secondPass);

  assert.deepEqual(secondPass, firstPass);
  assert.deepEqual(thirdPass, firstPass);
});

test('applyAndroidCleartextTraffic sets android:usesCleartextTraffic="false" when enabled is false', () => {
  const input = createManifestFixture({
    $: {
      'android:name': '.MainApplication',
      'android:usesCleartextTraffic': 'true',
    },
  });

  const output = applyAndroidCleartextTraffic(input, false);
  assert.equal(
    output.manifest.application[0].$['android:usesCleartextTraffic'],
    'false',
  );
});

test('applyAndroidCleartextTraffic initializes missing $ on a sole application fallback', () => {
  const input = {
    manifest: {
      application: [
        {
          activity: [{$: {'android:name': '.MainActivity'}}],
        },
      ],
    },
  };

  const output = applyAndroidCleartextTraffic(input);
  assert.deepEqual(output.manifest.application[0].$, {
    'android:usesCleartextTraffic': 'true',
  });
  assert.deepEqual(output.manifest.application[0].activity, [
    {$: {'android:name': '.MainActivity'}},
  ]);
});

test('applyAndroidCleartextTraffic throws clear errors when application node is missing or invalid', () => {
  assert.throws(
    () => applyAndroidCleartextTraffic({}),
    /missing the required <application> element/,
  );
  assert.throws(
    () => applyAndroidCleartextTraffic({manifest: {}}),
    /missing the required <application> element/,
  );
  assert.throws(
    () => applyAndroidCleartextTraffic({manifest: {application: []}}),
    /missing the required <application> element/,
  );
  assert.throws(
    () =>
      applyAndroidCleartextTraffic({
        manifest: {
          application: [
            {$: {'android:name': '.OtherAppA'}},
            {$: {'android:name': '.OtherAppB'}},
          ],
        },
      }),
    /missing the required MainApplication <application> element/,
  );
  assert.throws(
    () => applyAndroidCleartextTraffic(null),
    /androidManifest must be an object/,
  );
  assert.throws(
    () => applyAndroidCleartextTraffic(createManifestFixture(), 'true'),
    /enabled must be a boolean/,
  );
});

test('withAndroidCleartextTraffic registers mods.android.manifest and updates manifest when executed', async () => {
  const manifest = createManifestFixture();
  const baseConfig = {name: 'Demo', slug: 'demo'};

  const moddedConfig = withAndroidCleartextTraffic(baseConfig);
  assert.equal(typeof moddedConfig.mods?.android?.manifest, 'function');

  const result = await moddedConfig.mods.android.manifest({
    ...moddedConfig,
    modRequest: {platform: 'android', modName: 'manifest'},
    modResults: manifest,
  });

  assert.equal(
    result.modResults.manifest.application[0].$['android:usesCleartextTraffic'],
    'true',
  );
  // Original fixture was not mutated.
  assert.equal(
    manifest.manifest.application[0].$['android:usesCleartextTraffic'],
    undefined,
  );

  // Explicit {enabled: false} option is honored on an independent config object.
  const disabledConfig = withAndroidCleartextTraffic(
    {name: 'Demo', slug: 'demo'},
    {enabled: false},
  );
  const disabledResult = await disabledConfig.mods.android.manifest({
    ...disabledConfig,
    modRequest: {platform: 'android', modName: 'manifest'},
    modResults: result.modResults,
  });
  assert.equal(
    disabledResult.modResults.manifest.application[0].$[
      'android:usesCleartextTraffic'
    ],
    'false',
  );

  assert.throws(
    () => withAndroidCleartextTraffic(baseConfig, {enabled: 'yes'}),
    /option "enabled" must be a boolean/,
  );
});
