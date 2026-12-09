import LZString from 'lz-string';
import { resolveItemProperties } from './item-properties-helper.mjs';
import { loadTypeScript } from './load-typescript.mjs';
import { errors, errorNames, errorValues } from './errors-helper.mjs';
import { interactionPermission } from "./permissions-helper.mjs";
import { renderAction, dictionaryText, pronounEntries } from './action-helper.mjs';
import { receivedSpeech } from './speech-helper.mjs';
import { nativeActivities, activityReason, activityTargetReason, createActivityInventoryCheck, createActivityContext, definitions } from './native-helper.mjs';
import { extensionActivities, extensionText } from './extensions-helper.mjs';
import { hasPenis, physicalGroup, textGroup, activityLabel, cuddleNames, cuddleReason, cuddleState, createCuddleItem } from './activity-helper.mjs';
import { gameCatalog } from './catalog-helper.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { t, setLocale, localizeStatus } from './i18n-helper.mjs';
import { afcLovers, embeddedAction } from './community-helper.mjs';
import { validAppearance, copyAppearance, releaseAppearance } from './safety-helper.mjs';
import { decodeFriendNames, contactName } from './history-helper.mjs';

async function setup(environment, relayAvailable = true, account = {}, storage = new Map(), hooks = {}) {
  setLocale('zh');
  const handlers = new Map();
  const sent = [];
  const timers = new Map();
  let timerId = 0;
  const socket = {
    connected: true,
    on(event, callback) { handlers.set(event, callback); },
    onAny(callback) { handlers.set('any', callback); },
    emit(event, payload) { sent.push({ event, payload }); },
    removeAllListeners() { handlers.clear(); },
    connect() { this.connected = true; handlers.get('connect')?.(); return this; },
    disconnect() { this.connected = false; handlers.get('disconnect')?.('io client disconnect'); return this; },
  };
  const RoomSearch = new Function("window", loadTypeScript("src/network/room-search.ts")+";return RoomSearch;")({setTimeout(fn){timers.set(++timerId,fn);return timerId;},clearTimeout(id){timers.delete(id);}});
  const context = {
    echoPresence: new Function(loadTypeScript('src/network/echo-presence.ts')+';return echoPresence;')(),
    bcxSummon: new Function("LZString",...errorNames,loadTypeScript("src/network/bcx-summon.ts")+";return bcxSummon;")(LZString,...errorValues),
    RoomSearch, interactionPermission,
    canFollowLeash: new Function('definitions','interactionPermission','resolveItemProperties',loadTypeScript('src/action/leash.ts')+';return canFollowLeash;')(definitions,interactionPermission,resolveItemProperties),
    LeashSession: new Function(loadTypeScript('src/network/leash-session.ts')+';return LeashSession;')(),
    decodeFriendNames, contactName, ...errors,
    hasPenis, physicalGroup, textGroup, activityLabel, cuddleNames, cuddleReason, cuddleState, createCuddleItem, receivedSpeech,
    localStorage: { getItem(key) { return storage.get(key) ?? null; }, setItem(key, value) { storage.set(key, value); } },
    console: hooks.console ?? { warn() {}, error() {}, log() {} },
    io: hooks.io ?? (() => socket), nativeActivities, activityReason, activityTargetReason, createActivityContext, extensionActivities, extensionText, renderAction, dictionaryText, pronounEntries, t, localizeStatus, validAppearance, copyAppearance, releaseAppearance, afcLovers, embeddedAction,
    exports: {},
    require: () => ({ io: () => socket }),
    window: { setTimeout(fn) { timers.set(++timerId, fn); return timerId; }, clearTimeout(id) { timers.delete(id); } },
    crypto: { randomUUID: () => 'message-id' },
    location: { origin: 'https://lite.example' },
    AbortSignal,
    fetch: hooks.fetch ?? (async () => ({ ok: relayAvailable, json: async () => relayAvailable ? ({ service: 'bc-lite-relay', version: 1 }) : ({}) })),
  };
  const javascript = loadTypeScript('src/network/client.ts');
  vm.runInNewContext(`${javascript}\nexports.BcLiteClient = BcLiteClient;`, context);
  const client = new context.exports.BcLiteClient();
  let state;
  client.subscribe(value => { state = value; });
  if (hooks.expectLoginError) {
    let loginError;
    try { await client.login('test', 'not-a-real-password'); } catch (error) { loginError = error; }
    return { client, state: () => state, loginError };
  }
  await client.login('test', 'not-a-real-password');
  if (!relayAvailable) return { client, handlers, sent, timers, state: () => state };
  handlers.get('LoginResponse')({ AccountName: 'test', Name: 'Test', ID: 'socket', MemberNumber: 123, Environment: environment, ...account });
  handlers.get('ServerInfo')({ OnlinePlayers: 345 });
  return { client, handlers, sent, timers, state: () => state };
}

const request = { Query: '', Space: 'X', Language: '', Game: '', FullRooms: false, ShowLocked: true, SearchDescs: false };

test('R132 minimized properties remain raw across all character synchronization paths', async () => {
  const item = { Group: 'ItemArms', Name: 'DuctTape', Property: { TypeRecord: { typed: 1 } }, Craft: { Name: 'Partial craft', Effects: { Painful: 1 } } };
  const f = await setup('PROD', true, { Appearance: [item] });
  const actor = { MemberNumber: 55, Appearance: [] };
  const check = character => {
    assert.equal(createActivityInventoryCheck(actor, character)('ItemButt', ['ZoneAccessible']), 'native.blocked');
    assert.equal(JSON.stringify(character.Appearance), JSON.stringify([item]));
  };
  check(f.state().player);
  f.handlers.get('ChatRoomSync')({ Name: 'R132', Character: [{ MemberNumber: 123, Appearance: [item] }] });
  check(f.state().characters[0]);
  for (const event of ['ChatRoomSyncCharacter', 'ChatRoomSyncSingle']) {
    f.handlers.get(event)({ Character: { MemberNumber: 123, Appearance: [item] } });
    check(f.state().characters[0]);
  }
  f.handlers.get('ChatRoomSyncItem')({ Item: { Target: 123, ...item } });
  check(f.state().characters[0]);
  f.handlers.get('ChatRoomSyncMemberJoin')({ Character: { MemberNumber: 456, Appearance: [item] } });
  check(f.state().characters.find(c => c.MemberNumber === 456));
  assert.equal(f.sent.some(p => p.event === 'ChatRoomCharacterUpdate'), false);
});

test('AEE and SCA bundles survive login, unrelated updates and safeword release without loading plugin resources', async () => {
  const appearance=[
    {Group:'BodyUpper',Name:'Normal'},
    {Group:'SingleGloveFX',Name:'SingleGlove',Property:{SGSide:'L',SGScope:'both'}},
    {Group:'ItemCanvas1',Name:'DrawingBoard',Property:{CustomDraw:'opaque compressed drawing',CustomDrawSPS:{url:'https://invalid.example/aee',opaque:true}}},
    {Group:'ItemCanvas1Mask',Name:'Mask',Property:{OverridePriority:99}},
    {Group:'ItemHands',Name:'自定义贴图',Property:{Textures:[{TextureURL:'https://invalid.example/sca',PoseSettings:{Kneel:{ScaleX:80}}}]},Craft:{Name:'custom',Unknown:'retain'}},
    {Group:'ItemArms',Name:'Rope',Property:{Effect:['Block']}},
  ];
  const original=JSON.stringify(appearance);
  const shared={AEE:{Version:'test',FreeDraw:true,ItemFont:'custom'}};
  const f=await setup('PROD',true,{Appearance:appearance,OnlineSharedSettings:shared,AssetFamily:'Female3DCG',GameplaySettings:{EnableSafeword:true}});
  assert.equal(JSON.stringify(f.state().player.Appearance),original);
  assert.notEqual(f.state().player.Appearance,appearance);
  f.handlers.get('ChatRoomSync')({Name:'Room',Character:[{MemberNumber:123,Name:'Me',Appearance:appearance,OnlineSharedSettings:shared}]});
  f.handlers.get('ChatRoomSyncItem')({Item:{Target:123,Group:'Cloth',Name:'Dress'}});
  const own=f.state().characters[0];
  assert.equal(JSON.stringify(own.Appearance.slice(0,appearance.length)),original);
  assert.equal(own.OnlineSharedSettings,shared);
  assert.ok(!f.sent.some(packet=>['AccountUpdate','ChatRoomCharacterUpdate'].includes(packet.event)));
  f.client.activateSafeword('release');
  const update=f.sent.find(packet=>packet.event==='AccountUpdate').payload;
  assert.ok(update.Appearance.some(item=>item.Name==='自定义贴图' && item.Craft.Unknown==='retain'));
  assert.ok(update.Appearance.some(item=>item.Group==='ItemCanvas1' && item.Property.CustomDraw==='opaque compressed drawing'));
  assert.ok(!update.Appearance.some(item=>item.Group==='ItemArms'));
  assert.equal('OnlineSharedSettings' in update,false);
  assert.equal(JSON.stringify(appearance),original);
  assert.equal(releaseAppearance([{Group:'ItemHands',Name:'自定义贴图',Property:{Effect:['Block']}}],false).length,0);
});

