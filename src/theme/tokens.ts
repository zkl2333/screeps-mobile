export type ThemeAppearance = 'dark' | 'light';
export type ThemePreference = 'system' | 'dark' | 'light';

export interface ThemePalette {
  appearance: ThemeAppearance;
  bgBase: string;
  bgElevated: string;
  bgCard: string;
  bgTertiary: string;
  bgInput: string;
  bgMuted: string;
  bgPressed: string;
  separator: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  purple: string;
  purpleSoft: string;
  segmentedBg: string;
  segmentedActive: string;
  progressTrack: string;
  grabber: string;
  terminalBg: string;
  terminalErrorBg: string;
  terminalResultBg: string;
  tabBarBg: string;
  tabBarBorder: string;
}

export const DARK_PALETTE: ThemePalette = {
  appearance: 'dark',
  bgBase: '#000000',
  bgElevated: '#1C1C1E',
  bgCard: '#1C1C1E',
  bgTertiary: '#2C2C2E',
  bgInput: 'rgba(118, 118, 128, 0.24)',
  bgMuted: 'rgba(118, 118, 128, 0.18)',
  bgPressed: 'rgba(255, 255, 255, 0.08)',
  separator: 'rgba(84, 84, 88, 0.48)',
  border: 'rgba(84, 84, 88, 0.48)',
  borderStrong: 'rgba(84, 84, 88, 0.65)',
  textPrimary: '#FFFFFF',
  textSecondary: 'rgba(235, 235, 245, 0.62)',
  textMuted: 'rgba(235, 235, 245, 0.38)',
  accent: '#0A84FF',
  accentSoft: 'rgba(10, 132, 255, 0.16)',
  accentText: '#FFFFFF',
  success: '#30D158',
  successSoft: 'rgba(48, 209, 88, 0.16)',
  warning: '#FF9F0A',
  warningSoft: 'rgba(255, 159, 10, 0.16)',
  danger: '#FF453A',
  dangerSoft: 'rgba(255, 69, 58, 0.16)',
  purple: '#BF5AF2',
  purpleSoft: 'rgba(191, 90, 242, 0.18)',
  segmentedBg: 'rgba(118, 118, 128, 0.24)',
  segmentedActive: '#3A3A3C',
  progressTrack: 'rgba(118, 118, 128, 0.28)',
  grabber: 'rgba(235, 235, 245, 0.30)',
  terminalBg: '#000000',
  terminalErrorBg: 'rgba(255, 69, 58, 0.10)',
  terminalResultBg: 'rgba(10, 132, 255, 0.08)',
  tabBarBg: '#1C1C1E',
  tabBarBorder: 'rgba(84, 84, 88, 0.48)',
};

export const LIGHT_PALETTE: ThemePalette = {
  appearance: 'light',
  bgBase: '#F2F2F7',
  bgElevated: '#F2F2F7',
  bgCard: '#FFFFFF',
  bgTertiary: '#E5E5EA',
  bgInput: 'rgba(118, 118, 128, 0.12)',
  bgMuted: 'rgba(118, 118, 128, 0.12)',
  bgPressed: 'rgba(0, 0, 0, 0.05)',
  separator: 'rgba(60, 60, 67, 0.16)',
  border: 'rgba(60, 60, 67, 0.16)',
  borderStrong: 'rgba(60, 60, 67, 0.26)',
  textPrimary: '#000000',
  textSecondary: 'rgba(60, 60, 67, 0.64)',
  textMuted: 'rgba(60, 60, 67, 0.38)',
  accent: '#007AFF',
  accentSoft: 'rgba(0, 122, 255, 0.12)',
  accentText: '#FFFFFF',
  success: '#34C759',
  successSoft: 'rgba(52, 199, 89, 0.14)',
  warning: '#FF9500',
  warningSoft: 'rgba(255, 149, 0, 0.14)',
  danger: '#FF3B30',
  dangerSoft: 'rgba(255, 59, 48, 0.12)',
  purple: '#AF52DE',
  purpleSoft: 'rgba(175, 82, 222, 0.14)',
  segmentedBg: 'rgba(118, 118, 128, 0.12)',
  segmentedActive: '#FFFFFF',
  progressTrack: 'rgba(118, 118, 128, 0.18)',
  grabber: 'rgba(60, 60, 67, 0.28)',
  terminalBg: '#F2F2F7',
  terminalErrorBg: 'rgba(255, 59, 48, 0.07)',
  terminalResultBg: 'rgba(0, 122, 255, 0.06)',
  tabBarBg: '#FFFFFF',
  tabBarBorder: 'rgba(60, 60, 67, 0.16)',
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const RADIUS = {
  sm: 10,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export const TYPOGRAPHY = {
  largeTitle: {
    fontSize: 34,
    fontWeight: '700' as const,
    letterSpacing: -0.5,
    lineHeight: 40,
  },
  title2: {
    fontSize: 22,
    fontWeight: '700' as const,
    letterSpacing: -0.3,
    lineHeight: 28,
  },
  headline: {
    fontSize: 17,
    fontWeight: '600' as const,
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  body: {
    fontSize: 16,
    fontWeight: '400' as const,
    lineHeight: 22,
  },
  subhead: {
    fontSize: 15,
    fontWeight: '400' as const,
    lineHeight: 20,
  },
  footnote: {
    fontSize: 13,
    fontWeight: '400' as const,
    lineHeight: 18,
  },
  sectionHeader: {
    fontSize: 13,
    fontWeight: '600' as const,
    letterSpacing: -0.05,
    lineHeight: 18,
  },
  caption: {
    fontSize: 12,
    fontWeight: '400' as const,
    lineHeight: 16,
  },
} as const;
