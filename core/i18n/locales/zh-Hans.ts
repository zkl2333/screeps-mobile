import type {DeepStringRecord} from '../types.ts';
import type {TranslationResources} from './en.ts';
import {account} from './zh-Hans/account.ts';
import {common} from './zh-Hans/common.ts';
import {components} from './zh-Hans/components.ts';
import {demo} from './zh-Hans/demo.ts';
import {format} from './zh-Hans/format.ts';
import {inspector} from './zh-Hans/inspector.ts';
import {market} from './zh-Hans/market.ts';
import {powerCreeps} from './zh-Hans/powerCreeps.ts';
import {room} from './zh-Hans/room.ts';
import {screens} from './zh-Hans/screens.ts';
import {spp} from './zh-Hans/spp.ts';
import {stores} from './zh-Hans/stores.ts';
import {tools} from './zh-Hans/tools.ts';
import {world} from './zh-Hans/world.ts';

export const zhHans: DeepStringRecord<TranslationResources> = {
  common,
  components,
  format,
  account,
  tools,
  demo,
  world,
  powerCreeps,
  room,
  market,
  inspector,
  stores,
  screens,
  spp,
};