test('cuddle previews both slots and pairing IDs; stale consent cannot replace any item', async () => {
  const f=await setup('PROD'); f.client.setTextCatalog(gameCatalog('zh'));
  const base=[{Group:'BodyUpper',Name:'Normal'}];
  const settings={AllowedInteractions:0,ArousalSettings:{Active:'NoMeter',Zone:'f'.repeat(30)}};
  f.handlers.get('ChatRoomSync')({Name:'Room',BlockCategory:['Arousal'],Character:[
    {...settings,MemberNumber:123,Name:'Me',Appearance:[...base,{Group:'ItemMisc',Name:'OwnItem',Property:{Custom:'keep'}}],ActivePose:['Kneel']},
    {...settings,MemberNumber:55,Name:'Peer',Appearance:[...base,{Group:'ItemMisc',Name:'贴贴'}]},
  ]});
  f.handlers.get('ChatRoomMessage')({Type:'Hidden',Content:'Luzi_XCharacterDrawState',Sender:55,Dictionary:[{prevCharacter:99,associatedAsset:{group:'ItemMisc',asset:'贴贴'}}]});
  const info=f.client.cuddleInfo(55);
  assert.match(info.text,/OwnItem/); assert.match(info.text,/#99/);
  const option=f.client.activityOptions(55,false).find(o=>o.name==='cuddle:ChatOther-ItemTorso-钻进怀里');
  assert.equal(option.reason,'native.room');
  assert.throws(()=>f.client.sendActivity(55,option.group,option.name));
  f.handlers.get('ChatRoomSyncRoomProperties')({BlockCategory:[]});
  f.handlers.get('ChatRoomSyncItem')({Item:{Target:55,Group:'ItemMisc',Name:'Replacement'}});
  assert.throws(()=>f.client.sendActivity(55,option.group,option.name,false,info.token),/重新/);
  assert.ok(!f.sent.some(p=>p.event==='ChatRoomCharacterItemUpdate'));
  const current=f.client.cuddleInfo(55); assert.match(current.text,/Replacement/);
  f.client.sendActivity(55,option.group,option.name,false,current.token);
  const own=f.state().characters.find(c=>c.MemberNumber===123).Appearance;
  assert.equal(own.filter(i=>i.Group==='ItemMisc').length,1);
  assert.equal(own.find(i=>i.Group==='ItemMisc').Name,'贴贴');
  assert.equal(f.state().cuddlePartner,55);
  assert.ok(f.sent.filter(p=>p.event==='ChatRoomCharacterItemUpdate').every(p=>p.payload.Target===123));
  assert.equal(f.state().characters.find(c=>c.MemberNumber===55).Appearance.at(-1).Name,'Replacement');
  f.client.stopCuddle(); assert.equal(f.state().cuddlePartner,null);
});

test('comb activity publishes the actual worn tool and rechecks it after item removal', async () => {
  const base={AllowedInteractions:0,Appearance:[{Group:'BodyUpper',Name:'Normal'},{Group:'ItemHandheld',Name:'Hairbrush'}],ArousalSettings:{Active:'Manual',Zone:'f'.repeat(30),Activity:'z'.repeat(100)}};
  const f=await setup('PROD',true,base); f.client.setTextCatalog(gameCatalog('zh'));
  f.handlers.get('ChatRoomSync')({Name:'Room',Character:[{...base,MemberNumber:123,Name:'Me'},{...base,MemberNumber:55,Name:'Peer'}]});
  f.client.sendActivity(55,'ItemHead','BrushItem');
  const asset=f.sent.at(-1).payload.Dictionary.find(entry=>entry.Tag==='ActivityAsset');
  assert.equal(asset.AssetName,'Hairbrush'); assert.equal(asset.GroupName,'ItemHandheld');
  f.handlers.get('ChatRoomSyncItem')({Item:{Target:123,Group:'ItemHandheld'}});
  assert.equal(f.client.activityOptions(55,true).find(o=>o.name==='BrushItem').reason,'native.blocked');
});

test('incoming cuddle requires explicit acceptance and releases only own cuddle item', async () => {
  const base = [{ Group: 'BodyUpper', Name: 'Normal', Unknown: 'keep' }];
  const f = await setup('PROD');
  f.handlers.get('ChatRoomSync')({ Name: 'Room', Character: [{ MemberNumber: 123, Name: 'Me', Appearance: base }, { MemberNumber: 55, Name: 'Peer', Appearance: [...base, { Group: 'ItemMisc', Name: '贴贴' }] }] });
  const packet = { Type: 'Activity', Content: 'ChatOther-ItemTorso-抱入怀中', Sender: 55, Dictionary: [{ SourceCharacter: 55 }, { TargetCharacter: 123 }, { ActivityName: '抱入怀中' }] };
  f.handlers.get('ChatRoomMessage')(packet);
  assert.equal(f.state().cuddleRequest.sender, 55);
  assert.ok(!f.sent.some(p => p.event === 'ChatRoomCharacterItemUpdate'));
  f.client.respondCuddle(true, f.client.cuddleInfo(55).token);
  const state = f.sent.find(p => p.payload?.Content === 'Luzi_XCharacterDrawState').payload.Dictionary[0];
  assert.equal(state.prevCharacter, 55); assert.equal(state.leash, 'lead');
  f.handlers.get('ChatRoomSyncItem')({ Item: { Target: 123, Group: 'Cloth', Name: 'NewDress', Craft: { Name: 'KeepMe' } } });
  f.client.stopCuddle();
  const own = f.state().characters.find(c => c.MemberNumber === 123).Appearance;
  assert.ok(own.some(i => i.Group === 'Cloth' && i.Craft.Name === 'KeepMe'));
  assert.ok(!own.some(i => i.Group === 'ItemMisc'));
  assert.ok(f.sent.filter(p => p.event === 'ChatRoomCharacterItemUpdate').every(p => p.payload.Target === 123 && p.payload.Group === 'ItemMisc'));
  assert.ok(!f.sent.some(p => p.event === 'AccountUpdate'));
});

test('anatomical aliases use existing body groups and require actual Penis appearance', async () => {
  const f = await setup('PROD'); f.client.setTextCatalog(gameCatalog('zh'));
  const base = { MemberNumber: 55, Name: 'Peer', Appearance: [{ Group: 'Pussy', Name: 'Pussy1' }] };
  f.handlers.get('ChatRoomSync')({ Name: 'Room', Character: [base] });
  assert.ok(!f.client.activityOptions(55, true).some(o => /ItemPenis|ItemGlans/.test(o.name)));
  f.handlers.get('ChatRoomSyncItem')({ Item: { Target: 55, Group: 'Pussy', Name: 'Penis' } });
  const options = f.client.activityOptions(55, true);
  assert.ok(options.some(o => /ItemPenis/.test(o.name) && o.group === 'ItemVulva'));
  assert.ok(!options.some(o => ['ItemPenis', 'ItemGlans'].includes(o.group)));
});

test('fresh login rejoins server LastChatRoom once and failed joins do not loop', async () => {
  const f = await setup('PROD', true, { LastChatRoom: { Name: 'Previous' } });
  assert.equal(f.sent.filter(p => p.event === 'ChatRoomJoin').length, 1);
  assert.equal(f.sent.at(-1).payload.Name, 'Previous');
  f.handlers.get('ServerInfo')({ OnlinePlayers: 123 });
  assert.equal(f.sent.filter(p => p.event === 'ChatRoomJoin').length, 1);
  f.handlers.get('ChatRoomSearchResponse')('RoomNotFound');
  assert.equal(f.state().phase, 'ready');
  assert.match(f.state().status, /RoomNotFound/);
  assert.equal(f.sent.filter(p => p.event === 'ChatRoomCreate').length, 0);
});

test('successful room is remembered across clients; account/environment isolated and manual leave suppresses stale fallback', async () => {
  const storage = new Map();
  const f = await setup('PROD', true, {}, storage);
  f.handlers.get('ChatRoomSync')({ Name: 'MyRoom', Character: [] });
  f.client.disconnect();
  assert.deepEqual([...storage], [['bc-lite-last-room-v1:PROD:123', '"MyRoom"']]);
  const g = await setup('PROD', true, {}, storage);
  assert.equal(g.sent.at(-1).event, 'ChatRoomJoin'); assert.equal(g.sent.at(-1).payload.Name, 'MyRoom');
  const other = await setup('PROD', true, { MemberNumber: 456 }, storage);
  const dev = await setup('DEV', true, {}, storage);
  assert.ok(!other.sent.some(p => p.event === 'ChatRoomJoin'));
  assert.ok(!dev.sent.some(p => p.event === 'ChatRoomJoin'));
  g.handlers.get('ChatRoomSync')({ Name: 'MyRoom', Character: [] }); g.client.leave();
  const h = await setup('PROD', true, { LastChatRoom: { Name: 'Stale' } }, storage);
  assert.ok(!h.sent.some(p => p.event === 'ChatRoomJoin'));
  assert.ok(!JSON.stringify([...storage]).includes('not-a-real-password'));
});

test('invalid last room or unavailable browser storage never prevents login', async () => {
  const invalid = await setup('PROD', true, { LastChatRoom: { Name: { bad: true } } });
  assert.equal(invalid.state().phase, 'ready');
  const denied = { get() { throw new Error('blocked'); }, set() { throw new Error('blocked'); } };
  const f = await setup('PROD', true, { LastChatRoom: { Name: 'ServerRoom' } }, denied);
  assert.equal(f.sent.at(-1).payload.Name, 'ServerRoom');
});

test('room history defaults to 3000, trims oldest on reduction and keeps the limit across reconnects', async () => {
  const f = await setup('PROD');
  for (let i = 0; i < 3005; i++) f.handlers.get('ChatRoomMessage')({ Type: 'Chat', Sender: 55, Content: String(i) });
  assert.equal(f.state().messages.length, 3000);
  assert.equal(f.state().messages[0].text, '5');
  const sent = f.sent.length;
  assert.throws(() => f.client.setMessageLimit(0));
  f.client.setMessageLimit(600);
  assert.equal(f.state().messages.length, 600);
  assert.equal(f.state().messages[0].text, '2405');
  assert.equal(f.sent.length, sent);
  f.client.setMessageLimit(3000);
  assert.equal(f.state().messages.length, 600); // Increasing never restores discarded history.
  f.client.setMessageLimit(600); f.client.disconnect();
  for (let i = 0; i < 605; i++) f.client.handleMessage({ Type: 'Chat', Sender: 55, Content: String(i) });
  assert.equal(f.state().messages.length, 600);
});

test('room messages survive leaving, joining and reconnecting, while account/environment changes clear live data', async () => {
  const f = await setup('PROD');
  f.handlers.get('ChatRoomSync')({Name:'First',Character:[]});
  f.handlers.get('ChatRoomMessage')({Type:'Chat',Sender:55,Content:'keep this message'});
  f.client.leave(); assert.ok(f.state().messages.some(m=>m.text==='keep this message'));
  f.client.join('Second'); assert.ok(f.state().messages.some(m=>m.text==='keep this message'));
  f.handlers.get('ChatRoomSync')({Name:'Second',Character:[]});
  assert.equal(f.state().messages.find(m=>m.text==='keep this message').roomName,'First');
  f.handlers.get('disconnect')('transport close');
  f.handlers.get('ChatRoomSync')({Name:'Second',Character:[]});
  assert.ok(f.state().messages.some(m=>m.text==='keep this message'));
  f.handlers.get('LoginResponse')({AccountName:'other',Name:'Other',ID:'other-socket',MemberNumber:999,Environment:'PROD'});
  assert.equal(f.state().messages.length,0); assert.equal(f.state().beeps.length,0);
  const record={id:'saved',sender:55,senderName:'Friend',type:'Chat',text:'saved text',time:new Date()};
  f.client.restoreMessages('PROD:123',[record]); assert.equal(f.state().messages.length,0);
  f.client.restoreMessages('PROD:999',[record]); assert.equal(f.state().messages.length,1);
  f.client.restoreMessages('PROD:999',[record]); assert.equal(f.state().messages.length,1);
  f.handlers.get('LoginResponse')({AccountName:'other',Name:'Other',ID:'dev-socket',MemberNumber:999,Environment:'DEV'});
  assert.equal(f.state().messages.length,0);
});

test('membership sync does not duplicate native presence, and departed nickname/color survives', async () => {
  const f = await setup('PROD'); f.client.setTextCatalog(gameCatalog('en'));
  const character = { MemberNumber: 55, Name: 'Account', Nickname: 'Nick', LabelColor: '#FFE800' };
  f.handlers.get('ChatRoomSync')({ Name: 'Room', Character: [] });
  f.client.clearMessages();
  f.handlers.get('ChatRoomSyncMemberJoin')({ Character: character });
  assert.equal(f.state().messages.length, 0);
  f.handlers.get('ChatRoomMessage')({ Type: 'Action', Sender: 55, Content: 'ServerEnter', Dictionary: [] });
  assert.equal(f.state().messages.length, 1);
  f.handlers.get('ChatRoomSyncMemberLeave')({ SourceMemberNumber: 55 });
  assert.equal(f.state().messages.length, 1);
  f.handlers.get('ChatRoomMessage')({ Type: 'Action', Sender: 55, Content: 'ServerLeave', Dictionary: [{ Tag: 'SourceCharacter', Text: 'Account' }] });
  assert.equal(f.state().messages.length, 2);
  assert.equal(f.state().messages.at(-1).text, 'Nick [Account] left.');
  assert.equal(f.state().messages.at(-1).presence, true);
  assert.equal(f.state().messages.at(-1).labelColor, '#FFE800');
  const sent = f.sent.length;
  f.client.clearMessages(); assert.equal(f.state().messages.length, 0); assert.equal(f.sent.length, sent);
});

test('incoming LCE ungarbled speech reaches chat and private history without sending any packets', async () => {
  const f=await setup('PROD');
  f.handlers.get('ChatRoomSync')({Name:'Room',Character:[{MemberNumber:123,Name:'Me'},{MemberNumber:55,Name:'Friend'}]});
  const sent=f.sent.length;
  f.handlers.get('ChatRoomMessage')({Type:'Chat',Sender:55,Content:'mm',Dictionary:[{Effects:['gagged'],Original:'hello'},{MsgId:'original-id'}]});
  assert.equal(f.state().messages.at(-1).text,'mm [hello]');
  assert.equal(f.state().messages.at(-1).nativeId,'original-id');
  f.handlers.get('ChatRoomMessage')({Type:'Whisper',Sender:55,Target:123,Content:'mmm',Dictionary:[{Original:'private'},{Tag:'ReplyId',ReplyId:'original-id'}]});
  assert.equal(f.state().whispers.at(-1).text,'mmm [private]');
  assert.equal(f.state().whispers.at(-1).replyId,'original-id');
  assert.equal(f.sent.length,sent);
});

test('compatibility sends clothed online activity but never overrides explicit preferences or room restrictions', async () => {
  const clothing = Object.keys(definitions.items).find(key => key.startsWith('Cloth/') && Object.keys(definitions.items[key]).length === 0).split('/');
  const base = {AllowedInteractions:0, Name: 'Test', Appearance: [{ Group: clothing[0], Name: clothing[1] }], ArousalSettings: { Active: 'Automatic', Activity: 'z'.repeat(100), Zone: 'f'.repeat(30) } };
  const f = await setup('PROD', true, base);
  const actor = { ...base, MemberNumber: 123 }, target = { ...base, MemberNumber: 55 };
  f.handlers.get('ChatRoomSync')({ Name: 'Room', Character: [actor, target] });
  const option = f.client.activityOptions(55, true).find(option => option.name === 'Whisper' && option.group === 'ItemEars');
  assert.equal(option.reason, null); assert.equal(option.warning, 'native.effects');
  assert.equal(f.client.activityOptions(55, false).find(option => option.name === 'Whisper').reason, null);
  f.client.sendActivity(55, 'ItemEars', 'Whisper', false);
  assert.equal(f.sent.at(-1).payload.Type, 'Activity');
  actor.Appearance.push({ Group:'ItemMouth', Name:'BallGag', Property:{ Effect:[] } });
  f.handlers.get('ChatRoomSync')({ Name:'Room', Character:[actor, target] });
  assert.equal(f.client.activityOptions(55, true).find(value => value.name === 'Whisper').reason, 'native.blocked');
  actor.Appearance.pop();
  target.ArousalSettings = { ...base.ArousalSettings, Activity: 'd'.repeat(100) };
  f.handlers.get('ChatRoomSync')({ Name: 'Room', Character: [actor, target] });
  assert.equal(f.client.activityOptions(55, true).find(option => option.name === 'Whisper').reason, 'native.permission');
  assert.throws(() => f.client.sendActivity(55, 'ItemEars', 'Whisper', true), /偏好/);
  f.handlers.get('ChatRoomSync')({ Name: 'Room', BlockCategory: ['Arousal'], Character: [actor, target] });
  assert.equal(f.client.activityOptions(55, true).find(option => option.name === 'Whisper').reason, 'native.room');
  assert.ok(!f.sent.some(packet => ['AccountUpdate', 'ChatRoomCharacterUpdate'].includes(packet.event)));
});

test('plugin options and sends share strict checks, including custom prerequisites in ALL mode', async () => {
  const base={AllowedInteractions:0,Name:'Test',Appearance:[{Group:'BodyUpper',Name:'Normal'}],ArousalSettings:{Active:'Manual',Activity:'z'.repeat(100),Zone:'f'.repeat(30)}};
  const f=await setup('PROD',true,base);
  f.client.setTextCatalog(gameCatalog('zh'));
  const actor={...base,MemberNumber:123}, target={...base,MemberNumber:55};
  const sync=()=>f.handlers.get('ChatRoomSync')({Name:'Room',Character:[actor,target]});
  const bap='text:ChatOther-ItemHead-LSCG_Bap', release='text:ChatOther-ItemHands-LSCG_ReleaseHand';
  sync();
  assert.equal(f.client.activityOptions(55).find(o=>o.name===bap).reason,null);
  for(const mode of [false,true]) {
    assert.equal(f.client.activityOptions(55,mode).find(o=>o.name===release).reason,'native.unsupported');
    assert.throws(()=>f.client.sendActivity(55,'ItemHands',release,mode));
  }
  actor.Appearance=[...base.Appearance,{Group:'ItemArms',Name:'Custom',Property:{Effect:['Block']}}]; sync();
  for(const mode of [false,true]) {
    assert.equal(f.client.activityOptions(55,mode).find(o=>o.name===bap).reason,'native.blocked');
    assert.throws(()=>f.client.sendActivity(55,'ItemHead',bap,mode));
  }
});

test('incomplete R132 item decoding does not hide native and plugin activities', async () => {
  const base = {AllowedInteractions:0,Name:'Test',Appearance:[{Group:'BodyUpper',Name:'Normal'}],ArousalSettings:{Active:'Manual',Activity:'z'.repeat(100),Zone:'f'.repeat(30)}};
  const f = await setup('PROD',true,base);
  f.client.setTextCatalog(gameCatalog('zh'));
  const actor = {...base,MemberNumber:123}, target = {...base,MemberNumber:55};
  const sync = () => f.handlers.get('ChatRoomSync')({Name:'Room',Character:[actor,target]});
  const available = mode => f.client.activityOptions(55,mode).filter(o=>!o.reason).map(o=>`${o.source}:${o.group}:${o.name}`).sort();
  sync();
  const baseline = [available(false), available(true)];
  assert.ok(baseline[0].some(key=>key.startsWith('BC:')));
  assert.ok(baseline[0].some(key=>!key.startsWith('BC:')));
  // An invalid clothing variant used to disable the entire character's menu.
  actor.Appearance = [{Group:'BodyUpper',Name:'Normal',Property:{TypeRecord:{typed:999}}}];
  sync();
  for (const [i,mode] of [false,true].entries()) assert.deepEqual(available(mode),baseline[i]);
  target.Appearance = [...base.Appearance,{Group:'ItemMisc',Name:'HighSecurityPadlock'}];
  sync();
  for (const [i,mode] of [false,true].entries()) assert.deepEqual(available(mode),baseline[i]);
  target.Appearance = [...base.Appearance,{Group:'ItemMisc',Name:'HighSecurityPadlock',Property:{Effect:['Enclose']}}];
  sync();
  assert.equal(f.client.activityOptions(55,true).find(o=>o.name==='Pet').reason,'native.blocked');
});

test('NoMeter retains the same usable native actions as Manual without relaxing explicit refusals', async () => {
  const base={AllowedInteractions:0,Name:'Test',Appearance:[{Group:'BodyUpper',Name:'Normal'}],ArousalSettings:{Active:'Manual',Activity:'z'.repeat(100),Zone:'f'.repeat(30)}};
  const f=await setup('PROD',true,base);
  const actor={...base,MemberNumber:123},target={...base,MemberNumber:55};
  const sync=()=>f.handlers.get('ChatRoomSync')({Name:'Room',Character:[actor,target]});
  const native=()=>f.client.activityOptions(55,false).filter(o=>o.source==='BC'&&!o.reason).map(o=>`${o.group}:${o.name}`);
  sync(); const manual=native(); assert.ok(manual.length>0);
  for(const Active of ['NoMeter','Hybrid','Automatic']) {
    target.ArousalSettings={...base.ArousalSettings,Active};sync();
    assert.deepEqual(native(),manual,Active);
  }
  target.ArousalSettings={...base.ArousalSettings,Active:'NoMeter'};sync();
  f.client.sendActivity(55,'ItemHead','Pet',false);
  assert.equal(f.sent.at(-1).payload.Type,'Activity');
  target.ArousalSettings={...target.ArousalSettings,Zone:'d'.repeat(30)};sync();
  assert.equal(native().length,0);
  assert.throws(()=>f.client.sendActivity(55,'ItemHead','Pet',false));
  target.ArousalSettings={...base.ArousalSettings,Active:'Inactive'};sync();
  assert.equal(native().length,0);
});

test('native tool variants remain selectable and a removed selected tool cannot be sent', async () => {
  const base={AllowedInteractions:0,Name:'Test',Appearance:[{Group:'BodyUpper',Name:'Normal'}],ArousalSettings:{Active:'NoMeter',Activity:'z'.repeat(100),Zone:'f'.repeat(30)}};
  const f=await setup('PROD',true,base);
  const actor={...base,MemberNumber:123,Appearance:[...base.Appearance,{Group:'HandAccessoryLeft',Name:'Fingernails'},{Group:'HandAccessoryRight',Name:'Claws'}]},target={...base,MemberNumber:55};
  const sync=()=>f.handlers.get('ChatRoomSync')({Name:'Room',Character:[actor,target]});
  sync();
  const options=f.client.activityOptions(55).filter(o=>o.group==='ItemHead'&&o.name==='Scratch'&&!o.reason);
  assert.deepEqual(Array.from(options,o=>o.assetKey),['HandAccessoryLeft/Fingernails','HandAccessoryRight/Claws']);
  f.client.sendActivity(55,'ItemHead','Scratch',false,undefined,options[1].assetKey);
  assert.deepEqual(f.sent.at(-1).payload.Dictionary.find(d=>d.Tag==='ActivityAsset'),{Tag:'ActivityAsset',AssetName:'Claws',GroupName:'HandAccessoryRight'});
  actor.Appearance.pop(); sync();
  const before=f.sent.length;
  assert.throws(()=>f.client.sendActivity(55,'ItemHead','Scratch',false,undefined,options[1].assetKey));
  assert.equal(f.sent.length,before);
});

test('paw activities require the correct wearer in both modes while ordinary automatic-mode activities remain usable', async () => {
  const base={AllowedInteractions:0,Name:'Test',Appearance:[{Group:'BodyUpper',Name:'Normal'}],ArousalSettings:{Active:'Automatic',Activity:'z'.repeat(100),Zone:'f'.repeat(30)}};
  const f=await setup('PROD',true,base);
  f.client.setTextCatalog(gameCatalog('zh'));
  const actor={...base,MemberNumber:123},target={...base,MemberNumber:55};
  const sync=()=>f.handlers.get('ChatRoomSync')({Name:'Room',Character:[actor,target]});
  const get=(name,mode)=>f.client.activityOptions(55,mode).find(option=>option.name===name);
  const paw='text:ChatOther-ItemHead-猫爪梳毛', squeeze='text:ChatOther-ItemHands-捏猫爪';
  sync();
  for(const mode of [false,true]) {
    assert.equal(get('Pet',mode).reason,null);
    assert.equal(get(paw,mode).reason,'native.blocked');
    assert.equal(get(squeeze,mode).reason,'native.blocked');
    assert.throws(()=>f.client.sendActivity(55,'ItemHead',paw,mode));
  }
  actor.Appearance=[...base.Appearance,{Group:'ItemHands',Name:'PawMittens'}]; sync();
  for(const mode of [false,true]) {
    assert.equal(get(paw,mode).reason,null);
    assert.equal(get(squeeze,mode).reason,'native.blocked');
  }
  actor.Appearance=base.Appearance;
  target.Appearance=[...base.Appearance,{Group:'ItemHands',Name:'ElbowLengthMittens'}]; sync();
  for(const mode of [false,true]) {
    assert.equal(get(paw,mode).reason,'native.blocked');
    assert.equal(get(squeeze,mode).reason,null);
  }
  target.Appearance=base.Appearance; sync();
  assert.throws(()=>f.client.sendActivity(55,'ItemHands',squeeze,true));
});

test('unknown plugin appearance does not disable equipment checks, while fresh restrictions still block sending', async () => {
  const base = {AllowedInteractions:0,Name:'Test',Appearance:[{Group:'BodyUpper',Name:'Normal'},{Group:'Cloth',Name:'PluginDress'}],ArousalSettings:{Active:'Manual',Activity:'z'.repeat(100),Zone:'f'.repeat(30)}};
  const f = await setup('PROD',true,base);
  const actor = {...base,MemberNumber:123}, target = {...base,MemberNumber:55};
  f.handlers.get('ChatRoomSync')({Name:'Room',Character:[actor,target]});
  const option = mode => f.client.activityOptions(55,mode).find(o => o.name === 'Whisper' && o.group === 'ItemEars');
  assert.equal(option(false).reason,null);
  assert.equal(option(true).reason,null);
  assert.equal(option(true).warning,'');
  f.client.sendActivity(55,'ItemEars','Whisper',true);
  assert.equal(f.sent.at(-1).payload.Type,'Activity');
  actor.Appearance = [...actor.Appearance,{Group:'ItemMouth',Name:'PluginGag',Property:{Effect:['BlockMouth']}}];
  f.handlers.get('ChatRoomSync')({Name:'Room',Character:[actor,target]});
  assert.equal(option(true).reason,'native.blocked');
  assert.throws(()=>f.client.sendActivity(55,'ItemEars','Whisper',true));
  actor.Appearance = base.Appearance;
  target.ArousalSettings = {...base.ArousalSettings,Activity:'d'.repeat(100)};
  f.handlers.get('ChatRoomSync')({Name:'Room',Character:[actor,target]});
  assert.equal(option(true).reason,'native.permission');
});

test('ECHO cuddle wears only the own slot and shares native activity plus reciprocal draw state', async () => {
  const f = await setup('PROD');
  f.client.setTextCatalog(gameCatalog('zh'));
  const appearance = [{ Group: 'BodyUpper', Name: 'Normal', Custom: 'preserve' }];
  const settings={AllowedInteractions:0,ArousalSettings:{Active:'NoMeter',Zone:'f'.repeat(30)}};
  f.handlers.get('ChatRoomSync')({ Name: 'Room', Character: [{ ...settings, MemberNumber: 123, Name: 'Test', Appearance: appearance }, { ...settings, MemberNumber: 55, Name: 'Friend', Appearance: appearance }] });
  const option = f.client.activityOptions(55).find(option => option.name === 'cuddle:ChatOther-ItemTorso-钻进怀里');
  assert.ok(option); assert.equal(option.warning, 'cuddle.help');
  f.client.sendActivity(55, option.group, option.name, false, f.client.cuddleInfo(55).token);
  const packet = f.sent.at(-1).payload;
  assert.equal(packet.Type, 'Activity');
  assert.equal(packet.Content, 'ChatOther-ItemTorso-钻进怀里');
  const text = packet.Dictionary.find(entry => entry.Text)?.Text;
  assert.match(text, /Test.*Friend/);
  assert.doesNotMatch(text, /SourceCharacter|DestinationCharacter|TargetCharacter/);
  assert.ok(packet.Dictionary.some(entry => entry.ActivityName === '钻进怀里'));
  const wear = f.sent.find(p => p.event === 'ChatRoomCharacterItemUpdate').payload;
  assert.equal(wear.Target, 123); assert.equal(wear.Group, 'ItemMisc'); assert.equal(wear.Name, '贴贴');
  const state = f.sent.find(p => p.payload?.Content === 'Luzi_XCharacterDrawState').payload.Dictionary[0];
  assert.equal(state.prevCharacter, 55); assert.equal(state.leash, 'lead');
  assert.equal(f.state().characters.find(c => c.MemberNumber === 123).Appearance[0].Custom, 'preserve');
  assert.ok(!f.sent.some(packet => packet.event === 'AccountUpdate'));
  const appearanceUpdate = f.sent.find(packet => packet.event === 'ChatRoomCharacterUpdate').payload;
  assert.equal(appearanceUpdate.ID,'socket');
  assert.equal(appearanceUpdate.Appearance.find(item => item.Group === 'ItemMisc').Name,'贴贴');
  assert.equal(appearanceUpdate.Appearance[0].Custom,'preserve');
  assert.equal(f.state().player.Appearance.find(item => item.Group === 'ItemMisc').Name,'贴贴');
  f.handlers.get('ChatRoomSyncMemberLeave')({ SourceMemberNumber: 55 });
  assert.throws(() => f.client.sendActivity(55, option.group, option.name));
});

test('native activity sends the BC Activity dictionary, rechecks permissions, and never writes appearance', async () => {
  const base = {AllowedInteractions:0, Name: 'Test', AssetFamily: 'Female3DCG', Appearance: [{ Group: 'BodyUpper', Name: definitions.bodies.BodyUpper[0] }], ArousalSettings: { Active: 'Manual', Activity: 'z'.repeat(100), Zone: 'f'.repeat(30) } };
  const f = await setup('PROD', true, base);
  f.handlers.get('ChatRoomSync')({ Name: 'Room', Character: [{ ...base, MemberNumber: 123 }, { ...base, MemberNumber: 55 }] });
  f.client.sendActivity(55, 'ItemEars', 'Whisper');
  const packet = f.sent.at(-1).payload;
  assert.equal(packet.Type, 'Activity');
  assert.equal(packet.Content, 'ChatOther-ItemEars-Whisper');
  assert.equal(packet.Dictionary.find(entry => entry.ActivityName).ActivityName, 'Whisper');
  assert.equal(packet.Dictionary.find(entry => entry.FocusGroupName).FocusGroupName, 'ItemEars');
  f.handlers.get('ChatRoomSyncMemberLeave')({ SourceMemberNumber: 55 });
  assert.throws(() => f.client.sendActivity(55, 'ItemEars', 'Whisper'));
  assert.ok(!f.sent.some(packet => ['AccountUpdate', 'ChatRoomCharacterUpdate'].includes(packet.event)));
});

for (const activity of ['钻进怀里','抱入怀中']) test(`two Lite clients create, commit and release cuddle without ECHO: ${activity}`, async () => {
  const base=[{Group:'BodyUpper',Name:'Normal',Custom:'preserve'}, {Group:'ItemCanvas1',Name:'UnknownPlugin',Property:{opaque:['keep']}}];
  const settings={AllowedInteractions:0,ArousalSettings:{Active:'NoMeter',Zone:'f'.repeat(30)}};
  const a=await setup('PROD',true,{...settings,MemberNumber:123,ID:'socket-a',Appearance:base});
  const b=await setup('PROD',true,{...settings,MemberNumber:55,ID:'socket-b',Appearance:base});
  a.client.setTextCatalog(gameCatalog('zh')); b.client.setTextCatalog(gameCatalog('zh'));
  const clients=[a,b], server=new Map(clients.map(f=>[f.state().player.MemberNumber,{...f.state().player,ActivePose:null,Appearance:structuredClone(base)}]));
  const sync=()=>clients.forEach(f=>f.handlers.get('ChatRoomSync')({Name:'Room',Character:structuredClone([...server.values()])}));
  sync();
  const offsets=new Map(clients.map(f=>[f,f.sent.length]));
  const pump=()=>{
    for (let round=0;round<20;round++) {
      let work=false;
      for (const source of clients) while (offsets.get(source)<source.sent.length) {
        work=true;
        const {event,payload}=source.sent[offsets.get(source)]; offsets.set(source,offsets.get(source)+1);
        const sender=source.state().player.MemberNumber;
        if (event==='ChatRoomCharacterItemUpdate') {
          assert.equal(payload.Target,sender);
          // BC item notifications are forwarded; they do not persist the room's appearance.
          clients.filter(f=>f!==source).forEach(f=>f.handlers.get('ChatRoomSyncItem')({Item:structuredClone(payload)}));
        } else if (event==='ChatRoomCharacterUpdate') {
          assert.equal(payload.ID,source.state().player.ID);
          server.set(sender,{...server.get(sender),...structuredClone(payload)});
          clients.filter(f=>f!==source).forEach(f=>f.handlers.get('ChatRoomSyncCharacter')({Character:structuredClone(server.get(sender))}));
        } else if (event==='ChatRoomChat') {
          clients.filter(f=>f!==source && (!payload.Target || payload.Target===f.state().player.MemberNumber)).forEach(f=>f.handlers.get('ChatRoomMessage')({...structuredClone(payload),Sender:sender}));
        }
      }
      if (!work) return;
    }
    assert.fail('cuddle synchronization loop');
  };
  const name=`cuddle:ChatOther-ItemTorso-${activity}`;
  const option=a.client.activityOptions(55).find(row=>row.name===name);
  assert.ok(option);
  a.client.sendActivity(55,option.group,name,false,a.client.cuddleInfo(55).token); pump();
  assert.equal(b.state().cuddleRequest.sender,123);
  assert.equal(server.get(55).Appearance.some(item=>item.Group==='ItemMisc'),false,'no automatic peer wear');
  b.client.respondCuddle(true,b.client.cuddleInfo(123).token); pump();
  for (const f of clients) {
    const self=f.state().player.MemberNumber;
    assert.equal(f.state().player.Appearance.find(item=>item.Group==='ItemMisc').Name,'贴贴');
    assert.equal(server.get(self).Appearance.find(item=>item.Group==='ItemMisc').Name,'贴贴');
    assert.deepEqual(server.get(self).Appearance.slice(0,2),base);
    assert.equal(server.get(self).ActivePose,null);
    assert.ok(!f.sent.some(packet=>packet.event==='AccountUpdate'));
  }
  sync(); pump(); // Newcomers and subsequent room snapshots must see the committed items.
  assert.equal(a.state().cuddlePartner,55); assert.equal(b.state().cuddlePartner,123);
  const observer=await setup('PROD',true,{MemberNumber:99,ID:'observer'});
  observer.handlers.get('ChatRoomSync')({Name:'Room',Character:structuredClone([...server.values()])});
  assert.equal(observer.state().characters.filter(c=>c.Appearance.some(item=>item.Name==='贴贴')).length,2);
  a.client.stopCuddle(); pump(); sync();
  for (const f of clients) {
    assert.equal(f.state().cuddlePartner,null);
    assert.equal(f.state().player.Appearance.some(item=>item.Group==='ItemMisc'),false);
    assert.deepEqual(server.get(f.state().player.MemberNumber).Appearance,base);
  }
});

test('Lite identity uses its own hidden channel without versions or account data', async () => {
  const f = await setup('PROD');
  f.handlers.get('ChatRoomSync')({ Name: 'Room', Character: [{ MemberNumber: 55, Name: 'Friend' }] });
  const packet = f.sent.find(packet => packet.payload?.Content === 'BCLiteHello').payload;
  assert.equal(JSON.stringify(packet), JSON.stringify({ Type: 'Hidden', Content: 'BCLiteHello', Dictionary: [{ client: 'Lite' }] }));
  const before = f.state().messages.length;
  f.handlers.get('ChatRoomMessage')({ Type: 'Hidden', Content: 'BCEMsg', Sender: 55, Dictionary: [{ message: { type: 'Hello', lce: '1.0' } }] });
  assert.equal(f.sent.at(-1).payload.Target, 55);
  assert.equal(f.state().messages.length, before);
});

test('plugin fallback dialogues render without executing plugins or exposing control packets', async () => {
  const f = await setup('PROD');
  f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ MemberNumber: 55, Name: 'Alice' }], Limit: 10 });
  for (const [type, key, file] of [['Activity', 'ChatOther-ItemHead-XSAct_Test', 'ActivityDictionary.csv'], ['Activity', 'ChatOther-ItemHead-LSCG_Test', 'ActivityDictionary.csv'], ['Action', 'BCX_PLAYER_CUSTOM_DIALOG', 'Interface.csv'], ['Action', 'QiAct_ChatFallback', 'Interface.csv']]) {
    f.handlers.get('ChatRoomMessage')({ Type: type, Sender: 55, Content: key, Dictionary: [{ Tag: { Name: 'ignored' } }, { Tag: `MISSING TEXT IN "${file}": ${key}`, Text: 'SourceCharacter smiles <script>not HTML</script>' }] });
    assert.equal(f.state().messages.at(-1).text, 'Alice smiles <script>not HTML</script>');
  }
  f.handlers.get('ChatRoomMessage')({ Type: 'Chat', Sender: 55, Content: 'BCX_PLAYER_CUSTOM_DIALOG', Dictionary: [{ Tag: 'MISSING TEXT IN "Interface.csv": BCX_PLAYER_CUSTOM_DIALOG', Text: 'spoof' }] });
  assert.equal(f.state().messages.at(-1).text, 'BCX_PLAYER_CUSTOM_DIALOG');
  const count = f.state().messages.length;
  f.handlers.get('ChatRoomMessage')({ Type: 'Hidden', Sender: 55, Content: 'BCXMsg', Dictionary: [{ command: 'anything' }] });
  assert.equal(f.state().messages.length, count);
});

