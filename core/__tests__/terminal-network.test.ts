import assert from 'node:assert/strict';
import test from 'node:test';

import {
  analyzeTerminalNetwork,
  getRoomSectorKey,
  type TerminalNetworkRoomInput,
} from '../terminal-network.ts';

function activeRoom(roomName: string, status: string = 'normal'): TerminalNetworkRoomInput {
  return {roomName, status, terminalNode: {active: true}};
}

function inactiveRoom(roomName: string): TerminalNetworkRoomInput {
  return {roomName, status: 'normal', terminalNode: {active: false}};
}

test('getRoomSectorKey returns null for highways and groups 10x10 sectors accurately across quadrants', () => {
  assert.equal(getRoomSectorKey(0, 0), null); // E0S0
  assert.equal(getRoomSectorKey(-1, -1), null); // W0N0
  assert.equal(getRoomSectorKey(10, 5), null); // E10S5
  assert.equal(getRoomSectorKey(-11, 5), null); // W10S5
  assert.equal(getRoomSectorKey(5, -11), null); // E5N10

  // E1N1 (wx=1, wy=-2) and E9N9 (wx=9, wy=-10) share the same sector; E11N9 (wx=11, wy=-10) differs
  assert.equal(getRoomSectorKey(1, -2), getRoomSectorKey(9, -10));
  assert.notEqual(getRoomSectorKey(1, -2), getRoomSectorKey(11, -10));

  // W1N1 (wx=-2, wy=-2) and W9N9 (wx=-10, wy=-10) share the same sector; W11N9 (wx=-12, wy=-10) differs
  assert.equal(getRoomSectorKey(-2, -2), getRoomSectorKey(-10, -10));
  assert.notEqual(getRoomSectorKey(-2, -2), getRoomSectorKey(-12, -10));

  // Quadrants stay distinct
  assert.notEqual(getRoomSectorKey(1, -2), getRoomSectorKey(-2, -2));
  assert.notEqual(getRoomSectorKey(1, 1), getRoomSectorKey(1, -2));
});

test('analyzeTerminalNetwork handles empty input and single cross-meridian main network', () => {
  const empty = analyzeTerminalNetwork([]);
  assert.equal(empty.nodesByRoom.size, 0);
  assert.deepEqual(empty.summary, {
    activeNodeCount: 0,
    componentCount: 0,
    islandCount: 0,
    isolatedNodeCount: 0,
    mainNetworkNodes: 0,
  });

  const acrossMeridian = analyzeTerminalNetwork([
    activeRoom('W1N1'),
    activeRoom('W0N1'),
    activeRoom('E0N1'),
    activeRoom('E1N1'),
  ]);
  assert.equal(acrossMeridian.summary.activeNodeCount, 4);
  assert.equal(acrossMeridian.summary.componentCount, 1);
  assert.equal(acrossMeridian.summary.islandCount, 0);
  assert.equal(acrossMeridian.summary.isolatedNodeCount, 0);
  assert.equal(acrossMeridian.summary.mainNetworkNodes, 4);

  const w1 = acrossMeridian.nodesByRoom.get('W1N1')!;
  const e1 = acrossMeridian.nodesByRoom.get('E1N1')!;
  assert.equal(w1.isMainNetwork, true);
  assert.equal(e1.isMainNetwork, true);
  assert.equal(w1.componentId, e1.componentId);
  assert.equal(w1.sectorCount, 2);
});

test('analyzeTerminalNetwork separates islands, isolated singletons, and re-merges when bridged', () => {
  // Disconnect by omitting/disabling E3N1
  const split = analyzeTerminalNetwork([
    activeRoom('E1N1'),
    activeRoom('E2N1'),
    activeRoom('E2N2'),
    inactiveRoom('E3N1'), // breaks link
    activeRoom('E4N1'),
    activeRoom('E5N1'),
    activeRoom('E8N8'), // single isolated node
    activeRoom('E1N5', 'closed'), // excluded
    activeRoom('E2N5', 'out of borders'), // excluded
  ]);

  assert.equal(split.summary.activeNodeCount, 6);
  assert.equal(split.summary.componentCount, 3);
  assert.equal(split.summary.islandCount, 1);
  assert.equal(split.summary.isolatedNodeCount, 1);
  assert.equal(split.summary.mainNetworkNodes, 3);

  const mainInfo = split.nodesByRoom.get('E1N1')!;
  const islandInfo = split.nodesByRoom.get('E4N1')!;
  const singleInfo = split.nodesByRoom.get('E8N8')!;

  assert.equal(mainInfo.isMainNetwork, true);
  assert.equal(islandInfo.isMainNetwork, false);
  assert.equal(islandInfo.isIsolated, false);
  assert.equal(singleInfo.isMainNetwork, false);
  assert.equal(singleInfo.isIsolated, true);

  // Main, island, and isolated singleton all receive distinct colors
  assert.notEqual(mainInfo.color, islandInfo.color);
  assert.notEqual(mainInfo.color, singleInfo.color);
  assert.notEqual(islandInfo.color, singleInfo.color);

  // Inactive, closed, and out-of-borders rooms are excluded
  assert.equal(split.nodesByRoom.has('E3N1'), false);
  assert.equal(split.nodesByRoom.has('E1N5'), false);
  assert.equal(split.nodesByRoom.has('E2N5'), false);

  // Bridge room restored -> main + island merge into one component of size 6
  const bridged = analyzeTerminalNetwork([
    activeRoom('E1N1'),
    activeRoom('E2N1'),
    activeRoom('E2N2'),
    activeRoom('E3N1'),
    activeRoom('E4N1'),
    activeRoom('E5N1'),
    activeRoom('E8N8'),
  ]);
  assert.equal(bridged.summary.componentCount, 2);
  assert.equal(bridged.summary.islandCount, 0);
  assert.equal(bridged.summary.mainNetworkNodes, 6);
  assert.equal(
    bridged.nodesByRoom.get('E1N1')!.componentId,
    bridged.nodesByRoom.get('E5N1')!.componentId,
  );
  assert.equal(bridged.nodesByRoom.get('E5N1')!.isMainNetwork, true);
});

