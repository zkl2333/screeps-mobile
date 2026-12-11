import type {DeepStringRecord} from '../../types.ts';
import type {tools as enTools} from '../en/tools.ts';

export const tools: DeepStringRecord<typeof enTools> = {
  update: {
    defaultNote: 'Android v{{versionName}} (b{{versionCode}}) 常规更新与体验优化',
    downloadedProgress: '已下载 {{size}}',
    otaEmbedded: '内嵌底座包',
    otaEmbeddedWithTime: '内嵌底座 · {{time}}',
    otaActive: '热更新 #{{id}}',
    otaActiveWithTime: '热更新 #{{id}} · {{time}}',
    otaDisabled: '开发模式 / 未启用',
    otaUnknownRuntime: '未知',
  },
  storage: {
    units: {
      terrain: '{{count}} 个房间地形',
      tiles: '{{count}} 张地图缩略图',
      badges: '{{count}} 枚徽章',
      profiles: '{{count}} 份玩家资料',
      snapshots: '{{count}} 份快照与回放',
    },
    cachedOfflineData: '已缓存离线加速数据',
    noLocalCache: '本机暂无缓存数据',
  },
  messages: {
    yesterdayWithTime: '昨天 {{time}}',
    monthDayWithTime: '{{month}}月{{day}}日 {{time}}',
    justNow: '刚刚',
    minutesAgo: '{{count}} 分钟前',
    yesterday: '昨天',
  },
  cpuShards: {
    invalidValue: '{{shard}} 的 CPU 数值无效',
    negativeValue: '{{shard}} 的 CPU 不能为负数',
    nonIntegerValue: '{{shard}} 的 CPU 必须为整数',
    exceedsTotal: '分配总和超出总上限 {{overBy}} CPU（{{allocated}} / {{total}}）',
    noChanges: '与当前线上分配一致，无需提交',
    readyNow: '当前可立即调整',
    cooldownHoursMinutes: '{{hours}} 小时 {{minutes}} 分钟后可再次调整',
    cooldownHours: '{{hours}} 小时后可再次调整',
    cooldownMinutes: '{{minutes}} 分钟后可再次调整',
  },
  branches: {
    emptyName: '请输入分支名称',
    whitespaceInName: '分支名称不能包含空白字符',
    nameTooLong: '分支名称不能超过 30 个字符',
    invalidChars: '分支名称包含非法控制字符',
    alreadyExists: '分支「{{name}}」已存在',
    cannotDeleteActiveWorld: '当前分支正在 World 运行，请先切换 World 活跃分支后再删除',
    cannotDeleteActiveSim: '当前分支正在 Sim 运行，请先切换 Sim 活跃分支后再删除',
    unknownTime: '未知时间',
    justUpdated: '刚刚更新',
    minutesAgo: '{{count}} 分钟前',
    hoursAgo: '{{count}} 小时前',
    daysAgo: '{{count}} 天前',
  },
};
