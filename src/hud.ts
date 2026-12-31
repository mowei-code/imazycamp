import type { GameState, GearType, TentStyle } from './types';
import { GUITAR_CHORDS } from './audio';
import { TENT_STYLE_LABELS, TENT_STYLE_ORDER } from './camping';
import { JOURNEY_ITEMS } from './journey';

/**
 * 每幀 DOM 寫入快取（2026-12-16 效能優化）：hud.update 每幀呼叫，
 * 直接寫 textContent 即使值相同也會觸發 DOM mutation/版面計算，
 * 本機掉幀時連選單點擊都受影響。值沒變就不寫。
 */
function setText(el: HTMLElement | null | undefined, text: string): void {
  if (el && el.textContent !== text) el.textContent = text;
}

export interface HudCallbacks {
  onStart: () => void;
  onReturnToMenu: () => void;
  onResumeGame: () => void;
  onOpenPauseMenu: () => void;
  onOpenHelpFromPause: () => void;
  onToggleCamera: () => void;
  onCycleTime: () => void;
  onToggleDayNight: () => void;
  onCycleWeather: () => void;
  onToggleFog: () => boolean;
  onToggleRain: () => void;
  onToggleAudio: () => boolean;
  onToggleCarPlayAudio: () => boolean;
  onToggleTouchMode: () => void;
  onSelectGear: (gear: GearType) => void;
  onSelectTentStyle: (style: TentStyle) => void;
  onStrumChord: (idx: number) => void;
  onPromptAction: () => void;
  onToggleCabinLight: () => void;
  onOpenLightPanel: () => void;
  onToggleHeadlights: () => void;
  onSignalLeft: () => void;
  onSignalRight: () => void;
  onSignalHazard: () => void;
  onBrakeTest: () => void;
  onToggleCabinAV: () => void;
  onToggleCabinFaucet: () => void;
  onEnterDriverSeat: () => void;
  onExitCabin: () => void;
  onToggleTentLight: () => void;
  onToggleTentPad: () => void;
  onExitTent: () => void;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onStartMoveItem: () => void;
  onConfirmMoveItem: () => void;
  onCancelMoveItem: () => void;
  onDeleteItem: () => void;
  onDeselectItem: () => void;
  onInteractSelectedItem: () => void;
  onConfirmPlaceGear: () => void;
  onCancelPlaceGear: () => void;
  onOpenAlbum: () => void;
}

/**
 * 流動選單（資訊選單／按鈕選單）：
 * 內容以約 12px/秒緩慢地從右往左流，走到盡頭停 1.2 秒，再慢慢流回來，
 * 完整一趟約 40–60 秒。手指碰到、滑鼠移上去、按鈕取得焦點時立刻停住，
 * 放開 2.5 秒後再慢慢繼續流；手指在選單空白處橫拖可以自己捲動，
 * 拖超過 6px 就不算點按，攔下這次 click，避免流動造成誤觸。
 *
 * 為什麼是來回漂移、不是無限循環複製：資訊晶片和功能按鈕都有唯一的 id，
 * 內容會即時更新（時間、電池、白天／夜晚標籤），複製一份會讓另一份
 * 點不到、資訊也不同步；來回漂移只有一份內容，永遠正確、永遠點得到。
 */
class FlowRail {
  private viewport: HTMLElement;
  // 真正會捲動的是裡面的 .rail-track（overflow-x: auto），viewport 只是裁切視窗。
  private scrollEl: HTMLElement;
  private speed = 12; // px/秒：看得清楚、點得準的速度
  private resumeDelay = 2500; // 放開後多久再繼續流（毫秒）
  private dwellMs = 1200; // 走到盡頭停多久（毫秒）
  private direction = 1; // 1 = 向左流，-1 = 流回來
  private held = false;
  private resumeTimer: number | null = null;
  private dwellUntil = 0;
  private collapsed = false;
  private suppressClick = false;
  private dragPointerId: number | null = null;
  private dragStartX = 0;
  private dragStartScroll = 0;
  private dragMoved = false;

  constructor(viewport: HTMLElement) {
    this.viewport = viewport;
    this.scrollEl = (viewport.querySelector('.rail-track') as HTMLElement | null) ?? viewport;
    viewport.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    viewport.addEventListener('pointermove', (e) => this.onPointerMove(e));
    viewport.addEventListener('pointerup', (e) => this.onPointerUp(e));
    viewport.addEventListener('pointercancel', () => this.onPointerCancel());
    viewport.addEventListener('mouseenter', () => this.hold());
    viewport.addEventListener('mouseleave', () => this.release());
    viewport.addEventListener('focusin', () => this.hold());
    viewport.addEventListener('focusout', () => this.release());
    viewport.addEventListener(
      'click',
      (e) => {
        if (this.suppressClick) {
          e.preventDefault();
          e.stopPropagation();
          this.suppressClick = false;
        }
      },
      true,
    );
    const loop = () => {
      this.tick();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** 選單收起來時停流、打開時從頭開始流，避免停在奇怪的位置。 */
  public setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    if (!collapsed) {
      this.scrollEl.scrollLeft = 0;
      this.direction = 1;
    }
  }

  private hold(): void {
    this.held = true;
    if (this.resumeTimer !== null) {
      window.clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
    }
  }

  private release(): void {
    if (this.resumeTimer !== null) window.clearTimeout(this.resumeTimer);
    this.resumeTimer = window.setTimeout(() => {
      this.held = false;
      this.resumeTimer = null;
    }, this.resumeDelay);
  }

  private onPointerDown(e: PointerEvent): void {
    this.hold();
    this.dragPointerId = e.pointerId;
    this.dragStartX = e.clientX;
    this.dragStartScroll = this.scrollEl.scrollLeft;
    this.dragMoved = false;
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.dragPointerId !== e.pointerId) return;
    const dx = e.clientX - this.dragStartX;
    if (Math.abs(dx) > 6) this.dragMoved = true;
    if (this.dragMoved) {
      this.scrollEl.scrollLeft = this.dragStartScroll - dx;
    }
  }

  private onPointerUp(e: PointerEvent): void {
    if (this.dragPointerId !== e.pointerId) return;
    this.dragPointerId = null;
    if (this.dragMoved) this.suppressClick = true;
    this.release();
  }

  private onPointerCancel(): void {
    this.dragPointerId = null;
    this.release();
  }

  private tick(): void {
    if (this.collapsed || this.held) return;
    const now = performance.now();
    if (now < this.dwellUntil) return;
    const vp = this.scrollEl;
    const max = vp.scrollWidth - vp.clientWidth;
    if (max <= 0) return; // 內容放得下，不用流
    const step = this.speed / 60; // 每幀約 1/60 秒
    let next = vp.scrollLeft + step * this.direction;
    if (next >= max) {
      next = max;
      this.direction = -1;
      this.dwellUntil = now + this.dwellMs;
    } else if (next <= 0) {
      next = 0;
      this.direction = 1;
      this.dwellUntil = now + this.dwellMs;
    }
    vp.scrollLeft = next;
  }
}

