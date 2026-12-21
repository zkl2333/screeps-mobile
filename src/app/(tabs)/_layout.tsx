import {Tabs} from 'expo-router';
import {NativeTabs} from 'expo-router/native-tabs';
import {Globe, LayoutGrid, Terminal, TrendingUp, UserCircle} from 'lucide-react-native';
import React from 'react';
import {Platform, StyleSheet} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {useTheme} from '@/theme/useTheme';

export default function TabsLayout() {
  const {t} = useAppTranslation();
  const {palette, isDark} = useTheme();
  const unreadCount = useMessagesStore(s => s.unreadCount);
  const insets = useSafeAreaInsets();

  if (Platform.OS === 'ios') {
    return (
      <NativeTabs
        backgroundColor={palette.tabBarBg}
        tintColor={palette.accent}
        iconColor={{
          default: palette.textSecondary,
          selected: palette.accent,
        }}
        labelStyle={{
          default: {color: palette.textSecondary, fontSize: 11, fontWeight: '500'},
          selected: {color: palette.accent, fontSize: 11, fontWeight: '600'},
        }}
        blurEffect={isDark ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Label>{t('common.tabs.overview')}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{default: 'square.grid.2x2', selected: 'square.grid.2x2.fill'}}
            md="dashboard"
          />
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="world">
          <NativeTabs.Trigger.Label>{t('common.tabs.world')}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{default: 'globe.asia.australia', selected: 'globe.asia.australia.fill'}}
            md="public"
          />
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="terminal">
          <NativeTabs.Trigger.Label>{t('common.tabs.terminal')}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{default: 'terminal', selected: 'terminal.fill'}}
            md="terminal"
          />
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="market">
          <NativeTabs.Trigger.Label>{t('common.tabs.market')}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{default: 'chart.line.uptrend.xyaxis', selected: 'chart.line.uptrend.xyaxis'}}
            md="trending_up"
          />
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="account">
          <NativeTabs.Trigger.Label>{t('common.tabs.account')}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon
            sf={{default: 'person.crop.circle', selected: 'person.crop.circle.fill'}}
            md="account_circle"
          />
          {unreadCount > 0 ? (
            <NativeTabs.Trigger.Badge>
              {unreadCount > 99 ? '99+' : String(unreadCount)}
            </NativeTabs.Trigger.Badge>
          ) : null}
        </NativeTabs.Trigger>
      </NativeTabs>
    );
  }

  const bottomPad = Math.max(insets.bottom, 6);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: true,
        tabBarLabelPosition: 'below-icon',
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: palette.accent,
        tabBarInactiveTintColor: palette.textSecondary,
        tabBarStyle: {
          backgroundColor: palette.tabBarBg,
          borderTopColor: palette.tabBarBorder,
          borderTopWidth: StyleSheet.hairlineWidth,
          height: 54 + bottomPad,
          paddingBottom: bottomPad,
          paddingTop: 5,
          elevation: 0,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
          marginTop: 1,
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: t('common.tabs.overview'),
          tabBarIcon: ({color}) => <LayoutGrid size={20} color={color} />,
        }}
      />
      <Tabs.Screen
        name="world"
        options={{
          title: t('common.tabs.world'),
          tabBarIcon: ({color}) => <Globe size={20} color={color} />,
        }}
      />
      <Tabs.Screen
        name="terminal"
        options={{
          title: t('common.tabs.terminal'),
          tabBarIcon: ({color}) => <Terminal size={20} color={color} />,
        }}
      />
      <Tabs.Screen
        name="market"
        options={{
          title: t('common.tabs.market'),
          tabBarIcon: ({color}) => <TrendingUp size={20} color={color} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: t('common.tabs.account'),
          tabBarIcon: ({color}) => <UserCircle size={20} color={color} />,
          tabBarBadge: unreadCount > 0 ? (unreadCount > 99 ? '99+' : unreadCount) : undefined,
          tabBarBadgeStyle: {
            backgroundColor: palette.danger,
            color: '#FFFFFF',
            fontSize: 10,
            fontWeight: '700',
          },
        }}
      />
    </Tabs>
  );
}
