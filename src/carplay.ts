import {
  RADIO_STATIONS,
  PODCAST_SHOWS,
  PODCAST_SNAPSHOT_DATE,
  radioPlayer,
  type PodcastEpisode,
  type PodcastShow,
  type RadioBand,
} from './radio';
import { Peer, type DataConnection } from 'peerjs';
import qrcode from 'qrcode-generator';
import { COPYRIGHT_NOTICE } from './version';

export interface CarPlayTrackDef {
  title: string; artist: string; icon: string;
  theme?: boolean; durationSec?: number;
  lyrics?: { section: string; lines: string[] }[];
  /** 每行歌詞實際演唱起始秒數（音訊分析對齊，2026-12-13），與 lyrics 攤平後同序。 */
  lyricStarts?: number[];
}
export const CARPLAY_TRACKS: CarPlayTrackDef[] = [
  {
    title: '夕陽單車道', artist: '主題曲・mowei', icon: '🚲', theme: true, durationSec: 135,
    // 2026-12-21 ffmpeg 人聲 onset 逐行核對：原時間軸系統性早約 0.4s
    // （人聲能量/中心聲道比例 crossing 中位數 +0.41s），整體後移 0.40s；
    // 《卡撘車趣》同法中位數約 0s，維持原 starts。歌詞文字不變。
    lyricStarts: [19.08, 23.18, 27.96, 32.44, 38.02, 42.58, 47.32, 50.96, 56.16, 60.2, 64.98, 69.62, 93.5, 98.1, 102.68, 106.68, 111.58, 116.56],
    lyrics: [
      { section: 'Chorus', lines: ['夕陽單車道，陪我慢慢繞', '社子島的風，把煩惱吹跑', '珊瑚橘的車衣，迎著天色燒', '按下開始，今天就出發了'] },
      { section: 'Verse 1', lines: ['高樓一扇扇亮起金色的窗', '河水映著紅霞，路面還留著光', '戴好紅盔，握緊車把向前闖', '輪胎掠過樹影，心也變得寬敞'] },
      { section: 'Chorus', lines: ['夕陽單車道，陪我慢慢繞', '社子島的風，把煩惱吹跑', '珊瑚橘的車衣，迎著天色燒', '按下開始，今天就出發了'] },
      { section: 'Verse 2', lines: ['日夜和晴雨，都等我來挑', '自然的聲音，沿著河岸環繞', '踩過一段暮色，星星就亮了', '這條路有多遠，我就騎到多好'] },
      { section: 'Outro', lines: ['夕陽單車道，陪我慢慢繞', '明天還要來，沿著河風跑'] },
    ],
  },
  {
    title: '卡撘車趣', artist: '主題曲・mowei', icon: '🚐', theme: true, durationSec: 146,
    lyricStarts: [16.27, 19.79, 23.18, 27.08, 30.69, 34.07, 38.97, 42.95, 46.82, 50.22, 54.77, 58.85, 62.95, 67.71, 72.28, 75.65, 80.47, 84.78, 89.57, 93.19, 97.14, 101.22, 104.98, 108.41, 112.45, 115.88, 120.89, 124.78, 129.97, 133.62],
    lyrics: [
      { section: 'Verse 1', lines: ['巷仔口等車，日頭照褲跤', '阿伯笑咧問：欲去佗位跤？', '車門開一下，朋友攏坐好', '講笑講甲袂煞，沿路風咧搖'] },
      { section: 'Pre-Chorus', lines: ['你坐窗仔邊，我坐你隔壁', '講著彼條路，心情就輕輕'] },
      { section: 'Chorus', lines: ['卡撘車趣，咱做伙出發', '轉過兩條街，笑聲滿車廂', '卡撘車趣，沿路看風景', '有你坐佇邊，去哪攏歡喜'] },
      { section: 'Verse 2', lines: ['市場買的芭樂，分你一半食', '站牌若過頭，咱就笑一下', '司機叔仔講：慢慢來免急', '目的地猶未到，故事先開始'] },
      { section: 'Pre-Chorus', lines: ['你指遠遠山，我看窗外田', '普通一段路，變做好時光'] },
      { section: 'Chorus', lines: ['卡撘車趣，咱做伙出發', '轉過兩條街，笑聲滿車廂', '卡撘車趣，沿路看風景', '有你坐佇邊，去哪攏歡喜'] },
      { section: 'Bridge', lines: ['若是落雨天，就共傘仔開', '若是天暗落，就閣坐一擺', '車停佇彼站，咱猶講袂煞', '明仔載相招，閣來行一逝'] },
      { section: 'Final Chorus', lines: ['卡撘車趣，咱做伙出發', '轉過兩條街，笑聲滿車廂', '卡撘車趣，沿路看風景', '有你坐佇邊，去哪攏歡喜'] },
      { section: 'Outro', lines: ['卡撘車趣，笑聲一路去', '下擺閣相招，咱再來坐車'] },
    ],
  },
  { title: '露營輕音樂・金黃公路', artist: 'CarPlay 露營音樂電台', icon: '🎸' },
  { title: '海浪聲・金黃沙灘', artist: '海岸環境音', icon: '🌊' },
  { title: '森林鳥鳴・松林清晨', artist: '松林環境音', icon: '🐦' },
  { title: '營火劈啪・星空夜話', artist: '營火環境音', icon: '🔥' },
  { title: '雨聲・帳篷夜雨', artist: '雨夜環境音', icon: '🌧' },
  { title: '爵士咖啡館・午後拿鐵', artist: '慢板爵士', icon: '☕' },
];

/** 卡拉 OK 歌詞時間軸：逐行實際演唱起始時間（Whisper 語音對齊＋人聲能量段落分析），
 *  不再段落均分估算。前奏／間奏顯示歌名或上一行，跳播直接依時間查表。 */
export function lyricLineAt(track: CarPlayTrackDef, elapsedSec: number, durationSec: number): { section: string; line: string; index: number; total: number } | null {
  if (!track.lyrics) return null;
  const flat: { section: string; line: string }[] = [];
  for (const sec of track.lyrics) for (const line of sec.lines) flat.push({ section: sec.section, line });
  const starts = track.lyricStarts;
  if (starts && starts.length === flat.length) {
    if (elapsedSec < starts[0]) return { section: '♪', line: `${track.title} — ${track.artist}`, index: -1, total: flat.length };
    let idx = 0;
    for (let i = 0; i < starts.length; i++) if (elapsedSec >= starts[i]) idx = i;
    return { section: flat[idx].section, line: flat[idx].line, index: idx, total: flat.length };
  }
  const intro = Math.min(10, durationSec * 0.07);
  if (elapsedSec < intro) return { section: '♪', line: `${track.title} — ${track.artist}`, index: -1, total: flat.length };
  const pos = ((elapsedSec - intro) / Math.max(1, durationSec * 0.98 - intro)) * flat.length;
  const idx = Math.min(flat.length - 1, Math.max(0, Math.floor(pos)));
  return { section: flat[idx].section, line: flat[idx].line, index: idx, total: flat.length };
}
export function lyricWindow(track: CarPlayTrackDef, elapsedSec: number, durationSec: number): { section: string; lines: { text: string; active: boolean }[] } | null {
  const cur = lyricLineAt(track, elapsedSec, durationSec);
  if (!cur || !track.lyrics) return null;
  const flat: string[] = [];
  for (const sec of track.lyrics) for (const line of sec.lines) flat.push(line);
  if (cur.index < 0) return { section: '♪ 前奏', lines: [{ text: cur.line, active: true }, { text: flat[0] ?? '', active: false }, { text: flat[1] ?? '', active: false }] };
  const from = Math.max(0, cur.index - 2);
  const to = Math.min(flat.length, cur.index + 3);
  return { section: cur.section, lines: flat.slice(from, to).map((text, i) => ({ text, active: from + i === cur.index })) };
}

export type CarPlayOverlayPage = 'music' | 'nav' | 'control' | 'autopilot';
export type CarPlayMusicMode = 'light' | 'ocean' | 'mix';

export interface CarPlayOverlayState {
  /** CarPlay 螢幕電源（手機遙控器電源鍵同步用）。 */
  powerOn: boolean;
  timeText: string;
  batteryPct: number;
  solarWatts: number;
  solarStatus: string;
  loadWatts: number;
  headlightsOn: boolean;
  interiorLightOn: boolean;
  awningExtended: boolean;
  hazardOn: boolean;
  handbrakeOn: boolean;
  windowTintOn: boolean;
  windowTintPct: number;
  wipersOn: boolean;
  engineOn: boolean;
  raining: boolean;
  musicPlaying: boolean;
  musicMode: CarPlayMusicMode;
  musicVolume: number;
  musicTitle: string;
  musicArtist: string;
  musicProgress: number;
  musicTrackIdx: number;
  musicRepeat: 'list' | 'single' | 'shuffle';
  musicElapsedSec: number;
  musicDurationSec: number;
  musicMuted: boolean;
  locationName: string;
  headingText: string;
  headingDeg: number;
  speedKmh: number;
  destination: string;
  destinationDistanceM: number;
  vanX: number;
  vanZ: number;
  /** 接近自動停車場時的閃爍提示（家前＋四座收費充電場）；不在附近為 null。 */
  nearbyParking: {
    id: string;
    name: string;
    distanceM: number;
    available: number;
    charging: boolean;
  } | null;
  /** 待繳停車費（Mo 2026-12-23）：任何繳費都顯示在 CarPlay，
   *  點「自動結清」即繳清開閘；無待繳為 null。 */
  parkingPayment: { id: string; name: string; amount: number } | null;
  autopilot: AutopilotOverlayState;
}

/** 附近自動停車場提示文字（大面板／遙控器／儀表小螢幕共用同一句）。 */
export function nearbyParkingText(alert: CarPlayOverlayState['nearbyParking']): string {
  if (!alert) return '';
  return `🅿 附近有自動停車場：${alert.name}・${Math.round(alert.distanceM)}m・空位 ${alert.available} 格${alert.charging ? '・⚡充電' : ''}`;
}

/** 自動駕駛設定頁狀態（main.ts 每幀餵入，與儀表按鈕／狀態列同一份）。 */
export interface AutopilotOverlayState {
  status: 'off' | 'driving' | 'paused';
  /** 目前所在路段：garage/highway 可停靠商店；campsite 山路換營地；none 不可啟動。 */
  context: 'garage' | 'highway' | 'campsite' | 'returning' | 'none';
  dest: 'beach' | 'mountain' | 'coastal' | 'home';
  /** 已勾選停靠點 id（familymart/seven/robotcafe）。 */
  stops: string[];
  /** 各停靠點是否還來得及停（已通過／不在本路段就不可勾）。 */
  stopAvailable: Record<string, boolean>;
  speedMode: 'slow' | 'normal' | 'fast';
  canStart: boolean;
  /** 不能啟動或目前狀態的說明文字。 */
  reason: string;
  remainingM: number;
  nextStopName: string | null;
  pausedStopName: string | null;
  /** 地圖上車的位置（0..1 沿路線進度，畫小車標記用）。 */
  routeProgress01: number;
  /** 附近可自動停車的格子（近到遠）；點選就自動停入。 */
  autoPark: { id: string; label: string; distM: number; occupied: boolean }[];
  /** 自動停車目前能不能用／為什麼不能（大按鈕副標，永遠顯示）。 */
  autoParkNote: string;
}

export interface CarPlayOverlayCallbacks {
  onToggleHeadlights: () => void;
  onToggleInteriorLight: () => void;
  onToggleAwning: () => void;
  onToggleHazard: () => void;
  onToggleHandbrake: () => void;
  onToggleWindowTint: () => void;
  onToggleWipers: () => void;
  onToggleEngine: () => void;
  onMusicToggle: () => void;
  onMusicPrev: () => void;
  onMusicNext: () => void;
  onMusicMode: (mode: CarPlayMusicMode) => void;
  onMusicVolume: (volume: number) => void;
  onMusicSelect: (idx: number) => void;
  onMusicRepeatCycle: () => void;
  onMusicSeek: (frac: number) => void;
  onAutopilotDest: (dest: 'beach' | 'mountain' | 'coastal' | 'home') => void;
  onAutopilotToggleStop: (stopId: string) => void;
  onAutopilotSpeed: (mode: 'slow' | 'normal' | 'fast') => void;
  onAutopilotStart: () => void;
  onAutopilotContinue: () => void;
  onAutopilotCancel: () => void;
  onAutoPark: (stallId: string) => void;
  /** CarPlay 自動結清停車費（五座智慧停車場統一）。 */
  onPayParking: () => void;
  onClose: () => void;
  onPowerOff: () => void;
  /** 手機遙控器按電源開啟時（不開大面板，只亮車上小螢幕）。 */
  onPowerOn?: () => void;
  /** 車內電視娛樂模式的 YouTube 鍵：跳出 YouTube 播放視窗（Mo 2026-12-24）。 */
  onYouTube?: () => void;
}

