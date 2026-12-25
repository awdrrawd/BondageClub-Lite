import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fetchBcText, textSources } from '../scripts/fetch-bc-text.mjs';
import { bcTextLocales } from '../scripts/bc-text-locales.mjs';
import { parseBcTranslations, bcTranslation } from '../scripts/bc-text-format.mjs';

// 依主機名稱判斷 mock 請求，不用子字串比對（CodeQL js/incomplete-url-substring-sanitization）。
const isGitHubApi = url => new URL(url).hostname === 'api.github.com';

test('translation parsing never treats a translated value as a source key', () => {
  const dictionary = parseBcTranslations('First\nSecond\nThird\n第四\n');
  assert.equal(dictionary.has('Second'), false);
  assert.equal(bcTranslation(dictionary, 'First', 'English'), 'Second');
  assert.equal(bcTranslation(new Map([['English', '舊譯文']]), 'First', 'English'), '舊譯文');
});

test('R133 identifier translations are extracted for every locale while asset names stay English-based', () => {
  const root = mkdtempSync(join(tmpdir(), 'bc-r133-text-'));
  const write = (path, text) => { const file = join(root, path); mkdirSync(dirname(file), {recursive:true}); writeFileSync(file, text); };
  try {
    for (const source of textSources) {
      const assets = source === 'Assets/Female3DCG';
      write(`upstream/${source}.csv`, assets ? 'ItemArms,,Arms\n' : 'ActionFresh,SourceCharacter smiles.\nActionInvalid,SourceCharacter touches ActivityAsset.\n');
      for (const [locale, suffix] of Object.entries(bcTextLocales)) {
        write(`upstream/${source}_${suffix}.txt`, assets ? `Arms\n${locale} arms\n` : `ActionFresh\nSourceCharacter ${locale} fresh\nActionInvalid\nSourceCharacter missing item\n`);
      }
    }
    const result = spawnSync(process.execPath, [resolve('scripts/build-text-catalog.mjs'), join(root, 'upstream')], {cwd:root, encoding:'utf8'});
    assert.equal(result.status, 0, result.stderr);
    for (const locale of Object.keys(bcTextLocales)) {
      const read = category => JSON.parse(readFileSync(join(root, `src/translations/bc/${category}/${locale}.json`), 'utf8'));
      assert.equal(read('actions').ActionFresh, `SourceCharacter ${locale} fresh`);
      assert.equal(read('actions').ActionInvalid, undefined);
      assert.equal(read('groups')['Group.ItemArms'], `${locale} arms`);
    }
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    rmSync(root, {recursive:true, force:true});
  }
});

test('mirror sync falls back to legacy asset paths and saves canonical paths', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bc-legacy-text-'));
  const calls = [];
  try {
    await fetchBcText(root, async url => {
      calls.push(url);
      if (isGitHubApi(url)) return Response.json({sha:'b'.repeat(40)});
      if (/\/Assets\/(AssetStrings|Female3DCG)\.csv$/.test(url)) return new Response('', {status:404});
      return new Response('Key,Text\n');
    });
    assert.equal(readFileSync(join(root, 'Assets/AssetStrings.csv'), 'utf8'), 'Key,Text\n');
    assert.ok(calls.some(url => url.endsWith('/Assets/Female3DCG/AssetStrings_CN.txt')));
    assert.ok(calls.some(url => url.endsWith('/Assets/Female3DCG/Female3DCG_TW.txt')));
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    rmSync(root, {recursive:true, force:true});
  }
});

test('mirror sync pins text downloads, tolerates missing translations and rejects stale directories', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bc-text-test-'));
  const calls = [], sha = 'a'.repeat(40);
  try {
    await fetchBcText(root, async url => {
      calls.push(url);
      if (isGitHubApi(url)) return Response.json({sha});
      assert.ok(url.includes(`/${sha}/`));
      assert.match(url, /(?:\.csv|_(?:CN|TW|RU|DE|FR|UA|JP|KR)\.txt)$/);
      return url.endsWith('.csv') ? new Response('Key,Text\n') : new Response('', {status:404});
    });
    assert.equal(calls.length, 1 + textSources.length * (1 + Object.keys(bcTextLocales).length));
    for (const source of textSources) for (const suffix of Object.values(bcTextLocales)) assert.ok(calls.some(url => url.endsWith(`${source}_${suffix}.txt`)));
    assert.match(readFileSync(join(root,'PR.md'),'utf8'), new RegExp(sha));
    await assert.rejects(fetchBcText(root), /empty/);
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    rmSync(root, {recursive:true,force:true});
  }
});

