# 我要趣露營

Three.js 露營遊戲（Vite 6 + TypeScript + Three.js 0.186.1）。第一人稱開車、步行撿木柴、
搭帳篷、營火、進露營車內裝，還有山頂露營場可以開車或直接跳過去。

## 本地執行

需要 **Node.js 20 以上**（建議使用最新 LTS）。

```bash
npm install
npm run dev
```

然後用瀏覽器打開 http://localhost:5173 。

## CarPlay 手機遙控器 QR（自動辨識入口）

QR 底址依遊戲入口自動選擇（`src/carplay.ts` 的 `remoteBaseUrlFor`）：

| 入口 | QR 連到 |
| --- | --- |
| 本機 dev／區網（LAN） | 同網域 `assets/remote.html`（手機須與電腦同 Wi-Fi；請用 `npm run dev` 顯示的 Network 網址開遊戲，掃 localhost 會連到手機自己） |
| Vercel／一般網域部署 | 同網域 `assets/remote.html`（隨 `assets/` 一起部署） |
| Muse 分享／預覽、非 http(s) | GitHub Pages 專屬遙控頁 `https://mowei-code.github.io/mazylab-carplay-remote/`（Muse 會剝參數、子路徑 404，無法承載遙控頁） |

同網域遙控頁若手機打不開，QR 選單可一鍵「改用 GitHub 備援 QR」。
連線走 MQTT-over-WebSocket（PeerJS/BroadcastChannel 備援），不要求同源；
每次使用掃一次 QR（帶專屬連線碼），掃描期間保持 QR 畫面開啟。
CarPlay 功能有增減時，`assets/remote.html` 與 GitHub 遙控頁都要同步更新。

## 看建好的版本

```bash
npm run build
npm run preview
```

然後用瀏覽器打開 http://localhost:4173 。

**效能測試請用 build + preview，不要用 dev 判斷**：`npm run dev` 提供的是
未壓縮、逐模組轉換的開發版（Three.js 也是開發版），載入與反應本來就比
正式版慢；Muse 預覽／Vercel 上跑的是 build 版，所以感覺比較快。
遊戲內建動態解析度：幀率持續低於 45fps 會自動逐級降低 canvas 解析度
（選單是 DOM，不受影響），順暢後再自動升回。

## 注意

- **不要直接雙擊 index.html 用瀏覽器打開**（file:// 方式打不開，畫面會是空白的），
  一定要先跑 `npm run dev` 再用 http://localhost:5173 開。
- 第一次下載後要先跑一次 `npm install`，它會下載 Three.js 等套件到 `node_modules`，
  之後就不用再跑了。
- 每次改完程式碼，`npm run dev` 的頁面會自動重新載入，不用手動重開伺服器。

## 家前收費停車場

車庫前五格停車場已往西／南擴充：每格約 7.5m 深 × 3.8m 寬，格前通道約 14m
保留迴轉半徑，東側閘門開口 5.6m。進場靠近閘門自動抬桿；出場未繳費時閘門
不抬桿，駕駛座提示與情境鍵顯示「🎫 繳停車費 NT$30」，繳費後才放行
（NT$30／次為目前遊戲設定，可再調整）。點車格自動停車會先在閘門前對正、
穿過開口，再以約 6m 半徑弧線轉入格內，圍籬、閘門、繳費機、販賣機與已停車輛
都有碰撞，不應穿越。

## 第三方 3D 模型（來源與授權）

遊戲裡的單車和人物用的是現成模型，不是程式建的簡單模型：

