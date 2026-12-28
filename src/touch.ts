import type { PlayerMode } from './types';
import { detectInitialInputMode } from './inputMode';

export interface TouchInputState {
  moveX: number;    // -1 (left) .. +1 (right)
  moveY: number;    // -1 (backward) .. +1 (forward)
  throttle: number; // -1 (reverse) .. +1 (forward)
  steer: number;    // -1 (right) .. +1 (left), matching vehicle.ts/bike.ts convention
  brake: boolean;
  sprint: boolean;
  powerLimit: number; // 0.2..1.0 單車馬力上限（貼著搖桿邊緣的半圓拉條），預設 0.7
  drivePowerLimit: number; // 0.2..1.0 露營車馬力上限（同一條半圓拉條，開車模式），預設 0.7（汽車也太快，要能調慢）
  walkPowerLimit: number; // 0.2..1.0 走路馬力上限（同一條半圓拉條，走路模式），預設 0.7（走路沒有拉條會比開車還快）
}

export interface TouchActionDef {
  id: string;
  label: string;
  variant?: 'primary' | 'secondary' | 'accent' | 'danger';
  onPress: () => void;
}

export interface TouchControlsCallbacks {
  onBikeBell?: () => void;
  onUserGesture?: () => void;
  /** 左下操縱桿被碰到（2026-12-15 Mo：碰操縱桿即接管取消自動駕駛）。 */
  onJoystickTouch?: () => void;
}

export function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  // 單一判斷來源：與 InputModeManager 共用同一套自動辨識邏輯
  return detectInitialInputMode() === 'touch';
}

export class TouchControls {
  public readonly input: TouchInputState = {
    moveX: 0,
    moveY: 0,
    throttle: 0,
    steer: 0,
    brake: false,
    sprint: false,
    powerLimit: 0.7,
    drivePowerLimit: 0.7,
    walkPowerLimit: 0.7,
  };

  private rootEl: HTMLElement;
  private leftZoneEl: HTMLElement;
  private rightZoneEl: HTMLElement;
  private actionsStackEl: HTMLElement;
  private pedalsEl: HTMLElement;

  // Joystick elements & state
  private joyBaseEl: HTMLElement;
  private joyKnobEl: HTMLElement;
  private joyPointerId: number | null = null;
  private joyCenterX = 0;
  private joyCenterY = 0;
  private readonly joyMaxRadius = 46;

  // Compact semicircular power slider hugging the joystick edge (driving +
  // biking + walking; each mode remembers its own power limit separately)
  private joyColEl: HTMLElement;
  private powerWrapEl: HTMLElement;
  private powerHitEl: SVGPathElement | null = null;
  private powerTrackEl: SVGPathElement | null = null;
  private powerFillEl: SVGPathElement | null = null;
  private powerKnobEl: SVGCircleElement | null = null;
  private powerLabelEl: SVGTextElement | null = null;
  private powerPointerId: number | null = null;
  // 半圓弧幾何（SVG viewBox 0 0 160 170）：圓心與搖桿圓心重合，
  // 半徑只比搖桿外緣大一點，弧線緊貼搖桿下半圈，不再浮在下方。
  private readonly powerArcCx = 80;
  private readonly powerArcCy = 68;
  private readonly powerArcR = 71;

  // Steering buttons & state
  private steerWrapEl: HTMLElement;
  private btnSteerLeft: HTMLButtonElement;
  private btnSteerRight: HTMLButtonElement;
  private steerLeftPointers = new Set<number>();
  private steerRightPointers = new Set<number>();

  // Pedal buttons & state
  private btnGas: HTMLButtonElement;
  private btnReverse: HTMLButtonElement;
  private btnBrake: HTMLButtonElement;
  private gasPointers = new Set<number>();
  private reversePointers = new Set<number>();
  private brakePointers = new Set<number>();

