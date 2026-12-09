import { loadTypeScript } from './load-typescript.mjs';
import LZString from 'lz-string';
import { IDBKeyRange } from 'fake-indexeddb';
import { errorNames, errorValues } from './errors-helper.mjs';
const code = path => loadTypeScript(path);
export const history = new Function('IDBKeyRange', code('src/storage/history.ts') + ';return {HistoryStore,historyBatch,historyOwner,historyPolicy,retained,localDay,exportHistory,privateRows,matchesHistory};')(IDBKeyRange);
export const {decodeFriendNames, contactName} = new Function('LZString', ...errorNames, code('src/profile/friend-names.ts') + ';return {decodeFriendNames,contactName};')(LZString, ...errorValues);
export function sessionClass(window) {
  return new Function('window','localStorage',...errorNames,...Object.keys(history), code('src/storage/history-session.ts') + ';return HistorySession;')(window,window.localStorage,...errorValues,...Object.values(history));
}