| 模型 | 檔案 | 來源 | 授權 |
| --- | --- | --- | --- |
| 登山單車（Mountain Bike，29 吋硬尾） | `assets/models/mountain_bike.glb` | vinish.dev — https://vinish.dev/free-3d-models/bicycles | CC BY 4.0（車架改色為薄荷綠） |
| 公路單車手（Road Cyclist） | `assets/models/cyclist.glb` | vinish.dev — https://vinish.dev/free-3d-models/athletes | CC BY 4.0 |
| 站立人物（Footballer） | `assets/models/standing_person.glb` | vinish.dev — https://vinish.dev/free-3d-models/athletes | CC BY 4.0 |
| 男主角（年輕男生，薄荷綠露營襯衫） | `assets/models/hero_man.glb` | Ara 3D Gen — https://ara3dgen.com/（MakeHuman 資料集產生） | CC0（貼圖縮至 512px；棒球帽等服飾為程式建、掛骨頭） |
| 女主角（年輕女生，陶土色露營襯衫） | `assets/models/hero_woman.glb` | Ara 3D Gen — https://ara3dgen.com/（MakeHuman 資料集產生） | CC0（貼圖縮至 512px；服飾同上） |
| 全家便利商店（FamilyMart Style Store） | `assets/models/familymart_store.glb` | Mo 自製（3D 模型軟體建模） | Mo 本人作品 enhanced 版（2026-12-17 再重繪 256px 細緻 PBR 貼圖：商品包裝標籤／條碼、地磚、拉絲金屬、木紋、玻璃反光；原檔多數 mesh 未掛場景節點，已修復並依材質合併、補法線、自動門玻璃改遊戲滑開門；店寬放大 1.38 倍讓第三人稱走道可走） |
| 7-Eleven 便利商店（7-Eleven Convenience Store） | `assets/models/seven_store.glb` | Mo 自製（3D 模型軟體建模） | Mo 本人作品 enhanced 版（2026-12-17 再重繪 256px 細緻 PBR 貼圖：商品包裝標籤／條碼、地磚、拉絲金屬、木紋、玻璃反光；孤兒 mesh 已修復並依材質合併、補法線、自動門玻璃改遊戲滑開門；店寬放大 1.38 倍讓第三人稱走道可走） |
| 人形機器人（Humanoid Robot，MAZY AI 服務員） | `assets/models/mazy_robot.glb` | vinish.dev — https://vinish.dev/free-3d-models/robots | CC BY 4.0（加 MAZY AI 胸屏、藍眼睛、五指） |
| 工業機器手臂（Industrial Robot Arm，咖啡手臂） | `assets/models/coffee_robot_arm.glb` | vinish.dev — https://vinish.dev/free-3d-models/robots | CC BY 4.0（改色為銀色） |
| 停放車輛（Hot Hatchback） | `assets/models/parked_car_hatchback.glb` | vinish.dev — https://vinish.dev/free-3d-models/realistic-cars | CC BY 4.0（減面 112k→25k tris、貼圖 512px、逐台改色） |
| 棒球帽（Black Baseball Cap，男女主角） | `assets/models/baseball_cap.glb` | Mint — https://mint.gg/free-3d-models/black-baseball-cap | CC0（減面 19,438→約 4.3k tris、貼圖 256px、改色薄荷綠／米白） |
| 停放車輛（Luxury SUV） | `assets/models/parked_car_suv.glb` | vinish.dev — https://vinish.dev/free-3d-models/realistic-cars | CC BY 4.0（減面 129k→26k tris、貼圖 512px、逐台改色） |

- CC BY 4.0 的標示（遊戲裡也有同樣的標示）：`"Road Cyclist" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0`、`"Footballer" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0`、男女主角由 Ara 3D Gen 以 MakeHuman CC0 資料集產生（CC0，https://ara3dgen.com/）、`"Mountain Bike" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0`（車架改色）、`"Humanoid Robot" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0`（加 MAZY AI 胸屏等）、`"Industrial Robot Arm" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0`（改色為銀色）、`"Hot Hatchback" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0`（減面／改色）、`"Luxury SUV" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0`（減面／改色）。
- 改動：登山單車車架和車衣／球衣換色成薄荷綠（跟露營車同色）；站立人物的球衣、短褲、襪子、釘鞋也換了色。
- 面數（2026-12-13 實測 GLB）：Mountain Bike 91,185 tris、Road Cyclist 17,316 tris、Footballer 13,880 tris，合計 122,381 tris。登山單車明顯高於先前每模型 20k tris 的 iPad 效能預算，真實 iPad 幀率待 Mo 實測；若卡頓，優先做保外形與胎紋的減面／LOD，不要直接換回不真實的舊單車。
- 這些模型檔案可以依 CC BY 4.0 再分享，放上 GitHub 沒有問題；但請保留本節的標示，不要刪掉 CC BY 作者資訊。
