# 活動、社群協定與 Lite 識別

[文件導覽](README.md) · [第三方動作文字](third-party-dialogues.md) · [架構導覽（HTML）](https://bondageclub-lite.pages.dev/docs/architecture/)

## 原生活動與擴展文字

個人資料 → 互動 → SVG 部位格子／名稱 → 活動。沒有可繪製人物；桌面並列部位與動作，手機分頁選擇。嘴巴、乳頭、軀幹的連動格子共用去重清單。labels.ts 管理 Self／Other 標籤與別名；ItemPenis／ItemGlans 僅在目標具有對應身體資料時使用，實際群組仍映射回原生部位。

native-data.json 由本機 BC 定義靜態擷取活動、部位與物品條件；extension-data.json 由本庫翻譯及 extension-rules.json 產生。條目數以建置輸出為準；資料存在不表示已實作完整活動引擎。正常 build 不需要下載上游或執行插件。

原生項目送 Type: Activity 與 SourceCharacter／TargetCharacter／FocusGroupName／ActivityName，工具活動可附 ActivityAsset。一般 ECHO／小酥／LSCG 擴展項目送可讀 Action，不執行工具／數值／移動效果。**貼貼另走確認與外觀同步流程**，見[貼貼驗收](echo-cuddle-tests.md)。

## 判定邊界

- 「全部動作」預設不勾選，只顯示可用項目。勾選後顯示受限項目並啟用對未實作條件的相容判定；已知禁止條件仍停用。
- inventory 支援線上 Group／Name／Property 與完整 Asset 格式。Effect／活動 Block 合併 Asset 和 Property；Expose／Block／AllowActivity 等按實作優先序取值。同次列舉共用一次解析，不修改外觀。
- 未知插件物品略過無法辨識的部分，不讓無關活動全部停用，也不能作為已持有某工具的證據。
- 已知 Needs／TargetNeeds、梳子、項圈、ZoneNaked／TargetZoneNaked、目標部位封鎖、偏好與房間禁止仍有效。自己翅膀與目標翅膀、自己貓爪與目標貓爪分別判定。
- Lite actor policy 明確略過自己的 UseHands／UseArms／UseFeet／UseMouth／UseTongue／TargetZoneAccessible 與自身 Enclose 禁令；CantUse*／IsGagged 仍用於特殊變體。不是完整 BC 的角色限制模擬。
- 徒手 TakeCare 與 Lite 徒手抓撓可用；BrushItem 必須有 AllowActivity 包含 BrushItem 的實際物品。徒手抓撓是放寬原生 Needs-Scratch 的例外。
- 自身 Automatic／Hybrid 興奮與表情效果未模擬，僅提示；關係條件、動態插件條件與完整需求展開仍不齊全，地圖房仍限制活動。
- 角色／房間同步會刷新開啟的活動面板；點擊送出時再驗證，不能沿用舊資格。

更新上游才執行 build-native-activities.mjs／build-extension-rules.mjs；一般翻譯編譯走 catalog:compile。詳見[翻譯貢獻](../src/translations/README.md)。

## AFC 與 BCX 相容召喚

AFC 擴展戀人讀取公開共享關係。只向自己的 AFC 戀人且在好友名單內的人查詢房間，並只接受相應回覆。房間卡片比對搜尋 Friends 或 AFC 房名＋區域；不掃描其他玩家，不回傳自己的房間、不改 AFC 設定。查不到不等於沒有關係或已離線。

BCX 相容召喚接收普通 BEEP。設定頁只有「啟用召喚接收」開關；允許名單、招喚詞、倒數與房間／房名／指定玩家觸發條件，只讀自己的 `ExtensionSettings.BCX`（`alt_forced_summoning`），不寫回 BCX，也不接受以對方自稱擁有 BCX 權限代替。缺少規則、規則停用或含不支援條件（例如角色觸發）時一律不接受。

收到允許名單內成員、符合招喚詞（或 `summon`）且帶有效房名／區域的 BEEP 後，顯示「接受並前往」與「忽略召喚」；倒數結束會自動前往，倒數期間可忽略。有效期為倒數加 60 秒，關閉開關或登出後失效。前往前再次檢查 BCX 名單、黑名單／GhostList 與有效期，查詢目的房間並確認可加入後才離房。Lite 不實作 BCX 的其他強制規則。

## 接收牽引與跟隨

在完整版 BC 啟用允許玩家牽引，並佩戴有 Leash 效果的已知道具。Lite 收到同房角色的 Hidden HoldLeash 後，檢查該角色對自己的互動權限、黑名單／GhostList、房間禁止、固定效果與頸部鎖具；符合才記錄牽引者。未知道具／鎖具或所需資料不足時拒絕，不移除、不修改外觀。

只接受目前牽引者的 Leash BEEP。先查詢指定區域的目的房間，確認可加入且未滿；結果返回時再驗證牽引資格，才離房並加入。持有人離房後僅保留 30 秒驗證窗口。放開、移除牽繩、斷線、手動離房或加入失敗會解除本機牽引；手動搜尋會取消待執行的換房。地圖房間暫不跟隨。若查詢後房間才變滿／上鎖，仍可能加入失敗。

支援 HoldLeash／StopHoldLeash／PingHoldLeash，必要時回傳 RemoveLeash；不把控制封包顯示成聊天。此入口是**接收牽引**，未新增抓取別人牽繩的按鈕，也未載入 BCX 規則引擎。

實機待驗收：完整版牽住 Lite → 換房 → 再換房；放開、拆牽繩、主人／戀人鎖、滿房／鎖房、牽引者與自己斷線。確認錯誤通知不會讓 Lite 離開原房，且外觀封包沒有寫入。自動測試不能代替正式伺服器雙帳號驗收。

English: Lite receives authorized official leash controls and follows only its recorded holder after a room lookup and renewed permission checks. Missing asset/lock data and unsupported map rooms fail closed. BCX-style summon BEEPs are enabled by a local switch but authorized only by the player’s own ExtensionSettings.BCX rule (allowlist, text, countdown); the move runs automatically when the countdown ends unless dismissed, and blocked senders are rejected. This does not load BCX enforcement rules or add outgoing leash grabbing. Live two-account testing remains required.

## Lite 識別

進房、新成員加入及受限頻的 LCE Hello 回應可發送：

```json
{"Type":"Hidden","Content":"BCLiteHello","Dictionary":[{"client":"Lite"}]}
```

定向訊息可有 Target；Sender 由伺服器指定。沒有版本、帳密、服裝或插件清單。同頁只讀標記為 window.BCLite.client，不是遠端存取 API。

徽章需要觀看端支援 BCLiteHello；Lite 倉庫的修改不代表 LCE 已發布相容版本。原版 BC／不支援的版本不保證顯示。識別僅自報，不是身分驗證。

## 雙人與手機驗收

1. 一般穿衣角色測原生活動，完整版觀看端確認 Activity 封包及接收端效果；不要把送出當成功回執。
2. 開啟面板後改變工具、目標偏好、房間禁止或讓目標離房，送出時應再阻擋；「全部動作」不能略過已知禁止。
3. 自己有束縛／口塞時測 Lite actor policy；移除梳子、翅膀、貓爪後，對應工具活動仍停用。雙方皆無貓爪時貓爪梳毛／捏貓爪皆不可用；再分別由自己／目標穿戴驗證方向。
4. 讓小酥、LSCG、ECHO 觀看端發送帶名字／物品／部位／內嵌原文的動作，中、英、俄文皆檢查；缺少俄文的插件文字回退英文。普通 Chat 不套用文字表。
5. 檢查有／無原生及 AFC 關係的個人資料；在好友頁查 AFC 房名，關閉分享或離線不能冒充已確認在線。
6. 在完整版 BCX 設定強制召喚規則與允許名單；Lite 開啟接收後，允許的會員送出符合召喚文字的普通 BEEP：先忽略一次，再於倒數結束時確認自動前往；也測「接受並前往」立即前往。未列入 BCX 名單的會員、無房名、控制型 BEEP、過期邀請、含不支援條件的規則與關閉開關不得加入。
7. 支援識別的 LCE 觀看端先進房、Lite 後進房，再反向測試；只見 Lite、不見版本，Hidden 不進公開聊天。重新登入其他客戶端後不應殘留識別。
8. 手機與鍵盤測部位格子、聯動部位、動作清單、返回／Esc／Tab／Enter。操作說明不應只靠懸停；聊天、BIO 與輸入框仍可選字。

自動測試採模擬協定與 DOM；ECHO 貼貼另有專門雙人清單。Lite 不提供完整活動、服裝、興奮、表情、懲罰或插件引擎。
