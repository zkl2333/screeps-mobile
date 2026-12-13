import assert from 'node:assert/strict';
import test from 'node:test';

import {createDemoLiveRoomSession, DEMO_USER_ID, stepDemoLiveRoomState} from '../live-room-demo.ts';
import {createEmptyLiveRoomState, parseRoomFlags, type LiveRoomObject} from '../live-room-state.ts';
import {settleEdit, projectRoom, reconcileEdits, type PendingEdit, buildings, demoNames, editDemo, findOwnSite, placementError, roomRules, validColor,
  validFlagName, validTile, type Building} from '../room-tools.ts';

const user = 'me';
const room = 'W1N1';
const plain = '0'.repeat(2500);
const tile = {x: 10, y: 20};
const object = (type: string, extra: Partial<LiveRoomObject> = {}): LiveRoomObject =>
  ({type, _id: type, ...tile, ...extra});
function state(level = 8, owner = user, objects: LiveRoomObject[] = []) {
  const controller = object('controller', {x: 5, user: owner, level});
  return {...createEmptyLiveRoomState(), objects: {controller, ...Object.fromEntries(objects.map(o => [o._id,o]))}};
}
function check(structureType: Building, objects: LiveRoomObject[] = [], terrain = plain, pos = tile) {
  return placementError(roomRules(state(8, user, objects), user), terrain, {...pos, structureType});
}

test('flag input trims outer spaces and rejects invalid lengths', () => {
  for (const name of ['', '   ', 'a'.repeat(61)]) assert.ok(!validFlagName(name));
  assert.ok(validFlagName('  ' + '旗'.repeat(60) + ' '));
});

test('flag colors accept only integral codes in the supported range', () => {
  for (let n = 1; n <= 10; n++) assert.ok(validColor(n));
  for (const n of [0, 11, 1.2, NaN, Infinity]) assert.ok(!validColor(n));
});

test('flag coordinates include the border but must be discrete and inside the room', () => {
  assert.ok(validTile({x: 0, y: 49}));
  for (const x of [-1, 50, 2.3, NaN]) assert.ok(!validTile({x, y: 0}));
});

test('all 16 building types unlock and saturate at each controller level with own sites counted', () => {
  // Change points for each quota. Exercise both sides of each limit through room snapshots.
  const changes: Record<Building, Record<number, number>> = {
    spawn: {1:1,7:2,8:3}, extension: {2:5,3:10,4:20,5:30,6:40,7:50,8:60},
    road: {0:2500}, constructedWall: {2:2500}, rampart: {2:2500}, link: {5:2,6:3,7:4,8:6},
    storage: {4:1}, tower: {3:1,5:2,7:3,8:6}, observer: {8:1}, powerSpawn: {8:1},
    extractor: {6:1}, lab: {6:3,7:6,8:10}, terminal: {6:1}, container: {0:5},
    nuker: {8:1}, factory: {7:1},
  };
  for (const type of Object.keys(changes) as Building[]) {
    let max = 0;
    for (let level = 0; level <= 8; level++) {
      max = changes[type][level] ?? max;
      const structures = Array.from({length: Math.max(0,max-1)}, (_,i) => object(type, {_id: String(i)}));
      const before = roomRules(state(level, user, structures), user).quota(type);
      assert.equal(before.limit, max);
      assert.equal(before.reason, max ? null : 'locked');
      if (!max) continue;
      structures.push(object('constructionSite', {user, structureType: type}));
      assert.equal(roomRules(state(level, user, structures), user).quota(type).reason, 'full');
    }
  }
});

test('neutral rooms allow only remote construction and count other players’ sites in usage', () => {
  const neutral = state(0, '', [object('constructionSite', {structureType: 'container', user:'other'})]);
  const {quota} = roomRules(neutral, user);
  assert.deepEqual(buildings.filter(type => !quota(type).reason).sort(), ['container','road']);
  assert.equal(quota('container').used, 1);
  assert.equal(quota('constructedWall').limit, 0);
});

test('enemy ownership, reservation and active safe mode block remote construction', () => {
  const s = state(8, 'other');
  assert.equal(roomRules(s, user).quota('road').reason, 'enemy');
  s.objects.controller.safeMode = 50;
  assert.equal(roomRules(s, user).quota('road').reason, 'safe');
  s.gameTime = 51;
  s.objects.controller.user = undefined;
  s.objects.controller.reservation = {user:'other'};
  assert.equal(roomRules(s, user).quota('road').reason, 'enemy');
});

test('100-site cap considers observed global usage and own room sites', () => {
  const sites = Array.from({length: 100}, (_,i) => object('constructionSite', {_id:String(i),user,structureType:'road'}));
  assert.equal(roomRules(state(), user, 100).quota('road').reason, 'global');
  assert.equal(roomRules(state(8,user,sites), user).quota('road').reason, 'global');
  assert.equal(roomRules(state(), user, 99).quota('road').reason, null);
});