const STYLE = `
#carplay-overlay{position:fixed;inset:0;z-index:80;display:none;align-items:center;justify-content:center;background:rgba(5,10,16,.38);backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);font-family:system-ui,-apple-system,"PingFang TC","Microsoft JhengHei",sans-serif}
#carplay-overlay.open{display:flex}
#carplay-overlay.entertainment{background:rgba(5,10,16,.18);backdrop-filter:none;-webkit-backdrop-filter:none}
#carplay-overlay.entertainment .cp-panel{width:min(680px,88vw);max-height:82vh}
#carplay-overlay.entertainment [data-page="control"],#carplay-overlay.entertainment [data-page="autopilot"]{display:none}
#carplay-overlay [data-cp="youtube"]{display:none}
#carplay-overlay.entertainment [data-cp="youtube"]{display:block;background:#c81e1e;color:#fff}
.cp-panel{width:min(940px,95vw);max-height:94vh;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;touch-action:pan-y;display:grid;grid-template-columns:104px minmax(0,1fr);gap:18px;background:rgba(13,18,27,.94);border:1px solid rgba(255,255,255,.18);border-radius:28px;padding:22px;color:#f4f7fb;box-shadow:0 28px 80px rgba(0,0,0,.55)}
.cp-rail{display:flex;flex-direction:column;gap:12px}
.cp-time{font-size:28px;font-weight:800;line-height:1}
.cp-batt{align-self:flex-start;background:#123d2a;color:#65f0a4;border-radius:999px;padding:4px 10px;font-weight:700;font-size:14px}
.cp-navbtn{border:0;border-radius:16px;background:#242b36;color:#e8eef6;padding:14px 6px;font-size:17px;font-weight:700;cursor:pointer;min-height:64px}
.cp-navbtn.active{background:#1f7ae0;color:white}
.cp-navbtn:active,.cp-card:active,.cp-round:active{transform:scale(.97)}
.cp-return{margin-top:auto;background:#3a2027;color:#ffb4ab}
.cp-page{display:none;min-width:0;max-width:100%;overflow-x:hidden}
.cp-page.active{display:block}
.cp-head{display:flex;justify-content:space-between;gap:16px;align-items:baseline;margin-bottom:16px;min-width:0}
.cp-title{font-size:25px;font-weight:800;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-sub{color:#aeb9c6;font-size:15px;flex:none}
.cp-cards{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
.cp-card{border:1px solid rgba(255,255,255,.13);border-radius:18px;background:#252c37;color:#f4f7fb;padding:22px 12px;min-height:112px;cursor:pointer;font-size:20px;font-weight:800}
.cp-card small{display:block;margin-top:9px;color:#aeb9c6;font-size:15px;font-weight:600}
.cp-card.on{background:#14532d;border-color:#4ade80}
.cp-card.warn.on{background:#7f1d1d;border-color:#f87171}
.cp-card.on small{color:#bbf7d0}.cp-card.warn.on small{color:#fecaca}
.cp-power{margin-top:16px;background:#1b222d;border-radius:18px;padding:18px}
.cp-power-row{display:flex;justify-content:space-between;font-weight:800;font-size:18px}
.cp-bar{height:12px;background:#39424f;border-radius:99px;overflow:hidden;margin:12px 0}
.cp-bar i{display:block;height:100%;background:linear-gradient(90deg,#22c55e,#86efac);border-radius:99px;transition:width .3s}
.cp-music{display:grid;grid-template-columns:158px 1fr;gap:24px;align-items:center}
.cp-cover{aspect-ratio:1;border-radius:22px;background:linear-gradient(145deg,#f6c453,#e11d48);display:flex;align-items:center;justify-content:center;font-size:92px}
.cp-track{font-size:32px;font-weight:850}.cp-artist{color:#aeb9c6;font-size:19px;margin:8px 0 20px}
.cp-controls{display:flex;align-items:center;gap:16px}
.cp-round{width:62px;height:62px;border-radius:50%;border:0;background:#2b3442;color:white;font-size:26px;cursor:pointer}
.cp-round.main{width:76px;height:76px;background:#f4f7fb;color:#111827;font-size:32px}
.cp-modes{display:flex;gap:10px;margin:22px 0 16px;flex-wrap:wrap}
.cp-mode{border:0;border-radius:999px;padding:10px 18px;background:#2b3442;color:#dbe4ef;font-weight:750;cursor:pointer}
.cp-mode.active{background:#1f7ae0;color:white}
.cp-volume{display:flex;align-items:center;gap:12px;color:#aeb9c6;font-weight:700}
.cp-volume input{flex:1;min-width:0;accent-color:#38bdf8;height:34px}
.cp-map{position:relative;height:min(430px,52vh);border-radius:20px;overflow:hidden;background:linear-gradient(#2f6b45 0 48%,#d9b96f 48% 68%,#1d7fb8 68%)}
.cp-map:before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,transparent 0 39px,rgba(255,255,255,.09) 40px),repeating-linear-gradient(90deg,transparent 0 39px,rgba(255,255,255,.09) 40px)}
.cp-road{position:absolute;left:-5%;right:-5%;top:43%;height:18px;background:#8b8f8a;transform:rotate(-3deg);border-top:3px dashed #f8fafc}
.cp-place{position:absolute;transform:translate(-50%,-50%);background:rgba(10,16,24,.78);padding:4px 9px;border-radius:7px;font-weight:800;font-size:15px;white-space:nowrap}
.cp-marker{position:absolute;width:34px;height:34px;transform:translate(-50%,-50%);filter:drop-shadow(0 3px 5px rgba(0,0,0,.5));z-index:2}
.cp-marker:before{content:"";position:absolute;inset:2px;background:#38bdf8;clip-path:polygon(50% 0,100% 100%,50% 76%,0 100%)}
.cp-lyrics{margin-top:16px;background:linear-gradient(180deg,#17202d,#111827);border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:16px 20px;text-align:center;display:none}.cp-lyrics.show{display:block}.cp-lyrics .sec{color:#fbbf24;font-weight:800;font-size:14px;letter-spacing:2px;margin-bottom:8px}.cp-lyrics .line{color:#7d8ca3;font-size:19px;font-weight:700;line-height:1.75;transition:all .3s}.cp-lyrics .line.active{color:#fff;font-size:27px;font-weight:900;text-shadow:0 2px 18px rgba(56,189,248,.65)}
.cp-tracks{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:9px;margin-top:18px}
.cp-track-row{display:flex;align-items:center;gap:11px;text-align:left;border:1px solid rgba(255,255,255,.1);background:#1f2733;color:#e8eef6;border-radius:14px;padding:11px 13px;cursor:pointer;font-size:16px;font-weight:750;min-height:50px}
.cp-track-row small{display:block;color:#93a3b5;font-weight:600;font-size:13px;margin-top:2px}
.cp-track-row.active{background:#14532d;border-color:#4ade80;color:#fff}
.cp-track-row .eq{margin-left:auto;color:#4ade80;font-size:15px}
.cp-progress-wrap{display:flex;align-items:center;gap:10px;color:#93a3b5;font-size:14px;font-weight:700}
.cp-progress-wrap .cp-bar{flex:1;min-width:0;margin:0;cursor:pointer}
.cp-navinfo{display:grid;grid-template-columns:1fr 1fr;gap:8px 24px;background:#1b222d;border-radius:16px;padding:16px 18px;margin-top:14px;font-size:17px}
.cp-navinfo b{color:#fbbf24}
.cp-ap-map{position:relative;height:min(228px,31vh);border-radius:20px;overflow:hidden;background:linear-gradient(180deg,#17301f 0%,#1d3a28 55%,#8a6f3f 78%,#1d7fb8 100%)}
.cp-ap-map svg{position:absolute;inset:0;width:100%;height:100%}
.cp-ap-node{position:absolute;transform:translate(-50%,-50%);background:rgba(10,16,24,.82);border:1.5px solid rgba(255,255,255,.25);padding:4px 9px;border-radius:9px;font-weight:800;font-size:14px;white-space:nowrap;color:#dbe4ef;z-index:2}
.cp-ap-node.dest{border-color:#4ade80;background:rgba(20,83,45,.92);color:#fff}
.cp-ap-node.stop-on{border-color:#fbbf24;background:rgba(120,72,10,.92);color:#fff}
.cp-ap-node.dim{opacity:.45}
.cp-ap-van{position:absolute;transform:translate(-50%,-50%);font-size:26px;z-index:3;filter:drop-shadow(0 3px 5px rgba(0,0,0,.6))}
.cp-ap-group{margin-top:10px}
.cp-ap-label{font-weight:800;font-size:16px;color:#aeb9c6;margin-bottom:8px}
.cp-ap-row{display:flex;gap:10px;flex-wrap:wrap}
.cp-ap-btn{border:1.5px solid rgba(255,255,255,.16);border-radius:14px;background:#252c37;color:#f4f7fb;padding:11px 16px;font-size:16px;font-weight:800;cursor:pointer;min-height:50px}
.cp-ap-btn.active{background:#14532d;border-color:#4ade80}
.cp-ap-btn.stop.active{background:#7c4a03;border-color:#fbbf24}
.cp-ap-btn:disabled{opacity:.4;cursor:default}
.cp-ap-btn:active:not(:disabled){transform:scale(.97)}
.cp-ap-start{width:100%;margin-top:16px;border:0;border-radius:16px;background:#22c55e;color:#06280f;padding:17px;font-size:21px;font-weight:900;cursor:pointer;min-height:62px}
.cp-ap-start:disabled{background:#374151;color:#9ca3af;cursor:default}
.cp-ap-cancel{width:100%;margin-top:10px;border:0;border-radius:16px;background:#7f1d1d;color:#fecaca;padding:14px;font-size:18px;font-weight:850;cursor:pointer;min-height:54px}
.cp-ap-status{margin-top:12px;background:#1b222d;border-radius:14px;padding:13px 16px;font-size:16px;font-weight:700;color:#c7f9d8}
/* 自動停車獨立功能卡（2026-12-15 Mo：原本埋在捲動最下方看不見）：
   放在自動駕駛頁最上方，頁面打開第一眼就看到大按鈕＋附近格子。 */
.cp-autopark-card{border:2px solid #38bdf8;background:linear-gradient(145deg,#0c2a42,#10283d);border-radius:20px;padding:14px;margin-bottom:14px}
.cp-autopark-main{width:100%;border:0;border-radius:16px;background:#0284c7;color:#fff;padding:16px;font-size:24px;font-weight:900;cursor:pointer;min-height:72px;text-align:center}
.cp-autopark-main small{display:block;margin-top:5px;font-size:15px;font-weight:750;color:#bae6fd}
.cp-autopark-main:disabled{background:#374151;color:#d1d5db;cursor:default}
.cp-autopark-main:disabled small{color:#fbbf24}
.cp-autopark-main:active:not(:disabled){transform:scale(.98)}
.cp-autopark-label{font-weight:850;font-size:16px;color:#bae6fd;margin:12px 0 8px}
.cp-autopark-row{display:flex;gap:10px;flex-wrap:wrap}
.cp-autopark-stall{border:1.5px solid #38bdf8;border-radius:14px;background:#123a56;color:#f0f9ff;padding:12px 16px;font-size:16px;font-weight:850;cursor:pointer;min-height:54px}
.cp-autopark-stall:disabled{opacity:.45;cursor:default;border-color:rgba(255,255,255,.2);background:#252c37}
.cp-autopark-stall:active:not(:disabled){transform:scale(.97)}
.cp-autopark-empty{color:#fde68a;font-size:16px;font-weight:750;padding:6px 2px}
/* 接近自動停車場閃爍提示：固定在 CarPlay 大面板上方，不推擠控制項。 */
.cp-parking-alert{position:fixed;top:max(12px,env(safe-area-inset-top));left:calc(50% + 72px);transform:translateX(-50%);z-index:95;width:min(700px,calc(94vw - 144px));box-sizing:border-box;display:none;pointer-events:none;text-align:center;border:2.5px solid #fbbf24;border-radius:18px;padding:10px 16px;font-size:clamp(16px,2.6vw,22px);line-height:1.35;font-weight:950;color:#fff7d6;background:rgba(120,72,10,.96);box-shadow:0 14px 42px rgba(0,0,0,.5);animation:cp-parking-flash .9s ease-in-out infinite alternate}
.cp-parking-alert.show{display:block}
.cp-paybar{position:fixed;top:max(12px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:96;width:min(720px,94vw);box-sizing:border-box;display:none;align-items:center;gap:12px;border:2.5px solid #4ade80;border-radius:18px;padding:12px 16px;color:#ecfdf5;background:rgba(6,60,38,.97);box-shadow:0 14px 42px rgba(0,0,0,.55);font-family:system-ui,-apple-system,"PingFang TC","Microsoft JhengHei",sans-serif}
.cp-paybar.show{display:flex}
.cp-paybar-text{flex:1;font-size:clamp(16px,2.6vw,21px);line-height:1.35;font-weight:950}
.cp-paybar button{border:0;border-radius:14px;background:#16a34a;color:#fff;padding:14px 20px;font-size:clamp(16px,2.6vw,20px);font-weight:950;cursor:pointer;min-height:56px;white-space:nowrap}
.cp-paybar button:active{transform:scale(.97)}
@keyframes cp-parking-flash{from{background:rgba(120,72,10,.96);border-color:#fbbf24;box-shadow:0 0 0 rgba(251,191,36,0)}to{background:rgba(2,105,161,.97);border-color:#7dd3fc;box-shadow:0 0 34px rgba(56,189,248,.85)}}
/* 遙控器圖碼選單：電源鍵旁「遙控器」，點開跳出圖碼。 */
.cp-navbtn.remote{background:#0c2a42;color:#bae6fd;border:1.5px solid #38bdf8}
.cp-navbtn.remote.connected{background:#14532d;color:#bbf7d0;border-color:#4ade80}
.cp-remote-modal{position:fixed;inset:0;z-index:90;display:none;align-items:center;justify-content:center;background:rgba(3,7,12,.62);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);font-family:system-ui,-apple-system,"PingFang TC","Microsoft JhengHei",sans-serif}
.cp-remote-modal.open{display:flex}
.cp-remote-card{width:min(460px,96vw);max-height:94vh;overflow-y:auto;background:#101722;border:1.5px solid rgba(125,211,252,.5);border-radius:26px;padding:18px 20px;color:#f4f7fb;text-align:center;box-shadow:0 28px 80px rgba(0,0,0,.6)}
.cp-remote-card h2{margin:0 0 6px;font-size:26px;font-weight:900}
.cp-remote-card p{margin:8px 0;color:#aeb9c6;font-size:15px;line-height:1.65;font-weight:650}
.cp-remote-mark{background:#fff;border-radius:14px;padding:10px;display:inline-block;line-height:0;margin:10px 0 4px}
.cp-remote-mark svg{width:min(340px,80vw);height:auto;display:block}
.cp-remote-status{border-radius:14px;background:#1b222d;padding:12px 14px;font-size:16px;font-weight:800;color:#bae6fd;margin:12px 0}
.cp-remote-status.ok{background:#14532d;color:#bbf7d0}
.cp-remote-status.err{background:#7f1d1d;color:#fecaca}
.cp-remote-hint{font-size:14px;color:#aeb9c6;font-weight:700;line-height:1.6;margin:6px 0 2px}
.cp-remote-actions{display:flex;gap:10px;margin-top:16px;flex-wrap:wrap}
.cp-remote-actions button{flex:1;min-width:120px;border:0;border-radius:14px;padding:14px 10px;font-size:16px;font-weight:850;cursor:pointer;min-height:54px;background:#252c37;color:#f4f7fb}
.cp-remote-actions button.primary{background:#0284c7;color:#fff}
.cp-remote-actions button.danger{background:#7f1d1d;color:#fecaca}
.cp-remote-actions button:active{transform:scale(.97)}
@media(max-width:640px){.cp-ap-node{font-size:11px;padding:3px 6px}.cp-ap-btn{font-size:15px;padding:11px 13px;min-height:50px}.cp-ap-map{height:min(230px,34vh)}}
.cp-radio-now{background:linear-gradient(145deg,#17263a,#111827);border:1px solid rgba(56,189,248,.35);border-radius:20px;padding:18px 20px;margin-bottom:14px;min-width:0;max-width:100%;overflow:hidden}
.cp-radio-freq{font-size:40px;font-weight:900;line-height:1.05;color:#7dd3fc}
.cp-radio-name{font-size:22px;font-weight:850;margin-top:4px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-radio-status{color:#aeb9c6;font-size:15px;font-weight:650;margin:6px 0 12px;min-height:20px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-radio-status.err{color:#fca5a5}
.cp-live{display:inline-block;background:#dc2626;color:#fff;border-radius:6px;padding:1px 8px;font-size:13px;font-weight:900;letter-spacing:1px;vertical-align:2px}
.cp-radio-tabs{display:flex;gap:10px;margin:14px 0 12px;flex-wrap:wrap}
.cp-radio-tab{border:1.5px solid rgba(255,255,255,.16);border-radius:14px;background:#252c37;color:#f4f7fb;padding:12px 20px;font-size:17px;font-weight:850;cursor:pointer;min-height:54px}
.cp-radio-tab.active{background:#1f7ae0;border-color:#38bdf8;color:#fff}
.cp-radio-tab:active{transform:scale(.97)}
.cp-stations{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:9px;min-width:0}
.cp-station{display:flex;align-items:center;gap:11px;min-width:0;max-width:100%;overflow:hidden;text-align:left;border:1px solid rgba(255,255,255,.1);background:#1f2733;color:#e8eef6;border-radius:14px;padding:12px 13px;cursor:pointer;font-size:16px;font-weight:750;min-height:66px}
.cp-station>span:nth-child(2){min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cp-station small{display:block;color:#93a3b5;font-weight:600;font-size:13px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-station .freq{flex:none;margin-left:auto;color:#7dd3fc;font-weight:900;font-size:16px;white-space:nowrap;text-align:right}
.cp-station.active{background:#14532d;border-color:#4ade80;color:#fff}
.cp-station:disabled{opacity:.45;cursor:default}
.cp-station:active:not(:disabled){transform:scale(.98)}
.cp-pod-show{background:#1b222d;border:1px solid rgba(255,255,255,.09);border-radius:16px;padding:14px 16px;margin-bottom:11px;min-width:0;max-width:100%;overflow:hidden}
.cp-pod-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.cp-pod-name{font-size:19px;font-weight:850}
.cp-pod-host{color:#93a3b5;font-size:14px;font-weight:650}
.cp-pod-src{margin-left:auto;color:#7d8ca3;font-size:13px;font-weight:650}
.cp-pod-refresh{border:1px solid rgba(255,255,255,.2);background:#252c37;color:#dbe4ef;border-radius:999px;padding:7px 14px;font-size:14px;font-weight:750;cursor:pointer;min-height:40px}
.cp-pod-ep{display:flex;align-items:center;gap:11px;width:100%;min-width:0;max-width:100%;overflow:hidden;text-align:left;border:1px solid rgba(255,255,255,.09);background:#232b38;color:#e8eef6;border-radius:13px;padding:11px 13px;cursor:pointer;font-size:15px;font-weight:700;min-height:56px;margin-top:8px}
.cp-pod-ep small{display:block;color:#93a3b5;font-weight:600;font-size:13px;margin-top:2px}
.cp-pod-ep .ep-title{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.cp-pod-ep .freq{flex:none}
.cp-pod-ep.active{background:#14532d;border-color:#4ade80;color:#fff}
.cp-pod-ep:active{transform:scale(.99)}
.cp-radio-note{color:#7d8ca3;font-size:13px;font-weight:600;margin-top:12px;line-height:1.6}
@media(max-width:640px){.cp-stations{grid-template-columns:1fr}.cp-radio-freq{font-size:32px}}
@media(max-width:640px){.cp-tracks{grid-template-columns:1fr}.cp-panel{grid-template-columns:76px 1fr;padding:14px;gap:12px;border-radius:22px}.cp-time{font-size:21px}.cp-cards{grid-template-columns:1fr 1fr}.cp-card{min-height:92px;font-size:17px}.cp-music{grid-template-columns:112px 1fr;gap:14px}.cp-track{font-size:23px}.cp-title{font-size:20px}.cp-navinfo{grid-template-columns:1fr}}
`;

/** RSS 遠端文字進 innerHTML 前先跳脫，避免標題夾帶標籤。 */
function escHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

interface PodcastListState {
  episodes: PodcastEpisode[];
  source: 'live' | 'snapshot';
  note: string;
}

/** 手機遙控器指令（白名單；主機收到後逐項驗證才執行）。 */
export interface CarPlayRemoteCommand {
  type: string;
  value?: number | string;
  episode?: { showId: string; title: string; audioUrl: string; durationSec: number; pubDate: string };
}

interface RemoteEnvelope {
  kind: 'hello' | 'command' | 'state' | 'ack';
  id?: string;
  command?: CarPlayRemoteCommand;
  state?: CarPlayOverlayState;
  radio?: typeof radioPlayer.state;
  seq?: number;
}

// 連線代號字母表：避開易混淆的 0/O、1/I/L，手機開啟也好辨識。
const REMOTE_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function remoteRoomToken(): string {
  // 8 碼連線代號（31^8 ≈ 8.5e11 組合，短效連線猜測不可行）。
  // 連線代號只放在 圖碼連結裡（遊戲公開連結 ?r=CODE#r=CODE），
  // 使用者不必輸入（2026-12-16 Mo 明確要求）。
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => REMOTE_CODE_ALPHABET[b % REMOTE_CODE_ALPHABET.length]).join('');
}

/** 正規化連線代號：去空白/連字號、轉大寫；舊版 16–64 hex 連線代號亦接受。 */
export function normalizeRemoteCode(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw.replace(/[\s-]/g, '').toUpperCase();
  if (/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/.test(cleaned)) return cleaned;
  if (/^[A-F0-9]{16,64}$/.test(cleaned)) return cleaned.toLowerCase();
  return '';
}

function formatRemoteCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

const REMOTE_CODE_STORAGE_KEY = 'mazy-carplay-remote-room';

/**
 * 多重偵測遙控連線代號（2026-12-15 Mo 開啟圖碼 進主頁閃爍後加強）：
 * 1) ?r= / ?carplay-remote= 查詢參數；2) #r= / #/r/ / #carplay-remote=
 * hash（App 剝參數時 hash 常保留）；3) 同分頁 sessionStorage（App 內
 * webview 重載剝掉網址時，10 分鐘內仍進遙控頁，不閃主頁）。
 */
function detectRemoteCode(): string {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = normalizeRemoteCode(params.get('r') ?? params.get('carplay-remote'));
  if (fromQuery) return fromQuery;
  const hash = window.location.hash.replace(/^#\/?/, '');
  const hashParams = new URLSearchParams(hash.includes('=') ? hash : '');
  const fromHash =
    normalizeRemoteCode(hashParams.get('r') ?? hashParams.get('carplay-remote')) ||
    normalizeRemoteCode((hash.match(/(?:^|\/)r\/([A-Za-z0-9-]{8,64})/) || [])[1]) ||
    normalizeRemoteCode(hash);
  if (fromHash) return fromHash;
  try {
    const stored = JSON.parse(sessionStorage.getItem(REMOTE_CODE_STORAGE_KEY) || 'null') as
      | { k?: string; at?: number }
      | null;
    if (stored?.k && stored.at && Date.now() - stored.at < 10 * 60 * 1000) {
      return normalizeRemoteCode(stored.k);
    }
  } catch { /* sessionStorage 不可用就跳過 */ }
  return '';
}

function rememberRemoteCode(code: string): void {
  try {
    sessionStorage.setItem(REMOTE_CODE_STORAGE_KEY, JSON.stringify({ k: code, at: Date.now() }));
  } catch { /* 忽略 */ }
}

function forgetRemoteCode(): void {
  try { sessionStorage.removeItem(REMOTE_CODE_STORAGE_KEY); } catch { /* 忽略 */ }
}

/**
 * 即時訊息多通道（2026-12-15 Mo 實機開啟圖碼／輸入
 * 連線代號都停在「未連線」後新增）。PeerJS/WebRTC 需要連線服務
 * 加上兩台裝置 ICE 直連，在 App 內 webview＋家用 NAT 下容易卡在
 * 15 秒逾時（手機畫面正是通用逾時訊息、非 peer-unavailable，
 * 代表連線代號沒錯、是直連沒建立）。MQTT 只需各自連上公開通道
 * 的 wss，不需裝置互連；同時連三家 broker、訊息全送，指令以 id
 * 去重、狀態以 seq 去重，任一條通就能操控。連線代號即 通道代號，
 * 知道連線代號者才能訂閱／發指令，與 PeerJS 連線代號同一信任模型。
 */
const REMOTE_MQTT_BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
  'wss://mqtt.eclipseprojects.io:443/mqtt',
];

function mqttEncodeString(v: string): Uint8Array {
  const body = new TextEncoder().encode(v);
  const out = new Uint8Array(2 + body.length);
  out[0] = (body.length >> 8) & 0xff;
  out[1] = body.length & 0xff;
  out.set(body, 2);
  return out;
}
function mqttPacket(type: number, body: Uint8Array): Uint8Array {
  const len: number[] = [];
  let n = body.length;
  do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 0x80; len.push(b); } while (n > 0);
  const out = new Uint8Array(1 + len.length + body.length);
  out[0] = type;
  out.set(len, 1);
  out.set(body, 1 + len.length);
  return out;
}
function mqttConcat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const part of parts) { out.set(part, off); off += part.length; }
  return out;
}

class RemoteMqtt {
  public onMessage: ((topic: string, payload: string) => void) | null = null;
  public onOpen: (() => void) | null = null;
  public onStatus: ((openCount: number) => void) | null = null;
  private sockets = new Map<string, WebSocket>();
  private buffers = new Map<string, Uint8Array>();
  private openBrokers = new Set<string>();
  private retryTimers = new Map<string, number>();
  private attempts = new Map<string, number>();
  private pingTimer = 0;
  private packetId = 1;
  private closed = false;
  private topics: string[] = [];
  private linkId: string;

  constructor(role: 'host' | 'phone') {
    const rand = Math.random().toString(36).slice(2, 10);
    this.linkId = `mazy-cp-${role}-${rand}`;
  }

  public get openCount(): number { return this.openBrokers.size; }

  public connect(topics: string[]): void {
    this.topics = topics;
    this.closed = false;
    for (const url of REMOTE_MQTT_BROKERS) this.connectBroker(url);
    window.clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(() => {
      for (const url of this.openBrokers) {
        try { this.sockets.get(url)?.send(mqttPacket(0xc0, new Uint8Array(0))); } catch { /* 下輪重連 */ }
      }
    }, 25000);
  }

  public publish(topic: string, payload: string, retain = false): number {
    const packet = mqttPacket(retain ? 0x31 : 0x30, mqttConcat([mqttEncodeString(topic), new TextEncoder().encode(payload)]));
    let sent = 0;
    for (const url of this.openBrokers) {
      const ws = this.sockets.get(url);
      if (ws && ws.readyState === WebSocket.OPEN) {
        try { ws.send(packet); sent++; } catch { /* 該 broker 之後自動重連 */ }
      }
    }
    return sent;
  }

  public close(): void {
    this.closed = true;
    window.clearInterval(this.pingTimer);
    for (const t of this.retryTimers.values()) window.clearTimeout(t);
    this.retryTimers.clear();
    for (const ws of this.sockets.values()) { try { ws.close(); } catch { /* 已關閉 */ } }
    this.sockets.clear();
    this.openBrokers.clear();
    this.buffers.clear();
  }

  private connectBroker(url: string): void {
    if (this.closed || this.sockets.has(url)) return;
    let ws: WebSocket;
    try { ws = new WebSocket(url, ['mqtt']); } catch { this.scheduleRetry(url); return; }
    ws.binaryType = 'arraybuffer';
    this.sockets.set(url, ws);
    this.buffers.set(url, new Uint8Array(0));
    ws.onopen = () => {
      // CONNECT：MQTT 3.1.1、clean session、keepalive 60 秒。
      const variable = mqttConcat([
        mqttEncodeString('MQTT'),
        new Uint8Array([4, 0x02, 0, 60]),
      ]);
      ws.send(mqttPacket(0x10, mqttConcat([variable, mqttEncodeString(this.linkId)])));
    };
    ws.onmessage = (e: MessageEvent) => {
      if (!(e.data instanceof ArrayBuffer)) return;
      const prev = this.buffers.get(url) ?? new Uint8Array(0);
      const merged = new Uint8Array(prev.length + e.data.byteLength);
      merged.set(prev); merged.set(new Uint8Array(e.data), prev.length);
      this.buffers.set(url, this.parsePackets(url, merged));
    };
    const drop = () => {
      if (this.sockets.get(url) === ws) this.sockets.delete(url);
      if (this.openBrokers.delete(url)) this.onStatus?.(this.openBrokers.size);
      this.scheduleRetry(url);
    };
    ws.onclose = drop;
    ws.onerror = () => { try { ws.close(); } catch { drop(); } };
  }

  private scheduleRetry(url: string): void {
    if (this.closed || this.retryTimers.has(url)) return;
    const attempt = (this.attempts.get(url) ?? 0) + 1;
    this.attempts.set(url, attempt);
    const delay = Math.min(15000, 1000 * 2 ** Math.min(attempt, 4)) + Math.random() * 800;
    this.retryTimers.set(url, window.setTimeout(() => {
      this.retryTimers.delete(url);
      this.connectBroker(url);
    }, delay));
  }

  private parsePackets(url: string, buf: Uint8Array): Uint8Array {
    let offset = 0;
    for (;;) {
      if (buf.length - offset < 2) break;
      let multiplier = 1; let remaining = 0; let pos = offset + 1; let digit = 0;
      do {
        if (pos >= buf.length) return buf.slice(offset);
        digit = buf[pos++];
        remaining += (digit & 0x7f) * multiplier;
        multiplier *= 128;
        if (multiplier > 128 ** 4) return new Uint8Array(0);
      } while ((digit & 0x80) !== 0);
      if (buf.length - pos < remaining) break;
      const type = buf[offset] >> 4;
      const qos = (buf[offset] >> 1) & 0x03;
      const body = buf.slice(pos, pos + remaining);
      offset = pos + remaining;
      if (type === 2) { // CONNACK
        if (body.length >= 2 && body[1] === 0) {
          this.openBrokers.add(url);
          this.attempts.delete(url);
          const pid = this.packetId++ & 0xffff || 1;
          const sub = mqttConcat([
            new Uint8Array([(pid >> 8) & 0xff, pid & 0xff]),
            ...this.topics.flatMap((t) => [mqttEncodeString(t), new Uint8Array([0])]),
          ]);
          try { this.sockets.get(url)?.send(mqttPacket(0x82, sub)); } catch { /* 重連時再訂 */ }
          this.onStatus?.(this.openBrokers.size);
          this.onOpen?.();
        } else {
          try { this.sockets.get(url)?.close(); } catch { /* 觸發重連 */ }
        }
      } else if (type === 3 && body.length >= 2) { // PUBLISH
        const topicLen = (body[0] << 8) | body[1];
        let p = 2 + topicLen;
        if (qos > 0) p += 2;
        if (p <= body.length) {
          const topic = new TextDecoder().decode(body.slice(2, 2 + topicLen));
          const payload = new TextDecoder().decode(body.slice(p));
          this.onMessage?.(topic, payload);
        }
      }
    }
    return buf.slice(offset);
  }
}