test('analyzeTerminalNetwork ranks by sector count before node count and breaks ties deterministically', () => {
  // 4 nodes spanning 2 sectors (E0N0 & E1N0) should beat 5 nodes contained in 1 sector (E0S0)
  const sectorBeatsSize = analyzeTerminalNetwork([
    activeRoom('E1S1'),
    activeRoom('E2S1'),
    activeRoom('E3S1'),
    activeRoom('E4S1'),
    activeRoom('E5S1'),
    activeRoom('E9N1'),
    activeRoom('E10N1'),
    activeRoom('E11N1'),
    activeRoom('E12N1'),
  ]);
  assert.equal(sectorBeatsSize.nodesByRoom.get('E11N1')!.isMainNetwork, true);
  assert.equal(sectorBeatsSize.nodesByRoom.get('E1S1')!.isMainNetwork, false);
  assert.equal(sectorBeatsSize.summary.mainNetworkNodes, 4);

  // Tie-breaking is identical regardless of room insertion order
  const orderA = analyzeTerminalNetwork([
    activeRoom('E1N1'),
    activeRoom('E2N1'),
    activeRoom('E1N4'),
    activeRoom('E2N4'),
    activeRoom('E1N7'),
    activeRoom('E2N7'),
  ]);
  const orderB = analyzeTerminalNetwork([
    activeRoom('E2N7'),
    activeRoom('E1N7'),
    activeRoom('E2N4'),
    activeRoom('E1N4'),
    activeRoom('E2N1'),
    activeRoom('E1N1'),
  ]);
  for (const room of ['E1N1', 'E1N4', 'E1N7']) {
    assert.deepEqual(orderA.nodesByRoom.get(room), orderB.nodesByRoom.get(room));
  }
  assert.equal(orderA.nodesByRoom.get('E1N1')!.isMainNetwork, true);
  assert.notEqual(
    orderA.nodesByRoom.get('E1N4')!.color,
    orderA.nodesByRoom.get('E1N7')!.color,
  );
});

test('analyzeTerminalNetwork treats diagonal neighbors as disconnected and single highway nodes as isolated', () => {
  const diagonal = analyzeTerminalNetwork([
    activeRoom('E1N1'),
    activeRoom('E2N2'),
  ]);
  assert.equal(diagonal.summary.componentCount, 2);
  assert.notEqual(
    diagonal.nodesByRoom.get('E1N1')!.componentId,
    diagonal.nodesByRoom.get('E2N2')!.componentId,
  );
  assert.equal(diagonal.nodesByRoom.get('E2N2')!.isIsolated, true);

  // Single active node on highway (sectorCount = 0) should be isolated, not main network
  const singleHighway = analyzeTerminalNetwork([activeRoom('E0N0')]);
  const hwInfo = singleHighway.nodesByRoom.get('E0N0')!;
  assert.equal(hwInfo.isMainNetwork, false);
  assert.equal(hwInfo.isIsolated, true);
  assert.equal(hwInfo.sectorCount, 0);
  assert.equal(singleHighway.summary.mainNetworkNodes, 0);
  assert.equal(singleHighway.summary.isolatedNodeCount, 1);
});

test('analyzeTerminalNetwork handles more islands than palette colors without throwing', () => {
  const rooms: TerminalNetworkRoomInput[] = [];
  for (let i = 0; i < 12; i++) {
    const y = i * 2 + 1;
    rooms.push(activeRoom(`E1N${y}`));
    rooms.push(activeRoom(`E2N${y}`));
  }
  const result = analyzeTerminalNetwork(rooms);
  assert.equal(result.summary.componentCount, 12);
  assert.equal(result.summary.islandCount, 11);
  assert.equal(result.summary.mainNetworkNodes, 2);
  assert.equal(result.nodesByRoom.size, 24);
  for (const info of result.nodesByRoom.values()) {
    assert.ok(typeof info.color === 'string' && info.color.length > 0);
    assert.ok(typeof info.linkColor === 'string' && info.linkColor.length > 0);
  }
});
