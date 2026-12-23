import type { AudioDebugInfo, SurfaceType } from './types';
import { radioPlayer } from './radio';
import { AuthoritativeAudioClock, type AuthoritativeAudioSample } from './carplayAudioClock';

export interface GuitarChord {
  name: string;
  label: string;
  freqs: number[];
}

// Warm acoustic folk open chords (standard tuning frequencies in Hz)
export const GUITAR_CHORDS: GuitarChord[] = [
  { name: 'C', label: 'C 大調', freqs: [130.81, 164.81, 196.0, 261.63, 329.63] },
  { name: 'G', label: 'G 大調', freqs: [98.0, 123.47, 146.83, 196.0, 246.94, 392.0] },
  { name: 'Am', label: 'Am 小調', freqs: [110.0, 164.81, 220.0, 261.63, 329.63] },
  { name: 'F', label: 'F 大調', freqs: [87.31, 130.81, 174.61, 220.0, 261.63, 349.23] },
  { name: 'Dm', label: 'Dm 小調', freqs: [146.83, 220.0, 293.66, 349.23] },
  { name: 'Em', label: 'Em 小調', freqs: [82.41, 123.47, 164.81, 196.0, 246.94, 329.63] },
];

interface WaveVoice {
  phase: number;
  duration: number;
  strength: number;
  panTarget: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export class CampAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private effectGain: GainNode | null = null; // 門鈴等事件音效，不受背景環境聲開關吞掉
  private compressor: DynamicsCompressorNode | null = null;
  // 音樂一律用原生 <audio> 直接播放，不經 Howler（2026-12-23 Mo 回報
  // 前面幾首上傳主題曲卡住、卡拉 OK 不動，只剩程序化特效聲）：Howler
  // html5 的 play() 在 node.readyState<3 時只把播放排進佇列、等
  // canplaythrough 才真的呼叫 node.play()；iPad Safari 對 3.5MB mp3
  // 的 preload 常被忽略、canplaythrough 可能永遠不來，於是佇列永遠
  // 不執行、node 永遠暫停、歌詞時鐘凍結在 0。原生 element.play()
  // 本身就會觸發串流載入，readyState 足夠即起播，不等整首下載完。
  private bgmEl: HTMLAudioElement | null = null;
  private oceanEl: HTMLAudioElement | null = null;
  private themeEls: (HTMLAudioElement | null)[] = [null, null]; // 主題曲（夕陽單車道／卡撘車趣）
  private themePendingSeek: (number | null)[] = [null, null];
  private themePlayError = '';
  private lastMusicWatchdogMs = 0;
  private lastThemeAdvanceWallMs = 0;
  private lastThemeAdvanceTimeSec = -1;
  private lastThemeReloadMs = -Infinity;

  // Shared noise buffers
  private noiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;

  // Layered procedural ocean wave nodes
  private oceanBusGain: GainNode | null = null;
  private oceanDistanceFilter: BiquadFilterNode | null = null;
  private swellFilter: BiquadFilterNode | null = null;
  private swellGain: GainNode | null = null;
  private surfFilter: BiquadFilterNode | null = null;
  private surfGain: GainNode | null = null;
  private surfPanner: StereoPannerNode | null = null;
  private foamFilter: BiquadFilterNode | null = null;
  private foamGain: GainNode | null = null;

  // Layered procedural coastal wind nodes
  private windBusGain: GainNode | null = null;
  private windLowFilter: BiquadFilterNode | null = null;
  private windLowGain: GainNode | null = null;
  private windAiryFilter: BiquadFilterNode | null = null;
  private windAiryGain: GainNode | null = null;
  private windPanner: StereoPannerNode | null = null;

  // Continuous procedural engine nodes
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;

  // Continuous procedural campfire crackle nodes
  private fireGain: GainNode | null = null;

  // Continuous procedural gentle rain ambience nodes
  private rainBusGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;

  // Campfire night guitar accompaniment + warm vocal humming bus & warm delay ambience
  private campGuitarBusGain: GainNode | null = null;
  private campGuitarDelay: DelayNode | null = null;
  private campGuitarFeedback: GainNode | null = null;
  private campGuitarLevel = 0; // Smoothed 0..1 envelope
  private campGuitarActive = false;
  private campGuitarStepTimer = 0;
  private campGuitarStep = 0; // 0..31 (4 bars x 8 eighth-notes)
  private campHumTimer = 0.6;
  private campHumNoteIdx = 0;

  // Organic wave & wind simulation state
  private ambientTime = 0;
  private primaryWave: WaveVoice = { phase: 0.18, duration: 8.2, strength: 0.95, panTarget: -0.14 };
  private secondaryWave: WaveVoice = { phase: 0.64, duration: 11.4, strength: 0.72, panTarget: 0.16 };

  private started = false;
  private muted = false; // 背景環境聲靜音（風/浪/雨/引擎等程序化聲）
  private musicMuted = false; // CarPlay 聲音靜音（音樂/主題曲/電台/Podcast），與背景聲獨立
  // CarPlay 音樂頁真實控制：播放/模式/音量/曲目直接作用在 BGM 與海浪 element。
  private carplayPlaying = true;
  private carplayMode: 'light' | 'ocean' | 'mix' = 'mix';
  private carplayVolume = 0.65;
  private carplayTrackIdx = 2; // 預設氛圍曲，選主題曲才切換背景音樂
  private carplayRepeat: 'list' | 'single' | 'shuffle' = 'list';
  private carplayElapsed = 0;
  // 主題曲歌詞時間以 html5 node 的 currentTime 為唯一真相（見
  // carplayAudioClock.ts）：未真正起播／凍結時不前進，seek 未落點時
  // 凍結在目標，不再用遊戲 dt 累積後偶爾校正。
  private readonly themeClock = new AuthoritativeAudioClock();
  private pendingThemeEnd: { idx: number; atMs: number } | null = null;
  private lastThemeEndHandledAtMs = -Infinity;
  private themeClockRefreshing = false;
  private birdTimer = 0.6;
  // 六首氛圍曲目的真實混音表：bgm/ocean 為 element 音量比例，rain/fire/birds/wind
  // 直接推程序化環境音匯流排，切曲目真的改變聽到的聲音。
  private static readonly CARPLAY_MIX = [
    // 主題曲：背景音樂切換成主題曲本身（bgm/ocean 錄音關掉，不疊音）
    { bgm: 0, ocean: 0, rain: 0, fire: 0, birds: 0, wind: 0.85, rate: 1.0, duration: 135 },
    { bgm: 0, ocean: 0, rain: 0, fire: 0, birds: 0, wind: 0.85, rate: 1.0, duration: 146 },
    { bgm: 1.0, ocean: 0.35, rain: 0, fire: 0, birds: 0, wind: 1.0, rate: 1.0, duration: 214 },
    { bgm: 0.0, ocean: 1.35, rain: 0, fire: 0, birds: 0, wind: 1.1, rate: 1.0, duration: 186 },
    { bgm: 0.45, ocean: 0.12, rain: 0, fire: 0, birds: 1, wind: 1.25, rate: 0.94, duration: 172 },
    { bgm: 0.4, ocean: 0.1, rain: 0, fire: 1, birds: 0, wind: 0.8, rate: 0.97, duration: 198 },
    { bgm: 0.3, ocean: 0.15, rain: 1, fire: 0, birds: 0, wind: 0.9, rate: 0.92, duration: 205 },
    { bgm: 1.0, ocean: 0.05, rain: 0, fire: 0, birds: 0, wind: 0.7, rate: 0.9, duration: 189 },
  ];
  private stepTimer = 0;
  private crackleTimer = 0;
  private footstepCount = 0;
  private bikeBellCount = 0;
  private welcomeChimeCount = 0;
  private lastChordIdx = 0;

  // Cached telemetry for debug / verification
  private lastDistToOcean = 30;
  private lastOceanProximity = 0.35;
  private lastWaveEnergy = 0;
  private lastFoamEnergy = 0;
  private lastWindIntensity = 0;
  private lastOceanGain = 0;
  private lastWindGain = 0;
  private lastRainGain = 0;
  // 場景環境聲閘門（2026-12-21 Mo）：遊戲從客廳開始，室內不應聽到
  // 海浪／海風背景聲；出門到戶外才淡入。與背景開關、CarPlay 開關、
  // 客廳電視聲音各自獨立——場景只決定環境聲是否屬於目前空間。
  private ambientSceneTarget = 0;
  private ambientSceneGain = 0;
  // 電視讓路（2026-12-22 Mo）：客廳電視開聲時背景音樂（BGM／主題曲／
  // 電台）自動壓到近乎無聲，不與電視聲重疊；電視靜音／暫停／關閉後
  // 平滑恢復。只壓音量、不改使用者開關與播放狀態。
  private tvAudible = false;
  private tvDuckGain = 1;
  private tvDuckFrom = 1;
  private tvDuckStartMs = 0;

  public setTvAudioAudible(audible: boolean): void {
    if (audible === this.tvAudible) return;
    this.tvAudible = audible;
    // 以真實時間淡變（不用遊戲 dt）：iPad 卡頓／低幀率時讓路也不拖延。
    this.tvDuckFrom = this.currentTvDuckGain();
    this.tvDuckStartMs = performance.now();
    this.applyCarPlayMusicVolumes();
    // 幀率低時也要在淡變結束把最終音量套上，不等下一幀。
    window.setTimeout(() => this.applyCarPlayMusicVolumes(), audible ? 260 : 610);
  }