test('LSCG leashing actions survive reception and late catalog changes without leaking msg', async () => {
  const f = await setup('PROD');
  f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ MemberNumber: 55, Name: 'Neko' }], Limit: 10 });
  const text = 'Neko 牽著 W 走出房間.';
  const dictionary = [
    ...['Beep', '发送私聊', 'Biep', 'Sonner'].map(Tag => ({ Tag, Text: 'msg' })),
    { Tag: 'msg', Text: text },
  ];
  const packet = { Type: 'Action', Sender: 55, Content: 'Beep', Dictionary: dictionary };
  f.handlers.get('ChatRoomMessage')(packet);
  assert.equal(f.state().messages.at(-1).text, text);
  for (const locale of ['zh', 'en']) {
    f.client.setTextCatalog(gameCatalog(locale));
    assert.equal(f.state().messages.at(-1).text, text);
  }
  f.handlers.get('ChatRoomMessage')({ ...packet, Type: 'Chat' });
  assert.equal(f.state().messages.at(-1).text, 'Beep');
  const count = f.state().messages.length;
  f.handlers.get('ChatRoomMessage')({ ...packet, Type: 'Hidden' });
  assert.equal(f.state().messages.length, count);
});

test('BC input prefixes and native reply IDs survive the wire', async () => {
  for (const [input, type, content] of [['*waves', 'Emote', 'waves'], ['*waves*', 'Emote', 'waves'], ['(hello', 'Chat', '(hello)'], ['.A SourceCharacter nods', 'Action', 'BCX_PLAYER_CUSTOM_DIALOG']]) {
    const f = await setup('PROD'); f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [], Limit: 10 });
    f.client.sendChat(input, 'native-reply');
    const packet = f.sent.at(-1).payload;
    assert.equal(packet.Type, type); assert.equal(packet.Content, content);
    assert.equal(packet.Dictionary.find(entry => entry.Tag === 'ReplyId')?.ReplyId, type === 'Action' ? undefined : 'native-reply');
  }
});

