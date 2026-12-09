/**
 * 錯誤分類：只有 UserError 的訊息可以直接給玩家看，
 * 其他錯誤（TypeError、程式 bug、瀏覽器例外）一律記錄並顯示通用文案。
 */
export class UserError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UserError";
  }
}

/** 預期的使用者錯誤回傳其訊息；其餘記錄後回傳 fallback，不洩漏技術訊息。 */
export function userMessage(error: unknown, fallback: string, scope: string): string {
  if (error instanceof UserError) return error.message;
  console.error(`[BCLite] ${scope} failed unexpectedly`, error);
  return fallback;
}

/** 解析外部資料時「預期會發生」的失敗：JSON 損毀或解壓縮結果過大。 */
export function isDataError(error: unknown): boolean {
  return error instanceof SyntaxError || error instanceof RangeError;
}

/**
 * 儲存失敗的分類：quota＝空間不足、denied＝權限被拒、bug＝程式錯誤（TypeError 等，不是儲存問題）、other＝其他瀏覽器儲存例外。
 * 以 name 判斷而非 instanceof，避免跨 realm（iframe、測試）判斷失準。
 */
export type StorageFailure = "quota" | "denied" | "bug" | "other";
const PROGRAMMING_ERRORS = ["TypeError", "ReferenceError", "SyntaxError", "RangeError", "EvalError"];
export function storageFailure(error: unknown): StorageFailure {
  const name = domErrorName(error);
  if (name === "QuotaExceededError") return "quota";
  if (name === "SecurityError" || name === "NotAllowedError") return "denied";
  if (PROGRAMMING_ERRORS.includes(name)) return "bug";
  return "other";
}

/**
 * 讀取 localStorage 的 JSON：
 * - 儲存空間不可用（隱私模式等）或鍵不存在：回傳 undefined，不記錄。
 * - JSON 損毀：記錄、清除該鍵並回傳 undefined，下次啟動不再重複失敗。
 * 呼叫端仍須自行驗證回傳值的形狀。
 */
export function readStoredJson(storage: Storage, key: string): unknown {
  let raw: string | null;
  try { raw = storage.getItem(key); } catch { return undefined; }
  if (raw === null) return undefined;
  try { return JSON.parse(raw); } catch (error) {
    console.warn(`[BCLite] stored value ${key} is corrupted and was cleared`, error);
    try { storage.removeItem(key); } catch { /* 清除失敗時仍使用預設值。 */ }
    return undefined;
  }
}

/** DOMException 的 name；非物件或沒有 name 時回傳空字串。 */
export function domErrorName(error: unknown): string {
  const name = (error as { name?: unknown } | null)?.name;
  return typeof name === "string" ? name : "";
}
