# 哈利波特全集人物關係圖（互動網頁版）

- **版本**：`v1.0`（2026-12-23 更新）
- **資料規模**：完整收錄《哈利波特》第 1–7 集 **99 位角色**（台灣皇冠版官方譯名）與 **200 條關係連線**
- **涵蓋陣營**：主角群與 DA、鳳凰會與劫盜者、霍格華茲師長與創辦人、食死人與黑巫師、魔法部與魔法界、麻瓜與魔法生物、十九年後下一代（共 7 大陣營）
- **關係類型**：血緣親屬、伴侶／情感、摯友／盟友、師徒／監護、敵對／宿敵、主僕／分靈體（共 6 種連線）

## 專案檔案結構（5 檔案根目錄配置）

| 檔案名稱 | 說明 |
| :--- | :--- |
| `index.html` | 網頁主結構與介面版型（含 `v1.0` 版本徽章與快取防舊參數 `?v=1.0`） |
| `style.css` | 暗夜羊皮紙星圖主題樣式、響應式面板與動畫 |
| `data.js` | 99 位角色完整檔案與 200 條關係資料集（日後可直接在此擴充） |
| `app.js` | D3.js v7 互動圖譜引擎（陣營星團／力導向／放射聚焦、即時搜尋、集數篩選、最短關係路徑 BFS） |
| `README.md` | 專案說明與 GitHub Pages 上架步驟 |

## 3 步驟上架到 GitHub Pages（免費線上網址）

1. **建立儲存庫**：登入 [GitHub](https://github.com) → 點擊右上角 **+** → **New repository**，輸入名稱（例如 `hp-character-map`），權限選 **Public** 後點擊 **Create repository**。
2. **上傳 5 個檔案**：點擊 **uploading an existing file**，將解壓縮後的 `index.html`、`style.css`、`data.js`、`app.js`、`README.md` **全部 5 檔直接拖曳至儲存庫根目錄**（不要連同外層資料夾一起拖入），點擊 **Commit changes**。
3. **開啟 GitHub Pages**：進入 **Settings** → 左側 **Pages** → **Branch** 選擇 `main`（資料夾維持 `/ (root)`）並按 **Save**，等待約 1 分鐘重新整理即可取得線上瀏覽網址 `https://<你的帳號>.github.io/hp-character-map/`。

## 如何自行擴充角色或關係

開啟 `data.js`，在 `CHARACTERS` 陣列中依格式新增角色物件，並在 `RELATIONSHIPS` 陣列中新增對應的 `source`、`target`、`type` 與 `label` 即可；更新後建議將 `index.html` 中的 `?v=1.0` 遞增為 `?v=1.1` 以避免瀏覽器快取舊檔。