test('private channels only normalize OOC and preserve action prefixes as literal text', async () => {
  for (const [input, expected] of [['.A waves', '.A waves'], ['.a waves', '.a waves'], ['*waves*', '*waves*'], ['/me waves', '/me waves'], ['(hello', '(hello)'], ['(hello)', '(hello)']]) {
    const f = await setup('PROD');
    f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ MemberNumber: 55, Name: 'Alice' }], Limit: 10 });
    f.client.sendChat(`/w 55 ${input}`, 'reply-private');
    const whisper = f.sent.at(-1).payload;
    assert.equal(whisper.Type, 'Whisper');
    assert.equal(whisper.Target, 55);
    assert.equal(whisper.Content, expected);
    assert.equal(whisper.Dictionary.find(entry => entry.Tag === 'ReplyId').ReplyId, 'reply-private');
    f.client.sendBeep(55, input);
    assert.equal(f.sent.at(-1).event, 'AccountBeep');
    assert.equal(f.sent.at(-1).payload.Message, expected);
    assert.equal(f.sent.at(-1).payload.BeepType, '');
  }
});

test('private OOC normalization cannot bypass the message length limit', async () => {
  const f = await setup('PROD');
  assert.throws(() => f.client.sendBeep(55, '(' + 'x'.repeat(999)));
  assert.equal(f.sent.filter(packet => packet.event === 'AccountBeep').length, 0);
});

test('private whispers retain server MsgId and stay in session history across room changes', async () => {
  const f = await setup('PROD'); f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [], Limit: 10 });
  f.handlers.get('ChatRoomMessage')({ Type: 'Whisper', Sender: 55, Target: 123, Content: 'private', Dictionary: [{ MsgId: 'native-1' }, { Tag: 'ReplyId', ReplyId: 'native-0' }] });
  assert.equal(f.state().whispers.at(-1).nativeId, 'native-1');
  assert.equal(f.state().whispers.at(-1).replyId, 'native-0');
  f.client.leave(); assert.equal(f.state().whispers.length, 1);
  f.client.disconnect(); assert.equal(f.state().whispers.length, 0);
});

test('AFC reads only shared lovers and accepts room information only from those members', async () => {
  const f = await setup('PROD', true, { FriendList: [55], OnlineSharedSettings: { AFC: { lovers: [{ memberNumber: 55, name: 'Lover' }] } } });
  f.client.requestLoverRoom(55);
  assert.equal(f.sent.at(-1).payload.BeepType, 'afcBeep');
  assert.equal(f.sent.at(-1).payload.IsSecret, true);
  assert.throws(() => f.client.requestLoverRoom(66));
  const receive = f.handlers.get('AccountBeep');
  receive({ BeepType: 'afcBeep', MemberNumber: 66, Message: 'RoomName', ChatRoomName: 'spoof' });
  assert.equal(f.state().loverRooms[66], undefined);
  receive({ BeepType: 'afcBeep', MemberNumber: 55, Message: 'RoomName', ChatRoomName: 'Shared', ChatRoomSpace: 'X' });
  assert.equal(f.state().loverRooms[55].name, 'Shared');
  assert.equal(f.state().beeps.length, 0);
  receive({ BeepType: 'afcBeep', MemberNumber: 55, Message: 'DelRoom' });
  assert.equal(f.state().loverRooms[55], undefined);
  assert.equal(f.sent.some(p => p.event === 'AccountUpdate'), false);
});

test('BCX-compatible summons require opt-in, allowed sender, ordinary beep, matching text and room', async () => {
  const f = await setup('PROD'); const receive = f.handlers.get('AccountBeep');
  const beep = { MemberNumber: 55, MemberName: 'Allowed', Message: 'summon', ChatRoomName: 'Target', ChatRoomSpace: 'X' };
  receive(beep); assert.equal(f.state().summon, null);
  f.state().player.ExtensionSettings = {BCX:LZString.compressToBase64(JSON.stringify({disabledModules:[],conditions:{rules:{requirements:{},conditions:{alt_forced_summoning:{active:true,data:{enforce:true,customData:{allowedMembers:[55],summoningText:'Come here',summonTime:15}}}}}}}))};
  f.client.configureSummons(true, [55], 'Come here');
  for (const change of [{ MemberNumber: 66 }, { Message: 'other' }, { BeepType: 'BCX' }, { ChatRoomName: '' }, { ChatRoomSpace: 'invalid' }]) {
    receive({ ...beep, ...change }); assert.equal(f.state().summon, null);
  }
  receive(beep); assert.equal(f.state().summon.sender, 55);
  assert.equal(f.sent.some(p => p.event === 'ChatRoomJoin'), false);
  f.client.acceptSummon(); assert.equal(f.sent.at(-1).event,'ChatRoomSearch');
  f.handlers.get('ChatRoomSearchResult')([{Name:'Target',Space:'X',CanJoin:true,MemberCount:1,MemberLimit:10}]);
  assert.equal(f.sent.at(-1).payload.Name, 'Target');
  assert.equal(f.state().summon, null);
  receive(beep); f.client.configureSummons(false, [], 'Come here');
  assert.throws(() => f.client.acceptSummon());
});

