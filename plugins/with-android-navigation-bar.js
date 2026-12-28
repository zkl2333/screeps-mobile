const {
  AndroidConfig,
  XML,
  withAndroidStyles,
  withDangerousMod,
} = require('expo/config-plugins');

const TOOLS_NAMESPACE_URI = 'http://schemas.android.com/tools';

const APP_THEME_ITEMS = [
  {name: 'android:navigationBarColor', value: '@android:color/transparent'},
  {
    name: 'android:enforceNavigationBarContrast',
    value: 'false',
    targetApi: '29',
  },
  // Used by expo-navigation-bar on Android 8-9 (API < 29) before
  // android:enforceNavigationBarContrast existed.
  {name: 'expoEnforceNavigationBarContrast', value: 'false'},
];

const FULL_SCREEN_DIALOG_BASE_ITEMS = [
  {name: 'android:windowNoTitle', value: 'true'},
  {name: 'android:windowIsFloating', value: 'false'},
  {name: 'android:windowBackground', value: '@android:color/transparent'},
  {name: 'android:windowDrawsSystemBarBackgrounds', value: 'true'},
  {name: 'android:statusBarColor', value: '@android:color/transparent'},
  {name: 'android:navigationBarColor', value: '@android:color/transparent'},
  {
    name: 'android:enforceNavigationBarContrast',
    value: 'false',
    targetApi: '29',
  },
];

function createStyleItem({name, value, targetApi}) {
  const attrs = {name};
  if (targetApi !== undefined) {
    attrs['tools:targetApi'] = targetApi;
  }
  return {$: attrs, _: value};
}

function ensureResourcesRoot(stylesXml) {
  if (!stylesXml || typeof stylesXml !== 'object') {
    throw new TypeError('stylesXml must be an object.');
  }

  const nextStyles = structuredClone(stylesXml);
  if (!nextStyles.resources || typeof nextStyles.resources !== 'object') {
    nextStyles.resources = {};
  }
  if (!nextStyles.resources.$ || typeof nextStyles.resources.$ !== 'object') {
    nextStyles.resources.$ = {};
  }
  if (!nextStyles.resources.$['xmlns:tools']) {
    nextStyles.resources.$['xmlns:tools'] = TOOLS_NAMESPACE_URI;
  }
  if (!Array.isArray(nextStyles.resources.style)) {
    nextStyles.resources.style = [];
  }
  return nextStyles;
}

function findOrCreateStyle(stylesXml, name, defaultParent) {
  let styleNode = stylesXml.resources.style.find(
    entry => entry?.$?.name === name,
  );
  if (!styleNode) {
    const attrs = {name};
    if (defaultParent) {
      attrs.parent = defaultParent;
    }
    styleNode = {$: attrs, item: []};
    stylesXml.resources.style.push(styleNode);
  }
  if (!Array.isArray(styleNode.item)) {
    styleNode.item = [];
  }
  return styleNode;
}

function upsertStyleItems(styleNode, items) {
  for (const spec of items) {
    const replacement = createStyleItem(spec);
    let firstIndex = -1;
    for (let i = 0; i < styleNode.item.length; i += 1) {
      if (styleNode.item[i]?.$?.name === spec.name) {
        if (firstIndex === -1) {
          firstIndex = i;
          styleNode.item[i] = replacement;
        } else {
          styleNode.item.splice(i, 1);
          i -= 1;
        }
      }
    }
    if (firstIndex === -1) {
      styleNode.item.push(replacement);
    }
  }
}

/**
 * Pure, strictly idempotent transformation for `res/values/styles.xml`:
 * - Ensures `<resources xmlns:tools="http://schemas.android.com/tools">`
 * - Disables forced navigation bar contrast scrim on `AppTheme` and keeps
 *   `android:navigationBarColor` transparent
 * - Overrides React Native's `Theme.FullScreenDialog` (used by `<Modal>`) to stay
 *   transparent without contrast scrim and use light navigation bar appearance
 *   (`windowLightNavigationBar="true"`) in day mode (`MODE_NIGHT_NO`).
 *
 * @param {import('expo/config-plugins').AndroidConfig.Resources.ResourceXML} stylesXml
 */
function applyAndroidNavigationBarStyles(stylesXml) {
  const nextStyles = ensureResourcesRoot(stylesXml);

  const appTheme = findOrCreateStyle(
    nextStyles,
    'AppTheme',
    'Theme.AppCompat.DayNight.NoActionBar',
  );
  upsertStyleItems(appTheme, APP_THEME_ITEMS);

  const fullScreenDialog = findOrCreateStyle(
    nextStyles,
    'Theme.FullScreenDialog',
  );
  upsertStyleItems(fullScreenDialog, [
    ...FULL_SCREEN_DIALOG_BASE_ITEMS,
    {name: 'android:windowLightNavigationBar', value: 'true', targetApi: '27'},
  ]);

  return nextStyles;
}

/**
 * Pure, strictly idempotent transformation for `res/values-night/styles.xml`:
 * - Ensures `<resources xmlns:tools="http://schemas.android.com/tools">`
 * - Overrides React Native's `Theme.FullScreenDialog` for night mode (`MODE_NIGHT_YES`)
 *   with transparent navigation bar, disabled contrast scrim, and dark navigation bar
 *   appearance (`windowLightNavigationBar="false"`, i.e. light/white three-button icons).
 *
 * @param {import('expo/config-plugins').AndroidConfig.Resources.ResourceXML} stylesXml
 */
function applyAndroidNavigationBarNightStyles(stylesXml) {
  const nextStyles = ensureResourcesRoot(stylesXml);

  const fullScreenDialog = findOrCreateStyle(
    nextStyles,
    'Theme.FullScreenDialog',
  );
  upsertStyleItems(fullScreenDialog, [
    ...FULL_SCREEN_DIALOG_BASE_ITEMS,
    {name: 'android:windowLightNavigationBar', value: 'false', targetApi: '27'},
  ]);

  return nextStyles;
}

/**
 * Expo Config Plugin to eliminate the Android three-button navigation bar white scrim
 * on both the main Activity (`AppTheme`) and React Native `<Modal>` dialogs
 * (`Theme.FullScreenDialog` across day and night resource qualifiers).
 *
 * @param {import('expo/config').ExpoConfig} config
 */
function withAndroidNavigationBar(config) {
  let nextConfig = withAndroidStyles(config, modConfig => {
    modConfig.modResults = applyAndroidNavigationBarStyles(modConfig.modResults);
    return modConfig;
  });

  nextConfig = withDangerousMod(nextConfig, [
    'android',
    async modConfig => {
      const nightStylesPath =
        await AndroidConfig.Styles.getProjectStylesXMLPathAsync(
          modConfig.modRequest.projectRoot,
          {kind: 'values-night'},
        );
      const currentNightStyles = await AndroidConfig.Styles.readStylesXMLAsync({
        path: nightStylesPath,
      });
      const nextNightStyles =
        applyAndroidNavigationBarNightStyles(currentNightStyles);
      await XML.writeXMLAsync({
        path: nightStylesPath,
        xml: nextNightStyles,
      });
      return modConfig;
    },
  ]);

  return nextConfig;
}

Object.assign(withAndroidNavigationBar, {
  applyAndroidNavigationBarStyles,
  applyAndroidNavigationBarNightStyles,
});

module.exports = withAndroidNavigationBar;
