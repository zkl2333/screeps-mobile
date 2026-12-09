import {Shield} from 'lucide-react-native';
import React from 'react';

import {AppIcon} from '@/components/AppIcon';
import {PlaceholderStageScreen} from '@/components/PlaceholderStageScreen';
import {useTheme} from '@/theme/useTheme';

export default function DefensePlaceholderScreen() {
  const {palette} = useTheme();

  return (
    <PlaceholderStageScreen
      title="帝国防务"
      stageLabel="阶段 3 规划"
      headline="全分片威胁巡检、核弹预警与资源矩阵"
      summary="阶段 3 将整合所有 shard 的防务态势与跨房终端物流数据，第一时间为指挥官定位入侵敌军、低能量塔与薄弱防线。"
      icon={
        <AppIcon
          sf="shield"
          size={44}
          weight="light"
          color={palette.textSecondary}
          fallback={<Shield size={44} strokeWidth={1.6} color={palette.textSecondary} />}
        />
      }
      features={[
        {
          title: '入侵与核弹倒计时雷达',
          description: '聚合各 shard 敌对 creep 部件构成与核弹落点倒计时。',
        },
        {
          title: '防线耐久与塔能量告警',
          description: '自动排查城墙与建筑墙壁最低耐久，以及塔储备能量低于安全阈值的房间。',
        },
        {
          title: '仓库与终端库存矩阵',
          description: '一览所有房间仓库、终端的化合物库存，配合安全模式余量快速响应战备。',
        },
      ]}
    />
  );
}