function remoteMqttTopics(room: string): { cmd: string; state: string } {
  return { cmd: `mazy-cp/${room}/cmd`, state: `mazy-cp/${room}/state` };
}

/**
 * QR 底址自動辨識（2026-12-16 Mo 指示）：同網域優先、備援頁。
 * - 本機 dev／LAN／Vercel／一般網域：QR 連同網域的 assets/remote.html
 *   （自包含遙控頁，隨 assets 一起部署；本機測試不必繞去 GitHub）。
 * - Muse 分享／預覽：App 會剝掉遊戲連結的 ?r=/#r= 參數、子路徑
 *   又 404、外部連線分享被擋（2026-12-15～16 實機證實），QR 改連
 *   專屬備援遙控頁。
 * - 非 http(s)／無法解析的入口：一律 備援頁，保證手機掃得到。
 * - 同網域頁若手機打不開，圖碼選單有手動切換 備援頁圖碼 的按鈕
 *   （主機端無法得知手機是否載入失敗，故備援切換交給使用者一鍵完成）。
 * 連線本身走 即時訊息通道（PeerJS/BroadcastChannel 備援），
 * 不要求手機與遊戲同源，換底址不影響連線代號與連線。
 */
const REMOTE_GITHUB_BASE =
  'https://mowei-code.github.io/mazylab-carplay-remote/';

export type RemoteHostKind = 'same-origin' | 'localhost' | 'github';

export interface RemoteBase {
  url: URL;
  kind: RemoteHostKind;
  /** true = 已用 備援頁（非同網域遙控頁）。 */
  fallback: boolean;
}

function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' ||
    host.endsWith('.localhost');
}

export function remoteBaseUrlFor(href: string, forceGithub = false): RemoteBase {
  const github = (): RemoteBase => ({
    url: new URL(REMOTE_GITHUB_BASE), kind: 'github', fallback: true,
  });
  if (forceGithub) return github();
  let current: URL;
  try { current = new URL(href); } catch { return github(); }
  if (current.protocol !== 'http:' && current.protocol !== 'https:') return github();
  const host = current.hostname.toLowerCase();
  // Muse 分享／預覽主機無法承載遙控頁（剝參數、子路徑 404）。
  if (host === 'muse.ai' || host.endsWith('.muse.ai')) return github();
  // 同網域遙控頁：與遊戲同目錄下的 assets/remote.html。
  const dir = current.pathname.endsWith('/')
    ? current.pathname
    : current.pathname.slice(0, current.pathname.lastIndexOf('/') + 1);
  return {
    url: new URL(`${current.origin}${dir}assets/remote.html`),
    kind: isLoopbackHost(host) ? 'localhost' : 'same-origin',
    fallback: false,
  };
}

export class CarPlayOverlayUI {
  private root: HTMLDivElement;
  // 'radio' 是面板內部頁（不進 CarPlayOverlayPage，避免動到 main.ts/vehicle.ts 型別）。
  private page: CarPlayOverlayPage | 'radio' = 'music';
  private state: CarPlayOverlayState | null = null;
  private apMapSignature = '';
  private apParkSignature = '';
  private callbacks: CarPlayOverlayCallbacks;
  private radioTab: 'stations' | 'podcasts' = 'stations';
  private radioBand: 'ALL' | RadioBand = 'ALL';
  private radioListSignature = '';
  private podcastLists = new Map<string, PodcastListState>();
  private podcastFetchStarted = false;
  // --- 手機遙控器主機（WebRTC DataChannel，PeerJS 雲端只做連線協調）---
  private remoteRoom = '';
  private remotePeer: Peer | null = null;
  private remoteConns = new Set<DataConnection>();
  private remoteBc: BroadcastChannel | null = null;
  private remoteBcClient = false;
  private remoteMqtt: RemoteMqtt | null = null;
  private remoteMqttClient = false;
  private remoteStateSeq = 0;
  private remoteStatusText = '';
  private remoteStatusKind: '' | 'ok' | 'err' = '';
  private remoteLastBroadcast = 0;
  private remoteBroadcastTimer = 0;
  private remoteAutoCloseTimer = 0;
  private remoteSeenCmdIds = new Set<string>();
  /** 使用者手動切換 備援頁圖碼（同網域遙控頁手機打不開時）。 */
  private remoteForceGithub = false;

