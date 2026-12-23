/**
 * CarPlay 網路收音機 + Podcast（2026-12-14 Mo：「真的連接網路的收音機功能，
 * 可以轉頻道 AM 或 FM 或連接 Podcast」）。
 *
 * 電台串流皆為各電台公開的合法網路直播（Triton/revma AAC、警廣/臺北電台/RTI
 * 官方 HLS），2026-12-14 逐台以 curl（HTTP 200 + audio/aac 或 mpegurl +
 * Access-Control-Allow-Origin: *）與 headless Chrome 在 HTTPS 頁面實播驗證
 * （currentTime 前進）。Hit FM 與教育電台查無公開可播串流（官方僅 App/YouTube
 * 直播），列為停用並標示原因，不放假串流。
 *
 * Podcast：公開 RSS。實測僅 Anchor（台灣通勤第一品牌）回 CORS
 * （Access-Control-Allow-Origin: *），可 fetch 解析最新集數；SoundOn/Firstory
 * 的 RSS 無 CORS，瀏覽器 fetch 會被擋，改用 2026-12-14 抓取的最新集數離線
 * 快照（公開音檔可直接播），UI 標示來源，並提供「嘗試更新」手動 fetch。
 *
 * 單一音源：本模組是唯一串流播放器（單一 HTMLAudioElement）。audio.ts 訂閱
 * radioPlayer，收音機/Podcast 開始播就暫停 CarPlay 音樂與背景音樂；音樂開始
 * 播就呼叫 radioPlayer.stop()。不需改 main.ts。
 */

export type RadioBand = 'FM' | 'AM' | 'NET';

export interface RadioStation {
  id: string;
  name: string;
  band: RadioBand;
  /** 顯示頻率，如 'FM 100.7'、'AM 657'、'網路直播'。 */
  freq: string;
  desc: string;
  icon: string;
  /** 公開直播串流 URL；null = 無公開串流（停用列）。 */
  streamUrl: string | null;
  /** HLS（.m3u8）串流：iPad Safari / 新版 Chrome 原生可播。 */
  hls?: boolean;
  unavailableReason?: string;
}

