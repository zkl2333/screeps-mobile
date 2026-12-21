import type {DeepStringRecord} from '../../types.ts';
import type {common as enCommon} from '../en/common.ts';

export const common: DeepStringRecord<typeof enCommon> = {
  tabs: {
    overview: '总览',
    world: '世界',
    explore: '探索',
    console: '控制台',
    terminal: '终端',
    market: '市场',
    account: '账户',
  },
  language: {
    title: '语言',
    system: '跟随系统',
    zhHans: '简体中文',
    en: 'English',
  },
  actions: {
    cancel: '取消',
  },
  defaultCommander: '指挥官',
};
