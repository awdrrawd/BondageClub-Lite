import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseExpression } from '@babel/parser';
import { activityInventoryReason, activityReason, activityAssets, createActivityContext, definitions } from './native-helper.mjs';
import { readPrerequisite, expandActivityTemplate } from '../scripts/activity-prerequisites.mjs';

const character = MemberNumber => ({ MemberNumber, Appearance: [], ArousalSettings: { Active:'NoMeter', Activity:'z'.repeat(100), Zone:'f'.repeat(30) } });
const item = (Group, Name, Property) => ({ Group, Name, ...(Property ? { Property } : {}) });
const rules = JSON.parse(readFileSync('src/action/extension-rules.json', 'utf8'));

test('template-generated poke buttons include their text and inherited hand requirements', () => {
  const catalog = JSON.parse(readFileSync('src/translations/action/echo/en.json', 'utf8'));
  const entries = JSON.parse(readFileSync('src/action/extension-data.json', 'utf8'));
  for (const mode of ['Other', 'Self']) {
    const key = `Chat${mode}-ItemButt-戳臀部`;
    assert.equal(catalog[key], 'SourceCharacter pokes DestinationCharacter Butt with the tip of finger.');
    assert.ok(entries.some(entry => entry.source === 'echo' && entry.key === key));
  }
  const a=character(1), b=character(2);
  assert.equal(activityInventoryReason(a,b,'ItemButt',rules['echo:戳臀部']),null);
  a.Appearance=[item('ItemHands','PawMittens')];
  assert.equal(activityInventoryReason(a,b,'ItemButt',rules['echo:戳臀部']),'native.blocked');
});

test('tail caress admits both relationship variants but still requires the target tail and free hands', () => {
  const a=character(1), b=character(2), prereqs=rules['echo:轻抚尾巴'];
  assert.equal(activityInventoryReason(a,b,'ItemButt',prereqs),'native.blocked');
  b.Appearance=[item('TailStraps','TailStrap')];
  for (const related of [false,true]) {
    a.Lovership=related ? [{MemberNumber:2}] : [];
    b.Lovership=related ? [{MemberNumber:1}] : [];
    assert.equal(activityInventoryReason(a,b,'ItemButt',prereqs),null);
  }
  a.Appearance=[item('ItemHands','PawMittens')];
  assert.equal(activityInventoryReason(a,b,'ItemButt',prereqs),'native.blocked');
});

test('LSCG added pinch targets preserve its butt exception and cheek access without changing native targets', () => {
  const a=character(1),b=character(2),prereqs=rules['lscg:LSCG_Pinch'];
  assert.ok(prereqs.includes('TargetCanBePinched'));
  b.Appearance=[item('ItemDevices','Custom',{Block:['ItemButt','ItemMouth','ItemMouth2','ItemMouth3']})];
  assert.equal(activityInventoryReason(a,b,'ItemButt',prereqs),null);
  assert.equal(activityInventoryReason(a,b,'ItemMouth',prereqs),'native.blocked');
  assert.equal(activityInventoryReason(a,b,'ItemEars',prereqs),'native.unsupported');
  assert.ok(!definitions.activities.find(activity => activity.name === 'Pinch').target.includes('ItemButt'));
  a.Appearance=[item('ItemHands','PawMittens')];
  assert.equal(activityInventoryReason(a,b,'ItemButt',prereqs),'native.blocked');
});

test('declarative relationships use both lovers and the correct ownership direction', () => {
  const a=character(1),b=character(2);
  const check = name => activityInventoryReason(a,b,'ItemButt',[readPrerequisite(parseExpression(`Prereqs.Relation.${name}()`))]);
  a.Lovership=[{MemberNumber:2}];
  assert.equal(check('Lover'),'native.blocked');
  b.Lovership=[{MemberNumber:1}];
  assert.equal(check('Lover'),null);
  b.Ownership={MemberNumber:1,Stage:0};
  assert.equal(check('ActingOwnActed'),null);
  assert.equal(check('ActedOwnActing'),'native.blocked');
});