test('text interactions send readable actions but never change appearance', async () => {
  const f = await setup('PROD'); f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ Name: 'Alice', MemberNumber: 55 }], Limit: 10 });
  f.client.sendInteraction(55, 'wave');
  const packet = f.sent.at(-1).payload;
  assert.equal(packet.Type, 'Action');
  assert.match(packet.Dictionary[0].Text, /Test.*Alice/);
  assert.equal(f.sent.some(p => /CharacterUpdate|AccountUpdate/.test(p.event)), false);
  assert.throws(() => f.client.sendInteraction(99, 'wave'));
});

test('temporary disconnect rejoins the last room once after both login and server readiness', async () => {
  const f = await setup('PROD');
  f.handlers.get('ChatRoomSync')({ Name: 'Private Room', Character: [], Limit: 10 });
  f.handlers.get('disconnect')('ping timeout');
  f.handlers.get('connect')();
  f.handlers.get('LoginResponse')({ AccountName: 'test', Name: 'Test', ID: 'socket-new', MemberNumber: 123, Environment: 'PROD' });
  assert.equal(f.sent.filter(p => p.event === 'ChatRoomJoin').length, 0);
  f.handlers.get('ServerInfo')({ OnlinePlayers: 1 });
  assert.equal(f.sent.filter(p => p.event === 'ChatRoomJoin').length, 1);
  assert.equal(f.sent.at(-1).payload.Name, 'Private Room');
  f.handlers.get('ChatRoomSearchResponse')('RoomFull');
  f.handlers.get('ServerInfo')({ OnlinePlayers: 2 });
  assert.equal(f.sent.filter(p => p.event === 'ChatRoomJoin').length, 1);
  assert.doesNotMatch(f.client.connectionDiagnostics(), /Private Room|AccountName|Password/);
});

test('resume checks use one bounded native query; backgrounding cancels the watchdog', async () => {
  const f = await setup('PROD');
  f.client.resumeConnection(); f.client.resumeConnection();
  assert.equal(f.sent.filter(p => p.event === 'AccountQuery').length, 1);
  f.client.recordLifecycle('hidden');
  // The ordinary friends timeout may remain; the recovery watchdog was cancelled.
  for (const callback of [...f.timers.values()]) callback();
  assert.equal(f.sent.filter(p => p.event === 'AccountLogin').length, 0);
});

test('normal server traffic satisfies a foreground liveness probe without a friends reply', async () => {
  const f = await setup('PROD');
  f.client.resumeConnection();
  f.handlers.get('any')('ChatRoomMessage', {});
  for (const callback of [...f.timers.values()]) callback();
  assert.equal(f.sent.filter(packet => packet.event === 'AccountLogin').length, 0);
});

test('a foreground probe response avoids reconnect; a missing response restarts transport', async () => {
  const good = await setup('PROD');
  good.client.resumeConnection();
  good.handlers.get('AccountQueryResult')({ Query: 'OnlineFriends', Result: [] });
  for (const callback of [...good.timers.values()]) callback();
  assert.equal(good.sent.filter(p => p.event === 'AccountLogin').length, 0);
  const bad = await setup('PROD');
  bad.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [], Limit: 10 });
  bad.client.resumeConnection();
  // Recovery watchdog is registered before the friends query timer.
  [...bad.timers.values()][0]();
  assert.equal(bad.sent.filter(p => p.event === 'AccountLogin').length, 1);
  assert.match(bad.client.connectionDiagnostics(), /resume-probe-timeout/);
});

test('logout, server disconnect and duplicate login never resume or reclaim a session', async () => {
  for (const stop of ['logout', 'server', 'duplicate']) {
    const f = await setup('PROD');
    f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [], Limit: 10 });
    f.client.resumeConnection();
    if (stop === 'logout') f.client.disconnect();
    else if (stop === 'server') f.handlers.get('disconnect')('io server disconnect');
    else f.handlers.get('ForceDisconnect')('ErrorDuplicatedLogin');
    const count = f.sent.length;
    f.client.recordLifecycle('hidden'); f.client.resumeConnection();
    for (const callback of [...f.timers.values()]) callback();
    assert.equal(f.sent.length, count);
  }
});

test('connection diagnostics are bounded and exclude account data and arbitrary server reasons', async () => {
  const f = await setup('PROD');
  for (let i = 0; i < 100; i++) f.client.recordLifecycle('visible');
  f.handlers.get('disconnect')('secret-user-message');
  const log = f.client.connectionDiagnostics();
  assert.equal(log.split('\n').length, 80);
  assert.doesNotMatch(log, /secret-user-message|not-a-real-password/);
});

const safetyAccount = () => ({ AssetFamily: 'Female3DCG', GameplaySettings: { EnableSafeword: true }, AllowedInteractions: 1, ActivePose: ['Kneel'], Appearance: [{ Group: 'Cloth', Name: 'Dress', Color: 'Red' }, { Group: 'ECHO-custom', Name: 'Custom', Property: { opaque: true } }] });

test('confirmed safeword revert alone writes the exact cloned login appearance and native permissions', async () => {
  const account = safetyAccount();
  const original = JSON.stringify(account.Appearance);
  const f = await setup('PROD', true, account);
  account.Appearance[0].Color = 'Mutated outside client';
  f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ MemberNumber: 123, Name: 'Test', Appearance: [{ Group: 'ItemArms', Name: 'Rope' }] }] });
  assert.equal(f.sent.some(p => p.event === 'ChatRoomCharacterUpdate'), false);
  f.client.activateSafeword('revert');
  const update = f.sent.find(p => p.event === 'ChatRoomCharacterUpdate').payload;
  assert.equal(update.ID, 'socket');
  assert.equal(JSON.stringify(update.Appearance), original);
  assert.equal(JSON.stringify(update.ActivePose), '["Kneel"]');
  const saved = f.sent.find(p => p.event === 'AccountUpdate').payload;
  assert.equal(saved.AllowedInteractions, 3);
  assert.equal(saved.ItemPermission, 3);
  assert.equal('OnlineSharedSettings' in saved, false);
  assert.equal(f.state().phase, 'in-room');
  assert.equal(f.sent.at(-1).payload.Content, 'ActionActivateSafewordRevert');
  const count = f.sent.length;
  assert.throws(() => f.client.activateSafeword('revert'), /稍候/);
  assert.equal(f.sent.length, count);
});

test('release follows current full and single-item updates, retains clothes and unknown groups, then leaves', async () => {
  const f = await setup('PROD', true, { ...safetyAccount(), Ownership: { MemberNumber: 99 } });
  const worn = [{ Group: 'Cloth', Name: 'NewDress' }, { Group: 'ECHO-custom', Name: 'KeepMe' }, { Group: 'ItemArms', Name: 'Rope' }, { Group: 'ItemNeck', Name: 'SlaveCollar', Property: { Effect: ['GagHeavy'] } }];
  f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ MemberNumber: 123, Name: 'Test', Appearance: worn }] });
  f.handlers.get('ChatRoomSyncItem')({ Source: 55, Item: { Target: 123, Group: 'Cloth', Name: 'LatestDress', Color: 'Blue' } });
  f.client.activateSafeword('release');
  const update = f.sent.find(p => p.event === 'AccountUpdate').payload;
  assert.equal(update.Appearance.find(i => i.Group === 'Cloth').Name, 'LatestDress');
  assert.equal(update.Appearance.some(i => i.Group === 'ItemArms'), false);
  assert.equal(update.Appearance.some(i => i.Group === 'ECHO-custom'), true);
  assert.equal(JSON.stringify(update.Appearance.find(i => i.Name === 'SlaveCollar').Property), '{"TypeRecord":{"noarch":0}}');
  assert.equal('AllowedInteractions' in update, false);
  assert.equal(worn[3].Property.Effect[0], 'GagHeavy');
  assert.equal(f.sent.at(-2).payload.Content, 'ActionActivateSafewordRelease');
  assert.equal(f.sent.at(-1).event, 'ChatRoomLeave');
  assert.equal(f.state().room, null);
});

test('safeword refuses disabled, missing-backup or disconnected sessions without writes', async () => {
  for (const change of [{ GameplaySettings: { EnableSafeword: false } }, { GameplaySettings: undefined }, { Appearance: undefined }]) {
    const f = await setup('PROD', true, { ...safetyAccount(), ...change });
    f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ MemberNumber: 123, Name: 'Test', Appearance: [] }] });
    const before = f.sent.length;
    assert.throws(() => f.client.activateSafeword('revert'));
    assert.equal(f.sent.length, before);
  }
  const f = await setup('PROD', true, safetyAccount());
  f.handlers.get('ChatRoomSync')({ Name: 'Test', Game: 'GGTS', Character: [{ MemberNumber: 123, Name: 'Test', Appearance: [] }] });
  assert.throws(() => f.client.activateSafeword('release'), /GGTS/);
  f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ MemberNumber: 123, Name: 'Test' }] });
  assert.throws(() => f.client.activateSafeword('release'), /目前外觀/);
  f.client.disconnect();
  assert.throws(() => f.client.activateSafeword('revert'));
});

test('restore uploads the login backup without current appearance or a known asset family', async () => {
  for (const family of [undefined,'CustomFamily']) {
    const account={...safetyAccount(),AssetFamily:family};
    const f=await setup('PROD',true,account);
    f.handlers.get('ChatRoomSync')({Name:'Test',Character:[{MemberNumber:123,Name:'Test'}]});
    f.client.activateSafeword('revert');
    const save=f.sent.find(packet=>packet.event==='AccountUpdate').payload;
    assert.equal(JSON.stringify(save.Appearance),JSON.stringify(account.Appearance));
    assert.equal(save.AssetFamily,family);
    assert.equal('AssetFamily' in save, family!==undefined);
    const room=f.sent.find(packet=>packet.event==='ChatRoomCharacterUpdate').payload;
    assert.equal(JSON.stringify(room.Appearance),JSON.stringify(account.Appearance));
    assert.equal(JSON.stringify(f.state().characters[0].Appearance),JSON.stringify(account.Appearance));
  }
});

test('automatic reconnect keeps the first login backup while account changes capture a new backup', async () => {
  const first=safetyAccount(), f=await setup('PROD',true,first);
  const changed=[{Group:'ItemArms',Name:'Rope'}];
  f.handlers.get('disconnect')('transport close');
  f.handlers.get('connect')();
  f.handlers.get('LoginResponse')({...first,AccountName:'test',Name:'Test',ID:'new-socket',MemberNumber:123,Environment:'PROD',Appearance:changed});
  f.handlers.get('ServerInfo')({OnlinePlayers:2});
  f.handlers.get('ChatRoomSync')({Name:'Test',Character:[{MemberNumber:123,Name:'Test',Appearance:changed}]});
  f.client.activateSafeword('revert');
  assert.equal(JSON.stringify(f.sent.find(packet=>packet.event==='AccountUpdate').payload.Appearance),JSON.stringify(first.Appearance));
  const other=await setup('PROD',true,first);
  other.handlers.get('LoginResponse')({...first,AccountName:'other',Name:'Other',ID:'other-socket',MemberNumber:999,Environment:'PROD',Appearance:changed});
  other.handlers.get('ChatRoomSync')({Name:'Test',Character:[{MemberNumber:999,Name:'Other'}]});
  other.client.activateSafeword('revert');
  assert.equal(JSON.stringify(other.sent.find(packet=>packet.event==='AccountUpdate').payload.Appearance),JSON.stringify(changed));
});

test('stricter interaction permissions stay strict and slash safeword never leaks into chat', async () => {
  const f = await setup('PROD', true, { ...safetyAccount(), AllowedInteractions: 4 });
  f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ MemberNumber: 123, Name: 'Test', Appearance: [] }] });
  const before = f.sent.length;
  assert.throws(() => f.client.sendChat('/safeword'), /安全詞/);
  assert.equal(f.sent.length, before);
  f.client.activateSafeword('revert');
  assert.equal(f.sent.find(p => p.event === 'AccountUpdate').payload.AllowedInteractions, 4);
});

test('character Status packets never enter history or notify UI; matching chat text remains', async () => {
  const f = await setup('PROD');
  let updates = 0;
  f.client.subscribe(() => updates++);
  const before = updates;
  const history = f.state().messages;
  for (const Content of ['Talk', 'null', 'Wardrobe', 'Struggle', 'Preference', null]) {
    f.handlers.get('ChatRoomMessage')({ Type: 'Status', Sender: 55, Content });
  }
  assert.equal(f.state().messages, history);
  assert.equal(updates, before);
  for (const Content of ['Talk', 'null']) {
    f.handlers.get('ChatRoomMessage')({ Type: 'Chat', Sender: 55, Content });
    assert.equal(f.state().messages.at(-1).text, Content);
  }
  f.handlers.get('ChatRoomMessage')({ Type: 'ServerMessage', Content: 'RealServerNotice' });
  assert.equal(f.state().messages.at(-1).text, 'RealServerNotice');
});

test('missing relay does not send credentials or fall back to direct BC connection', async () => {
  const fixture = await setup(undefined, false);
  assert.equal(fixture.state().phase, 'error');
  assert.equal(fixture.handlers.size, 0);
  assert.equal(fixture.sent.length, 0);
  assert.match(fixture.state().status, /中繼未就緒/);
});

test('duplicate login stops reconnection credentials and clears pending operations', async () => {
  const fixture = await setup('PROD');
  fixture.client.search(request);
  fixture.handlers.get('ForceDisconnect')('ErrorDuplicatedLogin');
  fixture.handlers.get('connect')();
  assert.equal(fixture.state().phase, 'error');
  assert.equal(fixture.timers.size, 0);
  assert.equal(fixture.sent.some(item => item.event === 'AccountLogin'), false);
});

test('login environment is preserved and DEV never claims production login', async () => {
  const dev = await setup('DEV');
  assert.equal(dev.state().player.Environment, 'DEV');
  assert.match(dev.state().status, /已登入 DEV/);
  assert.match((await setup('PROD')).state().status, /已登入正式環境 PROD/);
  assert.match((await setup()).state().status, /正式環境尚未確認/);
});

