import {setRoomForeground} from '@/stores/useLiveRoomStore';
import {DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments} from 'expo-router';
import {StatusBar} from 'expo-status-bar';
import React, {useEffect, useRef} from 'react';
import {I18nextProvider} from 'react-i18next';
import {ActivityIndicator, AppState, Appearance, Platform, StyleSheet, View} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {normalizeCacheServerUrl} from '@core/cache-keys';
import {i18n} from '@core/i18n';
import {registerApiRateLimitObserver} from '@core/screeps-api';
import {
  appWsLifecycleController,
  handleAppWsLifecycleStateChange,
} from '@core/ws-lifecycle';
import {AppUpdateModal} from '@/components/AppUpdateModal';
import {OtaUpdateBanner} from '@/components/OtaUpdateBanner';
import {useAppUpdateStore} from '@/stores/useAppUpdateStore';
import {useAuthStore} from '@/stores/useAuthStore';
import {useOtaUpdateStore} from '@/stores/useOtaUpdateStore';
import {useRateLimitStore} from '@/stores/useRateLimitStore';
import {useSettingsStore} from '@/stores/useSettingsStore';
import {useWebShortcutsStore} from '@/stores/useWebShortcutsStore';
import {useTheme} from '@/theme/useTheme';
import {hydrateAllCaches} from '@/utils/cache-manager';

function RootNavigator() {
  const {palette, isDark} = useTheme();
  const hydrated = useAuthStore(s => s.hydrated);
  const mode = useAuthStore(s => s.mode);
  const activeProfileId = useAuthStore(s => s.activeProfileId);
  const serverPreset = useAuthStore(s => s.serverPreset);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const addingProfile = useAuthStore(s => s.addingProfile);
  const hydrateSession = useAuthStore(s => s.hydrateSession);
  const loadShortcuts = useWebShortcutsStore(s => s.loadShortcuts);
  const loadSettings = useSettingsStore(s => s.loadSettings);
  const themePreference = useSettingsStore(s => s.themePreference);
  const handleAppForeground = useAppUpdateStore(s => s.handleAppForeground);
  const checkAllUpdates = useOtaUpdateStore(s => s.checkAllUpdates);
  const recordApiRateLimitEvent = useRateLimitStore(s => s.recordApiRateLimitEvent);
  const syncRateLimitAccount = useRateLimitStore(s => s.syncAccountContext);
  const syncRateLimitTokenStatus = useRateLimitStore(s => s.syncTokenStatus);
  const handleRateLimitForeground = useRateLimitStore(s => s.handleAppForeground);
  const silentUpdateCheckedRef = useRef(false);
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    void loadSettings();
    void loadShortcuts();
    void hydrateSession();
    void hydrateAllCaches();
  }, [hydrateSession, loadSettings, loadShortcuts]);

  useEffect(() => {
    Appearance.setColorScheme(themePreference === 'system' ? 'unspecified' : themePreference);
  }, [themePreference]);

  useEffect(() => {
    if (!hydrated) return;
    const inLogin = segments[0] === 'login';
    if (mode === 'unauthenticated' && !inLogin) {
      router.replace('/login');
    } else if (mode !== 'unauthenticated' && inLogin && !addingProfile) {
      router.replace('/(tabs)');
    }
  }, [addingProfile, hydrated, mode, router, segments]);

  useEffect(() => {
    if (
      (Platform.OS !== 'android' && Platform.OS !== 'ios') ||
      !hydrated ||
      silentUpdateCheckedRef.current
    ) {
      return;
    }
    silentUpdateCheckedRef.current = true;
    const timer = setTimeout(() => {
      void checkAllUpdates({manual: false});
    }, 1500);
    return () => {
      clearTimeout(timer);
    };
  }, [checkAllUpdates, hydrated]);

  useEffect(() => {
    return registerApiRateLimitObserver((event, matchesToken) => {
      const auth = useAuthStore.getState();
      if (!matchesToken(auth.token) || normalizeCacheServerUrl(auth.serverUrl) !== event.serverUrl) return;
      recordApiRateLimitEvent(event);
    });
  }, [recordApiRateLimitEvent]);

  useEffect(() => {
    if (!hydrated) return;
    const params = {
      mode,
      serverUrl,
      serverPreset,
      token,
      profileId: activeProfileId,
    };
    const auth = useAuthStore.getState();
    if (auth.mode !== mode || auth.activeProfileId !== activeProfileId || auth.token !== token) return;
    const eligible = syncRateLimitAccount(params);
    if (eligible) {
      void syncRateLimitTokenStatus(params);
    }
  }, [
    activeProfileId,
    hydrated,
    mode,
    serverPreset,
    serverUrl,
    syncRateLimitAccount,
    syncRateLimitTokenStatus,
    token,
  ]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextState => {
      setRoomForeground(nextState === 'active');
      handleAppWsLifecycleStateChange(nextState);
    });
    return () => {
      subscription.remove();
      appWsLifecycleController.cancelPendingTimers();
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState !== 'active') return;
      if (Platform.OS === 'android') {
        handleAppForeground();
      }
      if (hydrated) {
        void handleRateLimitForeground({
          mode,
          serverUrl,
          serverPreset,
          token,
          profileId: activeProfileId,
        });
      }
    });
    return () => {
      subscription.remove();
    };
  }, [
    activeProfileId,
    handleAppForeground,
    handleRateLimitForeground,
    hydrated,
    mode,
    serverPreset,
    serverUrl,
    token,
  ]);

  const navTheme = isDark
    ? {
        ...DarkTheme,
        colors: {
          ...DarkTheme.colors,
          primary: palette.accent,
          background: palette.bgBase,
          card: palette.bgElevated,
          text: palette.textPrimary,
          border: palette.border,
          notification: palette.danger,
        },
      }
    : {
        ...DefaultTheme,
        colors: {
          ...DefaultTheme.colors,
          primary: palette.accent,
          background: palette.bgBase,
          card: palette.bgElevated,
          text: palette.textPrimary,
          border: palette.border,
          notification: palette.danger,
        },
      };

  return (
    <ThemeProvider value={navTheme}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{headerShown: false, contentStyle: {backgroundColor: palette.bgBase}}}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="login" options={{animation: 'fade'}} />
        <Stack.Screen name="leaderboard" />
        <Stack.Screen name="messages/index" />
        <Stack.Screen name="messages/[respondentId]" />
        <Stack.Screen name="power-creeps" />
        <Stack.Screen name="cpu-shards" />
        <Stack.Screen name="branches" />
        <Stack.Screen name="web-shortcuts" />
        <Stack.Screen name="web-shortcut-viewer" />
        <Stack.Screen name="storage" />
        <Stack.Screen name="room/[roomName]" options={{animation: 'fade'}} />
      </Stack>
      {!hydrated ? (
        <View style={[styles.splashOverlay, {backgroundColor: palette.bgBase}]}>
          <ActivityIndicator size="large" color={palette.accent} />
        </View>
      ) : null}
      {Platform.OS === 'android' ? <AppUpdateModal /> : null}
      <OtaUpdateBanner />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <I18nextProvider i18n={i18n}>
          <RootNavigator />
        </I18nextProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  splashOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