export const RADIO_STATIONS: RadioStation[] = [
  // ---- FM ----
  { id: 'icrt', name: 'ICRT', band: 'FM', freq: 'FM 100.7', desc: '英語流行音樂與新聞', icon: '🌐', streamUrl: 'https://n27a-eu.rcs.revma.com/nkdfurztxp3vv' },
  { id: 'ufo', name: '飛碟電台', band: 'FM', freq: 'FM 92.1', desc: 'UFO Radio・流行音樂與談話', icon: '🛸', streamUrl: 'https://n10.rcs.revma.com/em90w4aeewzuv' },
  { id: 'bcc-like', name: '中廣流行網 i like radio', band: 'FM', freq: 'FM 103.3', desc: '華語流行音樂', icon: '🎵', streamUrl: 'https://n03.rcs.revma.com/aw9uqyxy2tzuv' },
  { id: 'bcc-iradio', name: '中廣音樂網 i radio', band: 'FM', freq: 'FM 96.3', desc: '西洋流行音樂', icon: '🎧', streamUrl: 'https://n03.rcs.revma.com/ndk05tyy2tzuv' },
  { id: 'pbs', name: '警廣全國治安交通網', band: 'FM', freq: 'FM 104.9', desc: '路況與治安資訊', icon: '🚔', streamUrl: 'https://stream.pbs.gov.tw/live/PBS/playlist.m3u8', hls: true },
  { id: 'asiafm', name: 'AsiaFM 亞洲電台', band: 'FM', freq: 'FM 92.7', desc: '流行音樂', icon: '📻', streamUrl: 'https://n13.rcs.revma.com/xpgtqc74hv8uv' },
  { id: 'mradio', name: 'M Radio 全國廣播', band: 'FM', freq: 'FM 106.1', desc: '台中流行音樂台', icon: '🎙', streamUrl: 'https://stream.rcs.revma.com/044q61ha7a0uv' },
  { id: 'taipei-fm', name: '臺北廣播電台', band: 'FM', freq: 'FM 93.1', desc: '台北市政府電台', icon: '🏙', streamUrl: 'https://stream.ginnet.cloud/live0130lo-yfyo/_definst_/fm/playlist.m3u8', hls: true },
  { id: 'hitfm', name: 'Hit FM 聯播網', band: 'FM', freq: 'FM 107.7', desc: '華語流行音樂', icon: '🔥', streamUrl: null, unavailableReason: '官方僅提供 App／YouTube 直播，無公開串流可連' },
  { id: 'ner', name: '國立教育廣播電臺', band: 'FM', freq: 'FM 101.7', desc: '教育文化節目', icon: '🎓', streamUrl: null, unavailableReason: '官方僅提供 App／網站播放器，無公開串流可連' },
  // ---- AM ----
  { id: 'bcc-news', name: '中廣新聞網', band: 'AM', freq: 'AM 657', desc: '新聞與談話', icon: '📰', streamUrl: 'https://n03.rcs.revma.com/78fm9wyy2tzuv' },
  { id: 'bcc-country', name: '中廣鄉親網', band: 'AM', freq: 'AM 585', desc: '台語節目與鄉親服務', icon: '🌾', streamUrl: 'https://n03.rcs.revma.com/p2e3rfg3qtzuv' },
  { id: 'pbs-tainan', name: '警廣臺南分臺', band: 'AM', freq: 'AM 1314', desc: '台南路況資訊', icon: '🚔', streamUrl: 'https://stream.pbs.gov.tw/live/TNS/playlist.m3u8', hls: true },
  { id: 'pbs-hsinchu', name: '警廣新竹分臺', band: 'AM', freq: 'AM 1512', desc: '新竹路況資訊', icon: '🚔', streamUrl: 'https://stream.pbs.gov.tw/live/SCS/playlist.m3u8', hls: true },
  { id: 'taipei-am', name: '臺北廣播電台', band: 'AM', freq: 'AM 1134', desc: '台北市政府電台', icon: '🏙', streamUrl: 'https://stream.ginnet.cloud/live0130lo-yfyo/_definst_/am/playlist.m3u8', hls: true },
  // ---- 網路 ----
  { id: 'rti', name: '中央廣播電臺 RTI 臺灣之音', band: 'NET', freq: '網路直播', desc: '華語新聞與文化節目', icon: '🇹🇼', streamUrl: 'https://streamak0138.akamaized.net/live0138lh-mbm9/_definst_/rti3/chunklist.m3u8', hls: true },
];

export interface PodcastEpisode {
  title: string;
  audioUrl: string;
  durationSec: number;
  pubDate: string; // YYYY-MM-DD
}

export interface PodcastShow {
  id: string;
  name: string;
  host: string;
  feedUrl: string;
  /** RSS 是否實測可跨域 fetch（CORS）。false = 用離線快照，可手動嘗試更新。 */
  feedCorsOk: boolean;
  /** 離線快照集數（2026-12-14 自公開 RSS 抓取）。 */
  snapshot: PodcastEpisode[];
}

export const PODCAST_SNAPSHOT_DATE = '2026-12-14';