test('rapid region changes coalesce and discard the previous region response', async () => {
  const f = await setup('PROD');
  f.client.search(request);
  f.client.search({ ...request, Space:'M' });
  f.client.search({ ...request, Space:'' });
  assert.equal(f.sent.filter(p => p.event === 'ChatRoomSearch').length, 1);
  f.handlers.get('ChatRoomSearchResult')([{ Name:'Female', Space:'X' }]);
  assert.equal(f.state().rooms.length, 0);
  assert.equal(f.sent.at(-1).payload.Space, '');
  f.handlers.get('ChatRoomSearchResult')([{ Name:'Mixed', Space:'' }]);
  assert.equal(f.state().rooms[0].Name, 'Mixed');
});

test('timed-out searches retry on a fresh authenticated transport', async () => {
  const fixture = await setup();
  fixture.client.search(request);
  [...fixture.timers.values()][0]();
  fixture.client.search(request);
  assert.equal(fixture.sent.filter(item => item.event === 'ChatRoomSearch').length, 1);
  fixture.handlers.get('ChatRoomSearchResult')([{ Name:'Old room', Space:'X' }]);
  assert.equal(fixture.state().rooms.length, 0);
  assert.equal(fixture.sent.filter(item => item.event === 'AccountLogin').length, 1);
  fixture.handlers.get('LoginResponse')({ AccountName:'test', Name:'Test', ID:'new', MemberNumber:123 });
  fixture.handlers.get('ServerInfo')({ OnlinePlayers:1 });
  assert.equal(fixture.sent.filter(item => item.event === 'ChatRoomSearch').length, 2);
  assert.equal(fixture.state().rooms.length, 0);
  fixture.handlers.get('ChatRoomSearchResult')([]);
  assert.equal(fixture.state().status, '找到 0 個房間');
});

test('creation waits for room sync; periodic ServerInfo cannot reset pending operation', async () => {
  const fixture = await setup();
  fixture.client.createRoom('Lite test', 'X', 'CN', true);
  const payload = fixture.sent.find(item => item.event === 'ChatRoomCreate').payload;
  assert.equal(payload.Space, 'X');
  assert.equal(payload.Visibility.length, 0);
  assert.equal(payload.Admin[0], 123);
  fixture.handlers.get('ServerInfo')({ OnlinePlayers: 456 });
  assert.equal(fixture.state().phase, 'joining');
  fixture.handlers.get('ChatRoomCreateResponse')('ChatRoomCreated');
  assert.equal(fixture.state().phase, 'joining');
  fixture.handlers.get('ChatRoomSync')({ Name: 'Lite test', Character: [], Limit: 10 });
  assert.equal(fixture.state().phase, 'in-room');
  assert.equal(fixture.timers.size, 0);
});

test('creation failure restores controls and exposes server error', async () => {
  const fixture = await setup();
  fixture.client.createRoom('Lite test', 'X', '', false);
  fixture.handlers.get('ChatRoomCreateResponse')('RoomAlreadyExist');
  assert.equal(fixture.state().phase, 'ready');
  assert.match(fixture.state().status, /RoomAlreadyExist/);
  assert.equal(fixture.timers.size, 0);
});

test('native friends query validates response, times out and clears on logout', async () => {
  const f = await setup('PROD');
  f.client.refreshFriends();
  assert.equal(f.sent.at(-1).event, 'AccountQuery');
  assert.equal(f.sent.at(-1).payload.Query, 'OnlineFriends');
  assert.throws(() => f.client.refreshFriends(), /查詢中/);
  f.handlers.get('AccountQueryResult')({ Query: 'OnlineFriends', Result: [{ MemberNumber: 55, MemberName: 'Friend', ChatRoomName: 'Test room' }, null] });
  assert.equal(f.state().friends.length, 1);
  assert.equal(f.timers.size, 0);
  f.client.refreshFriends();
  [...f.timers.values()][0]();
  assert.match(f.state().friendsStatus, /逾時/);
  f.client.disconnect();
  assert.equal(f.state().friends.length, 0);
  assert.equal(f.timers.size, 0);
});

test('friend updates preserve opaque custom outfit and shared settings; missing list is never overwritten', async () => {
  const appearance = [{ Group: 'UnknownEchoSlot', Name: 'custom', Property: { nested: ['data'] } }];
  const settings = { Echo: { opaque: true } };
  const f = await setup('PROD', true, { Appearance: appearance, OnlineSharedSettings: settings, FriendList: [77, 88] });
  f.client.setFriend(99, true);
  f.client.setFriend(77, false);
  assert.equal(JSON.stringify(f.sent.at(-1).payload), JSON.stringify({ FriendList: [88, 99] }));
  assert.equal(JSON.stringify(f.state().player.Appearance), JSON.stringify(appearance));
  assert.equal(f.state().player.OnlineSharedSettings, settings);
  for (const item of f.sent) assert.equal('Appearance' in item.payload || 'OnlineSharedSettings' in item.payload, false);
  const missing = await setup('PROD');
  assert.throws(() => missing.client.setFriend(99, true), /停止修改/);
});

test('BEEP interoperates with FCM native text, ignores control packets, and is bounded', async () => {
  const f = await setup('PROD');
  f.client.sendBeep(55, 'hello');
  assert.equal(f.sent.at(-1).event, 'AccountBeep');
  assert.equal(f.sent.at(-1).payload.BeepType, '');
  assert.equal(f.sent.at(-1).payload.IsSecret, true);
  assert.equal(f.state().beeps[0].incoming, false);
  assert.throws(() => f.client.sendBeep(55, 'too fast'), /稍等/);
  const receive = f.handlers.get('AccountBeep');
  receive({ MemberNumber: 55, MemberName: 'Friend', BeepType: 'FCMChatPrivate', Message: '{control}' });
  receive({ MemberNumber: 55, MemberName: 'Friend', BeepType: '', Message: { invalid: true } });
  assert.equal(f.state().beeps.length, 1);
  for (let index = 0; index < 310; index++) receive({ MemberNumber: 55, MemberName: 'Friend', BeepType: '', Message: `text ${index}` });
  assert.equal(f.state().beeps.length, 300);
  assert.equal(f.state().beeps.at(-1).text, 'text 309');
  f.client.disconnect();
  assert.equal(f.state().beeps.length, 0);
  assert.throws(() => f.client.sendBeep(55, 'offline'), /未連線/);
});

test('disconnected chat throws instead of silently consuming a draft', async () => {
  const f = await setup('PROD');
  assert.throws(() => f.client.sendChat('draft'), /草稿/);
  f.handlers.get('ChatRoomSync')({ Name: 'test', Character: [], Limit: 10 });
  f.handlers.get('disconnect')('transport close');
  const before = f.sent.length;
  assert.throws(() => f.client.sendChat('draft'), /草稿/);
  assert.equal(f.sent.length, before);
});

test('same-room synchronization preserves chat history', async () => {
  const f = await setup('PROD');
  f.handlers.get('ChatRoomSync')({ Name: 'test', Character: [], Limit: 10 });
  f.handlers.get('ChatRoomMessage')({ Type: 'Chat', Sender: 123, Content: 'keep me' });
  const messages = f.state().messages;
  f.handlers.get('ChatRoomSync')({ Name: 'test', Character: [], Limit: 10 });
  assert.equal(f.state().messages, messages);
});

test('room and character synchronization never write back unknown ECHO appearance', async () => {
  const appearance = [{ Group: 'ECHO-custom', Name: 'Unknown', Color: ['#123456'], Property: { extra: { opaque: true } } }];
  const f = await setup('PROD', true, { Appearance: appearance, FriendList: [] });
  f.handlers.get('ChatRoomSync')({ Name: 'test', Character: [{ MemberNumber: 123, Name: 'Test', Appearance: appearance }], Limit: 10 });
  f.handlers.get('ChatRoomSyncCharacter')({ Character: { MemberNumber: 123, Name: 'Test', Appearance: [] } });
  f.client.sendChat('hello');
  f.client.setFriend(55, true);
  f.client.leave();
  assert.equal(JSON.stringify(f.state().player.Appearance), JSON.stringify(appearance));
  for (const packet of f.sent.filter(packet => packet.event === 'AccountUpdate')) {
    assert.deepEqual(Object.keys(packet.payload), ['FriendList']);
  }
  assert.equal(f.sent.some(packet => /CharacterUpdate|CharacterItemUpdate/.test(packet.event)), false);
});

test('search while in-room retains membership and messages, including search errors', async () => {
  const f = await setup('PROD');
  f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [], Limit: 10 });
  const messages = f.state().messages;
  f.client.search(request);
  f.handlers.get('ChatRoomSearchResult')([]);
  f.handlers.get('ChatRoomSearchResponse')('Error');
  assert.equal(f.state().phase, 'in-room');
  assert.equal(f.state().room.Name, 'Test');
  assert.equal(f.state().messages, messages);
  assert.equal(f.sent.some(packet => packet.event === 'ChatRoomLeave'), false);
});

test('creation sends native permissions, custom URLs and default map without loading resources', async () => {
  const f = await setup('PROD');
  f.client.createRoom('Advanced', 'X', 'CN', false, 'Description', 5, {
    Background: 'MainHall', Admin: [55], Whitelist: [66], Ban: [77], Game: 'LARP',
    Visibility: ['Admin', 'Whitelist'], Access: ['Admin'], BlockCategory: ['Photos'],
    Custom: { ImageURL: 'https://example.org/background.png', MusicURL: 'https://example.org/audio.mp3' }, MapData: { Type: 'Hybrid', Fog: true },
  });
  const payload = f.sent.find(packet => packet.event === 'ChatRoomCreate').payload;
  assert.equal(JSON.stringify(payload.Admin), '[123,55]');
  assert.equal(payload.Custom.ImageURL, 'https://example.org/background.png');
  assert.equal(payload.MapData.Tiles, 'd'.repeat(1600));
  assert.equal(payload.MapData.Objects.length, 1600);
  assert.equal(payload.Access[0], 'Admin');
  assert.equal(payload.Ban[0], 77);
  assert.equal(payload.Game, 'LARP');
});

test('invalid map and unsafe custom URL fail before creating or changing phase', async () => {
  const f = await setup('PROD');
  assert.throws(() => f.client.createRoom('Test', 'X', 'CN', false, '', 5, { MapData: { Type: 'Always', Tiles: 'broken' } }), /地圖格式/);
  assert.throws(() => f.client.createRoom('Test', 'X', 'CN', false, '', 5, { Custom: { ImageURL: 'javascript:alert(1)' } }), /HTTPS/);
  assert.equal(f.state().phase, 'ready');
  assert.equal(f.sent.some(packet => packet.event === 'ChatRoomCreate'), false);
});

test('item actions resolve assets, craft names, focus groups and language changes', async () => {
  const f = await setup('PROD');
  const zh = gameCatalog('zh');
  const en = gameCatalog('en');
  const assetKey = Object.keys(en).find(key => key.startsWith('Asset.ItemArms.'));
  const asset = assetKey.split('.').at(-1);
  f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ MemberNumber: 55, Name: 'Alice' }, { MemberNumber: 66, Name: 'Bob' }], Limit: 10 });
  const receive = f.handlers.get('ChatRoomMessage');
  for (const action of ['ActionUse', 'ActionRemove']) {
    receive({ Type: 'Action', Sender: 55, Content: action, Dictionary: [{ SourceCharacter: 55 }, { Tag: 'DestinationCharacter', MemberNumber: 66 }, { TargetCharacter: 66 }, { Tag: action === 'ActionUse' ? 'NextAsset' : 'PrevAsset', GroupName: 'ItemArms', AssetName: asset }, { Tag: 'FocusAssetGroup', FocusGroupName: 'ItemArms' }] });
    assert.doesNotMatch(f.state().messages.at(-1).text, /ActionUse|ActionRemove/);
  }
  f.client.setTextCatalog(zh);
  assert.ok(f.state().messages.at(-1).text.includes(zh[assetKey]));
  assert.ok(f.state().messages.at(-1).text.includes(zh['Group.ItemArms']));
  setLocale('en'); f.client.relocalize(); f.client.setTextCatalog(en);
  assert.match(f.state().messages.at(-1).text, /Alice.*removes.*Bob/);
  assert.ok(f.state().messages.at(-1).text.includes(en[assetKey]));
  receive({ Type: 'Action', Sender: 55, Content: 'ActionUse', Dictionary: [{ SourceCharacter: 55 }, { Tag: 'DestinationCharacter', MemberNumber: 66 }, { Tag: 'NextAsset', GroupName: 'ItemArms', AssetName: 'Unknown', CraftName: 'My <custom> item' }, { Tag: 'FocusAssetGroup', FocusGroupName: 'ItemArms' }] });
  assert.ok(f.state().messages.at(-1).text.includes('My <custom> item'));
  receive({ Type: 'Chat', Sender: 55, Content: 'ActionUse' });
  f.client.setTextCatalog(zh);
  assert.equal(f.state().messages.at(-1).text, 'ActionUse');
  setLocale('zh');
});

