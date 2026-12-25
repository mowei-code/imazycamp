/**
 * 版權版本（Mo 2026-12-23 指定）
 *
 * 首頁「開始旅程」下方白色小字顯示：
 *   版權宣告：imazylab v.009
 *
 * 以後每次更新版本，只改下面這一個常數並遞增一位：
 *   v.001 → v.002 → v.003 → v.004 → v.005 → v.006 → v.007 → v.008 → v.009 → … → v.013 …
 * 首頁文字由 main.ts 讀這個常數填入，不要在其他地方再寫死版本號，
 * 避免首頁、說明或備份名稱出現不同版本。
 * index.html 裡的同字串只是 bundle 載入前的靜態備援，
 * 遞增時若只改這裡，JS 載入後仍會以這裡為準覆寫首頁文字。
 *
 * CarPlay 遙控器（Mo 2026-12-23 補充）頁尾同樣顯示版權宣告：
 * 遊戲內建遙控頁（src/carplay.ts）直接讀 COPYRIGHT_NOTICE 自動跟上；
 * 獨立遙控頁 assets/remote.html 是自包含靜態頁、讀不到常數，
 * 遞增時必須手動同步該檔頁尾文字與 mazylab-remote-sync 標記，
 * 並在 Mo 批准後同步 GitHub 備援頁（mazylab-carplay-remote），
 * 三處（首頁、本地遙控、備援遙控）版本必須一致。
 */
export const GAME_VERSION = 'v.017';

/** 首頁版權宣告完整文字（唯一來源）。 */
export const COPYRIGHT_NOTICE = `版權宣告：imazylab ${GAME_VERSION}`;
