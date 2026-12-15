import {buildFormatStructures} from '../../glossary.ts';
import type {DeepStringRecord} from '../../types.ts';
import type {format as enFormat} from '../en/format.ts';

export const format: DeepStringRecord<typeof enFormat> = {
  structures: buildFormatStructures('zh-Hans'),
  statUnits: {energy: '能量', parts: '部件', power: 'Power'},
  officialStats: {
    energyHarvested: '能量采集',
    energyConstruction: '建造投入',
    energyControl: '控制器升级',
    energyCreeps: '孵化与维护',
    creepsProduced: '部件生产',
    creepsLost: '部件损失',
    powerProcessed: 'Power 处理',
  },
  updated: {
    notSampled: '尚未采样',
    justNow: '刚刚',
    secondsAgo: '{{count}} 秒前',
    minutesAgo: '{{count}} 分钟前',
    hoursAgo: '{{count}} 小时前',
    daysAgo: '{{count}} 天前',
  },
  ticks: '{{value}} tick',
};