  constructor(callbacks: CarPlayOverlayCallbacks) {
    this.callbacks = callbacks;
    if (!document.getElementById('carplay-overlay-style')) {
      const style = document.createElement('style');
      style.id = 'carplay-overlay-style';
      style.textContent = STYLE;
      document.head.appendChild(style);
    }
    this.root = document.createElement('div');
    this.root.id = 'carplay-overlay';
    this.root.innerHTML = `
      <div class="cp-parking-alert" data-cp="parking-alert" role="status" aria-live="polite"></div>
      <div class="cp-paybar" data-cp="paybar" role="status" aria-live="polite">
        <div class="cp-paybar-text" data-cp="paybar-text"></div>
        <button data-cp="pay-parking">🎫 自動結清</button>
      </div>
      <div class="cp-panel" role="dialog" aria-label="CarPlay">
        <div class="cp-rail">
          <div class="cp-time" data-cp="time">--:--</div>
          <div class="cp-batt" data-cp="batt">🔋 --%</div>
          <button class="cp-navbtn" data-page="music">♫<br>音樂</button>
          <button class="cp-navbtn" data-page="radio">📻<br>收音機</button>
          <button class="cp-navbtn" data-page="nav">🧭<br>導航</button>
          <button class="cp-navbtn" data-cp="youtube">▶<br>YouTube</button>
          <button class="cp-navbtn" data-page="control">🚐<br>車控</button>
          <button class="cp-navbtn" data-page="autopilot">🤖<br>自動駕駛</button>
          <button class="cp-navbtn" data-cp="poweroff">⏻<br>電源</button>
          <button class="cp-navbtn remote" data-cp="remote">📱<br>遙控器</button>
          <button class="cp-navbtn cp-return" data-cp="return">✕ 返回</button>
        </div>
        <div>
          <section class="cp-page" data-section="music">
            <div class="cp-head"><div class="cp-title">♫ CarPlay 露營音樂電台</div><div class="cp-sub">同步車內音響</div></div>
            <div class="cp-music">
              <div class="cp-cover">♪</div>
              <div>
                <div class="cp-track" data-cp="track">露營輕音樂・金黃公路</div>
                <div class="cp-artist" data-cp="artist">自由海岸電台</div>
                <div class="cp-progress-wrap"><span data-cp="elapsed">0:00</span><div class="cp-bar" data-cp="seekbar"><i data-cp="progress" style="width:0%"></i></div><span data-cp="duration">0:00</span></div>
                <div class="cp-controls">
                  <button class="cp-round" data-cp="prev" aria-label="上一首">⏮</button>
                  <button class="cp-round main" data-cp="play" aria-label="播放或暫停">⏸</button>
                  <button class="cp-round" data-cp="next" aria-label="下一首">⏭</button>
                  <button class="cp-mode" data-cp="repeat">🔁 清單循環</button>
                </div>
                <div class="cp-modes">
                  <button class="cp-mode" data-mode="light">輕音樂</button>
                  <button class="cp-mode" data-mode="ocean">海浪聲</button>
                  <button class="cp-mode" data-mode="mix">混音</button>
                </div>
                <label class="cp-volume">🔈 <input data-cp="volume" type="range" min="0" max="100" value="65"> 🔊 <span data-cp="muted"></span></label>
              </div>
            </div>
            <div class="cp-lyrics" data-cp="lyrics"></div>
            <div class="cp-tracks" data-cp="tracks"></div>
          </section>
          <section class="cp-page" data-section="radio">
            <div class="cp-head"><div class="cp-title">📻 網路收音機・Podcast</div><div class="cp-sub">真的連上網路直播串流</div></div>
            <div class="cp-radio-now">
              <div class="cp-radio-freq" data-radio="freq">— —</div>
              <div class="cp-radio-name" data-radio="name">選一個電台或 Podcast 開始聽</div>
              <div class="cp-radio-status" data-radio="status">播收音機/Podcast 時音樂會自動暫停，不重疊</div>
              <div class="cp-progress-wrap" data-radio="progress-wrap" style="display:none"><span data-radio="elapsed">0:00</span><div class="cp-bar" data-radio="seekbar"><i data-radio="progress" style="width:0%"></i></div><span data-radio="duration">0:00</span></div>
              <div class="cp-controls" style="margin-top:12px">
                <button class="cp-round" data-radio="prev" aria-label="上一台">⏮</button>
                <button class="cp-round main" data-radio="play" aria-label="播放或暫停">▶</button>
                <button class="cp-round" data-radio="next" aria-label="下一台">⏭</button>
              </div>
              <label class="cp-volume" style="margin-top:14px">🔈 <input data-radio="volume" type="range" min="0" max="100" value="80"> 🔊</label>
            </div>
            <div class="cp-radio-tabs">
              <button class="cp-radio-tab" data-radio-tab="stations">📻 電台</button>
              <button class="cp-radio-tab" data-radio-tab="podcasts">🎙 Podcast</button>
              <span data-radio="band-tabs" style="display:contents">
                <button class="cp-radio-tab" data-radio-band="ALL">全部</button>
                <button class="cp-radio-tab" data-radio-band="FM">FM</button>
                <button class="cp-radio-tab" data-radio-band="AM">AM</button>
              </span>
            </div>
            <div data-radio="list"></div>
            <div class="cp-radio-note">電台為各台公開的網路直播串流（警廣／臺北電台／中央廣播為官方 HLS，iPad Safari 可播）。Podcast 最新集數來自公開 RSS；標示「離線清單」者因 RSS 無 CORS 無法即時抓取，顯示 ${PODCAST_SNAPSHOT_DATE} 的最新集數快照，音檔仍可直接播放。</div>
          </section>
          <section class="cp-page" data-section="nav">
            <div class="cp-head"><div class="cp-title">🧭 海岸露營即時導航</div><div class="cp-sub" data-cp="distance"></div></div>
            <div class="cp-map">
              <div class="cp-road"></div>
              <span class="cp-place" style="left:24%;top:18%">⛰ 山頂露營場</span>
              <span class="cp-place" style="left:45%;top:38%">🌲 海岸林道</span>
              <span class="cp-place" style="left:58%;top:61%">🏖 金黃沙灘</span>
              <span class="cp-place" style="left:82%;top:55%">🗼 觀海岬角</span>
              <span class="cp-place" style="left:76%;top:24%">💧 山湖瀑布</span>
              <div class="cp-marker" data-cp="marker"></div>
            </div>
            <div class="cp-navinfo">
              <div>目前位置：<b data-cp="location"></b></div>
              <div>車頭方向：<b data-cp="heading"></b></div>
              <div>行駛時速：<b data-cp="speed"></b></div>
              <div>目的地：<b data-cp="destination"></b></div>
            </div>
          </section>
          <section class="cp-page" data-section="control">
            <div class="cp-head"><div class="cp-title">🚐 車輛與露營快捷控制</div><div class="cp-sub">同步連動車身設備</div></div>
            <div class="cp-cards">
              <button class="cp-card" data-control="headlights">💡 車頭燈<small></small></button>
              <button class="cp-card" data-control="interior">🛋 車內燈光<small></small></button>
              <button class="cp-card" data-control="awning">⛱ 車邊帳<small></small></button>
              <button class="cp-card warn" data-control="hazard">⚠ 雙閃警示燈<small></small></button>
              <button class="cp-card warn" data-control="handbrake">🅿 手煞車<small></small></button>
              <button class="cp-card" data-control="windowtint">🕶 車窗自動變色隱蔽<small></small></button>
              <button class="cp-card" data-control="wipers">🌧 雨刷<small></small></button>
              <button class="cp-card" data-control="engine">🔑 車鑰匙・引擎<small></small></button>
            </div>
            <div class="cp-power">
              <div class="cp-power-row"><span>🔋 車載鋰電與車頂太陽能</span><span data-cp="powerpct"></span></div>
              <div class="cp-bar"><i data-cp="powerbar"></i></div>
              <div class="cp-sub" data-cp="powertext"></div>
            </div>
          </section>
          <section class="cp-page" data-section="autopilot">
            <div class="cp-head"><div class="cp-title">🤖 自動駕駛・路線地圖</div><div class="cp-sub" data-cp="ap-headsub"></div></div>
            <div class="cp-autopark-card">
              <button class="cp-autopark-main" data-cp="ap-autopark-main">🅿 自動停車<small data-cp="ap-autopark-note">點一下停入最近的空格，停正置中</small></button>
              <div class="cp-autopark-label">附近停車格 — 也可以點下面任一格停入</div>
              <div class="cp-autopark-row" data-cp="ap-autopark"></div>
            </div>
            <div class="cp-ap-map" data-cp="ap-map"></div>
            <div class="cp-ap-group">
              <div class="cp-ap-label">🎯 目的地</div>
              <div class="cp-ap-row">
                <button class="cp-ap-btn" data-ap-dest="beach">🏖 海邊金黃沙灘營地</button>
              <button class="cp-ap-btn" data-ap-dest="coastal">🌴 濱海露營場（7-Eleven 後 50m）</button>
                <button class="cp-ap-btn" data-ap-dest="mountain">⛰ 山頂露營場</button>
                <button class="cp-ap-btn" data-ap-dest="home">🏠 回家（車庫→客廳）</button>
              </div>
            </div>
            <div class="cp-ap-group">
              <div class="cp-ap-label">🛑 沿路停靠（勾選才停，停好提示下車買東西）</div>
              <div class="cp-ap-row">
                <button class="cp-ap-btn stop" data-ap-stop="familymart">🏪 全家便利商店</button>
                <button class="cp-ap-btn stop" data-ap-stop="seven">🏪 7-Eleven</button>
                <button class="cp-ap-btn stop" data-ap-stop="robotcafe">☕ 機器人咖啡</button>
              <button class="cp-ap-btn stop" data-ap-stop="viewpoint">📸 山路觀景點</button>
              </div>
            </div>
            <div class="cp-ap-group">
              <div class="cp-ap-label">🚐 行駛速度（彎道與停靠前自動放慢）</div>
              <div class="cp-ap-row">
                <button class="cp-ap-btn" data-ap-speed="slow">🐢 悠閒</button>
                <button class="cp-ap-btn" data-ap-speed="normal">🚐 適中</button>
                <button class="cp-ap-btn" data-ap-speed="fast">💨 快速</button>
              </div>
            </div>
            <div class="cp-ap-status" data-cp="ap-status"></div>
            <button class="cp-ap-start" data-cp="ap-start">▶ 開始自動駕駛</button>
            <button class="cp-ap-cancel" data-cp="ap-cancel" style="display:none">✕ 取消自動駕駛，手動接管</button>
          </section>
        </div>
      </div>
      <div class="cp-remote-modal" data-cp="remote-modal" role="dialog" aria-label="遙控器">
        <div class="cp-remote-card">
          <h2>📱 遙控器</h2>
          <p>用另一台裝置對準圖碼，開啟 CarPlay，<br>就能操控音樂、收音機、導航、車控與自動駕駛。</p>
          <div class="cp-remote-mark" data-cp="remote-mark" role="img" aria-label="遙控器圖碼"></div>
          <div class="cp-remote-hint" data-cp="remote-hint"></div>
          <div class="cp-remote-status" data-cp="remote-status">正在建立連線…</div>
          <p data-cp="remote-note"></p>
          <div class="cp-remote-actions">
            <button class="primary" data-cp="remote-close">完成</button>
            <button data-cp="remote-fallback" style="display:none">改用備援圖碼</button>
            <button data-cp="remote-regen">換一組圖碼</button>
            <button class="danger" data-cp="remote-stop">停止遙控</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(this.root);
    const tracksEl = this.root.querySelector('[data-cp="tracks"]');
    if (tracksEl) {
      tracksEl.innerHTML = CARPLAY_TRACKS.map(
        (t, i) =>
          `<button class="cp-track-row" data-track="${i}"><span style="font-size:24px">${t.icon}</span><span>${t.theme ? '⭐ ' : ''}${t.title}<small>${t.artist}</small></span><span class="eq"></span></button>`
      ).join('');
    }
    for (const show of PODCAST_SHOWS) {
      this.podcastLists.set(show.id, { episodes: show.snapshot, source: 'snapshot', note: '' });
    }
    this.bind();
    this.renderPage();
    radioPlayer.subscribe(() => { this.renderRadio(); this.broadcastRemoteState(true); });
    this.renderRadio(true);
  }

  public isOpen(): boolean {
    return this.root.classList.contains('open');
  }

  public open(page: CarPlayOverlayPage, state: CarPlayOverlayState): void {
    this.root.classList.remove('entertainment');
    this.page = page;
    this.root.classList.add('open');
    this.update(state);
    this.renderPage();
    // 每次打開都回頂部：自動停車卡在自動駕駛頁最上方，打開即見（Mo）。
    const panel = this.root.querySelector<HTMLElement>('.cp-panel');
    if (panel) panel.scrollTop = 0;
  }

  public close(): void {
    this.root.classList.remove('open');
    this.root.classList.remove('entertainment');
  }

  /** 車內電視模式（Mo 2026-12-24）：CarPlay 功能全放，只拿掉車控與自動駕駛，
   *  另加 YouTube 播放選擇鍵；面板不蓋滿畫面。 */
  public openEntertainment(page: 'music' | 'radio' | 'nav', state: CarPlayOverlayState): void {
    this.page = page;
    this.root.classList.add('entertainment');
    this.root.classList.add('open');
    this.update(state);
    this.renderPage();
    const panel = this.root.querySelector<HTMLElement>('.cp-panel');
    if (panel) panel.scrollTop = 0;
  }

  public isEntertainmentOpen(): boolean {
    return this.isOpen() && this.root.classList.contains('entertainment');
  }

  public update(state: CarPlayOverlayState): void {
    this.state = state;
    // 手機遙控器連著時，即使大面板關著也要即時同步狀態給手機。
    this.broadcastRemoteState(false);
    const parkingAlert = this.root.querySelector<HTMLElement>('[data-cp="parking-alert"]');
    if (parkingAlert) {
      const text = nearbyParkingText(state.nearbyParking);
      if (parkingAlert.textContent !== text) parkingAlert.textContent = text;
      parkingAlert.classList.toggle('show', !!text && !state.parkingPayment);
    }
    const paybar = this.root.querySelector<HTMLElement>('[data-cp="paybar"]');
    if (paybar) {
      const pay = state.parkingPayment;
      paybar.classList.toggle('show', !!pay);
      const payText = this.root.querySelector<HTMLElement>('[data-cp="paybar-text"]');
      if (payText && pay) payText.textContent = `🎫 ${pay.name}待繳 NT$${pay.amount} — CarPlay 自動結清，繳完閘門開啟`;
      const payBtn = this.root.querySelector<HTMLButtonElement>('[data-cp="pay-parking"]');
      if (payBtn && pay) payBtn.textContent = `🎫 自動結清 NT$${pay.amount}`;
    }
    if (!this.isOpen()) return;
    const set = (key: string, text: string) => {
      const el = this.root.querySelector(`[data-cp="${key}"]`);
      if (el) el.textContent = text;
    };
    set('time', state.timeText);
    set('batt', `🔋 ${Math.round(state.batteryPct)}%`);
    set('track', state.musicTitle);
    set('artist', state.musicArtist);
    set('play', state.musicMuted ? '🔇' : state.musicPlaying ? '⏸' : '▶');
    const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
    set('elapsed', fmt(state.musicElapsedSec));
    set('duration', fmt(state.musicDurationSec));
    set('muted', state.musicMuted ? '已靜音（點播放鍵解除）' : '');
    set(
      'repeat',
      state.musicRepeat === 'list' ? '🔁 清單循環' : state.musicRepeat === 'single' ? '🔂 單曲循環' : '🔀 隨機播放'
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-track]').forEach((btn) => {
      const active = Number(btn.dataset.track) === state.musicTrackIdx;
      btn.classList.toggle('active', active);
      const eq = btn.querySelector('.eq');
      if (eq) eq.textContent = active ? (state.musicPlaying && !state.musicMuted ? '♪ 播放中' : '♪ 目前曲目') : '';
    });
    const lyricsEl = this.root.querySelector<HTMLElement>('[data-cp="lyrics"]');
    if (lyricsEl) {
      const track = CARPLAY_TRACKS[state.musicTrackIdx];
      const win = track?.theme ? lyricWindow(track, state.musicElapsedSec, state.musicDurationSec) : null;
      lyricsEl.classList.toggle('show', !!win);
      if (win) {
        const html = `<div class="sec">🎤 ${win.section}</div>` + win.lines.map((l) => `<div class="line${l.active ? ' active' : ''}">${l.text}</div>`).join('');
        if (lyricsEl.dataset.html !== html) { lyricsEl.innerHTML = html; lyricsEl.dataset.html = html; }
      }
    }
    set('distance', `距${state.destination} ${Math.round(state.destinationDistanceM)}m`);
    set('location', state.locationName);
    set('heading', state.headingText);
    set('speed', `${Math.round(state.speedKmh)} km/h`);
    set('destination', state.destination);
    set('powerpct', `${Math.round(state.batteryPct)}%`);
    set(
      'powertext',
      `${state.solarWatts > 0 ? `☀ 太陽能發電 +${state.solarWatts}W` : `🌙 ${state.solarStatus}`} • 負載 ${state.loadWatts}W`
    );
    const progress = this.root.querySelector<HTMLElement>('[data-cp="progress"]');
    if (progress) progress.style.width = `${Math.round(state.musicProgress * 100)}%`;
    const powerbar = this.root.querySelector<HTMLElement>('[data-cp="powerbar"]');
    if (powerbar) powerbar.style.width = `${Math.round(state.batteryPct)}%`;
    const volume = this.root.querySelector<HTMLInputElement>('[data-cp="volume"]');
    if (volume && document.activeElement !== volume) volume.value = String(Math.round(state.musicVolume * 100));
    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === state.musicMode);
    });
    const cards: Record<string, [boolean, string]> = {
      headlights: [state.headlightsOn, state.headlightsOn ? '已開啟' : '關閉'],
      interior: [state.interiorLightOn, state.interiorLightOn ? '已開啟' : '關閉'],
      awning: [state.awningExtended, state.awningExtended ? '已展開' : '已收起'],
      hazard: [state.hazardOn, state.hazardOn ? '閃爍中' : '關閉'],
      handbrake: [state.handbrakeOn, state.handbrakeOn ? '已拉起' : '已放下'],
      windowtint: [state.windowTintOn, state.windowTintOn ? `自動・深淺 ${state.windowTintPct}%` : '關閉'],
      wipers: [state.wipersOn, state.wipersOn ? (state.raining ? '刷動中・雨天' : '刷動中') : '關閉'],
      engine: [state.engineOn, state.engineOn ? '引擎運轉中・點按熄火' : '已熄火・點按發動'],
    };
    this.root.querySelectorAll<HTMLButtonElement>('[data-control]').forEach((btn) => {
      const [on, label] = cards[btn.dataset.control || ''] || [false, ''];
      btn.classList.toggle('on', on);
      const small = btn.querySelector('small');
      if (small) small.textContent = label;
    });
    this.renderAutopilot(state);
    const marker = this.root.querySelector<HTMLElement>('[data-cp="marker"]');
    if (marker) {
      // 世界座標 x -115..115 / z -100..35 映射到示意地圖；北（-Z）在上方。
      const left = Math.max(4, Math.min(96, ((state.vanX + 115) / 230) * 100));
      // 非線性映射讓沙灘落在沙色帶、山頂落在綠色帶（示意地圖不是等比例）。
      const top =
        state.vanZ < 0
          ? 18 + ((state.vanZ + 82) / 82) * 24
          : 42 + (state.vanZ / 35) * 30;
      marker.style.left = `${left}%`;
      marker.style.top = `${Math.max(5, Math.min(90, top))}%`;
      marker.style.transform = `translate(-50%,-50%) rotate(${state.headingDeg}deg)`;
    }
  }

  /** 自動駕駛頁：路線地圖節點、目的地／停靠／速度選擇、開始／繼續／取消。 */
  private renderAutopilot(state: CarPlayOverlayState): void {
    const ap = state.autopilot;
    const setText = (key: string, text: string) => {
      const el = this.root.querySelector(`[data-cp="${key}"]`);
      if (el && el.textContent !== text) el.textContent = text;
    };
    setText('ap-headsub',
      ap.status === 'driving' ? `行駛中・剩餘 ${Math.round(ap.remainingM)} m`
      : ap.status === 'paused' ? `已停靠${ap.pausedStopName ?? ''}`
      : '設定好路線就出發');
    setText('ap-status', ap.reason);
    // 地圖只在選擇／狀態改變時重畫（update 每幀呼叫，避免 DOM 抖動）。
    const sig = [ap.dest, ap.stops.join(','), ap.status, ap.context,
      Object.entries(ap.stopAvailable).map(([k, v]) => k + (v ? 1 : 0)).join(','),
      Math.round(ap.routeProgress01 * 40)].join('|');
    if (sig !== this.apMapSignature) {
      this.apMapSignature = sig;
      const mapEl = this.root.querySelector<HTMLElement>('[data-cp="ap-map"]');
      if (mapEl) {
        const nodes: { id: string; label: string; x: number; y: number; kind: string }[] = [
          { id: 'living', label: '🏠 客廳', x: 8, y: 80, kind: '' },
          { id: 'garage', label: '🚐 車庫', x: 20, y: 80, kind: '' },
          { id: 'familymart', label: '🏪 全家', x: 38, y: 60, kind: 'stop' },
          { id: 'seven', label: '🏪 7-Eleven', x: 57, y: 44, kind: 'stop' },
          { id: 'robotcafe', label: '☕ 機器人咖啡', x: 69, y: 33, kind: 'stop' },
          { id: 'beach', label: '🏖 海邊營地', x: 84, y: 74, kind: 'dest' },
          { id: 'mountain', label: '⛰ 山頂營地', x: 84, y: 15, kind: 'dest' },
          { id: 'viewpoint', label: '📸 觀景點', x: 72, y: 45, kind: 'stop' },
        ];
        const pathPts = nodes.slice(0, 5).map((n) => `${n.x},${n.y}`).join(' ');
        const destNode = nodes.find((n) => n.id === (ap.dest === 'home' ? 'living' : ap.dest))!;
        // 小車標記沿主路線進度移動（山頂目的地最後一段往上）。
        const routePts = [...nodes.slice(0, 5), destNode];
        const segLens: number[] = [];
        let totalLen = 0;
        for (let i = 1; i < routePts.length; i++) {
          const len = Math.hypot(routePts[i].x - routePts[i - 1].x, routePts[i].y - routePts[i - 1].y);
          segLens.push(len); totalLen += len;
        }
        let remain = ap.routeProgress01 * totalLen;
        let vanX = routePts[0].x, vanY = routePts[0].y;
        for (let i = 0; i < segLens.length; i++) {
          if (remain <= segLens[i]) {
            const u = segLens[i] > 0 ? remain / segLens[i] : 0;
            vanX = routePts[i].x + (routePts[i + 1].x - routePts[i].x) * u;
            vanY = routePts[i].y + (routePts[i + 1].y - routePts[i].y) * u;
            break;
          }
          remain -= segLens[i];
          vanX = routePts[i + 1].x; vanY = routePts[i + 1].y;
        }
        mapEl.innerHTML = `
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            <polyline points="${pathPts}" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.6" stroke-linejoin="round"/>
            <polyline points="69,33 ${destNode.x},${destNode.y}" fill="none" stroke="#4ade80" stroke-width="2.2" stroke-dasharray="3 2" stroke-linejoin="round"/>
            <polyline points="69,33 84,${ap.dest === 'beach' ? 15 : 74}" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="1.4" stroke-dasharray="2 2.4"/>
          </svg>
          ${nodes.map((n) => {
            const cls = (n.kind === 'dest' && n.id === ap.dest) || (ap.dest === 'home' && n.id === 'living') ? ' dest'
              : n.kind === 'stop' && ap.stops.includes(n.id) ? ' stop-on'
              : n.kind === 'stop' && !ap.stopAvailable[n.id] ? ' dim' : '';
            const mark = (n.kind === 'dest' && n.id === ap.dest) || (ap.dest === 'home' && n.id === 'living') ? '🎯 '
              : n.kind === 'stop' && ap.stops.includes(n.id) ? '🛑 ' : '';
            return `<span class="cp-ap-node${cls}" style="left:${n.x}%;top:${n.y}%">${mark}${n.label}</span>`;
          }).join('')}
          <span class="cp-ap-van" style="left:${vanX}%;top:${vanY}%">🚐</span>`;
      }
    }
    this.root.querySelectorAll<HTMLButtonElement>('[data-ap-dest]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.apDest === ap.dest);
      btn.disabled = ap.status !== 'off';
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-ap-stop]').forEach((btn) => {
      const id = btn.dataset.apStop || '';
      const on = ap.stops.includes(id);
      btn.classList.toggle('active', on);
      btn.disabled = ap.status !== 'off' || !ap.stopAvailable[id];
      const label = `${on ? '☑' : '☐'} ${id === 'familymart' ? '🏪 全家便利商店' : id === 'seven' ? '🏪 7-Eleven' : id === 'viewpoint' ? '📸 山路觀景點（半山停車拍照）' : '☕ 機器人咖啡'}${ap.stopAvailable[id] ? '' : id === 'viewpoint' ? '（換營地山路段）' : ap.context === 'campsite' && ap.dest !== 'home' ? '（僅公路段）' : '（已通過）'}`;
      if (btn.textContent !== label) btn.textContent = label;
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-ap-speed]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.apSpeed === ap.speedMode);
    });
    // 自動停車（頁面最上方獨立卡）：大按鈕停入最近空格；下方列附近格子選格。
    // 只在清單/距離段改變時重建，避免每幀 DOM 抖動。
    const nearestFree = ap.autoPark.find((s) => !s.occupied);
    const parkSig = ap.status + '|' + ap.autoParkNote + '|' + ap.autoPark.map((s) => `${s.id}:${s.occupied ? 1 : 0}:${Math.round(s.distM / 5)}`).join(',');
    if (parkSig !== this.apParkSignature) {
      this.apParkSignature = parkSig;
      const mainBtn = this.root.querySelector<HTMLButtonElement>('[data-cp="ap-autopark-main"]');
      if (mainBtn) {
        mainBtn.disabled = ap.status !== 'off' || !nearestFree;
        mainBtn.dataset.apPark = nearestFree?.id ?? '';
        mainBtn.innerHTML = nearestFree && ap.status === 'off'
          ? `🅿 自動停車 — 停入最近空格<small>${nearestFree.label}・${nearestFree.distM}m，點一下自動停正置中</small>`
          : `🅿 自動停車<small>${ap.autoParkNote}</small>`;
      }
      const parkEl = this.root.querySelector<HTMLElement>('[data-cp="ap-autopark"]');
      if (parkEl) {
        parkEl.innerHTML = ap.autoPark.length
          ? ap.autoPark.map((s) =>
              `<button class="cp-autopark-stall" data-ap-park="${s.id}" ${s.occupied || ap.status !== 'off' ? 'disabled' : ''}>🅿 ${s.label}・${s.distM}m${s.occupied ? '（已有車）' : ''}</button>`
            ).join('')
          : `<span class="cp-autopark-empty">${ap.autoParkNote}</span>`;
      }
    }
    const startBtn = this.root.querySelector<HTMLButtonElement>('[data-cp="ap-start"]');
    if (startBtn) {
      const startLabel = ap.status === 'paused'
        ? `▶ 繼續自動駕駛${ap.nextStopName ? `（下一站 ${ap.nextStopName}）` : ''}`
        : ap.status === 'driving'
          ? `🤖 自動駕駛中・剩餘 ${Math.round(ap.remainingM)} m${ap.nextStopName ? `・下一站 ${ap.nextStopName}` : ''}`
          : '▶ 開始自動駕駛';
      if (startBtn.textContent !== startLabel) startBtn.textContent = startLabel;
      startBtn.disabled = ap.status === 'driving' || (ap.status === 'off' && !ap.canStart);
    }
    const cancelBtn = this.root.querySelector<HTMLButtonElement>('[data-cp="ap-cancel"]');
    if (cancelBtn) cancelBtn.style.display = ap.status === 'off' ? 'none' : 'block';
  }

  private renderPage(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-page]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.page === this.page);
    });
    this.root.querySelectorAll<HTMLElement>('[data-section]').forEach((section) => {
      section.classList.toggle('active', section.dataset.section === this.page);
    });
    if (this.page === 'radio') {
      this.startPodcastFetch();
      this.renderRadio(true);
    }
    if (this.state) this.update(this.state);
  }

  /** 第一次打開收音機頁：fetch 有 CORS 的 Podcast RSS 抓最新集數（其餘用離線快照）。 */
  private startPodcastFetch(): void {
    if (this.podcastFetchStarted) return;
    this.podcastFetchStarted = true;
    for (const show of PODCAST_SHOWS) {
      if (show.feedCorsOk) void this.refreshPodcast(show, false);
    }
  }

  private async refreshPodcast(show: PodcastShow, force: boolean): Promise<void> {
    const list = this.podcastLists.get(show.id);
    if (list) { list.note = '更新中…'; this.renderRadio(true); }
    const episodes = await radioPlayer.fetchEpisodes(show, force);
    if (episodes && episodes.length) {
      this.podcastLists.set(show.id, { episodes, source: 'live', note: '' });
    } else if (list) {
      list.note = 'RSS 無法即時抓取（CORS），顯示離線清單';
    }
    this.renderRadio(true);
  }

  /** 收音機頁渲染：now-playing 每秒更新；清單只在狀態/篩選改變時重建（防 DOM 抖動）。 */
  private renderRadio(forceList = false): void {
    const radio = radioPlayer.state;
    const setText = (key: string, text: string) => {
      const el = this.root.querySelector(`[data-radio="${key}"]`);
      if (el && el.textContent !== text) el.textContent = text;
    };
    const fmt = (sec: number) => {
      const s = Math.max(0, Math.floor(sec));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const ss = String(s % 60).padStart(2, '0');
      return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
    };
    const station = radio.stationIdx >= 0 ? RADIO_STATIONS[radio.stationIdx] : null;
    const show = radio.showId ? PODCAST_SHOWS.find((s) => s.id === radio.showId) : null;
    if (radio.mode === 'radio' && station) {
      setText('freq', station.freq);
      setText('name', `${station.icon} ${station.name}`);
    } else if (radio.mode === 'podcast') {
      setText('freq', '🎙 Podcast');
      setText('name', radio.episodeTitle || (show ? show.name : ''));
    } else {
      setText('freq', '— —');
      setText('name', '選一個電台或 Podcast 開始聽');
    }
    const statusEl = this.root.querySelector<HTMLElement>('[data-radio="status"]');
    if (statusEl) {
      let statusText = '播收音機/Podcast 時音樂會自動暫停，不重疊';
      if (radio.errorMsg) statusText = radio.errorMsg;
      else if (radio.status === 'loading') statusText = '⏳ 連線中…';
      else if (radio.status === 'playing' && radio.mode === 'radio') statusText = `🔴 LIVE 直播中・已聽 ${fmt(radio.elapsedSec)}${radio.muted ? '・已靜音' : ''}`;
      else if (radio.status === 'playing') statusText = `▶ 播放中${show ? `・${show.name}` : ''}${radio.muted ? '・已靜音' : ''}`;
      else if (radio.status === 'paused') statusText = '⏸ 已暫停';
      if (statusEl.textContent !== statusText) statusEl.textContent = statusText;
      statusEl.classList.toggle('err', radio.status === 'error');
    }
    setText('play', radio.status === 'playing' || radio.status === 'loading' ? '⏸' : '▶');
    const progressWrap = this.root.querySelector<HTMLElement>('[data-radio="progress-wrap"]');
    if (progressWrap) {
      const showProgress = radio.mode === 'podcast' && radio.durationSec > 0;
      progressWrap.style.display = showProgress ? 'flex' : 'none';
      if (showProgress) {
        setText('elapsed', fmt(radio.elapsedSec));
        setText('duration', fmt(radio.durationSec));
        const bar = this.root.querySelector<HTMLElement>('[data-radio="progress"]');
        if (bar) bar.style.width = `${Math.min(100, (radio.elapsedSec / radio.durationSec) * 100)}%`;
      }
    }
    const volume = this.root.querySelector<HTMLInputElement>('[data-radio="volume"]');
    if (volume && document.activeElement !== volume) volume.value = String(Math.round(radio.volume * 100));
    this.root.querySelectorAll<HTMLButtonElement>('[data-radio-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.radioTab === this.radioTab);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-radio-band]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.radioBand === this.radioBand);
      btn.style.display = this.radioTab === 'stations' ? '' : 'none';
    });
    const listSig = [
      this.radioTab, this.radioBand, radio.mode, radio.stationIdx, radio.status,
      radio.showId ?? '', radio.episodeTitle,
      [...this.podcastLists.entries()].map(([k, v]) => `${k}:${v.source}:${v.episodes[0]?.title ?? ''}:${v.note}`).join('|'),
    ].join('~');
    if (!forceList && listSig === this.radioListSignature) return;
    this.radioListSignature = listSig;
    const listEl = this.root.querySelector<HTMLElement>('[data-radio="list"]');
    if (!listEl) return;
    if (this.radioTab === 'stations') {
      const rows = RADIO_STATIONS.map((s, i) => ({ s, i }))
        .filter(({ s }) => this.radioBand === 'ALL' || s.band === this.radioBand)
        .map(({ s, i }) => {
          const active = radio.mode === 'radio' && radio.stationIdx === i;
          const eq = active ? (radio.status === 'playing' ? '♪ 直播中' : radio.status === 'loading' ? '⏳ 連線中' : '♪ 目前頻道') : '';
          const sub = s.streamUrl ? `${s.desc}${s.hls ? '・HLS' : ''}` : `⚠ ${s.unavailableReason ?? '無公開串流'}`;
          return `<button class="cp-station${active ? ' active' : ''}" data-station="${i}" ${s.streamUrl ? '' : 'disabled'}><span style="font-size:26px">${s.icon}</span><span>${escHtml(s.name)}<small>${escHtml(sub)}</small></span><span class="freq">${escHtml(s.freq)}${eq ? `<small style="color:#4ade80">${eq}</small>` : ''}</span></button>`;
        })
        .join('');
      listEl.innerHTML = `<div class="cp-stations">${rows}</div>`;
      listEl.querySelectorAll<HTMLButtonElement>('[data-station]').forEach((btn) => {
        btn.addEventListener('click', () => radioPlayer.playStation(Number(btn.dataset.station)));
      });
    } else {
      listEl.innerHTML = PODCAST_SHOWS.map((showDef) => {
        const list = this.podcastLists.get(showDef.id);
        const episodes = list?.episodes ?? showDef.snapshot;
        const sourceLabel = list?.source === 'live' ? '🟢 RSS 即時最新集數' : `🗂 離線清單 ${PODCAST_SNAPSHOT_DATE}`;
        const eps = episodes.slice(0, 3).map((ep, epIdx) => {
          const active = radio.mode === 'podcast' && radio.showId === showDef.id && radio.episodeTitle === ep.title;
          const eq = active ? (radio.status === 'playing' ? '♪ 播放中' : radio.status === 'loading' ? '⏳ 載入中' : '♪ 目前集數') : '▶';
          return `<button class="cp-pod-ep${active ? ' active' : ''}" data-pod-show="${showDef.id}" data-pod-ep="${epIdx}"><span style="font-size:22px">${active && radio.status === 'playing' ? '⏸' : '▶'}</span><span style="min-width:0"><span class="ep-title">${escHtml(ep.title)}</span><small>${escHtml(ep.pubDate)}${ep.durationSec ? `・${fmt(ep.durationSec)}` : ''}</small></span><span class="freq" style="margin-left:auto;color:#4ade80;font-weight:800;white-space:nowrap">${active ? eq : ''}</span></button>`;
        }).join('');
        return `<div class="cp-pod-show"><div class="cp-pod-head"><span class="cp-pod-name">🎙 ${escHtml(showDef.name)}</span><span class="cp-pod-host">${escHtml(showDef.host)}</span><span class="cp-pod-src">${sourceLabel}</span><button class="cp-pod-refresh" data-pod-refresh="${showDef.id}">↻ 嘗試更新</button></div>${list?.note ? `<div class="cp-pod-src" style="margin-top:6px">${escHtml(list.note)}</div>` : ''}${eps}</div>`;
      }).join('');
      listEl.querySelectorAll<HTMLButtonElement>('[data-pod-ep]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const showDef = PODCAST_SHOWS.find((s) => s.id === btn.dataset.podShow);
          const ep = showDef ? this.podcastLists.get(showDef.id)?.episodes[Number(btn.dataset.podEp)] : null;
          if (showDef && ep) radioPlayer.playPodcast(showDef, ep);
        });
      });
      listEl.querySelectorAll<HTMLButtonElement>('[data-pod-refresh]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const showDef = PODCAST_SHOWS.find((s) => s.id === btn.dataset.podRefresh);
          if (showDef) void this.refreshPodcast(showDef, true);
        });
      });
    }
  }

  // ================= 手機遙控器（圖碼 + 即時連線） =================
  // 方案：圖碼連結帶一組隨機連線代號；手機開啟同一個遊戲網址的
  // ?r=<連線代號> 手機版頁面，透過 PeerJS 公開連線服務
  // （只交換連線資訊）建立 WebRTC DataChannel 直連本機，指令與狀態
  // 都走加密的點對點通道。同一個瀏覽器開的遙控頁另有 BroadcastChannel
  // 本機通道備援。限制：兩邊都要有網路；極少數嚴格 NAT 環境直連可能
  // 失敗（PeerJS 雲端含 TURN 中繼，多數家用網路可通）。

  /** 點「遙控器」：跳出 圖碼選單並啟動遙控主機（已啟動就沿用同一組圖碼）。 */
  public openRemote(): void {
    if (!this.remoteRoom) this.startRemoteHost(remoteRoomToken());
    else if (!this.remotePeer || this.remotePeer.destroyed || this.remotePeer.disconnected || !this.remoteMqtt) {
      // 主機曾因切換 App／斷線失效時，沿用同一連線代號重新註冊，
      // 已開啟的圖碼／已帶入的連線代號不必換（2026-12-15 實機未連線）。
      const room = this.remoteRoom;
      this.teardownRemoteHost();
      this.startRemoteHost(room);
    }
    this.drawRemoteQr();
    this.renderRemoteStatus();
    this.root.querySelector('[data-cp="remote-modal"]')?.classList.add('open');
  }

  public closeRemoteModal(): void {
    window.clearTimeout(this.remoteAutoCloseTimer);
    this.remoteAutoCloseTimer = 0;
    this.root.querySelector('[data-cp="remote-modal"]')?.classList.remove('open');
  }

  /**
   * 連線成功自動關閉 圖碼視窗（Mo 2026-12-23）：只在「未連線→已連線」
   * 的那一刻、且 圖碼視窗正開著時觸發；先讓綠色「已連線」狀態停留
   * 約 0.9 秒看得見，再自動關閉。已連線時使用者自己重開視窗（換圖碼／
   * 停止遙控／再連一台）不會被自動關掉。
   */
  private noteRemoteConnected(wasConnected: boolean): void {
    if (wasConnected || !this.isRemoteConnected()) return;
    const modal = this.root.querySelector('[data-cp="remote-modal"]');
    if (!modal?.classList.contains('open')) return;
    window.clearTimeout(this.remoteAutoCloseTimer);
    this.remoteAutoCloseTimer = window.setTimeout(() => {
      this.remoteAutoCloseTimer = 0;
      if (this.isRemoteConnected()) this.closeRemoteModal();
    }, 900);
  }

  /** 換一組圖碼：舊連線代號立刻失效，已連線手機會斷開。 */
  public regenerateRemote(): void {
    this.teardownRemoteHost();
    this.startRemoteHost(remoteRoomToken());
    this.drawRemoteQr();
    this.renderRemoteStatus();
  }

  /** 停止遙控：斷開所有手機、QR 失效。 */
  public stopRemote(): void {
    this.teardownRemoteHost();
    this.remoteRoom = '';
    this.setRemoteStatus('已停止遙控。再點「遙控器」可重新開啟。', '');
    this.renderRemoteStatus();
    this.updateRemoteRailButton();
  }

  public isRemoteConnected(): boolean {
    return this.remoteConns.size > 0 || this.remoteBcClient || this.remoteMqttClient;
  }

  public remoteInfo(): { room: string; url: string; hostKind: RemoteHostKind; connected: boolean; clients: number; status: string } {
    return {
      room: this.remoteRoom,
      url: this.remoteRoom ? this.remoteUrl() : '',
      hostKind: this.remoteBase().kind,
      connected: this.isRemoteConnected(),
      clients: this.remoteConns.size + (this.remoteBcClient || this.remoteMqttClient ? 1 : 0),
      status: this.remoteStatusText,
    };
  }

  private remoteBase(): RemoteBase {
    return remoteBaseUrlFor(window.location.href, this.remoteForceGithub);
  }

  private remoteUrl(): string {
    const { url } = this.remoteBase();
    // 連線代號同時放查詢參數與 hash，任一被剝掉另一個還在就能連；
    // 掃描直達遙控電源頁，不進遊戲主頁、不必輸入任何代號。
    url.searchParams.set('r', this.remoteRoom);
    url.hash = `r=${this.remoteRoom}`;
    return url.toString();
  }

  private startRemoteHost(room: string): void {
    this.remoteRoom = room;
    this.remoteSeenCmdIds.clear();
    this.setRemoteStatus('正在建立連線，等待另一台裝置開啟…', '');
    // 同瀏覽器備援通道（同一台裝置開遙控頁測試用）。
    try {
      this.remoteBc = new BroadcastChannel(`mazy-carplay-remote-${room}`);
      this.remoteBc.onmessage = (e: MessageEvent) => this.handleRemoteEnvelope(e.data as RemoteEnvelope, 'bc');
    } catch { this.remoteBc = null; }
    // 跨裝置主通道：MQTT over WebSocket（不需裝置直連，見 RemoteMqtt 註解）。
    try {
      const mqtt = new RemoteMqtt('host');
      this.remoteMqtt = mqtt;
      const topics = remoteMqttTopics(room);
      mqtt.onMessage = (_topic, payload) => {
        try { this.handleRemoteEnvelope(JSON.parse(payload) as RemoteEnvelope, 'mqtt'); } catch { /* 非本協定訊息忽略 */ }
      };
      mqtt.onOpen = () => { if (this.remoteMqtt === mqtt) this.broadcastRemoteState(true); };
      mqtt.onStatus = (open) => {
        if (this.remoteMqtt !== mqtt || this.isRemoteConnected()) return;
        this.setRemoteStatus(open > 0
          ? '等待另一台裝置開啟…（連線通道已就緒）'
          : '正在建立連線通道，等待另一台裝置開啟…', '');
        this.renderRemoteStatus();
      };
      mqtt.connect([topics.cmd]);
    } catch { this.remoteMqtt = null; }
    // 跨裝置備援：PeerJS 公開連線服務 + WebRTC DataChannel。
    try {
      const peer = new Peer(`mazy-cp-${room}`, { debug: 0 });
      this.remotePeer = peer;
      peer.on('open', () => {
        if (this.remotePeer === peer && !this.isRemoteConnected()) {
          this.setRemoteStatus('等待另一台裝置開啟…', '');
          this.renderRemoteStatus();
        }
      });
      peer.on('connection', (conn) => {
        const wasConnected = this.isRemoteConnected();
        this.remoteConns.add(conn);
        conn.on('data', (data) => this.handleRemoteEnvelope(data as RemoteEnvelope, 'peer', conn));
        conn.on('close', () => { this.remoteConns.delete(conn); this.renderRemoteStatus(); this.updateRemoteRailButton(); });
        conn.on('error', () => { this.remoteConns.delete(conn); this.renderRemoteStatus(); this.updateRemoteRailButton(); });
        if (conn.open) this.sendRemoteStateTo(conn);
        else conn.on('open', () => this.sendRemoteStateTo(conn));
        this.setRemoteStatus('📱 另一台裝置已連線，可以操控 CarPlay 了！', 'ok');
        this.renderRemoteStatus();
        this.updateRemoteRailButton();
        this.noteRemoteConnected(wasConnected);
      });
      peer.on('error', (err) => {
        if (this.remotePeer !== peer) return;
        const type = (err as { type?: string }).type || '';
        if (type === 'unavailable-id') {
          // 連線代號撞號（極罕見）：自動換一組。
          this.regenerateRemote();
          return;
        }
        if (!this.remoteMqtt || this.remoteMqtt.openCount === 0) {
          this.setRemoteStatus('連線通道建立中，請確認網路；開啟後會自動重連。', 'err');
          this.renderRemoteStatus();
        }
      });
      peer.on('disconnected', () => {
        if (this.remotePeer === peer && !peer.destroyed) {
          try { peer.reconnect(); } catch { /* 重連失敗等使用者換 QR */ }
        }
      });
    } catch {
      this.setRemoteStatus('此瀏覽器不支援即時連線，遙控無法使用。', 'err');
    }
    // 週期重送狀態：手機晚連上／漏收 hello 回應時，2 秒內自動同步，
    // 不必重開啟圖碼（2026-12-16 連線修復）。
    window.clearInterval(this.remoteBroadcastTimer);
    this.remoteBroadcastTimer = window.setInterval(() => {
      if (this.remoteRoom && (this.remoteMqttClient || this.remoteConns.size > 0 || this.remoteBcClient)) {
        this.broadcastRemoteState(true);
      }
    }, 2000);
    this.updateRemoteRailButton();
  }

  private teardownRemoteHost(): void {
    window.clearTimeout(this.remoteAutoCloseTimer);
    this.remoteAutoCloseTimer = 0;
    window.clearInterval(this.remoteBroadcastTimer);
    this.remoteBroadcastTimer = 0;
    for (const conn of this.remoteConns) { try { conn.close(); } catch { /* 已斷線 */ } }
    this.remoteConns.clear();
    if (this.remotePeer) { try { this.remotePeer.destroy(); } catch { /* 已銷毀 */ } this.remotePeer = null; }
    if (this.remoteBc) { try { this.remoteBc.close(); } catch { /* 已關閉 */ } this.remoteBc = null; }
    if (this.remoteMqtt) { try { this.remoteMqtt.close(); } catch { /* 已關閉 */ } this.remoteMqtt = null; }
    this.remoteBcClient = false;
    this.remoteMqttClient = false;
  }

  private setRemoteStatus(text: string, kind: '' | 'ok' | 'err'): void {
    this.remoteStatusText = text;
    this.remoteStatusKind = kind;
  }

  private renderRemoteStatus(): void {
    const statusEl = this.root.querySelector<HTMLElement>('[data-cp="remote-status"]');
    if (statusEl) {
      const clients = this.remoteConns.size + (this.remoteBcClient || this.remoteMqttClient ? 1 : 0);
      statusEl.textContent = clients > 0
        ? `📱 另一台裝置已連線（${clients} 台），可以操控 CarPlay 了！`
        : this.remoteStatusText;
      statusEl.className = `cp-remote-status${clients > 0 ? ' ok' : this.remoteStatusKind ? ' ' + this.remoteStatusKind : ''}`;
    }
    const hintEl = this.root.querySelector<HTMLElement>('[data-cp="remote-hint"]');
    if (hintEl) hintEl.textContent = this.remoteRoom ? '用另一台裝置對準上方圖碼開啟遙控器' : '';
    const noteEl = this.root.querySelector<HTMLElement>('[data-cp="remote-note"]');
    const base = this.remoteBase();
    if (noteEl) {
      noteEl.textContent = base.kind === 'github'
        ? (this.remoteForceGithub
          ? '目前使用備援遙控頁，開啟即可連回這台裝置。'
          : '此入口無法承載遙控頁，已自動改用備援頁，開啟即可連回這台裝置。')
          + '兩台裝置都要連上網路。'
        : base.kind === 'localhost'
          ? '圖碼連本機遙控頁；若另一台裝置打不開，請點「改用備援圖碼」。'
          : '圖碼連同網域遙控頁，開啟即可使用；若打不開，點「改用備援圖碼」。';
    }
    const fallbackBtn = this.root.querySelector<HTMLButtonElement>('[data-cp="remote-fallback"]');
    if (fallbackBtn) {
      // 已自動走備援頁（Muse 等入口）時切換無意義，隱藏按鈕。
      const autoGithub = !this.remoteForceGithub && base.kind === 'github';
      fallbackBtn.style.display = autoGithub ? 'none' : '';
      fallbackBtn.textContent = this.remoteForceGithub
        ? '改回同網域遙控頁圖碼' : '改用備援圖碼';
    }
  }

  private updateRemoteRailButton(): void {
    const btn = this.root.querySelector<HTMLButtonElement>('[data-cp="remote"]');
    if (btn) {
      btn.classList.toggle('connected', this.isRemoteConnected());
      btn.innerHTML = this.isRemoteConnected() ? '🟢<br>遙控器' : '📱<br>遙控器';
    }
  }

  private drawRemoteQr(): void {
    const holder = this.root.querySelector<HTMLElement>('[data-cp="remote-mark"]');
    if (!holder || !this.remoteRoom) return;
    const qr = qrcode(0, 'M');
    qr.addData(this.remoteUrl());
    qr.make();
    const count = qr.getModuleCount();
    // 標準 4 模組靜區 + SVG 向量渲染：舊版 canvas 290px 以非整數
    // 座標繪製再縮到 238px（pixelated 最近鄰取樣），模組寬度不均、
    // 部分模組被吃掉，掃螢幕容易失敗。SVG 在任何尺寸都銳利等寬，
    // 純黑 #000 配白底對比最高。
    const quiet = 4;
    const total = count + quiet * 2;
    let d = '';
    for (let r = 0; r < count; r++) {
      let c = 0;
      while (c < count) {
        if (!qr.isDark(r, c)) { c++; continue; }
        let end = c;
        while (end + 1 < count && qr.isDark(r, end + 1)) end++;
        const run = end - c + 1;
        d += `M${c + quiet} ${r + quiet}h${run}v1h${-run}z`;
        c = end + 1;
      }
    }
    holder.innerHTML =
      `<svg viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" aria-hidden="true">` +
      `<rect width="${total}" height="${total}" fill="#ffffff"/>` +
      `<path d="${d}" fill="#000000"/></svg>`;
  }