export const PODCAST_SHOWS: PodcastShow[] = [
  {
    id: "bailingguo", name: "百靈果 News", host: "Ken & Kylie",
    feedUrl: "https://feed.firstory.me/rss/user/cmjaz594i0000hdvpdpnd4fw8",
    feedCorsOk: false,
    snapshot: [
      { title: "百靈果NEWS｜百靈果因為公司風水大吵架，Ken紐約目擊黑人搶劫現場，蛇型逃跑，甲亢哥去中國被叫猴子，中國演員失業都去遊樂園當NPC", durationSec: 2685, pubDate: "2026-12-13",
        audioUrl: "https://m.cdn.firstory.me/track/cmjaz594i0000hdvpdpnd4fw8/cmxlov01o010b01x7gbda7yqb/https%3A%2F%2Ffile.cdn.firstory.me%2FRecord%2Fcmjaz594i0000hdvpdpnd4fw8%2Fcmxlov01o010c01x762p23cy5.mp3?v=1797157047344" },
      { title: "The KK Show 390 -「我有邊緣性人格，所以我都在家玩貓」KIRE", durationSec: 4212, pubDate: "2026-12-08",
        audioUrl: "https://m.cdn.firstory.me/track/cmjaz594i0000hdvpdpnd4fw8/cmxdinm7u00x701wm26qd46cp/https%3A%2F%2Ffile.cdn.firstory.me%2FRecord%2Fcmjaz594i0000hdvpdpnd4fw8%2Fcmxdinm7u00x801wm21az188e.mp3?v=1796663153174" },
      { title: "百靈果NEWS｜美國國會嗆爆黃仁勳，西班牙年輕人懷念獨裁者，凱莉推薦Podcast： Camp Swamp Road", durationSec: 3956, pubDate: "2026-12-06",
        audioUrl: "https://m.cdn.firstory.me/track/cmjaz594i0000hdvpdpnd4fw8/cmxbozpjj08m801z381yw8yda/https%3A%2F%2Ffile.cdn.firstory.me%2FRecord%2Fcmjaz594i0000hdvpdpnd4fw8%2Fcmxbozpjj08m901z33uofeq2z.mp3?v=1796552610587" },
    ],
  },
  {
    id: "gooaye", name: "Gooaye 股癌", host: "謝孟恭",
    feedUrl: "https://feeds.soundon.fm/podcasts/954689a5-3096-43a4-a80b-7810b219cef3.xml",
    feedCorsOk: false,
    snapshot: [
      { title: "EP722 | 🦦", durationSec: 3093, pubDate: "2026-12-12",
        audioUrl: "https://rss.soundon.fm/rssf/954689a5-3096-43a4-a80b-7810b219cef3/feedurl/8787d9d0-f781-4f17-8260-a4db2c62a89f/rssFileVip.mp3?timestamp=1797059299891" },
      { title: "EP721 | 🌵", durationSec: 3066, pubDate: "2026-12-09",
        audioUrl: "https://rss.soundon.fm/rssf/954689a5-3096-43a4-a80b-7810b219cef3/feedurl/840da0e7-17d5-4437-a7f4-fbd900c181a7/rssFileVip.mp3?timestamp=1796886282013" },
      { title: "EP720 | 🌰", durationSec: 3049, pubDate: "2026-12-05",
        audioUrl: "https://rss.soundon.fm/rssf/954689a5-3096-43a4-a80b-7810b219cef3/feedurl/34ad139f-8903-488a-9555-bc258aa8d6d6/rssFileVip.mp3?timestamp=1796540826515" },
    ],
  },
  {
    id: "taitong", name: "台灣通勤第一品牌", host: "李毅誠 & 張家倫",
    feedUrl: "https://anchor.fm/s/1ea77470/podcast/rss",
    feedCorsOk: true,
    snapshot: [
      { title: "EP606 剛喜歡跑步", durationSec: 3009, pubDate: "2026-12-10",
        audioUrl: "https://anchor.fm/s/1ea77470/podcast/play/131094412/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-10%2F7f779c4d-b68f-5764-8793-5b8b164efa04.mp3" },
      { title: "EP605 留 ft. 侯甫嶽", durationSec: 5041, pubDate: "2026-12-07",
        audioUrl: "https://anchor.fm/s/1ea77470/podcast/play/130859505/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-7%2F46795990-d1e8-ddc9-c174-fa897338357a.mp3" },
      { title: "EP604 帶豆干來的人", durationSec: 3375, pubDate: "2026-12-04",
        audioUrl: "https://anchor.fm/s/1ea77470/podcast/play/130685944/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-7%2F9ca46daf-f4a4-5043-6c33-be6367110672.mp3" },
    ],
  },
  {
    id: "mindi", name: "敏迪選讀", host: "敏迪",
    feedUrl: "https://feeds.soundon.fm/podcasts/44833083-490d-4f97-a782-fd5e34c0abef.xml",
    feedCorsOk: false,
    snapshot: [
      { title: "敏迪選讀 12/14 黃仁勳第一週聽證會、印尼被MSCI考慮降兩級的經濟連鎖效應、紀錄片《飛吧！熊鷹》", durationSec: 5318, pubDate: "2026-12-13",
        audioUrl: "https://rss.soundon.fm/rssf/44833083-490d-4f97-a782-fd5e34c0abef/feedurl/afd28cdc-8ebd-4e81-80f4-25206cbbc30d/rssFileVip.mp3?timestamp=1797154951892" },
      { title: "敏迪專訪｜歡迎進入AI焦慮世代－專訪 Pinkoi & Pinzap 共同創辦人 Peter", durationSec: 3757, pubDate: "2026-12-09",
        audioUrl: "https://rss.soundon.fm/rssf/44833083-490d-4f97-a782-fd5e34c0abef/feedurl/2202c2ee-cf73-4e5d-93e2-a42e3b3a8b1a/rssFileVip.mp3?timestamp=1796810472021" },
      { title: "敏迪選讀 12/7 外媒如何看台灣選舉、西班牙政壇變天、金正恩首次到中國國是訪問、《納達爾》紀錄影集", durationSec: 5970, pubDate: "2026-12-06",
        audioUrl: "https://rss.soundon.fm/rssf/44833083-490d-4f97-a782-fd5e34c0abef/feedurl/f79523d5-6b76-40d9-8099-f6c0fbd45456/rssFileVip.mp3?timestamp=1796552693054" },
    ],
  },
  {
    id: "boyin", name: "博音", host: "曾博恩",
    feedUrl: "https://feed.firstory.me/rss/user/ckyjmnkp0166d0830od1kznfj",
    feedCorsOk: false,
    snapshot: [
      { title: "EP255 | 現代的婚姻制度，真的適合人類嗎？ ft. 賴芳玉律師、陳保仁醫師", durationSec: 5107, pubDate: "2026-12-14",
        audioUrl: "https://m.cdn.firstory.me/track/ckyjmnkp0166d0830od1kznfj/cmxitrbm301uu010o8h7c9fs0/https%3A%2F%2Ffile.cdn.firstory.me%2FRecord%2Fckyjmnkp0166d0830od1kznfj%2Fcmxitrbm301uv010o26im57sk.mp3?v=1796983962938" },
      { title: "EP254 | 我們該怎麼理解14歲少年犯？ ft. 戴伸峰教授、黃瑽寧醫師", durationSec: 4685, pubDate: "2026-12-07",
        audioUrl: "https://m.cdn.firstory.me/track/ckyjmnkp0166d0830od1kznfj/cmx70yl6u00y801z332p33ffi/https%3A%2F%2Ffile.cdn.firstory.me%2FRecord%2Fckyjmnkp0166d0830od1kznfj%2Fcmx70yl6u00y901z3gn696jve.mp3?v=1796270406509" },
      { title: "EP253 | 股市裡，每個人都覺得自己是對的 ft. Vincent", durationSec: 3423, pubDate: "2026-11-30",
        audioUrl: "https://m.cdn.firstory.me/track/ckyjmnkp0166d0830od1kznfj/cmwyfly9l02en01x3bw9f1sn5/https%3A%2F%2Ffile.cdn.firstory.me%2FRecord%2Fckyjmnkp0166d0830od1kznfj%2Fcmwyfly9l02eo01x3eryoa9kn.mp3?v=1795750786849" },
    ],
  },
  {
    id: "fake", name: "法客電台", host: "法律白話文運動",
    feedUrl: "https://feed.firstory.me/rss/user/ckudnw7fn4tqg0870axzgirva",
    feedCorsOk: false,
    snapshot: [
      { title: "政治歸政治 #236｜行政院長不副署違憲嗎？珞亦貴智正面交鋒", durationSec: 6145, pubDate: "2026-12-10",
        audioUrl: "https://sw.soundon.fm/p/UP0RXZ/m.cdn.firstory.me/track/ckudnw7fn4tqg0870axzgirva/cmxgcb3tu06p601ys5vu1a99u/https%3A%2F%2Ffile.cdn.firstory.me%2FRecord%2Fckudnw7fn4tqg0870axzgirva%2Fcmxgcb3tu06p701ys5imx3xrh.mp3?v=1796897591506" },
      { title: "法客話題 #220｜「為什麼現在才講？」性暴力倖存者的沉默、記憶與承認 feat. 暖暖 Sunshine 協會 湯淨、姿雯", durationSec: 3909, pubDate: "2026-12-09",
        audioUrl: "https://sw.soundon.fm/p/UP0RXZ/m.cdn.firstory.me/track/ckudnw7fn4tqg0870axzgirva/cmxfcuvuj037l01z37cyudn07/https%3A%2F%2Ffile.cdn.firstory.me%2FRecord%2Fckudnw7fn4tqg0870axzgirva%2Fcmxfcuvuj037m01z39qt3g0fb.mp3?v=1796897619592" },
      { title: "政治歸政治 #235｜洋流賽後分析（下）之民進黨天花板到了嗎", durationSec: 3993, pubDate: "2026-12-03",
        audioUrl: "https://sw.soundon.fm/p/UP0RXZ/m.cdn.firstory.me/track/ckudnw7fn4tqg0870axzgirva/cmx6t283n006p01z3bn19501a/https%3A%2F%2Ffile.cdn.firstory.me%2FRecord%2Fckudnw7fn4tqg0870axzgirva%2Fcmx6t283n006q01z369ta1v4w.mp3?v=1796278849774" },
    ],
  },
  {
    id: "wudanru", name: "吳淡如人生實用商學院", host: "吳淡如",
    feedUrl: "https://feeds.soundon.fm/podcasts/73930beb-4136-4b36-a910-39984335b7bb.xml",
    feedCorsOk: false,
    snapshot: [
      { title: "EP2604【吳淡如】為什麼他們可以成為全世界十大富豪", durationSec: 996, pubDate: "2026-12-14",
        audioUrl: "https://rss.soundon.fm/rssf/73930beb-4136-4b36-a910-39984335b7bb/feedurl/8b4f3b62-638a-4d34-ae57-1b7b918881bb/rssFileVip.mp3?timestamp=1797226901282" },
      { title: "EP2603【吳淡如】最近比特幣大崩盤到底怎麼一回事", durationSec: 1091, pubDate: "2026-12-13",
        audioUrl: "https://rss.soundon.fm/rssf/73930beb-4136-4b36-a910-39984335b7bb/feedurl/38226bab-0125-4939-8c62-33066d495ec3/rssFileVip.mp3?timestamp=1797139402207" },
      { title: "EP2602【吳淡如】用四個方法養好自己的逆商", durationSec: 1029, pubDate: "2026-12-12",
        audioUrl: "https://rss.soundon.fm/rssf/73930beb-4136-4b36-a910-39984335b7bb/feedurl/1a2e930f-c2f6-4fe5-91ea-5a7d2a2c4501/rssFileVip.mp3?timestamp=1797054737092" },
    ],
  },
  {
    id: "smalltalk", name: "大人的 Small Talk", host: "大人學",
    feedUrl: "https://feeds.soundon.fm/podcasts/6731d283-54f0-49ec-a040-e5a641c3125f.xml",
    feedCorsOk: false,
    snapshot: [
      { title: "EP732 當人人都能用 AI 做出漂亮簡報，「會說」的人將加倍值錢｜台大教授/ PaGamO 創辦人 葉丙成 專訪", durationSec: 3130, pubDate: "2026-12-13",
        audioUrl: "https://track.fstry.me/p/d85b4grj/rss.soundon.fm/rssf/6731d283-54f0-49ec-a040-e5a641c3125f/feedurl/528c98e4-73b1-48bc-b32a-723a20912913/rssFileVip.mp3?timestamp=1797194424798" },
      { title: "EP731 我如何讓 AI 代理人翻遍上千封舊信，挖出多筆新生意？｜M 觀點創辦人 Miula 專訪", durationSec: 3991, pubDate: "2026-12-09",
        audioUrl: "https://track.fstry.me/p/d85b4grj/rss.soundon.fm/rssf/6731d283-54f0-49ec-a040-e5a641c3125f/feedurl/4444b8a9-9501-4486-8fe3-8671c51a3e4d/rssFileVip.mp3?timestamp=1796879901280" },
      { title: "EP730 曾經無話不談的好朋友，漸漸地失去了聯絡，我該努力挽回，還是好好放手？", durationSec: 1710, pubDate: "2026-12-06",
        audioUrl: "https://track.fstry.me/p/d85b4grj/rss.soundon.fm/rssf/6731d283-54f0-49ec-a040-e5a641c3125f/feedurl/b1052a07-db6b-47ef-a2f2-fbfbb5e70a96/rssFileVip.mp3?timestamp=1796621006308" },
    ],
  },
];

