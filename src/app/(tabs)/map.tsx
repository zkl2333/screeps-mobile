import {Map as MapIcon} from 'lucide-react-native';
import React from 'react';

import {AppIcon} from '@/components/AppIcon';
import {PlaceholderStageScreen} from '@/components/PlaceholderStageScreen';
import {useTheme} from '@/theme/useTheme';

export default function MapPlaceholderScreen() {
  const {palette} = useTheme();

  return (
    <PlaceholderStageScreen
      title="世界地图"
      stageLabel="阶段 2 规划"
      headline="高帧率 Skia 大地图与 1:1 房间实时画布"
      summary="阶段 2 将基于官方地形、roomMap2 与 WebSocket 房间订阅流，在移动端原生呈现可双指缩放的世界扇区图与 50×50 实时房间视图。"
      icon={
        <AppIcon
          sf="map"
          size={44}
          weight="light"
          color={palette.textSecondary}
          fallback={<MapIcon size={44} strokeWidth={1.6} color={palette.textSecondary} />}
        />
      }
      features={[
        {
          title: 'Skia GPU 世界大地图',
          description: '支持按 shard 浏览势力版图、能量源矿点、通道与房间控制器占领状态。',
        },
        {
          title: '1:1 实时房间画布',
          description: '逐 tick 渲染母巢、扩展、仓库、终端、塔、城墙、建筑墙壁与 creep 动线。',
        },
        {
          title: 'RoomVisual 叠加层',
          description: '原样还原玩家脚本输出的官方 mapVisual 与 roomVisual 矢量标注。',
        },
      ]}
    />
  );
}
