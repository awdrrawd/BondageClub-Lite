import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import LZString from 'lz-string';
import { IDBFactory } from 'fake-indexeddb';
import { loadTypeScript } from './load-typescript.mjs';
import { errors, errorNames, errorValues } from './errors-helper.mjs';
import { t, setLocale } from './i18n-helper.mjs';
import { history, sessionClass } from './history-helper.mjs';

const { UserError, userMessage, isDataError, storageFailure, readStoredJson } = errors;

/** Capture console output without printing it, restoring even when the body throws. */
function capture(method, run) {
  const original = console[method], calls = [];
  console[method] = (...args) => { calls.push(args); };
  try { run(); } finally { console[method] = original; }
  return calls;
}
const named = (name, message = name) => Object.assign(new Error(message), { name });

test('userMessage shows UserError text but hides and logs every other error', () => {
  const calls = capture('error', () => {
    assert.equal(userMessage(new UserError('please wait'), 'fallback', 'scope'), 'please wait');
    const bug = new TypeError("Cannot read properties of undefined (reading 'x')");
    assert.equal(userMessage(bug, 'fallback', 'scope'), 'fallback');
    assert.equal(userMessage('plain string', 'fallback', 'scope'), 'fallback');
  });
  assert.equal(calls.length, 2, 'only unexpected errors are logged');
  assert.match(calls[0][0], /^\[BCLite\] scope failed unexpectedly/);
  assert.ok(calls[0][1] instanceof TypeError);
});

test('UserError keeps its cause and is still an Error', () => {
  const cause = new Error('root');
  const error = new UserError('visible', { cause });
  assert.ok(error instanceof Error);
  assert.equal(error.name, 'UserError');
  assert.equal(error.cause, cause);
});

test('storage failures are classified by name, and programming errors are not blamed on storage', () => {
  assert.equal(storageFailure(named('QuotaExceededError')), 'quota');
  assert.equal(storageFailure(named('SecurityError')), 'denied');
  assert.equal(storageFailure(named('NotAllowedError')), 'denied');
  assert.equal(storageFailure(new TypeError('x')), 'bug');
  assert.equal(storageFailure(new RangeError('x')), 'bug');
  assert.equal(storageFailure(named('UnknownError')), 'other');
  assert.equal(storageFailure(undefined), 'other');
  assert.equal(storageFailure(null), 'other');
  assert.equal(isDataError(new SyntaxError('x')), true);
  assert.equal(isDataError(new RangeError('x')), true);
  assert.equal(isDataError(new TypeError('x')), false);
});

test('readStoredJson distinguishes missing, unavailable and corrupted values', () => {
  const window = new Window(), storage = window.localStorage;
  assert.deepEqual(capture('warn', () => assert.equal(readStoredJson(storage, 'absent'), undefined)), []);
  storage.setItem('ok', '{"a":1}');
  assert.deepEqual(readStoredJson(storage, 'ok'), { a: 1 });
  storage.setItem('stored-null', 'null');
  assert.equal(readStoredJson(storage, 'stored-null'), null);
  storage.setItem('bad', '{not json');
  const calls = capture('warn', () => assert.equal(readStoredJson(storage, 'bad'), undefined));
  assert.equal(storage.getItem('bad'), null, 'a corrupted key is cleared');
  assert.equal(calls.length, 1);
  assert.ok(calls[0][1] instanceof SyntaxError);
  const blocked = { getItem() { throw named('SecurityError'); }, removeItem() { throw new Error('unreachable'); } };
  assert.deepEqual(capture('warn', () => assert.equal(readStoredJson(blocked, 'any'), undefined)), [], 'unavailable storage is silent');
  const stubborn = { getItem: () => '{bad', removeItem() { throw named('SecurityError'); } };
  capture('warn', () => assert.equal(readStoredJson(stubborn, 'any'), undefined));
});

function profileModule(path, exportName, extra = {}) {
  const lz = extra.LZString ?? LZString;
  return new Function('LZString', 't', ...errorNames, loadTypeScript(path) + `;return ${exportName};`)(lz, t, ...errorValues);
}

