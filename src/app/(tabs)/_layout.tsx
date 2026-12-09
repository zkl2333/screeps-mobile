import {NativeTabs} from 'expo-router/native-tabs';
import React from 'react';

import {useMessagesStore} from '@/stores/useMessagesStore';
import {useTheme} from '@/theme/useTheme';

export default function TabsLayout() {
  const {palette, isDark} = useTheme();
  const unreadCount = useMessagesStore(s => s.unreadCount);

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
        <NativeTabs.Trigger.Label>总览</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{default: 'square.grid.2x2', selected: 'square.grid.2x2.fill'}}
          md="dashboard"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="world">
        <NativeTabs.Trigger.Label>世界</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{default: 'globe.asia.australia', selected: 'globe.asia.australia.fill'}}
          md="public"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="console">
        <NativeTabs.Trigger.Label>终端</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{default: 'terminal', selected: 'terminal.fill'}}
          md="terminal"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="market">
        <NativeTabs.Trigger.Label>市场</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{default: 'chart.line.uptrend.xyaxis', selected: 'chart.line.uptrend.xyaxis'}}
          md="trending_up"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="account">
        <NativeTabs.Trigger.Label>账户</NativeTabs.Trigger.Label>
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
