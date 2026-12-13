import {useLocalSearchParams, useRouter} from 'expo-router';
import {openBrowserAsync} from 'expo-web-browser';
import {ChevronLeft, ExternalLink, RefreshCw, Settings2, X} from 'lucide-react-native';
import React, {useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {WebView} from 'react-native-webview';

import {resolveActiveWebShortcut, type WebShortcut} from '@core/web-shortcuts';
import {Action, IconButton} from '@/components/WebShortcutControls';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useWebShortcutsStore} from '@/stores/useWebShortcutsStore';
import {useTheme} from '@/theme/useTheme';

export default function WebShortcutViewer() {
  const {id} = useLocalSearchParams<{id?: string | string[]}>();
  const targetId = Array.isArray(id) ? id[0] : id;
  const {shortcuts, loaded} = useWebShortcutsStore();
  const active = resolveActiveWebShortcut(shortcuts, targetId);
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const router = useRouter();
  return (
    <SafeAreaView style={{flex: 1, backgroundColor: palette.bgBase}}>
      {!loaded ? (
        <ActivityIndicator color={palette.accent} />
      ) : active ? (
        <Browser key={active.id + '|' + active.url} active={active} shortcuts={shortcuts} />
      ) : (
        <View style={styles.center}>
          <Text style={{color: palette.textSecondary, textAlign: 'center'}}>
            {t('screens.shortcuts.empty')}
          </Text>
          <Action
            primary
            title={t('screens.shortcuts.add')}
            onPress={() => router.replace('/web-shortcuts')}
          />
          <Action title={t('screens.shortcuts.back')} onPress={() => router.back()} />
        </View>
      )}
    </SafeAreaView>
  );
}

function Browser({active, shortcuts}: {active: WebShortcut; shortcuts: WebShortcut[]}) {
  const router = useRouter();
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const webViewRef = useRef<WebView<object>>(null);
  const strip = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const currentUrl = useRef(active.url);
  const [canGoBack, setCanGoBack] = useState(false);
  const [progress, setProgress] = useState(0);
  const reload = () => webViewRef.current?.reload();
  const openExternal = async () => {
    const url = currentUrl.current;
    try {
      await openBrowserAsync(url);
    } catch {
      try {
        await Linking.openURL(url);
      } catch {
        Alert.alert(t('screens.shortcuts.externalError'));
      }
    }
  };
  return (
    <>
      <View style={styles.bar}>
        <IconButton icon={X} label={t('screens.shortcuts.close')} onPress={() => router.back()} />
        {canGoBack && (
          <IconButton
            icon={ChevronLeft}
            label={t('screens.shortcuts.previous')}
            onPress={() => webViewRef.current?.goBack()}
          />
        )}
        <Text numberOfLines={1} style={[styles.heading, {flex: 1, color: palette.textPrimary}]}>
          {active.title}
        </Text>
        <IconButton icon={RefreshCw} label={t('screens.shortcuts.refresh')} onPress={reload} />
        <IconButton
          icon={ExternalLink}
          label={t('screens.shortcuts.browser')}
          onPress={openExternal}
        />
        <IconButton
          icon={Settings2}
          label={t('screens.shortcuts.manage')}
          onPress={() => router.push('/web-shortcuts')}
        />
      </View>
      {shortcuts.length >= 2 && (
        <ScrollView
          ref={strip}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{flexGrow: 0, flexShrink: 0}}
          contentContainerStyle={styles.strip}
        >
          {shortcuts.map(item => {
            const selected = item.id === active.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{selected}}
                onLayout={
                  selected
                    ? e =>
                        strip.current?.scrollTo({
                          x: Math.max(0, e.nativeEvent.layout.x - 12),
                          animated: false,
                        })
                    : undefined
                }
                onPress={() => {
                  if (!selected) router.setParams({id: item.id});
                }}
                style={({pressed}) => [
                  styles.pill,
                  {
                    opacity: pressed ? 0.6 : 1,
                    backgroundColor: selected ? palette.accent : palette.bgMuted,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    fontSize: 13,
                    fontWeight: '600',
                    color: selected ? palette.accentText : palette.textSecondary,
                  }}
                >
                  {item.title}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
      <View style={{flex: 1}}>
        <WebView<object>
          ref={webViewRef}
          source={{uri: active.url}}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          allowsBackForwardNavigationGestures
          originWhitelist={['http://*', 'https://*', 'about:*', 'blob:*']}
          onShouldStartLoadWithRequest={({url}) =>
            /^(https?:\/\/|about:(blank|srcdoc)|blob:)/i.test(url)
          }
          onNavigationStateChange={state => {
            setCanGoBack(state.canGoBack);
            if (/^https?:\/\//i.test(state.url)) currentUrl.current = state.url;
          }}
          onLoadProgress={({nativeEvent}) => setProgress(nativeEvent.progress)}
          onLoadEnd={() => setProgress(1)}
          onError={({nativeEvent}) => {
            if (/^https?:\/\//i.test(nativeEvent.url)) currentUrl.current = nativeEvent.url;
          }}
          renderLoading={() => <View />}
          renderError={(_domain, _code, description) => (
            <View
              style={[StyleSheet.absoluteFill, styles.center, {backgroundColor: palette.bgBase}]}
            >
              <View style={[styles.card, {backgroundColor: palette.bgCard}]}>
                <Text style={[styles.heading, {color: palette.textPrimary}]}>
                  {t('screens.shortcuts.failed')}
                </Text>
                <Text numberOfLines={5} style={{textAlign: 'center', color: palette.textSecondary}}>
                  {description}
                </Text>
                <Action primary title={t('screens.shortcuts.retry')} onPress={reload} />
                <Action title={t('screens.shortcuts.browser')} onPress={openExternal} />
              </View>
            </View>
          )}
        />
        {progress > 0 && progress < 1 && (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              height: 2,
              width: `${progress * 100}%`,
              backgroundColor: palette.accent,
            }}
          />
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  bar: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, minHeight: 44},
  heading: {fontSize: 16, fontWeight: '600', textAlign: 'center'},
  strip: {gap: 8, paddingHorizontal: 12, paddingBottom: 8},
  pill: {borderRadius: 18, maxWidth: 180, paddingHorizontal: 13, paddingVertical: 7},
  center: {flex: 1, padding: 24, gap: 16, justifyContent: 'center', alignItems: 'center'},
  card: {width: '100%', maxWidth: 440, padding: 20, gap: 14, borderRadius: 18},
});