test('extractor preserves missing locales without retaining stale sources or overriding fresh translations', () => {
  const root=mkdtempSync(join(tmpdir(),'bc-text-preserve-'));
  const write=(path,text)=>{const file=join(root,path);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,text);};
  try {
    for(const source of textSources) write(`upstream/${source}.csv`,source.endsWith('/Female3DCG')?'ItemArms,,Arms\n':'');
    write('upstream/Screens/Interface.csv','ActionKeep,SourceCharacter waves.\nActionFresh,SourceCharacter smiles.\nActionChanged,SourceCharacter nods now.\n');
    write('upstream/Screens/Interface_DE.txt','SourceCharacter smiles.\nSourceCharacter lächelt neu.\n');
    const previous={ActionKeep:'SourceCharacter waves.',ActionFresh:'SourceCharacter smiles.',ActionChanged:'SourceCharacter nods.',ActionRemoved:'Removed'};
    write('src/translations/bc/actions/en.json',JSON.stringify(previous));
    for(const locale of Object.keys(bcTextLocales)) write(`src/translations/bc/actions/${locale}.json`,JSON.stringify({ActionKeep:`${locale} SourceCharacter retained`,ActionFresh:`${locale} SourceCharacter old`,ActionChanged:'stale',ActionRemoved:'stale'}));
    const result=spawnSync(process.execPath,[resolve('scripts/build-text-catalog.mjs'),join(root,'upstream')],{cwd:root,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    for(const locale of Object.keys(bcTextLocales)) {
      const dictionary=JSON.parse(readFileSync(join(root,`src/translations/bc/actions/${locale}.json`),'utf8'));
      assert.equal(dictionary.ActionKeep,`${locale} SourceCharacter retained`);
      assert.equal(dictionary.ActionFresh,locale==='de'?'SourceCharacter lächelt neu.':`${locale} SourceCharacter old`);
      assert.equal(dictionary.ActionChanged,undefined);
      assert.equal(dictionary.ActionRemoved,undefined);
    }
  } finally {
    assert.equal(dirname(resolve(root)),resolve(tmpdir()));
    rmSync(root,{recursive:true,force:true});
  }
});

test('extractor keeps Traditional Chinese that omits or re-forms pronouns instead of using the CN fallback', () => {
  const root=mkdtempSync(join(tmpdir(),'bc-text-pronoun-'));
  const write=(path,text)=>{const file=join(root,path);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,text);};
  try {
    for(const source of textSources) write(`upstream/${source}.csv`,source.endsWith('/Female3DCG')?'ItemArms,,Arms\n':'');
    const english='SourceCharacter kicks TargetCharacter on TargetPronounPossessive foot.';
    const missingActor='SourceCharacter waves at TargetCharacter.';
    const selfAction='SourceCharacter licks PronounSelf.';
    write('upstream/Screens/Interface.csv',`ActionKick,${english}\nActionWave,${missingActor}\nActionLick,${selfAction}\n`);
    write('upstream/Screens/Interface_TW.txt',`${english}\nSourceCharacter踢了TargetCharacter的腳。\n${missingActor}\nSourceCharacter揮手。\n${selfAction}\nSourceCharacter舔PronounObject自己。\n`);
    write('upstream/Screens/Interface_CN.txt',`${english}\nSourceCharacter踢了TargetCharacter的TargetPronounPossessive脚。\n${missingActor}\nSourceCharacter向TargetCharacter挥手。\n`);
    const result=spawnSync(process.execPath,[resolve('scripts/build-text-catalog.mjs'),join(root,'upstream')],{cwd:root,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    const zh=JSON.parse(readFileSync(join(root,'src/translations/bc/actions/zh.json'),'utf8'));
    assert.equal(zh.ActionKick,'SourceCharacter踢了TargetCharacter的腳。');
    assert.equal(zh.ActionLick,'SourceCharacter舔PronounObject自己。');
    assert.equal(zh.ActionWave,'SourceCharacter向TargetCharacter挥手。');
  } finally {
    assert.equal(dirname(resolve(root)),resolve(tmpdir()));
    rmSync(root,{recursive:true,force:true});
  }
});

test('mirror sync rejects invalid commits before downloading files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bc-text-test-'));
  try {
    await assert.rejects(fetchBcText(root, async () => Response.json({sha:'branch-name'})), /Invalid mirror commit/);
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    rmSync(root, {recursive:true,force:true});
  }
});