  private remoteStateEnvelope(): RemoteEnvelope {
    return { kind: 'state', seq: ++this.remoteStateSeq, state: this.state ?? undefined, radio: { ...radioPlayer.state } };
  }

  private sendRemoteStateTo(conn: DataConnection): void {
    try { conn.send(this.remoteStateEnvelope()); } catch { /* 連線已斷 */ }
  }

  /** 狀態同步給所有已連線手機（節流 400ms；force 用於指令/收音機變化後立即送）。 */
  private broadcastRemoteState(force: boolean): void {
    if ((!this.isRemoteConnected() && !this.remoteMqtt) || !this.state) return;
    const now = performance.now();
    if (!force && now - this.remoteLastBroadcast < 400) return;
    this.remoteLastBroadcast = now;
    const envelope = this.remoteStateEnvelope();
    for (const conn of this.remoteConns) { try { conn.send(envelope); } catch { /* 連線已斷 */ } }
    if (this.remoteBcClient && this.remoteBc) {
      try { this.remoteBc.postMessage(envelope); } catch { /* 通道已關 */ }
    }
    if (this.remoteMqtt && this.remoteRoom) {
      this.remoteMqtt.publish(remoteMqttTopics(this.remoteRoom).state, JSON.stringify(envelope), true);
    }
  }

  private handleRemoteEnvelope(
    envelope: RemoteEnvelope,
    via: 'peer' | 'bc' | 'mqtt',
    conn: DataConnection | null = null,
  ): void {
    if (!envelope || typeof envelope !== 'object') return;
    if (envelope.kind === 'hello') {
      const wasConnected = this.isRemoteConnected();
      if (via === 'bc') this.remoteBcClient = true;
      if (via === 'mqtt') this.remoteMqttClient = true;
      if (conn) this.sendRemoteStateTo(conn);
      // 立刻回 ack：手機以 ack／state 判定已連線。舊版只送 state，
      // state 尚未餵入時手機永遠停在未連線（2026-12-16 連線修復）。
      const ack: RemoteEnvelope = { kind: 'ack' };
      if (via === 'mqtt' && this.remoteMqtt) {
        this.remoteMqtt.publish(remoteMqttTopics(this.remoteRoom).state, JSON.stringify(ack));
      } else if (via === 'bc' && this.remoteBc) {
        try { this.remoteBc.postMessage(ack); } catch { /* 通道已關 */ }
      } else if (conn) {
        try { conn.send(ack); } catch { /* 連線已斷 */ }
      }
      this.broadcastRemoteState(true);
      this.renderRemoteStatus();
      this.updateRemoteRailButton();
      this.noteRemoteConnected(wasConnected);
      return;
    }
    if (envelope.kind !== 'command' || !envelope.command) return;
    if (envelope.id) {
      if (this.remoteSeenCmdIds.has(envelope.id)) return;
      this.remoteSeenCmdIds.add(envelope.id);
      if (this.remoteSeenCmdIds.size > 200) this.remoteSeenCmdIds.clear();
    }
    const wasConnected = this.isRemoteConnected();
    const ok = this.executeRemoteCommand(envelope.command);
    if (via === 'bc') this.remoteBcClient = true;
    if (via === 'mqtt') this.remoteMqttClient = true;
    this.noteRemoteConnected(wasConnected);
    const ack: RemoteEnvelope = { kind: 'ack', id: envelope.id };
    if (conn) { try { conn.send(ack); } catch { /* 連線已斷 */ } }
    else if (via === 'bc' && this.remoteBc) { try { this.remoteBc.postMessage(ack); } catch { /* 通道已關 */ } }
    else if (via === 'mqtt' && this.remoteMqtt && this.remoteRoom) {
      this.remoteMqtt.publish(remoteMqttTopics(this.remoteRoom).state, JSON.stringify(ack));
    }
    if (ok) this.broadcastRemoteState(true);
  }

  /** 執行手機指令：全部走與大面板相同的 callbacks / radioPlayer，白名單驗證。 */
  private executeRemoteCommand(cmd: CarPlayRemoteCommand): boolean {
    const cb = this.callbacks;
    const num = (v: unknown, min: number, max: number): number | null =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : null;
    switch (cmd.type) {
      case 'power-on': cb.onPowerOn?.(); return true;
      case 'power-off': cb.onPowerOff(); return true;
      case 'music-toggle': cb.onMusicToggle(); return true;
      case 'music-prev': cb.onMusicPrev(); return true;
      case 'music-next': cb.onMusicNext(); return true;
      case 'music-repeat': cb.onMusicRepeatCycle(); return true;
      case 'music-mode':
        if (cmd.value === 'light' || cmd.value === 'ocean' || cmd.value === 'mix') { cb.onMusicMode(cmd.value); return true; }
        return false;
      case 'music-volume': { const v = num(cmd.value, 0, 1); if (v === null) return false; cb.onMusicVolume(v); return true; }
      case 'music-select': { const v = num(cmd.value, 0, CARPLAY_TRACKS.length - 1); if (v === null) return false; cb.onMusicSelect(Math.round(v)); return true; }
      case 'music-seek': { const v = num(cmd.value, 0, 1); if (v === null) return false; cb.onMusicSeek(v); return true; }
      case 'radio-toggle': radioPlayer.toggle(); return true;
      case 'radio-prev': radioPlayer.stepStation(-1); return true;
      case 'radio-next': radioPlayer.stepStation(1); return true;
      case 'radio-volume': { const v = num(cmd.value, 0, 1); if (v === null) return false; radioPlayer.setVolume(v); return true; }
      case 'radio-seek': { const v = num(cmd.value, 0, 1); if (v === null) return false; radioPlayer.seekPodcast(v); return true; }
      case 'radio-station': { const v = num(cmd.value, 0, RADIO_STATIONS.length - 1); if (v === null) return false; radioPlayer.playStation(Math.round(v)); return true; }
      case 'radio-podcast': {
        const ep = cmd.episode;
        if (!ep || typeof ep.audioUrl !== 'string' || !/^https:\/\//.test(ep.audioUrl)) return false;
        const show = PODCAST_SHOWS.find((s) => s.id === ep.showId);
        if (!show) return false;
        radioPlayer.playPodcast(show, {
          title: String(ep.title || '').slice(0, 200),
          audioUrl: ep.audioUrl,
          durationSec: num(ep.durationSec, 0, 86400) ?? 0,
          pubDate: String(ep.pubDate || '').slice(0, 20),
        });
        return true;
      }
      case 'control-headlights': cb.onToggleHeadlights(); return true;
      case 'control-interior': cb.onToggleInteriorLight(); return true;
      case 'control-awning': cb.onToggleAwning(); return true;
      case 'control-hazard': cb.onToggleHazard(); return true;
      case 'control-handbrake': cb.onToggleHandbrake(); return true;
      case 'control-windowtint': cb.onToggleWindowTint(); return true;
      case 'control-wipers': cb.onToggleWipers(); return true;
      case 'control-engine': cb.onToggleEngine(); return true;
      case 'pay-parking': cb.onPayParking(); return true;
      case 'ap-dest':
        if (cmd.value === 'beach' || cmd.value === 'coastal' || cmd.value === 'mountain' || cmd.value === 'home') { cb.onAutopilotDest(cmd.value); return true; }
        return false;
      case 'ap-stop':
        if (typeof cmd.value === 'string' && ['familymart', 'seven', 'robotcafe', 'viewpoint'].includes(cmd.value)) { cb.onAutopilotToggleStop(cmd.value); return true; }
        return false;
      case 'ap-speed':
        if (cmd.value === 'slow' || cmd.value === 'normal' || cmd.value === 'fast') { cb.onAutopilotSpeed(cmd.value); return true; }
        return false;
      case 'ap-start': cb.onAutopilotStart(); return true;
      case 'ap-continue': cb.onAutopilotContinue(); return true;
      case 'ap-cancel': cb.onAutopilotCancel(); return true;
      case 'ap-autopark':
        if (typeof cmd.value === 'string' && cmd.value.length <= 80) { cb.onAutoPark(cmd.value); return true; }
        return false;
      default: return false;
    }
  }

  private bind(): void {
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === this.root) this.callbacks.onClose();
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pg = btn.dataset.page as CarPlayOverlayPage | 'radio';
        if (this.root.classList.contains('entertainment') && (pg === 'control' || pg === 'autopilot')) return;
        this.page = pg;
        this.renderPage();
      });
    });
    const onRadio = (key: string, fn: () => void) => {
      this.root.querySelector(`[data-radio="${key}"]`)?.addEventListener('click', fn);
    };
    onRadio('play', () => radioPlayer.toggle());
    onRadio('prev', () => radioPlayer.stepStation(-1));
    onRadio('next', () => radioPlayer.stepStation(1));
    this.root.querySelector<HTMLInputElement>('[data-radio="volume"]')?.addEventListener('input', (e) => {
      radioPlayer.setVolume(Number((e.target as HTMLInputElement).value) / 100);
    });
    this.root.querySelector<HTMLElement>('[data-radio="seekbar"]')?.addEventListener('click', (e) => {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      radioPlayer.seekPodcast((e.clientX - rect.left) / rect.width);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-radio-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.radioTab = btn.dataset.radioTab as 'stations' | 'podcasts';
        if (this.radioTab === 'podcasts') this.startPodcastFetch();
        this.renderRadio(true);
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-radio-band]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.radioBand = btn.dataset.radioBand as 'ALL' | RadioBand;
        this.renderRadio(true);
      });
    });
    const on = (key: string, fn: () => void) => {
      this.root.querySelector(`[data-cp="${key}"]`)?.addEventListener('click', fn);
    };
    on('return', () => this.callbacks.onClose());
    on('poweroff', () => this.callbacks.onPowerOff());
    on('remote', () => this.openRemote());
    on('youtube', () => this.callbacks.onYouTube?.());
    on('pay-parking', () => this.callbacks.onPayParking());
    on('remote-close', () => this.closeRemoteModal());
    on('remote-fallback', () => {
      this.remoteForceGithub = !this.remoteForceGithub;
      this.drawRemoteQr();
      this.renderRemoteStatus();
    });
    on('remote-regen', () => this.regenerateRemote());
    on('remote-stop', () => this.stopRemote());
    this.root.querySelector<HTMLElement>('[data-cp="remote-modal"]')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.closeRemoteModal();
    });
    on('play', () => this.callbacks.onMusicToggle());
    on('prev', () => this.callbacks.onMusicPrev());
    on('next', () => this.callbacks.onMusicNext());
    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => this.callbacks.onMusicMode(btn.dataset.mode as CarPlayMusicMode));
    });
    this.root.querySelector<HTMLInputElement>('[data-cp="volume"]')?.addEventListener('input', (e) => {
      this.callbacks.onMusicVolume(Number((e.target as HTMLInputElement).value) / 100);
    });
    on('repeat', () => this.callbacks.onMusicRepeatCycle());
    this.root.querySelectorAll<HTMLButtonElement>('[data-track]').forEach((btn) => {
      btn.addEventListener('click', () => this.callbacks.onMusicSelect(Number(btn.dataset.track)));
    });
    this.root.querySelector<HTMLElement>('[data-cp="seekbar"]')?.addEventListener('click', (e) => {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      this.callbacks.onMusicSeek((e.clientX - rect.left) / rect.width);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-ap-dest]').forEach((btn) => {
      btn.addEventListener('click', () => this.callbacks.onAutopilotDest(btn.dataset.apDest as 'beach' | 'mountain' | 'coastal' | 'home'));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-ap-stop]').forEach((btn) => {
      btn.addEventListener('click', () => this.callbacks.onAutopilotToggleStop(btn.dataset.apStop || ''));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-ap-speed]').forEach((btn) => {
      btn.addEventListener('click', () => this.callbacks.onAutopilotSpeed(btn.dataset.apSpeed as 'slow' | 'normal' | 'fast'));
    });
    on('ap-start', () => {
      if (this.state?.autopilot.status === 'paused') this.callbacks.onAutopilotContinue();
      else this.callbacks.onAutopilotStart();
    });
    on('ap-cancel', () => this.callbacks.onAutopilotCancel());
    // 自動停車大按鈕：停入最近空格（id 由 renderAutopilot 寫入 dataset）。
    on('ap-autopark-main', () => {
      const btn = this.root.querySelector<HTMLButtonElement>('[data-cp="ap-autopark-main"]');
      if (btn && !btn.disabled && btn.dataset.apPark) this.callbacks.onAutoPark(btn.dataset.apPark);
    });
    // 自動停車格按鈕是動態重建的，用事件委派綁一次。
    this.root.querySelector<HTMLElement>('[data-cp="ap-autopark"]')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ap-park]');
      if (btn && !btn.disabled) this.callbacks.onAutoPark(btn.dataset.apPark || '');
    });
    const controls: Record<string, () => void> = {
      headlights: () => this.callbacks.onToggleHeadlights(),
      interior: () => this.callbacks.onToggleInteriorLight(),
      awning: () => this.callbacks.onToggleAwning(),
      hazard: () => this.callbacks.onToggleHazard(),
      handbrake: () => this.callbacks.onToggleHandbrake(),
      windowtint: () => this.callbacks.onToggleWindowTint(),
      wipers: () => this.callbacks.onToggleWipers(),
      engine: () => this.callbacks.onToggleEngine(),
    };
    this.root.querySelectorAll<HTMLButtonElement>('[data-control]').forEach((btn) => {
      btn.addEventListener('click', () => controls[btn.dataset.control || '']?.());
    });
  }
}

