import type {DeepStringRecord} from '../../types.ts';
import type {format as enFormat} from '../en/format.ts';

export const format: DeepStringRecord<typeof enFormat> = {
  structures: {
    spawn: '母巢',
    extension: '扩展',
    road: '道路',
    container: '容器',
    storage: '仓库',
    tower: '塔',
    rampart: '城墙',
    constructedWall: '建筑墙壁',
    link: 'Link',
    extractor: '矿机',
    lab: '实验室',
    terminal: '终端',
    observer: '观察者',
    factory: '工厂',
    powerSpawn: '超能母巢',
    nuker: '核弹发射井',
    controller: '控制器',
    constructionSite: '建筑工地',
  },
  statUnits: {energy: '能量', parts: '部件', power: 'Power'},
  officialStats: {
    energyHarvested: '能量采集',
    energyConstruction: '建造投入',
    energyControl: '控制器升级',
    energyCreeps: '孵化与维护',
    creepsProduced: '部件生产',
    creepsLost: '部件损失',
    powerProcessed: '超能处理',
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
