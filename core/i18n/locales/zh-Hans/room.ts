import type {DeepStringRecord} from '../../types.ts';
import type {room as enRoom} from '../en/room.ts';

export const room: DeepStringRecord<typeof enRoom> = {
  historyErrors: {
    invalidChunk: '回放块数据结构无效：缺少 ticks 帧映射',
    invalidTargetTick: '目标 tick 无效',
    emptyChunk: '回放块 #{{base}} 不包含任何有效帧数据',
    missingBaseFrame: '回放块 #{{base}} 缺少基准起始帧（首个有效帧为 #{{firstTick}}），无法还原差分状态',
    outOfRange: '目标 tick #{{target}} 超出回放块 #{{base}} 的有效范围（#{{firstTick}} ~ #{{lastTick}}）',
    missingFrame: '回放块 #{{base}} 在 tick #{{tick}} 存在缺帧，无法连续还原至 #{{target}}',
    unknownRoom: '未知房间',
    futureTick: '目标 tick #{{target}} 尚未到达（当前约 #{{nowTick}}），最新可回放至 #{{latestComplete}}。',
    writingChunk: '当前块 #{{base}} 正在写入、尚未落盘，最新完整回放可查到 #{{latestComplete}}。',
    expiredRetention: '房间 {{room}} 的 tick #{{target}} 已超过约 19 天（{{retention}} tick）保留期，历史录像已过期清理。',
    notFound: '未找到房间 {{room}} 在 #{{base}} 块的历史录像：当时房间可能不活跃或官方缺失该块，可试试相邻 ±100 tick。',
  },
  renderer: {
    webglError: 'WebGL 渲染器异常',
  },
  safeModeDuration: {
    hoursMinutes: '{{hours}}时 {{minutes}}分',
    minutesSeconds: '{{minutes}}分 {{seconds}}秒',
    seconds: '{{seconds}}秒',
  },
};
