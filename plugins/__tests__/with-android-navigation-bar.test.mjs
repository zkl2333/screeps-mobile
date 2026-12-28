import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {XML} from 'expo/config-plugins';

import withAndroidNavigationBar from '../with-android-navigation-bar.js';

const {
  applyAndroidNavigationBarStyles,
  applyAndroidNavigationBarNightStyles,
} = withAndroidNavigationBar;

function createStylesFixture() {
  return {
    resources: {
      style: [
        {
          $: {
            name: 'AppTheme',
            parent: 'Theme.AppCompat.DayNight.NoActionBar',
          },
          item: [
            {
              $: {name: 'android:editTextBackground'},
              _: '@drawable/rn_edit_text_material',
            },
            {
              $: {name: 'colorPrimary'},
              _: '@color/colorPrimary',
            },
            {
              $: {name: 'android:statusBarColor'},
              _: '@android:color/transparent',
            },
          ],
        },
        {
          $: {
            name: 'Theme.App.SplashScreen',
            parent: 'AppTheme',
          },
          item: [
            {
              $: {name: 'android:windowBackground'},
              _: '@drawable/ic_launcher_background',
            },
          ],
        },
      ],
    },
  };
}

function getStyleByName(stylesXml, name) {
  return stylesXml.resources.style.find(entry => entry?.$?.name === name);
}

function getItemByName(styleNode, name) {
  return styleNode.item.find(entry => entry?.$?.name === name);
}

test('applyAndroidNavigationBarStyles injects tools namespace, AppTheme items, and day Theme.FullScreenDialog without mutating input', () => {
  const input = createStylesFixture();
  const snapshot = structuredClone(input);

  const output = applyAndroidNavigationBarStyles(input);

  assert.deepEqual(input, snapshot);
  assert.equal(
    output.resources.$['xmlns:tools'],
    'http://schemas.android.com/tools',
  );

  const appTheme = getStyleByName(output, 'AppTheme');
  assert.ok(appTheme);
  assert.equal(
    getItemByName(appTheme, 'android:editTextBackground')._,
    '@drawable/rn_edit_text_material',
  );
  assert.equal(
    getItemByName(appTheme, 'colorPrimary')._,
    '@color/colorPrimary',
  );
  assert.equal(
    getItemByName(appTheme, 'android:navigationBarColor')._,
    '@android:color/transparent',
  );
  assert.deepEqual(
    getItemByName(appTheme, 'android:enforceNavigationBarContrast'),
    {
      $: {
        name: 'android:enforceNavigationBarContrast',
        'tools:targetApi': '29',
      },
      _: 'false',
    },
  );
  assert.deepEqual(
    getItemByName(appTheme, 'expoEnforceNavigationBarContrast'),
    {
      $: {name: 'expoEnforceNavigationBarContrast'},
      _: 'false',
    },
  );

  // Unrelated styles stay untouched.
  assert.deepEqual(
    getStyleByName(output, 'Theme.App.SplashScreen'),
    getStyleByName(snapshot, 'Theme.App.SplashScreen'),
  );

  const dialogStyle = getStyleByName(output, 'Theme.FullScreenDialog');
  assert.ok(dialogStyle);
  assert.deepEqual(dialogStyle.$, {name: 'Theme.FullScreenDialog'});
  assert.equal(getItemByName(dialogStyle, 'android:windowNoTitle')._, 'true');
  assert.equal(
    getItemByName(dialogStyle, 'android:windowIsFloating')._,
    'false',
  );
  assert.equal(
    getItemByName(dialogStyle, 'android:windowBackground')._,
    '@android:color/transparent',
  );
  assert.equal(
    getItemByName(dialogStyle, 'android:windowDrawsSystemBarBackgrounds')._,
    'true',
  );
  assert.equal(
    getItemByName(dialogStyle, 'android:statusBarColor')._,
    '@android:color/transparent',
  );
  assert.equal(
    getItemByName(dialogStyle, 'android:navigationBarColor')._,
    '@android:color/transparent',
  );
  assert.deepEqual(
    getItemByName(dialogStyle, 'android:enforceNavigationBarContrast'),
    {
      $: {
        name: 'android:enforceNavigationBarContrast',
        'tools:targetApi': '29',
      },
      _: 'false',
    },
  );
  assert.deepEqual(
    getItemByName(dialogStyle, 'android:windowLightNavigationBar'),
    {
      $: {
        name: 'android:windowLightNavigationBar',
        'tools:targetApi': '27',
      },
      _: 'true',
    },
  );
});

