import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {compileCatalogs,packCatalogs} from '../scripts/compile-action-catalogs.mjs';
import {actionKey,tokens,protect,restore} from '../scripts/translate-action-catalogs.mjs';
import {reviewedLabel,reviewedMessage} from '../scripts/refine-action-translations.mjs';
import {renderAction} from './action-helper.mjs';
import {activityLabel} from './activity-helper.mjs';
import {xiaosuCatalog,xiaosuLocales} from '../scripts/xiaosu-catalog.mjs';
import {isReviewedSource} from '../scripts/reviewed-bc-text.mjs';

const catalogs=compileCatalogs();
const languages=['de','fr','ru','uk','zh-cn','zh','ja','ko'];
const bc=Object.assign({},...['actions','messages'].map(category=>JSON.parse(readFileSync(`src/translations/bc/${category}/en.json`,'utf8'))));
const reviewed=JSON.parse(readFileSync('src/translations/reviewed-bc-sources.json','utf8'));
const isReviewed=key=>Object.hasOwn(bc,key) ? isReviewedSource(reviewed,key,bc[key]) : !Object.hasOwn(reviewed,key);
// Full translation coverage applies to reviewed sources. New/changed upstream
// text uses the compiler's English or current upstream translation fallback.
const keys=Object.keys(catalogs.en).filter(actionKey).filter(isReviewed);
const read=locale=>JSON.parse(readFileSync(`src/translations/overrides/${locale}.json`,'utf8'));

test('XiaoSu keeps upstream labels and messages in every provided language',()=>{
  for(const locale of Object.keys(xiaosuLocales)) {
    const upstream=JSON.parse(readFileSync(`src/translations/action/xiaosu/${locale}.json`,'utf8'));
    const compiled={...catalogs.en,...catalogs[locale]};
    assert.equal(Object.keys(upstream).length,200);
    for(const [key,text] of Object.entries(upstream)) assert.equal(compiled[key],text,`${locale}: ${key}`);
    const other=locale==='zh-cn'?'眯眼':locale==='zh'?'瞇眼':upstream['Label-ChatSelf-ItemHead-XSAct_眯眼'];
    assert.equal(activityLabel('XSAct_眯眼','ItemHead',{},true,compiled),other);
    assert.equal(activityLabel('XSAct_甩头发','ItemHood',{},true,compiled),upstream['Label-ChatSelf-ItemHood-XSAct_甩头发']);
  }
});

test('XiaoSu extraction substitutes participants and body parts without retranslating',()=>{
  const source={'测试':'原生名称','测试.Desc.0':'{0}触碰{1}的{2}。','测试.Desc.1':'{0}触碰自己的{2}。',ItemHead:'头部'};
  assert.deepEqual(xiaosuCatalog(['Label-ChatOther-ItemHead-XSAct_测试','ChatOther-ItemHead-XSAct_测试','ChatSelf-ItemHead-XSAct_测试'],source),{
    'Label-ChatOther-ItemHead-XSAct_测试':'原生名称',
    'ChatOther-ItemHead-XSAct_测试':'SourceCharacter触碰TargetCharacter的头部。',
    'ChatSelf-ItemHead-XSAct_测试':'SourceCharacter触碰自己的头部。'
  });
});

test('every supported language explicitly covers reviewed messages and activity labels',()=>{
  assert.ok(Object.keys(catalogs.en).filter(actionKey).length>=2175);
  assert.ok(Object.keys(reviewed).length>=1352);
  for(const locale of languages) {
    const overrides=read(locale);
    const file=`src/translations/action/xiaosu/${locale}.json`;
    const upstream=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{};
    for(const key of keys) {
      // Identical spellings such as French Massage are valid explicit translations.
      assert.ok(Object.hasOwn(catalogs[locale],key)||Object.hasOwn(overrides,key)||Object.hasOwn(upstream,key),`${locale}: ${key}`);
      const value=overrides[key]||catalogs[locale][key]||upstream[key];
      assert.ok(value.trim(),`${locale}: ${key}`);
      assert.doesNotMatch(value,/⟦|⟧|MISSING TEXT|MISSING ACTIVITY|STRING_RETRIEVAL_FAILED/,`${locale}: ${key}`);
    }
  }
});

