import test from 'node:test';
import assert from 'node:assert/strict';

import {ConsoleStreamBuffer} from '../console-buffer.ts';
import {
  ensureBgContrast,
  formatCompactShardLabel,
  getChannelBadgeTone,
  parseConsoleMessage,
  stripConsoleHtml,
} from '../console-format.ts';

test('ConsoleStreamBuffer defaults to 500 max logs and filters by shard, search, and errorOnly', () => {
  const buffer = new ConsoleStreamBuffer({defaultShard: 'shard0'});
  assert.equal(buffer.maxLogs, 500);

  for (let i = 1; i <= 520; i++) {
    buffer.ingestConsoleFrame({
      shard: i % 2 === 0 ? 'shard1' : 'shard0',
      gameTick: 1000 + i,
      logs: [`line ${i}`],
      error: i === 515 ? 'ReferenceError: foo' : null,
    });
  }

  assert.equal(buffer.getLiveStatus().logCount, 500);
  const shard1Logs = buffer.listLogs({shard: 'shard1'});
  assert.ok(shard1Logs.every(l => l.shard === 'shard1'));

  const errorLogs = buffer.listLogs({errorOnly: true});
  assert.equal(errorLogs.length, 1);
  assert.match(errorLogs[0].message, /ReferenceError/);

  const searchLogs = buffer.listLogs({q: 'line 519'});
  assert.equal(searchLogs.length, 1);
});

test('ConsoleStreamBuffer tracks per-shard CPU/Bucket telemetry', () => {
  const buffer = new ConsoleStreamBuffer({defaultShard: 'shard0'});
  buffer.ingestCpuFrame({shard: 'shard0', cpu: 45.2, cpuLimit: 100, bucket: 9100, memory: 2048});
  buffer.recordShardTimes({shard0: 70000, shard1: 50000});

  const status = buffer.getLiveStatus();
  assert.equal(status.shards.length, 2);
  assert.equal(status.shards[0].cpu, 45.2);
  assert.equal(status.shards[0].gameTick, 70000);
  assert.equal(status.shards[1].gameTick, 50000);
});

test('ConsoleStreamBuffer isolates shardless official user/cpu frames into accountTelemetry', () => {
  const buffer = new ConsoleStreamBuffer({defaultShard: 'shard3'});
  buffer.recordShardTimes({shard2: 78_668_403, shard3: 84_763_710});
  const res = buffer.ingestCpuFrame({shard: null, cpu: 141, memory: 758_407});

  assert.equal(res, null);
  const status = buffer.getLiveStatus();
  assert.equal(status.accountTelemetry.cpu, 141);
  assert.equal(status.accountTelemetry.memory, 758_407);
  assert.equal(status.accountTelemetry.bucket, null);

  const shard3 = status.shards.find(s => s.shard === 'shard3');
  assert.equal(shard3?.cpu, null);
  assert.equal(shard3?.memory, null);
  assert.equal(shard3?.gameTick, 84_763_710);
});

test('console-format parses HTML tags, leading channel tags, room links, and dark/light contrast', () => {
  const raw =
    '<font color="#38bdf8">[防御]</font> 房间 <a href="#!/room/shard1/E23S11">E23S11</a> 发现敌军';
  const parsed = parseConsoleMessage(raw);
  assert.equal(parsed.channel, '防御');
  assert.equal(getChannelBadgeTone(parsed.channel), 'rose');
  assert.equal(parsed.plainText, '[防御] 房间 E23S11 发现敌军');
  assert.ok(parsed.segments.some(s => s.type === 'room' && s.roomName === 'E23S11' && s.shard === 'shard1'));
  assert.equal(stripConsoleHtml('<b>hello</b><br/>world'), 'hello\nworld');

  // Contrast adjustment for dark and light terminal backgrounds
  const onDark = ensureBgContrast('#111111', '#141416');
  const onLight = ensureBgContrast('#ffff00', '#f8fafc');
  assert.ok(onDark && onDark !== '#111111');
  assert.ok(onLight && onLight !== '#ffff00');

  // Compact shard label formatting for high-density console gutter
  assert.equal(formatCompactShardLabel('shard0'), 'S0');
  assert.equal(formatCompactShardLabel('shard3'), 'S3');
  assert.equal(formatCompactShardLabel('shardX'), 'SX');
  assert.equal(formatCompactShardLabel('shardSeason'), 'Season');
  assert.equal(formatCompactShardLabel('custom'), 'custom');
});
