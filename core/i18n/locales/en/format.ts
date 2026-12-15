import {buildFormatStructures} from '../../glossary.ts';

export const format = {
  structures: buildFormatStructures('en'),
  statUnits: {energy: 'energy', parts: 'parts', power: 'power'},
  officialStats: {
    energyHarvested: 'Energy Harvested',
    energyConstruction: 'Construction Energy',
    energyControl: 'Controller Upgraded',
    energyCreeps: 'Spawning & Upkeep',
    creepsProduced: 'Parts Produced',
    creepsLost: 'Parts Lost',
    powerProcessed: 'Power Processed',
  },
  updated: {
    notSampled: 'Not sampled yet',
    justNow: 'Just now',
    secondsAgo: '{{count}}s ago',
    minutesAgo: '{{count}}m ago',
    hoursAgo: '{{count}}h ago',
    daysAgo: '{{count}}d ago',
  },
  ticks: '{{value}} tick',
} as const;
