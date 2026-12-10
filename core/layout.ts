export interface FloatingBottomOffsetOptions {
  platform: string;
  bottomInset: number;
  hasTabBar: boolean;
  extraGap?: number;
}

/**
 * Computes consistent bottom clearance for floating overlays/sheets above
 * either iOS 26/27 Liquid Glass NativeTabs, Android bottom tabs, or full-screen
 * standalone routes without a tab bar.
 *
 * On iOS with NativeTabs (UITabBarController), `useSafeAreaInsets().bottom`
 * already includes the full floating tab bar height (~83pt when >= 60pt).
 */
export function computeFloatingBottomOffset({
  platform,
  bottomInset,
  hasTabBar,
  extraGap = 0,
}: FloatingBottomOffsetOptions): number {
  const safeBottom = Number.isFinite(bottomInset) ? Math.max(0, bottomInset) : 0;
  const extra = Number.isFinite(extraGap) ? extraGap : 0;

  if (!hasTabBar) {
    return Math.max(safeBottom, 12) + 6 + extra;
  }

  if (platform === 'ios') {
    const base = safeBottom >= 60 ? safeBottom + 8 : Math.max(safeBottom, 34) + 56;
    return base + extra;
  }

  return Math.max(safeBottom, 8) + 60 + extra;
}