// ================= 手機版 CarPlay 遙控頁 =================
// 手機開啟圖碼 開啟 ?r=<連線代號> 時，不啟動遊戲，改顯示
// 手機格式的 CarPlay 遙控器：五個分頁（音樂／收音機／導航／車控／
// 自動駕駛）功能與車上大面板相同，指令經 WebRTC 直連送回遊戲。

const REMOTE_STYLE = `
#carplay-remote{position:fixed;inset:0;z-index:9999;overflow-y:auto;overflow-x:hidden;background:#0b1018;color:#f4f7fb;font-family:system-ui,-apple-system,"PingFang TC","Microsoft JhengHei",sans-serif;-webkit-tap-highlight-color:transparent}
#carplay-remote *{box-sizing:border-box}
.rm-wrap{max-width:560px;margin:0 auto;padding:14px 14px 96px}
.rm-head{display:flex;align-items:center;gap:10px;padding:6px 2px 12px}
.rm-head h1{font-size:20px;white-space:nowrap;margin:0;font-weight:900;flex:1}
.rm-conn{font-size:13px;white-space:nowrap;font-weight:800;color:#fbbf24}
.rm-conn.ok{color:#4ade80}.rm-conn.err{color:#f87171}
.rm-power{border:1.5px solid rgba(255,255,255,.25);background:#252c37;color:#f4f7fb;border-radius:999px;padding:10px 14px;font-size:15px;white-space:nowrap;font-weight:850;cursor:pointer;min-height:48px}
.rm-power.on{background:#14532d;border-color:#4ade80;color:#bbf7d0}
.rm-status{background:#1b222d;border-radius:14px;padding:11px 14px;font-size:14px;font-weight:750;color:#bae6fd;margin-bottom:12px;line-height:1.55}
.rm-status.err{background:#7f1d1d;color:#fecaca}
.rm-retry{display:none;width:100%;border:0;border-radius:14px;background:#0284c7;color:#fff;padding:14px;font-size:16px;font-weight:850;cursor:pointer;margin-bottom:12px;min-height:54px}
.rm-parking-alert{display:none;text-align:center;border:2.5px solid #fbbf24;border-radius:16px;padding:13px 14px;margin-bottom:12px;font-size:18px;line-height:1.45;font-weight:950;color:#fff7d6;background:rgba(120,72,10,.96);animation:rm-parking-flash .9s ease-in-out infinite alternate}
.rm-parking-alert.show{display:block}
.rm-paybar{display:none;align-items:center;gap:10px;border:2.5px solid #4ade80;border-radius:16px;padding:12px 14px;margin-bottom:12px;color:#ecfdf5;background:rgba(6,60,38,.97)}
.rm-paybar.show{display:flex}
.rm-paybar-text{flex:1;font-size:17px;line-height:1.4;font-weight:950}
.rm-paybar button{border:0;border-radius:14px;background:#16a34a;color:#fff;padding:14px 16px;font-size:17px;font-weight:950;cursor:pointer;min-height:56px;white-space:nowrap}
@keyframes rm-parking-flash{from{background:rgba(120,72,10,.96);border-color:#fbbf24;box-shadow:0 0 0 rgba(251,191,36,0)}to{background:rgba(2,105,161,.97);border-color:#7dd3fc;box-shadow:0 0 30px rgba(56,189,248,.85)}}
.rm-page{display:none}.rm-page.active{display:block}
/* 開啟圖碼先顯示電源開關畫面，開啟才進 CarPlay 主畫面 */
#carplay-remote.standby .rm-main,#carplay-remote.standby .rm-tabs,#carplay-remote.standby .rm-power,#carplay-remote.standby .rm-status{display:none}
#carplay-remote.standby .rm-wrap{padding-bottom:24px}
#carplay-remote.connected .rm-wrap>.rm-status{display:none}
.rm-standby{display:none;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:12vh 10px 40px}
#carplay-remote.standby .rm-standby{display:flex}
.rm-standby-title{font-size:24px;font-weight:900;margin-bottom:42px}
.rm-standby-power{width:150px;height:150px;border-radius:50%;border:5px solid #7dd3fc;background:rgba(56,189,248,.08);color:#7dd3fc;font-size:84px;line-height:1;cursor:pointer;box-shadow:0 0 44px rgba(56,189,248,.35)}
.rm-standby-power:active{transform:scale(.96);background:rgba(56,189,248,.2)}
.rm-standby-label{font-size:21px;font-weight:900;margin-top:34px}
.rm-standby-sub{color:#aeb9c6;font-size:15px;font-weight:700;margin-top:10px;line-height:1.6}
.rm-exit{margin-top:36px;border:1.5px solid rgba(255,255,255,.28);background:transparent;color:#aeb9c6;border-radius:999px;padding:12px 22px;font-size:15px;font-weight:800;cursor:pointer;min-height:50px}
.rm-home-top{display:flex;align-items:center;gap:12px;margin-bottom:14px}
.rm-home-time{font-size:40px;font-weight:900;line-height:1}
.rm-home-batt{background:#123d2a;color:#65f0a4;border-radius:999px;padding:5px 12px;font-weight:800}
.rm-apps{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.rm-app{border:0;border-radius:20px;color:#fff;padding:24px 10px;font-size:20px;font-weight:900;cursor:pointer;min-height:104px}
.rm-app small{display:block;font-size:13px;font-weight:700;opacity:.85;margin-top:6px}
.rm-app:active{transform:scale(.97)}
.rm-card{background:#151d29;border:1px solid rgba(255,255,255,.1);border-radius:20px;padding:18px;margin-bottom:14px}
.rm-cover{width:112px;height:112px;border-radius:20px;background:linear-gradient(145deg,#f6c453,#e11d48);display:flex;align-items:center;justify-content:center;font-size:58px;margin:0 auto 12px}
.rm-track{font-size:24px;font-weight:900;text-align:center}
.rm-artist{color:#aeb9c6;text-align:center;margin:5px 0 14px;font-weight:700}
.rm-progress{display:flex;align-items:center;gap:9px;color:#93a3b5;font-size:13px;font-weight:700}
.rm-bar{flex:1;height:12px;background:#39424f;border-radius:99px;overflow:hidden;cursor:pointer}
.rm-bar i{display:block;height:100%;background:#38bdf8;border-radius:99px}
.rm-controls{display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;margin:16px 0 6px}
.rm-round{width:60px;height:60px;border-radius:50%;border:0;background:#2b3442;color:#fff;font-size:25px;cursor:pointer}
.rm-round.main{width:76px;height:76px;background:#f4f7fb;color:#111827;font-size:32px}
.rm-round:active,.rm-btn:active,.rm-row:active{transform:scale(.97)}
.rm-modes{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin:12px 0}
.rm-btn{white-space:nowrap;border:1.5px solid rgba(255,255,255,.16);border-radius:999px;background:#252c37;color:#e8eef6;padding:11px 16px;font-size:15px;font-weight:800;cursor:pointer;min-height:50px}
.rm-btn.active{background:#1f7ae0;border-color:#38bdf8;color:#fff}
.rm-btn.green.active{background:#14532d;border-color:#4ade80}
.rm-btn.amber.active{background:#7c4a03;border-color:#fbbf24}
.rm-btn:disabled{opacity:.4}
.rm-volume{display:flex;align-items:center;gap:10px;color:#aeb9c6;font-weight:750;margin-top:10px}
.rm-volume input{flex:1;min-width:0;accent-color:#38bdf8;height:36px}
.rm-lyrics{text-align:center;background:#111827;border:1px solid rgba(255,255,255,.1);border-radius:16px;padding:14px;margin-bottom:14px;display:none}
.rm-lyrics.show{display:block}
.rm-lyrics .sec{color:#fbbf24;font-weight:850;font-size:13px;letter-spacing:2px}
.rm-lyrics .line{color:#7d8ca3;font-size:16px;font-weight:700;line-height:1.7}
.rm-lyrics .line.active{color:#fff;font-size:21px;font-weight:900}
.rm-label{font-weight:850;color:#aeb9c6;margin:16px 2px 9px;font-size:15px}
.rm-row{display:flex;align-items:center;gap:11px;width:100%;text-align:left;border:1px solid rgba(255,255,255,.1);background:#1f2733;color:#e8eef6;border-radius:15px;padding:13px;cursor:pointer;font-size:16px;font-weight:750;min-height:58px;margin-bottom:9px}
.rm-row small{display:block;color:#93a3b5;font-weight:600;font-size:13px;margin-top:2px}
.rm-row.active{background:#14532d;border-color:#4ade80;color:#fff}
.rm-row:disabled{opacity:.45}
.rm-row .tail{margin-left:auto;color:#7dd3fc;font-weight:900;white-space:nowrap;text-align:right}
.rm-grid{display:grid;grid-template-columns:1fr 1fr;gap:11px}
.rm-ctl{border:1px solid rgba(255,255,255,.13);border-radius:17px;background:#252c37;color:#f4f7fb;padding:19px 10px;min-height:104px;cursor:pointer;font-size:18px;font-weight:850}
.rm-ctl small{display:block;margin-top:8px;color:#aeb9c6;font-size:14px;font-weight:650}
.rm-ctl.on{background:#14532d;border-color:#4ade80}
.rm-ctl.warn.on{background:#7f1d1d;border-color:#f87171}
.rm-map{position:relative;height:300px;border-radius:18px;overflow:hidden;background:linear-gradient(#2f6b45 0 48%,#d9b96f 48% 68%,#1d7fb8 68%)}
.rm-place{position:absolute;transform:translate(-50%,-50%);background:rgba(10,16,24,.78);padding:4px 8px;border-radius:7px;font-weight:800;font-size:13px;white-space:nowrap}
.rm-marker{position:absolute;width:32px;height:32px;transform:translate(-50%,-50%);z-index:2}
.rm-marker:before{content:"";position:absolute;inset:2px;background:#38bdf8;clip-path:polygon(50% 0,100% 100%,50% 76%,0 100%)}
.rm-info{display:grid;grid-template-columns:1fr 1fr;gap:9px 16px;font-size:15px;margin-top:14px}
.rm-info b{color:#fbbf24}
.rm-freq{font-size:36px;font-weight:900;color:#7dd3fc;line-height:1.1}
.rm-big{width:100%;border:0;border-radius:16px;padding:17px;font-size:20px;font-weight:900;cursor:pointer;min-height:64px;margin-top:12px}
.rm-big small{display:block;font-size:14px;font-weight:750;margin-top:4px}
.rm-big.park{background:#0284c7;color:#fff}.rm-big.park small{color:#bae6fd}
.rm-big.go{background:#22c55e;color:#06280f}
.rm-big.cancel{background:#7f1d1d;color:#fecaca}
.rm-big:disabled{background:#374151;color:#d1d5db}.rm-big:disabled small{color:#fbbf24}
.rm-rowflex{display:flex;gap:9px;flex-wrap:wrap}
.rm-tabs{position:fixed;left:0;right:0;bottom:0;z-index:5;background:rgba(13,18,27,.97);border-top:1px solid rgba(255,255,255,.14);display:flex;padding:8px 6px calc(8px + env(safe-area-inset-bottom))}
.rm-tab{flex:1;min-width:0;border:0;background:transparent;color:#aeb9c6;border-radius:14px;padding:9px 1px;font-size:13px;white-space:nowrap;font-weight:850;cursor:pointer;min-height:58px;line-height:1.35}
.rm-tab.active{background:#1f7ae0;color:#fff}
/* ===== 2026-12-21 Mo：高科技觸控透明感（玻璃擬態）=====
   只改視覺排列，不動連線/指令/QR 直達邏輯。 */
html,body{background:#05080f}
#carplay-remote{background:
 radial-gradient(120% 70% at 85% -10%,rgba(56,189,248,.28),transparent 55%),
 radial-gradient(100% 60% at -10% 30%,rgba(45,212,191,.20),transparent 55%),
 radial-gradient(90% 55% at 110% 85%,rgba(167,139,250,.22),transparent 55%),
 linear-gradient(165deg,#0a1220 0%,#05080f 55%,#081018 100%)}
#carplay-remote::before{content:"";position:fixed;inset:0;pointer-events:none;opacity:.5;
 background:linear-gradient(rgba(125,211,252,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(125,211,252,.05) 1px,transparent 1px);
 background-size:44px 44px;mask-image:radial-gradient(90% 70% at 50% 0%,#000,transparent 75%)}
.rm-wrap{position:relative;padding:16px 14px 118px}
.rm-head{padding:10px 4px 14px}
.rm-head h1{font-size:19px;letter-spacing:.5px;background:linear-gradient(90deg,#fff,#7dd3fc 60%,#5eead4);-webkit-background-clip:text;background-clip:text;color:transparent}
.rm-conn{padding:6px 11px;border-radius:999px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);font-size:12px}
.rm-conn.ok{box-shadow:0 0 18px rgba(74,222,128,.35)}
.rm-power,.rm-btn,.rm-exit{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.22);backdrop-filter:blur(16px) saturate(160%);-webkit-backdrop-filter:blur(16px) saturate(160%);box-shadow:inset 0 1px 0 rgba(255,255,255,.25),0 8px 24px rgba(0,0,0,.35);transition:transform .12s,background .2s,box-shadow .2s}
.rm-power.on{background:rgba(34,197,94,.22);border-color:rgba(74,222,128,.7);box-shadow:0 0 22px rgba(74,222,128,.35),inset 0 1px 0 rgba(255,255,255,.3)}
.rm-status,.rm-card,.rm-lyrics{background:linear-gradient(150deg,rgba(255,255,255,.11),rgba(255,255,255,.045));border:1px solid rgba(255,255,255,.18);backdrop-filter:blur(20px) saturate(170%);-webkit-backdrop-filter:blur(20px) saturate(170%);box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 18px 40px rgba(0,0,0,.38);border-radius:24px}
.rm-status{border-radius:18px;color:#bae6fd}
.rm-status.err{background:linear-gradient(150deg,rgba(248,113,113,.28),rgba(127,29,29,.35));color:#fecaca}
.rm-retry{background:linear-gradient(135deg,rgba(56,189,248,.85),rgba(45,212,191,.8));box-shadow:0 12px 30px rgba(56,189,248,.4),inset 0 1px 0 rgba(255,255,255,.45);border-radius:18px}
.rm-parking-alert{backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border-radius:20px}
/* 待機電源：雙環光暈 */
.rm-standby-title{letter-spacing:1px;background:linear-gradient(90deg,#fff,#7dd3fc,#5eead4);-webkit-background-clip:text;background-clip:text;color:transparent}
.rm-standby-power{position:relative;background:radial-gradient(circle at 35% 30%,rgba(255,255,255,.22),rgba(56,189,248,.10) 55%,rgba(56,189,248,.04));border:2px solid rgba(125,211,252,.75);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);box-shadow:0 0 0 14px rgba(56,189,248,.07),0 0 0 30px rgba(56,189,248,.045),0 0 70px rgba(56,189,248,.5),inset 0 2px 0 rgba(255,255,255,.4);animation:rm-pulse 2.6s ease-in-out infinite}
@keyframes rm-pulse{0%,100%{box-shadow:0 0 0 12px rgba(56,189,248,.08),0 0 0 26px rgba(56,189,248,.04),0 0 55px rgba(56,189,248,.4),inset 0 2px 0 rgba(255,255,255,.4)}50%{box-shadow:0 0 0 18px rgba(56,189,248,.05),0 0 0 38px rgba(56,189,248,.025),0 0 85px rgba(56,189,248,.6),inset 0 2px 0 rgba(255,255,255,.4)}}
/* 主畫面 */
.rm-home-time{font-size:44px;letter-spacing:1px;text-shadow:0 0 26px rgba(125,211,252,.45)}
.rm-home-batt{background:rgba(34,197,94,.18);border:1px solid rgba(74,222,128,.5);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
.rm-app{border:1px solid rgba(255,255,255,.28)!important;backdrop-filter:blur(18px) saturate(170%);-webkit-backdrop-filter:blur(18px) saturate(170%);box-shadow:inset 0 1px 0 rgba(255,255,255,.4),0 16px 34px rgba(0,0,0,.4);border-radius:26px;transition:transform .12s}
.rm-apps .rm-app:nth-child(1){background:linear-gradient(145deg,rgba(244,114,182,.75),rgba(225,29,72,.55))!important}
.rm-apps .rm-app:nth-child(2){background:linear-gradient(145deg,rgba(251,191,36,.72),rgba(180,83,9,.55))!important}
.rm-apps .rm-app:nth-child(3){background:linear-gradient(145deg,rgba(52,211,153,.72),rgba(21,128,61,.55))!important}
.rm-apps .rm-app:nth-child(4){background:linear-gradient(145deg,rgba(96,165,250,.75),rgba(29,78,216,.55))!important}
.rm-apps .rm-app:nth-child(5){background:linear-gradient(145deg,rgba(45,212,191,.75),rgba(15,118,110,.55))!important}
/* 音樂 */
.rm-cover{background:linear-gradient(145deg,rgba(246,196,83,.9),rgba(225,29,72,.85));border:1px solid rgba(255,255,255,.4);box-shadow:0 18px 40px rgba(225,29,72,.4),inset 0 2px 0 rgba(255,255,255,.5);border-radius:26px}
.rm-bar{background:rgba(255,255,255,.14);height:10px}
.rm-bar i{background:linear-gradient(90deg,#38bdf8,#5eead4);box-shadow:0 0 14px rgba(56,189,248,.8)}
.rm-round{background:rgba(255,255,255,.09);border:1px solid rgba(255,255,255,.22);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);box-shadow:inset 0 1px 0 rgba(255,255,255,.3),0 10px 24px rgba(0,0,0,.35);transition:transform .12s}
.rm-round.main{background:linear-gradient(150deg,rgba(255,255,255,.96),rgba(186,230,253,.9));box-shadow:0 0 34px rgba(125,211,252,.55),inset 0 2px 0 #fff}
.rm-btn.active{background:linear-gradient(135deg,rgba(56,189,248,.8),rgba(37,99,235,.75));border-color:rgba(125,211,252,.9);box-shadow:0 0 22px rgba(56,189,248,.5),inset 0 1px 0 rgba(255,255,255,.4)}
.rm-btn.green.active{background:linear-gradient(135deg,rgba(34,197,94,.75),rgba(21,128,61,.7));border-color:rgba(74,222,128,.9);box-shadow:0 0 22px rgba(34,197,94,.45)}
.rm-btn.amber.active{background:linear-gradient(135deg,rgba(251,191,36,.75),rgba(180,83,9,.7));border-color:rgba(251,191,36,.9);box-shadow:0 0 22px rgba(251,191,36,.4)}
.rm-lyrics .line.active{text-shadow:0 0 20px rgba(56,189,248,.85)}
.rm-volume input{accent-color:#38bdf8}
/* 清單與車控 */
.rm-row{background:linear-gradient(150deg,rgba(255,255,255,.09),rgba(255,255,255,.04));border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(16px) saturate(160%);-webkit-backdrop-filter:blur(16px) saturate(160%);box-shadow:inset 0 1px 0 rgba(255,255,255,.18);border-radius:18px;transition:transform .12s,background .2s}
.rm-row.active{background:linear-gradient(135deg,rgba(34,197,94,.5),rgba(21,128,61,.4));border-color:rgba(74,222,128,.8);box-shadow:0 0 24px rgba(34,197,94,.35)}
.rm-ctl{background:linear-gradient(150deg,rgba(255,255,255,.10),rgba(255,255,255,.04));border:1px solid rgba(255,255,255,.18);backdrop-filter:blur(18px) saturate(160%);-webkit-backdrop-filter:blur(18px) saturate(160%);box-shadow:inset 0 1px 0 rgba(255,255,255,.2),0 14px 30px rgba(0,0,0,.35);border-radius:22px;transition:transform .12s,background .2s,box-shadow .2s}
.rm-ctl.on{background:linear-gradient(150deg,rgba(34,197,94,.45),rgba(21,128,61,.35));border-color:rgba(74,222,128,.85);box-shadow:0 0 26px rgba(34,197,94,.4),inset 0 1px 0 rgba(255,255,255,.35)}
.rm-ctl.warn.on{background:linear-gradient(150deg,rgba(248,113,113,.45),rgba(127,29,29,.4));border-color:rgba(248,113,113,.85);box-shadow:0 0 26px rgba(248,113,113,.4)}
.rm-map{border:1px solid rgba(255,255,255,.25);box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 16px 36px rgba(0,0,0,.4)}
.rm-place{background:rgba(5,12,20,.55);border:1px solid rgba(255,255,255,.25);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
.rm-big{border:1px solid rgba(255,255,255,.3);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);box-shadow:inset 0 1px 0 rgba(255,255,255,.4),0 16px 36px rgba(0,0,0,.4);border-radius:20px;transition:transform .12s}
.rm-big.park{background:linear-gradient(135deg,rgba(56,189,248,.85),rgba(2,132,199,.75))}
.rm-big.go{background:linear-gradient(135deg,rgba(74,222,128,.9),rgba(22,163,74,.8))}
.rm-big.cancel{background:linear-gradient(135deg,rgba(248,113,113,.55),rgba(127,29,29,.55));color:#fecaca}
.rm-big:disabled{background:rgba(255,255,255,.08);color:#9fb0c3;box-shadow:none}
/* 浮動玻璃分頁列 */
.rm-tabs{left:10px;right:10px;bottom:calc(10px + env(safe-area-inset-bottom));border:1px solid rgba(255,255,255,.22);border-radius:26px;background:linear-gradient(150deg,rgba(255,255,255,.14),rgba(255,255,255,.05));backdrop-filter:blur(24px) saturate(180%);-webkit-backdrop-filter:blur(24px) saturate(180%);box-shadow:inset 0 1px 0 rgba(255,255,255,.3),0 22px 48px rgba(0,0,0,.5);padding:7px 5px}
.rm-tab{border-radius:19px;transition:background .2s,color .2s,transform .12s}
.rm-tab.active{background:linear-gradient(150deg,rgba(56,189,248,.85),rgba(37,99,235,.75));box-shadow:0 0 24px rgba(56,189,248,.55),inset 0 1px 0 rgba(255,255,255,.45);color:#fff}
.rm-tab:active,.rm-app:active,.rm-big:active{transform:scale(.96)}
/* 版權宣告（Mo 2026-12-23）：頁尾白色小字，待機電源畫面與主畫面捲到底都看得到，不擋任何按鈕。
   wrap 改直向 flex＋滿高，頁尾 margin-top:auto 貼齊底部預留區，主畫面內容短時也不會被浮動分頁列遮住 */
.rm-wrap{display:flex;flex-direction:column;min-height:100dvh}
#carplay-remote.standby .rm-wrap{padding-bottom:calc(24px + env(safe-area-inset-bottom))}
.rm-copyright{margin:auto 0 4px;padding-top:22px;text-align:center;color:rgba(255,255,255,.75);font-size:12px;font-weight:600;letter-spacing:.3px;pointer-events:none}
@media (prefers-reduced-motion:reduce){.rm-standby-power{animation:none}}
`;