test('translation drafts preserve overlapping character, item and pronoun placeholders',()=>{
  const original='SourceCharacter TargetCharacter ActivityPlushieAsset ActivityPlushieAssetMine TargetCharacterName PronounPossessive ActivityAsset {0}';
  const protectedText=protect(original);
  assert.equal(restore(protectedText.text,protectedText.names),original);
  assert.throws(()=>restore('⟦99⟧',protectedText.names));
});

test('new translations retain source placeholders from English or the Chinese reference',()=>{
  for(const locale of ['de','fr','ru','uk','zh-cn','ja','ko']) {
    for(const [key,value] of Object.entries(read(locale)).filter(([key])=>actionKey(key))) {
      if(!catalogs.en[key] || !isReviewed(key)) continue;
      // Each language chooses its own pronoun form and may omit it, but must keep
      // every other placeholder and never refer to a person the sources do not.
      const required=list=>JSON.stringify(list.filter(token=>!token.includes('Pronoun')).sort());
      const referent=token=>token.replace(/Pronoun(?:Possessive|Subject|Object|Self)/,'Pronoun');
      const actual=tokens(value);
      const sources=[catalogs.en[key],catalogs.zh[key]].filter(Boolean).map(tokens);
      const allowed=sources.flat().map(referent);
      assert.ok(sources.some(source=>required(source)===required(actual)) && actual.every(token=>allowed.includes(referent(token))),
        `${locale}: ${key}: ${JSON.stringify(actual)}`);
    }
  }
});

test('Japanese and Korean actions contain no residual English except proper names',()=>{
  for(const locale of ['ja','ko']) for(const key of keys) {
    let value=catalogs[locale][key]||catalogs.en[key];
    for(const token of tokens(value))value=value.replaceAll(token,'');
    value=value.replaceAll('GGTS','');
    assert.doesNotMatch(value,/[A-Za-z]{3}/,`${locale}: ${key}`);
  }
});

test('reviewed labels distinguish affection, pets, body parts and source of an action',()=>{
  assert.equal(reviewedLabel('Nuzzle','ja'),'すり寄る');
  assert.equal(reviewedLabel('Pet','ko'),'쓰다듬기');
  assert.equal(reviewedLabel('Squint','ko'),'눈 가늘게 뜨기');
  assert.equal(reviewedLabel('Bite Arm','ja'),'腕を噛む');
  assert.equal(reviewedMessage("SourceCharacter bites TargetCharacter's arm.",'ja'),'SourceCharacterはTargetCharacterの腕を噛みます。');
});

test('packed language changes translate both buttons and incoming plugin messages',()=>{
  const packed=packCatalogs(catalogs), baseKeys=Object.keys(packed.en);
  const key='ChatOther-ItemHead-LSCG_Nuzzle';
  const dictionary=[{Tag:'SourceCharacter',Text:'Alice'},{Tag:'TargetCharacter',Text:'Bob'},{Tag:`MISSING TEXT IN "ActivityDictionary.csv": ${key}`,Text:'English fallback'}];
  for(const locale of languages) {
    const catalog={...packed.en,...Object.fromEntries(packed[locale].map(([key,value])=>[typeof key==='number'?baseKeys[key]:key,value]))};
    const label=activityLabel('LSCG_Nuzzle','ItemHead',{},false,catalog);
    const message=renderAction(key,'Activity',dictionary,catalog);
    assert.notEqual(label,'Nuzzle',locale);
    assert.notEqual(message,'English fallback',locale);
    assert.match(message,/Alice/);assert.match(message,/Bob/);
    assert.doesNotMatch(message,/SourceCharacter|TargetCharacter/);
  }
});