test('activity keys resolve through bundled translations, names and late catalog load', async () => {
  const f = await setup('PROD');
  const key = 'ChatOther-ItemEars-Lick';
  const catalog = gameCatalog('zh');
  f.handlers.get('ChatRoomSync')({ Name: 'Test', Character: [{ MemberNumber: 55, Name: 'Alice' }, { MemberNumber: 66, Name: 'Bob' }], Limit: 10 });
  f.handlers.get('ChatRoomMessage')({ Type: 'Activity', Sender: 55, Content: key, Dictionary: [{ SourceCharacter: 55 }, { TargetCharacter: 66 }] });
  f.client.setTextCatalog(catalog);
  assert.match(f.state().messages.at(-1).text, /Alice.*舔.*Bob.*耳/);
  f.handlers.get('ChatRoomMessage')({ Type: 'Activity', Sender: 55, Content: key, Dictionary: [{ Tag: 'SourceCharacter', MemberNumber: 55 }, { Tag: 'TargetCharacterName', MemberNumber: 66 }] });
  assert.match(f.state().messages.at(-1).text, /Alice.*舔.*Bob.*耳/);
  f.handlers.get('ChatRoomMessage')({ Type: 'Chat', Sender: 55, Content: key });
  assert.equal(f.state().messages.at(-1).text, key);
  f.handlers.get('ChatRoomMessage')({ Type: 'Activity', Sender: 55, Content: 'UnknownPluginAction' });
  assert.equal(f.state().messages.at(-1).text, 'UnknownPluginAction');
});


test('live message subscriptions do not replay history and isolate a throwing listener', async()=>{
 const f=await setup('PROD'), messages=[];
 f.client.subscribeMessages(()=>{throw Error('plugin failed');});
 const off=f.client.subscribeMessages(m=>messages.push(m));
 assert.equal(messages.length,0);
 f.handlers.get('ChatRoomMessage')({Sender:55,Type:'Chat',Content:'hello'});
 assert.equal(messages.length,1);assert.equal(messages[0].text,'hello');
 f.client.relocalize();assert.equal(messages.length,1);
 off();f.handlers.get('ChatRoomMessage')({Sender:55,Type:'Chat',Content:'again'});
 assert.equal(messages.length,1);
});

test('UI compatibility cannot bypass shared unknown or restricted interaction permissions',async()=>{
 const base={Name:'Test',Appearance:[{Group:'BodyUpper',Name:'Normal'}],ArousalSettings:{Active:'Manual',Activity:'z'.repeat(100),Zone:'f'.repeat(30)}};
 const f=await setup('PROD',true,base);
 for (const permission of [undefined,3]) {
  f.handlers.get('ChatRoomSync')({Name:'Room',Character:[{...base,MemberNumber:123},{...base,MemberNumber:55,AllowedInteractions:permission}]});
  for (const mode of [false,true]) {
   assert.equal(f.client.activityOptions(55,mode).find(o=>o.name==='Whisper').reason,permission===undefined?'native.data':'native.permission');
   assert.throws(()=>f.client.sendActivity(55,'ItemEars','Whisper',mode));
  }
 }
 assert.ok(!f.sent.some(packet=>packet.event==='ChatRoomChat'&&packet.payload.Type==='Activity'));
});

test('native, plugin and cuddle options share target and room gates in every display mode',async()=>{
  const base={AllowedInteractions:0,Name:'Test',Appearance:[{Group:'BodyUpper',Name:'Normal'}],ArousalSettings:{Active:'NoMeter',Zone:'f'.repeat(30),Activity:'z'.repeat(100)}};
  const f=await setup('PROD',true,base);
  f.client.setTextCatalog(gameCatalog('zh'));
  const names=['Pet','text:ChatOther-ItemHead-LSCG_Bap','cuddle:ChatOther-ItemTorso-钻进怀里'];
  for(const [room, target, expected] of [
    [{BlockCategory:['Arousal']},{},'native.room'],
    [{},{AllowedInteractions:5},'native.permission'],
    [{},{ArousalSettings:{...base.ArousalSettings,Active:'Inactive'}},'native.permission'],
    [{},{ArousalSettings:{...base.ArousalSettings,Zone:'d'.repeat(30)}},'native.permission'],
    [{},{ArousalSettings:{Active:'NoMeter'}},'native.preferences'],
  ]) {
    f.handlers.get('ChatRoomSync')({Name:'Room',...room,Character:[{...base,MemberNumber:123},{...base,MemberNumber:55,...target}]});
    for(const mode of [false,true]) for(const name of names) {
      const option=f.client.activityOptions(55,mode,false).find(o=>o.name===name);
      assert.equal(option.reason,expected,name);
      assert.throws(()=>f.client.sendActivity(55,option.group,name,mode,f.client.cuddleInfo(55).token));
    }
  }
  assert.ok(!f.sent.some(p=>p.event==='ChatRoomCharacterItemUpdate'||p.payload?.Type==='Activity'));
});

test('a target item restriction hides only its tool variant and fresh revocation prevents sending',async()=>{
  const base={AllowedInteractions:0,Name:'Test',Appearance:[{Group:'BodyUpper',Name:'Normal'}],ArousalSettings:{Active:'NoMeter',Zone:'f'.repeat(30),Activity:'z'.repeat(100)}};
  const f=await setup('PROD',true,base);
  const actor={...base,MemberNumber:123,Appearance:[...base.Appearance,{Group:'ItemHandheld',Name:'Hairbrush'},{Group:'HandAccessoryLeft',Name:'Fingernails'}]};
  const target={...base,MemberNumber:55,BlockItems:{ItemHandheld:{Hairbrush:['']}}};
  f.handlers.get('ChatRoomSync')({Name:'Room',Character:[actor,target]});
  const options=f.client.activityOptions(55,true,false).filter(o=>o.name==='Scratch'&&o.group==='ItemHead');
  assert.equal(options.find(o=>o.assetKey==='ItemHandheld/Hairbrush').reason,'native.permission');
  assert.equal(options.find(o=>o.assetKey==='HandAccessoryLeft/Fingernails').reason,null);
  assert.throws(()=>f.client.sendActivity(55,'ItemHead','Scratch',true,undefined,'ItemHandheld/Hairbrush'));
  f.client.sendActivity(55,'ItemHead','Scratch',false,undefined,'HandAccessoryLeft/Fingernails');
  target.BlockItems.HandAccessoryLeft={Fingernails:['']};
  f.handlers.get('ChatRoomSyncCharacter')({Character:target});
  const before=f.sent.length;
  assert.throws(()=>f.client.sendActivity(55,'ItemHead','Scratch',true,undefined,'HandAccessoryLeft/Fingernails'));
  assert.equal(f.sent.length,before);
});

test('relationship activity permission is revoked immediately by character sync',async()=>{
 const base={Name:'Test',Appearance:[{Group:'BodyUpper',Name:'Normal'}],ArousalSettings:{Active:'Manual',Activity:'z'.repeat(100),Zone:'f'.repeat(30)}};
 const f=await setup('PROD',true,base);
 const target={...base,MemberNumber:55,AllowedInteractions:3,WhiteList:[123]};
 f.handlers.get('ChatRoomSync')({Name:'Room',Character:[{...base,MemberNumber:123,Lovership:[]},target]});
 assert.equal(f.client.activityOptions(55,true).find(o=>o.name==='Whisper').reason,null);
 f.handlers.get('ChatRoomSyncCharacter')({Character:{...target,WhiteList:[]}});
 for(const mode of [false,true]) assert.throws(()=>f.client.sendActivity(55,'ItemEars','Whisper',mode));
});

const leashedSelf = () => ({MemberNumber:123,Name:'Self',AssetFamily:'Female3DCG',AllowedInteractions:0,BlackList:[],GhostList:[],OnlineSharedSettings:{AllowPlayerLeashing:true},Appearance:[{Group:'ItemNeckRestraints',Name:'CollarLeash'}]});
async function leashFixture(self = leashedSelf()) {
 const f=await setup('PROD',true,self);
 f.handlers.get('ChatRoomSync')({Name:'Start',Space:'X',Character:[self,{MemberNumber:55,Name:'Holder'}]});
 return f;
}
const hold = f => f.handlers.get('ChatRoomMessage')({Type:'Hidden',Content:'HoldLeash',Sender:55,Target:123});
const pull = (f,extra={}) => f.handlers.get('AccountBeep')({BeepType:'Leash',MemberNumber:55,ChatRoomName:'Destination',ChatRoomSpace:'X',...extra});
const destination = {Name:'Destination',Space:'X',CanJoin:true,MemberCount:1,MemberLimit:10};

test('leash holder follows through a validated room search and never rewrites appearance',async()=>{
 const f=await leashFixture(); hold(f); assert.equal(f.state().leashHolder,55);
 f.handlers.get('ChatRoomSyncMemberLeave')({SourceMemberNumber:55});
 pull(f); assert.equal(f.sent.at(-1).event,'ChatRoomSearch');
 assert.equal(f.sent.some(p=>p.event==='ChatRoomLeave'),false);
 f.handlers.get('ChatRoomSearchResult')([destination]);
 assert.equal(f.sent.at(-1).payload.Name,'Destination'); assert.equal(f.state().leashHolder,55);
 f.handlers.get('ChatRoomSync')({Name:'Destination',Space:'X',Character:[leashedSelf(),{MemberNumber:55,Name:'Holder'}]});
 const count=f.sent.length;
 f.handlers.get('ChatRoomMessage')({Type:'Hidden',Content:'PingHoldLeash',Sender:55});
 assert.equal(f.sent.length,count);
 assert.ok(!f.sent.some(p=>['AccountUpdate','ChatRoomCharacterUpdate','ChatRoomCharacterItemUpdate'].includes(p.event)));
});

test('random leash beeps, wrong sender and stopped leashes cannot move the player',async()=>{
 const f=await leashFixture(); pull(f); assert.equal(f.sent.some(p=>p.event==='ChatRoomSearch'),false);
 hold(f); pull(f,{MemberNumber:66}); assert.equal(f.sent.some(p=>p.event==='ChatRoomSearch'),false);
 f.handlers.get('ChatRoomMessage')({Type:'Hidden',Content:'StopHoldLeash',Sender:55});
 pull(f); assert.equal(f.state().leashHolder,null); assert.equal(f.sent.some(p=>p.event==='ChatRoomSearch'),false);
});

test('leash rejects missing gear, tethering, permissions and restricted or unknown locks',async()=>{
 for(const change of [
  {Appearance:[]}, {OnlineSharedSettings:{AllowPlayerLeashing:false}}, {AllowedInteractions:5},
  {Appearance:[{Group:'ItemNeckRestraints',Name:'CollarLeash'},{Group:'ItemArms',Name:'Rope',Property:{Effect:['Tethered']}}]},
  ...['OwnerPadlock','LoversPadlock','FamilyPadlock','UnknownLock'].map(LockedBy=>({Appearance:[{Group:'ItemNeckRestraints',Name:'CollarLeash',Property:{LockedBy}}]}))
 ]) {
  const f=await leashFixture({...leashedSelf(),...change}); hold(f);
  assert.equal(f.state().leashHolder ?? null,null); assert.equal(f.sent.at(-1).payload.Content,'RemoveLeash');
 }
 const f=await leashFixture({...leashedSelf(),Ownership:{MemberNumber:55},Appearance:[{Group:'ItemNeckRestraints',Name:'CollarLeash',Property:{LockedBy:'OwnerPadlock'}}]});
 hold(f); assert.equal(f.state().leashHolder,55);
});

test('pending leash travel rechecks item updates and preserves the room when full',async()=>{
 const f=await leashFixture();hold(f);pull(f);
 f.handlers.get('ChatRoomSyncItem')({Item:{Target:123,Group:'ItemNeckRestraints'}});
 f.handlers.get('ChatRoomSearchResult')([destination]);
 assert.equal(f.state().room.Name,'Start');assert.equal(f.state().leashHolder,null);
 const g=await leashFixture();hold(g);pull(g);g.handlers.get('ChatRoomSearchResult')([{...destination,MemberCount:10}]);
 assert.equal(g.state().room.Name,'Start');assert.equal(g.sent.some(p=>p.event==='ChatRoomLeave'),false);
});

test('summon permission is rechecked after search and blacklist beats the local allowlist',async()=>{
 const f=await setup('PROD',true,{BlackList:[55]});f.client.configureSummons(true,[55],'Come here');
 const beep={MemberNumber:55,Message:'summon',ChatRoomName:'Destination',ChatRoomSpace:'X'};
 f.handlers.get('AccountBeep')(beep);assert.equal(f.state().summon,null);
 const g=await setup('PROD');g.state().player.ExtensionSettings={BCX:LZString.compressToBase64(JSON.stringify({disabledModules:[],conditions:{rules:{requirements:{},conditions:{alt_forced_summoning:{active:true,data:{customData:{allowedMembers:[55],summoningText:'Come here',summonTime:15}}}}}}}))};g.client.configureSummons(true,[55],'Come here');
 g.handlers.get('AccountBeep')(beep);g.client.acceptSummon();g.client.configureSummons(false,[],'Come here');
 g.handlers.get('ChatRoomSearchResult')([destination]);assert.equal(g.sent.some(p=>p.event==='ChatRoomJoin'),false);
});

test('leash permission never borrows the follower reputation for an unknown holder',async()=>{
 const f=await leashFixture({...leashedSelf(),AllowedInteractions:2,Reputation:[]});hold(f);
 assert.equal(f.state().leashHolder ?? null,null);
 f.handlers.get('ChatRoomSyncCharacter')({Character:{MemberNumber:55,Name:'Holder',Reputation:[]}});hold(f);
 assert.equal(f.state().leashHolder,55);
});

test('disconnect and manual searches cancel a pending follow without late navigation',async()=>{
 for(const cancel of [f=>f.handlers.get('disconnect')('transport close'),f=>f.client.search(request),f=>f.client.leave()]) {
  const f=await leashFixture();hold(f);pull(f);cancel(f);
  f.handlers.get('ChatRoomSearchResult')([destination]);
  assert.equal(f.sent.some(p=>p.event==='ChatRoomJoin'),false);
 }
});

