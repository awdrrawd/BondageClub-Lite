# 第三方參考與素材

[文件導覽](README.md) · [架構導覽（HTML）](https://bondageclub-lite.pages.dev/docs/architecture/)

- `src/assets/lce-lounge.jpg`：依使用者要求取自本機 BC-LCE 的 `assets/BG-98.jpg`，未修改。BC-LCE 倉庫採 AGPL-3.0；本倉庫未附 AGPL-3.0 全文，請見 BC-LCE 倉庫的 LICENSE 或 [GNU 官方文字](https://www.gnu.org/licenses/agpl-3.0.txt)；素材不納入 Lite 自有程式的 MIT 授權聲明。圖片原作者／獨立授權未能由本機檔案確認；公開再散布前請確認你有素材使用權，否則移除此圖與對應背景選項。未複製 LCE JavaScript。
- 好友／BEEP：依 BC 原生訊息格式獨立實作；以本機 BC-FCM（MIT）的 `chat-sender.js` 為互通格式參考。未引入 FCM 的資料庫、UI 或附件解碼器；接收一般文字，忽略插件控制／附件封包。
- ECHO 相容性調查：https://github.com/SugarChain-Studio/echo-clothing-ext 的 `src/main.js`。未嵌入、執行或宣稱載入 ECHO；不支援其自訂資產操作及繪圖。

本機顯示背景預設關閉；只有開啟時瀏覽器才請求圖片。

## 本機 SVG 圖示

- Phosphor Icons Core 的 regular SVG 保存在 `src/ui/icons/`，不用遠端圖示服務或整套字型。來源紀錄日期為 2026-09-11；MIT 與 Copyright (c) 2023 Phosphor Icons 保留於 [完整授權](licenses/phosphor-icons-MIT.txt)，並透過 `public/licenses/phosphor-icons-MIT.txt` 隨部署分發。
- flag-icons 僅打包實際使用的國旗，搭配語言文字標籤。來源 SVG 保存在 src/ui/icons/，以 Vite ?no-inline 輸出帶內容雜湊的本站 assets 檔案；不使用 CDN、不引入整套 CSS，也不把國旗文字放入主 JS。每次顯示使用 SVG image 引用共用 URL，避免重複建立旗徽節點與 ID 衝突；MIT 授權保存於 `public/licenses/flag-icons-MIT.txt`。實際使用項目以 `src/ui/icons/` 與 `icons.ts` 為準，不固定抄寫圖示數量。

## BC 文字資料與 BIO

- `lz-string`：MIT，用於解析 BC 帶 U+256C 標記的 UTF16 壓縮 BIO；不執行 BIO 內容。
- `src/translations/bc/{messages,actions,items,groups}/` 的 `zh.json`／`ru.json`（差異）、`en.json`（基底）：由本機 `BCJS/Bondage-College-master/BondageClub` 的 `Screens/Interface`、`Assets/Female3DCG/AssetStrings`、`Assets/Female3DCG/Female3DCG`、`Screens/Online/ChatRoom/Text_ChatRoom`、`Screens/Character/Preference/ActivityDictionary` 的 CSV 及 TW／CN／RU 翻譯文字機械轉換。BC 文字資料權利屬原作者，不納入 Lite 自有程式的 MIT 授權聲明。
- 轉換腳本：`node scripts/build-text-catalog.mjs [BondageClub來源目錄]`。產物已隨專案保存，Cloudflare 建置不需要你的本機 BC 倉庫，也不在玩家登入時下載原始倉庫。
- 只取文字資料，未引入 BC 遊戲執行程式、服裝圖片或人物渲染。
- `src/action/native-data.json`：由同一本機 BC Female3DCG 定義表靜態擷取活動 ID、目標部位、前置條件與基礎身體名稱、道具效果及鎖具關係限制，供受限原生活動與牽引判定；資料權利屬 BC 原作者。
- R132 起，`native-data.json` 與 `item-properties-data.json` 取自本機 `Bondage-College-Mirror-bondageclub` 的 Female3DCG、Female3DCGExtended、VibratorMode 與 SlaveCollar 設定。僅靜態擷取判定資料，不執行上游腳本；資料權利仍屬 BC 原作者。更新與使用界線見 [R132 相容性](r132-compatibility.md)。

## BC-translation-patch

- `src/translations/overrides/{zh,zh-cn}.json` 的部分 BC 中文譯文參考 BC-translation-patch 的 `translations/cn`、`cn-extra`，繁中經 OpenCC（s2twp）與用語調整。MIT，Copyright (c) 2026 Likolisu；[完整授權](licenses/BC-translation-patch-MIT.txt)。未引入 BCPlus 翻譯。
