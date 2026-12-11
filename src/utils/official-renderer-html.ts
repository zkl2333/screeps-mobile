import {Asset} from 'expo-asset';
import {File as ExpoFile} from 'expo-file-system';
import {Platform} from 'react-native';

import {t} from '@core/i18n';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const OFFICIAL_RENDERER_HTML_MODULE = require('../../assets/official-renderer.html');

let cachedHtmlPromise: Promise<string> | null = null;

/**
 * Loads and caches the bundled offline `assets/official-renderer.html` text once per app process,
 * shared between `OfficialRoomWebView` and `SeamlessWorldWebView` to avoid duplicating the 1.67 MB asset read.
 */
export function loadOfficialRendererHtml(): Promise<string> {
  if (!cachedHtmlPromise) {
    cachedHtmlPromise = (async () => {
      const asset = Asset.fromModule(OFFICIAL_RENDERER_HTML_MODULE);
      await asset.downloadAsync();
      const localUri = asset.localUri ?? asset.uri;
      if (!localUri) {
        throw new Error(t('stores.rendererHtml.assetUnavailable'));
      }

      if (Platform.OS !== 'web' && asset.localUri) {
        try {
          const text = await new ExpoFile(asset.localUri).text();
          if (text && text.includes('__SCREEPS_INLINE_RESOURCES__')) {
            return text;
          }
        } catch {
          // Fall through to fetch
        }
      }

      const res = await fetch(localUri);
      if (!res.ok) {
        throw new Error(t('stores.rendererHtml.loadFailed', {status: res.status}));
      }
      const html = await res.text();
      if (!html || !html.includes('__SCREEPS_INLINE_RESOURCES__')) {
        throw new Error(t('stores.rendererHtml.invalidContent'));
      }
      return html;
    })().catch(err => {
      cachedHtmlPromise = null;
      throw err;
    });
  }
  return cachedHtmlPromise;
}