export type RadioStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';
export type RadioMode = 'idle' | 'radio' | 'podcast';

export interface RadioState {
  mode: RadioMode;
  status: RadioStatus;
  stationIdx: number; // RADIO_STATIONS 索引，-1 = 未選台
  showId: string | null;
  episodeTitle: string;
  volume: number;
  muted: boolean;
  errorMsg: string;
  elapsedSec: number;
  durationSec: number; // podcast 總長；radio 直播為 0
}

type Listener = (state: RadioState) => void;

const MAX_RETRIES = 2;

class RadioPlayer {
  private audio: HTMLAudioElement | null = null;
  private listeners = new Set<Listener>();
  private retries = 0;
  private duckFactor = 1; // 電視開聲時由 audio.ts 壓低，不改使用者音量設定
  private lastTimeNotify = 0;
  private feedCache = new Map<string, Promise<PodcastEpisode[] | null>>();

  public state: RadioState = {
    mode: 'idle',
    status: 'idle',
    stationIdx: -1,
    showId: null,
    episodeTitle: '',
    volume: 0.8,
    muted: false,
    errorMsg: '',
    elapsedSec: 0,
    durationSec: 0,
  };

  public subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn(this.state);
  }

  /** 串流是否正在佔用音源（載入中或播放中）：audio.ts 據此暫停音樂。 */
  public isActive(): boolean {
    return this.state.status === 'playing' || this.state.status === 'loading';
  }

  private ensureAudio(): HTMLAudioElement {
    if (this.audio) return this.audio;
    const a = new Audio();
    a.preload = 'auto';
    a.volume = this.state.volume * this.duckFactor;
    a.muted = this.state.muted;
    a.addEventListener('playing', () => {
      this.retries = 0;
      this.state.status = 'playing';
      this.state.errorMsg = '';
      this.notify();
    });
    a.addEventListener('waiting', () => {
      if (this.state.status === 'playing') {
        this.state.status = 'loading';
        this.notify();
      }
    });
    a.addEventListener('pause', () => {
      if (this.state.status === 'playing' || this.state.status === 'loading') {
        this.state.status = 'paused';
        this.notify();
      }
    });
    a.addEventListener('ended', () => {
      // Podcast 播完停在該集；直播串流 ended 視為斷線，走重試。
      if (this.state.mode === 'podcast') {
        this.state.status = 'paused';
        this.state.elapsedSec = this.state.durationSec;
        this.notify();
      } else if (this.state.mode === 'radio') {
        this.handleError();
      }
    });
    a.addEventListener('error', () => {
      if (this.state.mode !== 'idle') this.handleError();
    });
    a.addEventListener('timeupdate', () => {
      this.state.elapsedSec = a.currentTime || 0;
      if (this.state.mode === 'podcast' && Number.isFinite(a.duration) && a.duration > 0) {
        this.state.durationSec = a.duration;
      }
      const now = performance.now();
      if (now - this.lastTimeNotify > 900) {
        this.lastTimeNotify = now;
        this.notify();
      }
    });
    a.addEventListener('loadedmetadata', () => {
      if (this.state.mode === 'podcast' && Number.isFinite(a.duration) && a.duration > 0) {
        this.state.durationSec = a.duration;
        this.notify();
      }
    });
    this.audio = a;
    return a;
  }

  private currentUrl(): string | null {
    if (this.state.mode === 'radio') {
      return RADIO_STATIONS[this.state.stationIdx]?.streamUrl ?? null;
    }
    return this.audio?.src || null;
  }

  /** 串流錯誤：自動重連最多 2 次（直播邊緣節點偶爾斷線），仍失敗才顯示錯誤。 */
  private handleError(): void {
    const url = this.currentUrl();
    if (url && this.retries < MAX_RETRIES && this.state.status !== 'paused') {
      this.retries += 1;
      this.state.status = 'loading';
      this.state.errorMsg = `連線中斷，自動重連中（${this.retries}/${MAX_RETRIES}）…`;
      this.notify();
      const a = this.ensureAudio();
      const resumeAt = this.state.mode === 'podcast' ? this.state.elapsedSec : 0;
      window.setTimeout(() => {
        if (this.state.mode === 'idle' || this.state.status === 'paused') return;
        a.src = url;
        a.load();
        if (resumeAt > 0) {
          const seek = () => { a.currentTime = resumeAt; a.removeEventListener('loadedmetadata', seek); };
          a.addEventListener('loadedmetadata', seek);
        }
        void a.play().catch(() => this.handleError());
      }, 900);
      return;
    }
    this.state.status = 'error';
    this.state.errorMsg = '串流連不上，請換一台或稍後再試（網路直播偶爾會斷線）';
    this.notify();
  }

  private startPlayback(url: string): void {
    const a = this.ensureAudio();
    this.retries = 0;
    this.state.status = 'loading';
    this.state.errorMsg = '';
    this.state.elapsedSec = 0;
    this.notify();
    a.src = url;
    a.load();
    void a.play().catch((err: unknown) => {
      // 使用者手勢外被擋（NotAllowedError）不算串流錯誤，停在暫停讓使用者按播放。
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        this.state.status = 'paused';
        this.notify();
      } else {
        this.handleError();
      }
    });
  }

  public playStation(idx: number): void {
    const station = RADIO_STATIONS[idx];
    if (!station || !station.streamUrl) return;
    // 同一台再點一次 = 暫停/續播切換。
    if (this.state.mode === 'radio' && this.state.stationIdx === idx && this.state.status !== 'error') {
      this.toggle();
      return;
    }
    this.state.mode = 'radio';
    this.state.stationIdx = idx;
    this.state.showId = null;
    this.state.episodeTitle = '';
    this.state.durationSec = 0;
    this.setMediaSession(`${station.freq} ${station.name}`, 'CarPlay 網路收音機');
    this.startPlayback(station.streamUrl);
  }

  public playPodcast(show: PodcastShow, episode: PodcastEpisode): void {
    if (
      this.state.mode === 'podcast' &&
      this.state.showId === show.id &&
      this.state.episodeTitle === episode.title &&
      this.state.status !== 'error'
    ) {
      this.toggle();
      return;
    }
    this.state.mode = 'podcast';
    this.state.stationIdx = -1;
    this.state.showId = show.id;
    this.state.episodeTitle = episode.title;
    this.state.durationSec = episode.durationSec;
    this.setMediaSession(episode.title, show.name);
    this.startPlayback(episode.audioUrl);
  }

  public toggle(): void {
    const a = this.ensureAudio();
    if (this.state.mode === 'idle') {
      // 還沒選台就按播放：從第一個可播電台開始。
      const first = RADIO_STATIONS.findIndex((s) => s.streamUrl);
      if (first >= 0) this.playStation(first);
      return;
    }
    if (this.state.status === 'playing' || this.state.status === 'loading') {
      a.pause();
      this.state.status = 'paused';
      this.notify();
      return;
    }
    // 續播：直播重新連線到最新直播點（不播舊緩衝），Podcast 從原位置續播。
    if (this.state.mode === 'radio') {
      const url = this.currentUrl();
      if (url) this.startPlayback(url);
    } else {
      this.state.status = 'loading';
      this.notify();
      void a.play().catch(() => this.handleError());
    }
  }

  /** 上一台/下一台：在可播電台之間循環（跳過停用列）。Podcast 模式切回電台。 */
  public stepStation(dir: 1 | -1): void {
    const playable = RADIO_STATIONS.map((s, i) => (s.streamUrl ? i : -1)).filter((i) => i >= 0);
    if (!playable.length) return;
    const cur = playable.indexOf(this.state.stationIdx);
    const next = cur < 0
      ? (dir === 1 ? playable[0] : playable[playable.length - 1])
      : playable[(cur + dir + playable.length) % playable.length];
    this.state.stationIdx = -1; // 避免 playStation 誤判為同台切換
    this.playStation(next);
  }

  /** 音樂接管音源時呼叫：完全停止串流並回到 idle。 */
  public stop(): void {
    if (this.state.mode === 'idle' && this.state.status === 'idle') return;
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
    }
    this.state.mode = 'idle';
    this.state.status = 'idle';
    this.state.errorMsg = '';
    this.state.elapsedSec = 0;
    this.notify();
  }

  public setVolume(volume: number): void {
    this.state.volume = Math.max(0, Math.min(1, volume));
    if (this.audio) this.audio.volume = this.state.volume * this.duckFactor;
    this.notify();
  }

  /** 電視讓路壓低係數（0..1）：只影響實際輸出，不改使用者音量。 */
  public setDuckFactor(factor: number): void {
    const next = Math.max(0, Math.min(1, factor));
    if (Math.abs(next - this.duckFactor) < 0.001) return;
    this.duckFactor = next;
    if (this.audio) this.audio.volume = this.state.volume * this.duckFactor;
  }

  public setMuted(muted: boolean): void {
    this.state.muted = muted;
    if (this.audio) this.audio.muted = muted;
    this.notify();
  }

  public seekPodcast(frac: number): void {
    if (this.state.mode !== 'podcast' || !this.audio) return;
    const dur = this.audio.duration;
    if (Number.isFinite(dur) && dur > 0) {
      this.audio.currentTime = Math.max(0, Math.min(1, frac)) * dur;
      this.state.elapsedSec = this.audio.currentTime;
      this.notify();
    }
  }

  private setMediaSession(title: string, artist: string): void {
    try {
      if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({ title, artist, album: '我要趣露營 CarPlay' });
      }
    } catch { /* 不支援的瀏覽器忽略 */ }
  }

  /**
   * fetch 公開 RSS 解析最新集數。CORS 被擋或逾時回 null（UI 改用離線快照）。
   * 結果快取，同一節目一場只抓一次（force 可重抓）。
   */
  public fetchEpisodes(show: PodcastShow, force = false): Promise<PodcastEpisode[] | null> {
    if (!force && this.feedCache.has(show.id)) return this.feedCache.get(show.id)!;
    const promise = (async (): Promise<PodcastEpisode[] | null> => {
      try {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 15000);
        const res = await fetch(show.feedUrl, { signal: ctrl.signal });
        window.clearTimeout(timer);
        if (!res.ok) return null;
        const text = await res.text();
        return parsePodcastRss(text, 5);
      } catch {
        return null;
      }
    })();
    this.feedCache.set(show.id, promise);
    return promise;
  }
}

