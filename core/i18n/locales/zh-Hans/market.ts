import {buildMarketResources} from '../../glossary.ts';
import type {DeepStringRecord} from '../../types.ts';
import type {market as enMarket} from '../en/market.ts';

export const market: DeepStringRecord<typeof enMarket> = {
  categories: {
    all: '全部',
    base: '常用',
    compound: '化合物',
    commodity: '商品',
    account: '账号',
  },
  tiers: {
    account: '账号',
    base: '基础',
    power: 'Power',
    mineral: '原矿',
    intermediary: '合剂',
    compound: '化合物',
    compressed: '压缩',
    deposit: '沉积',
    commodity: '商品',
  },
  moneyTypes: {
    market_sell: '市场卖出',
    market_buy: '市场买入',
    market_fee: '挂单手续费',
    market: '市场交易',
    pixel_generate: 'Pixel 生成',
    cpu_unlock: 'CPU 解锁',
  },
  dealerPrefix: '对手 {{dealer}}',
  npc: 'NPC',
  orderSides: {
    buy: '买单',
    sell: '卖单',
  },
  moneyFeeActions: {
    create: '新建挂单',
    extend: '追量',
    extendWithAmount: '追量 +{{amount}}',
    change_price: '改价',
    refund: '退还手续费',
  },
  resources: buildMarketResources('zh-Hans'),
};
