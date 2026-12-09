import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  AlertCircle,
  ClipboardPaste,
  Cpu,
  Eye,
  EyeOff,
  Lock,
  Play,
  Server,
} from 'lucide-react-native';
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
import {useAuthStore} from '@/stores/useAuthStore';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const SERVER_SEGMENTS: Array<{id: ServerPresetId; label: string}> = [
  {id: 'official', label: '正式服'},
  {id: 'season', label: '赛季服'},
  {id: 'ptr', label: 'PTR'},
  {id: 'custom', label: '自定义'},
];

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
    void Haptics.selectionAsync();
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
            <View style={[styles.logoBox, {backgroundColor: palette.accentSoft, borderColor: `${palette.accent}55`}]}>
              <Cpu size={28} color={palette.accent} />
            </View>
            <View style={styles.brandTextWrap}>
              <Text style={[styles.title, {color: palette.textPrimary}]}>Screeps Mobile</Text>
              <Text style={[styles.subtitle, {color: palette.textMuted}]}>
                纯官方直连战术指挥终端 · 零第三方中转
              </Text>
            </View>
          </View>

          <View style={[styles.card, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
            <View style={styles.sectionHeader}>
              <Server size={16} color={palette.accent} />
              <Text style={[styles.sectionTitle, {color: palette.textPrimary}]}>选择官方或自建服务器</Text>
            </View>

            <View style={[styles.segmentedRow, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
              {SERVER_SEGMENTS.map(seg => {
                const selected = preset === seg.id;
                return (
                  <Pressable
                    key={seg.id}
                    accessibilityRole="button"
                    accessibilityState={{selected}}
                    onPress={() => handleSelectPreset(seg.id)}
                    style={[
                      styles.segmentItem,
                      selected && {backgroundColor: palette.accent, shadowColor: palette.accent},
                    ]}>
                    <Text
                      style={[
                        styles.segmentLabel,
                        {color: selected ? palette.accentText : palette.textSecondary},
                      ]}
                      numberOfLines={1}>
                      {seg.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {preset === 'custom' ? (
              <View style={styles.inputGroup}>
                <Text style={[styles.fieldLabel, {color: palette.textSecondary}]}>服务器 URL</Text>
                <TextInput
                  value={customUrl}
                  onChangeText={text => {
                    setCustomUrl(text);
                    clearError();
                  }}
                  placeholder="https://screeps.com 或自建私服地址"
                  placeholderTextColor={palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  style={[
                    styles.input,
                    {
                      backgroundColor: palette.bgInput,
                      borderColor: palette.borderStrong,
                      color: palette.textPrimary,
                    },
                  ]}
                />
              </View>
            ) : null}

            {endpointPreview ? (
              <View style={[styles.previewBox, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
                <Text style={[styles.previewText, {color: palette.textMuted}]} numberOfLines={1}>
                  REST: {endpointPreview.apiRoot}
                </Text>
                <Text style={[styles.previewText, {color: palette.textMuted}]} numberOfLines={1}>
                  WS: {endpointPreview.wsUrl}
                </Text>
              </View>
            ) : null}

            <View style={styles.inputGroup}>
              <View style={styles.labelRow}>
                <Text style={[styles.fieldLabel, {color: palette.textSecondary}]}>Auth Token</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={handlePasteToken}
                  style={styles.pasteBtn}>
                  <ClipboardPaste size={14} color={palette.accent} />
                  <Text style={[styles.pasteBtnText, {color: palette.accent}]}>粘贴</Text>
                </Pressable>
              </View>

              <View
                style={[
                  styles.tokenInputWrap,
                  {backgroundColor: palette.bgInput, borderColor: palette.borderStrong},
                ]}>
                <TextInput
                  value={token}
                  onChangeText={text => {
                    setToken(text);
                    clearError();
                  }}
                  placeholder="输入官方 Account -> Auth Tokens 令牌"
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
                  style={styles.eyeBtn}>
                  {showToken ? (
                    <EyeOff size={18} color={palette.textMuted} />
                  ) : (
                    <Eye size={18} color={palette.textMuted} />
                  )}
                </Pressable>
              </View>
            </View>

            <View style={[styles.securityNote, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
              <Lock size={14} color={palette.success} />
              <Text style={[styles.securityText, {color: palette.textMuted}]}>
                Token 仅加密保存在本机系统钥匙串中，直接连接官方服务器；绝不经过第三方中转，也绝不读取 Memory 额度。
              </Text>
            </View>

            {error ? (
              <View style={[styles.errorBox, {backgroundColor: palette.dangerSoft, borderColor: palette.danger}]}>
                <AlertCircle size={16} color={palette.danger} />
                <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              disabled={connecting}
              onPress={handleConnect}
              style={({pressed}) => [
                styles.connectBtn,
                {
                  backgroundColor: palette.accent,
                  opacity: connecting ? 0.72 : pressed ? 0.88 : 1,
                },
              ]}>
              {connecting ? (
                <ActivityIndicator size="small" color={palette.accentText} />
              ) : (
                <Text style={[styles.connectBtnText, {color: palette.accentText}]}>连接官方服</Text>
              )}
            </Pressable>
          </View>

          <View style={styles.demoFooter}>
            <Text style={[styles.demoHint, {color: palette.textMuted}]}>
              手头暂时没有 Auth Token？可先使用内置多 shard 模拟数据预览界面
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={handleEnterDemo}
              style={({pressed}) => [
                styles.demoBtn,
                {
                  backgroundColor: palette.bgCard,
                  borderColor: palette.borderStrong,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}>
              <Play size={16} color={palette.violet} />
              <Text style={[styles.demoBtnText, {color: palette.textPrimary}]}>先用演示数据体验</Text>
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  logoBox: {
    width: 56,
    height: 56,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTextWrap: {
    flex: 1,
    gap: 4,
  },
  title: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 13,
    fontWeight: '500',
  },
  card: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  segmentedRow: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 4,
  },
  segmentItem: {
    flex: 1,
    minHeight: 38,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  segmentLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  inputGroup: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  pasteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 8,
  },
  pasteBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  input: {
    minHeight: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    fontSize: 14,
  },
  tokenInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingLeft: SPACING.md,
    paddingRight: 4,
  },
  tokenInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 10,
  },
  eyeBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewBox: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 2,
  },
  previewText: {
    fontSize: 11,
    fontFamily: Platform.select({ios: 'Menlo', android: 'monospace'}),
  },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  securityText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  connectBtn: {
    minHeight: 50,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  connectBtnText: {
    fontSize: 16,
    fontWeight: '700',
  },
  demoFooter: {
    gap: SPACING.sm,
    alignItems: 'center',
  },
  demoHint: {
    fontSize: 12,
    textAlign: 'center',
  },
  demoBtn: {
    width: '100%',
    minHeight: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  demoBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
});