test('room leashing restrictions and ghosted holders prevent acquisition',async()=>{
 for(const change of [{BlockCategory:['Leashing']},{MapType:'Always'}]) {
  const f=await leashFixture();f.handlers.get('ChatRoomSync')({Name:'Start',Space:'X',...change,Character:[leashedSelf(),{MemberNumber:55,Name:'Holder'}]});
  hold(f);assert.equal(f.state().leashHolder ?? null,null);
 }
 const f=await leashFixture({...leashedSelf(),GhostList:[55]});hold(f);assert.equal(f.state().leashHolder ?? null,null);
});

test('a destination that prohibits leashing cannot cause the follower to leave',async()=>{
 const f=await leashFixture();hold(f);pull(f);
 f.handlers.get('ChatRoomSearchResult')([{...destination,BlockCategory:['Leashing']}]);
 assert.equal(f.state().room.Name,'Start');assert.equal(f.sent.some(p=>p.event==='ChatRoomLeave'),false);
});


test('plain media URLs remain unchanged on the wire when sent as a native reply',async()=>{
 const f=await setup('PROD');f.handlers.get('ChatRoomSync')({Name:'Room',Character:[]});
 const url='https://bilibili.com/video/BV149bG6dE5r/?spm_id_from=333.1007.tianma.3-2-6.click';f.client.sendChat(url,'original-msg-id');
 const packet=f.sent.at(-1).payload;assert.equal(packet.Content,url);
 assert.equal(f.state().messages.some(message=>message.text===url),false,'public chat waits for the server echo');
 const messageId=packet.Dictionary.find(entry=>entry.Tag==='MsgId')?.MsgId;
 assert.equal(typeof messageId,'string');assert.ok(messageId.length>0);
 assert.equal(packet.Dictionary.find(entry=>entry.Tag==='ReplyId').ReplyId,'original-msg-id');
 assert.equal(packet.Type,'Chat');
 f.handlers.get('ChatRoomMessage')({...packet,Sender:55});
 assert.equal(f.state().messages.at(-1).text,url);
 assert.equal(f.state().messages.at(-1).nativeId,messageId);
});


test('delivery requires a matching server echo and late echoes resolve uncertainty', async () => {
 const f=await setup('PROD');f.handlers.get('ChatRoomSync')({Name:'Room',Character:[]});
 f.client.sendChat('delivery test');
 const packet=f.sent.at(-1).payload, self=f.state().player.MemberNumber;
 assert.equal(f.state().deliveries.at(-1).status,'pending');
 f.handlers.get('ChatRoomMessage')({...packet,Sender:self+1});
 assert.equal(f.state().deliveries.at(-1).status,'pending');
 for(const callback of [...f.timers.values()]) callback();
 assert.equal(f.state().deliveries.at(-1).status,'unconfirmed');
 const sent=f.sent.length;
 f.handlers.get('ChatRoomMessage')({...packet,Sender:self});
 assert.equal(f.state().deliveries.at(-1).status,'confirmed');
 assert.equal(f.sent.length,sent,'no automatic resend');
 f.client.disconnect();
});

test('local whisper display never confirms delivery and disconnect clears pending timers', async () => {
 const f=await setup('PROD');f.handlers.get('ChatRoomSync')({Name:'Room',Character:[{MemberNumber:55,Name:'Friend'}]});
 f.client.sendChat('/w 55 hello');
 assert.equal(f.state().deliveries.at(-1).status,'pending');
 assert.equal(f.state().whispers.at(-1).text,'hello');
 f.handlers.get('disconnect')('transport close');
 assert.equal(f.state().deliveries.at(-1).status,'unconfirmed');
 f.client.disconnect();assert.equal(f.timers.size,0);
});


test('LSCG nuzzle uses bundled translation before embedded English fallback',()=>{
 const key='ChatOther-ItemHands-LSCG_Nuzzle';
 const catalog=JSON.parse(readFileSync('src/translations/action/lscg/zh.json','utf8'));
 const text=renderAction(key,'Activity',[{Tag:`MISSING TEXT IN "ActivityDictionary.csv": ${key}`,Text:"SourceCharacter nuzzles underneath TargetCharacter's hand."},{Tag:'SourceCharacter',Text:'LikoBot'},{Tag:'TargetCharacter',Text:'莉柯莉絲'}],catalog);
 assert.equal(text,'LikoBot 在 莉柯莉絲 的手掌下親暱地蹭蹭。');
});

test('ECHO CharacterTag recognizes Lite bundle compatibility on room entry and newcomer join', async () => {
  const f=await setup('PROD',true,{Appearance:[{Group:'BodyUpper',Name:'Normal'}]});
  assert.equal(f.sent.some(p=>p.payload?.Content==='ECHO_INFO2'),false);
  f.handlers.get('ChatRoomSync')({Name:'Room',Character:[{MemberNumber:123,Appearance:[{Group:'BodyUpper',Name:'Normal'}]}]});
  const packet=f.sent.find(p=>p.payload?.Content==='ECHO_INFO2').payload;
  assert.equal(packet.Type,'Hidden');
  assert.equal(packet.Target,undefined);
  const tag=packet.Dictionary.find(d=>d.Type==='ECHO_INFO2').Content['服装拓展'];
  assert.equal(tag.version,'Lite-compat');
  assert.equal(tag.client,'Lite');
  assert.equal(tag.bundleOnly,true);
  f.handlers.get('ChatRoomSync')({Name:'Room',Character:[{MemberNumber:123,Appearance:[{Group:'BodyUpper',Name:'Normal'}]}]});
  assert.equal(f.sent.filter(p=>p.payload?.Content==='ECHO_INFO2').length,2);
  // ECHO's use-validation predicate is the presence of this CharacterTag.
  assert.ok(tag);
  f.handlers.get('ChatRoomSyncMemberJoin')({Character:{MemberNumber:55,Name:'ECHO user'}});
  assert.equal(f.sent.at(-1).payload.Content,'ECHO_INFO2');
  assert.equal(f.sent.at(-1).payload.Target,55);
  const item={Target:123,Group:'ItemArms',Name:'ECHO custom item',Property:{PluginData:{keep:true}},Craft:{Name:'custom'}};
  f.handlers.get('ChatRoomSyncItem')({Item:item});
  const received=f.state().characters.find(c=>c.MemberNumber===123).Appearance.find(i=>i.Group==='ItemArms');
  assert.equal(received.Property.PluginData.keep,true);
  const before=f.sent.length;
  f.handlers.get('ChatRoomMessage')({...packet,Sender:55});
  assert.equal(f.sent.length,before); // No handshake reply loop.
});

test('received ECHO actions resolve source and target pronouns independently', async () => {
 const f=await setup('PROD');
 f.handlers.get('ChatRoomSync')({Name:'Room',Character:[
  {MemberNumber:55,Name:'PronounPossessive',Appearance:[{Group:'Pronouns',Name:'HeHim'}]},
  {MemberNumber:56,Name:'Friend',Appearance:[{Group:'Pronouns',Name:'TheyThem'}]},
 ]});
 const key='EchoPronounTest';
 f.handlers.get('ChatRoomMessage')({Sender:55,Type:'Activity',Content:key,Dictionary:[
  {SourceCharacter:55},{TargetCharacter:56},
  {Tag:`MISSING TEXT IN "ActivityDictionary.csv": ${key}`,Text:'SourceCharacter scratches PronounPossessive head beside TargetPronounObject.'},
 ]});
 const translation=f.state().messages.at(-1).translation;
 const catalog=JSON.parse(readFileSync('src/translations/bc/messages/en.json','utf8'));
 assert.equal(renderAction(key,'Activity',translation.dictionary,catalog),'PronounPossessive scratches his head beside them.');
 f.client.disconnect();
});

test('extension actions share official pronoun lookup and default to SheHer', () => {
 const key='ChatSelf-ItemHead-EchoPronounTest';
 const catalog={...JSON.parse(readFileSync('src/translations/bc/messages/en.json','utf8')),[key]:'SourceCharacter scratches PronounPossessive head.'};
 for(const [asset,expected] of [[undefined,'her'],['HeHim','his'],['TheyThem','their'],['ItIt','its']]) {
  const actor={MemberNumber:55,Name:'Alice',Appearance:asset?[{Group:'Pronouns',Name:asset}]:[]};
  assert.equal(extensionText(key,'ItemHead',actor,actor,catalog),`Alice scratches ${expected} head.`);
 }
});


test('BCX summon permission comes from own storage, not caller supplied members',async()=>{
 const f=await setup('PROD');f.client.configureSummons(true,[55],'Come here');
 const beep={MemberNumber:55,Message:'summon',ChatRoomName:'There',ChatRoomSpace:'X'};
 f.handlers.get('AccountBeep')(beep);assert.equal(f.state().summon,null);
 const data={disabledModules:[],conditions:{rules:{requirements:{},conditions:{alt_forced_summoning:{active:true,data:{enforce:true,customData:{allowedMembers:[55],summoningText:'Come here',summonTime:15}}}}}}};
 f.state().player.ExtensionSettings={BCX:LZString.compressToBase64(JSON.stringify(data))};
 f.handlers.get('AccountBeep')(beep);assert.equal(f.state().summon.sender,55);
 data.conditions.rules.conditions.alt_forced_summoning.data.enforce=false;
 f.state().player.ExtensionSettings.BCX=LZString.compressToBase64(JSON.stringify(data));
 assert.throws(()=>f.client.acceptSummon());
 f.client.disconnect();assert.equal(f.timers.size,0);
});

function captureConsole(method, run) {
  const original = console[method], calls = [];
  console[method] = (...args) => { calls.push(args); };
  const restore = () => { console[method] = original; };
  const result = run(calls);
  return result instanceof Promise ? result.finally(restore).then(() => calls) : (restore(), calls);
}

test('login reports a relay probe failure as relay-not-ready and logs its real cause', async () => {
  const cause = new TypeError('Failed to fetch');
  const calls = await captureConsole('warn', async () => {
    const f = await setup('PROD', true, {}, new Map(), { expectLoginError: true, console, fetch: async () => { throw cause; } });
    assert.equal(f.loginError, undefined);
    assert.equal(f.state().phase, 'error');
    assert.match(f.state().status, /中繼未就緒/);
  });
  assert.ok(calls.some(args => args.includes(cause)));
});

test('login does not blame the relay when socket creation itself throws', async () => {
  const bug = new TypeError('io is not a constructor');
  const f = await setup('PROD', true, {}, new Map(), { expectLoginError: true, io: () => { throw bug; } });
  assert.equal(f.loginError, bug, 'the original error reaches the caller instead of being swallowed');
  assert.equal(f.state().phase, 'error');
  assert.doesNotMatch(f.state().status, /中繼未就緒/);
  assert.equal(f.state().status, t('m084'));
});

test('user-facing client errors are UserError so the UI can tell them from bugs', async () => {
  const f = await setup('PROD');
  assert.throws(() => f.client.sendChat('x'.repeat(1001)), error => error instanceof errors.UserError);
  assert.throws(() => f.client.createRoom('', 'X', '', false, '', 10, {}), error => error instanceof errors.UserError);
});

test('BCX summon adapter returns null for malformed remote data and does not throw', () => {
  const make = data => ({ player: { ExtensionSettings: { BCX: LZString.compressToBase64(JSON.stringify(data)) } }, room: null, characters: [] });
  const bcxSummon = new Function('LZString', ...errorNames, loadTypeScript('src/network/bcx-summon.ts') + ';return bcxSummon;')(LZString, ...errorValues);
  const rule = (extra = {}) => ({ disabledModules: [], conditions: { rules: { conditions: { alt_forced_summoning: { active: true, requirements: {}, data: { customData: { allowedMembers: [5], summoningText: 'come', summonTime: 10 } }, ...extra } } } } });
  assert.deepEqual(bcxSummon(make(rule())), { members: [5], text: 'come', seconds: 10 });
  const malformed = [
    null, 5, 'text', [], {}, { disabledModules: 'x' }, { disabledModules: [], conditions: null },
    { disabledModules: [], conditions: { rules: null } }, { disabledModules: [], conditions: { rules: { conditions: null } } },
    { disabledModules: [], conditions: { rules: { conditions: { alt_forced_summoning: null } } } },
    rule({ data: null }), rule({ data: {} }), rule({ data: { customData: null } }),
    rule({ requirements: null }), rule({ requirements: 'x' }), rule({ requirements: { room: null, player: null } }),
    rule({ requirements: { room: 'x' } }), rule({ requirements: { roomName: 7 } }), rule({ requirements: { player: 7 } }),
    rule({ requirements: { player: null, orLogic: true } }),
  ];
  for (const data of malformed) assert.doesNotThrow(() => bcxSummon(make(data)), JSON.stringify(data));
  for (const data of malformed.slice(0, 12)) assert.equal(bcxSummon(make(data)), null, JSON.stringify(data));
  const broken = { player: { ExtensionSettings: { BCX: '@@not-base64@@' } }, room: null, characters: [] };
  assert.equal(bcxSummon(broken), null);
});

test('BCX summon adapter surfaces unexpected decoder bugs instead of treating them as invalid data', () => {
  const bug = new TypeError('decoder bug');
  const bcxSummon = new Function('LZString', ...errorNames, loadTypeScript('src/network/bcx-summon.ts') + ';return bcxSummon;')({ decompressFromBase64() { throw bug; } }, ...errorValues);
  assert.throws(() => bcxSummon({ player: { ExtensionSettings: { BCX: 'abc' } }, room: null, characters: [] }), error => error === bug);
  const range = new RangeError('Invalid string length');
  const tolerant = new Function('LZString', ...errorNames, loadTypeScript('src/network/bcx-summon.ts') + ';return bcxSummon;')({ decompressFromBase64() { throw range; } }, ...errorValues);
  captureConsole('warn', () => assert.equal(tolerant({ player: { ExtensionSettings: { BCX: 'abc' } }, room: null, characters: [] }), null));
});
