import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {useFocusEffect, useNavigation, useRouter} from 'expo-router';
import {ChevronLeft, CircleX, ClipboardPaste, Eye, EyeOff, Globe, ShieldCheck, Wifi} from 'lucide-react-native';
import React, {useCallback, useRef, useState} from 'react';
import {
  ActivityIndicator, Alert, Image, Keyboard, KeyboardAvoidingView, Linking, Platform,
  Pressable, ScrollView, type StyleProp, StyleSheet, Text, TextInput, type TextInputProps, View, type ViewStyle,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  initialLoginForm, loginNavigation, privateEndpoint, probeResult, selectPreset, submitKey,
} from '@core/login-form';
import {ScreepsApiClient} from '@core/screeps-api';
import {SERVER_PRESETS, type ServerPresetId} from '@core/screeps-routing';
import {SegmentedControl} from '@/components/SegmentedControl';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import type {AccountProfile, ProfileAuthMode} from '@/storage/secure-storage';
import {useAuthStore} from '@/stores/useAuthStore';
import {useSettingsStore} from '@/stores/useSettingsStore';
import {useTheme} from '@/theme/useTheme';

const mono = Platform.select({ios: 'Menlo', android: 'monospace'});
const presets = ['official', 'season', 'ptr', 'custom'] as const;
const methods = ['password', 'token'] as const;

function pressFeedback(style?: StyleProp<ViewStyle>) {
  return ({pressed}: {pressed: boolean}) => [style, pressed && s.pressed];
}

type InputInstance = React.ComponentRef<typeof TextInput>;

interface FieldProps extends TextInputProps {
  label: string;
  inputRef?: React.RefObject<InputInstance | null>;
  secret?: 'token' | 'password';
  actions?: React.ReactNode;
  children?: React.ReactNode;
  onChangeText: (text: string) => void;
}

function Field({label, inputRef, secret, actions, children, ...input}: FieldProps) {
  const {palette: c} = useTheme();
  const {t} = useAppTranslation();
  const [visible, setVisible] = useState(false);
  const [focused, setFocused] = useState(false);
  const EyeIcon = visible ? EyeOff : Eye;
  const eyeLabel = secret === 'token'
    ? t(visible ? 'screens.login.hideToken' : 'screens.login.showToken')
    : t(visible ? 'screens.login.hidePassword' : 'screens.login.showPassword');
  return (
    <View style={s.field}>
      <View style={s.between}>
        <Text style={[s.label, {color: c.textPrimary}]}>{label}</Text>
        {actions}
      </View>
      <View style={[s.shell, {backgroundColor: c.bgInput, borderColor: focused ? c.accent : 'transparent'}]}>
        <TextInput
          ref={inputRef}
          accessibilityLabel={label}
          autoCapitalize="none"
          autoCorrect={false}
          placeholderTextColor={c.textMuted}
          secureTextEntry={!!secret && !visible}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          {...input}
          style={[s.input, {color: c.textPrimary}, input.style]}
        />
        {!!input.value && (
          <Pressable accessibilityRole="button" style={s.iconButton}
            accessibilityLabel={t('screens.login.clear', {field: label})}
            onPress={() => input.onChangeText('')}>
            <CircleX size={17} color={c.textSecondary} />
          </Pressable>
        )}
        {secret && (
          <Pressable accessibilityRole="button" accessibilityLabel={eyeLabel}
            onPress={() => setVisible(v => !v)} style={s.iconButton}>
            <EyeIcon size={19} color={c.textSecondary} />
          </Pressable>
        )}
      </View>
      {children}
    </View>
  );
}

export default function LoginScreen() {
  const navigation = useNavigation();
  const adding = useAuthStore(state => state.addingProfile);
  const editingId = useAuthStore(state => state.editingProfileId);
  const profile = useAuthStore(state => state.profiles.find(item => item.id === editingId));

  useFocusEffect(useCallback(() => () => {
    // Native back can unmount without a blur event. Ignore effect replays while focused.
    if (navigation.isFocused()) return;
    const state = useAuthStore.getState();
    if (state.addingProfile || state.editingProfileId || state.error || state.connecting) {
      state.cancelAddProfile();
    }
  }, [navigation]));

  // Cancelling an external re-auth stays on this route. Discard even hidden credentials.
  return <LoginForm key={JSON.stringify([adding, editingId, profile?.id])}
    adding={adding} editingId={editingId} profile={profile} />;
}

