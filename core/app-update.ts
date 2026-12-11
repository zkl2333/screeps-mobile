import {getActiveLocale, t, type SupportedLocale} from './i18n/index.ts';
import {formatByteSize} from './storage-stats.ts';

export const GITHUB_RELEASE_MANIFEST_URL =
  'https://github.com/zkl2333/screeps-mobile/releases/latest/download/android-latest.json';

export const GITHUB_RELEASES_LATEST_PAGE_URL =
  'https://github.com/zkl2333/screeps-mobile/releases/latest';

export type LocalizedUpdateNotes = Partial<Record<SupportedLocale, string[]>>;

export interface AndroidUpdateManifest {
  versionName: string;
  versionCode: number;
  tagName: string;
  abi: string;
  apkFileName: string;
  sizeBytes: number;
  sha256: string;
  downloadUrl: string;
  pageUrl: string;
  publishedAt: string;
  notes: string[];
  localizedNotes?: LocalizedUpdateNotes;
}

export interface EvaluateAndroidUpdateParams {
  manifest: AndroidUpdateManifest;
  installedVersionCode: number;
  ignoredVersionCode?: number | null;
  manual?: boolean;
  supportedAbis?: readonly string[];
}

export interface AndroidUpdateEvaluation {
  hasUpdate: boolean;
  shouldPrompt: boolean;
  suppressedByIgnore: boolean;
  abiCompatible: boolean;
}

export interface InstalledAppMeta {
  versionName: string;
  versionCode: number;
  supportedAbis: string[];
}

export interface NativeUpdaterVersionSource {
  versionName?: unknown;
  versionCode?: unknown;
  supportedAbis?: unknown;
}

export interface ExpoApplicationVersionSource {
  nativeApplicationVersion?: unknown;
  nativeBuildVersion?: unknown;
}

export interface ExpoConstantsVersionSource {
  nativeAppVersion?: unknown;
  nativeBuildVersion?: unknown;
  expoConfig?: {
    version?: unknown;
    ios?: {
      buildNumber?: unknown;
    } | null;
    android?: {
      versionCode?: unknown;
    } | null;
  } | null;
}

export interface ResolveInstalledAppMetaInput {
  platform: string;
  nativeModuleInfo?: NativeUpdaterVersionSource | null;
  applicationInfo?: ExpoApplicationVersionSource | null;
  constantsInfo?: ExpoConstantsVersionSource | null;
  fallbackVersionName?: string;
  fallbackVersionCode?: number;
}

const SHA256_HEX_RE = /^[0-9a-fA-F]{64}$/;
const POSITIVE_INTEGER_STRING_RE = /^\d+$/;

function parseNonEmptyVersionString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed || null;
}

function parsePositiveVersionCode(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!POSITIVE_INTEGER_STRING_RE.test(trimmed)) {
      return null;
    }
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function parseSupportedAbis(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const abis: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed) {
      abis.push(trimmed);
    }
  }
  return abis;
}

/**
 * Resolve installed app version metadata across platforms with strict fallback priority:
 * 1. Custom native module info (Android `android-app-updater`, also provides `supportedAbis`)
 * 2. `expo-application` (`nativeApplicationVersion` / `nativeBuildVersion`)
 * 3. `expo-constants` (`nativeAppVersion` / `nativeBuildVersion` / `expoConfig`)
 * 4. Safe fallback defaults
 */
export function resolveInstalledAppMeta(
  input: ResolveInstalledAppMetaInput,
): InstalledAppMeta {
  const {
    platform,
    nativeModuleInfo = null,
    applicationInfo = null,
    constantsInfo = null,
    fallbackVersionName = '0.1.0',
    fallbackVersionCode = 1,
  } = input;

  const expoConfig = constantsInfo?.expoConfig ?? null;
  const safeFallbackName = parseNonEmptyVersionString(fallbackVersionName) ?? '0.1.0';
  const safeFallbackCode = parsePositiveVersionCode(fallbackVersionCode) ?? 1;

  const versionName =
    parseNonEmptyVersionString(nativeModuleInfo?.versionName) ??
    parseNonEmptyVersionString(applicationInfo?.nativeApplicationVersion) ??
    parseNonEmptyVersionString(constantsInfo?.nativeAppVersion) ??
    parseNonEmptyVersionString(expoConfig?.version) ??
    safeFallbackName;

  const configBuildCandidate =
    platform === 'ios'
      ? expoConfig?.ios?.buildNumber
      : platform === 'android'
        ? expoConfig?.android?.versionCode
        : (expoConfig?.android?.versionCode ?? expoConfig?.ios?.buildNumber);

  const versionCode =
    parsePositiveVersionCode(nativeModuleInfo?.versionCode) ??
    parsePositiveVersionCode(applicationInfo?.nativeBuildVersion) ??
    parsePositiveVersionCode(constantsInfo?.nativeBuildVersion) ??
    parsePositiveVersionCode(configBuildCandidate) ??
    safeFallbackCode;

  return {
    versionName,
    versionCode,
    supportedAbis: parseSupportedAbis(nativeModuleInfo?.supportedAbis),
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function parseHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractFileNameFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    return last ? decodeURIComponent(last) : '';
  } catch {
    return '';
  }
}

