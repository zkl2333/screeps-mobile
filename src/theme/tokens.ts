export type ThemeAppearance = 'dark' | 'light';
export type ThemePreference = 'system' | 'dark' | 'light';

export interface ThemePalette {
  appearance: ThemeAppearance;
  bgBase: string;
  bgElevated: string;
  bgCard: string;
  bgInput: string;
  bgMuted: string;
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
  violet: string;
  violetSoft: string;
  terminalBg: string;
  terminalErrorBg: string;
  terminalResultBg: string;
  tabBarBg: string;
  tabBarBorder: string;
}

export const DARK_PALETTE: ThemePalette = {
  appearance: 'dark',
  bgBase: '#0B0E14',
  bgElevated: '#121722',
  bgCard: '#171E2C',
  bgInput: '#101520',
  bgMuted: '#1E2738',
  border: 'rgba(148, 163, 184, 0.16)',
  borderStrong: 'rgba(148, 163, 184, 0.30)',
  textPrimary: '#F1F5F9',
  textSecondary: '#CBD5E1',
  textMuted: '#8B9BB4',
  accent: '#38BDF8',
  accentSoft: 'rgba(56, 189, 248, 0.15)',
  accentText: '#082F49',
  success: '#34D399',
  successSoft: 'rgba(52, 211, 153, 0.15)',
  warning: '#FBBF24',
  warningSoft: 'rgba(251, 191, 36, 0.15)',
  danger: '#FB7185',
  dangerSoft: 'rgba(251, 113, 133, 0.16)',
  violet: '#A78BFA',
  violetSoft: 'rgba(167, 139, 250, 0.16)',
  terminalBg: '#0E131D',
  terminalErrorBg: 'rgba(251, 113, 133, 0.12)',
  terminalResultBg: 'rgba(56, 189, 248, 0.10)',
  tabBarBg: '#101520',
  tabBarBorder: 'rgba(148, 163, 184, 0.16)',
};

export const LIGHT_PALETTE: ThemePalette = {
  appearance: 'light',
  bgBase: '#F2F4F8',
  bgElevated: '#FFFFFF',
  bgCard: '#FFFFFF',
  bgInput: '#F8FAFC',
  bgMuted: '#E6ECF5',
  border: 'rgba(15, 23, 42, 0.10)',
  borderStrong: 'rgba(15, 23, 42, 0.20)',
  textPrimary: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',
  accent: '#0284C7',
  accentSoft: 'rgba(2, 132, 199, 0.12)',
  accentText: '#FFFFFF',
  success: '#059669',
  successSoft: 'rgba(5, 150, 105, 0.12)',
  warning: '#D97706',
  warningSoft: 'rgba(217, 119, 6, 0.12)',
  danger: '#E11D48',
  dangerSoft: 'rgba(225, 29, 72, 0.11)',
  violet: '#7C3AED',
  violetSoft: 'rgba(124, 58, 237, 0.12)',
  terminalBg: '#F8FAFC',
  terminalErrorBg: 'rgba(225, 29, 72, 0.08)',
  terminalResultBg: 'rgba(2, 132, 199, 0.08)',
  tabBarBg: '#FFFFFF',
  tabBarBorder: 'rgba(15, 23, 42, 0.10)',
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
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;