test('all buildings reject edges, only roads and containers can border open exits', () => {
  for (const type of buildings) {
    for (const pos of [{x:0,y:2},{x:2,y:49},{x:49,y:3},{x:2,y:0}]) {
      assert.equal(check(type, [], plain, pos), 'edge');
    }
  }
  assert.equal(check('tower', [], plain, {x:1,y:20}), 'nearExit');
  assert.equal(check('container', [], plain, {x:1,y:20}), null);
});

test('roads can tunnel through both wall encodings, extractors require minerals', () => {
  for (const c of ['1','3']) {
    const terrain = c.repeat(2500);
    assert.equal(check('road', [], terrain), null);
    assert.equal(check('tower', [], terrain), 'wall');
    assert.equal(check('extractor', [], terrain), 'mineral');
    assert.equal(check('extractor', [object('mineral')], terrain), null);
  }
  assert.equal(check('road', [], ''), 'waiting');
});

test('compatible overlays allow a road with a container or a rampart over a structure', () => {
  assert.equal(check('extension', [object('road')]), null);
  assert.equal(check('rampart', [object('road')]), null);
  assert.equal(check('road', [object('container')]), null);
  assert.equal(check('container', [object('road'),object('rampart')]), null);
  assert.equal(check('rampart', [object('tower')]), null);
  assert.equal(check('tower', [object('rampart'),object('creep')]), null);
  assert.equal(check('tower', [object('storage')]), 'occupied');
  assert.equal(check('road', [object('spawn')]), 'occupied');
});

test('duplicates and unfinished overlays are rejected even on compatible tiles', () => {
  assert.equal(check('road', [object('road')]), 'duplicate');
  const site = object('constructionSite', {structureType:'road'});
  assert.equal(check('road', [site]), 'duplicate');
  assert.equal(check('rampart', [site]), 'occupied');
});

test('site reconciliation matches only own construction site at requested tile and type', () => {
  const site = {...tile, structureType: 'road' as const};
  const mine = object('constructionSite', {...site,user});
  assert.equal(findOwnSite([{...mine,user:'other'},{...mine,x:8},{...mine,structureType:'tower'},mine],user,site), mine);
});

test('Demo flag round trip preserves colors on move and does not mutate the original', () => {
  const s = createEmptyLiveRoomState();
  const flag = {...tile, name: demoNames(s,'Flag').next, color:1, secondaryColor:10};
  const added = editDemo(s,user,{kind:'flag',flag});
  assert.equal(s.flags,'');
  assert.equal(added.flags,'Flag1~1~10~10~20');
  assert.equal(demoNames(added,'Flag').next,'Flag2');
  const colors = {color:5, secondaryColor:2};
  const changed = editDemo(added,user,{kind:'color',name:flag.name,colors});
  const moved = editDemo(changed,user,{kind:'flag',flag:{...parseRoomFlags(changed.flags)[0],x:49}});
  assert.equal(moved.flags,'Flag1~5~2~49~20');
  assert.equal(editDemo(moved,user,{kind:'delete',name:flag.name}).flags,'');
  assert.equal(editDemo(added,user,{kind:'flag',flag:{...flag,color:11}}), added);
});

test('Demo Spawn naming reserves sites until cancellation and edits persist across ticks', () => {
  const {state: s} = createDemoLiveRoomSession();
  const name = demoNames(s,'Spawn').next;
  assert.equal(roomRules(s, DEMO_USER_ID).quota('spawn').reason, null);
  const site = {...tile,structureType:'spawn' as const,name};
  const added = editDemo(s,DEMO_USER_ID,{kind:'build',site,room,id:'new'});
  assert.notEqual(demoNames(added,'Spawn').next, name);
  assert.equal(s.objects.new, undefined);
  const tick = stepDemoLiveRoomState(added);
  assert.equal(findOwnSite(Object.values(tick.objects), DEMO_USER_ID,site)?._id,'new');
  assert.equal(editDemo(tick,'other',{kind:'cancel',id:'new'}),tick);
  const undone = editDemo(tick,DEMO_USER_ID,{kind:'cancel',id:'new'});
  assert.equal(demoNames(undone,'Spawn').next,name);
  const cancelled = editDemo(undone, DEMO_USER_ID,{kind:'cancel',id:'demo_site_1'});
  assert.equal(stepDemoLiveRoomState(cancelled).objects.demo_site_1,undefined);
});

test('Demo road progress reflects terrain cost without changing other buildings', () => {
  const build = (structureType: Building, terrain: string) => editDemo(state(), user, {
    kind: 'build', id: 'new', room, site: {...tile, structureType}, terrain: terrain.repeat(2500),
  }).objects.new.progressTotal;
  assert.equal(build('road', '2'), 1500);
  assert.equal(build('road', '1'), 45000);
  assert.equal(build('spawn', '2'), 15000);
});