type Probe = {status: 'testing'} | {status: 'error'; message?: string}
  | {status: 'ok'; result: ReturnType<typeof probeResult>};

function LoginForm({adding, editingId, profile}: {
  adding: boolean;
  editingId: string | null;
  profile?: AccountProfile;
}) {
  const {palette: c, isDark} = useTheme();
  const {t, locale} = useAppTranslation();
  const router = useRouter();
  const setLanguage = useSettingsStore(state => state.setLanguagePreference);
  const mode = useAuthStore(state => state.mode);
  const connecting = useAuthStore(state => state.connecting);
  const error = useAuthStore(state => state.error);
  const clearError = useAuthStore(state => state.clearError);
  const {focused, back} = loginNavigation(mode, adding, editingId);
  const compactHeader = focused || !!profile;
  const [form, setForm] = useState(() => initialLoginForm(useAuthStore.getState(), adding, profile));
  const {preset, customUrl, authMode, email} = form;
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [probe, setProbe] = useState<Probe | null>(null);
  const request = useRef(0);
  const firstCredential = useRef<InputInstance>(null);
  const passwordRef = useRef<InputInstance>(null);
  const custom = preset === 'custom';
  const byPassword = authMode === 'password';
  const testing = probe?.status === 'testing';
  const green = isDark ? c.success : '#167342';
  const link = [s.link, {color: c.accent}];
  const pill = [s.row, s.pill, {backgroundColor: c.accentSoft}];
  const divider = [s.divider, {backgroundColor: c.separator}];

  useFocusEffect(useCallback(() => () => {
    request.current++;
  }, []));

  function leave() {
    if (back === 'cancel') {
      useAuthStore.getState().cancelAddProfile();
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/account');
    }
  }

  function resetProbe() {
    request.current++;
    setProbe(null);
    clearError();
  }

  function changePreset(next: ServerPresetId) {
    resetProbe();
    setForm(prev => selectPreset(prev, next));
  }

  function changeMethod(next: ProfileAuthMode) {
    clearError();
    setForm(prev => ({...prev, authMode: next}));
  }

  async function testConnection() {
    clearError();
    const endpoint = privateEndpoint(customUrl);
    if (!endpoint) {
      setProbe({status: 'error'});
      return;
    }
    const id = ++request.current;
    setProbe({status: 'testing'});
    try {
      const api = new ScreepsApiClient({serverUrl: endpoint.serverUrl, timeoutMs: 8000});
      const version = await api.getServerVersion();
      if (id !== request.current) return;
      const result = probeResult(endpoint.apiRoot, version);
      if (result.recommended) setForm(prev => ({...prev, authMode: 'password'}));
      setProbe({status: 'ok', result});
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (id !== request.current) return;
      setProbe({status: 'error', message: err instanceof Error && err.message
        ? err.message : t('screens.login.testFailed')});
    }
  }

  function renderProbe() {
    if (probe?.status === 'error') {
      return <Text style={[s.result, s.small, {backgroundColor: c.dangerSoft, color: c.danger}]}>
        {probe.message ?? t('screens.login.invalidUrl')}
      </Text>;
    }
    if (probe?.status !== 'ok') {
      return <Text style={[s.small, {color: c.textSecondary}]}>{t('screens.login.serverUrlHint')}</Text>;
    }
    const {apiRoot, packageVersion, protocol, users, recommended} = probe.result;
    const parts = [t('screens.login.testSuccess')];
    if (packageVersion) parts.push(`v${packageVersion}`);
    if (protocol !== undefined) parts.push(t('screens.login.testProtocol', {protocol}));
    if (users !== undefined) parts.push(t('screens.login.testUsers', {count: users}));
    if (recommended && byPassword) parts.push(t('screens.login.testNativeAuth'));
    return (
      <View style={[s.result, {backgroundColor: c.successSoft}]}>
        <Text style={[s.small, {color: green}]}>{parts.join(' · ')}</Text>
        <Text selectable style={{fontFamily: mono, fontSize: 11, color: green}}>REST · {apiRoot}</Text>
      </View>
    );
  }

  async function open(url: string) {
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert(t('screens.login.openFailed'));
    }
  }

  async function paste() {
    try {
      const value = (await Clipboard.getStringAsync()).trim();
      if (value) {
        setToken(value);
        clearError();
      }
    } catch {
      Alert.alert(t('screens.login.pasteFailed'));
    }
  }

  async function connect() {
    const auth = useAuthStore.getState();
    if (auth.connecting) return;
    Keyboard.dismiss();
    if (testing) resetProbe();
    const serverUrl = custom ? customUrl : SERVER_PRESETS.find(item => item.id === preset)!.serverUrl;
    const target = {preset, serverUrl, profileId: editingId};
    const ok = byPassword
      ? await auth.loginWithPassword({...target, email, password})
      : await auth.loginWithToken({...target, token});
    void Haptics.notificationAsync(ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error);
  }

  return (
    <SafeAreaView style={[s.fill, {backgroundColor: c.bgBase}]} edges={['top', 'bottom']}>
      <View style={[s.between, s.nav]}>
        {back ? (
          <Pressable style={pressFeedback(s.row)} accessibilityRole="button" hitSlop={8} onPress={leave}>
            {back === 'account' && <ChevronLeft size={19} color={c.accent} />}
            <Text style={{color: c.accent, fontSize: 16}}>
              {t(back === 'account' ? 'screens.login.backAccount' : 'common.actions.cancel')}
            </Text>
          </Pressable>
        ) : <View />}
        <Pressable style={pressFeedback([s.row, s.pill, {backgroundColor: c.bgCard, borderColor: c.border, borderWidth: 1}])}
          accessibilityRole="button" hitSlop={6}
          onPress={() => void setLanguage(locale === 'en' ? 'zh-Hans' : 'en')}>
          <Globe size={14} color={c.textSecondary} />
          <Text style={[s.link, {color: c.textSecondary}]}>{t('screens.login.langSwitch')}</Text>
        </Pressable>
      </View>
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
          <View style={[s.header, compactHeader && s.compact]}>
            {!compactHeader && (
              <Image source={require('../../assets/images/icon.png')} style={[s.logo, {borderColor: c.border}]} />
            )}
            <Text style={[s.title, {color: c.textPrimary}, compactHeader && s.compactTitle]}>
              {!compactHeader ? t('screens.login.appName') : profile
                ? t('screens.login.reauthTitle', {username: profile.username})
                : t('screens.login.addTitle')}
            </Text>
            <Text style={[s.subtitle, {color: c.textSecondary, textAlign: compactHeader ? 'left' : 'center'}]}>
              {!compactHeader ? t('screens.login.subtitle')
                : t(profile ? 'screens.login.reauthSubtitle' : 'screens.login.addSubtitle')}
            </Text>
          </View>

          <View style={s.section} pointerEvents={connecting ? 'none' : 'auto'}>
            <Text style={[s.caption, {color: c.textSecondary}]}>{t('screens.login.serverSection')}</Text>
            <SegmentedControl size="compact" options={presets.map(value => ({
              value, label: t(`screens.login.serverSegments.${value}`),
            }))} value={preset} onChange={changePreset} />
          </View>

          <View style={s.section} pointerEvents={connecting ? 'none' : 'auto'}>
            <Text style={[s.caption, {color: c.textSecondary}]}>{t('screens.login.credentialsSection')}</Text>
            <View style={[s.card, {backgroundColor: c.bgCard}]}>
              {custom && (
                <>
                  <Field label={t('screens.login.serverUrlLabel')} value={customUrl}
                    onChangeText={value => {
                      resetProbe();
                      setForm(prev => ({...prev, customUrl: value}));
                    }}
                    style={s.mono} keyboardType="url" returnKeyType="next" submitBehavior="submit"
                    onSubmitEditing={() => firstCredential.current?.focus()}
                    placeholder={t('screens.login.serverUrlPlaceholder')}
                    actions={
                      <Pressable style={pressFeedback(pill)} accessibilityRole="button" disabled={testing} onPress={testConnection}>
                        {testing ? <ActivityIndicator size="small" color={c.accent} /> : <Wifi size={14} color={c.accent} />}
                        <Text style={link}>{t(testing ? 'screens.login.testingConn' : 'screens.login.testConn')}</Text>
                      </Pressable>
                    }>
                    {renderProbe()}
                  </Field>
                  <View style={divider} />
                  <View style={s.methods}>
                    <SegmentedControl size="compact" options={methods.map(value => ({
                      value, label: t(`screens.login.authModes.${value}`),
                    }))} value={authMode} onChange={changeMethod} />
                  </View>
                </>
              )}
              {byPassword ? (
                <>
                  <Field inputRef={firstCredential} label={t('screens.login.emailLabel')}
                    placeholder={t('screens.login.emailPlaceholder')} value={email}
                    onChangeText={value => {
                      clearError();
                      setForm(prev => ({...prev, email: value}));
                    }}
                    autoComplete="username" textContentType="username" keyboardType="email-address"
                    returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => passwordRef.current?.focus()} />
                  <View style={divider} />
                  <Field inputRef={passwordRef} label={t('screens.login.passwordLabel')} secret="password"
                    placeholder={t('screens.login.passwordPlaceholder')} value={password}
                    onChangeText={value => {clearError(); setPassword(value);}}
                    autoComplete="current-password" textContentType="password"
                    returnKeyType="go" onSubmitEditing={connect} />
                </>
              ) : (
                <Field inputRef={firstCredential} label={t('screens.login.tokenLabel')} secret="token"
                  value={token} onChangeText={value => {clearError(); setToken(value);}}
                  placeholder={t(custom ? 'screens.login.privateToken' : 'screens.login.tokenPlaceholder')}
                  style={s.mono} autoComplete="off" textContentType="none"
                  returnKeyType="go" onSubmitEditing={connect}
                  actions={
                    <View style={s.row}>
                      {!custom && (
                        <Pressable accessibilityRole="link" hitSlop={4} style={pressFeedback()}
                          onPress={() => open('https://screeps.com/a/#!/account/auth-tokens')}>
                          <Text style={link}>{t('screens.login.getToken')}</Text>
                        </Pressable>
                      )}
                      <Pressable style={pressFeedback(pill)} accessibilityRole="button" onPress={paste}>
                        <ClipboardPaste size={13} color={c.accent} />
                        <Text style={link}>{t('screens.login.paste')}</Text>
                      </Pressable>
                    </View>
                  } />
              )}
              {!custom && (
                <>
                  <View style={divider} />
                  <Pressable accessibilityRole="button" style={pressFeedback([s.between, s.switchBar])}
                    onPress={() => changeMethod(byPassword ? 'token' : 'password')}>
                    <Text style={[s.small, {color: c.textSecondary, flexShrink: 1}]}>
                      {t(byPassword ? 'screens.login.switchToTokenHint' : 'screens.login.switchToPasswordHint')}
                    </Text>
                    <Text style={link}>
                      {t(byPassword ? 'screens.login.switchToTokenBtn' : 'screens.login.switchToPasswordBtn')}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>

          <View style={[s.trust, {backgroundColor: isDark ? '#30D15813' : '#34C75910', borderColor: c.successSoft}]}>
            <ShieldCheck size={18} color={green} />
            <View style={s.fill}>
              <Text style={[s.label, {color: c.textPrimary}]}>
                {t(byPassword ? 'screens.login.trustTitlePwd' : 'screens.login.trustTitleToken')}
              </Text>
              <Text style={[s.small, {color: c.textSecondary}]}>
                {t(byPassword ? 'screens.login.trustBodyPwd' : 'screens.login.trustBodyToken')}
              </Text>
              <View style={[s.row, s.links]}>
                <Pressable accessibilityRole="link" hitSlop={6}
                  onPress={() => open('https://github.com/zkl2333/screeps-mobile')}>
                  <Text style={link}>{t('screens.login.githubLink')}</Text>
                </Pressable>
                <Pressable accessibilityRole="link" hitSlop={6}
                  onPress={() => open('https://zkl2333.github.io/screeps-mobile/privacy.html')}>
                  <Text style={link}>{t('screens.login.privacyLink')}</Text>
                </Pressable>
              </View>
            </View>
          </View>
          {!!error && (
            <Text accessibilityRole="alert" style={[s.result, {color: c.danger, backgroundColor: c.dangerSoft}]}>
              {error}
            </Text>
          )}
          <View style={{gap: 8}}>
            <Pressable accessibilityRole="button" disabled={connecting} onPress={connect}
              style={pressFeedback([s.row, s.primary, {backgroundColor: c.accent}, connecting && s.pressed])}>
              {connecting && <ActivityIndicator color={c.accentText} />}
              <Text style={[s.primaryText, {color: c.accentText}]}>
                {t(connecting ? 'screens.login.connecting' : submitKey(preset, adding, !!editingId))}
              </Text>
            </Pressable>
            {!focused && (
              <Pressable accessibilityRole="button" style={pressFeedback(s.demo)} disabled={connecting}
                onPress={() => useAuthStore.getState().enterDemoMode()}>
                <Text style={{color: c.accent, fontSize: 15}}>{t('screens.login.tryDemo')}</Text>
              </Pressable>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  pressed: {opacity: 0.75},
  fill: {flex: 1},
  row: {flexDirection: 'row', alignItems: 'center', gap: 6},
  between: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 8, flexWrap: 'wrap',
  },
  nav: {paddingHorizontal: 16, minHeight: 46},
  content: {paddingHorizontal: 16, paddingTop: 6, paddingBottom: 22, gap: 14},
  header: {alignItems: 'center', gap: 5, paddingVertical: 4, paddingHorizontal: 8},
  compact: {alignItems: 'flex-start', paddingHorizontal: 4, gap: 4},
  logo: {width: 60, height: 60, borderRadius: 15, borderWidth: StyleSheet.hairlineWidth, marginBottom: 3},
  title: {fontWeight: '700', fontSize: 23, lineHeight: 28, letterSpacing: -0.5},
  compactTitle: {fontSize: 22, lineHeight: 27},
  subtitle: {fontSize: 13.5, lineHeight: 19},
  section: {gap: 7},
  caption: {paddingHorizontal: 14, fontSize: 13, fontWeight: '600'},
  card: {borderRadius: 16, overflow: 'hidden'},
  field: {paddingVertical: 12, paddingHorizontal: 14, gap: 8},
  label: {fontSize: 13, fontWeight: '600', lineHeight: 18},
  pill: {borderRadius: 20, paddingHorizontal: 10, minHeight: 29, gap: 4},
  link: {fontSize: 12.5, fontWeight: '600'},
  shell: {
    flexDirection: 'row', alignItems: 'center', borderRadius: 11, minHeight: 44,
    paddingLeft: 12, paddingRight: 5, borderWidth: 1,
  },
  input: {flex: 1, minHeight: 42, paddingVertical: 9, paddingHorizontal: 0, textAlign: 'left', fontSize: 15},
  mono: {fontFamily: mono, fontSize: 13.5},
  iconButton: {width: 34, minHeight: 40, alignItems: 'center', justifyContent: 'center'},
  divider: {height: StyleSheet.hairlineWidth, marginHorizontal: 14},
  methods: {paddingHorizontal: 14, paddingTop: 12},
  small: {fontSize: 12, lineHeight: 18},
  result: {gap: 3, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10},
  switchBar: {paddingHorizontal: 14, paddingVertical: 10, minHeight: 42},
  trust: {
    flexDirection: 'row', gap: 10, paddingVertical: 11, paddingHorizontal: 13,
    borderRadius: 14, borderWidth: 1,
  },
  links: {gap: 14, marginTop: 6, flexWrap: 'wrap'},
  primary: {minHeight: 50, borderRadius: 14, justifyContent: 'center'},
  primaryText: {fontSize: 16, fontWeight: '600'},
  demo: {minHeight: 40, alignItems: 'center', justifyContent: 'center'},
});