test('mirrored activity zones accept any unblocked member, preserving a full block', () => {
  const a=character(1), b=character(2);
  b.Appearance=[item('ItemHood','Custom',{Block:['ItemMouth']})];
  assert.equal(activityInventoryReason(a,b,'ItemMouth',['ZoneAccessible']),null);
  b.Appearance[0].Property.Block.push('ItemMouth2','ItemMouth3');
  assert.equal(activityInventoryReason(a,b,'ItemMouth',['ZoneAccessible']),'native.blocked');
  b.Appearance[0].Property.AllowActivityOn=['ItemMouth2'];
  assert.equal(activityInventoryReason(a,b,'ItemMouth',['ZoneAccessible']),null);
  assert.equal(activityInventoryReason(b,a,'ItemMouth',['TargetZoneAccessible']),null);
});

test('forced and permitted active poses select the target correctly', () => {
  const a=character(1), b=character(2);
  b.Appearance=[item('ItemLegs','FrogtieStraps')];
  b.ActivePose=['BaseLower'];
  assert.equal(activityInventoryReason(a,b,'ItemHead',['TargetKneeling']),null);
  assert.equal(activityInventoryReason(b,a,'ItemHead',['TargetKneeling']),'native.blocked');
  b.Appearance=[];
  assert.equal(activityInventoryReason(a,b,'ItemHead',['TargetKneeling']),'native.blocked');
  b.Appearance=[item('ItemLegs','Custom',{SetPose:['Kneel'],AllowActivePose:['BaseLower']})];
  assert.equal(activityInventoryReason(a,b,'ItemHead',['TargetKneeling']),'native.blocked');
});

test('native butt access is independent of an otherwise blocked crotch; plugin access differs from bare skin', () => {
  const a=character(1), b=character(2);
  b.Appearance=[item('ClothOuter','Custom',{Block:['ItemPelvis']}),item('ItemButt','Custom',{Effect:['IsPlugged']})];
  assert.equal(activityInventoryReason(a,b,'ItemButt',['ZoneNaked']),'native.blocked');
  assert.equal(activityInventoryReason(a,b,'ItemButt',['Luzi_ActedZoneNaked']),null);
  b.Appearance.pop();
  assert.equal(activityInventoryReason(a,b,'ItemButt',['ZoneNaked']),null);
  assert.equal(activityInventoryReason(a,b,'ItemVulva',['ZoneNaked']),'native.blocked');
});

test('native fist prerequisites do not accidentally require the acting character anatomy', () => {
  const a=character(1), b=character(2);
  a.Appearance=[item('Pussy','Penis')]; b.Appearance=[item('Pussy','Pussy1')];
  assert.equal(activityReason(a,b,'ItemVulva','MasturbateFist',{}),null);
  assert.equal(activityReason(b,a,'ItemVulva','MasturbateFist',{}),'native.blocked');
});

test('all eligible worn tools are retained and target tool activities use the other wearer', () => {
  const a=character(1), b=character(2);
  a.Appearance=[item('HandAccessoryLeft','Fingernails'),item('HandAccessoryRight','Claws')];
  assert.equal(activityAssets(a,b,'Scratch').length,2);
  assert.equal(activityAssets(b,a,'Scratch').length,0);
  assert.equal(activityAssets(b,a,'Custom',['TargetNeeds-Scratch']).length,2);
  a.Appearance.push(item('ItemArms','Custom',{Block:['HandAccessoryLeft']}));
  assert.deepEqual(activityAssets(a,b,'Scratch').map(a=>a.AssetName),['Claws']);
  a.Appearance=[item('ItemHandheld','Custom',{AllowActivity:['Scratch'],Effect:['UseRemote']})];
  assert.equal(activityAssets(a,b,'Scratch').length,0);
});

