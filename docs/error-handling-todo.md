# 錯誤處理審查：現況與待辦

[文件導覽](README.md)

審查範圍：`src/`、`scripts/`、`public/` 內所有 `try/catch` 與 `.catch()`。已完成項目的逐項變更記錄請查 Git 歷史；本頁只保留目前的做法與尚未處理的項目。

## 目前的做法

- 不吞錯：外掛回呼、訊息監聽器、relay 檢查、歷史寫入／清除、喚醒鎖與音訊播放、Worker／監看端的上游與設定失敗，都會記錄實際錯誤（瀏覽器端使用 `[BCLite]` 前綴；Worker 使用 `[relay]`、`[monitor]`）。伺服器端日誌不含 token、Origin、帳密或聊天內容。
- 使用者可見的錯誤與程式錯誤分開：`shared/errors.ts` 的 `UserError` 才會把訊息顯示給玩家；其餘錯誤（`TypeError` 等）記錄後只顯示既有的通用文案。`ui/activity-dialog.ts`、`platform/dialogs.ts` 不直接顯示 `error.message`。
- catch 範圍縮小：`network/client.ts` 的 `login()` 不再把 `connectSocket()` 的程式錯誤誤報成「relay 無法連線」；`network/bcx-summon.ts` 只捕捉解碼／`JSON.parse` 的資料錯誤，其餘以型別檢查 fail closed；`profile/biography.ts`、`profile/friend-names.ts` 只把 `SyntaxError`／`RangeError` 視為資料損毀。
- 儲存錯誤分類：`storageFailure()` 把歷史儲存失敗分為 `quota`、`denied`、`bug`、`other`，程式錯誤不再被說成「請檢查儲存空間」；`platform/stability.ts` 依 `error.name` 區分瀏覽器拒絕與非預期錯誤。
- localStorage 讀取統一使用 `readStoredJson()`：JSON 損毀時記錄並清除該鍵；儲存空間不可用維持靜默降級。
- 腳本：`build-text-catalog.mjs` 只吞 `ENOENT`；`check-bc-native.mjs`、`check-site.mjs` 會輸出失敗原因並設定結束碼；`ci-changes.mjs` 以「失敗就跑完整檢查」為預設；`bc-native-issue.mjs`、`translate-action-catalogs.mjs` 的失敗會輸出原因。
- 測試：`tests/error-handling.test.mjs` 與 `protocol`、`ui` 測試涵蓋 login 錯誤分類、`UserError`、BCX 畸形資料、通用訊息與記錄。

## 待辦（需另外評估）

1. **`_monitor.js` 的後續項目**：`network` 理由涵蓋逾時與程式例外，IIFE 在 try 外仍可能拋錯。檔頭註明「Lite 與 Relay 必須相同」，但兩邊（BondageClub-Relay）已有差異，須與 Relay 一起修改，建議改為共用或加上自動比對。
2. **其他設定寫入**：`ui/app.ts`（顯示、效能設定）與 `ui/settings-view.ts`（顯示設定）寫入 `localStorage` 失敗時只顯示提示、沒有記錄實際錯誤（配額不足或權限被拒）；聊天字級寫入已會記錄。
3. **歷史紀錄失敗的提示**：`failed(error)` 已能區分程式錯誤與儲存失敗，但配額不足、權限被拒與其他儲存失敗仍共用同一則 `history.error` 提示，尚未依原因給出不同說明。
4. **日誌規範**：統一前綴與層級；確認瀏覽器端日誌不含帳號、密碼、訊息內容；Cloudflare 需啟用 observability 才看得到伺服器端日誌。

## 審查後判定為合理、不需修改

- 純解析／驗證：`chat-links.ts` 的 `new URL`、`check-doc-links.mjs` 的 `decodeURIComponent`。
- 清理動作：`.catch(() => {})` 用於 `lock.release()`、`context.close()`、聲音 `unlock()`／`play()`（瀏覽器自動播放政策會拒絕）。
- 有註解並可降級的偏好設定讀取：`app.ts`、`chat-links.ts` 的 `localStorage`。
- `translate-action-catalogs.mjs` 的重試迴圈：最後一次會重新拋出。