function normalizeManifestLocaleKey(rawKey: string): SupportedLocale | null {
  const normalized = rawKey.trim().toLowerCase().replace(/_/g, '-');
  if (!normalized) {
    return null;
  }
  if (normalized === 'en' || normalized === 'en-us' || normalized.startsWith('en-')) {
    return 'en';
  }
  if (
    normalized === 'zh' ||
    normalized === 'zh-hans' ||
    normalized === 'zh-cn' ||
    normalized.startsWith('zh-')
  ) {
    return 'zh-Hans';
  }
  return null;
}

function cleanNoteEntries(rawList: unknown): string[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const cleaned: string[] = [];
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed) {
      cleaned.push(trimmed);
    }
  }
  return cleaned;
}

function parseLocalizedNotes(raw: unknown): LocalizedUpdateNotes | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const result: LocalizedUpdateNotes = {};
  const canonicalKeys = new Set<SupportedLocale>();

  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const localeKey = normalizeManifestLocaleKey(rawKey);
    if (!localeKey) {
      continue;
    }
    const cleaned = cleanNoteEntries(rawValue);
    if (cleaned.length === 0) {
      continue;
    }
    const isCanonical = rawKey.trim() === localeKey;
    if (isCanonical || !canonicalKeys.has(localeKey)) {
      result[localeKey] = cleaned;
      if (isCanonical) {
        canonicalKeys.add(localeKey);
      }
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Strictly parse and validate a remote `android-latest.json` update manifest.
 * Returns `null` when required security or version fields are missing or malformed.
 */
export function parseAndroidUpdateManifest(input: unknown): AndroidUpdateManifest | null {
  if (!isPlainRecord(input)) {
    return null;
  }

  const versionName = typeof input.versionName === 'string' ? input.versionName.trim() : '';
  if (!versionName) {
    return null;
  }

  const versionCode = input.versionCode;
  if (typeof versionCode !== 'number' || !Number.isSafeInteger(versionCode) || versionCode < 1) {
    return null;
  }

  const downloadUrl = parseHttpsUrl(input.downloadUrl);
  if (!downloadUrl) {
    return null;
  }

  const rawSha256 = typeof input.sha256 === 'string' ? input.sha256.trim() : '';
  if (!SHA256_HEX_RE.test(rawSha256)) {
    return null;
  }
  const sha256 = rawSha256.toLowerCase();

  const sizeBytes = input.sizeBytes;
  if (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    return null;
  }

  const rawTagName = typeof input.tagName === 'string' ? input.tagName.trim() : '';
  const tagName = rawTagName || `android-v${versionName}-b${versionCode}`;

  const rawAbi = typeof input.abi === 'string' ? input.abi.trim() : '';
  const abi = rawAbi || 'universal';

  const rawApkFileName = typeof input.apkFileName === 'string' ? input.apkFileName.trim() : '';
  const apkFileName =
    rawApkFileName ||
    extractFileNameFromUrl(downloadUrl) ||
    `screeps-mobile-android-v${versionName}-b${versionCode}.apk`;

  const pageUrl = parseHttpsUrl(input.pageUrl) ?? GITHUB_RELEASES_LATEST_PAGE_URL;
  const publishedAt = typeof input.publishedAt === 'string' ? input.publishedAt.trim() : '';

  const localizedNotes = parseLocalizedNotes(input.localizedNotes);
  const notes = cleanNoteEntries(input.notes);
  if (notes.length === 0) {
    const fallbackLocalized = localizedNotes?.en ?? localizedNotes?.['zh-Hans'];
    if (fallbackLocalized && fallbackLocalized.length > 0) {
      notes.push(...fallbackLocalized);
    } else {
      notes.push(t('tools.update.defaultNote', {versionName, versionCode}));
    }
  }

  return {
    versionName,
    versionCode,
    tagName,
    abi,
    apkFileName,
    sizeBytes,
    sha256,
    downloadUrl,
    pageUrl,
    publishedAt,
    notes,
    ...(localizedNotes ? {localizedNotes} : {}),
  };
}

/**
 * Resolve the update notes to display for the requested (or currently active) locale.
 * Fallback order:
 *   1. `manifest.localizedNotes?.[targetLocale]`
 *   2. `manifest.localizedNotes?.en`
 *   3. `manifest.notes`
 *   4. Localized default fallback note
 */
export function resolveAndroidUpdateNotes(
  manifest: AndroidUpdateManifest,
  locale?: SupportedLocale,
): string[] {
  const targetLocale: SupportedLocale = locale ?? getActiveLocale();

  const exactLocalized = cleanNoteEntries(manifest.localizedNotes?.[targetLocale]);
  if (exactLocalized.length > 0) {
    return exactLocalized;
  }

  const englishLocalized = cleanNoteEntries(manifest.localizedNotes?.en);
  if (englishLocalized.length > 0) {
    return englishLocalized;
  }

  const legacyNotes = cleanNoteEntries(manifest.notes);
  if (legacyNotes.length > 0) {
    return legacyNotes;
  }

  return [
    t('tools.update.defaultNote', {
      versionName: manifest.versionName,
      versionCode: manifest.versionCode,
      lng: targetLocale,
    }),
  ];
}

/**
 * Determine whether the manifest's target ABI is compatible with the current Android device.
 */
export function isAbiCompatible(
  manifestAbi: string,
  supportedAbis: readonly string[],
): boolean {
  const normalizedManifest = typeof manifestAbi === 'string' ? manifestAbi.trim().toLowerCase() : '';
  if (!normalizedManifest || normalizedManifest === 'universal' || normalizedManifest === 'all') {
    return true;
  }

  const normalizedDeviceAbis = new Set(
    (supportedAbis ?? [])
      .filter((abi): abi is string => typeof abi === 'string')
      .map(abi => abi.trim().toLowerCase())
      .filter(Boolean),
  );

  if (normalizedDeviceAbis.size === 0) {
    return true;
  }

  const manifestTargets = normalizedManifest
    .split(',')
    .map(part => part.trim())
    .filter(Boolean);

  if (manifestTargets.some(target => target === 'universal' || target === 'all')) {
    return true;
  }

  return manifestTargets.some(target => normalizedDeviceAbis.has(target));
}

/**
 * Evaluate whether an Android update is available, whether it should prompt the user,
 * and whether the APK ABI matches the device.
 */
export function evaluateAndroidUpdate(
  params: EvaluateAndroidUpdateParams,
): AndroidUpdateEvaluation {
  const {
    manifest,
    installedVersionCode,
    ignoredVersionCode = null,
    manual = false,
    supportedAbis = [],
  } = params;

  const currentCode =
    Number.isSafeInteger(installedVersionCode) && installedVersionCode > 0
      ? installedVersionCode
      : 0;

  const hasUpdate = manifest.versionCode > currentCode;
  const normalizedIgnored =
    typeof ignoredVersionCode === 'number' &&
    Number.isSafeInteger(ignoredVersionCode) &&
    ignoredVersionCode > 0
      ? ignoredVersionCode
      : null;

  const suppressedByIgnore =
    hasUpdate && !manual && normalizedIgnored !== null && manifest.versionCode <= normalizedIgnored;

  const abiCompatible = isAbiCompatible(manifest.abi, supportedAbis);
  const shouldPrompt = hasUpdate && !suppressedByIgnore;

  return {
    hasUpdate,
    shouldPrompt,
    suppressedByIgnore,
    abiCompatible,
  };
}

/**
 * Format app versionName + optional positive integer versionCode in native settings style,
 * e.g. `0.2.0 (14)` or `0.2.0`.
 */
export function formatAppVersion(versionName: string, versionCode?: number | null): string {
  const cleanName = (versionName ?? '').trim().replace(/^v/i, '') || '0.0.0';
  if (typeof versionCode === 'number' && Number.isSafeInteger(versionCode) && versionCode > 0) {
    return `${cleanName} (${versionCode})`;
  }
  return cleanName;
}

/**
 * Format downloaded/total bytes for progress captions, e.g. `12.4 MB / 27.0 MB`.
 */
export function formatDownloadProgress(
  downloadedBytes: number,
  totalBytes: number,
  locale?: SupportedLocale,
): string {
  const safeDownloaded =
    Number.isFinite(downloadedBytes) && downloadedBytes > 0 ? downloadedBytes : 0;
  const safeTotal = Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : 0;

  if (safeTotal > 0) {
    const clampedDownloaded = Math.min(safeDownloaded, safeTotal);
    return `${formatByteSize(clampedDownloaded)} / ${formatByteSize(safeTotal)}`;
  }

  return t('tools.update.downloadedProgress', {
    size: formatByteSize(safeDownloaded),
    ...(locale ? {lng: locale} : {}),
  });
}
