# 🏝️ 桌面靈動島（Windows）

有兩種外觀，在系統匣圖示右鍵 →「外觀」或設定的「外觀與啟動」隨時切換：

- **置頂工作列**（預設）：螢幕頂端一整條。歌詞在正中央（目前這句＋下一句），左邊是天氣、喝水、久坐，右邊是 Claude 用量、裝置電量、信箱、時間。點任何一塊會往下拉出詳細面板。最大化的視窗會自動避開它（可關閉）。
- **靈動島**：原本的黑色膠囊，滑鼠移上去會展開。

功能：

- 🎵 **YouTube Music**：歌名、歌手、封面、進度條、上一首/播放/下一首，**同步滾動歌詞**（點歌詞可跳到那一句）。收合時膠囊裡也會顯示目前這句歌詞。
- ✉️ **Gmail + Yahoo**：未讀數、新信彈出通知，點「開啟」直接開網頁信箱。
- 🌤️ **天氣**：目前溫度、天氣、今日高低溫、降雨機率（Open-Meteo，免金鑰）。
- 💧 **喝水提醒** / 🧍 **久坐提醒**：時間到靈動島會彈出；離開電腦或鎖定螢幕時久坐計時自動歸零。
- ✳️ **Claude 用量**：Claude 方案的 5 小時與每週額度用了幾 %、多久後重置。展開時顯示在小卡片下方，用量高時膠囊上也會出現，用完會跳通知。
- 🔋 **無線裝置電量**：Logitech PRO 2 LIGHTSPEED、Sony INZONE Buds（左右耳＋充電盒）、Sony DualSense。展開時顯示在最下方，電量低時跳出通知、膠囊上也會出現紅色電量。

## 裝置電量

| 裝置 | 連線方式 | 說明 |
|---|---|---|
| Logitech PRO 2 LIGHTSPEED | LIGHTSPEED 接收器 | 透過 HID++ 2.0 讀取，可與 G HUB 同時執行 |
| Sony INZONE Buds（WF-G700N） | USB 發射器 | 顯示兩耳中較低的電量，滑鼠移上去看左耳、右耳、充電盒 |
| Sony DualSense | USB 或藍牙 | 只有 10 段精度，顯示為「≈N%」 |

- 顏色：綠（> 30%）、黃（> 低電量門檻）、紅、藍（充電中）
- 滑鼠休眠時變暗、加上月亮，並保留最後讀值（接收器分不出關機和休眠）
- INZONE 兩耳都放在充電盒裡時發射器不回應，會當作未連線
- 設定 →「裝置電量」可調整：收合時顯示（只在電量低時／一律／不顯示）、低電量通知與門檻

## Claude 用量

跟 claude.ai「設定 → 用量」是同一份資料（Pro / Max 方案）。兩種讀取方式，設定 →「Claude 用量」選「自動」就會依序嘗試：

1. **Claude Code 的登入**：有裝 Claude Code 並登入過就不用設定，靈動島讀 `%USERPROFILE%\.claude\.credentials.json`。登入過期時開一下 Claude Code 就會更新（靈動島不會自己更新 token，以免讓 Claude Code 被登出）。
2. **claude.ai 網頁登入**：設定裡按「登入 claude.ai」，在跳出的視窗登入（建議用 Email 登入碼；Google 登入在內嵌視窗可能被擋）。登入資料只存在這台電腦的 `%APPDATA%\DynamicIsland\Partitions\claude`，只用來讀用量；按「登出」清除。

這兩個都不是 Anthropic 公開文件的 API，格式哪天變了的話靈動島會顯示讀取失敗，不影響其他功能。
- 收合時顯示：只在用量高時（預設 80%）／一律／不顯示
- 用量通知：5 小時用量超過門檻、或用完時跳出，附重置時間

## 安裝

