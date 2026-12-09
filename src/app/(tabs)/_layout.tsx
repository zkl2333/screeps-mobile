import {NativeTabs} from 'expo-router/unstable-native-tabs';
import React from 'react';

import {useTheme} from '@/theme/useTheme';

export default function TabsLayout() {
  const {palette, isDark} = useTheme();

  return (
    <NativeTabs
      backgroundColor={palette.tabBarBg}
      tintColor={palette.accent}
      iconColor={{
        default: palette.textMuted,
        selected: palette.accent,
      }}
      labelStyle={{
        default: {color: palette.textMuted, fontSize: 11, fontWeight: '500'},
        selected: {color: palette.accent, fontSize: 11, fontWeight: '700'},
      }}
      blurEffect={isDark ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>总览</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{default: 'square.grid.2x2', selected: 'square.grid.2x2.fill'}}
          md="dashboard"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="map">
        <NativeTabs.Trigger.Label>地图</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{default: 'map', selected: 'map.fill'}} md="map" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="console">
        <NativeTabs.Trigger.Label>终端</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{default: 'apple.terminal', selected: 'apple.terminal.fill'}}
          md="terminal"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="defense">
        <NativeTabs.Trigger.Label>防务</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{default: 'shield', selected: 'shield.fill'}} md="shield" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>设置</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{default: 'gearshape', selected: 'gearshape.fill'}}
          md="settings"
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
