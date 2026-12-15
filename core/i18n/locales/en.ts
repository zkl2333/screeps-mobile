import {account} from './en/account.ts';
import {common} from './en/common.ts';
import {components} from './en/components.ts';
import {demo} from './en/demo.ts';
import {format} from './en/format.ts';
import {inspector} from './en/inspector.ts';
import {market} from './en/market.ts';
import {powerCreeps} from './en/powerCreeps.ts';
import {room} from './en/room.ts';
import {screens} from './en/screens.ts';
import {spp} from './en/spp.ts';
import {stores} from './en/stores.ts';
import {tools} from './en/tools.ts';
import {world} from './en/world.ts';

export const en = {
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
} as const;

export type TranslationResources = typeof en;
