import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

/**
 * 本地 Vite 設定（`npm run dev` / `npm run build` / `npm run preview`）。
 *
 * 2026-12-11 註：index.html 以前引用 Pillowfort 的 dist/bundle.js，舊 plugin
 * 用 transformIndexHtml（order: 'pre'）在提供頁面時把它換成 /src/main.ts，
 * 但 Vite 6.4+ 的優化器在啟動時會先掃描「原始、還沒轉換過的」index.html，
 * 看到不存在的 dist/bundle.js 就直接報錯，第一次 `npm run dev` 會看到錯誤
 * 遮罩／空白頁（重新整理後才正常，因為那時轉換已經生效）。
 * 治本做法是把 index.html 直接改成 Vite 標準入口 /src/main.ts，dist/bundle.js
 * 本來就沒有任何 script 會產生它（build 產出的是 dist/assets/index-*.js），
 * 也沒有任何程式碼真的用到 Pillowfort storage（只用 localStorage＋記憶體備援），
 * 所以拿掉引用不會影響遊戲功能。這個 plugin 現在只負責把 assets 複製到 dist。
 */
function localViteAssetsPlugin() {
  let isBuild = false;
  let rootDir = process.cwd();
  let outDir = 'dist';

  return {
    name: 'local-vite-assets',
    configResolved(config) {
      isBuild = config.command === 'build';
      rootDir = config.root;
      outDir = config.build.outDir;
    },
    closeBundle() {
      if (!isBuild) return;
      const srcAssets = path.resolve(rootDir, 'assets');
      const destAssets = path.resolve(rootDir, outDir, 'assets');
      if (fs.existsSync(srcAssets)) {
        fs.cpSync(srcAssets, destAssets, { recursive: true });
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [localViteAssetsPlugin()],
  // dev 效能（2026-12-16）：大套件預先打包，避免首次載入/重新整理時
  // Vite 逐一轉換未壓縮模組（本機 dev 比 build 版慢的主因之一）。
  // 注意 dev 本來就未壓縮、含除錯資訊，測效能請用 build + preview。
  optimizeDeps: {
    include: ['three', 'howler', 'peerjs', 'qrcode-generator'],
  },
  server: {
    // host:true 讓 npm run dev 顯示區網（Network）網址，手機同 Wi-Fi
    // 掃 QR 才能連本機 assets/remote.html（localhost 只連到手機自己）。
    host: true,
    port: 5173,
    warmup: { clientFiles: ['./src/main.ts'] },
  },
  preview: {
    host: true,
    port: 4173,
  },
});
