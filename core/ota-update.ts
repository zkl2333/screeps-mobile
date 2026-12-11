import {getActiveLocale, t, type SupportedLocale} from './i18n/index.ts';

export type OtaBundleMode = 'embedded' | 'ota' | 'disabled';

export type UpdatePlatform = 'android' | 'ios' | 'web' | (string & {});

export type NativeUpdateCheckOutcome =
  | 'available'
  | 'up-to-date'
  | 'no-release'
  | 'error'
  | 'skipped';

export interface OtaRuntimeSnapshot {
  isEnabled: boolean;
  isEmbeddedLaunch: boolean;
  updateId: string | null;
  createdAt: Date | string | number | null;
  runtimeVersion: string | null;
  channel: string | null;
  isEmergencyLaunch?: boolean;
}

export interface FormattedOtaMetadata {
  mode: OtaBundleMode;
  shortUpdateId: string | null;
  formattedCreatedAt: string | null;
  runtimeVersion: string;
  channel: string | null;
  runtimeDisplayLabel: string;
  bundleSummaryLabel: string;
}

export interface UpdateOrchestrationInput {
  platform: UpdatePlatform;
  otaEnabled: boolean;
  nativeOutcome: NativeUpdateCheckOutcome;
}

export type UpdateOrchestrationReason =
  | 'ota-disabled'
  | 'unsupported-platform'
  | 'native-update-takes-priority'
  | 'ios-direct-ota'
  | 'android-no-native-update';

export interface UpdateOrchestrationDecision {
  shouldCheckOta: boolean;
  reason: UpdateOrchestrationReason;
}

/**
 * Extract a concise, human-readable short identifier from an EAS Update UUID.
 */
export function formatOtaShortId(
  updateId: string | null | undefined,
  length = 8,
): string | null {
  if (typeof updateId !== 'string') {
    return null;
  }
  const trimmed = updateId.trim();
  if (!trimmed) {
    return null;
  }
  const compact = trimmed.replace(/-/g, '');
  if (!compact) {
    return null;
  }
  const safeLen = Number.isInteger(length) && length > 0 ? length : 8;
  return compact.slice(0, safeLen).toLowerCase();
}