export class CampHUD {
  private titleEl: HTMLElement;
  private uiRootEl: HTMLElement;
  private reticleEl: HTMLElement;
  private promptEl: HTMLElement;
  private toastEl: HTMLElement;
  private locationEl: HTMLElement;
  private modeEl: HTMLElement;
  private woodEl: HTMLElement;
  private solarEl: HTMLElement | null;
  private checklistEl: HTMLElement;
  private btnCamEl: HTMLButtonElement;
  private btnDayNightEl: HTMLButtonElement | null;
  private btnRainEl: HTMLButtonElement | null;
  private btnTimeEl: HTMLButtonElement;
  private btnWeatherEl: HTMLButtonElement | null;
  private btnFogEl: HTMLButtonElement | null;
  private btnMenuEl: HTMLButtonElement | null;
  private pauseMenuEl: HTMLElement | null;
  private pauseOpen = false;
  private btnPauseEl: HTMLButtonElement | null;
  private btnPauseTouchEl: HTMLButtonElement | null;
  private btnPauseAudioEl: HTMLButtonElement | null;
  private btnPauseCarPlayAudioEl: HTMLButtonElement | null;
  private btnCarPlayAudioEl: HTMLButtonElement | null;
  private lastAmbientMuted = false;
  private lastMusicMuted = false;
  // HUD 整理：流動選單（資訊／按鈕）、各區塊開關、一鍵隱藏
  private infoRail: FlowRail | null = null;
  private buttonRail: FlowRail | null = null;
  private btnHideAllEl: HTMLButtonElement | null = null;
  // 右緣 △：上面資訊＋按鈕列一起開關（Mo 指定，全部裝置；左上角小開關已拿掉）
  private btnToggleTopEl: HTMLButtonElement | null = null;
  private topCollapsed = false;
  // 手機窄直向：資訊／按鈕選單預設收起（Mo 確認），使用者自己點過就尊重他的選擇，
  // 模式切換（駕駛／徒步／車廂）不會讓展開狀態亂跳；每次進遊戲才回到手機預設。
  private phonePortraitMql: MediaQueryList | null = null;
  private railUserChosen = false;
  private btnToggleBottomEl: HTMLButtonElement | null = null;
  private hudHidden = false;
  private lastJourneyStage: GameState['journeyStage'] = 'none';
  private lastMode: GameState['mode'] = 'walking';
  private inputMode: 'touch' | 'desktop' = 'desktop';
  private inputSource: 'auto' | 'manual' = 'auto';
  private btnAudioEl: HTMLButtonElement;
  private btnHelpEl: HTMLButtonElement | null;
  // 露營訊息顯示列（只顯示、不可以點）：氛圍圖示＋跑馬燈，文字由 update() 即時更新。
  // 它不是按鈕，和右上那排「功能按鈕」是完全不一樣的東西。
  private tickerIconEl: HTMLElement | null;
  private tickerTimeEl: HTMLElement | null;
  private tickerTrackEl: HTMLElement | null;
  private lastTickerText = '';
  private helpModalEl: HTMLElement | null;
  private helpFooterHintEl: HTMLElement | null;
  private helpOpen = false;
  private campEditBarEl: HTMLElement | null;
  private tentStyleBarEl: HTMLElement | null;
  private bottomBarEl: HTMLElement;
  private gearScrollHintEl: HTMLElement | null;
  private gearScrollPrevEl: HTMLButtonElement | null;
  private gearScrollNextEl: HTMLButtonElement | null;
  // 底部器具欄手動拖曳捲動的狀態（見 bindGearBarScroll）。
  private gearDragPointerId: number | null = null;
  private gearDragStartX = 0;
  private gearDragStartScroll = 0;
  private gearDragMoved = false;
  private gearSuppressClick = false;
  private gearScrollHintActive = false;

  private toastTimer: number | null = null;
  private lastBottomKey = '';
  private checklistTaskEls: Map<string, HTMLElement> | null = null;
  private lastEditBarKey = '';
  private lastSelectedGear: GearType = 'none';
  private lastTentStyle: TentStyle = 'aframe';
  private callbacks: HudCallbacks;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;

    this.titleEl = document.getElementById('title-screen')!;
    this.bindTitleMailibao();
    this.uiRootEl = document.getElementById('ui-root')!;
    this.reticleEl = document.getElementById('reticle')!;
    this.promptEl = document.getElementById('prompt-banner')!;
    this.toastEl = document.getElementById('toast-msg')!;
    this.locationEl = document.getElementById('hud-location')!;
    this.modeEl = document.getElementById('hud-mode')!;
    this.woodEl = document.getElementById('hud-wood')!;
    this.solarEl = document.getElementById('hud-solar');
    this.checklistEl = document.getElementById('hud-checklist')!;
    this.btnCamEl = document.getElementById('btn-cam') as HTMLButtonElement;
    this.btnDayNightEl = document.getElementById('btn-day-night') as HTMLButtonElement | null;
    this.btnRainEl = document.getElementById('btn-rain') as HTMLButtonElement | null;
    this.btnTimeEl = document.getElementById('btn-time') as HTMLButtonElement;
    this.btnWeatherEl = document.getElementById('btn-weather') as HTMLButtonElement | null;
    this.btnFogEl = document.getElementById('btn-fog') as HTMLButtonElement | null;
    this.btnMenuEl = document.getElementById('btn-menu') as HTMLButtonElement | null;
    this.pauseMenuEl = document.getElementById('pause-menu');
    this.btnPauseEl = document.getElementById('btn-pause') as HTMLButtonElement | null;
    this.btnPauseTouchEl = document.getElementById('btn-pause-touch') as HTMLButtonElement | null;
    this.btnPauseAudioEl = document.getElementById('btn-pause-audio') as HTMLButtonElement | null;
    this.btnPauseCarPlayAudioEl = document.getElementById('btn-pause-audio-carplay') as HTMLButtonElement | null;
    this.btnCarPlayAudioEl = document.getElementById('btn-audio-carplay') as HTMLButtonElement | null;
    this.btnAudioEl = document.getElementById('btn-audio') as HTMLButtonElement;
    this.btnHelpEl = document.getElementById('btn-help') as HTMLButtonElement | null;
    this.tickerIconEl = document.getElementById('ticker-icon');
    this.tickerTimeEl = document.getElementById('ticker-time');
    this.tickerTrackEl = document.getElementById('ticker-track');
    this.helpModalEl = document.getElementById('help-modal');
    this.helpFooterHintEl = document.getElementById('help-footer-hint');
    this.campEditBarEl = document.getElementById('camp-edit-bar');
    this.tentStyleBarEl = document.getElementById('tent-style-bar');
    this.bottomBarEl = document.getElementById('bottom-bar')!;
    this.gearScrollHintEl = document.getElementById('gear-scroll-hint');
    this.gearScrollPrevEl = document.getElementById('gear-scroll-prev') as HTMLButtonElement | null;
    this.gearScrollNextEl = document.getElementById('gear-scroll-next') as HTMLButtonElement | null;
    this.bindGearBarScroll();
    this.bindHudRails();

    document.getElementById('btn-start')?.addEventListener('click', () => callbacks.onStart());
    // 首頁說明問號：點一下，說明文字在標題下面流動顯示；再點一次收起。
    // 按鈕本身是 <button>，主頁拖曳旋轉的 pointerdown 會跳過按鈕，不會誤觸旋轉或開始。
    document.getElementById('btn-title-desc')?.addEventListener('click', (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      const flow = document.getElementById('title-desc-flow');
      if (!flow) return;
      const open = flow.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      flow.setAttribute('aria-hidden', open ? 'false' : 'true');
      if (open) {
        // 每次打開都從頭開始流動，讀得到完整說明
        const track = flow.querySelector<HTMLElement>('.title-desc-track');
        if (track) {
          track.style.animation = 'none';
          void track.offsetWidth;
          track.style.animation = '';
        }
      }
    });
    this.btnMenuEl?.addEventListener('click', () => callbacks.onReturnToMenu());
    document.getElementById('btn-pause-resume')?.addEventListener('click', () => callbacks.onResumeGame());
    document.getElementById('btn-pause-menu')?.addEventListener('click', () => callbacks.onReturnToMenu());
    this.btnPauseEl?.addEventListener('click', () => callbacks.onOpenPauseMenu());
    this.btnPauseTouchEl?.addEventListener('click', () => callbacks.onToggleTouchMode());
    // 暫停選單裡的音樂開關（只在觸控模式出現）：跟右上常駐區音樂鈕是同一個
    // onToggleAudio。回傳值是切換後的實際靜音狀態，立刻同步兩顆按鈕的標籤，
    // 不必等恢復遊戲後 update() 才追上。
    this.btnPauseAudioEl?.addEventListener('click', () => {
      this.syncAudioButtons(callbacks.onToggleAudio(), this.lastMusicMuted);
    });
    this.btnPauseCarPlayAudioEl?.addEventListener('click', () => {
      this.syncAudioButtons(this.lastAmbientMuted, callbacks.onToggleCarPlayAudio());
    });
    // 觸控版：右上角「?」在觸控模式下是藏起來的，所以操作說明改從暫停選單進，
    // 點了先回到遊戲再開說明（跟電腦按 H 直接開說明一樣，不會卡在暫停狀態）。
    document.getElementById('btn-pause-help')?.addEventListener('click', () => {
      callbacks.onOpenHelpFromPause();
    });
    this.pauseMenuEl?.addEventListener('click', (e) => {
      if (e.target === this.pauseMenuEl) {
        callbacks.onResumeGame();
      }
    });
    this.btnCamEl.addEventListener('click', () => callbacks.onToggleCamera());
    this.btnDayNightEl?.addEventListener('click', () => callbacks.onToggleDayNight());
    this.btnRainEl?.addEventListener('click', () => callbacks.onToggleRain());
    this.btnTimeEl.addEventListener('click', () => callbacks.onCycleTime());
    this.btnWeatherEl?.addEventListener('click', () => callbacks.onCycleWeather());
    this.btnFogEl?.addEventListener('click', () => { const on = callbacks.onToggleFog(); if (this.btnFogEl) setText(this.btnFogEl, on ? '🌫 霧氣：開' : '🌫 霧氣：關'); });
    this.btnAudioEl.addEventListener('click', () => {
      this.syncAudioButtons(callbacks.onToggleAudio(), this.lastMusicMuted);
    });
    this.btnCarPlayAudioEl?.addEventListener('click', () => {
      this.syncAudioButtons(this.lastAmbientMuted, callbacks.onToggleCarPlayAudio());
    });
    this.btnHelpEl?.addEventListener('click', () => this.toggleHelpModal());
    // 相簿入口：按鈕選單裡的「📷 相簿」鍵，隨時可以打開看照片、下載。
    document.getElementById('btn-album')?.addEventListener('click', () => callbacks.onOpenAlbum());
    this.promptEl.addEventListener('click', () => callbacks.onPromptAction());

