import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {AlertCircle, ClipboardPaste, Cpu, Eye, EyeOff} from 'lucide-react-native';
import React, {useMemo, useState} from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  SERVER_PRESETS,
  getPresetDefaultShard,
  normalizeServerUrl,
  resolveApiRoot,
  resolveWsUrl,
  type ServerPresetId,
} from '@core/screeps-routing';
import {AppIcon} from '@/components/AppIcon';
import {GroupedSection} from '@/components/GroupedSection';
import {SegmentedControl} from '@/components/SegmentedControl';
import {useAuthStore} from '@/stores/useAuthStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const SERVER_SEGMENTS: Array<{value: ServerPresetId; label: string}> = [
  {value: 'official', label: '正式服'},
  {value: 'season', label: '赛季服'},
  {value: 'ptr', label: 'PTR'},
  {value: 'custom', label: '自定义'},
];

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export default function LoginScreen() {
  const {palette} = useTheme();
  const initialPreset = useAuthStore(s => s.serverPreset);
  const initialUrl = useAuthStore(s => s.serverUrl);
  const connecting = useAuthStore(s => s.connecting);
  const error = useAuthStore(s => s.error);
  const clearError = useAuthStore(s => s.clearError);
  const loginWithToken = useAuthStore(s => s.loginWithToken);
  const enterDemoMode = useAuthStore(s => s.enterDemoMode);

  const [preset, setPreset] = useState<ServerPresetId>(initialPreset || 'official');
  const [customUrl, setCustomUrl] = useState<string>(
    initialPreset === 'custom' ? initialUrl : 'https://screeps.com',
  );
  const [token, setToken] = useState<string>('');
  const [showToken, setShowToken] = useState<boolean>(false);

  const activeServerUrl = useMemo(() => {
    if (preset === 'custom') return customUrl;
    const found = SERVER_PRESETS.find(item => item.id === preset);
    return found?.serverUrl ?? 'https://screeps.com';
  }, [customUrl, preset]);

  const endpointPreview = useMemo(() => {
    try {
      const normalized = normalizeServerUrl(activeServerUrl);
      const shard = getPresetDefaultShard(preset, normalized);
      return {
        apiRoot: resolveApiRoot(shard, normalized),
        wsUrl: resolveWsUrl(normalized),
      };
    } catch {
      return null;
    }
  }, [activeServerUrl, preset]);

  const handleSelectPreset = (nextPreset: ServerPresetId) => {
    clearError();
    setPreset(nextPreset);
  };

  const handlePasteToken = async () => {
    void Haptics.selectionAsync();
    const text = await Clipboard.getStringAsync();
    if (text?.trim()) {
      setToken(text.trim());
      clearError();
    }
  };

  const handleConnect = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const ok = await loginWithToken({
      preset,
      serverUrl: activeServerUrl,
      token,
    });
    if (ok) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  };

  const handleEnterDemo = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    enterDemoMode();
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex1}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.brandHeader}>
            <View style={[styles.logoBox, {backgroundColor: palette.accentSoft}]}>
              <AppIcon
                sf="cpu"
                size={28}
                weight="semibold"
                color={palette.accent}
                fallback={<Cpu size={28} color={palette.accent} />}
              />
            </View>
            <Text style={[styles.title, {color: palette.textPrimary}]}>Screeps Mobile</Text>
            <Text style={[styles.subtitle, {color: palette.textSecondary}]}>
              直连官方或自建服务器，安全掌控帝国实时状态
            </Text>
          </View>

          <View style={styles.segmentWrap}>
            <Text style={[styles.sectionHeader, {color: palette.textSecondary}]}>服务器</Text>
            <SegmentedControl
              options={SERVER_SEGMENTS}
              value={preset}
              onChange={handleSelectPreset}
            />
          </View>

          <GroupedSection
            title="鉴权凭据"
            footer="Token 仅加密保存在本机系统钥匙串中，直接连接目标服务器，绝不经过第三方中转或消耗 Memory 额度。">
            {preset === 'custom' ? (
              <View>
                <View style={styles.formRow}>
                  <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>服务器地址</Text>
                  <TextInput
                    value={customUrl}
                    onChangeText={text => {
                      setCustomUrl(text);
                      clearError();
                    }}
                    placeholder="https://screeps.com"
                    placeholderTextColor={palette.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    style={[styles.inlineInput, {color: palette.textPrimary}]}
                  />
                </View>
                <View style={[styles.insetDivider, {backgroundColor: palette.separator}]} />
              </View>
            ) : null}

            {endpointPreview ? (
              <View>
                <View style={styles.endpointRow}>
                  <Text style={[styles.endpointLabel, {color: palette.textSecondary}]}>REST</Text>
                  <Text style={[styles.endpointValue, {color: palette.textMuted}]} numberOfLines={1}>
                    {endpointPreview.apiRoot}
                  </Text>
                </View>
                <View style={styles.endpointRow}>
                  <Text style={[styles.endpointLabel, {color: palette.textSecondary}]}>WS</Text>
                  <Text style={[styles.endpointValue, {color: palette.textMuted}]} numberOfLines={1}>
                    {endpointPreview.wsUrl}
                  </Text>
                </View>
                <View style={[styles.insetDivider, {backgroundColor: palette.separator}]} />
              </View>
            ) : null}

            <View style={styles.tokenHeaderRow}>
              <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>Auth Token</Text>
              <Pressable
                accessibilityRole="button"
                onPress={handlePasteToken}
                style={({pressed}) => [styles.pasteBtn, {opacity: pressed ? 0.6 : 1}]}>
                <AppIcon
                  sf="doc.on.clipboard"
                  size={14}
                  color={palette.accent}
                  fallback={<ClipboardPaste size={14} color={palette.accent} />}
                />
                <Text style={[styles.pasteBtnText, {color: palette.accent}]}>粘贴</Text>
              </Pressable>
            </View>

            <View style={styles.tokenInputRow}>
              <TextInput
                value={token}
                onChangeText={text => {
                  setToken(text);
                  clearError();
                }}
                placeholder="输入官方 Account · Auth Tokens 令牌"
                placeholderTextColor={palette.textMuted}
                secureTextEntry={!showToken}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="go"
                onSubmitEditing={handleConnect}
                style={[styles.tokenInput, {color: palette.textPrimary}]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showToken ? '隐藏 Token' : '显示 Token'}
                onPress={() => setShowToken(v => !v)}
                style={({pressed}) => [styles.eyeBtn, {opacity: pressed ? 0.6 : 1}]}>
                {showToken ? (
                  <AppIcon
                    sf="eye.slash"
                    size={17}
                    color={palette.textSecondary}
                    fallback={<EyeOff size={18} color={palette.textSecondary} />}
                  />
                ) : (
                  <AppIcon
                    sf="eye"
                    size={17}
                    color={palette.textSecondary}
                    fallback={<Eye size={18} color={palette.textSecondary} />}
                  />
                )}
              </Pressable>
            </View>
          </GroupedSection>

          {error ? (
            <View style={[styles.errorBox, {backgroundColor: palette.dangerSoft}]}>
              <AppIcon
                sf="exclamationmark.circle"
                size={16}
                color={palette.danger}
                fallback={<AlertCircle size={16} color={palette.danger} />}
              />
              <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.actionsWrap}>
            <Pressable
              accessibilityRole="button"
              disabled={connecting}
              onPress={handleConnect}
              style={({pressed}) => [
                styles.connectBtn,
                {
                  backgroundColor: palette.accent,
                  opacity: connecting ? 0.72 : pressed ? 0.85 : 1,
                },
              ]}>
              {connecting ? (
                <ActivityIndicator size="small" color={palette.accentText} />
              ) : (
                <Text style={[styles.connectBtnText, {color: palette.accentText}]}>连接官方服</Text>
              )}
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={handleEnterDemo}
              style={({pressed}) => [styles.demoTextBtn, {opacity: pressed ? 0.6 : 1}]}>
              <Text style={[styles.demoTextBtnLabel, {color: palette.accent}]}>先用演示数据体验</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flex1: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.xxl,
    gap: SPACING.xl,
  },
  brandHeader: {
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
  },
  logoBox: {
    width: 60,
    height: 60,
    borderRadius: 16,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    ...TYPOGRAPHY.largeTitle,
    fontSize: 30,
    textAlign: 'center',
  },
  subtitle: {
    ...TYPOGRAPHY.subhead,
    textAlign: 'center',
  },
  segmentWrap: {
    gap: SPACING.sm,
  },
  sectionHeader: {
    ...TYPOGRAPHY.sectionHeader,
    paddingHorizontal: SPACING.lg,
  },
  formRow: {
    minHeight: 48,
    paddingHorizontal: SPACING.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  rowLabel: {
    ...TYPOGRAPHY.body,
    fontWeight: '500',
  },
  inlineInput: {
    flex: 1,
    fontSize: 15,
    textAlign: 'right',
    paddingVertical: 10,
  },
  endpointRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: 10,
    paddingBottom: 2,
    gap: SPACING.md,
  },
  endpointLabel: {
    fontSize: 12,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  endpointValue: {
    flex: 1,
    fontSize: 12,
    fontFamily: MONO_FONT,
    textAlign: 'right',
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
    marginTop: 8,
  },
  tokenHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: SPACING.lg,
    paddingRight: SPACING.sm,
    paddingTop: 6,
  },
  pasteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 44,
    paddingHorizontal: SPACING.sm,
  },
  pasteBtnText: {
    fontSize: 15,
    fontWeight: '500',
  },
  tokenInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: SPACING.lg,
    paddingRight: 4,
    paddingBottom: 6,
    minHeight: 48,
  },
  tokenInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 10,
  },
  eyeBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  actionsWrap: {
    gap: SPACING.sm,
  },
  connectBtn: {
    minHeight: 50,
    borderRadius: 14,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectBtnText: {
    fontSize: 17,
    fontWeight: '600',
  },
  demoTextBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoTextBtnLabel: {
    fontSize: 15,
    fontWeight: '500',
  },
});
