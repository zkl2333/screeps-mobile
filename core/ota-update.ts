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
  runtimeVersion?: string | null;
  channel?: string | null;
  isEmergencyLaunch?: boolean;
}

export interface FormattedOtaMetadata {
  mode: OtaBundleMode;
  shortUpdateId: string | null;
  formattedDate: string | null;
  patchDisplayLabel: string | null;
}

export interface FormatOtaRuntimeInfoOptions {
  now?: Date | string | number;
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

export interface PlatformUpdateUiPolicy {
  /** Whether to expose manual in-app update controls in Account. */
  showManualUpdateCheck: boolean;
  /** Whether to present an interactive restart banner when an OTA update finishes downloading. */
  showOtaReadyBanner: boolean;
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

/**
 * Format an update creation date into a compact, deterministic local timestamp string:
 * - Same calendar year as `now`: `MM-DD HH:mm` (e.g. `12-11 20:05`)
 * - Different calendar year from `now`: `YYYY-MM-DD HH:mm` (e.g. `2025-12-11 20:05`)
 * Returns `null` for missing or invalid dates.
 */
export function formatOtaDate(
  createdAt: Date | string | number | null | undefined,
  now: Date | string | number = new Date(),
): string | null {
  if (
    createdAt === null ||
    createdAt === undefined ||
    (typeof createdAt === 'string' && !createdAt.trim())
  ) {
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
 * Normalize runtime metadata from `expo-updates` and derive the optional sibling Patch display
 * label (`01a26557 · 12-11 21:40`, or `01a26557` when date is unavailable) only when an OTA patch
 * bundle is actively running.
 */
export function formatOtaRuntimeInfo(
  snapshot: OtaRuntimeSnapshot,
  options: FormatOtaRuntimeInfoOptions = {},
): FormattedOtaMetadata {
  if (!snapshot.isEnabled) {
    return {
      mode: 'disabled',
      shortUpdateId: null,
      formattedDate: null,
      patchDisplayLabel: null,
    };
  }

  const shortUpdateId = formatOtaShortId(snapshot.updateId);
  const formattedDate = formatOtaDate(snapshot.createdAt, options.now);
  const isOta = !snapshot.isEmbeddedLaunch && Boolean(shortUpdateId);

  if (isOta && shortUpdateId) {
    return {
      mode: 'ota',
      shortUpdateId,
      formattedDate,
      patchDisplayLabel: formattedDate ? `${shortUpdateId} · ${formattedDate}` : shortUpdateId,
    };
  }

  return {
    mode: 'embedded',
    shortUpdateId,
    formattedDate,
    patchDisplayLabel: null,
  };
}

/**
 * Determine platform-appropriate update UI behavior:
 * - On iOS: keep OTA updates completely silent (background fetch only, applied automatically on
 *   next launch) without surfacing manual "Check for Updates" controls or restart prompts.
 * - On Android / other platforms: allow manual update checks and the non-blocking restart banner.
 */
export function getPlatformUpdateUiPolicy(
  platform: UpdatePlatform,
): PlatformUpdateUiPolicy {
  if (platform === 'ios') {
    return {
      showManualUpdateCheck: false,
      showOtaReadyBanner: false,
    };
  }
  return {
    showManualUpdateCheck: true,
    showOtaReadyBanner: true,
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
