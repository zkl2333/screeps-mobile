import {setRoomForeground} from '@/stores/useLiveRoomStore';
import {DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import {StatusBar} from 'expo-status-bar';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {I18nextProvider} from 'react-i18next';
import {AppState, Appearance, Platform, StyleSheet, View} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {normalizeCacheServerUrl} from '@core/cache-keys';
import {i18n} from '@core/i18n';
import {registerApiRateLimitObserver} from '@core/screeps-api';
import {
  STARTUP_SPLASH_FADE_DURATION_MS,
  STARTUP_SPLASH_FALLBACK_TIMEOUT_MS,
  isStartupSplashReady,
} from '@core/startup-bootstrap';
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
import {syncSystemBars} from '@/utils/android-system-bars';
import {hydrateAllCaches} from '@/utils/cache-manager';

if (Platform.OS !== 'web') {
  try {
    SplashScreen.setOptions({
      duration: STARTUP_SPLASH_FADE_DURATION_MS,
      fade: true,
    });
  } catch {
    // Ignore unsupported splash animation options on older hosts
  }
  void SplashScreen.preventAutoHideAsync().catch(() => undefined);
}

function scheduleAfterStartupReveal(task: () => void): () => void {
  const globalWithIdle = globalThis as typeof globalThis & {
    requestIdleCallback?: (cb: () => void, options?: {timeout?: number}) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  let idleId: number | null = null;
  const timer = setTimeout(() => {
    if (typeof globalWithIdle.requestIdleCallback === 'function') {
      idleId = globalWithIdle.requestIdleCallback(
        () => {
          idleId = null;
          task();
        },
        {timeout: 1000},
      );
      return;
    }
    task();
  }, STARTUP_SPLASH_FADE_DURATION_MS);

  return () => {
    clearTimeout(timer);
    if (idleId !== null && typeof globalWithIdle.cancelIdleCallback === 'function') {
      globalWithIdle.cancelIdleCallback(idleId);
      idleId = null;
    }
  };
}

function RootNavigator({rootLayoutReady}: {rootLayoutReady: boolean}) {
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
  const settingsLoaded = useSettingsStore(s => s.loaded);
  const themePreference = useSettingsStore(s => s.themePreference);
  const handleAppForeground = useAppUpdateStore(s => s.handleAppForeground);
  const checkAllUpdates = useOtaUpdateStore(s => s.checkAllUpdates);
  const recordApiRateLimitEvent = useRateLimitStore(s => s.recordApiRateLimitEvent);
  const syncRateLimitAccount = useRateLimitStore(s => s.syncAccountContext);
  const syncRateLimitTokenStatus = useRateLimitStore(s => s.syncTokenStatus);
  const handleRateLimitForeground = useRateLimitStore(s => s.handleAppForeground);
  const [fallbackElapsed, setFallbackElapsed] = useState(false);
  const silentUpdateCheckedRef = useRef(false);
  const splashRevealedRef = useRef(false);
  const deferredCachesStartedRef = useRef(false);
  const segments = useSegments();
  const router = useRouter();

  const splashReady = isStartupSplashReady({
    settingsLoaded,
    authHydrated: hydrated,
    authMode: mode,
    inLoginRoute: segments[0] === 'login',
    fallbackElapsed,
  });
  const canRevealApp = splashReady && (rootLayoutReady || fallbackElapsed);

  useEffect(() => {
    void loadSettings();
    void loadShortcuts();
    void hydrateSession();
  }, [hydrateSession, loadSettings, loadShortcuts]);

  useEffect(() => {
    if (!settingsLoaded) return;
    if (typeof Appearance.setColorScheme === 'function') {
      Appearance.setColorScheme(themePreference === 'system' ? 'unspecified' : themePreference);
    }
  }, [settingsLoaded, themePreference]);

  useEffect(() => {
    if (!settingsLoaded) return;
    void syncSystemBars(isDark, palette.bgBase);
  }, [isDark, palette.bgBase, settingsLoaded]);

  useEffect(() => {
    if (splashReady || splashRevealedRef.current) return;
    const timer = setTimeout(() => {
      setFallbackElapsed(true);
    }, STARTUP_SPLASH_FALLBACK_TIMEOUT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [splashReady]);

  useEffect(() => {
    if (!canRevealApp) return;
    let cancelled = false;
    let rafId: number | null = null;

    if (Platform.OS === 'web') {
      splashRevealedRef.current = true;
    } else if (!splashRevealedRef.current) {
      rafId = requestAnimationFrame(() => {
        if (cancelled || splashRevealedRef.current) return;
        splashRevealedRef.current = true;
        void SplashScreen.hideAsync().catch(() => undefined);
      });
    }

    const cancelDeferredCaches = !deferredCachesStartedRef.current
      ? scheduleAfterStartupReveal(() => {
          if (cancelled || deferredCachesStartedRef.current) return;
          deferredCachesStartedRef.current = true;
          void hydrateAllCaches();
        })
      : null;

    return () => {
      cancelled = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      cancelDeferredCaches?.();
    };
  }, [canRevealApp]);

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
      if (settingsLoaded) {
        void syncSystemBars(isDark, palette.bgBase);
      }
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
    isDark,
    mode,
    palette.bgBase,
    serverPreset,
    serverUrl,
    settingsLoaded,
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
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: {backgroundColor: palette.bgBase},
          statusBarStyle: isDark ? 'light' : 'dark',
        }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="explore" />
        <Stack.Screen name="login" options={{animation: 'fade'}} />
        <Stack.Screen name="leaderboard" />
        <Stack.Screen name="messages/index" />
        <Stack.Screen name="messages/[respondentId]" />
        <Stack.Screen name="power-creeps" />
        <Stack.Screen name="cpu-shards" />
        <Stack.Screen name="branches" />
        <Stack.Screen name="web-shortcuts" />
        <Stack.Screen name="bot-panel-settings" />
        <Stack.Screen name="web-shortcut-viewer" />
        <Stack.Screen name="storage" />
        <Stack.Screen name="resource/[type]" />
        <Stack.Screen name="room/[roomName]" options={{animation: 'fade'}} />
      </Stack>
      {Platform.OS === 'web' && !splashReady && !splashRevealedRef.current ? (
        <View style={[StyleSheet.absoluteFill, {backgroundColor: palette.bgBase}]} />
      ) : null}
      {Platform.OS === 'android' ? <AppUpdateModal /> : null}
      <OtaUpdateBanner />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  const [rootLayoutReady, setRootLayoutReady] = useState(Platform.OS === 'web');
  const handleRootLayout = useCallback(() => {
    setRootLayoutReady(prev => (prev ? prev : true));
  }, []);

  return (
    <GestureHandlerRootView style={styles.root} onLayout={handleRootLayout}>
      <SafeAreaProvider>
        <I18nextProvider i18n={i18n}>
          <RootNavigator rootLayoutReady={rootLayoutReady} />
        </I18nextProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
