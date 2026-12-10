# 🏝️ 桌面靈動島（Windows）

螢幕頂端中央的黑色膠囊，滑鼠移上去會展開：

- 🎵 **YouTube Music**：歌名、歌手、封面、進度條、上一首/播放/下一首，**同步滾動歌詞**（點歌詞可跳到那一句）。收合時膠囊裡也會顯示目前這句歌詞。
- ✉️ **Gmail + Yahoo**：未讀數、新信彈出通知，點「開啟」直接開網頁信箱。
- 🌤️ **天氣**：目前溫度、天氣、今日高低溫、降雨機率（Open-Meteo，免金鑰）。
- 💧 **喝水提醒** / 🧍 **久坐提醒**：時間到靈動島會彈出；離開電腦或鎖定螢幕時久坐計時自動歸零。

## 方法一：直接執行（不用安裝任何東西）

1. 解壓縮 `DynamicIsland-win-x64.zip`
2. 執行資料夾裡的 `DynamicIsland.exe`
   - Windows 可能跳出「Windows 已保護您的電腦」，按「其他資訊 → 仍要執行」（因為程式沒有數位簽章）。
3. 第一次會自動打開設定視窗。

## 方法二：從原始碼執行

需要 [Node.js](https://nodejs.org/) 20 以上。

```powershell
cd dynamic-island
npm install
npm start
```

打包成安裝檔：`npm run dist`（輸出在 `dist\`）。

## 設定信箱（應用程式密碼）

信箱用 IMAP 唯讀檢查，需要「應用程式密碼」（16 碼），**不是**平常的登入密碼：

- **Gmail**：先開啟兩步驟驗證 → <https://myaccount.google.com/apppasswords> 建立一組。
- **Yahoo**：<https://login.yahoo.com/account/security> →「產生應用程式密碼」。

在設定視窗新增帳號、貼上應用程式密碼、按「測試連線」→「儲存」。
密碼用 Windows DPAPI 加密存在 `%APPDATA%\DynamicIsland\settings.json`，只有你這個 Windows 帳號能解開。

## YouTube Music

用 Chrome 或 Edge 開 <https://music.youtube.com> 播放就行（安裝成 App 也可以）。程式讀的是 Windows 的「媒體控制」資訊（就是按音量鍵時跳出來的那個），所以 Spotify 等其他播放器其實也能顯示。
如果同時有好幾個東西在播，可以在設定填「只追蹤來源」，例如 `chrome` 或 `msedge`。

歌詞來自 [LRCLIB](https://lrclib.net)。若歌詞比歌聲快或慢，調整「歌詞時間微調」（毫秒，負數 = 歌詞延後）。

## 操作

| 動作 | 方式 |
|---|---|
| 展開 | 滑鼠移到膠囊上 |
| 隱藏/顯示 | `Ctrl + Alt + I`，或點系統匣圖示 |
| 設定 | 展開後右上角 ⚙，或系統匣圖示右鍵 |
| 記錄喝一杯水 | 點 💧 卡片（「−」可少算一杯） |
| 我起來了 | 點 🪑 卡片 |
| 開機自動啟動 | 設定 → 外觀與啟動，或系統匣右鍵 |

## 檔案結構

```
main.js            主程式：視窗、系統匣、各模組
lib/media.js       啟動 media/smtc.ps1 讀取 Windows 媒體資訊
lib/lyrics.js      LRCLIB 歌詞搜尋與 LRC 解析
lib/mail.js        IMAP 信件檢查（imapflow）
lib/weather.js     Open-Meteo 天氣與定位
lib/reminders.js   喝水 / 久坐提醒
src/island.*       靈動島介面
src/settings.*     設定視窗
```