test('item combinations are decoded without executing callbacks and unknown operands are not inverted into permission', () => {
  const rule=readPrerequisite(parseExpression('Prereqs.and(Prereqs.Acting.GroupIs("ItemHandheld", "Sword"), Prereqs.not(Prereqs.Acted.GroupEmpty("ItemHands")))'));
  const a=character(1), b=character(2);
  a.Appearance=[item('ItemHandheld','Sword')]; b.Appearance=[item('ItemHands','PawMittens')];
  assert.equal(activityInventoryReason(a,b,'ItemHands',[rule]),null);
  assert.equal(activityInventoryReason(b,a,'ItemHands',[rule]),'native.blocked');
  assert.equal(activityInventoryReason(a,b,'ItemHands',[{not:'UnsupportedPluginPrerequisite'}]),'native.unsupported');
  assert.equal(activityInventoryReason(a,b,'ItemHands',[{any:[rule,'UnsupportedPluginPrerequisite']}]),null);
});

test('template extraction retains inherited prerequisites and shipped poke rules require usable hands', () => {
  const ast=expandActivityTemplate(parseExpression('({activity:{...a, Prerequisite:[...(a.Prerequisite ?? []), "UseHands"]}})'),{a:parseExpression('({Name:"test",Target:["ItemHands"],Prerequisite:["UseArms"]})')});
  const activity=ast.properties[0].value;
  assert.deepEqual(activity.properties.find(p=>p.key.name==='Prerequisite').value.elements.map(n=>n.value),['UseArms','UseHands']);
  assert.deepEqual(rules['echo:戳脸'],['UseHands','UseArms']);
  const a=character(1),b=character(2);
  assert.equal(activityInventoryReason(a,b,'ItemMouth',rules['echo:戳脸']),null);
  a.Appearance=[item('ItemArms','Custom',{Effect:['Block']})];
  assert.equal(activityInventoryReason(a,b,'ItemMouth',rules['echo:戳脸']),'native.blocked');
});

test('plugin weapons, fish tails and high five inspect the right wearer and item variant', () => {
  const a=character(1), b=character(2);
  a.Appearance=[item('ItemHandheld','武器组合',{TypeRecord:{t:1,s:1}}),item('动物身体_Luzi','鱼鱼尾')];
  for(const rule of ['Luzi_HasSword','Luzi_Has鱼鱼尾']) {
    assert.equal(activityInventoryReason(a,b,'ItemHands',[rule]),null);
    assert.equal(activityInventoryReason(b,a,'ItemHands',[rule]),'native.blocked');
  }
  a.Appearance[0].Property.TypeRecord.s=0;
  assert.equal(activityInventoryReason(a,b,'ItemHands',['Luzi_HasSword']),'native.blocked');
  assert.equal(activityInventoryReason(a,b,'ItemHands',['CanHighFive']),null);
  b.Appearance=[item('ItemHands','PawMittens')];
  assert.equal(activityInventoryReason(a,b,'ItemHands',['CanHighFive']),'native.blocked');
});

test('native catalog has no unsupported prerequisites for valid character pairs', () => {
  const a=character(1), b=character(2);
  a.Appearance=b.Appearance=[item('BodyUpper','Normal')];
  for(const activity of definitions.activities) for(const group of activity.target) {
    assert.notEqual(activityReason(a,b,group,activity.name,{}),'native.unsupported',`${activity.name}/${group}`);
  }
});

test('full and minimized Appearance enforce default-type permissions identically and preserve input',()=>{
  const a=character(1), b=character(2);
  b.BlockItems={ItemMouth:{DuctTape:['typed0']}};
  for(const Property of [undefined,{TypeRecord:{typed:0},Effect:['GagVeryLight']}]) {
    a.Appearance=[item('ItemMouth','DuctTape',Property)];
    const before=JSON.stringify(a);
    const context=createActivityContext(a,b);
    assert.equal(context.assets('ChewItem')[0].reason,'native.permission');
    assert.equal(context.checkInventory('ItemMouth',['Needs-ChewItem']),'native.blocked');
    assert.equal(JSON.stringify(a),before);
  }
});