test('BIO decoding reports unexpected decoder bugs loudly but keeps the profile usable', () => {
  setLocale('zh');
  const value = '\u256c' + 'x'.repeat(20);
  const bug = new TypeError('decoder bug'), tooBig = new RangeError('Invalid string length');
  const failing = error => profileModule('src/profile/biography.ts', 'decodeBiography', { LZString: { decompressFromUTF16() { throw error; } } });
  const errors1 = capture('error', () => assert.equal(failing(bug)(value), t('m244')));
  assert.equal(errors1.length, 1);
  assert.equal(errors1[0][1], bug);
  const errors2 = capture('error', () => {
    const warns = capture('warn', () => assert.equal(failing(tooBig)(value), t('m244')));
    assert.equal(warns.length, 1, 'an oversized payload is an expected data error');
  });
  assert.deepEqual(errors2, []);
});

test('friend name decoding only treats data errors as damage', () => {
  const make = lz => new Function('LZString', ...errorNames, loadTypeScript('src/profile/friend-names.ts') + ';return decodeFriendNames;')(lz, ...errorValues);
  const bug = new TypeError('decoder bug');
  const errorCalls = capture('error', () => assert.deepEqual(make({ decompressFromUTF16() { throw bug; } })('abc'), {}));
  assert.equal(errorCalls.length, 1);
  assert.equal(errorCalls[0][1], bug);
  const warnCalls = capture('warn', () => assert.deepEqual(make(LZString)(LZString.compressToUTF16('{broken')), {}));
  assert.equal(warnCalls.length, 1);
  const good = LZString.compressToUTF16(JSON.stringify([[5, 'Alice']]));
  assert.deepEqual(make(LZString)(good), { 5: 'Alice' });
});

test('history session hands the real error to the failure callback so the UI can classify it', async () => {
  const window = new Window(), Session = sessionClass(window), failures = [];
  const quota = named('QuotaExceededError', 'full');
  const empty = async () => ({ messages: [], contacts: [] });
  const store = { prune: async () => {}, read: empty, initial: empty, write: async () => { throw quota; } };
  const session = new Session(store, () => {}, error => failures.push(error));
  const state = { player: { MemberNumber: 1, Name: 'Me', Environment: 'PROD' }, characters: [], friends: [], room: { Name: 'Room' }, messages: [{ id: 'a', sender: 2, senderName: 'Other', text: 'hi', type: 'Chat', time: new Date() }], whispers: [], beeps: [] };
  const warnings = [];
  const original = console.warn; console.warn = (...args) => warnings.push(args);
  try { session.observe(state); await session.flush(); } finally { console.warn = original; }
  assert.ok(failures.length > 0);
  assert.equal(failures[0], quota);
  assert.equal(storageFailure(failures[0]), 'quota');
  assert.ok(warnings.some(args => args.includes(quota)), 'the underlying error is still logged');
  await window.happyDOM.close();
});

test('a corrupted history policy falls back to defaults and is cleared once', async () => {
  const window = new Window(), Session = sessionClass(window);
  window.localStorage.setItem('bc-lite-history-policy-v1', '{bad');
  let session;
  const warns = capture('warn', () => { session = new Session(null, () => {}, () => {}); });
  assert.equal(warns.length, 1);
  assert.equal(window.localStorage.getItem('bc-lite-history-policy-v1'), null);
  assert.equal(session.policy.roomDays, 7);
  await window.happyDOM.close();
});

test('stored sound preferences tolerate null, corruption and unavailable storage', () => {
  const make = storage => new Function('window', 'localStorage', ...errorNames, loadTypeScript('src/platform/message-sounds.ts') + ';return MessageSounds;')({}, storage, ...errorValues);
  const window = new Window();
  window.localStorage.setItem('bc-lite-sounds-v1', 'null');
  const Sounds = make(window.localStorage);
  assert.deepEqual({ ...new Sounds().enabled }, { beep: false, whisper: false, mention: false });
  window.localStorage.setItem('bc-lite-sounds-v1', '{"beep":true,"whisper":1}');
  assert.deepEqual({ ...new Sounds().enabled }, { beep: true, whisper: false, mention: false });
  window.localStorage.setItem('bc-lite-sounds-v1', '[[[');
  capture('warn', () => assert.deepEqual({ ...new Sounds().enabled }, { beep: false, whisper: false, mention: false }));
  assert.equal(window.localStorage.getItem('bc-lite-sounds-v1'), null);
  const Blocked = make({ getItem() { throw named('SecurityError'); } });
  assert.equal(new Blocked().enabled.beep, false);
});