function padTwo(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export interface FormatOtaRuntimeInfoOptions {
  locale?: SupportedLocale;
  installedVersionName?: string | null;
  now?: Date | string | number;
}

/**
 * Format an update creation timestamp into a compact, deterministic local string:
 * - Same calendar year as `now`: `MM-DD HH:mm` (e.g. `12-11 21:40`)
 * - Different calendar year from `now`: `YYYY-MM-DD HH:mm` (e.g. `2025-12-11 21:40`)
 * Returns `null` for missing or invalid dates.
 */
export function formatOtaTimestamp(
  createdAt: Date | string | number | null | undefined,
  now: Date | string | number = new Date(),
): string | null {
  if (createdAt === null || createdAt === undefined || createdAt === '') {
    return null;
  }
  const date = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const refDate = now instanceof Date ? now : new Date(now);
  const referenceYear = Number.isNaN(refDate.getTime())
    ? new Date().getFullYear()
    : refDate.getFullYear();

  const year = date.getFullYear();
  const month = padTwo(date.getMonth() + 1);
  const day = padTwo(date.getDate());
  const hours = padTwo(date.getHours());
  const minutes = padTwo(date.getMinutes());
  if (year === referenceYear) {
    return `${month}-${day} ${hours}:${minutes}`;
  }
  return `${year}-${month}-${day} ${hours}:${minutes}`;
}

function normalizeVersionForCompare(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim().replace(/^v/i, '');
  return trimmed || null;
}

export interface ExpoConfigRuntimeLike {
  version?: unknown;
  runtimeVersion?: unknown;
}

/**
 * Resolve the effective runtime version from Expo config (`Constants.expoConfig`),
 * supporting literal strings as well as `{ policy: 'appVersion' }`.
 */
export function resolveConfiguredRuntimeVersion(
  expoConfig: ExpoConfigRuntimeLike | null | undefined,
): string | null {
  if (!expoConfig || typeof expoConfig !== 'object') {
    return null;
  }

  const rawRuntime = expoConfig.runtimeVersion;
  if (typeof rawRuntime === 'string') {
    const trimmed = rawRuntime.trim();
    return trimmed || null;
  }

  if (rawRuntime && typeof rawRuntime === 'object' && !Array.isArray(rawRuntime)) {
    const policy = (rawRuntime as {policy?: unknown}).policy;
    if (typeof policy === 'string' && policy.trim() === 'appVersion') {
      const version = expoConfig.version;
      if (typeof version === 'string' && version.trim()) {
        return version.trim();
      }
    }
  }

  return null;
}

/**
 * Format the native runtime base string with optional channel tag, e.g. `0.2.0 · production`.
 */
export function formatRuntimeBaseLabel(
  runtimeVersion: string | null | undefined,
  channel?: string | null,
  locale?: SupportedLocale,
): string {
  const targetLocale: SupportedLocale = locale ?? getActiveLocale();
  const cleanRuntime =
    typeof runtimeVersion === 'string' && runtimeVersion.trim()
      ? runtimeVersion.trim()
      : t('tools.update.otaUnknownRuntime', {lng: targetLocale});
  const cleanChannel = typeof channel === 'string' && channel.trim() ? channel.trim() : null;
  return cleanChannel ? `${cleanRuntime} · ${cleanChannel}` : cleanRuntime;
}

/**
 * Normalize and format runtime metadata from `expo-updates` for display on both iOS and Android.
 */
export function formatOtaRuntimeInfo(
  snapshot: OtaRuntimeSnapshot,
  localeOrOptions?: SupportedLocale | FormatOtaRuntimeInfoOptions,
): FormattedOtaMetadata {
  const options: FormatOtaRuntimeInfoOptions =
    typeof localeOrOptions === 'string'
      ? {locale: localeOrOptions}
      : (localeOrOptions ?? {});
  const targetLocale: SupportedLocale = options.locale ?? getActiveLocale();
  const rawRuntime =
    typeof snapshot.runtimeVersion === 'string' && snapshot.runtimeVersion.trim()
      ? snapshot.runtimeVersion.trim()
      : null;
  const cleanRuntime = rawRuntime ?? t('tools.update.otaUnknownRuntime', {lng: targetLocale});
  const cleanChannel =
    typeof snapshot.channel === 'string' && snapshot.channel.trim()
      ? snapshot.channel.trim()
      : null;
  const runtimeDisplayLabel = formatRuntimeBaseLabel(rawRuntime, cleanChannel, targetLocale);

  const normalizedInstalled = normalizeVersionForCompare(options.installedVersionName);
  const normalizedRuntime = normalizeVersionForCompare(rawRuntime);
  const runtimeMismatchTag =
    rawRuntime && normalizedInstalled && normalizedRuntime !== normalizedInstalled
      ? t('tools.update.otaRuntimeTag', {runtime: rawRuntime, lng: targetLocale})
      : null;

  if (!snapshot.isEnabled) {
    const parts = [t('tools.update.otaDisabled', {lng: targetLocale})];
    if (runtimeMismatchTag) {
      parts.push(runtimeMismatchTag);
    }
    return {
      mode: 'disabled',
      shortUpdateId: null,
      formattedCreatedAt: null,
      runtimeVersion: cleanRuntime,
      channel: cleanChannel,
      runtimeDisplayLabel,
      bundleSummaryLabel: parts.join(' · '),
    };
  }

  const shortUpdateId = formatOtaShortId(snapshot.updateId);
  const formattedCreatedAt = formatOtaTimestamp(snapshot.createdAt, options.now);
  const isOta = !snapshot.isEmbeddedLaunch && Boolean(shortUpdateId);

  if (isOta && shortUpdateId) {
    const parts = [t('tools.update.otaActive', {id: shortUpdateId, lng: targetLocale})];
    if (formattedCreatedAt) {
      parts.push(formattedCreatedAt);
    }
    if (cleanChannel) {
      parts.push(cleanChannel);
    }
    if (runtimeMismatchTag) {
      parts.push(runtimeMismatchTag);
    }

    return {
      mode: 'ota',
      shortUpdateId,
      formattedCreatedAt,
      runtimeVersion: cleanRuntime,
      channel: cleanChannel,
      runtimeDisplayLabel,
      bundleSummaryLabel: parts.join(' · '),
    };
  }

  const parts = [t('tools.update.otaEmbedded', {lng: targetLocale})];
  if (formattedCreatedAt) {
    parts.push(formattedCreatedAt);
  }
  if (cleanChannel) {
    parts.push(cleanChannel);
  }
  if (runtimeMismatchTag) {
    parts.push(runtimeMismatchTag);
  }

  return {
    mode: 'embedded',
    shortUpdateId,
    formattedCreatedAt,
    runtimeVersion: cleanRuntime,
    channel: cleanChannel,
    runtimeDisplayLabel,
    bundleSummaryLabel: parts.join(' · '),
  };
}

/**
 * Only Android checks `android-latest.json` for a full native APK before checking EAS OTA.
 */
export function shouldCheckNativePackageFirst(platform: UpdatePlatform): boolean {
  return platform === 'android';
}

/**
 * Decide whether the app should proceed to check EAS OTA updates:
 * - If OTA is disabled (e.g. __DEV__, Web, Updates.isEnabled === false): never check.
 * - On Android: native full APK update (`available`) always takes priority and skips OTA;
 *   when no newer native APK exists (`up-to-date`, `no-release`, `error`, `skipped`), check EAS OTA.
 * - On iOS: check EAS OTA directly.
 * - On other platforms (e.g. Web): skip OTA.
 */
export function decideUpdateOrchestration(
  input: UpdateOrchestrationInput,
): UpdateOrchestrationDecision {
  if (!input.otaEnabled) {
    return {shouldCheckOta: false, reason: 'ota-disabled'};
  }

  if (input.platform === 'ios') {
    return {shouldCheckOta: true, reason: 'ios-direct-ota'};
  }

  if (input.platform === 'android') {
    if (input.nativeOutcome === 'available') {
      return {shouldCheckOta: false, reason: 'native-update-takes-priority'};
    }
    return {shouldCheckOta: true, reason: 'android-no-native-update'};
  }

  return {shouldCheckOta: false, reason: 'unsupported-platform'};
}