test('shared ownership checks match online trial ownership without requiring full collaring',()=>{
  const a=character(1),b=character(2);
  a.Ownership={MemberNumber:99,Stage:0}; b.Ownership={MemberNumber:99,Stage:0};
  assert.equal(activityInventoryReason(a,b,'ItemArms',['Sisters']),null);
  b.Ownership.MemberNumber=100;
  assert.equal(activityInventoryReason(a,b,'ItemArms',['Sisters']),'native.blocked');
});

test('R135 BlockedItemTarget is extracted from BC and drives tool selection', () => {
  const target = name => definitions.activities.find(activity => activity.name === name)?.blockedItemTarget;
  assert.equal(target('SpankItem'), 'outerStrict');
  assert.equal(target('MoanGag'), 'inner');
  assert.equal(target('GagKiss'), 'outerFuzzy');
  assert.equal(target('SqueezeItem'), 'innerStrict');
  assert.equal(target('Whisper'), undefined);
});

test('R135 outerStrict drops a tool covered by another worn item but lets AllowActivityOn lift the cover', () => {
  const a = character(1), b = character(2);
  const tool = item('ItemHandheld', 'Custom', { AllowActivity: ['SpankItem'] });
  const names = () => createActivityContext(a, b).assets('SpankItem').filter(candidate => !candidate.reason).map(candidate => candidate.asset.GroupName);
  a.Appearance = [tool, item('ItemArms', 'Custom', { AllowActivity: ['SpankItem'], Block: ['ItemHandheld'] })];
  assert.deepEqual(names(), ['ItemArms']);
  // The default for an activity without BlockedItemTarget is outerStrict as well.
  assert.deepEqual(createActivityContext(a, b).assets('NoSuchActivity', ['Needs-SpankItem']).map(candidate => candidate.asset.GroupName), ['ItemArms']);
  a.Appearance = [tool, item('ItemArms', 'Custom', { Block: ['ItemHandheld'], AllowActivityOn: ['ItemHandheld'] })];
  assert.deepEqual(names(), ['ItemHandheld']);
  a.Appearance = [tool];
  assert.deepEqual(names(), ['ItemHandheld']);
});

test('R135 inner picks the innermost gag even when an outer item blocks it', () => {
  const a = character(1), b = character(2);
  a.Appearance = [item('ItemMouth', 'Custom', { Effect: ['GagNormal'] }), item('ItemMouth2', 'Custom', { Effect: ['GagLight'], Block: ['ItemMouth'] })];
  const groups = () => createActivityContext(a, b).assets('MoanGag').filter(candidate => !candidate.reason).map(candidate => candidate.asset.GroupName);
  assert.deepEqual(groups(), ['ItemMouth']);
  assert.equal(createActivityContext(a, b).checkInventory('ItemMouth', ['Needs-GagItem'], 'BC', 'inner'), null);
  assert.equal(createActivityContext(a, b).checkInventory('ItemMouth', ['Needs-GagItem'], 'BC', 'outerStrict'), null);
});

test('R135 outerFuzzy expands to the outer item that covers the gag', () => {
  const a = character(1), b = character(2);
  a.Appearance = [item('ItemMouth', 'Custom', { Effect: ['GagNormal'], AllowActivity: ['GagItem'] }), item('ItemHead', 'Custom', { Block: ['ItemMouth'] })];
  const groups = createActivityContext(a, b).assets('GagKiss', ['Needs-GagItem']).map(candidate => candidate.asset.GroupName);
  assert.ok(groups.includes('ItemHead') && !groups.includes('ItemMouth'), groups.join());
});

test('R135 Enclose has priority over AllowActivityOn and hides every other tool', () => {
  const a = character(1);
  a.Appearance = [item('ItemHandheld', 'Custom', { AllowActivity: ['SpankItem'] }), item('ItemDevices', 'Custom', { Effect: ['Enclose'], AllowActivityOn: ['ItemHandheld'] })];
  assert.deepEqual(createActivityContext(a, a).assets('SpankItem'), []);
});
