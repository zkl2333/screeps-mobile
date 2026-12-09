import {TrendingUp} from 'lucide-react-native';
import React from 'react';

import {AppIcon} from '@/components/AppIcon';
import {PlaceholderStageScreen} from '@/components/PlaceholderStageScreen';
import {useTheme} from '@/theme/useTheme';

export default function MarketScreen() {
  const {palette} = useTheme();

  return (
    <PlaceholderStageScreen
      title="市场"
      stageLabel="阶段 1.5B 规划"
      headline="全服市场行情与挂单管理"
      summary="阶段 1.5B 将接入官方市场接口，在移动端完整呈现资源价格行情、买卖盘口深度、我的挂单管理与 Credits 资金流水。"
      icon={
        <AppIcon
          sf="chart.line.uptrend.xyaxis"
          size={44}
          weight="light"
          color={palette.textSecondary}
          fallback={<TrendingUp size={44} strokeWidth={1.6} color={palette.textSecondary} />}
        />
      }
      features={[
        {
          title: '全服行情与价格趋势',
          description: '支持按基础矿物、化合物、能量、Pixel 与压缩资源浏览均价及成交量。',
        },
        {
          title: '实时盘口与买卖挂单',
          description: '清晰展示买卖挂单价差、目标房间距离估算及单笔成交额。',
        },
        {
          title: '我的挂单与资金流水',
          description: '随时查看挂单成交进度、终端交易记录与 Credits 账户收支明细。',
        },
      ]}
    />
  );
}