    // Wire Help Modal close controls & category tabs
    document.getElementById('btn-help-close')?.addEventListener('click', () => this.closeHelpModal());
    document.getElementById('btn-help-ok')?.addEventListener('click', () => this.closeHelpModal());
    this.helpModalEl?.addEventListener('click', (e) => {
      if (e.target === this.helpModalEl) {
        this.closeHelpModal();
      }
    });
    const tabsEl = document.getElementById('help-tabs');
    tabsEl?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest('[data-help-tab]') as HTMLElement | null;
      if (!btn || !this.helpModalEl) return;
      const selected = btn.dataset.helpTab || 'all';
      tabsEl.querySelectorAll('[data-help-tab]').forEach((t) => {
        t.classList.toggle('active', t === btn);
      });
      this.helpModalEl.querySelectorAll<HTMLElement>('[data-help-cat]').forEach((sec) => {
        const match = selected === 'all' || sec.dataset.helpCat === selected;
        sec.classList.toggle('hidden-tab', !match);
      });
    });
    // 說明查詢（2026-12-15 Mo：跳出說明選單，滾動瀏覽查詢）：打字即時篩選，
    // 只留含關鍵字的說明列，空分類整段藏起來；清空恢復全部。
    const searchEl = document.getElementById('help-search') as HTMLInputElement | null;
    searchEl?.addEventListener('input', () => {
      if (!this.helpModalEl) return;
      const q = searchEl.value.trim().toLowerCase();
      this.helpModalEl.querySelectorAll<HTMLElement>('.help-section').forEach((sec) => {
        let anyVisible = false;
        sec.querySelectorAll<HTMLElement>('.help-row').forEach((row) => {
          const match = !q || (row.textContent || '').toLowerCase().includes(q);
          row.classList.toggle('hidden-search', !match);
          if (match) anyVisible = true;
        });
        sec.classList.toggle('hidden-tab', !!q && !anyVisible);
      });
    });
    // 說明選單內滾輪只捲說明，不縮放遊戲畫面。
    this.helpModalEl?.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
  }

  /**
   * 由 InputModeManager 呼叫：自動辨識或手動切換後立即更新暫停選單裡的
   * 操作模式按鈕，即使還在主選單畫面也看得到目前模式。
   * （主畫面不再留觸控切換鈕，iPad 畫面保持簡潔。）
   */
  public setInputMode(mode: 'touch' | 'desktop', source: 'auto' | 'manual'): void {
    this.inputMode = mode;
    this.inputSource = source;
    this.refreshPauseTouchButton();
    this.refreshHelpMode();
  }

  /**
   * 說明畫面跟著操作模式走：觸控顯示觸控版說明（搖桿、單指轉、雙指縮、點按鈕），
   * 電腦顯示鍵盤版說明；說明開著時切換模式也會即時換過去。
   */
  private refreshHelpMode(): void {
    if (!this.helpModalEl) return;
    this.helpModalEl.classList.toggle('touch-help', this.inputMode === 'touch');
    if (this.helpFooterHintEl) {
      this.helpFooterHintEl.textContent =
        this.inputMode === 'touch'
          ? '提示：點右上角「說明」或暫停選單「操作說明」可隨時查閱'
          : '提示：按 H、? 或點擊右上角「說明」可隨時查閱';
    }
  }

  public getInputMode(): 'touch' | 'desktop' {
    return this.inputMode;
  }

  private refreshPauseTouchButton(): void {
    if (!this.btnPauseTouchEl) return;
    const label =
      this.inputMode === 'touch'
        ? this.inputSource === 'manual'
          ? '操作模式：觸控（手動）'
          : '操作模式：觸控（自動）'
        : this.inputSource === 'manual'
          ? '操作模式：電腦（手動）'
          : '操作模式：電腦（自動）';
    this.btnPauseTouchEl.textContent = label;
    this.btnPauseTouchEl.title =
      this.inputSource === 'manual'
        ? '手動切換的操作模式（摸一下螢幕或按一下鍵盤會再自動辨識）'
        : '已自動辨識的操作模式（點一下手動切換）';
  }

  // 背景音樂開關有兩顆（右上常駐區＋暫停選單），永遠顯示同一個狀態：
  // 開著是「🔊 音樂開」、關掉是「🔇 音樂關」。這是功能按鈕，標籤寫狀態，
  // 跟上方只顯示訊息的跑馬燈分開。
  private syncAudioButtons(ambientMuted: boolean, musicMuted = this.lastMusicMuted): void {
    this.lastAmbientMuted = ambientMuted;
    this.lastMusicMuted = musicMuted;
    // 兩個獨立開關（2026-12-16 Mo）：CarPlay 聲音與背景環境聲分開，不互相誤關。
    for (const btn of [this.btnAudioEl, this.btnPauseAudioEl]) {
      if (!btn) continue;
      if (btn === this.btnAudioEl) btn.innerHTML = `<span class="hud-rail-icon" aria-hidden="true">${ambientMuted ? '🔇' : '🌊'}</span><span class="hud-rail-label">${ambientMuted ? '背景關' : '背景開'}</span>`;
      else btn.textContent = ambientMuted ? '🔇 背景聲音：關' : '🌊 背景聲音：開';
      btn.title = ambientMuted ? '背景環境聲已關閉 — 點一下開啟 (M)，不影響 CarPlay' : '背景環境聲開啟中 — 點一下關閉 (M)，不影響 CarPlay';
      btn.setAttribute('aria-label', `背景聲音開關，目前${ambientMuted ? '關閉' : '開啟'}`);
      btn.setAttribute('aria-pressed', ambientMuted ? 'false' : 'true');
    }
    for (const btn of [this.btnCarPlayAudioEl, this.btnPauseCarPlayAudioEl]) {
      if (!btn) continue;
      if (btn === this.btnCarPlayAudioEl) btn.innerHTML = `<span class="hud-rail-icon" aria-hidden="true">${musicMuted ? '🔇' : '🎵'}</span><span class="hud-rail-label">${musicMuted ? '音樂關' : '音樂開'}</span>`;
      else btn.textContent = musicMuted ? '🔇 CarPlay聲音：關' : '🎵 CarPlay聲音：開';
      btn.title = musicMuted ? 'CarPlay 聲音已關閉 — 點一下開啟，不影響背景聲' : 'CarPlay 聲音開啟中 — 點一下關閉，不影響背景聲';
      btn.setAttribute('aria-label', `CarPlay聲音開關，目前${musicMuted ? '關閉' : '開啟'}`);
      btn.setAttribute('aria-pressed', musicMuted ? 'false' : 'true');
    }
  }

  public openHelpModal(): void {
    if (!this.helpModalEl) return;
    this.helpOpen = true;
    this.refreshHelpMode();
    this.helpModalEl.classList.remove('hud-hidden');
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore if unsupported
      }
    }
  }

  public closeHelpModal(): void {
    if (!this.helpModalEl) return;
    this.helpOpen = false;
    this.helpModalEl.classList.add('hud-hidden');
  }

  public toggleHelpModal(): void {
    if (this.helpOpen) {
      this.closeHelpModal();
    } else {
      this.openHelpModal();
    }
  }

  public isHelpModalOpen(): boolean {
    return this.helpOpen;
  }

  public openPauseMenu(): void {
    if (!this.pauseMenuEl) return;
    this.pauseOpen = true;
    this.pauseMenuEl.classList.remove('hud-hidden');
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore if unsupported
      }
    }
  }

  public closePauseMenu(): void {
    if (!this.pauseMenuEl) return;
    this.pauseOpen = false;
    this.pauseMenuEl.classList.add('hud-hidden');
  }

  public togglePauseMenu(): void {
    if (this.pauseOpen) {
      this.closePauseMenu();
    } else {
      this.openPauseMenu();
    }
  }

  public isPauseMenuOpen(): boolean {
    return this.pauseOpen;
  }

  // 首頁麥力寶互動（2026-12-22 Mo 批准設計圖；2026-12-30 活潑化）：
  // 透明圖層 CSS 彈跳搖擺（造型材質不重畫），進首頁主動打招呼、
  // 之後每 11 秒換一句短招呼；點她跳一下、標題五字跟著彈跳。
  // 只切 class＋低頻計時器，動畫全走 transform，不卡首頁。
  private bindTitleMailibao(): void {
    const btn = document.getElementById('btn-title-mailibao') as HTMLButtonElement | null;
    const bubble = document.getElementById('title-mailibao-bubble');
    const layer = document.getElementById('title-mailibao-layer');
    const heading = this.titleEl.querySelector<HTMLElement>('.title-heading');
    if (!btn || !bubble) return;
    const lines = [
      '嗨！我是麥力寶，一起去露營吧！',
      '點「開始旅程」，我們先回客廳選目的地！',
      '薄荷綠露營車準備好了，出發！',
    ];
    let idx = 0;
    let hideTimer: number | null = null;
    const greet = () => {
      bubble.textContent = lines[idx % lines.length];
      idx++;
      btn.classList.add('show-bubble');
      btn.classList.remove('cheer');
      layer?.classList.remove('cheer');
      heading?.classList.remove('cheer');
      void btn.offsetWidth;
      btn.classList.add('cheer');
      layer?.classList.add('cheer');
      heading?.classList.add('cheer');
      if (hideTimer !== null) window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        btn.classList.remove('show-bubble', 'cheer');
        layer?.classList.remove('cheer');
        heading?.classList.remove('cheer');
        hideTimer = null;
      }, 3400);
    };
    btn.addEventListener('click', greet);
    // 進首頁先主動招呼；只在首頁顯示時低頻輪播，進遊戲不打擾。
    window.setTimeout(() => {
      if (!this.titleEl.classList.contains('hidden')) greet();
    }, 650);
    window.setInterval(() => {
      if (!this.titleEl.classList.contains('hidden') && !document.hidden) greet();
    }, 11000);
  }

  public showGameplay(): void {
    this.closePauseMenu();
    this.titleEl.classList.add('hidden');
    this.uiRootEl.classList.remove('hud-hidden');
    // 手機窄直向每次進遊戲，上面資訊／按鈕先收起、畫面乾淨，點右緣 △ 才展開；
    // iPad／電腦不套用，維持原本展開（和使用者上次的選擇）。
    if (this.phonePortraitMql?.matches) {
      this.railUserChosen = false;
      this.setTopCollapsed(true);
    }
  }

  public showTitle(): void {
    document.body.classList.remove('journey-living-clean', 'journey-before-camp');
    this.closePauseMenu();
    this.closeHelpModal();
    // 回主選單時說明收起，首頁回到乾淨狀態（標題動畫照常重播）
    document.getElementById('title-desc-flow')?.classList.remove('open');
    document.getElementById('title-desc-flow')?.setAttribute('aria-hidden', 'true');
    document.getElementById('btn-title-desc')?.setAttribute('aria-expanded', 'false');
    this.titleEl.classList.remove('hidden');
    this.uiRootEl.classList.add('hud-hidden');
  }

  public showToast(msg: string, durationMs = 2600): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('show');
    }, durationMs);
  }

  public update(
    state: GameState,
    timeLabel: string,
    weatherIcon: string,
    muted: boolean,
    promptText: string | null,
    nightFactor = 0,
    touchEnabled = false,
    musicMuted = false
  ): void {
    if (state.screen !== 'playing') return;
    // 客廳專心模式（Mo 2026-12-13）：選單全隱藏，只留跑馬燈、提示與目的地按鈕；
    // 進車庫自動恢復。CSS 見 index.html body.journey-living-clean。
    document.body.classList.toggle(
      'journey-living-clean',
      state.journeyStage === 'sofa' || state.journeyStage === 'living' || state.journeyStage === 'returned'
    );
    // 底部物件／裝備選單是到營地才選擇置放用的（Mo 2026-12-13）：
    // 客廳、車庫、公路都自動消失，右邊 ▽ 下選單開關也到營地才出現，
    // 畫面不亂；車庫只靠白點指器材出取用指令，點了直接放上車。
    // 車廂／帳篷內底部列永遠顯示（Mo 2026-12-24：下面一整排帶上車
    // 設備清單按鈕還是沒有出現）：以前只看旅程階段，在車庫進車廂
    // 階段還是 garage，整條底部列被藏掉；露營地步行 arrived 本來就顯示。
    document.body.classList.toggle(
      'journey-before-camp',
      state.mode !== 'cabin' &&
        state.mode !== 'tent' &&
        (state.journeyStage === 'sofa' ||
          state.journeyStage === 'living' ||
          state.journeyStage === 'garage' ||
          state.journeyStage === 'highway' ||
          state.journeyStage === 'returning' ||
          state.journeyStage === 'returned')
    );
    // 進車廂／帳篷就展開底部列，不被先前收起狀態卡住
    if ((state.mode === 'cabin' || state.mode === 'tent') && this.lastMode !== state.mode) {
      this.setBottomCollapsed(false);
    }
    if (state.journeyStage === 'arrived' && this.lastJourneyStage !== 'arrived') {
      this.setBottomCollapsed(false);
    }
    // 從車廂出來到露營地（Mo 2026-12-24）：設備選單橫條必須恢復展開，
    // 不被先前收起狀態卡住；營地內自己點 ▽ 收起仍尊重他的選擇。
    if (state.journeyStage === 'arrived' && this.lastMode === 'cabin' && state.mode !== 'cabin') {
      this.setBottomCollapsed(false);
    }
    this.lastJourneyStage = state.journeyStage;
    this.lastMode = state.mode;

    setText(this.locationEl, state.locationName);
    setText(this.woodEl, String(state.firewood));

    if (this.solarEl) {
      const p = state.cabinPower;
      const pct = Math.round(p.batteryPercent);
      const solarTxt = p.solarWatts > 0 ? `+${p.solarWatts}W` : '夜間待機';
      setText(this.solarEl, `☀ 太陽能 ${solarTxt} • 🔋 ${pct}%`);
    }

    if (state.mode === 'driving') {
      setText(this.modeEl, '駕駛露營車');
      this.btnCamEl.style.display = 'inline-flex';
      setText(this.btnCamEl, '👁 切換視角');
      this.reticleEl.classList.add('hud-hidden');
    } else if (state.mode === 'passenger') {
      setText(this.modeEl, '副駕駛座看風景');
      this.btnCamEl.style.display = 'inline-flex';
      setText(this.btnCamEl, '👁 切換視角');
      this.reticleEl.classList.add('hud-hidden');
    } else if (state.mode === 'biking') {
      setText(this.modeEl, '騎乘登山自行車');
      this.btnCamEl.style.display = 'inline-flex';
      setText(this.btnCamEl, '👁 切換視角');
      this.reticleEl.classList.add('hud-hidden');
    } else if (state.mode === 'drone') {
      setText(this.modeEl, '空拍機飛行中');
      this.btnCamEl.style.display = 'none';
      this.reticleEl.classList.add('hud-hidden');
    } else if (state.mode === 'cabin') {
      setText(this.modeEl, '車廂內裝探索');
      // 視角轉換恰好一顆在功能面板（Mo 2026-12-24：車廂裡不見了要恢復）：
      // 車廂也要能切第一／第三人稱，不能藏起來。
      this.btnCamEl.style.display = 'inline-flex';
      setText(this.btnCamEl, '👁 切換視角');
      this.reticleEl.classList.remove('hud-hidden');
      this.reticleEl.classList.toggle('interactive', Boolean(promptText));
    } else if (state.mode === 'tent') {
      setText(this.modeEl, '⛺ 帳篷裡休憩');
      this.btnCamEl.style.display = 'inline-flex';
      setText(this.btnCamEl, '👁 切換視角');
      this.reticleEl.classList.remove('hud-hidden');
      this.reticleEl.classList.toggle('interactive', Boolean(promptText));
    } else if (state.mode === 'sitting') {
      setText(this.modeEl, '營地休憩中');
      this.btnCamEl.style.display = 'inline-flex';
      setText(this.btnCamEl, '👁 切換視角');
      this.reticleEl.classList.add('hud-hidden');
    } else {
      setText(this.modeEl, state.selectedGear === 'guitar' ? '彈奏木吉他' : '徒步探索');
      this.btnCamEl.style.display = 'inline-flex';
      setText(this.btnCamEl, '👁 切換視角');
      this.reticleEl.classList.remove('hud-hidden');
      this.reticleEl.classList.toggle('interactive', Boolean(promptText));
    }

    // 空拍機飛行時底部器具欄藏起來，畫面只留遙控器
    // （CSS 用 body.drone-flying 藏底部列，避免被 updateGearScrollState 蓋回去）。
    document.body.classList.toggle('drone-flying', state.mode === 'drone');

    const isNight = nightFactor >= 0.45 || state.timePreset === 'night' || state.timePreset === 'twilight';
    if (this.btnDayNightEl) {
      setText(this.btnDayNightEl, isNight ? '☀ 切至白天' : '🌙 切至夜晚');
      this.btnDayNightEl.classList.toggle('is-night', isNight);
    }

    const isRaining = state.weather === 'rain';
    if (this.btnRainEl) {
      setText(this.btnRainEl, isRaining ? '🌧 停止下雨' : '🌧 切換下雨');
      this.btnRainEl.classList.toggle('is-raining', isRaining);
    }

    // 功能按鈕只寫「動作」，不再兼做狀態顯示：時段、天氣按鈕的標籤固定是動作，
    // 點了就執行同一個切換；現在幾點、什麼天氣、白天夜晚、在哪個營地，
    // 顯示在上面那條跑馬燈（.camp-info-ticker），不是按鈕。
    setText(this.btnTimeEl, '🕔 切換時段');
    if (this.btnWeatherEl) {
      setText(this.btnWeatherEl, '🌤 切換天氣');
    }

    // 露營訊息顯示列（跑馬燈）：只顯示、不可以點。狀態改變時圖示和文字即時更新；
    // 文字改變時才重建跑馬燈內容（CSS 捲動動畫本身不會因此重啟）。
    // 現在幾點（timeText）每遊戲分鐘都在變，不放進跑馬燈，改放左邊固定顯示，
    // 隨時更新也不會讓跑馬燈抖動；跑馬燈只放變化很慢的時段、日夜、天氣、地點。
    if (this.tickerTimeEl) setText(this.tickerTimeEl, state.timeText);
    const tickerText =
      `📍 ${state.locationName}   •   ${timeLabel}   •   ` +
      `${isNight ? '🌙 夜晚' : '☀ 白天'}   •   ${weatherIcon} ${state.weatherLabel}` +
      `${isRaining ? '   •   🌧 下雨中' : ''}`;
    if (tickerText !== this.lastTickerText) {
      this.lastTickerText = tickerText;
      if (this.tickerIconEl) setText(this.tickerIconEl, weatherIcon);
      if (this.tickerTrackEl) {
        this.tickerTrackEl.innerHTML = '';
        for (let i = 0; i < 2; i++) {
          const seg = document.createElement('span');
          seg.textContent = tickerText;
          this.tickerTrackEl.appendChild(seg);
        }
      }
    }
    this.refreshPauseTouchButton();
    this.syncAudioButtons(muted, musicMuted);

    // Update cozy checklist
    const taskMap: [keyof GameState['tasks'], string][] = [
      ['beach', '駛向沙灘'],
      ['tent', '搭起帳篷'],
      ['fire', '點燃營火'],
      ['guitar', '彈奏吉他'],
      ['bike', '騎單車探索'],
    ];
    if (!this.checklistTaskEls) {
      this.checklistTaskEls = new Map();
      this.checklistEl.querySelectorAll<HTMLElement>('[data-task]').forEach((el) => {
        if (el.dataset.task) this.checklistTaskEls!.set(el.dataset.task, el);
      });
    }
    for (const [key, label] of taskMap) {
      const el = this.checklistTaskEls.get(key);
      if (el) {
        const done = state.tasks[key];
        el.classList.toggle('done', done);
        setText(el as HTMLElement, `${done ? '✓' : '○'} ${label}`);
      }
    }

    // Contextual interaction prompt
    if (promptText) {
      setText(this.promptEl, promptText);
      this.promptEl.classList.remove('hud-hidden');
    } else {
      this.promptEl.classList.add('hud-hidden');
    }

    // Show/hide tent style selector bar when placing a tent
    const showTentBar = state.mode === 'walking' && state.selectedGear === 'tent' && !state.editingItem;
    if (this.tentStyleBarEl) {
      this.tentStyleBarEl.classList.toggle('hud-hidden', !showTentBar);
    }

    // Show/hide camp object edit & placement bar
    const isPlacingGear =
      state.mode === 'walking' &&
      !state.editingItem &&
      state.selectedGear !== 'none' &&
      state.selectedGear !== 'guitar';
    const showEditBar = state.mode === 'walking' && (Boolean(state.editingItem) || isPlacingGear);
    if (this.campEditBarEl) {
      this.campEditBarEl.classList.toggle('hud-hidden', !showEditBar);
      const editKey = state.editingItem
        ? `edit:${state.editingItem.id}:${state.editingItem.moving ? 1 : 0}:${state.editingItem.interactLabel ?? ''}:${touchEnabled ? 1 : 0}`
        : isPlacingGear
          ? `place:${state.selectedGear}:${state.tentStyle}:${touchEnabled ? 1 : 0}`
          : 'none';
      if (editKey !== this.lastEditBarKey) {
        this.lastEditBarKey = editKey;
        if (showEditBar) {
          this.renderCampEditBar(state, touchEnabled);
        }
      }
      // 2026-12-11 置放優化：擺放／移動時標題即時顯示能不能放、為什麼不能放；
      // 不能放時確認鍵變灰點不了，免得點了才跳出「放不下」的提示。
      // 只改文字和 disabled，不重建按鈕，所以手指點按不會被打斷。
      if (showEditBar) {
        const titleEl = this.campEditBarEl.querySelector('.camp-edit-title') as HTMLElement | null;
        const baseTitle = titleEl?.dataset.base;
        if (titleEl && baseTitle && (state.editingItem?.moving || isPlacingGear)) {
          setText(titleEl, state.placementValid
            ? `${baseTitle} ✓ 可以擺放`
            : `${baseTitle} ✕ ${state.placementHint ?? '這裡放不下'}`);
        }
        const confirmBtn = this.campEditBarEl.querySelector<HTMLButtonElement>('.camp-edit-btn.primary');
        if (confirmBtn) {
          const canConfirm = state.editingItem?.moving || isPlacingGear ? state.placementValid : true;
          confirmBtn.disabled = !canConfirm;
          confirmBtn.classList.toggle('is-disabled', !canConfirm);
        }
      }
    }

    // Rebuild bottom bar only when mode, gear, tent style, headlights, signal/brake,
    // or cabin toggle states change
    const barKey =
      state.mode === 'driving'
        ? `driving:${state.headlightsOn ? 1 : 0}:${state.turnSignal}:${state.brakeLightsOn ? 1 : 0}:${this.inputMode}`
        : state.mode === 'passenger'
          ? 'passenger'
          : state.mode === 'biking'
          ? 'biking'
          : state.mode === 'cabin'
            ? `cabin:${state.cabinPower.interiorLightOn ? 1 : 0}:${state.cabinPower.avPowerOn ? 1 : 0}:${state.cabinPower.faucetOn ? 1 : 0}:${state.journeyStage}:${state.journeyLoaded.join(',')}`
            : state.mode === 'tent'
              ? `tent:${state.tentLightOn ? 1 : 0}:${state.tentPadPlaced ? 1 : 0}`
              : state.selectedGear === 'guitar'
                ? 'guitar'
                : `camping:${state.journeyStage}:${state.journeyLoaded.join(',')}`;

    if (
      barKey !== this.lastBottomKey ||
      this.lastSelectedGear !== state.selectedGear ||
      this.lastTentStyle !== state.tentStyle
    ) {
      this.lastBottomKey = barKey;
      this.lastSelectedGear = state.selectedGear;
      this.lastTentStyle = state.tentStyle;
      // 換頁重建時保留捲動位置，否則選了器具、切了裝備就會被彈回最左邊。
      const prevGearScroll = this.bottomBarEl.scrollLeft;
      this.renderBottomBar(state, barKey);
      this.renderTentStyleBar(state.tentStyle);
      this.bottomBarEl.scrollLeft = prevGearScroll;
      // 只有器具選單（走路／吉他）才顯示「左右滑動」提示。
      this.gearScrollHintActive = barKey === 'camping' || barKey === 'guitar';
      this.updateGearScrollState();
    }

    if (barKey.startsWith('driving:') || barKey === 'biking') {
      const spEl = document.getElementById('hud-speed-val');
      if (spEl) spEl.textContent = String(state.speedKmh);
    }
  }

  private createEditBtn(label: string, variant: '' | 'primary' | 'accent' | 'danger', onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = variant ? `camp-edit-btn ${variant}` : 'camp-edit-btn';
    btn.textContent = label;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  private renderCampEditBar(state: GameState, touchEnabled: boolean): void {
    if (!this.campEditBarEl) return;
    this.campEditBarEl.innerHTML = '';

    const k = (hint: string) => (touchEnabled ? '' : ` (${hint})`);

    if (state.editingItem) {
      const ed = state.editingItem;
      const title = document.createElement('span');
      title.className = 'camp-edit-title';
      title.textContent = ed.moving ? `✥ 移動中：${ed.label}` : `✦ 已選取：${ed.label}`;
      // 2026-12-11 置放優化：標題原文存進 dataset.base，hud.update 每幀在後面
      // 補上「✓ 可以擺放／✕ 為什麼不能放」，不用重建按鈕就不會打斷點按。
      title.dataset.base = title.textContent;
      this.campEditBarEl.appendChild(title);

      if (ed.moving) {
        this.campEditBarEl.append(
          this.createEditBtn(`↺ 左轉${k('Q')}`, '', () => this.callbacks.onRotateLeft()),
          this.createEditBtn(`↻ 右轉${k('R')}`, '', () => this.callbacks.onRotateRight()),
          this.createEditBtn(`✓ 確認位置${k('F')}`, 'primary', () => this.callbacks.onConfirmMoveItem()),
          this.createEditBtn(`✕ 取消${k('ESC')}`, 'danger', () => this.callbacks.onCancelMoveItem())
        );
      } else {
        if (ed.interactLabel) {
          this.campEditBarEl.appendChild(
            this.createEditBtn(`${ed.interactLabel}${k('E')}`, 'accent', () => this.callbacks.onInteractSelectedItem())
          );
        }
        this.campEditBarEl.append(
          this.createEditBtn(`✥ 移動${k('F')}`, 'primary', () => this.callbacks.onStartMoveItem()),
          this.createEditBtn(`↺ 左轉${k('Q')}`, '', () => this.callbacks.onRotateLeft()),
          this.createEditBtn(`↻ 右轉${k('R')}`, '', () => this.callbacks.onRotateRight()),
          this.createEditBtn(`↩ 收回${k('X')}`, 'danger', () => this.callbacks.onDeleteItem()),
          this.createEditBtn(`✓ 完成${k('ESC')}`, '', () => this.callbacks.onDeselectItem())
        );
      }
      return;
    }

    // Placing new camping gear from hotbar
    const gearNames: Record<GearType, string> = {
      none: '',
      tent: TENT_STYLE_LABELS[state.tentStyle],
      lantern: '營燈',
      chair: '摺疊椅',
      table_set: '露營桌椅組',
      cooking: '戶外炊具',
      coffee: '手沖咖啡器具',
      campfire: '營火',
      guitar: '木吉他',
      drone: '空拍機',
      pano360: '環景相機',
      sleeping: '睡袋',
      cooler: '食材冰桶',
      backpack: '登山背包',
    };
    const title = document.createElement('span');
    title.className = 'camp-edit-title';
    title.textContent = `擺放預覽：${gearNames[state.selectedGear]}`;
    title.dataset.base = title.textContent;
    this.campEditBarEl.append(
      title,
      this.createEditBtn(`↺ 左轉${k('Q')}`, '', () => this.callbacks.onRotateLeft()),
      this.createEditBtn(`↻ 右轉${k('R')}`, '', () => this.callbacks.onRotateRight()),
      this.createEditBtn(`✓ 擺放${k('F')}`, 'primary', () => this.callbacks.onConfirmPlaceGear()),
      this.createEditBtn(`✕ 取消${k('ESC')}`, 'danger', () => this.callbacks.onCancelPlaceGear())
    );
  }

  private renderTentStyleBar(activeStyle: TentStyle): void {
    if (!this.tentStyleBarEl) return;
    this.tentStyleBarEl.innerHTML = '';

    const hint = document.createElement('span');
    hint.className = 'tent-style-hint';
    // 觸控版不顯示 Tab 鍵：款式本來就可以直接點。
    hint.textContent = this.inputMode === 'touch' ? '帳篷款式：' : '帳篷款式 (Tab)：';
    this.tentStyleBarEl.appendChild(hint);

    for (const style of TENT_STYLE_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tent-pill${style === activeStyle ? ' active' : ''}`;
      btn.textContent = TENT_STYLE_LABELS[style];
      btn.addEventListener('click', () => this.callbacks.onSelectTentStyle(style));
      this.tentStyleBarEl.appendChild(btn);
    }
  }

  // --- 底部器具欄左右滑動（iPad 器具一多就被切掉一半的修正，第二版）---
  // 上一版為什麼在 iPad 上還是滑不動，根因有三個（都不是「程式沒寫」，
  // dist 裡其實有上一版的邏輯，是手勢在 iPad Safari 上被攔截）：
  // 1. 手勢爭奪：欄位寫 touch-action: pan-x，但 html/body 是 touch-action: none、
  //    格子是 manipulation，iPad Safari 會把橫拖當成瀏覽器自己的手勢接管，
  //    對欄位發 pointercancel、把 JS 拖曳狀態清掉，而原生捲動又接不上來，
  //    結果就是手指拖了、欄位完全不動。這版把欄位改成 touch-action: none，
  //    手勢從頭到尾只走 JS 拖曳這一條路，不再跟瀏覽器搶。
  // 2. 死區穿透：.bottom-bar 本身沒有 pointer-events，繼承 #ui-root 的 none，
  //    只有格子是 auto；手指落在格子間隙或欄位 padding 上會直接穿透到
  //    下面的 canvas，變成轉視角而不是捲動欄位。這版在 .bottom-bar 加上
  //    pointer-events: auto，整條欄位都接得住手指。
  // 3. Snap 拉回：之前有 scroll-snap-type: x proximity，放開手指後瀏覽器
  //    會把捲動位置拉回最近的格子起點，看起來像沒滑動。這版已拿掉 snap。
  // 另外補兩個保底：提示列兩邊的 ‹ › 箭頭點一下就捲動一頁（就算手勢
  // 再被攔截，點箭頭也一定能看到後面的器具）；滑鼠滾輪上下滾也能橫向捲動。
  // 新增器具時只要加進 gear slots 陣列，就會自動出現在滑動選單裡。
  private bindGearBarScroll(): void {
    const bar = this.bottomBarEl;
    // 左右捲動箭頭（提示列兩邊的 ‹ ›）：點一下捲動約 60% 欄位寬度。
    // 箭頭不在 #bottom-bar 裡面，所以 renderBottomBar 重建格子時不會被洗掉。
    const scrollByPage = (dir: 1 | -1) => {
      bar.scrollBy({ left: dir * Math.max(120, Math.round(bar.clientWidth * 0.6)), behavior: 'smooth' });
    };
    this.gearScrollPrevEl?.addEventListener('click', (e) => {
      e.stopPropagation();
      scrollByPage(-1);
    });
    this.gearScrollNextEl?.addEventListener('click', (e) => {
      e.stopPropagation();
      scrollByPage(1);
    });
    // 滑鼠滾輪：上下滾就橫向捲動欄位（只有真的溢出時才接管，否則放行）。
    bar.addEventListener(
      'wheel',
      (e) => {
        if (bar.scrollWidth <= bar.clientWidth + 4) return;
        e.preventDefault();
        bar.scrollLeft += e.deltaY + e.deltaX;
      },
      { passive: false }
    );
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (bar.scrollWidth <= bar.clientWidth + 4) return; // 沒有溢出就不用拖曳捲動
      this.gearDragPointerId = e.pointerId;
      this.gearDragStartX = e.clientX;
      this.gearDragStartScroll = bar.scrollLeft;
      this.gearDragMoved = false;
    });
    bar.addEventListener('pointermove', (e) => {
      if (this.gearDragPointerId !== e.pointerId) return;
      const dx = e.clientX - this.gearDragStartX;
      if (!this.gearDragMoved && Math.abs(dx) < 8) return;
      if (!this.gearDragMoved) {
        // 開始橫向捲動：把指標抓到欄位上，後續事件不再落到格子按鈕，就不會誤觸選取。
        // 注意 capture 一定要等拖滿 8px 才做：如果 pointerdown 當下就 capture，
        // 點一下選取器具的 click 目標會變成欄位本身、格子的 click 收不到，
        // 器具就點不動了；拖滿 8px 才 capture，點選和拖曳才分得開。
        this.gearDragMoved = true;
        try {
          bar.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture unsupported
        }
        bar.classList.add('is-scrolling');
      }
      bar.scrollLeft = this.gearDragStartScroll - dx;
    });
    const endDrag = (e: PointerEvent) => {
      if (this.gearDragPointerId !== e.pointerId) return;
      this.gearDragPointerId = null;
      bar.classList.remove('is-scrolling');
      if (this.gearDragMoved) {
        // 拖曳捲動結束後，瀏覽器可能還會對格子補發一次 click，這裡擋掉。
        this.gearSuppressClick = true;
        window.setTimeout(() => {
          this.gearSuppressClick = false;
        }, 120);
      }
      this.gearDragMoved = false;
      this.updateGearScrollState();
    };
    bar.addEventListener('pointerup', endDrag);
    bar.addEventListener('pointercancel', endDrag);
    bar.addEventListener('lostpointercapture', endDrag);
    bar.addEventListener(
      'click',
      (e) => {
        if (this.gearSuppressClick) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );
    bar.addEventListener('scroll', () => this.updateGearScrollState(), { passive: true });
    window.addEventListener('resize', () => this.updateGearScrollState());
  }

  // 捲動提示：右邊還有內容時右緣淡出，捲離最左時左緣淡出；器具欄有溢出時
  // 在觸控模式下顯示「左右滑動」提示，沒有溢出時提示全部隱藏。
  // 提示列兩邊的 ‹ › 箭頭同步更新：捲到最左時左箭頭停用，捲到最右時右箭頭停用。
  private updateGearScrollState(): void {
    const bar = this.bottomBarEl;
    const overflow = bar.scrollWidth > bar.clientWidth + 4;
    const atLeft = bar.scrollLeft <= 4;
    const atRight = bar.scrollLeft + bar.clientWidth >= bar.scrollWidth - 4;
    bar.classList.toggle('can-scroll-left', overflow && !atLeft);
    bar.classList.toggle('can-scroll-right', overflow && !atRight);
    if (this.gearScrollPrevEl) this.gearScrollPrevEl.disabled = !overflow || atLeft;
    if (this.gearScrollNextEl) this.gearScrollNextEl.disabled = !overflow || atRight;
    if (this.gearScrollHintEl) {
      const show = overflow && this.gearScrollHintActive && this.inputMode === 'touch';
      this.gearScrollHintEl.classList.toggle('hud-hidden', !show);
    }
  }

  /**
   * HUD 整理：流動選單（資訊／按鈕）、各區塊開關、一鍵隱藏。
   * 跑馬燈條不在這裡：它保持原樣，不收進選單、不藏。
   */
  private bindHudRails(): void {
    // 右邊圖示目錄：資訊／功能點按彈出、再點收回，兩者互斥不疊。
    const panels: [string, string][] = [
      ['btn-info-toggle', 'hud-info-panel'],
      ['btn-func-toggle', 'hud-func-panel'],
    ];
    for (const [btnId, panelId] of panels) {
      const btn = document.getElementById(btnId);
      const panel = document.getElementById(panelId);
      btn?.addEventListener('click', () => {
        const open = panel?.classList.contains('hud-hidden');
        for (const [b2, p2] of panels) {
          document.getElementById(p2)?.classList.add('hud-hidden');
          document.getElementById(b2)?.classList.remove('is-open');
          document.getElementById(b2)?.setAttribute('aria-expanded', 'false');
        }
        if (open) {
          panel?.classList.remove('hud-hidden');
          btn.classList.add('is-open');
          btn.setAttribute('aria-expanded', 'true');
        }
      });
    }

    this.btnToggleTopEl = document.getElementById('btn-toggle-top') as HTMLButtonElement | null;
    this.btnToggleBottomEl = document.getElementById('btn-toggle-bottom') as HTMLButtonElement | null;
    this.btnHideAllEl = document.getElementById('btn-hide-all') as HTMLButtonElement | null;

    // 右緣 △：上面資訊＋按鈕列一起開關，按一次打開、再按一次關起來。
    this.btnToggleTopEl?.addEventListener('click', () => {
      this.railUserChosen = true;
      this.setTopCollapsed(!this.topCollapsed);
    });

    // 手機窄直向預設收起（Mo 確認）：只剩常駐區（音樂／相簿／暫停／主選單），
    // 點右緣 △ 才展開，展開內容在 CSS 改成方塊往下排列。轉向／縮放跨過門檻時，
    // 只有使用者還沒自己選過才套用預設（進手機收起、回 iPad／電腦展開），
    // 不跟使用者搶控制。
    this.phonePortraitMql = window.matchMedia('(max-width: 680px) and (orientation: portrait)');
    const applyPhoneRailDefault = (): void => {
      if (this.railUserChosen || !this.phonePortraitMql) return;
      this.setTopCollapsed(this.phonePortraitMql.matches);
    };
    applyPhoneRailDefault();
    this.phonePortraitMql.addEventListener?.('change', applyPhoneRailDefault);
    this.btnToggleBottomEl?.addEventListener('click', () => {
      const bottom = this.bottomBarEl.closest('.hud-bottom');
      this.setBottomCollapsed(!(bottom?.classList.contains('collapsed-bottom') ?? false));
    });
    this.btnHideAllEl?.addEventListener('click', () => this.setHideAll(!this.hudHidden));

    // 三角小提示標籤（Mo 補充）：手指划過／碰觸 △ 顯示「上選單」、▽ 顯示
    // 「下選單」，離開就消失。桌機 hover／鍵盤 focus 走 CSS；觸控滑動時
    // 瀏覽器不會對滑過的元素發 enter，所以另外用 pointermove 檢查手指位置。
    const edgeToggles = [this.btnToggleTopEl, this.btnToggleBottomEl].filter(
      (b): b is HTMLButtonElement => Boolean(b),
    );
    for (const btn of edgeToggles) {
      const show = (): void => btn.classList.add('show-label');
      const hide = (): void => btn.classList.remove('show-label');
      btn.addEventListener('pointerdown', show);
      btn.addEventListener('pointerover', show);
      btn.addEventListener('touchstart', show, { passive: true });
      btn.addEventListener('pointerup', hide);
      btn.addEventListener('pointercancel', hide);
      btn.addEventListener('pointerleave', hide);
      btn.addEventListener('touchend', hide);
      btn.addEventListener('touchcancel', hide);
    }
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && e.buttons === 0) return;
      for (const btn of edgeToggles) {
        const r = btn.getBoundingClientRect();
        const inside =
          e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        btn.classList.toggle('show-label', inside);
      }
    });
  }

  /** 上面資訊＋按鈕列一起收起來／打開（右緣 △）：三角形狀固定 △，
      開著琥珀高亮、關著變暗，title／aria 一起換，狀態一看就懂。
      常駐區和跑馬燈條不受影響，永遠留著。 */
  private setTopCollapsed(collapsed: boolean): void {
    this.topCollapsed = collapsed;
    // 右邊圖示目錄版：不再用 top-collapsed 藏情境鍵（自動停車／自動駕駛不可被蓋住或藏掉）。
    const btn = this.btnToggleTopEl;
    if (!btn) return;
    btn.classList.toggle('is-open', !collapsed);
    btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    btn.title = collapsed ? '上選單：展開資訊和按鈕選單' : '上選單：收起資訊和按鈕選單';
    btn.setAttribute('aria-label', btn.title);
  }

  /** 底部橫條收起來／打開（右緣 ▽）：只收 #bottom-bar 和器具捲動提示，
      編輯列和帳篷列不受影響。三角形狀固定 ▽，開著高亮、關著變暗。 */
  private setBottomCollapsed(collapsed: boolean): void {
    const bottom = this.bottomBarEl.closest('.hud-bottom') as HTMLElement | null;
    bottom?.classList.toggle('collapsed-bottom', collapsed);
    const btn = this.btnToggleBottomEl;
    if (!btn) return;
    btn.classList.toggle('is-open', !collapsed);
    btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    btn.title = collapsed ? '下選單：展開底部橫條' : '下選單：收起底部橫條';
    btn.setAttribute('aria-label', btn.title);
  }

  /**
   * 一鍵隱藏全部訊息：body.hud-hide-all 藏起資訊選單、按鈕選單、底部橫條、
   * 提示橫條、Toast，浮動鈕本身、跑馬燈條、搖桿、馬力拉條、白點準心都留著；
   * 隱藏時搖桿、馬力拉條、鍵盤、3D 儀表按鈕照樣能用，開車／騎車的操作不會被藏掉。
   */
  private setHideAll(hidden: boolean): void {
    this.hudHidden = hidden;
    document.body.classList.toggle('hud-hide-all', hidden);
    const btn = this.btnHideAllEl;
    if (!btn) return;
    btn.textContent = hidden ? '👁' : '🙈';
    btn.title = hidden ? '顯示所有訊息' : '隱藏所有訊息';
    btn.setAttribute('aria-expanded', hidden ? 'false' : 'true');
  }

  private renderBottomBar(state: GameState, barKey: string): void {
    this.bottomBarEl.innerHTML = '';

    if (barKey.startsWith('driving:') || barKey === 'passenger') {
      // 開車底部面板全部拿掉（Mo 指定）：車燈／方向燈／雙閃移到駕駛座面板
      // 觸控開關，手煞車是面板下面的拉把，車速看儀表板。底部只剩右緣 ▽
      // 下選單三角（不在這條列裡，不受影響）；其他模式底部列照常。
      // 副駕同樣不顯示底部列，坐著看風景，下車用情境鍵。
      this.bottomBarEl.style.display = 'none';
      return;
    }
    this.bottomBarEl.style.display = '';

    if (barKey === 'biking') {
      const speedo = document.createElement('div');
      speedo.className = 'speedo-readout';
      speedo.innerHTML = `<span id="hud-speed-val" class="speedo-num">${state.speedKmh}</span><span class="speedo-unit">km/h</span>`;

      const hints = document.createElement('div');
      hints.className = 'drive-hints';
      hints.innerHTML =
        `<span><span class="kbd">WASD</span>騎乘轉向</span>` +
        `<span><span class="kbd">空白鍵</span>煞車/響鈴</span>` +
        `<span><span class="kbd">E</span>下車</span>` +
        `<span><span class="kbd">F</span>近車尾掛回車架</span>` +
        `<span><span class="kbd">V</span>視角</span>` +
        `<span><span class="kbd">滾輪</span>縮放</span>`;

      const touchHints = document.createElement('div');
      touchHints.className = 'touch-hints';
      touchHints.textContent = '👆 滑動畫面轉視角 • 🤏 雙指捏合縮放 • 左下搖桿騎乘';

      this.bottomBarEl.append(speedo, hints, touchHints);
      return;
    }

    if (barKey.startsWith('cabin:')) {
      const p = state.cabinPower;
      const items: { key: string; label: string; active: boolean; onClick: () => void }[] = [
        {
          key: '照明',
          label: p.interiorLightOn ? '吸頂燈：開' : '吸頂燈：關',
          active: p.interiorLightOn,
          onClick: () => this.callbacks.onToggleCabinLight(),
        },
        {
          key: '色盤',
          label: '車內燈光',
          active: false,
          onClick: () => this.callbacks.onOpenLightPanel(),
        },
        {
          key: '視聽',
          label: p.avPowerOn ? '電視音響：開' : '電視音響：關',
          active: p.avPowerOn,
          onClick: () => this.callbacks.onToggleCabinAV(),
        },
        {
          key: '水泵',
          label: p.faucetOn ? '水龍頭：開' : '水龍頭：關',
          active: p.faucetOn,
          onClick: () => this.callbacks.onToggleCabinFaucet(),
        },
        {
          key: 'R',
          label: '坐上駕駛座',
          active: false,
          onClick: () => this.callbacks.onEnterDriverSeat(),
        },
        {
          key: 'Q',
          label: '走出車廂',
          active: false,
          onClick: () => this.callbacks.onExitCabin(),
        },
      ];

      for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `gear-slot${item.active ? ' active' : ''}`;
        btn.innerHTML = `<span class="gear-key">${item.key}</span><span class="gear-label">${item.label}</span>`;
        btn.addEventListener('click', item.onClick);
        this.bottomBarEl.appendChild(btn);
      }
      // 帶上車設備清單（Mo 2026-12-24）：車廂底部接著一整排這次
      // 帶上車的設備按鈕，跟露營地步行底部列同一份清單；還沒裝車
      // 時顯示全部器材預覽，點了會提示到營地才能擺放，不會沒反應。
      const gearSlots = JOURNEY_ITEMS
        .filter((item) => item.gear !== null)
        .filter((item) => state.journeyLoaded.length === 0 || state.journeyLoaded.includes(item.id));
      for (const item of gearSlots) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'gear-slot';
        btn.innerHTML = `<span class="gear-key">${item.icon}</span><span class="gear-label">${item.label}</span>`;
        btn.addEventListener('click', () => this.callbacks.onSelectGear(item.gear!));
        this.bottomBarEl.appendChild(btn);
      }
      return;
    }

    // 帳篷裡：底部只留三顆最常用的（營燈開關、睡墊收／鋪、走出帳篷），
    // 戶外器具欄在帳篷裡不能選，就不顯示，免得點了沒反應。
    // 睡墊也放一顆按鈕：帳篷裡空間小，白點要精準指到睡墊尾端才收得起來，
    // 跟營燈一樣，底部按鈕是隨時都點得到的另一條路。
    if (barKey.startsWith('tent:')) {
      const items: { key: string; label: string; active: boolean; onClick: () => void }[] = [
        {
          key: '💡',
          label: state.tentLightOn ? '營燈：開' : '營燈：關',
          active: state.tentLightOn,
          onClick: () => this.callbacks.onToggleTentLight(),
        },
        {
          key: '🛏',
          label: state.tentPadPlaced ? '睡墊：收起' : '睡墊：鋪好',
          active: state.tentPadPlaced,
          onClick: () => this.callbacks.onToggleTentPad(),
        },
        {
          key: 'Q',
          label: '走出帳篷',
          active: false,
          onClick: () => this.callbacks.onExitTent(),
        },
      ];
      for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `gear-slot${item.active ? ' active' : ''}`;
        btn.innerHTML = `<span class="gear-key">${item.key}</span><span class="gear-label">${item.label}</span>`;
        btn.addEventListener('click', item.onClick);
        this.bottomBarEl.appendChild(btn);
      }
      return;
    }

    if (barKey === 'guitar') {
      GUITAR_CHORDS.forEach((ch, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chord-btn';
        btn.textContent = `${idx + 1} ${ch.name}`;
        btn.addEventListener('click', () => this.callbacks.onStrumChord(idx));
        this.bottomBarEl.appendChild(btn);
      });

      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'gear-slot';
      backBtn.innerHTML = `<span class="gear-key">G</span><span class="gear-label">收起吉他</span>`;
      backBtn.addEventListener('click', () => this.callbacks.onSelectGear('none'));
      this.bottomBarEl.appendChild(backBtn);
      return;
    }

    // Walking / Sitting Camping Gear Hotbar：由倉庫入庫清單產生。
    // 旅程抵達營地後只顯示這次勾選並帶來的器材；直接進營地則全部可用。
    const slots = JOURNEY_ITEMS
      .filter((item) => item.gear !== null)
      .filter((item) => state.journeyStage !== 'arrived' || state.journeyLoaded.includes(item.id))
      .map((item) => ({ key: item.hotkey, label: item.gear === 'drone' || item.gear === 'pano360' ? `${item.icon} ${item.label}` : item.label, gear: item.gear! }));

    for (const s of slots) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `gear-slot${state.selectedGear === s.gear ? ' active' : ''}`;
      btn.innerHTML = `<span class="gear-key">${s.key}</span><span class="gear-label">${s.label}</span>`;
      btn.addEventListener('click', () => {
        this.callbacks.onSelectGear(state.selectedGear === s.gear ? 'none' : s.gear);
      });
      this.bottomBarEl.appendChild(btn);
    }
  }
}