test('applyAndroidNavigationBarStyles overwrites conflicting items, deduplicates repeats, preserves custom items, and is idempotent', () => {
  const input = {
    resources: {
      $: {'xmlns:tools': 'http://schemas.android.com/tools'},
      style: [
        {
          $: {name: 'AppTheme', parent: 'Theme.AppCompat.DayNight.NoActionBar'},
          item: [
            {$: {name: 'android:enforceNavigationBarContrast'}, _: 'true'},
            {
              $: {
                name: 'android:enforceNavigationBarContrast',
                'tools:targetApi': '29',
              },
              _: 'true',
            },
            {$: {name: 'android:navigationBarColor'}, _: '#FFFFFF'},
          ],
        },
        {
          $: {name: 'Theme.FullScreenDialog'},
          item: [
            {$: {name: 'customAttr'}, _: 'keepMe'},
            {$: {name: 'android:windowLightNavigationBar'}, _: 'false'},
          ],
        },
      ],
    },
  };

  const firstPass = applyAndroidNavigationBarStyles(input);
  const secondPass = applyAndroidNavigationBarStyles(firstPass);
  const thirdPass = applyAndroidNavigationBarStyles(secondPass);

  assert.deepEqual(secondPass, firstPass);
  assert.deepEqual(thirdPass, firstPass);

  const appTheme = getStyleByName(firstPass, 'AppTheme');
  const contrastItems = appTheme.item.filter(
    entry => entry.$.name === 'android:enforceNavigationBarContrast',
  );
  assert.equal(contrastItems.length, 1);
  assert.equal(contrastItems[0]._, 'false');
  assert.equal(contrastItems[0].$['tools:targetApi'], '29');

  const dialogStyle = getStyleByName(firstPass, 'Theme.FullScreenDialog');
  assert.equal(getItemByName(dialogStyle, 'customAttr')._, 'keepMe');
  assert.equal(
    getItemByName(dialogStyle, 'android:windowLightNavigationBar')._,
    'true',
  );
});

test('applyAndroidNavigationBarNightStyles writes night Theme.FullScreenDialog with windowLightNavigationBar="false" and is idempotent', () => {
  const input = {
    resources: {
      style: [
        {
          $: {name: 'CustomNightStyle'},
          item: [{$: {name: 'android:textColor'}, _: '#FFFFFF'}],
        },
      ],
    },
  };
  const snapshot = structuredClone(input);

  const firstPass = applyAndroidNavigationBarNightStyles(input);
  const secondPass = applyAndroidNavigationBarNightStyles(firstPass);

  assert.deepEqual(input, snapshot);
  assert.deepEqual(secondPass, firstPass);
  assert.equal(
    firstPass.resources.$['xmlns:tools'],
    'http://schemas.android.com/tools',
  );
  assert.deepEqual(
    getStyleByName(firstPass, 'CustomNightStyle'),
    getStyleByName(snapshot, 'CustomNightStyle'),
  );

  const dialogStyle = getStyleByName(firstPass, 'Theme.FullScreenDialog');
  assert.ok(dialogStyle);
  assert.deepEqual(dialogStyle.$, {name: 'Theme.FullScreenDialog'});
  assert.equal(dialogStyle.item.length, 8);
  assert.deepEqual(
    getItemByName(dialogStyle, 'android:windowLightNavigationBar'),
    {
      $: {
        name: 'android:windowLightNavigationBar',
        'tools:targetApi': '27',
      },
      _: 'false',
    },
  );
  assert.deepEqual(
    getItemByName(dialogStyle, 'android:enforceNavigationBarContrast'),
    {
      $: {
        name: 'android:enforceNavigationBarContrast',
        'tools:targetApi': '29',
      },
      _: 'false',
    },
  );
});

test('applyAndroidNavigationBarStyles and applyAndroidNavigationBarNightStyles reject non-object inputs', () => {
  assert.throws(
    () => applyAndroidNavigationBarStyles(null),
    /stylesXml must be an object/,
  );
  assert.throws(
    () => applyAndroidNavigationBarNightStyles(undefined),
    /stylesXml must be an object/,
  );
});

test('withAndroidNavigationBar executes both styles and values-night dangerous mods cleanly', async () => {
  const tempRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), 'with-android-navigation-bar-'),
  );
  try {
    await fs.mkdir(path.join(tempRoot, 'android', 'app', 'src', 'main', 'res', 'values'), {
      recursive: true,
    });

    const moddedConfig = withAndroidNavigationBar({name: 'Demo', slug: 'demo'});
    assert.equal(typeof moddedConfig.mods?.android?.styles, 'function');
    assert.equal(typeof moddedConfig.mods?.android?.dangerous, 'function');

    const stylesResult = await moddedConfig.mods.android.styles({
      ...moddedConfig,
      modRequest: {platform: 'android', modName: 'styles', projectRoot: tempRoot},
      modResults: createStylesFixture(),
    });
    assert.equal(
      getItemByName(
        getStyleByName(stylesResult.modResults, 'Theme.FullScreenDialog'),
        'android:windowLightNavigationBar',
      )._,
      'true',
    );

    await moddedConfig.mods.android.dangerous({
      ...moddedConfig,
      modRequest: {
        platform: 'android',
        modName: 'dangerous',
        projectRoot: tempRoot,
      },
      modResults: {},
    });

    const nightXmlPath = path.join(
      tempRoot,
      'android',
      'app',
      'src',
      'main',
      'res',
      'values-night',
      'styles.xml',
    );
    const parsedNight = await XML.readXMLAsync({path: nightXmlPath});
    assert.equal(
      parsedNight.resources.$['xmlns:tools'],
      'http://schemas.android.com/tools',
    );
    const nightDialog = getStyleByName(parsedNight, 'Theme.FullScreenDialog');
    assert.ok(nightDialog);
    assert.equal(
      getItemByName(nightDialog, 'android:windowLightNavigationBar')._,
      'false',
    );
    assert.equal(
      getItemByName(nightDialog, 'android:enforceNavigationBarContrast')._,
      'false',
    );
  } finally {
    await fs.rm(tempRoot, {recursive: true, force: true});
  }
});
