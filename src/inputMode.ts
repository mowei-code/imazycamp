import { loadLocalSafe, saveLocalSafe } from './platform';

/**
 * 自動辨識電腦 / iPad 觸控操作。
 *
 * 設計重點：
 * - 開啟就自動判斷，不用手動按任何切換鈕；手動切換藏在暫停選單裡當備用，
 *   主畫面保持簡潔。
 * - 判斷不只看螢幕寬度，而是多個訊號依優先順序決定（見 detectInitialInputMode）。
 * - 動態切換：摸到觸控就切觸控、按到鍵盤或用滑鼠就切回電腦，不會切換後卡住。
 * - 手動切換會記住選擇（localStorage，沙盒環境退回記憶體），但只要出現
 *   另一種輸入裝置的真實操作，就會清掉手動選擇、回到自動辨識。
 */

export type InputMode = 'touch' | 'desktop';
export type InputModeSource = 'auto' | 'manual';

const MANUAL_OVERRIDE_KEY = 'fcm:input-mode';

function isIPad(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/iPad/.test(ua)) return true;
  // iPadOS 13+ 把 user agent 報成 Mac，但 platform 仍是 MacIntel 且有觸控點
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 0;
}

function matchMediaMatches(query: string): boolean {
  try {
    return window.matchMedia?.(query).matches ?? false;
  } catch {
    return false;
  }
}

/**
 * 開啟時的自動判斷，優先順序：
 * 1. iPad 特徵（UA 有 iPad，或 MacIntel + 有觸控點的 iPadOS）→ 觸控
 * 2. 主要指標是粗指標（pointer: coarse，如手指）→ 觸控
 * 3. 主要指標是細指標（pointer: fine，如滑鼠）→ 電腦
 *    （觸控筆電同時有細指標與觸控點時，先當電腦用，摸一下螢幕會再自動切過去）
 * 4. 沒有細指標，但有任何觸控能力（觸控點 / ontouchstart / 任一粗指標）→ 觸控
 * 5. 都沒有 → 電腦
 */
export function detectInitialInputMode(): InputMode {
  if (typeof window === 'undefined') return 'desktop';
  if (isIPad()) return 'touch';
  if (matchMediaMatches('(pointer: coarse)')) return 'touch';
  if (matchMediaMatches('(pointer: fine)')) return 'desktop';
  const maxTouch = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints ?? 0) : 0;
  const hasTouchStart = 'ontouchstart' in window;
  const anyCoarse = matchMediaMatches('(any-pointer: coarse)');
  if (maxTouch > 0 || hasTouchStart || anyCoarse) return 'touch';
  return 'desktop';
}

export type InputModeChangeHandler = (mode: InputMode, source: InputModeSource) => void;

export class InputModeManager {
  private mode: InputMode;
  private source: InputModeSource;
  private onChange: InputModeChangeHandler;
  private attached = false;
  private lastTouchAt = 0;
  private lastSwitchAt = 0;

  constructor(onChange: InputModeChangeHandler) {
    this.onChange = onChange;
    const saved = loadLocalSafe(MANUAL_OVERRIDE_KEY);
    if (saved === 'touch' || saved === 'desktop') {
      this.mode = saved;
      this.source = 'manual';
    } else {
      this.mode = detectInitialInputMode();
      this.source = 'auto';
    }
  }

  public getMode(): InputMode {
    return this.mode;
  }

  public getSource(): InputModeSource {
    return this.source;
  }

  public isTouch(): boolean {
    return this.mode === 'touch';
  }

  /** 手動切換（右上角按鈕），選擇會被記住，直到另一種輸入裝置操作後才回到自動。 */
  public toggleManual(): InputMode {
    const next: InputMode = this.mode === 'touch' ? 'desktop' : 'touch';
    this.setMode(next, 'manual');
    return next;
  }

  /** 手動指定模式（保留給 window.game 的相容介面）。 */
  public setManual(mode: InputMode): void {
    this.setMode(mode, 'manual');
  }

  public setMode(mode: InputMode, source: InputModeSource): void {
    if (mode === this.mode && source === this.source) return;
    this.mode = mode;
    this.source = source;
    this.lastSwitchAt = performance.now();
    if (source === 'manual') {
      saveLocalSafe(MANUAL_OVERRIDE_KEY, mode);
    }
    this.onChange(mode, source);
  }

  /**
   * 真實輸入的訊號：觸控、鍵盤、滑鼠。
   * 模式不同就切過去並回到自動；模式相同就什麼都不做，不會閃爍。
   */
  public noteInput(kind: 'touch' | 'keyboard' | 'mouse'): void {
    if (kind === 'touch') {
      this.lastTouchAt = performance.now();
    }
    const want: InputMode = kind === 'touch' ? 'touch' : 'desktop';
    if (want === this.mode) return;
    // 手動選擇只在出現另一種裝置的真實操作時才解除
    if (this.source === 'manual') {
      saveLocalSafe(MANUAL_OVERRIDE_KEY, '');
    }
    this.setMode(want, 'auto');
  }

  public attach(): void {
    if (this.attached || typeof window === 'undefined') return;
    this.attached = true;

    // capture 階段接，避免觸控按鈕 stopPropagation 後收不到
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch' || e.pointerType === 'pen') {
          this.noteInput('touch');
        } else if (e.pointerType === 'mouse') {
          this.noteInput('mouse');
        }
      },
      { capture: true, passive: true }
    );
    // 不支援 Pointer Events 的舊瀏覽器備援
    window.addEventListener(
      'touchstart',
      () => this.noteInput('touch'),
      { capture: true, passive: true }
    );
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.noteInput('keyboard');
    });

    // 滑鼠移動切回電腦模式：只認真的有位移的移動事件，且忽略觸控後
    // 1 秒內 iOS 可能合成的滑鼠事件，避免點一下螢幕就被誤切回電腦。
    window.addEventListener('mousemove', (e) => {
      if (this.mode !== 'touch') return;
      if (Math.abs(e.movementX) + Math.abs(e.movementY) === 0) return;
      if (performance.now() - this.lastTouchAt < 1000) return;
      if (performance.now() - this.lastSwitchAt < 800) return;
      this.noteInput('mouse');
    });
  }
}