  private currentTvDuckGain(): number {
    const target = this.tvAudible ? 0.06 : 1;
    const durationMs = this.tvAudible ? 250 : 600;
    const t = clamp((performance.now() - this.tvDuckStartMs) / durationMs, 0, 1);
    const eased = t * t * (3 - 2 * t);
    this.tvDuckGain = this.tvDuckFrom + (target - this.tvDuckFrom) * eased;
    return this.tvDuckGain;
  }

  constructor() {
    // 單一音源（2026-12-14 網路收音機/Podcast）：串流開始播就暫停 CarPlay
    // 音樂與背景音樂，不重疊；音樂開始播則在 setCarPlayMusicPlaying /
    // selectCarPlayTrack 停掉串流。環境音（風/浪）是場景聲，不在此列。
    radioPlayer.subscribe((radio) => {
      if ((radio.status === 'playing' || radio.status === 'loading') && this.carplayPlaying) {
        this.carplayPlaying = false;
        this.syncThemePlayback();
        this.applyCarPlayMusicVolumes();
      }
    });
  }

  public unlock(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      this.ensureMusicPlayback();
      return;
    }
    this.started = true;

    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      // Gentle master dynamics compressor to prevent clipping when waves, wind, campfire, and guitar stack
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.008;
      this.compressor.release.value = 0.18;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.85;
      // 事件音效獨立通道：背景關只關風浪雨引擎，不可連商店歡迎
      // 門鈴一起關掉（2026-12-19 Mo 截圖背景關、歡迎聲不見）。
      this.effectGain = this.ctx.createGain();
      this.effectGain.gain.value = 0.9;
      this.effectGain.connect(this.ctx.destination);

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createWhiteNoiseBuffer(this.ctx, 2.5);
      this.pinkNoiseBuffer = this.createStereoPinkNoiseBuffer(this.ctx, 6.0);
      this.brownNoiseBuffer = this.createStereoBrownNoiseBuffer(this.ctx, 6.0);

