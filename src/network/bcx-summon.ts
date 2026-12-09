import LZString from 'lz-string';
import type { ClientSnapshot } from '../shared/types';
import { isDataError } from '../shared/errors';

type Loose = Record<string, any>;
const isRecord = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Only an unreadable payload counts as "invalid data"; anything else is a bug and must surface. */
function readBcxData(raw: string): unknown {
  try { return JSON.parse(LZString.decompressFromBase64(raw) || 'null'); }
  catch (error) {
    if (!isDataError(error)) throw error;
    console.warn('[BCLite] BCX settings could not be decoded', error);
    return null;
  }
}

/** Read-only BCX storage adapter; unsupported conditional rules fail closed. */
export function bcxSummon(state: Readonly<ClientSnapshot>): { members: number[]; text: string; seconds: number } | null {
  const raw = state.player?.ExtensionSettings?.BCX;
  if (typeof raw !== 'string' || raw.length > 2000000) return null;
  const data = readBcxData(raw);
  // Remote data: every level is checked by shape, so malformed settings return null without a catch-all.
  if (!isRecord(data) || !Array.isArray(data.disabledModules) || data.disabledModules.includes(4)) return null;
  const category = isRecord(data.conditions) ? data.conditions.rules : undefined;
  const rule = isRecord(category) && isRecord(category.conditions) ? category.conditions.alt_forced_summoning : undefined;
  if (!isRecord(category) || !isRecord(rule) || rule.active !== true || !isRecord(rule.data) || rule.data.enforce === false || (rule.timer !== undefined && (!Number.isFinite(rule.timer) || rule.timer <= Date.now()))) return null;
  const requirements = rule.requirements ?? category.requirements;
  if (!isRecord(requirements) || Object.keys(requirements).some(key => !['room','roomName','player','orLogic'].includes(key))) return null;
  const checks: boolean[] = [];
  if (requirements.room) {
    if (!isRecord(requirements.room) || !['public','private'].includes(requirements.room.type)) return null;
    const room = state.room;
    if (room && !Array.isArray(room.Visibility)) return null;
    const privateRoom = !!room && !room.Visibility?.includes('All');
    const match = !!room && (requirements.room.type === 'private' ? privateRoom : !privateRoom);
    checks.push(requirements.room.inverted ? !match : match);
  }
  if (requirements.roomName) {
    if (!isRecord(requirements.roomName) || typeof requirements.roomName.name !== 'string') return null;
    const match = state.room?.Name.toLowerCase() === requirements.roomName.name.toLowerCase();
    checks.push(requirements.roomName.inverted ? !match : match);
  }
  if (requirements.player) {
    if (!isRecord(requirements.player)) return null;
    const match = !!state.room && state.characters.some(c => c.MemberNumber === requirements.player.memberNumber);
    checks.push(requirements.player.inverted ? !match : match);
  }
  if (checks.length && !(requirements.orLogic ? checks.some(Boolean) : checks.every(Boolean))) return null;
  const custom = rule.data.customData;
  if (!isRecord(custom) || !Array.isArray(custom.allowedMembers) || custom.allowedMembers.some((id: unknown) => !Number.isSafeInteger(id) || Number(id) <= 0) || typeof custom.summoningText !== 'string' || !custom.summoningText.trim() || !Number.isFinite(custom.summonTime) || custom.summonTime < 0 || custom.summonTime > 3600) return null;
  return {members:custom.allowedMembers,text:custom.summoningText.trim(),seconds:custom.summonTime};
}