test('controller ownership permits cancelling foreign sites, reservation alone does not', () => {
  const site = object('constructionSite', {user:'other', structureType:'spawn'});
  const s = state(1,user,[site]);
  assert.equal(roomRules(s,user).quota('spawn').reason, 'full');
  assert.ok(roomRules(s,user).canCancel(site));
  assert.equal(editDemo(s,user,{kind:'cancel',id:site._id}).objects[site._id], undefined);
  s.objects.controller.user = undefined;
  s.objects.controller.reservation = {user};
  assert.ok(!roomRules(s,user).canCancel(site));
  assert.ok(roomRules(s,'other').canCancel(site));
});

test('special flag names survive Demo encoding, projected movement, rollback and stream handoff', () => {
  const flag = {...tile,name:'a|~b|',color:10,secondaryColor:2};
  const s = editDemo(state(),user,{kind:'flag',flag});
  assert.equal(s.flags,'a$VLINE$$TILDE$b$VLINE$~10~2~10~20');
  const moved: PendingEdit = {serial:1,expires:20,edit:{kind:'flag',flag:{...flag,x:14}}};
  const view = projectRoom(s,user,[moved]);
  assert.deepEqual(parseRoomFlags(view.flags).map(f => [f.name,f.x]),[[flag.name,14]]);
  assert.equal(parseRoomFlags(projectRoom(s,user,[]).flags)[0].x,10);
  assert.deepEqual(reconcileEdits(editDemo(s,user,moved.edit),user,[moved],1),[]);
  const del: PendingEdit = {serial:2,expires:20,edit:{kind:'delete',name:flag.name}};
  assert.equal(projectRoom(s,user,[del]).flags,'');
  assert.deepEqual(reconcileEdits(state(),user,[del],1),[]);
});

test('projected site waits for a usable id, reconciles without duplication and expires offline', () => {
  const s = state();
  const site = {...tile,structureType:'road' as const};
  const edit = {kind:'build' as const,id:'pending:1',room,site};
  const item = {serial:1,expires:20,edit};
  const view = projectRoom(s,user,[item]);
  assert.ok(!roomRules(view,user).canCancel(view.objects[edit.id]));
  assert.ok(!(edit.id in s.objects));
  assert.deepEqual(reconcileEdits(s,user,[item],20),[]);
  const live = editDemo(s,user,{...edit,id:'real'});
  assert.equal(roomRules(projectRoom(live,user,[item]),user).sites,1);
  assert.deepEqual(reconcileEdits(live,user,[item],1),[]);
  const del: PendingEdit = {serial:2,expires:20,edit:{kind:'cancel',id:'real'}};
  assert.equal(projectRoom(live,user,[del]).objects.real,undefined);
  assert.equal(projectRoom(live,user,[]).objects.real._id,'real');
  assert.deepEqual(reconcileEdits(s,user,[del],1),[]);
});

test('a returned id enables immediate cancellation and a failed cancel restores only its site', () => {
  const s = {...state(),gameTime:12};
  const edit = {kind:'build' as const,id:'pending:1',room,site:{...tile,structureType:'road' as const}};
  const pending = [{serial:1,expires:20,edit}];
  const created = settleEdit(pending,1,{tick:12,id:'real'});
  assert.notEqual(projectRoom(s,user,pending).localRevision,projectRoom(s,user,created).localRevision);
  assert.equal(projectRoom(s,user,pending).localRevision,
    projectRoom(s,user,settleEdit(pending,1,{tick:12})).localRevision);
  const both: PendingEdit[] = [...created,{serial:2,expires:21,edit:{kind:'cancel',id:'real'}}];
  assert.equal(projectRoom(s,user,both).objects.real,undefined);
  const restored = projectRoom(s,user,settleEdit(both,2,null));
  assert.ok(roomRules(restored,user).canCancel(restored.objects.real));
  assert.equal(restored.objects[edit.id],undefined);
  const accepted = settleEdit(both,2,{tick:12});
  assert.equal(reconcileEdits(s,user,accepted,2).length,2);
  assert.deepEqual(reconcileEdits({...s,gameTime:13},user,accepted,2),[]);
});

test('a single server update can confirm both movement and a later color change', () => {
  const flag = {...tile,name:'A',color:10,secondaryColor:10};
  const colors = {color:1,secondaryColor:3};
  const edits: PendingEdit[] = [
    {serial:1,expires:20,edit:{kind:'flag',flag}},
    {serial:2,expires:21,edit:{kind:'color',name:'A',colors}},
  ];
  const s = editDemo(state(),user,{kind:'flag',flag:{...flag,...colors,x:3}});
  assert.equal(reconcileEdits(s,user,edits,1).length,2);
  assert.deepEqual(reconcileEdits(editDemo(s,user,{kind:'flag',flag:{...flag,...colors}}),user,edits,2),[]);
});