      this.initOceanNodes();
      this.initWindNodes();
      this.initRainNodes();
      this.initEngineNodes();
      this.initFireNodes();
      this.initCampGuitarBus();
    } catch {
      // Headless or restricted audio context
    }

    // 原生串流 element（見欄位註解）：主題曲只 preload metadata，
    // 不與 BGM／海浪／客廳電視影片搶 iPad 的媒體載入額度；真正點播
    // 時 play() 才串流載入。BGM／海浪檔案小，維持 auto。
    this.bgmEl = this.createMusicElement('assets/audio/bgm_camp.mp3', true, 'auto');
    this.oceanEl = this.createMusicElement('assets/audio/ocean_waves.mp3', true, 'auto');
    this.themeEls = [
      this.createMusicElement('assets/audio/theme_sunset_bike.mp3', false, 'metadata'),
      this.createMusicElement('assets/audio/theme_kata_car.mp3', false, 'metadata'),
    ];
    this.themeEls.forEach((el, idx) => {
      if (!el) return;
      el.addEventListener('ended', () => {
        if (idx !== this.carplayTrackIdx || !this.intendedThemePlaying(idx)) return;
        if (performance.now() - this.lastThemeEndHandledAtMs < 1200 && this.themeClock.time(performance.now()) < 3) return;
        this.pendingThemeEnd = { idx, atMs: performance.now() };
        window.setTimeout(() => this.refreshThemeClock(), 0);
      });
      el.addEventListener('loadedmetadata', () => {
        const target = this.themePendingSeek[idx];
        if (target !== null && Math.abs(el.currentTime - target) > 0.6) {
          try { el.currentTime = target; } catch { /* seek 目標由時鐘保留 */ }
        }
      });
      el.addEventListener('error', () => {
        this.themePlayError = `load-error-${el.error?.code ?? 0}`;
      });
    });
    this.playElement(this.bgmEl);
    this.playElement(this.oceanEl);
    // 解鎖前已選主題曲／seek：先把 node 定位到時鐘目標再起播，
    // 不讓新 node 從 0 播而歌詞停在 seek 目標。
    if (this.isThemeTrack()) this.seekThemeNode(this.carplayTrackIdx, this.carplayElapsed);
    // 收音機/Podcast 已在播時才解鎖音訊：音樂保持暫停，不疊音。
    if (radioPlayer.isActive()) this.carplayPlaying = false;
    this.syncThemePlayback();
    this.applyCarPlayMusicVolumes();
  }

  private createMusicElement(src: string, loop: boolean, preload: string): HTMLAudioElement {
    const el = document.createElement('audio');
    el.src = src;
    el.loop = loop;
    el.preload = preload;
    el.volume = 0;
    el.setAttribute('playsinline', '');
    return el;
  }

  /** 直接呼叫 node.play() 觸發串流載入＋起播；被自動播放政策擋下時
   *  記下錯誤，之後手勢解鎖／看門狗會再試，不把意圖狀態改掉。 */
  private playElement(el: HTMLAudioElement | null): void {
    if (!el || (!el.paused && !el.ended)) return;
    if (el.ended) { try { el.currentTime = 0; } catch { /* ignore */ } }
    const attempt = el.play();
    if (attempt && typeof attempt.catch === 'function') {
      attempt.then(() => { this.themePlayError = ''; }).catch((err: unknown) => {
        this.themePlayError = err instanceof Error ? err.name : 'play-rejected';
      });
    }
  }

  /** 每次手勢解鎖時一併 resume 程序化音訊並補播應播的音樂，
   *  避免只剩特效／環境聲、CarPlay 音樂卡在暫停。 */
  private ensureMusicPlayback(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
    if (this.carplayPlaying && !this.musicMuted && !radioPlayer.isActive()) {
      this.playElement(this.bgmEl);
      this.playElement(this.oceanEl);
    }
    this.syncThemePlayback();
    this.applyCarPlayMusicVolumes();
  }

  /**
   * 音樂看門狗（updateAmbient 每幀呼叫，內部節流）：意圖播放但 node
   * 被系統暫停（iPad 來電／切換輸出／媒體額度）時直接續播，不要求
   * 「曾經播過」——舊版救援條件含 hasAdvanced，起播就卡住的歌永遠
   * 救不回來。node 未暫停但 currentTime 長時間不前進且資料不足
   * （串流凍結）時，保留位置重新 load 一次（間隔至少 15 秒）。
   */
  private musicWatchdog(nowMs = performance.now()): void {
    if (!this.started || nowMs - this.lastMusicWatchdogMs < 1200) return;
    this.lastMusicWatchdogMs = nowMs;
    if (this.carplayPlaying && !this.musicMuted && !radioPlayer.isActive()) {
      if (this.bgmEl?.paused) this.playElement(this.bgmEl);
      if (this.oceanEl?.paused) this.playElement(this.oceanEl);
    }
    if (!this.isThemeTrack() || !this.intendedThemePlaying()) return;
    const idx = this.carplayTrackIdx;
    const el = this.themeEls[idx];
    if (!el || el.ended) return;
    if (el.paused) {
      this.playElement(el);
      this.lastThemeAdvanceWallMs = nowMs;
      this.lastThemeAdvanceTimeSec = el.currentTime;
      return;
    }
    if (Math.abs(el.currentTime - this.lastThemeAdvanceTimeSec) > 0.05) {
      this.lastThemeAdvanceTimeSec = el.currentTime;
      this.lastThemeAdvanceWallMs = nowMs;
      return;
    }
    if (this.lastThemeAdvanceWallMs === 0) {
      this.lastThemeAdvanceWallMs = nowMs;
      this.lastThemeAdvanceTimeSec = el.currentTime;
      return;
    }
    if (nowMs - this.lastThemeAdvanceWallMs > 5000 && el.readyState < 3 && nowMs - this.lastThemeReloadMs > 15000) {
      this.lastThemeReloadMs = nowMs;
      this.lastThemeAdvanceWallMs = nowMs;
      const resumeAt = Math.max(el.currentTime, this.carplayElapsed);
      // 時鐘先凍結在恢復點，reload 期間 node 回報 0 不會把歌詞拉回開頭。
      this.themeClock.seek(resumeAt, nowMs, el.currentTime, this.themeDurationSec(idx));
      this.carplayElapsed = resumeAt;
      this.themePendingSeek[idx] = resumeAt;
      try { el.load(); } catch { /* ignore */ }
      this.seekThemeNode(idx, resumeAt);
      this.playElement(el);
    }
  }

  private getOutputBus(): AudioNode | null {
    return this.compressor || this.masterGain;
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  /**
   * Uncorrelated stereo pink noise (Paul Kellet's filter) with seamless loop crossfade.
   */
  private createStereoPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const fadeSamples = Math.min(Math.floor(ctx.sampleRate * 0.4), Math.floor(length * 0.15));
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const out = buffer.getChannelData(ch);
      const raw = new Float32Array(length + fadeSamples);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < raw.length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
      // Crossfade tail into head for a 100% seamless loop
      for (let i = 0; i < length; i++) {
        if (i < fadeSamples) {
          const t = i / fadeSamples;
          out[i] = raw[i] * t + raw[length + i] * (1 - t);
        } else {
          out[i] = raw[i];
        }
      }
    }
    return buffer;
  }

  /**
   * Uncorrelated stereo brown/red noise for deep rolling ocean swells with seamless loop crossfade.
   */
  private createStereoBrownNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const fadeSamples = Math.min(Math.floor(ctx.sampleRate * 0.45), Math.floor(length * 0.15));
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const out = buffer.getChannelData(ch);
      const raw = new Float32Array(length + fadeSamples);
      let last = 0;
      for (let i = 0; i < raw.length; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.025 * white) / 1.025;
        raw[i] = clamp(last * 3.1, -1, 1);
      }
      for (let i = 0; i < length; i++) {
        if (i < fadeSamples) {
          const t = i / fadeSamples;
          out[i] = raw[i] * t + raw[length + i] * (1 - t);
        } else {
          out[i] = raw[i];
        }
      }
    }
    return buffer;
  }

  private initOceanNodes(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || !this.pinkNoiseBuffer || !this.brownNoiseBuffer) return;

    this.oceanBusGain = this.ctx.createGain();
    this.oceanBusGain.gain.value = 0.0;

    // Distance air-absorption lowpass filter (opens up bright near shore, mellows inland)
    this.oceanDistanceFilter = this.ctx.createBiquadFilter();
    this.oceanDistanceFilter.type = 'lowpass';
    this.oceanDistanceFilter.frequency.value = 2600;
    this.oceanDistanceFilter.Q.value = 0.5;

    this.oceanBusGain.connect(this.oceanDistanceFilter);
    this.oceanDistanceFilter.connect(out);

    // Layer 1: Deep ocean swell & undertow (stereo brown noise)
    const swellSrc = this.ctx.createBufferSource();
    swellSrc.buffer = this.brownNoiseBuffer;
    swellSrc.loop = true;

    this.swellFilter = this.ctx.createBiquadFilter();
    this.swellFilter.type = 'lowpass';
    this.swellFilter.frequency.value = 150;
    this.swellFilter.Q.value = 0.7;

    this.swellGain = this.ctx.createGain();
    this.swellGain.gain.value = 0.14;

    swellSrc.connect(this.swellFilter);
    this.swellFilter.connect(this.swellGain);
    this.swellGain.connect(this.oceanBusGain);
    swellSrc.start(0, 0.2);

    // Layer 2: Breaking surf & crashing waves (stereo pink noise with sweeping lowpass + subtle stereo pan)
    const surfSrc = this.ctx.createBufferSource();
    surfSrc.buffer = this.pinkNoiseBuffer;
    surfSrc.loop = true;

    const surfHighpass = this.ctx.createBiquadFilter();
    surfHighpass.type = 'highpass';
    surfHighpass.frequency.value = 75;

    this.surfFilter = this.ctx.createBiquadFilter();
    this.surfFilter.type = 'lowpass';
    this.surfFilter.frequency.value = 480;
    this.surfFilter.Q.value = 0.9;

    this.surfGain = this.ctx.createGain();
    this.surfGain.gain.value = 0.1;

    surfSrc.connect(surfHighpass);
    surfHighpass.connect(this.surfFilter);
    this.surfFilter.connect(this.surfGain);

    if (typeof this.ctx.createStereoPanner === 'function') {
      this.surfPanner = this.ctx.createStereoPanner();
      this.surfPanner.pan.value = 0;
      this.surfGain.connect(this.surfPanner);
      this.surfPanner.connect(this.oceanBusGain);
    } else {
      this.surfGain.connect(this.oceanBusGain);
    }
    surfSrc.start(0, 1.7);

    // Layer 3: Frothy foam wash & shoreline recede fizz (higher pink noise band)
    const foamSrc = this.ctx.createBufferSource();
    foamSrc.buffer = this.pinkNoiseBuffer;
    foamSrc.loop = true;

    this.foamFilter = this.ctx.createBiquadFilter();
    this.foamFilter.type = 'bandpass';
    this.foamFilter.frequency.value = 2300;
    this.foamFilter.Q.value = 0.75;

    this.foamGain = this.ctx.createGain();
    this.foamGain.gain.value = 0.0;

    foamSrc.connect(this.foamFilter);
    this.foamFilter.connect(this.foamGain);
    this.foamGain.connect(this.oceanBusGain);
    foamSrc.start(0, 3.4);
  }

  private initWindNodes(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || !this.pinkNoiseBuffer) return;

    this.windBusGain = this.ctx.createGain();
    this.windBusGain.gain.value = 0.0;

    if (typeof this.ctx.createStereoPanner === 'function') {
      this.windPanner = this.ctx.createStereoPanner();
      this.windPanner.pan.value = 0;
      this.windBusGain.connect(this.windPanner);
      this.windPanner.connect(out);
    } else {
      this.windBusGain.connect(out);
    }

    // Layer 1: Gentle warm coastal breeze body
    const windLowSrc = this.ctx.createBufferSource();
    windLowSrc.buffer = this.pinkNoiseBuffer;
    windLowSrc.loop = true;

    this.windLowFilter = this.ctx.createBiquadFilter();
    this.windLowFilter.type = 'bandpass';
    this.windLowFilter.frequency.value = 320;
    this.windLowFilter.Q.value = 0.95;

    this.windLowGain = this.ctx.createGain();
    this.windLowGain.gain.value = 0.08;

    windLowSrc.connect(this.windLowFilter);
    this.windLowFilter.connect(this.windLowGain);
    this.windLowGain.connect(this.windBusGain);
    windLowSrc.start(0, 0.9);

    // Layer 2: Soft airy sea breeze / pine needle rustle shimmer
    const windAirySrc = this.ctx.createBufferSource();
    windAirySrc.buffer = this.pinkNoiseBuffer;
    windAirySrc.loop = true;

    this.windAiryFilter = this.ctx.createBiquadFilter();
    this.windAiryFilter.type = 'bandpass';
    this.windAiryFilter.frequency.value = 1080;
    this.windAiryFilter.Q.value = 1.6;

    this.windAiryGain = this.ctx.createGain();
    this.windAiryGain.gain.value = 0.025;

    windAirySrc.connect(this.windAiryFilter);
    this.windAiryFilter.connect(this.windAiryGain);
    this.windAiryGain.connect(this.windBusGain);
    windAirySrc.start(0, 2.8);
  }

  private initRainNodes(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || !this.pinkNoiseBuffer) return;

    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = this.pinkNoiseBuffer;
    rainSrc.loop = true;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 620;

    this.rainFilter = this.ctx.createBiquadFilter();
    this.rainFilter.type = 'lowpass';
    this.rainFilter.frequency.value = 3400;
    this.rainFilter.Q.value = 0.6;

    this.rainBusGain = this.ctx.createGain();
    this.rainBusGain.gain.value = 0.0;

    rainSrc.connect(hp);
    hp.connect(this.rainFilter);
    this.rainFilter.connect(this.rainBusGain);
    this.rainBusGain.connect(out);
    rainSrc.start(0, 1.1);
  }

  private initEngineNodes(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out) return;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 180;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0;

    this.engineOsc1 = this.ctx.createOscillator();
    this.engineOsc1.type = 'sawtooth';
    this.engineOsc1.frequency.value = 46;

    this.engineOsc2 = this.ctx.createOscillator();
    this.engineOsc2.type = 'triangle';
    this.engineOsc2.frequency.value = 92;

    this.engineOsc1.connect(filter);
    this.engineOsc2.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(out);

    this.engineOsc1.start();
    this.engineOsc2.start();
  }

  private initFireNodes(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 620;
    filter.Q.value = 1.1;

    this.fireGain = this.ctx.createGain();
    this.fireGain.gain.value = 0.0;

    src.connect(filter);
    filter.connect(this.fireGain);
    this.fireGain.connect(out);
    src.start();
  }

  private advanceWaveVoice(voice: WaveVoice, dt: number, minDur: number, maxDur: number): {
    swell: number;
    crash: number;
    foam: number;
  } {
    voice.phase += dt / voice.duration;
    if (voice.phase >= 1.0) {
      voice.phase -= 1.0;
      voice.duration = minDur + Math.random() * (maxDur - minDur);
      voice.strength = 0.68 + Math.random() * 0.44;
      voice.panTarget = (Math.random() - 0.5) * 0.42;
    }

    const p = voice.phase;
    // Swell builds smoothly from 0..0.48, recedes 0.48..1.0
    const swell = Math.sin(p * Math.PI) * voice.strength;

    // Crash peaks sharply around p = 0.46..0.56 then settles into shoreline wash
    let crash = 0;
    if (p < 0.48) {
      const t = smoothstep(0.18, 0.48, p);
      crash = Math.pow(t, 1.8);
    } else {
      const t = (p - 0.48) / 0.52;
      crash = Math.pow(Math.max(0, 1 - t), 1.65);
    }
    crash *= voice.strength;

    // Foam fizz rises right as the wave breaks (0.45..0.60) and lingers softly as water pulls back
    let foam = 0;
    if (p > 0.42 && p < 0.62) {
      foam = smoothstep(0.42, 0.58, p);
    } else if (p >= 0.62) {
      const t = (p - 0.62) / 0.38;
      foam = Math.pow(Math.max(0, 1 - t), 1.35);
    }
    foam *= voice.strength;

    return { swell, crash, foam };
  }

  /** CarPlay 聲音是否靜音（舊名保留給 CarPlay 邏輯）。 */
  public isMuted(): boolean { return this.musicMuted; }
  public isMusicMuted(): boolean { return this.musicMuted; }
  public isAmbientMuted(): boolean { return this.muted; }

  /** 背景環境聲開關：只管程序化環境聲與海浪錄音，不動 CarPlay。 */
  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
    }
    this.applyCarPlayMusicVolumes();
    return this.muted;
  }
  public toggleAmbientMute(): boolean { return this.toggleMute(); }

  /** CarPlay 聲音開關：只管音樂/主題曲/電台/Podcast，不動背景環境聲。 */
  public toggleMusicMute(): boolean {
    this.musicMuted = !this.musicMuted;
    if (!this.musicMuted) this.ensureMusicPlayback();
    else { this.syncThemePlayback(); this.applyCarPlayMusicVolumes(); }
    radioPlayer.setMuted(this.musicMuted);
    return this.musicMuted;
  }

  private isThemeTrack(): boolean { return this.carplayTrackIdx < 2; }

  /** UI 意圖是否要播這首主題曲；node 是否真在播由權威時鐘取樣判定。 */
  private intendedThemePlaying(idx = this.carplayTrackIdx): boolean {
    return idx < 2 && idx === this.carplayTrackIdx && this.carplayPlaying && !this.musicMuted && !radioPlayer.isActive();
  }

  /** 主題曲原生 element 的即時狀態；卡拉 OK 必須看 node 本身，
   *  不能只看 UI 意圖，否則 node 被系統暫停時歌詞還自行前進。 */
  private themeNodeState(idx: number): {
    node: HTMLAudioElement;
    sample: AuthoritativeAudioSample;
  } | null {
    const node = this.themeEls[idx];
    if (!node || typeof node.currentTime !== 'number') return null;
    return {
      node,
      sample: {
        currentTime: node.currentTime,
        paused: node.paused,
        ended: node.ended,
        readyState: node.readyState,
        seeking: node.seeking,
        playbackRate: node.playbackRate,
        duration: node.duration,
      },
    };
  }

  private themeDurationSec(idx = this.carplayTrackIdx): number {
    const nodeDuration = this.themeNodeState(idx)?.sample.duration;
    if (typeof nodeDuration === 'number' && Number.isFinite(nodeDuration) && nodeDuration > 0) return nodeDuration;
    return CampAudio.CARPLAY_MIX[idx].duration;
  }

  private seekThemeNode(idx: number, targetSec: number): void {
    const el = this.themeEls[idx];
    this.themePendingSeek[idx] = targetSec;
    if (!el) return;
    try { el.currentTime = targetSec; } catch { /* metadata 未到：loadedmetadata 時補套 */ }
  }

  /**
   * 以 node 取樣刷新主題曲時間；自然播畢也在這裡依 repeat 規則推進。
   * getCarPlayMusicState 與 updateAmbient 都呼叫，幀率低或 dt 被截斷
   * 都不影響對齊，因為時間來自 node 而非幀累積。
   */
  private refreshThemeClock(nowMs = performance.now()): number {
    if (!this.isThemeTrack() || this.themeClockRefreshing) return this.carplayElapsed;
    this.themeClockRefreshing = true;
    try {
      const idx = this.carplayTrackIdx;
      const intended = this.intendedThemePlaying(idx);
      const state = this.themeNodeState(idx);
      const duration = this.themeDurationSec(idx);

      if (this.pendingThemeEnd) {
        const pending = this.pendingThemeEnd;
        this.pendingThemeEnd = null;
        if (pending.idx === idx && intended) {
          this.lastThemeEndHandledAtMs = nowMs;
          this.advanceAfterThemeEnd(nowMs);
          return this.carplayElapsed;
        }
      }

      const sample = state?.sample ?? null;
      const endedAtNode =
        intended &&
        sample !== null &&
        this.themeClock.pendingTargetSec === null &&
        ((sample.ended && sample.currentTime >= duration - 1) ||
          // 部分瀏覽器播畢後會把 node.currentTime 重置為 0 並暫停；
          // 若 onend 漏接，用「曾前進到接近結尾後被重置」判定播畢。
          (sample.paused &&
            sample.currentTime <= 0.05 &&
            this.themeClock.hasAdvanced &&
            (this.themeClock.lastMediaTimeSec ?? 0) > duration - 2.5));
      if (endedAtNode) {
        this.lastThemeEndHandledAtMs = nowMs;
        this.advanceAfterThemeEnd(nowMs);
        return this.carplayElapsed;
      }

      this.carplayElapsed = this.themeClock.observe(sample, intended, nowMs);
      return this.carplayElapsed;
    } finally {
      this.themeClockRefreshing = false;
    }
  }

  private advanceAfterThemeEnd(nowMs: number): void {
    if (this.carplayRepeat === 'single') {
      const idx = this.carplayTrackIdx;
      const from = this.themeNodeState(idx)?.sample.currentTime ?? this.carplayElapsed;
      this.carplayElapsed = 0;
      this.themeClock.reset(0, nowMs, from, this.themeDurationSec(idx));
      this.seekThemeNode(idx, 0);
      this.syncThemePlayback();
      this.applyCarPlayMusicVolumes();
      return;
    }
    this.stepCarPlayTrack(1);
  }

  /** 單一音源：主題曲播放時背景 BGM 切換成主題曲，常駐開關控制同一播放。
   *  直接 play()/pause() 原生 element：play() 本身觸發串流載入，
   *  不等 canplaythrough、不經佇列（見欄位註解的卡住根因）。 */
  private syncThemePlayback(): void {
    this.themeEls.forEach((el, i) => {
      if (!el) return;
      if (this.intendedThemePlaying(i)) {
        // 自然播畢待處理時不搶播（等換曲）；單曲重播已 seek 回 0、
        // pending 已清除時，ended 殘留也要能重新起播。
        if (!(el.ended && this.pendingThemeEnd)) this.playElement(el);
      } else if (!el.paused) {
        el.pause();
      }
    });
    // 暫停／靜音／切走後立刻以 node 位置凍結歌詞，不等下一幀。
    if (this.isThemeTrack() && !this.intendedThemePlaying()) this.refreshThemeClock();
  }

  public getMusicSourceDebug(): { trackIdx: number; themePlaying: boolean; themeVolume: number; bgmVolume: number; oceanVolume: number; elapsedSec: number; bgmPlaying: boolean; oceanPlaying: boolean; howlerState: string; muted: boolean; ambientMuted: boolean; playing: boolean; themeNodeTimeSec: number | null; themeNodePaused: boolean | null; themeNodeReadyState: number | null; themeNodeSeeking: boolean | null; themeClockRunning: boolean; themePendingSeekSec: number | null; themePlayError: string; themeNetworkState: number | null; tvAudible: boolean; tvDuckGain: number } {
    if (this.isThemeTrack()) this.refreshThemeClock();
    const th = this.isThemeTrack() ? this.themeEls[this.carplayTrackIdx] : null;
    const node = this.isThemeTrack() ? this.themeNodeState(this.carplayTrackIdx)?.sample ?? null : null;
    return {
      trackIdx: this.carplayTrackIdx,
      themePlaying: !!th && !th.paused && !th.ended,
      themeVolume: th ? Number(th.volume.toFixed(3)) : 0,
      bgmVolume: this.bgmEl ? Number(this.bgmEl.volume.toFixed(3)) : 0,
      oceanVolume: this.oceanEl ? Number(this.oceanEl.volume.toFixed(3)) : 0,
      elapsedSec: Number(this.carplayElapsed.toFixed(3)),
      bgmPlaying: !!this.bgmEl && !this.bgmEl.paused,
      oceanPlaying: !!this.oceanEl && !this.oceanEl.paused,
      howlerState: this.ctx ? this.ctx.state : 'native',
      muted: this.musicMuted,
      ambientMuted: this.muted,
      playing: this.carplayPlaying,
      themeNodeTimeSec: node ? Number(node.currentTime.toFixed(3)) : null,
      themeNodePaused: node ? node.paused : null,
      themeNodeReadyState: node ? node.readyState : null,
      themeNodeSeeking: node ? node.seeking : null,
      themeClockRunning: this.themeClock.running,
      themePendingSeekSec: this.themeClock.pendingTargetSec,
      themePlayError: this.themePlayError,
      themeNetworkState: th ? th.networkState : null,
      tvAudible: this.tvAudible,
      tvDuckGain: Number(this.currentTvDuckGain().toFixed(3)),
    };
  }

  public getCarPlayMusicState(): {
    playing: boolean;
    mode: 'light' | 'ocean' | 'mix';
    volume: number;
    trackIdx: number;
    progress: number;
    repeat: 'list' | 'single' | 'shuffle';
    elapsedSec: number;
    durationSec: number;
    muted: boolean;
  } {
    // 主題曲 elapsed 每次讀取都以 html5 node 取樣刷新：起播延遲、凍結、
    // 低幀率 dt 截斷、暫停續播延遲都不會讓歌詞自行跑偏。
    if (this.isThemeTrack()) this.refreshThemeClock();
    const duration = this.isThemeTrack()
      ? this.themeDurationSec()
      : CampAudio.CARPLAY_MIX[this.carplayTrackIdx].duration;
    return {
      playing: this.carplayPlaying,
      mode: this.carplayMode,
      volume: this.carplayVolume,
      trackIdx: this.carplayTrackIdx,
      progress: Math.min(1, this.carplayElapsed / duration),
      repeat: this.carplayRepeat,
      elapsedSec: this.carplayElapsed,
      durationSec: duration,
      muted: this.musicMuted,
    };
  }

  public selectCarPlayTrack(idx: number): number {
    this.musicMuted = false; radioPlayer.setMuted(false);
    radioPlayer.stop(); // 切回音樂：停掉收音機/Podcast 串流（單一音源）
    const n = CampAudio.CARPLAY_MIX.length;
    const nextIdx = ((idx % n) + n) % n;
    const nowMs = performance.now();
    // 先記下新曲 node 的舊位置：切歌後時鐘以此辨認 seek 未落點的舊回報。
    const nextNodeFrom = nextIdx < 2 ? this.themeNodeState(nextIdx)?.sample.currentTime ?? 0 : 0;
    this.carplayTrackIdx = nextIdx;
    this.carplayElapsed = 0;
    this.pendingThemeEnd = null;
    if (this.isThemeTrack()) {
      this.themeClock.reset(0, nowMs, nextNodeFrom, this.themeDurationSec(nextIdx));
    }
    this.carplayPlaying = true;
    this.lastThemeAdvanceWallMs = 0;
    this.lastThemeAdvanceTimeSec = -1;
    if (this.started) {
      // 先 seek 到 0 再起播。舊順序先 unlock/ensure 起播新曲，
      // 可能先播出上次暫停位置，再被 seek 拉回開頭。
      this.applyTrackToBgm();
      this.ensureMusicPlayback();
    } else {
      this.unlock();
    }
    this.applyCarPlayMusicVolumes();
    return this.carplayTrackIdx;
  }

  public cycleCarPlayRepeat(): 'list' | 'single' | 'shuffle' {
    this.carplayRepeat =
      this.carplayRepeat === 'list' ? 'single' : this.carplayRepeat === 'single' ? 'shuffle' : 'list';
    return this.carplayRepeat;
  }

  public seekCarPlay(frac: number): void {
    if (this.isThemeTrack()) {
      const idx = this.carplayTrackIdx;
      const duration = this.themeDurationSec(idx);
      const target = Math.min(clamp(frac, 0, 1) * duration, Math.max(0, duration - 0.05));
      const from = this.themeNodeState(idx)?.sample.currentTime ?? this.carplayElapsed;
      this.pendingThemeEnd = null;
      this.carplayElapsed = target;
      // 時鐘先凍結在目標；node 落點前回報的舊位置一律忽略。
      // 暫停／靜音中 seek 也一樣，續播後等 currentTime 真正前進才跑歌詞。
      this.themeClock.seek(target, performance.now(), from, duration);
      this.seekThemeNode(idx, target);
      this.syncThemePlayback();
      return;
    }
    const duration = CampAudio.CARPLAY_MIX[this.carplayTrackIdx].duration;
    this.carplayElapsed = clamp(frac, 0, 1) * duration;
    if (this.bgmEl && Number.isFinite(this.bgmEl.duration) && this.bgmEl.duration > 0) {
      try { this.bgmEl.currentTime = clamp(frac, 0, 1) * this.bgmEl.duration; } catch { /* ignore */ }
    }
  }

  private applyTrackToBgm(): void {
    if (this.isThemeTrack()) {
      this.seekThemeNode(this.carplayTrackIdx, 0);
      this.syncThemePlayback();
      return;
    }
    this.syncThemePlayback();
    if (!this.bgmEl) return;
    const mix = CampAudio.CARPLAY_MIX[this.carplayTrackIdx];
    const dur = this.bgmEl.duration;
    if (Number.isFinite(dur) && dur > 0) {
      try { this.bgmEl.currentTime = (dur * (this.carplayTrackIdx - 2)) / 6 + 0.05; } catch { /* ignore */ }
    }
    this.bgmEl.playbackRate = mix.rate;
    if (this.carplayPlaying) { this.playElement(this.bgmEl); this.playElement(this.oceanEl); }
  }

  public setCarPlayMusicPlaying(playing: boolean): boolean {
    if (playing) { this.musicMuted = false; radioPlayer.setMuted(false); radioPlayer.stop(); } // 切回音樂：停掉串流（單一音源）
    this.carplayPlaying = playing;
    this.unlock();
    if (playing) {
      this.playElement(this.bgmEl);
      this.playElement(this.oceanEl);
    }
    this.syncThemePlayback();
    this.applyCarPlayMusicVolumes();
    return this.carplayPlaying;
  }

  public toggleCarPlayMusic(): boolean {
    return this.setCarPlayMusicPlaying(!this.carplayPlaying);
  }

  public setCarPlayMusicMode(mode: 'light' | 'ocean' | 'mix'): void {
    this.carplayMode = mode;
    this.applyCarPlayMusicVolumes();
  }

  public setCarPlayMusicVolume(volume: number): void {
    this.carplayVolume = clamp(volume, 0, 1);
    this.applyCarPlayMusicVolumes();
  }

  /** 上一首/下一首：隨機模式下一首隨機跳，其餘依清單順序。 */
  public stepCarPlayTrack(dir: 1 | -1): number {
    if (dir === 1 && this.carplayRepeat === 'shuffle') {
      let next = this.carplayTrackIdx;
      while (next === this.carplayTrackIdx) next = Math.floor(Math.random() * CampAudio.CARPLAY_MIX.length);
      return this.selectCarPlayTrack(next);
    }
    return this.selectCarPlayTrack(this.carplayTrackIdx + dir);
  }

  private applyCarPlayMusicVolumes(duckFactor = 1): void {
    duckFactor *= this.currentTvDuckGain(); // 電視出聲時背景音樂讓路（見 setTvAudioAudible）
    radioPlayer.setDuckFactor(this.tvDuckGain);
    const base = this.musicMuted || !this.carplayPlaying ? 0 : this.carplayVolume;
    const mix = CampAudio.CARPLAY_MIX[this.carplayTrackIdx];
    const modeBgm = this.carplayMode === 'ocean' ? 0.25 : this.carplayMode === 'light' ? 1.1 : 0.9;
    const modeOcean = this.carplayMode === 'light' ? 0.4 : this.carplayMode === 'ocean' ? 1.3 : 0.85;
    const bgmFactor = mix.bgm * modeBgm;
    const oceanFactor = mix.ocean * modeOcean;
    if (this.bgmEl) this.bgmEl.volume = clamp(this.isThemeTrack() ? 0 : base * 0.34 * bgmFactor * duckFactor, 0, 1);
    this.themeEls.forEach((el, i) => {
      if (el) el.volume = clamp(this.isThemeTrack() && i === this.carplayTrackIdx ? base * 0.95 * duckFactor : 0, 0, 1);
    });
    if (this.oceanEl) {
      const proximity = 0.35 + this.lastOceanProximity * 0.65;
      this.oceanEl.volume = clamp(this.muted ? 0 : 0.65 * 0.3 * Math.max(oceanFactor, 0.3) * proximity * this.ambientSceneGain, 0, 1); // 海浪屬背景聲，獨立於 CarPlay 開關；室內場景閘門為 0
    }
  }

  private initCampGuitarBus(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out) return;

    this.campGuitarBusGain = this.ctx.createGain();
    this.campGuitarBusGain.gain.value = 0.0;

    // Gentle warm wood-body ambience delay for cozy open-air campfire depth
    this.campGuitarDelay = this.ctx.createDelay(0.6);
    this.campGuitarDelay.delayTime.value = 0.29;

    const delayFilter = this.ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 1450;

    this.campGuitarFeedback = this.ctx.createGain();
    this.campGuitarFeedback.gain.value = 0.26;

    const delayWet = this.ctx.createGain();
    delayWet.gain.value = 0.24;

    this.campGuitarBusGain.connect(out);
    this.campGuitarBusGain.connect(this.campGuitarDelay);
    this.campGuitarDelay.connect(delayFilter);
    delayFilter.connect(this.campGuitarFeedback);
    this.campGuitarFeedback.connect(this.campGuitarDelay);
    delayFilter.connect(delayWet);
    delayWet.connect(out);
  }

  public getDebugInfo(): AudioDebugInfo {
    return {
      started: this.started,
      muted: this.muted,
      contextState: this.ctx ? this.ctx.state : 'unavailable',
      distToOcean: Number(this.lastDistToOcean.toFixed(2)),
      oceanProximity: Number(this.lastOceanProximity.toFixed(3)),
      waveEnergy: Number(this.lastWaveEnergy.toFixed(3)),
      foamEnergy: Number(this.lastFoamEnergy.toFixed(3)),
      windIntensity: Number(this.lastWindIntensity.toFixed(3)),
      oceanGain: Number(this.lastOceanGain.toFixed(3)),
      windGain: Number(this.lastWindGain.toFixed(3)),
      rainGain: Number(this.lastRainGain.toFixed(3)),
      ambientSceneGain: Number(this.ambientSceneGain.toFixed(3)),
      ambientSceneTarget: this.ambientSceneTarget,
      campfireGuitarActive: this.campGuitarActive,
      campfireGuitarGain: Number(this.campGuitarLevel.toFixed(3)),
      footstepCount: this.footstepCount,
      bikeBellCount: this.bikeBellCount,
      welcomeChimeCount: this.welcomeChimeCount,
      engineGain: this.engineGain ? Number(this.engineGain.gain.value.toFixed(4)) : 0,
    };
  }

  public updateAmbient(
    dt: number,
    isDriving: boolean,
    speedKmh: number,
    distToOcean: number,
    distToLitFire: number,
    holdingGuitar: boolean,
    rainIntensity = 0,
    weatherWindBoost = 0,
    isSheltered = false,
    nightFactor = 0,
    isActivelyPlayingGuitar = false,
    ambientSceneTarget = 1,
    engineOn = true
  ): void {
    this.ambientTime += dt;
    // 室內（客廳／車庫／商店／車廂／帳篷）目標 0，戶外目標 1。
    // 出門淡入約 2 秒、回室內淡出較快，避免開門瞬間海浪聲爆出來，
    // 也避免回客廳後還拖著戶外背景聲。背景開關本身不被場景改寫。
    this.ambientSceneTarget = clamp(ambientSceneTarget, 0, 1);
    const sceneTau = this.ambientSceneTarget > this.ambientSceneGain ? 0.65 : 0.28;
    this.ambientSceneGain +=
      (this.ambientSceneTarget - this.ambientSceneGain) * (1 - Math.exp(-Math.max(0, dt) / sceneTau));
    if (Math.abs(this.ambientSceneTarget - this.ambientSceneGain) < 0.001) {
      this.ambientSceneGain = this.ambientSceneTarget;
    }
    // 電視讓路以真實時間淡變（currentTvDuckGain），每幀在此刷新套用。
    this.lastDistToOcean = Math.max(0, distToOcean);

    // Smooth perceptual distance attenuation from shoreline (0m) -> upper beach (~20m) -> road (~35m) -> deep forest (~85m)
    const oceanProximity = 1.0 - smoothstep(4.0, 82.0, this.lastDistToOcean);
    this.lastOceanProximity = oceanProximity;

    // Advance dual overlapping organic wave voices
    const w1 = this.advanceWaveVoice(this.primaryWave, dt, 6.8, 10.6);
    const w2 = this.advanceWaveVoice(this.secondaryWave, dt, 9.5, 14.5);

    const swellEnergy = clamp(w1.swell * 0.72 + w2.swell * 0.45, 0, 1.3);
    const crashEnergy = clamp(w1.crash * 0.82 + w2.crash * 0.42, 0, 1.3);
    const foamEnergy = clamp(w1.foam * 0.85 + w2.foam * 0.38, 0, 1.25);

    this.lastWaveEnergy = crashEnergy;
    this.lastFoamEnergy = foamEnergy;

    // Organic coastal breeze gusts (incommensurate slow LFOs) + weather wind modifier
    const t = this.ambientTime;
    const gust =
      0.5 +
      0.26 * Math.sin(t * 0.23 + 0.4) +
      0.16 * Math.sin(t * 0.41 + 1.9) +
      0.08 * Math.cos(t * 0.11 - 0.7);
    const coastalBoost = 0.72 + oceanProximity * 0.42;
    const speedBreeze = isDriving ? Math.min(0.35, speedKmh / 90) : 0;
    const windIntensity = clamp(gust * coastalBoost + speedBreeze + weatherWindBoost * 0.55, 0.15, 1.45);
    this.lastWindIntensity = windIntensity;

    // Slightly softer cabin acoustics while driving or inside the campervan
    const cabinFactor = isDriving || isSheltered ? 0.76 : 1.0;

    // Compute target bus levels (tracked even before unlock for deterministic telemetry)
    // CarPlay 主題曲進度只由 html5 node 權威時鐘推進（播畢也在此換曲）；
    // 氛圍曲無歌詞，維持原 dt 累積與自動換曲。
    if (this.isThemeTrack()) this.refreshThemeClock();
    this.musicWatchdog();
    const trackMix = CampAudio.CARPLAY_MIX[this.carplayTrackIdx];
    const musicOn = this.carplayPlaying && !this.musicMuted;
    if (musicOn && !this.isThemeTrack()) {
      this.carplayElapsed += dt;
      if (this.carplayElapsed >= trackMix.duration) {
        if (this.carplayRepeat === 'single') {
          this.carplayElapsed = 0;
          this.applyTrackToBgm();
        } else {
          this.stepCarPlayTrack(1);
        }
      }
    }
    // 環境海浪／海風／雨聲都乘場景閘門；CarPlay 的 BGM、主題曲、
    // 電台與 Podcast 不走這裡，因此室內不會被場景誤關。
    const oceanGainTarget =
      ((0.03 + Math.pow(oceanProximity, 1.25) * 0.52) * cabinFactor +
        (musicOn ? trackMix.ocean * this.carplayVolume * 0.16 : 0)) *
      this.ambientSceneGain;
    const windGainTarget =
      (0.14 + windIntensity * 0.22) * (isDriving || isSheltered ? 0.8 : 1.0) *
      (musicOn ? trackMix.wind : 1) * this.ambientSceneGain;
    const rainGainTarget = Math.max(
      clamp(rainIntensity, 0, 1) * (isDriving || isSheltered ? 0.13 : 0.22),
      musicOn ? trackMix.rain * this.carplayVolume * 0.2 : 0
    ) * this.ambientSceneGain;
    this.lastOceanGain = oceanGainTarget;
    this.lastWindGain = windGainTarget;
    this.lastRainGain = rainGainTarget;

    // Campfire night guitar accompaniment + gentle vocal humming:
    // Active when holding/playing acoustic guitar at night (twilight/night) OR near a lit campfire
    const nearLitFire = distToLitFire < 14;
    const isNightish = nightFactor >= 0.35;
    const shouldPlayCampGuitar = isActivelyPlayingGuitar; // 拿起吉他就伴奏（2026-12-13 Mo：原來吉他聲不見了）
    this.campGuitarActive = shouldPlayCampGuitar;
    const targetGuitarLevel = shouldPlayCampGuitar ? (nearLitFire && isNightish ? 1.0 : isNightish || nearLitFire ? 0.9 : 0.78) : 0.0;
    const fadeSpeed = shouldPlayCampGuitar ? 0.85 : 0.72; // Smooth ~1.2s fade-in, ~1.4s fade-out
    this.campGuitarLevel += (targetGuitarLevel - this.campGuitarLevel) * Math.min(1, dt * fadeSpeed * 2.4);
    if (Math.abs(this.campGuitarLevel - targetGuitarLevel) < 0.002) {
      this.campGuitarLevel = targetGuitarLevel;
    }

    if (!this.started) return;

    // CarPlay 音量/模式是 BGM 與錄音海浪的總控制；彈吉他時只暫時壓低 BGM。
    const duck = this.campGuitarLevel > 0.08 ? 0.12 : holdingGuitar ? 0.3 : 1;
    this.applyCarPlayMusicVolumes(duck * cabinFactor);

    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // --- Procedural Layered Ocean Surf ---
    if (this.oceanBusGain && this.oceanDistanceFilter) {
      this.oceanBusGain.gain.setTargetAtTime(oceanGainTarget, now, 0.12);
      // Air & foliage absorb high frequencies as you move inland
      const distCutoff = (420 + Math.pow(oceanProximity, 1.15) * 4400) * (isDriving ? 0.72 : 1.0);
      this.oceanDistanceFilter.frequency.setTargetAtTime(distCutoff, now, 0.14);
    }

    if (this.swellFilter && this.swellGain) {
      const swellCut = 95 + swellEnergy * 135;
      const swellVol = 0.18 + swellEnergy * 0.28;
      this.swellFilter.frequency.setTargetAtTime(swellCut, now, 0.15);
      this.swellGain.gain.setTargetAtTime(swellVol, now, 0.15);
    }

    if (this.surfFilter && this.surfGain) {
      const surfCut = 260 + crashEnergy * 1120;
      const surfVol = 0.08 + crashEnergy * 0.42;
      this.surfFilter.frequency.setTargetAtTime(surfCut, now, 0.12);
      this.surfGain.gain.setTargetAtTime(surfVol, now, 0.12);
    }

    if (this.surfPanner) {
      const pan = Math.sin(t * 0.19) * 0.16 + this.primaryWave.panTarget * 0.55;
      this.surfPanner.pan.setTargetAtTime(clamp(pan, -0.45, 0.45), now, 0.35);
    }

    if (this.foamFilter && this.foamGain) {
      // Shoreline foam fizz is crisp right on the beach and fades quickly inland
      const foamProx = Math.pow(oceanProximity, 1.6);
      const foamCut = 1850 + foamEnergy * 1350;
      const foamVol = foamEnergy * foamProx * 0.22;
      this.foamFilter.frequency.setTargetAtTime(foamCut, now, 0.12);
      this.foamGain.gain.setTargetAtTime(foamVol, now, 0.12);
    }

    // --- Procedural Coastal Wind & Sea Breeze ---
    if (this.windBusGain && this.windLowFilter && this.windLowGain && this.windAiryFilter && this.windAiryGain) {
      this.windBusGain.gain.setTargetAtTime(windGainTarget, now, 0.18);

      // Beach wind is slightly brighter & breezier; inland pine forest breeze is warmer & softer
      const lowFreq = 210 + windIntensity * 195 + oceanProximity * 75;
      const airyFreq = 760 + windIntensity * 540 + oceanProximity * 260;

      this.windLowFilter.frequency.setTargetAtTime(lowFreq, now, 0.2);
      this.windLowGain.gain.setTargetAtTime(0.24 + windIntensity * 0.26, now, 0.2);

      this.windAiryFilter.frequency.setTargetAtTime(airyFreq, now, 0.2);
      this.windAiryGain.gain.setTargetAtTime(0.04 + Math.pow(windIntensity, 1.4) * 0.11, now, 0.2);

      if (this.windPanner) {
        const windPan = Math.sin(t * 0.14 + 0.8) * 0.28;
        this.windPanner.pan.setTargetAtTime(windPan, now, 0.4);
      }
    }

    // --- Procedural Gentle Rain Ambience ---
    if (this.rainBusGain && this.rainFilter) {
      this.rainBusGain.gain.setTargetAtTime(rainGainTarget, now, 0.25);
      // Warm muffled patter on roof when inside campervan, crisp airy droplets outside
      const rainCut = isDriving || isSheltered ? 1350 : 3400 + rainIntensity * 900;
      this.rainFilter.frequency.setTargetAtTime(rainCut, now, 0.25);
    }

    // Engine hum
    if (this.engineGain && this.engineOsc1 && this.engineOsc2) {
      const targetVol = !engineOn ? 0.0 : isDriving ? 0.065 + Math.min(1, speedKmh / 45) * 0.085 : 0.035; // 怠速聲
      const baseFreq = 44 + Math.min(1, speedKmh / 50) * 58;
      this.engineGain.gain.setTargetAtTime(targetVol, now, 0.08);
      this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.08);
      this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.08);
    }

    // Campfire crackle proximity
    if (this.fireGain) {
      const fireProx = distToLitFire < 18 ? Math.pow(1 - distToLitFire / 18, 1.7) : 0;
      const trackFire = this.carplayPlaying && !this.musicMuted ? CampAudio.CARPLAY_MIX[this.carplayTrackIdx].fire * this.carplayVolume * 0.16 : 0;
      this.fireGain.gain.setTargetAtTime(Math.max(fireProx * 0.14, trackFire), now, 0.1);
      if (fireProx > 0.08 || trackFire > 0.02) {
        this.crackleTimer -= dt;
        if (this.crackleTimer <= 0) {
          this.crackleTimer = 0.12 + Math.random() * 0.32;
          this.playFirePop(Math.max(fireProx, trackFire * 4));
        }
      }
    }

    // --- Campfire Night Acoustic Guitar Accompaniment & Relaxed Vocal Humming ---
    if (this.campGuitarBusGain) {
      this.campGuitarBusGain.gain.setTargetAtTime(this.campGuitarLevel * 0.92, now, 0.22);
    }
    // 森林鳥鳴曲目：程序化啁啾聲，隨機間隔與音高
    if (musicOn && trackMix.birds > 0 && this.ctx) {
      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        this.birdTimer = 0.35 + Math.random() * 1.4;
        this.playBirdChirp(this.carplayVolume);
      }
    }
    if (this.campGuitarLevel > 0.04) {
      this.stepCampfireGuitarAndHum(dt);
    } else {
      // Reset gently so next campfire session starts cleanly on beat 1
      this.campGuitarStepTimer = 0.05;
      this.campGuitarStep = 0;
      this.campHumTimer = 0.75;
    }
  }

  /**
   * Advances the cozy folk fingerpicking guitar accompaniment + soft human vocal humming
   * when playing guitar by the campfire or under the night sky.
   */
  private playBirdChirp(volume: number): void {
    if (!this.ctx) return;
    const out = this.getOutputBus();
    if (!out) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const base = 2300 + Math.random() * 1100;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * 0.3), now + 0.07);
    osc.frequency.exponentialRampToValueAtTime(base * 0.9, now + 0.16);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.05 * volume, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    let node: AudioNode = gain;
    if (this.ctx.createStereoPanner) {
      const pan = this.ctx.createStereoPanner();
      pan.pan.value = Math.random() * 1.2 - 0.6;
      gain.connect(pan);
      node = pan;
    }
    osc.connect(gain);
    node.connect(out);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  private stepCampfireGuitarAndHum(dt: number): void {
    if (!this.ctx || !this.campGuitarBusGain || this.muted) return;

    // 4-bar cozy campfire folk progression: C -> G -> Am -> F (8 eighth-notes per bar, ~76 BPM -> 0.39s per 8th)
    const progression: number[][] = [
      [130.81, 196.0, 261.63, 329.63, 392.0], // C (C3, G3, C4, E4, G4)
      [98.0, 146.83, 196.0, 246.94, 392.0],   // G (G2, D3, G3, B3, G4)
      [110.0, 164.81, 220.0, 261.63, 329.63], // Am (A2, E3, A3, C4, E4)
      [87.31, 130.81, 174.61, 220.0, 261.63], // F (F2, C3, F3, A3, C4)
    ];

    // Warm Travis-style fingerpicking pattern over 8 eighth-notes per bar
    // Index into chord array (0 = bass root, 1..4 = upper strings)
    const pickPattern = [0, 2, 3, 1, 4, 2, 3, 2];

    this.campGuitarStepTimer -= dt;
    if (this.campGuitarStepTimer <= 0) {
      this.campGuitarStepTimer = 0.39;
      const bar = Math.floor(this.campGuitarStep / 8) % progression.length;
      const beat = this.campGuitarStep % 8;
      const chord = progression[bar];
      const strIdx = pickPattern[beat];
      const freq = chord[strIdx % chord.length];

      // Pluck main fingerpicked string
      const accent = beat === 0 ? 1.15 : beat === 4 ? 0.92 : 0.72;
      this.playWarmPluck(freq, accent * 0.095, beat === 0 ? 1.9 : 1.35, (strIdx - 2) * 0.08);

      // Gentle brush chord on beat 4 for cozy folk swing
      if (beat === 4) {
        this.playWarmPluck(chord[1], 0.052, 1.25, -0.05, 0.018);
        this.playWarmPluck(chord[3], 0.048, 1.15, 0.06, 0.036);
      }

      this.campGuitarStep = (this.campGuitarStep + 1) % 32;
    }

    // Relaxed lyrical vocal humming ("hmm~ mmm~") floating warmly over the C-G-Am-F progression
    // Each entry: [freqHz (0 = breath rest), durationSec]
    const humMelody: [number, number][] = [
      [329.63, 1.15], // E4
      [392.0, 0.78],  // G4
      [329.63, 1.15], // E4
      [0, 0.55],      // gentle breath
      [293.66, 0.85], // D4
      [329.63, 0.78], // E4
      [293.66, 1.35], // D4
      [0, 0.75],      // breath
      [261.63, 1.10], // C4
      [329.63, 0.78], // E4
      [392.0, 1.15],  // G4
      [329.63, 0.78], // E4
      [293.66, 0.78], // D4
      [261.63, 1.55], // C4
      [0, 1.10],      // peaceful pause by the fire
    ];

    this.campHumTimer -= dt;
    if (this.campHumTimer <= 0) {
      const [freq, dur] = humMelody[this.campHumNoteIdx % humMelody.length];
      this.campHumNoteIdx = (this.campHumNoteIdx + 1) % humMelody.length;
      this.campHumTimer = dur;
      if (freq > 0) {
        this.playSoftVocalHum(freq, dur * 0.94);
      }
    }
  }

  private playWarmPluck(
    freq: number,
    volume: number,
    decaySec: number,
    pan = 0,
    delayOffset = 0
  ): void {
    if (!this.ctx || !this.campGuitarBusGain) return;
    const t0 = this.ctx.currentTime + delayOffset;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(freq, t0);
    osc2.frequency.setValueAtTime(freq * 2.0, t0);

    const mix2 = this.ctx.createGain();
    mix2.gain.value = 0.28;

    const bodyFilter = this.ctx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.setValueAtTime(1950, t0);
    bodyFilter.frequency.exponentialRampToValueAtTime(480, t0 + decaySec * 0.75);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(volume, t0 + 0.014);
    env.gain.exponentialRampToValueAtTime(volume * 0.28, t0 + decaySec * 0.35);
    env.gain.exponentialRampToValueAtTime(0.0004, t0 + decaySec);

    osc1.connect(bodyFilter);
    osc2.connect(mix2);
    mix2.connect(bodyFilter);
    bodyFilter.connect(env);

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -0.35, 0.35);
      env.connect(panner);
      panner.connect(this.campGuitarBusGain);
    } else {
      env.connect(this.campGuitarBusGain);
    }

    osc1.start(t0);
    osc2.start(t0);
    osc1.stop(t0 + decaySec + 0.05);
    osc2.stop(t0 + decaySec + 0.05);
  }

  /**
   * Warm closed-lip human vocal humming ("mmm~" / "hmm~") synthesized via dual vocal formants
   * with natural gentle vibrato, subtle pitch scoop-in, and soft breathiness.
   */
  private playSoftVocalHum(freq: number, durationSec: number): void {
    if (!this.ctx || !this.campGuitarBusGain) return;
    const t0 = this.ctx.currentTime;

    // Vocal cord source (warm sawtooth + gentle sub-octave sine warmth)
    const voiceOsc = this.ctx.createOscillator();
    voiceOsc.type = 'sawtooth';
    // Subtle natural vocal pitch scoop into the note
    voiceOsc.frequency.setValueAtTime(freq * 0.988, t0);
    voiceOsc.frequency.exponentialRampToValueAtTime(freq, t0 + 0.14);

    // Gentle human vibrato (~4.8 Hz, ±5 cents)
    const vibOsc = this.ctx.createOscillator();
    const vibGain = this.ctx.createGain();
    vibOsc.type = 'sine';
    vibOsc.frequency.value = 4.7 + Math.random() * 0.4;
    vibGain.gain.setValueAtTime(0, t0);
    vibGain.gain.linearRampToValueAtTime(freq * 0.0055, t0 + 0.32);
    vibOsc.connect(vibGain);
    vibGain.connect(voiceOsc.frequency);

    // Formant 1: Closed-lip "mmm" chest/nasal resonance (~310 Hz)
    const f1 = this.ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.value = 315;
    f1.Q.value = 2.6;

    // Formant 2: Soft warm nasal overtone (~960 Hz)
    const f2 = this.ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.value = 960;
    f2.Q.value = 3.8;

    const f1Gain = this.ctx.createGain();
    f1Gain.gain.value = 0.85;
    const f2Gain = this.ctx.createGain();
    f2Gain.gain.value = 0.28;

    // Gentle silk lowpass to keep humming mellow and never harsh
    const mellowLp = this.ctx.createBiquadFilter();
    mellowLp.type = 'lowpass';
    mellowLp.frequency.value = 1280;

    // Smooth expressive vocal envelope
    const env = this.ctx.createGain();
    const peak = 0.125;
    const atk = Math.min(0.24, durationSec * 0.32);
    const rel = Math.min(0.32, durationSec * 0.38);
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + atk);
    env.gain.setValueAtTime(peak * 0.88, Math.max(t0 + atk + 0.02, t0 + durationSec - rel));
    env.gain.exponentialRampToValueAtTime(0.0004, t0 + durationSec);

    voiceOsc.connect(f1);
    voiceOsc.connect(f2);
    f1.connect(f1Gain);
    f2.connect(f2Gain);
    f1Gain.connect(mellowLp);
    f2Gain.connect(mellowLp);
    mellowLp.connect(env);
    env.connect(this.campGuitarBusGain);

    voiceOsc.start(t0);
    vibOsc.start(t0);
    voiceOsc.stop(t0 + durationSec + 0.06);
    vibOsc.stop(t0 + durationSec + 0.06);
  }

  private playFirePop(intensity: number): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1800 + Math.random() * 2200;

    const gain = this.ctx.createGain();
    const vol = (0.04 + Math.random() * 0.08) * intensity;
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(now, Math.random() * 1.5, 0.04);
  }

  public updateFootsteps(dt: number, moving: boolean, sprinting: boolean, surface: SurfaceType): void {
    if (!moving) {
      this.stepTimer = 0.08;
      return;
    }
    this.stepTimer -= dt;
    if (this.stepTimer <= 0) {
      this.stepTimer = sprinting ? 0.34 : 0.48;
      this.playFootstep(surface);
    }
  }

  public playFootstep(surface: SurfaceType): void {
    this.footstepCount++;
    const out = this.getOutputBus();
    if (!this.ctx || !out || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = surface === 'sand' ? 920 + Math.random() * 240 : 480 + Math.random() * 160;
    filter.Q.value = surface === 'sand' ? 0.9 : 1.5;

    const gain = this.ctx.createGain();
    const peak = surface === 'sand' ? 0.14 : 0.10;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (surface === 'sand' ? 0.13 : 0.09));

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(now, Math.random() * 1.2, 0.16);
  }

  public playPickup(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(310, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.11);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playPlaceGear(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.14);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playDoor(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.12);
    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playIgniteFire(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(350, now);
    filter.frequency.exponentialRampToValueAtTime(1600, now + 0.15);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.65);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(now, 0, 0.72);
  }

  public strumGuitar(chordIndex?: number): GuitarChord {
    const idx =
      chordIndex !== undefined
        ? ((chordIndex % GUITAR_CHORDS.length) + GUITAR_CHORDS.length) % GUITAR_CHORDS.length
        : this.lastChordIdx;
    this.lastChordIdx = (idx + 1) % GUITAR_CHORDS.length;
    const chord = GUITAR_CHORDS[idx];

    this.unlock();
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
    const out = this.getOutputBus();
    if (!this.ctx || !out || this.muted) return chord;
    const baseTime = this.ctx.currentTime;

    chord.freqs.forEach((freq, i) => {
      if (!this.ctx) return;
      const t0 = baseTime + i * 0.032;

      // Rich acoustic guitar pluck: fundamental + warm 2nd/3rd harmonics through wooden body lowpass
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      osc1.type = 'triangle';
      osc2.type = 'sawtooth';
      osc1.frequency.setValueAtTime(freq, t0);
      osc2.frequency.setValueAtTime(freq * 2.0, t0);

      const mix2 = this.ctx.createGain();
      mix2.gain.value = 0.24;

      const bodyFilter = this.ctx.createBiquadFilter();
      bodyFilter.type = 'lowpass';
      bodyFilter.frequency.setValueAtTime(2400, t0);
      bodyFilter.frequency.exponentialRampToValueAtTime(560, t0 + 1.35);

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(0.2, t0 + 0.012);
      env.gain.exponentialRampToValueAtTime(0.025, t0 + 0.45);
      env.gain.exponentialRampToValueAtTime(0.0005, t0 + 2.1);

      osc1.connect(bodyFilter);
      osc2.connect(mix2);
      mix2.connect(bodyFilter);
      bodyFilter.connect(env);
      env.connect(out);

      osc1.start(t0);
      osc2.start(t0);
      osc1.stop(t0 + 2.15);
      osc2.stop(t0 + 2.15);
    });

    return chord;
  }

  private avMelodyTimer = 0;
  private avMelodyStep = 0;
  private readonly avNotes = [261.63, 329.63, 392.0, 493.88, 440.0, 392.0, 329.63, 293.66];
  private faucetDropTimer = 0;
  private bikeTickTimer = 0;

  public playSwitchClick(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1150, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.025);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  /** 商店門口歡迎門鈴：叮咚兩聲（2026-12-15 Mo：靠近門口「歡迎光臨」）。 */
  public playWelcomeChime(): void {
    this.unlock();
    const out = this.effectGain || this.ctx?.destination;
    if (!this.ctx || !out) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    this.welcomeChimeCount++;
    const now = this.ctx.currentTime;
    [1318.5, 987.8].forEach((freq, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.22);
      gain.gain.setValueAtTime(0.0001, now + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.24, now + i * 0.22 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0005, now + i * 0.22 + 0.55);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now + i * 0.22);
      osc.stop(now + i * 0.22 + 0.6);
    });
  }

  /** 方向燈繼電器「答」一聲：閃爍每跳一下輕響一次，音量比開關聲再小一點，不刺耳。 */
  public playTurnTick(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.02);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.032);
  }

  public playBikeBell(): void {
    this.bikeBellCount++;
    const out = this.getOutputBus();
    if (!this.ctx || !out || this.muted) return;
    const now = this.ctx.currentTime;
    // Bright brass double-harmonic bicycle bell ring
    [1980, 3960].forEach((freq, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(i === 0 ? 0.14 : 0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.72);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.75);
    });
  }

  public playBikeRackSound(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.09);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public updateCabinAndBikeAudio(
    dt: number,
    avOn: boolean,
    faucetOn: boolean,
    distToVan: number,
    isBiking: boolean,
    bikeSpeedKmh: number
  ): void {
    const out = this.getOutputBus();
    if (!this.started || !this.ctx || !out || this.muted) return;

    const vanProx = Math.max(0, 1 - distToVan / 11);

    // Cozy warm lo-fi Rhodes melody when cabin AV TV/stereo is turned ON
    if (avOn && vanProx > 0.05) {
      this.avMelodyTimer -= dt;
      if (this.avMelodyTimer <= 0) {
        this.avMelodyTimer = 0.56;
        const freq = this.avNotes[this.avMelodyStep % this.avNotes.length];
        this.avMelodyStep++;
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.065 * vanProx, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.52);
        osc.connect(gain);
        gain.connect(out);
        osc.start(now);
        osc.stop(now + 0.55);
      }
    }

    // Gentle faucet trickle when kitchenette water tap is ON
    if (faucetOn && vanProx > 0.1 && this.noiseBuffer) {
      this.faucetDropTimer -= dt;
      if (this.faucetDropTimer <= 0) {
        this.faucetDropTimer = 0.14;
        const now = this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1400 + Math.random() * 500;
        filter.Q.value = 2.2;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.035 * vanProx, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(out);
        src.start(now, Math.random() * 1.4, 0.15);
      }
    }

    // Subtle mountain bike tire & freehub click while cruising
    if (isBiking && bikeSpeedKmh > 3 && this.noiseBuffer) {
      this.bikeTickTimer -= dt;
      const interval = Math.max(0.06, 0.24 - bikeSpeedKmh * 0.0045);
      if (this.bikeTickTimer <= 0) {
        this.bikeTickTimer = interval;
        const now = this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1800 + bikeSpeedKmh * 22;
        filter.Q.value = 3.0;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.025, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(out);
        src.start(now, Math.random() * 1.5, 0.04);
      }
    }
  }

  public playAwningSound(extending: boolean): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Soft canvas unfurl whoosh + mechanical rail glide
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(extending ? 420 : 680, now);
    filter.frequency.linearRampToValueAtTime(extending ? 760 : 380, now + 0.45);
    filter.Q.value = 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(now, 0.2, 0.55);

    // Metallic latch click at end
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(extending ? 520 : 390, now + 0.36);
    osc.frequency.exponentialRampToValueAtTime(extending ? 740 : 240, now + 0.44);
    og.gain.setValueAtTime(0.001, now + 0.35);
    og.gain.linearRampToValueAtTime(0.11, now + 0.37);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    osc.connect(og);
    og.connect(out);
    osc.start(now + 0.35);
    osc.stop(now + 0.48);
  }

  public playStoveToggle(on: boolean): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Piezo igniter click
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(on ? 1400 : 880, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.04);
    og.gain.setValueAtTime(0.08, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    osc.connect(og);
    og.connect(out);
    osc.start(now);
    osc.stop(now + 0.05);

    if (on) {
      // Soft gas flame whoosh
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 520;
      filter.Q.value = 0.8;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now + 0.03);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.09);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      src.start(now + 0.03, 0.3, 0.38);
    }
  }

  public playCoffeeBrew(): void {
    const out = this.getOutputBus();
    if (!this.ctx || !out || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Gentle hot-water pour trickle into V60 dripper
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1150, now);
    filter.frequency.linearRampToValueAtTime(1650, now + 0.65);
    filter.Q.value = 2.6;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(now, 0.5, 0.75);

    // Warm ceramic mug chime
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now + 0.52);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.74);
    og.gain.setValueAtTime(0.001, now + 0.51);
    og.gain.linearRampToValueAtTime(0.08, now + 0.54);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
    osc.connect(og);
    og.connect(out);
    osc.start(now + 0.51);
    osc.stop(now + 0.80);
  }
}