type RemoteRadioState = typeof radioPlayer.state;

// CarPlay 同步規則（Mo 2026-12-30）：車內 CarPlay 改目的地／停靠／速度／自駕／自動停車／繳費／
// 車控／音樂／收音機 Podcast／導航電源／版權時，必須同輪相對更新三處：車內頁、
// 本檔遊戲內遙控頁、assets/remote.html 獨立遙控頁（之後同步 GitHub 備援 repo），
// 並檢查 handleRemoteCommand 白名單接受新值、state 能標示 active/disabled。
/**
 * 顯示手機遙控頁並回傳 true（不啟動遊戲）。連線代號來源依序：
 * 手動輸入 override → ?r= 參數 → #r= hash → sessionStorage（見 detectRemoteCode）。
 */
export function initCarPlayRemoteMode(overrideCode?: string): boolean {
  const room = normalizeRemoteCode(overrideCode) || detectRemoteCode();
  if (!room) return false;
  rememberRemoteCode(room);
  document.getElementById('carplay-remote-boot')?.remove();
  document.getElementById('title-screen')?.remove();
  if (!document.getElementById('carplay-remote-style')) {
    const style = document.createElement('style');
    style.id = 'carplay-remote-style';
    style.textContent = REMOTE_STYLE;
    document.head.appendChild(style);
  }
  document.title = 'MAZYLAB CarPlay 遙控器';
  const root = document.createElement('div');
  root.id = 'carplay-remote';
  root.innerHTML = `
    <div class="rm-wrap">
      <div class="rm-head">
        <h1>🚐 CarPlay 遙控器</h1>
        <span class="rm-conn" data-rm="conn">● 連線中</span>
        <button class="rm-power" data-rm="power">⏻ 電源</button>
      </div>
      <div class="rm-status" data-rm="status">正在連回遊戲裡的 CarPlay…</div>
      <button class="rm-retry" data-rm="retry">↻ 重新連線</button>
      <div class="rm-parking-alert" data-rm="parking-alert" role="status" aria-live="polite"></div>
      <div class="rm-paybar" data-rm="paybar" role="status" aria-live="polite">
        <div class="rm-paybar-text" data-rm="paybar-text"></div>
        <button data-rm="pay-parking">🎫 自動結清</button>
      </div>
      <div class="rm-standby">
        <div class="rm-standby-title">🚐 MAZYLAB CarPlay</div>
        <button class="rm-standby-power" data-rm="standby-power" aria-label="開啟 CarPlay 電源">⏻</button>
        <div class="rm-standby-label">點電源開啟 CarPlay</div>
        <div class="rm-standby-sub" data-rm="standby-sub">正在連回遊戲裡的 CarPlay…</div>
        <button class="rm-exit" data-rm="exit">離開遙控器，玩遊戲</button>
      </div>
      <div class="rm-main">
        <section class="rm-page active" data-rm-page="home">
          <div class="rm-home-top"><span class="rm-home-time" data-rm="home-time">--:--</span><span class="rm-home-batt" data-rm="home-batt">🔋 --%</span></div>
          <div class="rm-card">
            <div class="rm-track" style="text-align:left" data-rm="home-track">—</div>
            <div class="rm-artist" style="text-align:left;margin-bottom:0" data-rm="home-nav">—</div>
          </div>
          <div class="rm-status" data-rm="home-ap">—</div>
          <div class="rm-apps">
            <button class="rm-app" style="background:#e11d48" data-rm-goto="music">♫ 音樂<small>主題曲・輕音樂・卡拉 OK</small></button>
            <button class="rm-app" style="background:#b45309" data-rm-goto="radio">📻 收音機<small>FM／AM・Podcast</small></button>
            <button class="rm-app" style="background:#22a367" data-rm-goto="nav">🧭 導航<small>位置・方向・剩餘距離</small></button>
            <button class="rm-app" style="background:#1f7ae0" data-rm-goto="control">🚐 車控<small>燈光・車邊帳・雨刷</small></button>
            <button class="rm-app" style="background:#0f766e;grid-column:1/-1" data-rm-goto="autopilot">🤖 自動駕駛<small>路線・停靠・自動停車</small></button>
          </div>
        </section>
        <section class="rm-page" data-rm-page="music">
          <div class="rm-card">
            <div class="rm-cover" data-rm="cover">♪</div>
            <div class="rm-track" data-rm="track">—</div>
            <div class="rm-artist" data-rm="artist">等待連線</div>
            <div class="rm-progress"><span data-rm="elapsed">0:00</span><div class="rm-bar" data-rm="seekbar"><i data-rm="progress" style="width:0%"></i></div><span data-rm="duration">0:00</span></div>
            <div class="rm-controls">
              <button class="rm-round" data-cmd="music-prev">⏮</button>
              <button class="rm-round main" data-rm="play" data-cmd="music-toggle">▶</button>
              <button class="rm-round" data-cmd="music-next">⏭</button>
              <button class="rm-btn" data-rm="repeat" data-cmd="music-repeat">🔁 清單循環</button>
            </div>
            <div class="rm-modes">
              <button class="rm-btn" data-rm-mode="light">輕音樂</button>
              <button class="rm-btn" data-rm-mode="ocean">海浪聲</button>
              <button class="rm-btn" data-rm-mode="mix">混音</button>
            </div>
            <label class="rm-volume">🔈 <input data-rm="volume" type="range" min="0" max="100" value="65"> 🔊</label>
          </div>
          <div class="rm-lyrics" data-rm="lyrics"></div>
          <div class="rm-label">🎵 曲目</div>
          <div data-rm="tracks"></div>
        </section>
        <section class="rm-page" data-rm-page="radio">
          <div class="rm-card">
            <div class="rm-freq" data-rm="radio-freq">— —</div>
            <div class="rm-track" style="text-align:left" data-rm="radio-name">選一個電台或 Podcast</div>
            <div class="rm-artist" style="text-align:left" data-rm="radio-status">播收音機時音樂會自動暫停</div>
            <div class="rm-progress" data-rm="radio-progress-wrap" style="display:none"><span data-rm="radio-elapsed">0:00</span><div class="rm-bar" data-rm="radio-seekbar"><i data-rm="radio-progress" style="width:0%"></i></div><span data-rm="radio-duration">0:00</span></div>
            <div class="rm-controls">
              <button class="rm-round" data-cmd="radio-prev">⏮</button>
              <button class="rm-round main" data-rm="radio-play" data-cmd="radio-toggle">▶</button>
              <button class="rm-round" data-cmd="radio-next">⏭</button>
            </div>
            <label class="rm-volume">🔈 <input data-rm="radio-volume" type="range" min="0" max="100" value="80"> 🔊</label>
          </div>
          <div class="rm-modes" style="justify-content:flex-start">
            <button class="rm-btn active" data-rm-radio-tab="stations">📻 電台</button>
            <button class="rm-btn" data-rm-radio-tab="podcasts">🎙 Podcast</button>
          </div>
          <div data-rm="stations"></div>
          <div data-rm="podcasts" style="display:none"></div>
        </section>
        <section class="rm-page" data-rm-page="nav">
          <div class="rm-card">
            <div class="rm-map">
              <span class="rm-place" style="left:24%;top:18%">⛰ 山頂露營場</span>
              <span class="rm-place" style="left:45%;top:38%">🌲 海岸林道</span>
              <span class="rm-place" style="left:58%;top:61%">🏖 金黃沙灘</span>
              <span class="rm-place" style="left:82%;top:55%">🗼 觀海岬角</span>
              <span class="rm-place" style="left:76%;top:24%">💧 山湖瀑布</span>
              <div class="rm-marker" data-rm="marker"></div>
            </div>
            <div class="rm-info">
              <div>目前位置：<b data-rm="location">—</b></div>
              <div>車頭方向：<b data-rm="heading">—</b></div>
              <div>行駛時速：<b data-rm="speed">—</b></div>
              <div>目的地：<b data-rm="destination">—</b></div>
              <div>剩餘距離：<b data-rm="distance">—</b></div>
              <div>時間／電量：<b data-rm="time-batt">—</b></div>
            </div>
          </div>
        </section>
        <section class="rm-page" data-rm-page="control">
          <div class="rm-grid" data-rm="controls"></div>
          <div class="rm-card" style="margin-top:14px">
            <div style="display:flex;justify-content:space-between;font-weight:850"><span>🔋 車載鋰電與太陽能</span><span data-rm="powerpct">—</span></div>
            <div class="rm-bar" style="margin:12px 0"><i data-rm="powerbar" style="width:0%;background:#22c55e"></i></div>
            <div style="color:#aeb9c6;font-weight:650" data-rm="powertext">—</div>
          </div>
        </section>
        <section class="rm-page" data-rm-page="autopilot">
          <button class="rm-big park" data-rm="ap-autopark-main">🅿 自動停車<small data-rm="ap-autopark-note">停入最近的空格</small></button>
          <div class="rm-label">附近停車格</div>
          <div data-rm="ap-autopark"></div>
          <div class="rm-label">🎯 目的地</div>
          <div class="rm-rowflex">
            <button class="rm-btn green" data-rm-ap-dest="beach">🏖 海邊營地</button>
            <button class="rm-btn green" data-rm-ap-dest="coastal">🌴 濱海營地</button>
            <button class="rm-btn green" data-rm-ap-dest="mountain">⛰ 山頂營地</button>
            <button class="rm-btn green" data-rm-ap-dest="home">🏠 回家</button>
          </div>
          <div class="rm-label">🛑 沿路停靠</div>
          <div class="rm-rowflex" data-rm="ap-stops"></div>
          <div class="rm-label">🚐 行駛速度</div>
          <div class="rm-rowflex">
            <button class="rm-btn green" data-rm-ap-speed="slow">🐢 悠閒</button>
            <button class="rm-btn green" data-rm-ap-speed="normal">🚐 適中</button>
            <button class="rm-btn green" data-rm-ap-speed="fast">💨 快速</button>
          </div>
          <div class="rm-status" style="margin-top:16px" data-rm="ap-status">—</div>
          <button class="rm-big go" data-rm="ap-start">▶ 開始自動駕駛</button>
          <button class="rm-big cancel" data-rm="ap-cancel" style="display:none">✕ 取消自動駕駛，手動接管</button>
        </section>
      </div>
      <footer class="rm-copyright" data-rm="copyright">${COPYRIGHT_NOTICE}</footer>
    </div>
    <nav class="rm-tabs">
      <button class="rm-tab active" data-rm-tab="home">🏠<br>主畫面</button>
      <button class="rm-tab" data-rm-tab="music">♫<br>音樂</button>
      <button class="rm-tab" data-rm-tab="radio">📻<br>收音機</button>
      <button class="rm-tab" data-rm-tab="nav">🧭<br>導航</button>
      <button class="rm-tab" data-rm-tab="control">🚐<br>車控</button>
      <button class="rm-tab" data-rm-tab="autopilot">🤖<br>自動駕駛</button>
    </nav>`;
  root.classList.add('standby');
  document.body.appendChild(root);
  root.querySelector('[data-rm="exit"]')?.addEventListener('click', () => {
    forgetRemoteCode();
    const url = new URL(window.location.href);
    url.searchParams.delete('r');
    url.searchParams.delete('carplay-remote');
    url.hash = '';
    window.location.replace(url.toString());
  });
  new CarPlayRemoteClient(root, room).start();
  return true;
}

class CarPlayRemoteClient {
  private root: HTMLElement;
  private room: string;
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private bc: BroadcastChannel | null = null;
  private mqtt: RemoteMqtt | null = null;
  private transports = new Set<'peer' | 'bc' | 'mqtt'>();
  private lastStateSeq = 0;
  private lastStateAt = 0;
  private peerRetryTimer = 0;
  private helloTimer = 0;
  private state: CarPlayOverlayState | null = null;
  private radio: RemoteRadioState | null = null;
  private cmdSeq = 0;
  private parkSignature = '';
  private connectTimer = 0;
  private get transport(): boolean { return this.transports.size > 0; }
  /** 是否已按電源進入主畫面（開啟圖碼 先停在電源開關畫面）。 */
  private entered = false;
  private powerRequested = false;

  constructor(root: HTMLElement, room: string) {
    this.root = root;
    this.room = room;
    this.buildStaticLists();
    this.bind();
  }

  public start(): void {
    this.connect();
  }

  private q<T extends HTMLElement = HTMLElement>(key: string): T | null {
    return this.root.querySelector<T>(`[data-rm="${key}"]`);
  }

  private setStatus(text: string, kind: '' | 'ok' | 'err'): void {
    this.root.classList.toggle('connected', kind === 'ok');
    const conn = this.q('conn');
    if (conn) {
      conn.textContent = kind === 'ok' ? '● 已連線' : kind === 'err' ? '● 未連線' : '● 連線中';
      conn.className = `rm-conn${kind ? ' ' + kind : ''}`;
    }
    const status = this.q('status');
    if (status) {
      status.textContent = text;
      status.className = `rm-status${kind === 'err' ? ' err' : ''}`;
    }
    const retry = this.q('retry');
    if (retry) retry.style.display = kind === 'err' ? 'block' : 'none';
    const standbySub = this.q('standby-sub');
    if (standbySub && !this.entered && !this.powerRequested) {
      standbySub.textContent = kind === 'ok'
        ? '已連線，點電源開啟 CarPlay'
        : kind === 'err' ? text : '正在連回遊戲裡的 CarPlay…';
    }
  }

  private connect(): void {
    this.teardownTransport();
    this.transports.clear();
    this.lastStateSeq = 0;
    this.setStatus('正在連回遊戲裡的 CarPlay…', '');
    // 同瀏覽器本機通道（同裝置測試）。
    try {
      this.bc = new BroadcastChannel(`mazy-carplay-remote-${this.room}`);
      this.bc.onmessage = (e: MessageEvent) => this.handleEnvelope(e.data as RemoteEnvelope, 'bc');
      this.bc.postMessage({ kind: 'hello' } satisfies RemoteEnvelope);
    } catch { this.bc = null; }
    // 主通道：即時訊息三條通道 同時連、自動重連，
    // 不需手機與遊戲裝置 WebRTC 直連（2026-12-15 實機未連線修復）。
    try {
      const mqtt = new RemoteMqtt('phone');
      this.mqtt = mqtt;
      const topics = remoteMqttTopics(this.room);
      mqtt.onMessage = (_topic, payload) => {
        try { this.handleEnvelope(JSON.parse(payload) as RemoteEnvelope, 'mqtt'); } catch { /* 忽略 */ }
      };
      mqtt.onOpen = () => {
        if (this.mqtt === mqtt) mqtt.publish(topics.cmd, JSON.stringify({ kind: 'hello' } satisfies RemoteEnvelope));
      };
      mqtt.onStatus = (open) => {
        if (this.mqtt !== mqtt || this.transport) return;
        this.setStatus(open > 0
          ? '已連上連線通道，等待遊戲裡的 CarPlay 回應…（請確認遊戲那邊遙控器畫面開著）'
          : '正在建立連線通道…', '');
      };
      mqtt.connect([topics.state]);
    } catch { this.mqtt = null; }
    this.startPeer();
    // 未連上時每 4 秒重送 hello（主機晚開／換通道都能接上），
    // 不必使用者一直按重新連線。
    window.clearInterval(this.helloTimer);
    this.helloTimer = window.setInterval(() => {
      if (this.transport) {
        // 主機重載／seq 歸零後舊狀態序號會擋住新狀態：逾時未收到
        // 狀態就視為斷線，重置後自動重連（不必手按重新連線）。
        if (this.lastStateAt && Date.now() - this.lastStateAt > 15000) {
          this.transports.clear();
          this.lastStateSeq = 0;
          this.setStatus('與遊戲的連線中斷，正在自動重連…', 'err');
        } else return;
      }
      try { this.bc?.postMessage({ kind: 'hello' } satisfies RemoteEnvelope); } catch { /* 忽略 */ }
      this.mqtt?.publish(remoteMqttTopics(this.room).cmd, JSON.stringify({ kind: 'hello' } satisfies RemoteEnvelope));
    }, 4000);
    window.clearTimeout(this.connectTimer);
    this.connectTimer = window.setTimeout(() => {
      if (!this.transport) {
        this.setStatus('還沒連上，正在自動重連…請確認遊戲還開著、CarPlay「遙控器」畫面還開著，兩邊都有網路。', 'err');
      }
    }, 15000);
  }

  private startPeer(): void {
    if (this.peer) { try { this.peer.destroy(); } catch { /* 已銷毀 */ } this.peer = null; this.conn = null; }
    try {
      const peer = new Peer({ debug: 0 });
      this.peer = peer;
      peer.on('open', () => {
        if (this.peer !== peer) return;
        const conn = peer.connect(`mazy-cp-${this.room}`, { reliable: true });
        this.conn = conn;
        conn.on('open', () => {
          try { conn.send({ kind: 'hello' } satisfies RemoteEnvelope); } catch { /* 已斷線 */ }
        });
        conn.on('data', (data) => this.handleEnvelope(data as RemoteEnvelope, 'peer'));
        conn.on('close', () => this.onDisconnected());
        conn.on('error', () => this.onDisconnected());
      });
      peer.on('error', (err) => {
        if (this.peer !== peer) return;
        const type = (err as { type?: string }).type || '';
        if (type === 'peer-unavailable' && !this.transport && (!this.mqtt || this.mqtt.openCount === 0)) {
          this.setStatus('連不到遊戲：請在 CarPlay 重新點「遙控器」開啟新圖碼。', 'err');
        }
        this.schedulePeerRetry();
      });
      peer.on('disconnected', () => this.schedulePeerRetry());
    } catch { /* MQTT 主通道仍可運作 */ }
  }

  private schedulePeerRetry(): void {
    if (this.transport || this.peerRetryTimer) return;
    this.peerRetryTimer = window.setTimeout(() => {
      this.peerRetryTimer = 0;
      if (!this.transport) this.startPeer();
    }, 5000);
  }

  private teardownTransport(): void {
    window.clearTimeout(this.peerRetryTimer); this.peerRetryTimer = 0;
    window.clearInterval(this.helloTimer);
    if (this.conn) { try { this.conn.close(); } catch { /* 已斷線 */ } this.conn = null; }
    if (this.peer) { try { this.peer.destroy(); } catch { /* 已銷毀 */ } this.peer = null; }
    if (this.bc) { try { this.bc.close(); } catch { /* 已關閉 */ } this.bc = null; }
    if (this.mqtt) { try { this.mqtt.close(); } catch { /* 已關閉 */ } this.mqtt = null; }
  }

  private onDisconnected(): void {
    const wasConnected = this.transport;
    this.transports.delete('peer');
    if (!this.transport) {
      if (wasConnected) this.setStatus('與遊戲的連線中斷，正在自動重連…', 'err');
      this.schedulePeerRetry();
    }
  }

