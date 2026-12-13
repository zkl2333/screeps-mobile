import assert from 'node:assert/strict';
import test from 'node:test';

import {createDemoLiveRoomSession, DEMO_USER_ID, stepDemoLiveRoomState} from '../live-room-demo.ts';
import {createEmptyLiveRoomState, parseRoomFlags, type LiveRoomObject} from '../live-room-state.ts';
import {cancelSiteCheck, confirmationSnapshot, destroyStructureCheck, flagActionCheck, resolveRoomToolError, suicideCreepCheck,
  suicidePowerCreepCheck, editKey, settleEdit, projectRoom, reconcileEdits, type PendingEdit, buildings, demoNames, editDemo, findOwnSite, placementError, roomRules, validColor,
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

test('room control permits removing buildable structures regardless of structure ownership', () => {
  for (const type of ['spawn','extension','road','constructedWall','rampart','link','storage','tower',
    'observer','powerSpawn','extractor','lab','terminal','container','nuker','factory']) {
    for (const owner of [undefined, 'other', user]) {
      const o = object(type, {user: owner});
      assert.equal(destroyStructureCheck(state(8,user,[o]),user,o).reason, null, type);
    }
  }
  for (const type of ['controller','constructionSite','source','creep','portal','keeperLair','powerBank','ruin','invaderCore']) {
    const o = object(type);
    assert.equal(destroyStructureCheck(state(8,user,[o]),user,o).reason, 'notDestructible');
  }
  const own = object('spawn', {user});
  const s = state(8,'other',[own]);
  assert.equal(destroyStructureCheck(s,user,own).reason,'ownerOnly');
  s.objects.controller.user = undefined;
  s.objects.controller.reservation = {user};
  assert.equal(destroyStructureCheck(s,user,own).reason,'ownerOnly');
  assert.equal(destroyStructureCheck({...s,objects:{spawn:own}},user,own).reason,'ownerOnly');
});

test('timed wall protection precedes hostile checks and chain removal excludes neutral walls', () => {
  const wall = object('constructedWall',{decayTime:{timestamp:123}});
  const first = {...wall, _id:'w1',user};
  const second = {...wall, _id:'w2',user:'other',decayTime:3};
  const plainWall = {...wall, _id:'w3',user,decayTime:0};
  const s = state(8,user,[wall,first,second,plainWall]);
  assert.equal(destroyStructureCheck(s,user,{...wall,user}).reason,'protectedWall');
  assert.equal(destroyStructureCheck(s,user,first).clearedWalls,2);
  const next = editDemo(s,user,{kind:'destroy',id:first._id});
  assert.deepEqual(Object.keys(next.objects),['controller','constructedWall','w3']);
  for (const [type,owner,spawning] of [
    ['creep','other',false], ['creep','2',false], ['creep','3',false], ['creep','other',true],
    ['powerCreep','other',false], ['creep',undefined,false],
  ] as const) {
    const enemy = object(type,{user:owner,spawning});
    const hostile = state(8,user,[wall,first,enemy]);
    hostile.objects.controller.safeMode = 1000;
    assert.equal(destroyStructureCheck(hostile,user,wall).reason,'protectedWall');
    assert.equal(destroyStructureCheck(hostile,user,first).reason,'hostileInRoom');
    assert.equal(editDemo(hostile,user,{kind:'destroy',id:first._id}),hostile);
  }
});

test('last Spawn warns about resources and only cancels its matching spawning Creep', () => {
  const spawn = object('spawn',{user,spawning:{name:'new'},store:{energy:0,X:5}});
  const creep = object('creep',{user,name:'new',spawning:true});
  const other = {...creep,_id:'other',name:'another'};
  const s = state(8,user,[spawn,other,creep]);
  assert.deepEqual(destroyStructureCheck(s,user,spawn),{reason:null,clearedWalls:0,
    isLastOwnSpawn:true,spawningCreepName:'new',hasStoredResources:true});
  const next = editDemo(s,user,{kind:'destroy',id:'spawn'});
  assert.deepEqual(Object.keys(next.objects),['controller','other']);
  assert.equal(suicideCreepCheck(s,user,creep).reason,'spawning');
  assert.equal(editDemo(s,user,{kind:'suicide',id:'creep'}),s);
  const two = state(8,user,[spawn,{...spawn,_id:'second'}]);
  assert.equal(destroyStructureCheck(two,user,spawn).isLastOwnSpawn,false);
});

test('unit checks require authoritative ownership and current deployment', () => {
  for (const [type,check] of [['creep',suicideCreepCheck],['powerCreep',suicidePowerCreepCheck]] as const) {
    for (const owner of [undefined,'other',user]) {
      const unit = object(type,{user:owner});
      const s = state(8,'other',[unit]);
      assert.equal(check(s,user,{...unit,user}).reason,owner === user ? null : 'unitOwnerOnly');
      assert.equal(check(s,'',unit).reason,'unitOwnerOnly');
    }
  }
  assert.equal(suicidePowerCreepCheck(state(),user,object('powerCreep',{user})).reason,'powerCreepMissing');
});

test('site and flag edits distinguish stale, pending and invalid actions', () => {
  const site = object('constructionSite',{user:'other'});
  const s = state(8,'other',[site]);
  assert.equal(cancelSiteCheck(s,user,site).reason,'siteOwnerOnly');
  assert.equal(cancelSiteCheck(s,user,{...site,_id:'pending:2'}).reason,'actionPending');
  assert.equal(cancelSiteCheck(s,user,s.objects.controller).reason,'targetMissing');
  assert.equal(cancelSiteCheck(state(),user,site).reason,'targetMissing');
  assert.equal(flagActionCheck(s,'A').reason,'flagMissing');
  assert.equal(editDemo(s,user,{kind:'delete',name:'A'}),s);
  const flag = {...tile,name:'A',color:1,secondaryColor:2};
  const live = editDemo(s,user,{kind:'flag',flag});
  assert.equal(flagActionCheck(live,'A',{...flag,color:0}).reason,'invalidColor');
  assert.equal(flagActionCheck(live,'A',flag).reason,null);
});

test('HTTP failures take priority over server strings and reset times must be trustworthy', () => {
  for (const [status,key] of [[401,'expired'],[403,'forbidden'],[429,'rate'],[408,'timeout'],
    [0,'network'],[500,'service'],[599,'service']] as const) {
    assert.equal(resolveRoomToolError({status,serverError:'invalid params'}).key,key);
  }
  const rate = (resetAtMs: number) => resolveRoomToolError({status:429,rateLimit:{resetAtMs}},'room',1000);
  assert.deepEqual(rate(2001),{key:'rateSeconds',seconds:2});
  for (const reset of [0,1000,NaN,Infinity,1e15]) assert.equal(rate(reset).key,'rate');
  for (const [serverError,key] of Object.entries({
    'invalid params':'invalidParams','invalid room':'invalidRoom','out of borders':'invalidTile',
    'not supported':'unsupported','invalid location':'invalidLocation','not a controller owner':'ownerOnly',
    ' RCL   not enough ':'rcl','too many':'global','flags limit exceeded':'flagLimit',
    'safe mode active already':'safeActive',unauthorized:'expired','not owner':'notOwner','invalid args':'invalidArgs',
  })) assert.equal(resolveRoomToolError({status:400,serverError}).key,key);
  assert.equal(resolveRoomToolError({serverError:'Name exists'},'Spawn').key,'taken');
  assert.equal(resolveRoomToolError({serverError:'name exists'},'Flag').key,'flagTaken');
  assert.deepEqual(resolveRoomToolError({status:400,serverError:'token=secret'}),{key:'failed',reason:'HTTP 400'});
});

test('removals reserve targets while sending, then expire or converge on authoritative disappearance', () => {
  for (const [kind,type] of [['destroy','road'],['suicide','creep'],['suicidePowerCreep','powerCreep']] as const) {
    const o = object(type,{user});
    const s = state(8,user,[o]);
    const edit = {kind,id:type};
    assert.notEqual(editKey(edit),editKey({kind:'cancel',id:type}));
    assert.notEqual(editKey(edit),editKey({kind:'delete',name:type}));
    const sending = [{serial:1,edit,expires:Infinity}];
    assert.equal(reconcileEdits(s,user,sending,60000).length,1);
    const accepted = settleEdit(sending,1,{tick:1},60000);
    assert.equal(projectRoom(s,user,accepted).objects[type],kind === 'destroy' ? undefined : o);
    assert.equal(reconcileEdits(s,user,accepted,77999).length,1);
    assert.deepEqual(reconcileEdits(state(),user,accepted,60001),[]);
    const expired = reconcileEdits(s,user,accepted,78000);
    assert.equal(expired.length,0);
    assert.equal(projectRoom(s,user,expired).objects[type],o);
  }
});

test('demo deletions survive 100 ticks without partial objects or respawns', () => {
  let {state:s} = createDemoLiveRoomSession();
  for (let i=0;i<15;i++) s = stepDemoLiveRoomState(s);
  assert.ok(!s.objects.demo_invader_1);
  const removed = ['demo_storage','demo_tower_2','demo_ext_2','demo_spawn_1','demo_creep_def_1','demo_operator'];
  for (const id of removed) {
    const o = s.objects[id];
    assert.ok(o,id);
    const kind = o.type === 'creep' ? 'suicide' : o.type === 'powerCreep' ? 'suicidePowerCreep' : 'destroy';
    s = editDemo(s,DEMO_USER_ID,{kind,id});
    assert.equal(s.objects[id],undefined,id);
  }
  for (let i=0;i<100;i++) {
    s = stepDemoLiveRoomState(s);
    for (const id of [...removed,'demo_spawning_creep_1','demo_invader_1']) assert.equal(s.objects[id],undefined,id);
    for (const o of Object.values(s.objects)) assert.ok(o.type,o._id);
  }
});

test('only an explicitly empty own site can bypass confirmation', () => {
  for (const owner of [user, 'other']) {
    for (const progress of [undefined,0,1]) {
      const site = object('constructionSite',{user:owner,progress});
      const s = state(8,user,[site]);
      assert.equal(cancelSiteCheck(s,user,{...site,progress:0}).requiresConfirmation,owner !== user || progress !== 0);
    }
  }
});

test('unit confirmation follows movement but rejects identity and ownership changes', () => {
  for (const [kind, type] of [['suicide', 'creep'], ['suicidePowerCreep', 'powerCreep']] as const) {
    const unit = object(type, {user, name: 'Scout'});
    const snapshot = (o: LiveRoomObject) => confirmationSnapshot(kind, o, null);
    assert.equal(snapshot(unit), snapshot({...unit, x: 11, y: 21}));
    for (const change of [{_id: 'replacement'}, {name: 'Other'}, {user: 'other'}, {type: 'spawn'}]) {
      assert.notEqual(snapshot(unit), snapshot({...unit, ...change}));
    }
  }
});

test('site confirmation tolerates progress changes while retaining site identity and position', () => {
  const site = object('constructionSite', {user, structureType: 'road', progress: 1, progressTotal: 300});
  const snapshot = (o: LiveRoomObject) => confirmationSnapshot('cancel', o, null);
  assert.equal(snapshot(site), snapshot({...site, progress: 42, progressTotal: 1500}));
  for (const change of [{_id: 'replacement'}, {structureType: 'tower'}, {user: 'other'}, {x: 11}, {y: 21}]) {
    assert.notEqual(snapshot(site), snapshot({...site, ...change}));
  }
});

test('structure confirmation detects new spawning, stored resources and last Spawn risks', () => {
  const spawn = object('spawn', {name: 'Base', user, store: {energy: 0}});
  const snapshot = (o: LiveRoomObject, others: LiveRoomObject[] = []) => {
    const risk = destroyStructureCheck(state(8, user, [o, ...others]), user, o);
    assert.equal(risk.reason, null);
    return confirmationSnapshot('destroy', o, risk);
  };
  const initial = snapshot(spawn);
  assert.notEqual(initial, snapshot({...spawn, spawning: {name: 'Scout'}}));
  assert.notEqual(initial, snapshot({...spawn, store: {energy: 1}}));
  assert.notEqual(initial, snapshot(spawn, [{...spawn, _id: 'second', name: 'Backup'}]));
  assert.notEqual(initial, snapshot({...spawn, x: 11}));
  const wall = object('constructedWall', {user, decayTime: 100});
  assert.notEqual(snapshot(wall), snapshot(wall, [{...wall, _id: 'second'}]));
});
