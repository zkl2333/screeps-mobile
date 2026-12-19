import {buildMarketResources} from '../../glossary.ts';

export const market = {
  categories: {
    all: 'All',
    base: 'Base',
    compound: 'Compounds',
    commodity: 'Commodities',
    account: 'Account',
  },
  tiers: {
    account: 'Account',
    base: 'Base',
    power: 'Power',
    mineral: 'Mineral',
    intermediary: 'Base Mix',
    compound: 'Compound',
    compressed: 'Compressed',
    deposit: 'Deposit',
    commodity: 'Commodity',
  },
  moneyTypes: {
    market_sell: 'Market Sell',
    market_buy: 'Market Buy',
    market_fee: 'Order Fee',
    market: 'Market Trade',
    pixel_generate: 'Pixel Generated',
    cpu_unlock: 'CPU Unlock',
  },
  dealerPrefix: 'Dealer {{dealer}}',
  npc: 'NPC',
  orderSides: {
    buy: 'Buy Order',
    sell: 'Sell Order',
  },
  moneyFeeActions: {
    create: 'New Order',
    extend: 'Extend',
    extendWithAmount: 'Extend +{{amount}}',
    change_price: 'Reprice',
    refund: 'Fee Refund',
  },
  resources: buildMarketResources('en'),
} as const;
