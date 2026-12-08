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

## 待辦（會改變行為、API 或 UI 文案，需另外評估）

1. **畫面直接顯示 `error.message`**（`activity-dialog.ts:50`、`app.ts` 的 `run`、搜尋、登入、建立房間、送出聊天、cuddle、safeword，以及 `dialogs.ts:34`）：預期的使用者錯誤與非預期的 `TypeError` 混在一起，後者會顯示技術訊息且未記錄。建議建立 `UserError` 類別，只顯示它的訊息，其餘記錄並顯示通用文案。
2. **`client.ts` 的 `login()`**：把 `connectSocket()` 移出 relay 檢查的 try，避免程式 bug 被當成連線失敗。
3. **`history-session.ts` 的 `failed()`**：改為 `failed(error)`，讓 UI 區分配額不足、權限被拒與其他錯誤並給出對應提示。
4. **`stability.ts:27`**：任何錯誤都顯示「不支援」。建議依 `error.name` 區分 `NotAllowedError`、不支援與其他錯誤。
5. **`bcx-summon.ts:29`、`biography.ts:12`**：解析用的 `catch` 對所有錯誤都回傳 `null`／預設文字，連程式 bug 也被視為「資料無效」。建議只處理預期的解析錯誤，其餘重新拋出或記錄。
6. **靜默的儲存讀寫**：`app.ts`（設定、帳號、效能、字型）、`message-sounds.ts:7`、`friend-names.ts:14`、`history-session.ts:48`、`chat-links.ts`。JSON 損毀時會靜默改用預設值；`app.ts:836` 寫入失敗連提示都沒有。建議損毀時一次性提示並清除該鍵。
7. **`_monitor.js` 的後續項目**：同 BondageClub-Relay 的待辦——`network` 理由涵蓋逾時與程式例外、IIFE 在 try 外仍可能拋錯。另外檔頭註明「Lite 與 Relay 必須相同」，但兩邊已經有差異，建議改為共用或加上自動比對。
8. **`translate-action-catalogs.mjs`**：確認 `unresolved` 項目最後會讓指令以非零結束碼結束，而非靜默略過。
9. **測試**：現有測試只在失敗路徑印出新日誌，並未斷言。建議補上針對日誌與錯誤分類的測試。
10. **日誌規範**：統一 `[BCLite]` 前綴與層級；確認瀏覽器端日誌不含帳號、密碼、訊息內容；Cloudflare 需啟用 observability 才看得到伺服器端日誌。

## 審查後判定為合理、不需修改

- 純解析／驗證：`chat-links.ts` 的 `new URL`、`check-doc-links.mjs` 的 `decodeURIComponent`。
- 清理動作：`.catch(() => {})` 用於 `lock.release()`、`context.close()`、聲音 `unlock()`／`play()`（瀏覽器自動播放政策會拒絕）。
- 有註解並可降級的偏好設定讀取：`app.ts`、`chat-links.ts` 的 `localStorage`。
- `translate-action-catalogs.mjs` 的重試迴圈：最後一次會重新拋出。