  private handleEnvelope(envelope: RemoteEnvelope, via: 'peer' | 'bc' | 'mqtt'): void {
    if (!envelope || typeof envelope !== 'object') return;
    if (envelope.kind === 'state') {
      // 多通道同時送達：以 seq 丟掉舊狀態，通道不互關（任一條斷
      // 另一條還在），指令由主機以 id 去重。
      if (typeof envelope.seq === 'number') {
        if (envelope.seq <= this.lastStateSeq && this.transport) return;
        this.lastStateSeq = Math.max(this.lastStateSeq, envelope.seq);
      }
      if (!this.transport) {
        window.clearTimeout(this.connectTimer);
        this.setStatus('已連線到遊戲裡的 CarPlay，用下面分頁操控全部功能。', 'ok');
      }
      this.transports.add(via);
      this.lastStateAt = Date.now();
      if (envelope.state) this.state = envelope.state;
      if (envelope.radio) this.radio = envelope.radio;
      this.render();
      return;
    }
    if (envelope.kind === 'ack') {
      this.transports.add(via);
      this.setStatus('已連線到遊戲裡的 CarPlay，用下面分頁操控全部功能。', 'ok');
    }
  }

  private send(command: CarPlayRemoteCommand): void {
    if (!this.transport) {
      this.setStatus('還沒連上遊戲，指令沒有送出。請等連線完成或重新連線。', 'err');
      return;
    }
    const envelope: RemoteEnvelope = { kind: 'command', id: `${Date.now()}-${++this.cmdSeq}`, command };
    let sent = 0;
    try { if (this.conn?.open) { this.conn.send(envelope); sent++; } } catch { this.onDisconnected(); }
    try { if (this.bc) { this.bc.postMessage(envelope); sent++; } } catch { /* 忽略 */ }
    if (this.mqtt) sent += this.mqtt.publish(remoteMqttTopics(this.room).cmd, JSON.stringify(envelope)) > 0 ? 1 : 0;
    if (sent === 0) this.setStatus('連線通道中斷，指令沒有送出，正在自動重連…', 'err');
  }

  private buildStaticLists(): void {
    const tracks = this.q('tracks');
    if (tracks) {
      tracks.innerHTML = CARPLAY_TRACKS.map((t, i) =>
        `<button class="rm-row" data-rm-track="${i}"><span style="font-size:24px">${t.icon}</span><span>${t.theme ? '⭐ ' : ''}${escHtml(t.title)}<small>${escHtml(t.artist)}</small></span><span class="tail"></span></button>`
      ).join('');
    }
    const stations = this.q('stations');
    if (stations) {
      stations.innerHTML = RADIO_STATIONS.map((s, i) =>
        `<button class="rm-row" data-rm-station="${i}" ${s.streamUrl ? '' : 'disabled'}><span style="font-size:24px">${s.icon}</span><span>${escHtml(s.name)}<small>${escHtml(s.streamUrl ? s.desc : (s.unavailableReason || '無公開串流'))}</small></span><span class="tail">${escHtml(s.freq)}</span></button>`
      ).join('');
    }
    const podcasts = this.q('podcasts');
    if (podcasts) {
      podcasts.innerHTML = PODCAST_SHOWS.map((show) =>
        `<div class="rm-label">🎙 ${escHtml(show.name)}・${escHtml(show.host)}</div>` +
        show.snapshot.slice(0, 3).map((ep, epIdx) =>
          `<button class="rm-row" data-rm-pod-show="${show.id}" data-rm-pod-ep="${epIdx}"><span>▶</span><span>${escHtml(ep.title)}<small>${escHtml(ep.pubDate)}</small></span></button>`
        ).join('')
      ).join('') + `<p style="color:#7d8ca3;font-size:13px;line-height:1.6">Podcast 清單為 ${PODCAST_SNAPSHOT_DATE} 快照，點了在遊戲那邊播放。</p>`;
    }
    const controls = this.q('controls');
    if (controls) {
      const defs: [string, string][] = [
        ['headlights', '💡 車頭燈'], ['interior', '🛋 車內燈光'], ['awning', '⛱ 車邊帳'],
        ['hazard', '⚠ 雙閃警示燈'], ['handbrake', '🅿 手煞車'], ['windowtint', '🕶 車窗自動變色'],
        ['wipers', '🌧 雨刷'], ['engine', '🔑 車鑰匙・引擎'],
      ];
      controls.innerHTML = defs.map(([id, label]) =>
        `<button class="rm-ctl${id === 'hazard' || id === 'handbrake' ? ' warn' : ''}" data-rm-control="${id}">${label}<small></small></button>`
      ).join('');
    }
    const stops = this.q('ap-stops');
    if (stops) {
      const defs: [string, string][] = [
        ['familymart', '🏪 全家便利商店'], ['seven', '🏪 7-Eleven'],
        ['robotcafe', '☕ 機器人咖啡'], ['viewpoint', '📸 山路觀景點'],
      ];
      stops.innerHTML = defs.map(([id, label]) =>
        `<button class="rm-btn amber" data-rm-ap-stop="${id}">☐ ${label}</button>`
      ).join('');
    }
  }

  private bind(): void {
    const switchTab = (name: string) => {
      this.root.querySelectorAll<HTMLButtonElement>('[data-rm-tab]').forEach((b) => b.classList.toggle('active', b.dataset.rmTab === name));
      this.root.querySelectorAll<HTMLElement>('[data-rm-page]').forEach((page) => {
        page.classList.toggle('active', page.dataset.rmPage === name);
      });
      this.root.scrollTop = 0;
    };
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.rmTab || 'home'));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-goto]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.rmGoto || 'home'));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => this.send({ type: btn.dataset.cmd || '' }));
    });
    this.q('power')?.addEventListener('click', () => {
      // 主畫面按電源：關閉 CarPlay，回到電源開關畫面。
      this.entered = false;
      this.powerRequested = false;
      this.root.classList.add('standby');
      this.send({ type: 'power-off' });
    });
    this.q('standby-power')?.addEventListener('click', () => {
      if (!this.transport) {
        this.setStatus('還沒連上遊戲，請等連線完成再按電源。', 'err');
        return;
      }
      this.powerRequested = true;
      this.send({ type: 'power-on' });
      if (this.state?.powerOn) {
        this.entered = true;
        this.root.classList.remove('standby');
      } else {
        const sub = this.q('standby-sub');
        if (sub) sub.textContent = 'CarPlay 開啟中…';
      }
    });
    this.q('retry')?.addEventListener('click', () => this.connect());
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-mode]').forEach((btn) => {
      btn.addEventListener('click', () => this.send({ type: 'music-mode', value: btn.dataset.rmMode }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-track]').forEach((btn) => {
      btn.addEventListener('click', () => this.send({ type: 'music-select', value: Number(btn.dataset.rmTrack) }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-station]').forEach((btn) => {
      btn.addEventListener('click', () => this.send({ type: 'radio-station', value: Number(btn.dataset.rmStation) }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-pod-ep]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const show = PODCAST_SHOWS.find((s) => s.id === btn.dataset.rmPodShow);
        const ep = show?.snapshot[Number(btn.dataset.rmPodEp)];
        if (show && ep) {
          this.send({ type: 'radio-podcast', episode: { showId: show.id, title: ep.title, audioUrl: ep.audioUrl, durationSec: ep.durationSec, pubDate: ep.pubDate } });
        }
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-radio-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.root.querySelectorAll('[data-rm-radio-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        const stations = this.q('stations');
        const podcasts = this.q('podcasts');
        if (stations) stations.style.display = btn.dataset.rmRadioTab === 'stations' ? '' : 'none';
        if (podcasts) podcasts.style.display = btn.dataset.rmRadioTab === 'podcasts' ? '' : 'none';
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-control]').forEach((btn) => {
      btn.addEventListener('click', () => this.send({ type: `control-${btn.dataset.rmControl}` }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-ap-dest]').forEach((btn) => {
      btn.addEventListener('click', () => this.send({ type: 'ap-dest', value: btn.dataset.rmApDest }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-ap-stop]').forEach((btn) => {
      btn.addEventListener('click', () => this.send({ type: 'ap-stop', value: btn.dataset.rmApStop }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-ap-speed]').forEach((btn) => {
      btn.addEventListener('click', () => this.send({ type: 'ap-speed', value: btn.dataset.rmApSpeed }));
    });
    this.q('ap-start')?.addEventListener('click', () => {
      this.send({ type: this.state?.autopilot.status === 'paused' ? 'ap-continue' : 'ap-start' });
    });
    this.q('ap-cancel')?.addEventListener('click', () => this.send({ type: 'ap-cancel' }));
    this.q('pay-parking')?.addEventListener('click', () => this.send({ type: 'pay-parking' }));
    this.q<HTMLButtonElement>('ap-autopark-main')?.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLButtonElement).dataset.parkId;
      if (id) this.send({ type: 'ap-autopark', value: id });
    });
    this.q('ap-autopark')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-rm-park]');
      if (btn && !btn.disabled) this.send({ type: 'ap-autopark', value: btn.dataset.rmPark });
    });
    const volume = this.q<HTMLInputElement>('volume');
    volume?.addEventListener('input', () => this.send({ type: 'music-volume', value: Number(volume.value) / 100 }));
    const radioVolume = this.q<HTMLInputElement>('radio-volume');
    radioVolume?.addEventListener('input', () => this.send({ type: 'radio-volume', value: Number(radioVolume.value) / 100 }));
    const seek = (key: string, type: string) => {
      this.q(key)?.addEventListener('click', (e) => {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        this.send({ type, value: (e.clientX - rect.left) / rect.width });
      });
    };
    seek('seekbar', 'music-seek');
    seek('radio-seekbar', 'radio-seek');
  }

  private render(): void {
    const s = this.state;
    if (!s) return;
    const set = (key: string, text: string) => {
      const el = this.q(key);
      if (el && el.textContent !== text) el.textContent = text;
    };
    const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
    if (!s.powerOn) { this.entered = false; this.powerRequested = false; }
    else if (this.powerRequested) this.entered = true;
    this.root.classList.toggle('standby', !this.entered);
    const parkingAlert = this.q('parking-alert');
    if (parkingAlert) {
      const text = nearbyParkingText(s.nearbyParking);
      if (parkingAlert.textContent !== text) parkingAlert.textContent = text;
      parkingAlert.classList.toggle('show', !!text && !s.parkingPayment);
    }
    const paybar = this.q('paybar');
    if (paybar) {
      const pay = s.parkingPayment;
      paybar.classList.toggle('show', !!pay);
      const payText = this.q('paybar-text');
      if (payText && pay) payText.textContent = `🎫 ${pay.name}待繳 NT$${pay.amount} — 自動結清，繳完閘門開啟`;
      const payBtn = this.q('pay-parking') as HTMLButtonElement | null;
      if (payBtn && pay) payBtn.textContent = `🎫 自動結清 NT$${pay.amount}`;
    }
    const standbySub = this.q('standby-sub');
    if (standbySub && !this.entered) {
      standbySub.textContent = this.powerRequested
        ? 'CarPlay 開啟中…'
        : s.powerOn ? '車上 CarPlay 已開啟，點電源進入主畫面' : '點電源開啟，進入 CarPlay 主畫面';
    }
    set('home-time', s.timeText);
    set('home-batt', `🔋 ${Math.round(s.batteryPct)}%`);
    set('home-track', `${s.musicPlaying && !s.musicMuted ? '♪' : '⏸'} ${s.musicTitle}`);
    set('home-nav', `前往 ${s.destination}・剩 ${Math.round(s.destinationDistanceM)} m・${Math.round(s.speedKmh)} km/h`);
    set('home-ap', s.autopilot.status === 'driving'
      ? `🤖 自動駕駛中・剩餘 ${Math.round(s.autopilot.remainingM)} m`
      : s.autopilot.status === 'paused' ? `🤖 已停靠${s.autopilot.pausedStopName ?? ''}` : '🤖 自動駕駛待命');
    const powerBtn = this.q('power');
    if (powerBtn) {
      powerBtn.textContent = s.powerOn ? '⏻ 電源開' : '⏻ 電源關';
      powerBtn.classList.toggle('on', s.powerOn);
    }
    // 音樂
    set('cover', CARPLAY_TRACKS[s.musicTrackIdx]?.icon || '♪');
    set('track', s.musicTitle);
    set('artist', s.musicMuted ? `${s.musicArtist}・已靜音` : s.musicArtist);
    set('elapsed', fmt(s.musicElapsedSec));
    set('duration', fmt(s.musicDurationSec));
    set('play', s.musicMuted ? '🔇' : s.musicPlaying ? '⏸' : '▶');
    set('repeat', s.musicRepeat === 'list' ? '🔁 清單循環' : s.musicRepeat === 'single' ? '🔂 單曲循環' : '🔀 隨機播放');
    const progress = this.q('progress');
    if (progress) progress.style.width = `${Math.round(s.musicProgress * 100)}%`;
    const volume = this.q<HTMLInputElement>('volume');
    if (volume && document.activeElement !== volume) volume.value = String(Math.round(s.musicVolume * 100));
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.rmMode === s.musicMode);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-track]').forEach((btn) => {
      const active = Number(btn.dataset.rmTrack) === s.musicTrackIdx;
      btn.classList.toggle('active', active);
      const tail = btn.querySelector('.tail');
      if (tail) tail.textContent = active ? (s.musicPlaying && !s.musicMuted ? '♪ 播放中' : '♪ 目前曲目') : '';
    });
    const lyricsEl = this.q('lyrics');
    if (lyricsEl) {
      const track = CARPLAY_TRACKS[s.musicTrackIdx];
      const win = track?.theme ? lyricWindow(track, s.musicElapsedSec, s.musicDurationSec) : null;
      lyricsEl.classList.toggle('show', !!win);
      if (win) {
        const html = `<div class="sec">🎤 ${escHtml(win.section)}</div>` +
          win.lines.map((l) => `<div class="line${l.active ? ' active' : ''}">${escHtml(l.text)}</div>`).join('');
        if (lyricsEl.dataset.html !== html) { lyricsEl.innerHTML = html; lyricsEl.dataset.html = html; }
      }
    }
    // 收音機 / Podcast
    const r = this.radio;
    if (r) {
      const station = r.stationIdx >= 0 ? RADIO_STATIONS[r.stationIdx] : null;
      const show = r.showId ? PODCAST_SHOWS.find((x) => x.id === r.showId) : null;
      if (r.mode === 'radio' && station) {
        set('radio-freq', station.freq);
        set('radio-name', `${station.icon} ${station.name}`);
      } else if (r.mode === 'podcast') {
        set('radio-freq', '🎙 Podcast');
        set('radio-name', r.episodeTitle || show?.name || '');
      } else {
        set('radio-freq', '— —');
        set('radio-name', '選一個電台或 Podcast');
      }
      set('radio-status',
        r.errorMsg ? r.errorMsg
        : r.status === 'loading' ? '⏳ 連線中…'
        : r.status === 'playing' && r.mode === 'radio' ? `🔴 LIVE 直播中・已聽 ${fmt(r.elapsedSec)}`
        : r.status === 'playing' ? `▶ 播放中${show ? `・${show.name}` : ''}`
        : r.status === 'paused' ? '⏸ 已暫停'
        : '播收音機時音樂會自動暫停');
      set('radio-play', r.status === 'playing' || r.status === 'loading' ? '⏸' : '▶');
      const wrap = this.q('radio-progress-wrap');
      if (wrap) {
        const showProgress = r.mode === 'podcast' && r.durationSec > 0;
        wrap.style.display = showProgress ? 'flex' : 'none';
        if (showProgress) {
          set('radio-elapsed', fmt(r.elapsedSec));
          set('radio-duration', fmt(r.durationSec));
          const bar = this.q('radio-progress');
          if (bar) bar.style.width = `${Math.min(100, (r.elapsedSec / r.durationSec) * 100)}%`;
        }
      }
      const radioVolume = this.q<HTMLInputElement>('radio-volume');
      if (radioVolume && document.activeElement !== radioVolume) radioVolume.value = String(Math.round(r.volume * 100));
      this.root.querySelectorAll<HTMLButtonElement>('[data-rm-station]').forEach((btn) => {
        btn.classList.toggle('active', r.mode === 'radio' && Number(btn.dataset.rmStation) === r.stationIdx);
      });
      this.root.querySelectorAll<HTMLButtonElement>('[data-rm-pod-ep]').forEach((btn) => {
        const showDef = PODCAST_SHOWS.find((x) => x.id === btn.dataset.rmPodShow);
        const ep = showDef?.snapshot[Number(btn.dataset.rmPodEp)];
        btn.classList.toggle('active', !!ep && r.mode === 'podcast' && r.showId === showDef?.id && r.episodeTitle === ep.title);
      });
    }
    // 導航
    set('location', s.locationName);
    set('heading', s.headingText);
    set('speed', `${Math.round(s.speedKmh)} km/h`);
    set('destination', s.destination);
    set('distance', `${Math.round(s.destinationDistanceM)} m`);
    set('time-batt', `${s.timeText}・🔋 ${Math.round(s.batteryPct)}%`);
    const marker = this.q('marker');
    if (marker) {
      const left = Math.max(4, Math.min(96, ((s.vanX + 115) / 230) * 100));
      const top = s.vanZ < 0 ? 18 + ((s.vanZ + 82) / 82) * 24 : 42 + (s.vanZ / 35) * 30;
      marker.style.left = `${left}%`;
      marker.style.top = `${Math.max(5, Math.min(90, top))}%`;
      marker.style.transform = `translate(-50%,-50%) rotate(${s.headingDeg}deg)`;
    }
    // 車控
    const cards: Record<string, [boolean, string]> = {
      headlights: [s.headlightsOn, s.headlightsOn ? '已開啟' : '關閉'],
      interior: [s.interiorLightOn, s.interiorLightOn ? '已開啟' : '關閉'],
      awning: [s.awningExtended, s.awningExtended ? '已展開' : '已收起'],
      hazard: [s.hazardOn, s.hazardOn ? '閃爍中' : '關閉'],
      handbrake: [s.handbrakeOn, s.handbrakeOn ? '已拉起' : '已放下'],
      windowtint: [s.windowTintOn, s.windowTintOn ? `自動・深淺 ${s.windowTintPct}%` : '關閉'],
      wipers: [s.wipersOn, s.wipersOn ? (s.raining ? '刷動中・雨天' : '刷動中') : '關閉'],
      engine: [s.engineOn, s.engineOn ? '引擎運轉中・點按熄火' : '已熄火・點按發動'],
    };
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-control]').forEach((btn) => {
      const [on, label] = cards[btn.dataset.rmControl || ''] || [false, ''];
      btn.classList.toggle('on', on);
      const small = btn.querySelector('small');
      if (small) small.textContent = label;
    });
    set('powerpct', `${Math.round(s.batteryPct)}%`);
    set('powertext', `${s.solarWatts > 0 ? `☀ 太陽能發電 +${s.solarWatts}W` : `🌙 ${s.solarStatus}`} • 負載 ${s.loadWatts}W`);
    const powerbar = this.q('powerbar');
    if (powerbar) powerbar.style.width = `${Math.round(s.batteryPct)}%`;
    // 自動駕駛
    const ap = s.autopilot;
    set('ap-status', ap.reason);
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-ap-dest]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.rmApDest === ap.dest);
      btn.disabled = ap.status !== 'off';
    });
    const stopLabels: Record<string, string> = {
      familymart: '🏪 全家便利商店', seven: '🏪 7-Eleven', robotcafe: '☕ 機器人咖啡', viewpoint: '📸 山路觀景點',
    };
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-ap-stop]').forEach((btn) => {
      const id = btn.dataset.rmApStop || '';
      const on = ap.stops.includes(id);
      btn.classList.toggle('active', on);
      btn.disabled = ap.status !== 'off' || !ap.stopAvailable[id];
      btn.textContent = `${on ? '☑' : '☐'} ${stopLabels[id] || id}${ap.stopAvailable[id] ? '' : '（不可停）'}`;
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-rm-ap-speed]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.rmApSpeed === ap.speedMode);
    });
    const startBtn = this.q<HTMLButtonElement>('ap-start');
    if (startBtn) {
      startBtn.textContent = ap.status === 'paused'
        ? `▶ 繼續自動駕駛${ap.nextStopName ? `（下一站 ${ap.nextStopName}）` : ''}`
        : ap.status === 'driving'
          ? `🤖 自動駕駛中・剩餘 ${Math.round(ap.remainingM)} m`
          : '▶ 開始自動駕駛';
      startBtn.disabled = ap.status === 'driving' || (ap.status === 'off' && !ap.canStart);
    }
    const cancelBtn = this.q('ap-cancel');
    if (cancelBtn) cancelBtn.style.display = ap.status === 'off' ? 'none' : 'block';
    const nearestFree = ap.autoPark.find((x) => !x.occupied);
    const parkSig = ap.status + '|' + ap.autoParkNote + '|' +
      ap.autoPark.map((x) => `${x.id}:${x.occupied ? 1 : 0}:${Math.round(x.distM / 5)}`).join(',');
    if (parkSig !== this.parkSignature) {
      this.parkSignature = parkSig;
      const mainBtn = this.q<HTMLButtonElement>('ap-autopark-main');
      if (mainBtn) {
        mainBtn.disabled = ap.status !== 'off' || !nearestFree;
        mainBtn.dataset.parkId = nearestFree?.id ?? '';
        mainBtn.innerHTML = nearestFree && ap.status === 'off'
          ? `🅿 自動停車 — 停入最近空格<small>${escHtml(nearestFree.label)}・${nearestFree.distM}m</small>`
          : `🅿 自動停車<small>${escHtml(ap.autoParkNote)}</small>`;
      }
      const parkEl = this.q('ap-autopark');
      if (parkEl) {
        parkEl.innerHTML = ap.autoPark.length
          ? ap.autoPark.map((x) =>
              `<button class="rm-row" data-rm-park="${escHtml(x.id)}" ${x.occupied || ap.status !== 'off' ? 'disabled' : ''}><span>🅿 ${escHtml(x.label)}</span><span class="tail">${x.distM}m${x.occupied ? '・已有車' : ''}</span></button>`
            ).join('')
          : `<p style="color:#fde68a;font-weight:750">${escHtml(ap.autoParkNote)}</p>`;
      }
    }
  }
}
