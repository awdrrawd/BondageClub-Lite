# 錯誤處理審查：待辦項目

審查範圍：`src/`、`scripts/`、`public/` 內所有 `try/catch` 與 `.catch()`（約 60 處）。

## 結論

- 沒有「catch 後 throw 新 Error 卻遺失 cause」的錯誤包裝。
- 主要問題是**錯誤被吞掉且沒有日誌**，以及**多種失敗被合併成同一個使用者訊息**：
  - 歷史紀錄、聲音、文字目錄、外掛回呼的失敗，原始錯誤（配額不足、權限被拒、程式 bug）完全遺失。
  - `network/client.ts` 的 `login()` 把 `connectSocket()` 包在「檢查 relay 狀態」的 try 裡，程式 bug 會被誤報成「relay 無法連線」。
  - `history-session.ts` 的 `failed()` 回呼不帶錯誤，上層無法分辨原因。
- 做得好的地方：`build-text-catalog.mjs` 只吞 `ENOENT`、其餘重新拋出；`check-bc-native.mjs`、`check-site.mjs` 會輸出失敗原因並設定結束碼；`ci-changes.mjs` 採「失敗就跑完整檢查」的安全預設。

## 已在 `fix/surface-swallowed-errors` 處理（低風險：僅加日誌，不改使用者可見行為）

| 區域 | 處理 |
| --- | --- |
| `extensions/api.ts` | 外掛回呼失敗時一併輸出錯誤本身 |
| `network/client.ts` | 訊息監聽器、relay 檢查、summon 自動接受失敗時記錄；空的 `new Error()` 改帶 HTTP 狀態 |
| `storage/history-session.ts` | 寫入、清除、政策儲存失敗時記錄實際錯誤再呼叫 `failed()` |
| `ui/app.ts`、`ui/history-*.ts` | 歷史載入／分頁／搜尋／匯出／清除、文字目錄、聲音設定失敗時記錄 |
| `platform/stability.ts` | 喚醒鎖與音訊播放失敗時記錄 |
| `public/_worker.js`、`public/_monitor.js`、`public/monitor/monitor.js` | 伺服器端記錄上游失敗、設定錯誤與分析查詢失敗的分類原因（不含 token、Origin） |
| `scripts/` | `bc-native-issue.mjs` 建立 label 失敗、`ci-changes.mjs` 取不到 diff、`translate-action-catalogs.mjs` 批次翻譯失敗時輸出原因 |

## 已在 `fix/narrow-catch-errors` 處理（縮小 catch 範圍，避免吞掉真實錯誤）

| 區域 | 處理 |
| --- | --- |
| `shared/errors.ts`（新） | 新增 `UserError`、`userMessage()`、`readStoredJson()` 與錯誤分類輔助函式 |
| `network/client.ts`、`ui/app.ts` | 所有「給玩家看的」錯誤改丟 `UserError`；畫面只顯示 `UserError` 的訊息，其餘（`TypeError` 等）記錄後顯示既有的通用文案 |
| `ui/activity-dialog.ts`、`platform/dialogs.ts` | 同上，不再直接顯示 `error.message` |
| `network/client.ts` `login()` | `connectSocket()` 移出 relay 檢查的 `try`：程式錯誤不再被誤報成「relay 無法連線」，狀態會重設並把原錯誤交給呼叫端 |
| `storage/history-session.ts` | `failed()` 改為 `failed(error)`；`ui/app.ts` 以 `storageFailure()` 區分配額不足、權限被拒、程式錯誤與其他，程式錯誤不再被說成「請檢查儲存空間」 |
| `platform/stability.ts` | 依 `error.name` 區分瀏覽器拒絕（`NotAllowedError` 等）與非預期錯誤，後者記錄並顯示通用文案 |
| `network/bcx-summon.ts` | 移除整段 `try/catch`：只對解碼／`JSON.parse` 捕捉預期的資料錯誤，其餘結構以明確的型別檢查 fail closed |
| `profile/biography.ts`、`profile/friend-names.ts` | 只把 `SyntaxError`／`RangeError` 視為資料損毀；其他錯誤以 `console.error` 記錄 |
| 儲存讀取 | `app.ts`（顯示、效能、字型）、`message-sounds.ts`、`history-session.ts`、`client.ts` 最後房間、`chat-links.ts` 改用 `readStoredJson()`：JSON 損毀時記錄並清除該鍵；儲存空間不可用維持靜默降級 |
| 儲存寫入 | `app.ts` 聊天字型寫入失敗改為記錄並顯示既有的「無法儲存設定」提示 |
| 測試 | 新增 `tests/error-handling.test.mjs`，並在 `protocol`、`ui` 測試補上 login 錯誤分類、`UserError`、BCX 畸形資料、通用訊息與記錄的斷言 |

## 待辦（需另外評估）

1. **`_monitor.js` 的後續項目**：同 BondageClub-Relay 的待辦——`network` 理由涵蓋逾時與程式例外、IIFE 在 try 外仍可能拋錯。檔頭註明「Lite 與 Relay 必須相同」，但兩邊已有差異，須與 Relay 一起修改，建議改為共用或加上自動比對。
2. **其他設定寫入**：`ui/app.ts`、`ui/settings-view.ts` 中寫入 `localStorage` 失敗只顯示提示、沒有記錄實際錯誤（配額不足或權限被拒）。
3. **歷史紀錄失敗的提示**：`failed(error)` 已能分辨配額不足與權限被拒，但畫面目前仍共用同一則提示，尚未依原因給出不同說明。
4. **日誌規範**：統一 `[BCLite]` 前綴與層級；確認瀏覽器端日誌不含帳號、密碼、訊息內容；Cloudflare 需啟用 observability 才看得到伺服器端日誌。

## 審查後判定為合理、不需修改

- 純解析／驗證：`chat-links.ts` 的 `new URL`、`check-doc-links.mjs` 的 `decodeURIComponent`。
- 清理動作：`.catch(() => {})` 用於 `lock.release()`、`context.close()`、聲音 `unlock()`／`play()`（瀏覽器自動播放政策會拒絕）。
- 有註解並可降級的偏好設定讀取：`app.ts`、`chat-links.ts` 的 `localStorage`。
- `translate-action-catalogs.mjs` 的重試迴圈：最後一次會重新拋出。