/** 解析 RSS XML 取最新集數（title / enclosure / itunes:duration / pubDate）。 */
export function parsePodcastRss(xmlText: string, limit = 5): PodcastEpisode[] | null {
  try {
    const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
    const items = Array.from(doc.querySelectorAll('item')).slice(0, limit);
    const episodes: PodcastEpisode[] = [];
    for (const item of items) {
      const title = item.querySelector('title')?.textContent?.trim() ?? '';
      const audioUrl = item.querySelector('enclosure')?.getAttribute('url') ?? '';
      if (!title || !audioUrl) continue;
      const durText = item.getElementsByTagName('itunes:duration')[0]?.textContent?.trim() ?? '';
      const pubText = item.querySelector('pubDate')?.textContent?.trim() ?? '';
      const pub = pubText ? new Date(pubText) : null;
      episodes.push({
        title,
        audioUrl,
        durationSec: parseDuration(durText),
        pubDate: pub && !Number.isNaN(pub.getTime()) ? pub.toISOString().slice(0, 10) : '',
      });
    }
    return episodes.length ? episodes : null;
  } catch {
    return null;
  }
}

function parseDuration(text: string): number {
  if (!text) return 0;
  if (text.includes(':')) {
    const parts = text.split(':').map((p) => Number(p) || 0);
    return parts.reduce((acc, p) => acc * 60 + p, 0);
  }
  return Math.round(Number(text) || 0);
}

/** 全域唯一串流播放器（單一音源）。 */
export const radioPlayer = new RadioPlayer();
