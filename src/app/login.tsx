import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ClipboardPaste,
  Cpu,
  Eye,
  EyeOff,
  Wifi,
} from 'lucide-react-native';
import React, {useEffect, useMemo, useState} from 'react';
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

import {ScreepsApiClient} from '@core/screeps-api';
import {
  SERVER_PRESETS,
  formatServerDisplayHost,
  getPresetDefaultShard,
  normalizeServerUrl,
  resolveApiRoot,
  resolveWsUrl,
  type ServerPresetId,
} from '@core/screeps-routing';
import {AppIcon} from '@/components/AppIcon';
import {GroupedRow} from '@/components/GroupedRow';
import {GroupedSection} from '@/components/GroupedSection';
import {PlayerBadge} from '@/components/PlayerBadge';
import {SegmentedControl} from '@/components/SegmentedControl';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import type {ProfileAuthMode} from '@/storage/secure-storage';
import {useAuthStore} from '@/stores/useAuthStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export default function LoginScreen() {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const router = useRouter();

  const serverSegments = useMemo<Array<{value: ServerPresetId; label: string}>>(
    () => [
      {value: 'official', label: t('screens.login.serverSegments.official')},
      {value: 'season', label: t('screens.login.serverSegments.season')},
      {value: 'ptr', label: t('screens.login.serverSegments.ptr')},
      {value: 'custom', label: t('screens.login.serverSegments.custom')},
    ],
    [t],
  );

  const authModeSegments = useMemo<Array<{value: ProfileAuthMode; label: string}>>(
    () => [
      {value: 'token', label: t('screens.login.authModes.token')},
      {value: 'password', label: t('screens.login.authModes.password')},
    ],
    [t],
  );

  const mode = useAuthStore(s => s.mode);
  const profiles = useAuthStore(s => s.profiles);
  const addingProfile = useAuthStore(s => s.addingProfile);
  const editingProfileId = useAuthStore(s => s.editingProfileId);
  const initialPreset = useAuthStore(s => s.serverPreset);
  const initialUrl = useAuthStore(s => s.serverUrl);
  const connecting = useAuthStore(s => s.connecting);
  const error = useAuthStore(s => s.error);

  const clearError = useAuthStore(s => s.clearError);
  const cancelAddProfile = useAuthStore(s => s.cancelAddProfile);
  const loginWithToken = useAuthStore(s => s.loginWithToken);
  const loginWithPassword = useAuthStore(s => s.loginWithPassword);
  const switchProfile = useAuthStore(s => s.switchProfile);
  const enterDemoMode = useAuthStore(s => s.enterDemoMode);

  const editingProfile = useMemo(
    () => (editingProfileId ? profiles.find(p => p.id === editingProfileId) ?? null : null),
    [editingProfileId, profiles],
  );

  const [preset, setPreset] = useState<ServerPresetId>(
    editingProfile?.serverPreset ?? (addingProfile ? 'official' : initialPreset || 'official'),
  );
  const [customUrl, setCustomUrl] = useState<string>(
    editingProfile?.serverPreset === 'custom'
      ? editingProfile.serverUrl
      : initialPreset === 'custom' && !addingProfile
        ? initialUrl
        : 'http://192.168.1.10:21025',
  );
  const [authMode, setAuthMode] = useState<ProfileAuthMode>(
    editingProfile?.authMode ?? (preset === 'custom' ? 'password' : 'token'),
  );
  const [showManualAuthToggle, setShowManualAuthToggle] = useState<boolean>(
    editingProfile?.authMode === 'password',
  );
  const [token, setToken] = useState<string>('');
  const [showToken, setShowToken] = useState<boolean>(false);
  const [email, setEmail] = useState<string>(editingProfile?.username ?? '');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);

  const [testingConn, setTestingConn] = useState(false);
  const [connTestResult, setConnTestResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  useEffect(() => {
    if (editingProfile) {
      setPreset(editingProfile.serverPreset);
      if (editingProfile.serverPreset === 'custom') {
        setCustomUrl(editingProfile.serverUrl);
      }
      setAuthMode(editingProfile.authMode);
      setShowManualAuthToggle(editingProfile.authMode === 'password');
      setEmail(editingProfile.username);
    }
  }, [editingProfile]);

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
        normalized,
        apiRoot: resolveApiRoot(shard, normalized),
        wsUrl: resolveWsUrl(normalized),
      };
    } catch {
      return null;
    }
  }, [activeServerUrl, preset]);

  const canChoosePasswordAuth = preset === 'custom' || showManualAuthToggle;

  const handleSelectPreset = (nextPreset: ServerPresetId) => {
    clearError();
    setConnTestResult(null);
    setPreset(nextPreset);
    if (nextPreset !== 'custom' && !showManualAuthToggle) {
      setAuthMode('token');
    }
  };

  const handlePasteToken = async () => {
    void Haptics.selectionAsync();
    const text = await Clipboard.getStringAsync();
    if (text?.trim()) {
      setToken(text.trim());
      clearError();
    }
  };

  const handleTestConnection = async () => {
    if (!endpointPreview) {
      setConnTestResult({ok: false, text: t('screens.login.invalidUrl')});
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setTestingConn(true);
    setConnTestResult(null);
    try {
      const api = new ScreepsApiClient({
        serverUrl: endpointPreview.normalized,
        timeoutMs: 8000,
      });
      const ver = await api.getServerVersion();
      const parts: string[] = [t('screens.login.testSuccess')];
      if (ver.packageVersion) parts.push(`v${ver.packageVersion}`);
      if (ver.protocol !== undefined) {
        parts.push(t('screens.login.testProtocol', {protocol: ver.protocol}));
      }
      if (ver.users !== undefined) {
        parts.push(t('screens.login.testUsers', {count: ver.users}));
      }
      if (ver.useNativeAuth) parts.push(t('screens.login.testNativeAuth'));
      setConnTestResult({ok: true, text: parts.join(' · ')});
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err: any) {
      setConnTestResult({
        ok: false,
        text: err?.message ? String(err.message) : t('screens.login.testFailed'),
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setTestingConn(false);
    }
  };

  const handleConnect = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const ok =
      authMode === 'password' && canChoosePasswordAuth
        ? await loginWithPassword({
            preset,
            serverUrl: activeServerUrl,
            email,
            password,
            profileId: editingProfile?.id ?? null,
          })
        : await loginWithToken({
            preset,
            serverUrl: activeServerUrl,
            token,
            profileId: editingProfile?.id ?? null,
          });

    if (ok) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  };

  const handleCancelAdd = () => {
    void Haptics.selectionAsync();
    cancelAddProfile();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/account');
    }
  };

  const handleEnterDemo = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    enterDemoMode();
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top', 'bottom']}>
      {addingProfile && mode !== 'unauthenticated' ? (
        <View style={styles.modalNavBar}>
          <Pressable
            accessibilityRole="button"
            onPress={handleCancelAdd}
            style={({pressed}) => [styles.navBackBtn, {opacity: pressed ? 0.6 : 1}]}>
            <AppIcon
              sf="chevron.left"
              size={18}
              weight="semibold"
              color={palette.accent}
              fallback={<ChevronLeft size={20} color={palette.accent} />}
            />
            <Text style={[styles.navBackText, {color: palette.accent}]}>
              {t('screens.login.backToAccount')}
            </Text>
          </Pressable>
        </View>
      ) : null}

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
            <Text style={[styles.title, {color: palette.textPrimary}]}>
              {editingProfile
                ? t('screens.login.reauthTitle', {username: editingProfile.username})
                : addingProfile
                  ? t('screens.login.addProfileTitle')
                  : 'Terminal'}
            </Text>
            <Text style={[styles.subtitle, {color: palette.textSecondary}]}>
              {t('screens.login.subtitle')}
            </Text>
          </View>

          {!addingProfile && profiles.length > 0 ? (
            <GroupedSection title={t('screens.login.savedProfiles')}>
              {profiles.slice(0, 3).map((profile, idx) => (
                <GroupedRow
                  key={profile.id}
                  label={profile.username}
                  subtitle={formatServerDisplayHost(profile.serverUrl)}
                  left={
                    <PlayerBadge
                      username={profile.username}
                      badge={profile.badge}
                      serverUrl={profile.serverUrl}
                      mode="live"
                      size={32}
                    />
                  }
                  showChevron
                  isLast={idx === Math.min(profiles.length, 3) - 1}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void switchProfile(profile.id);
                  }}
                />
              ))}
            </GroupedSection>
          ) : null}

          <View style={styles.segmentWrap}>
            <Text style={[styles.sectionHeader, {color: palette.textSecondary}]}>
              {t('screens.login.serverSection')}
            </Text>
            <SegmentedControl
              options={serverSegments}
              value={preset}
              onChange={handleSelectPreset}
            />
          </View>

          <GroupedSection
            title={t('screens.login.credentialsSection')}
            footer={
              authMode === 'password'
                ? t('screens.login.footerPassword')
                : t('screens.login.footerToken')
            }>
            {preset === 'custom' ? (
              <View>
                <View style={styles.formRow}>
                  <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>
                    {t('screens.login.serverUrlLabel')}
                  </Text>
                  <TextInput
                    value={customUrl}
                    onChangeText={text => {
                      setCustomUrl(text);
                      setConnTestResult(null);
                      clearError();
                    }}
                    placeholder="http://192.168.1.10:21025"
                    placeholderTextColor={palette.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    style={[styles.inlineInput, {color: palette.textPrimary}]}
                  />
                </View>

                <View style={styles.testConnRow}>
                  <View style={styles.testConnResultWrap}>
                    {connTestResult ? (
                      <View style={styles.testConnBadge}>
                        {connTestResult.ok ? (
                          <CheckCircle2 size={14} color={palette.success} />
                        ) : (
                          <AlertCircle size={14} color={palette.danger} />
                        )}
                        <Text
                          style={[
                            styles.testConnText,
                            {color: connTestResult.ok ? palette.success : palette.danger},
                          ]}
                          numberOfLines={2}>
                          {connTestResult.text}
                        </Text>
                      </View>
                    ) : (
                      <Text style={[styles.testConnHint, {color: palette.textMuted}]}>
                        {t('screens.login.serverUrlHint')}
                      </Text>
                    )}
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    disabled={testingConn}
                    onPress={() => void handleTestConnection()}
                    style={({pressed}) => [
                      styles.testConnBtn,
                      {backgroundColor: palette.accentSoft, opacity: pressed || testingConn ? 0.65 : 1},
                    ]}>
                    {testingConn ? (
                      <ActivityIndicator size="small" color={palette.accent} />
                    ) : (
                      <>
                        <AppIcon
                          sf="wifi"
                          size={13}
                          color={palette.accent}
                          fallback={<Wifi size={13} color={palette.accent} />}
                        />
                        <Text style={[styles.testConnBtnLabel, {color: palette.accent}]}>
                          {t('screens.login.testConnection')}
                        </Text>
                      </>
                    )}
                  </Pressable>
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

            {canChoosePasswordAuth ? (
              <View style={styles.authModeWrap}>
                <SegmentedControl
                  size="compact"
                  options={authModeSegments}
                  value={authMode}
                  onChange={nextMode => {
                    clearError();
                    setAuthMode(nextMode);
                  }}
                />
              </View>
            ) : null}

            {authMode === 'password' && canChoosePasswordAuth ? (
              <View>
                <View style={styles.formRow}>
                  <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>
                    {t('screens.login.accountEmailLabel')}
                  </Text>
                  <TextInput
                    value={email}
                    onChangeText={text => {
                      setEmail(text);
                      clearError();
                    }}
                    placeholder={t('screens.login.accountEmailPlaceholder')}
                    placeholderTextColor={palette.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="email-address"
                    style={[styles.inlineInput, {color: palette.textPrimary}]}
                  />
                </View>

                <View style={[styles.insetDivider, {backgroundColor: palette.separator}]} />

                <View style={styles.tokenInputRow}>
                  <Text style={[styles.rowLabel, {color: palette.textPrimary, marginRight: SPACING.md}]}>
                    {t('screens.login.passwordLabel')}
                  </Text>
                  <TextInput
                    value={password}
                    onChangeText={text => {
                      setPassword(text);
                      clearError();
                    }}
                    placeholder={t('screens.login.passwordPlaceholder')}
                    placeholderTextColor={palette.textMuted}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="go"
                    onSubmitEditing={handleConnect}
                    style={[styles.tokenInput, {color: palette.textPrimary, textAlign: 'right'}]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      showPassword ? t('screens.login.hidePassword') : t('screens.login.showPassword')
                    }
                    onPress={() => setShowPassword(v => !v)}
                    style={({pressed}) => [styles.eyeBtn, {opacity: pressed ? 0.6 : 1}]}>
                    {showPassword ? (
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
              </View>
            ) : (
              <View>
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
                    <Text style={[styles.pasteBtnText, {color: palette.accent}]}>
                      {t('screens.login.paste')}
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.tokenInputRow}>
                  <TextInput
                    value={token}
                    onChangeText={text => {
                      setToken(text);
                      clearError();
                    }}
                    placeholder={t('screens.login.tokenPlaceholder')}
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
                    accessibilityLabel={
                      showToken ? t('screens.login.hideToken') : t('screens.login.showToken')
                    }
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
              </View>
            )}
          </GroupedSection>

          {preset !== 'custom' ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync();
                setShowManualAuthToggle(v => {
                  const next = !v;
                  if (!next) setAuthMode('token');
                  return next;
                });
              }}
              style={({pressed}) => [styles.manualToggleBtn, {opacity: pressed ? 0.6 : 1}]}>
              <Text style={[styles.manualToggleText, {color: palette.textSecondary}]}>
                {showManualAuthToggle
                  ? t('screens.login.collapsePasswordAuth')
                  : t('screens.login.usePasswordAuth')}
              </Text>
            </Pressable>
          ) : null}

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
                <Text style={[styles.connectBtnText, {color: palette.accentText}]}>
                  {preset === 'custom'
                    ? t('screens.login.connectPrivate')
                    : addingProfile
                      ? t('screens.login.connectAndSave')
                      : t('screens.login.connectOfficial')}
                </Text>
              )}
            </Pressable>

            {!addingProfile ? (
              <Pressable
                accessibilityRole="button"
                onPress={handleEnterDemo}
                style={({pressed}) => [styles.demoTextBtn, {opacity: pressed ? 0.6 : 1}]}>
                <Text style={[styles.demoTextBtnLabel, {color: palette.accent}]}>
                  {t('screens.login.tryDemo')}
                </Text>
              </Pressable>
            ) : null}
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
  modalNavBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
    paddingTop: SPACING.xs,
  },
  navBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 44,
    paddingHorizontal: SPACING.sm,
  },
  navBackText: {
    fontSize: 16,
    fontWeight: '500',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.xl,
    gap: SPACING.lg,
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
    fontSize: 28,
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
  testConnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingBottom: 8,
    gap: SPACING.sm,
  },
  testConnResultWrap: {
    flex: 1,
  },
  testConnBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  testConnText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  testConnHint: {
    fontSize: 12,
  },
  testConnBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
  },
  testConnBtnLabel: {
    fontSize: 12,
    fontWeight: '600',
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
    marginTop: 6,
  },
  authModeWrap: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xs,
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
  manualToggleBtn: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  manualToggleText: {
    fontSize: 13,
    fontWeight: '500',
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