  private enabled = false;
  private visible = false;
  private currentMode: PlayerMode = 'driving';
  private lastActionSig = '';
  private actionHandlers = new Map<string, () => void>();
  private callbacks: TouchControlsCallbacks;

  constructor(callbacks: TouchControlsCallbacks = {}, opts: { initialEnabled?: boolean } = {}) {
    this.callbacks = callbacks;

    const existing = document.getElementById('touch-layer');
    this.rootEl = existing ?? document.createElement('div');
    this.rootEl.id = 'touch-layer';
    this.rootEl.className = 'touch-layer hud-hidden';
    if (!existing) {
      document.body.appendChild(this.rootEl);
    }

    // Left container: a single bottom-left joystick for every mode.
    // Walking / cabin: push to walk. Driving / biking: push up for throttle,
    // down for reverse, left/right to steer. The old steering pad and pedals
    // are retired (kept built but never displayed) so the iPad screen stays
    // minimal: one joystick, gestures, and contextual buttons only.
    this.leftZoneEl = document.createElement('div');
    this.leftZoneEl.className = 'touch-left-zone';

    // Virtual joystick for walking / cabin / driving / biking
    this.joyBaseEl = document.createElement('div');
    this.joyBaseEl.className = 'touch-joystick-base';
    this.joyBaseEl.setAttribute('aria-label', '移動搖桿');

    const joyHint = document.createElement('span');
    joyHint.className = 'touch-joystick-hint';
    joyHint.textContent = '移動';
    this.joyBaseEl.appendChild(joyHint);

    this.joyKnobEl = document.createElement('div');
    this.joyKnobEl.className = 'touch-joystick-knob';
    this.joyBaseEl.appendChild(this.joyKnobEl);

    // Compact power ring hugging the joystick's lower edge (driving + biking + walking).
    // Mo confirmed 2026-12-11: red track, orange knob; then asked for it smaller,
    // dim at rest and lit while touched. The visible arc is slim, but an invisible
    // wide hit path keeps it easy to grab without blocking the joystick centre.
    // 左端最小馬力 20%，右端最大 100%，預設 70%；百分比小字放在弧線下方。
    this.powerWrapEl = document.createElement('div');
    this.powerWrapEl.className = 'touch-power-wrap';
    this.powerWrapEl.setAttribute('aria-label', '馬力調整：沿搖桿邊緣拖曳');
    this.powerWrapEl.innerHTML = `
      <svg viewBox="0 0 160 170" aria-hidden="true">
        <defs>
          <radialGradient id="powerKnobGrad" cx="35%" cy="32%" r="75%">
            <stop offset="0%" stop-color="#ffd996"/>
            <stop offset="55%" stop-color="#f08a1d"/>
            <stop offset="100%" stop-color="#a85410"/>
          </radialGradient>
        </defs>
        <path class="touch-power-hit" d=""/>
        <path class="touch-power-track" d=""/>
        <path class="touch-power-fill" d=""/>
        <circle class="touch-power-tick" cx="9" cy="68" r="1.8"/>
        <circle class="touch-power-tick" cx="29.8" cy="118.2" r="1.8"/>
        <circle class="touch-power-tick" cx="80" cy="139" r="1.8"/>
        <circle class="touch-power-tick" cx="130.2" cy="118.2" r="1.8"/>
        <circle class="touch-power-tick" cx="151" cy="68" r="1.8"/>
        <rect class="touch-power-pill" x="49" y="147" width="62" height="19" rx="9.5"/>
        <text class="touch-power-label" x="80" y="160" text-anchor="middle">馬力 70%</text>
        <circle class="touch-power-knob" r="9" fill="url(#powerKnobGrad)" stroke="rgba(255,245,224,0.92)" stroke-width="1.6"/>
      </svg>`;
    this.powerHitEl = this.powerWrapEl.querySelector('.touch-power-hit') as SVGPathElement | null;
    this.powerTrackEl = this.powerWrapEl.querySelector('.touch-power-track') as SVGPathElement | null;
    this.powerFillEl = this.powerWrapEl.querySelector('.touch-power-fill') as SVGPathElement | null;
    this.powerKnobEl = this.powerWrapEl.querySelector('.touch-power-knob') as SVGCircleElement | null;
    this.powerLabelEl = this.powerWrapEl.querySelector('.touch-power-label') as SVGTextElement | null;
    this.powerHitEl?.setAttribute('d', this.arcPathD(1));
    this.powerTrackEl?.setAttribute('d', this.arcPathD(1));
    this.updatePowerArc();

    // Joystick + power ring share one compact box so the ring stays centred on it
    this.joyColEl = document.createElement('div');
    this.joyColEl.className = 'touch-joy-col';
    this.joyColEl.append(this.joyBaseEl, this.powerWrapEl);

    // Steering pad for driving / biking
    this.steerWrapEl = document.createElement('div');
    this.steerWrapEl.className = 'touch-steer-pad';

    this.btnSteerLeft = this.createHoldButton('◀', '左轉', 'touch-steer-btn');
    this.btnSteerRight = this.createHoldButton('▶', '右轉', 'touch-steer-btn');
    this.steerWrapEl.append(this.btnSteerLeft, this.btnSteerRight);

    this.leftZoneEl.append(this.joyColEl, this.steerWrapEl);

    // Right container (contextual action buttons + driving/biking pedals)
    this.rightZoneEl = document.createElement('div');
    this.rightZoneEl.className = 'touch-right-zone';

    this.actionsStackEl = document.createElement('div');
    this.actionsStackEl.className = 'touch-actions-stack';

    this.pedalsEl = document.createElement('div');
    this.pedalsEl.className = 'touch-pedals-pad';

    this.btnBrake = this.createHoldButton('🅿', '手煞車', 'touch-pedal-btn touch-pedal-brake');
    this.btnReverse = this.createHoldButton('▼', '倒車', 'touch-pedal-btn touch-pedal-rev');
    this.btnGas = this.createHoldButton('▲', '油門', 'touch-pedal-btn touch-pedal-gas');
    this.pedalsEl.append(this.btnBrake, this.btnReverse, this.btnGas);

    this.rightZoneEl.append(this.actionsStackEl, this.pedalsEl);

    this.rootEl.innerHTML = '';
    this.rootEl.append(this.leftZoneEl, this.rightZoneEl);

    this.bindJoystickEvents();
    this.bindPowerArcEvents();
    this.bindHoldButton(this.btnSteerLeft, this.steerLeftPointers);
    this.bindHoldButton(this.btnSteerRight, this.steerRightPointers);
    this.bindHoldButton(this.btnGas, this.gasPointers);
    this.bindHoldButton(this.btnReverse, this.reversePointers);
    this.bindHoldButton(this.btnBrake, this.brakePointers, () => {
      if (this.currentMode === 'biking') {
        this.callbacks.onBikeBell?.();
      }
    });

    // Prevent Safari iPadOS pinch-zoom gestures from hijacking gameplay
    const preventGesture = (e: Event) => {
      if (this.visible) e.preventDefault();
    };
    window.addEventListener('gesturestart', preventGesture, { passive: false });
    window.addEventListener('gesturechange', preventGesture, { passive: false });
    window.addEventListener('blur', () => this.resetInputs());

    // 初始模式由 InputModeManager 決定並傳入（自動辨識）；沒傳時才用舊的即時偵測
    this.setEnabled(opts.initialEnabled ?? detectTouchDevice());
  }