到 [Releases](https://github.com/Karxus1107/dynamic-island/releases/latest) 下載 `DynamicIsland-Setup-x.y.z.exe` 執行即可（不需要系統管理員權限）。
Windows 可能跳出「Windows 已保護您的電腦」，按「其他資訊 → 仍要執行」（因為程式沒有數位簽章）。

### 自動更新

程式啟動 10 秒後和之後每 6 小時會檢查新版，背景下載完成後靈動島會彈出「重新啟動更新」。
也可以從系統匣圖示右鍵 →「檢查更新」。設定都會保留。

### 發佈新版（開發者）

修改 `package.json` 的 `version` 後推送到 `main`，GitHub Actions 會在 Windows 上打包並發佈到 Releases。

## 從原始碼執行

需要 [Node.js](https://nodejs.org/) 20 以上：`npm install`，然後 `npm start`。

## 設定信箱（應用程式密碼）

信箱用 IMAP 唯讀檢查，需要「應用程式密碼」（16 碼），**不是**平常的登入密碼：

- **Gmail**：先開啟兩步驟驗證 → <https://myaccount.google.com/apppasswords> 建立一組。
- **Yahoo**：<https://login.yahoo.com/account/security> →「產生應用程式密碼」。

在設定視窗新增帳號、貼上應用程式密碼、按「測試連線」→「儲存」。
密碼用 Windows DPAPI 加密存在 `%APPDATA%\DynamicIsland\settings.json`，只有你這個 Windows 帳號能解開。

## YouTube Music

用 Chrome 或 Edge 開 <https://music.youtube.com> 播放就行（安裝成 App 也可以）。程式讀的是 Windows 的「媒體控制」資訊（就是按音量鍵時跳出來的那個），所以 Spotify 等其他播放器其實也能顯示。
一般 YouTube 影片（`youtube.com`）也會顯示：系統沒給封面時，會到 YouTube 找出是哪支影片並顯示影片縮圖；影片分類不是「音樂」、又找不到歌詞時，改用影片版面，不會再顯示「找不到這首歌的歌詞」。
如果同時有好幾個東西在播，可以在設定填「只追蹤來源」，例如 `chrome` 或 `msedge`。

歌詞來自 [LRCLIB](https://lrclib.net)。若歌詞比歌聲快或慢，調整「歌詞時間微調」（毫秒，負數 = 歌詞延後）。

## 操作

| 動作 | 方式 |
|---|---|
| 切換外觀 | 系統匣圖示右鍵 →「外觀」 |
| 展開 | 工作列：點天氣、歌詞、信箱等任一區塊；靈動島：滑鼠移到膠囊上 |
| 隱藏/顯示 | `Ctrl + Alt + I`，或點系統匣圖示 |
| 設定 | 工作列最右邊的圖示、靈動島展開後右上角 ⚙，或系統匣圖示右鍵 |
| 全螢幕自動隱藏 | 玩全螢幕遊戲、看全螢幕影片時自動隱藏，提醒會等離開後再跳出（設定 → 外觀與啟動可關閉） |
| 顯示位置 | 靈動島外觀可選螢幕頂端置中，或底部置中（設定 → 外觀與啟動） |
| 記錄喝一杯水 | 工作列：點喝水 →「喝了一杯」；靈動島：點 💧 卡片（「−」可少算一杯） |
| 我起來了 | 工作列：點久坐 →「我起來了」；靈動島：點 🪑 卡片 |
| 開機自動啟動 | 設定 → 外觀與啟動，或系統匣右鍵 |

## 檔案結構

```
main.js            主程式：視窗、系統匣、各模組
lib/media.js       啟動 media/smtc.ps1 讀取 Windows 媒體資訊
lib/lyrics.js      LRCLIB 歌詞搜尋與 LRC 解析
lib/youtube.js     找出正在播的 YouTube 影片（縮圖、是否為音樂）
lib/mail.js        IMAP 信件檢查（imapflow）
lib/weather.js     Open-Meteo 天氣與定位
lib/reminders.js   喝水 / 久坐提醒
lib/battery.js     無線裝置電量（node-hid）
lib/appbar.js      啟動 media/appbar.ps1，向 Windows 預留工作列的空間
src/bar.*          置頂工作列介面
src/island.*       靈動島介面
src/shared.js      兩種外觀共用的圖示與通知內容
src/settings.*     設定視窗
```