  private createHoldButton(icon: string, label: string, className: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.innerHTML = `<span class="touch-btn-icon">${icon}</span><span class="touch-btn-text">${label}</span>`;
    return btn;
  }

  private bindHoldButton(
    btn: HTMLButtonElement,
    pointerSet: Set<number>,
    onDown?: () => void
  ): void {
    const release = (e: PointerEvent) => {
      if (!pointerSet.has(e.pointerId)) return;
      pointerSet.delete(e.pointerId);
      if (pointerSet.size === 0) {
        btn.classList.remove('pressed');
      }
      this.syncDrivingInputs();
    };

    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onUserGesture?.();
      pointerSet.add(e.pointerId);
      btn.classList.add('pressed');
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture unsupported
      }
      if (pointerSet.size === 1) onDown?.();
      this.syncDrivingInputs();
    });

    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
  }

  private bindJoystickEvents(): void {
    const updateFromPointer = (clientX: number, clientY: number) => {
      const dx = clientX - this.joyCenterX;
      const dy = clientY - this.joyCenterY;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, this.joyMaxRadius);
      const angle = dist > 0.001 ? Math.atan2(dy, dx) : 0;
      const ox = Math.cos(angle) * clamped;
      const oy = Math.sin(angle) * clamped;

      this.joyKnobEl.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0)`;

      const norm = clamped / this.joyMaxRadius;
      if (norm < 0.12) {
        this.input.moveX = 0;
        this.input.moveY = 0;
        this.input.throttle = 0;
        this.input.steer = 0;
        this.input.brake = false;
        this.input.sprint = false;
      } else if (this.currentMode === 'driving' || this.currentMode === 'biking') {
        // Driving / biking on the same joystick: up = throttle, down = reverse,
        // left/right = steer (steer sign matches the old steering buttons:
        // push right steers right, i.e. negative steer).
        this.input.moveX = 0;
        this.input.moveY = 0;
        this.input.throttle = -oy / this.joyMaxRadius;
        this.input.steer = -ox / this.joyMaxRadius;
        this.input.brake = false;
        this.input.sprint = false;
      } else {
        this.input.moveX = ox / this.joyMaxRadius;
        this.input.moveY = -oy / this.joyMaxRadius;
        this.input.throttle = 0;
        this.input.steer = 0;
        this.input.brake = false;
        this.input.sprint = norm > 0.9;
      }
    };

    const endJoystick = (e: PointerEvent) => {
      if (this.joyPointerId !== e.pointerId) return;
      this.joyPointerId = null;
      this.joyBaseEl.classList.remove('active');
      this.joyKnobEl.style.transform = 'translate3d(0, 0, 0)';
      this.input.moveX = 0;
      this.input.moveY = 0;
      this.input.throttle = 0;
      this.input.steer = 0;
      this.input.brake = false;
      this.input.sprint = false;
    };

    this.joyBaseEl.addEventListener('pointerdown', (e) => {
      if (this.joyPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onUserGesture?.();
      this.callbacks.onJoystickTouch?.();
      this.joyPointerId = e.pointerId;
      const rect = this.joyBaseEl.getBoundingClientRect();
      this.joyCenterX = rect.left + rect.width * 0.5;
      this.joyCenterY = rect.top + rect.height * 0.5;
      this.joyBaseEl.classList.add('active');
      try {
        this.joyBaseEl.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      updateFromPointer(e.clientX, e.clientY);
    });

    this.joyBaseEl.addEventListener('pointermove', (e) => {
      if (this.joyPointerId !== e.pointerId) return;
      e.preventDefault();
      updateFromPointer(e.clientX, e.clientY);
    });

    this.joyBaseEl.addEventListener('pointerup', endJoystick);
    this.joyBaseEl.addEventListener('pointercancel', endJoystick);
    this.joyBaseEl.addEventListener('lostpointercapture', endJoystick);
    // 手指滑到螢幕邊緣外放開時 iPad 可能不送 pointerup 到搖桿，
    // 旋鈕卡在邊邊回不來、人物亂衝（2026-12-17 Mo）：全域放開／取消／
    // 失焦都強制回中歸零。
    window.addEventListener('pointerup', endJoystick);
    window.addEventListener('pointercancel', endJoystick);
    window.addEventListener('blur', () => {
      if (this.joyPointerId !== null) endJoystick({ pointerId: this.joyPointerId } as PointerEvent);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.joyPointerId !== null)
        endJoystick({ pointerId: this.joyPointerId } as PointerEvent);
    });
  }

  // --- Compact power ring on the joystick edge (red arc, orange knob) ---
  // 弧上位置 frac 0 = 左端（最小馬力 20%），frac 1 = 右端（最大馬力 100%）
  private arcPoint(frac: number): { x: number; y: number } {
    const a = ((180 - 180 * frac) * Math.PI) / 180;
    return {
      x: this.powerArcCx + this.powerArcR * Math.cos(a),
      y: this.powerArcCy + this.powerArcR * Math.sin(a),
    };
  }

  // 從左端沿弧線到 fracEnd 的折線路徑（用三角函數直接算點，不用 SVG arc 旗標）
  private arcPathD(fracEnd: number): string {
    const steps = Math.max(2, Math.round(fracEnd * 30));
    let d = '';
    for (let i = 0; i <= steps; i++) {
      const p = this.arcPoint((fracEnd * i) / steps);
      d += `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
    }
    return d.trim();
  }

  // 開車、騎車、走路各記自己的馬力：同一個拉條，切換模式就換成該模式的數字。
  private activePowerLimit(): number {
    if (this.currentMode === 'driving') return this.input.drivePowerLimit;
    if (this.currentMode === 'walking') return this.input.walkPowerLimit;
    return this.input.powerLimit;
  }

  private setActivePowerLimit(v: number): void {
    if (this.currentMode === 'driving') {
      this.input.drivePowerLimit = v;
    } else if (this.currentMode === 'walking') {
      this.input.walkPowerLimit = v;
    } else {
      this.input.powerLimit = v;
    }
  }

  private powerFrac(): number {
    return (this.activePowerLimit() - 0.2) / 0.8;
  }

  private updatePowerArc(): void {
    const frac = this.powerFrac();
    this.powerFillEl?.setAttribute('d', this.arcPathD(frac));
    const p = this.arcPoint(frac);
    this.powerKnobEl?.setAttribute('cx', p.x.toFixed(1));
    this.powerKnobEl?.setAttribute('cy', p.y.toFixed(1));
    if (this.powerLabelEl) {
      this.powerLabelEl.textContent = `馬力 ${Math.round(this.activePowerLimit() * 100)}%`;
    }
  }

  // 手指／滑鼠位置換算成弧上位置：以弧圓心為準，下半圓角度 180°（左）→ 0°（右）
  private setPowerFromPointer(clientX: number, clientY: number): void {
    const svg = this.powerWrapEl.querySelector('svg');
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const x = ((clientX - rect.left) / rect.width) * 160;
    const y = ((clientY - rect.top) / rect.height) * 170;
    const dx = x - this.powerArcCx;
    const dy = y - this.powerArcCy;
    let frac: number;
    if (dy <= 0) {
      // 在圓心上方：貼到最近的一端
      frac = dx < 0 ? 0 : 1;
    } else {
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI; // 0..180 沿下半圓
      frac = (180 - angle) / 180;
    }
    frac = Math.min(1, Math.max(0, frac));
    this.setActivePowerLimit(0.2 + 0.8 * frac);
    this.updatePowerArc();
  }

  private bindPowerArcEvents(): void {
    this.powerWrapEl.addEventListener('pointerdown', (e) => {
      if (this.powerPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onUserGesture?.();
      this.powerPointerId = e.pointerId;
      this.powerWrapEl.classList.add('active');
      try {
        // Capture on the hit path / knob that actually received the touch;
        // move/up still bubble to the wrap. This keeps a second finger on
        // the joystick fully independent.
        (e.target as Element).setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture unsupported
      }
      this.setPowerFromPointer(e.clientX, e.clientY);
    });

    this.powerWrapEl.addEventListener('pointermove', (e) => {
      if (this.powerPointerId !== e.pointerId) return;
      e.preventDefault();
      this.setPowerFromPointer(e.clientX, e.clientY);
    });

    const endPowerDrag = (e: PointerEvent) => {
      if (this.powerPointerId !== e.pointerId) return;
      this.powerPointerId = null;
      this.powerWrapEl.classList.remove('active');
    };
    this.powerWrapEl.addEventListener('pointerup', endPowerDrag);
    this.powerWrapEl.addEventListener('pointercancel', endPowerDrag);
    this.powerWrapEl.addEventListener('lostpointercapture', endPowerDrag);
  }

  private syncDrivingInputs(): void {
    let steer = 0;
    if (this.steerLeftPointers.size > 0) steer += 1;
    if (this.steerRightPointers.size > 0) steer -= 1;
    this.input.steer = steer;

    let throttle = 0;
    if (this.gasPointers.size > 0) throttle += 1;
    if (this.reversePointers.size > 0) throttle -= 1;
    this.input.throttle = throttle;

    this.input.brake = this.brakePointers.size > 0;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    document.body.classList.toggle('touch-active', enabled && this.visible);
    this.rootEl.classList.toggle('hud-hidden', !(enabled && this.visible));
    if (!enabled) {
      this.resetInputs();
    }
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    document.body.classList.toggle('touch-active', this.enabled && visible);
    this.rootEl.classList.toggle('hud-hidden', !(this.enabled && visible));
    if (!visible) {
      this.resetInputs();
    }
  }

  public resetInputs(): void {
    this.joyPointerId = null;
    this.powerPointerId = null;
    this.powerWrapEl.classList.remove('active');
    this.joyBaseEl.classList.remove('active');
    this.joyKnobEl.style.transform = 'translate3d(0, 0, 0)';
    this.steerLeftPointers.clear();
    this.steerRightPointers.clear();
    this.gasPointers.clear();
    this.reversePointers.clear();
    this.brakePointers.clear();
    this.btnSteerLeft.classList.remove('pressed');
    this.btnSteerRight.classList.remove('pressed');
    this.btnGas.classList.remove('pressed');
    this.btnReverse.classList.remove('pressed');
    this.btnBrake.classList.remove('pressed');
    this.input.moveX = 0;
    this.input.moveY = 0;
    this.input.throttle = 0;
    this.input.steer = 0;
    this.input.brake = false;
    this.input.sprint = false;
  }

  public update(mode: PlayerMode, actions: TouchActionDef[]): void {
    const modeChanged = mode !== this.currentMode;
    if (modeChanged) {
      this.currentMode = mode;
      this.resetInputs();
    }

    // One bottom-left joystick in every mode; the steering pad and pedals
    // stay hidden so driving uses the same joystick as walking.
    const isVehicle = mode === 'driving' || mode === 'biking';
    // 副駕坐著看風景，不用搖桿（也不能開車），藏起來畫面乾淨。
    this.joyBaseEl.style.display = mode === 'passenger' ? 'none' : 'flex';
    // 貼邊馬力拉條在開車、騎車、走路（包含牽車，牽車時模式仍是 walking）都顯示，車廂／主頁都藏起來。
    // 開車、騎車、走路各記自己的馬力（resetInputs 不動三個馬力值），切換模式回來還在；
    // 切換模式時重畫弧線，顯示該模式的馬力。
    this.powerWrapEl.style.display = mode === 'biking' || mode === 'driving' || mode === 'walking' ? 'block' : 'none';
    if (modeChanged) this.updatePowerArc();
    this.joyBaseEl.setAttribute('aria-label', isVehicle ? '駕駛搖桿' : '移動搖桿');
    const joyHint = this.joyBaseEl.querySelector('.touch-joystick-hint');
    if (joyHint) joyHint.textContent = isVehicle ? '駕駛' : '移動';
    this.steerWrapEl.style.display = 'none';
    this.pedalsEl.style.display = 'none';

    if (mode === 'biking') {
      const gasText = this.btnGas.querySelector('.touch-btn-text');
      const revText = this.btnReverse.querySelector('.touch-btn-text');
      const brkIcon = this.btnBrake.querySelector('.touch-btn-icon');
      const brkText = this.btnBrake.querySelector('.touch-btn-text');
      if (gasText) gasText.textContent = '踩踏';
      if (revText) revText.textContent = '倒退';
      if (brkIcon) brkIcon.textContent = '🔔';
      if (brkText) brkText.textContent = '煞車鈴';
    } else if (mode === 'driving') {
      const gasText = this.btnGas.querySelector('.touch-btn-text');
      const revText = this.btnReverse.querySelector('.touch-btn-text');
      const brkIcon = this.btnBrake.querySelector('.touch-btn-icon');
      const brkText = this.btnBrake.querySelector('.touch-btn-text');
      if (gasText) gasText.textContent = '油門';
      if (revText) revText.textContent = '倒車';
      if (brkIcon) brkIcon.textContent = '🅿';
      if (brkText) brkText.textContent = '手煞車';
    }

    // Update handlers map every frame so closures stay fresh
    this.actionHandlers.clear();
    for (const a of actions) {
      this.actionHandlers.set(a.id, a.onPress);
    }

    // 全域引導手指（Mo 2026-12-13）：同一時間只突出當前最重要的一個指令，
    // 指令完成、按鈕換了，手指自動移到下一個；按鈕被選單收起時改由提示欄手指引導。
    const guideBtn = document.querySelector('#hud-context-cluster .guide-target') as HTMLElement | null;
    document.body.classList.toggle('has-guide-action', Boolean(guideBtn && guideBtn.offsetParent !== null));

    // Only rebuild contextual buttons DOM when labels/variants change
    const sig = actions.map((a) => `${a.id}:${a.label}:${a.variant ?? 'secondary'}`).join('|');
    if (sig === this.lastActionSig) return;
    this.lastActionSig = sig;

    // 情境鍵（停車下車／切換視角／切換視角……）固定放在按鈕選單左端的
    // #hud-context-cluster，不進流動區：常用重要的按鈕永遠在同一個位置，
    // 好找、好點，不會被流動帶走；舊的右邊那疊只留作後備（找不到固定區時才用）。
    const contextCluster = document.getElementById('hud-context-cluster');
    const target = contextCluster ?? this.actionsStackEl;
    this.actionsStackEl.innerHTML = '';
    if (contextCluster) contextCluster.innerHTML = '';
    const guideId = (actions.find((a) => a.variant === 'primary') ?? actions[0])?.id;
    for (const a of actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `touch-action-btn touch-action-${a.variant ?? 'secondary'}${a.id === guideId ? ' guide-target' : ''}`;
      btn.textContent = a.label;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onUserGesture?.();
        btn.classList.add('pressed');
        // 按下就執行（2026-12-25 Mo 全面檢修：點什麼都打不開）：
        // 情境鍵每幀依瞄準重算，手指按下到放開之間只要指令集合
        // 變了，DOM 就重建、舊按鈕被移除，pointerup 永遠收不到，
        // 點了像沒反應。按下即執行，pointerup 只清按壓狀態不重複。
        btn.dataset.firedAt = String(performance.now());
        this.actionHandlers.get(a.id)?.();
      });
      // 鍵盤／輔助點擊沒有 pointerdown：click 補執行，但手指點按
      // 後緊跟的合成 click（400ms 內）不重複執行。
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (performance.now() - Number(btn.dataset.firedAt ?? 0) < 400) return;
        this.actionHandlers.get(a.id)?.();
      });
      const clearPress = () => btn.classList.remove('pressed');
      btn.addEventListener('pointerup', (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearPress();
      });
      btn.addEventListener('pointercancel', clearPress);
      btn.addEventListener('pointerleave', clearPress);
      target.appendChild(btn);
    }
  }
}
