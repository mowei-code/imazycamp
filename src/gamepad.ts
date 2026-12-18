/**
 * 真實硬體搖桿／手把支援（Gamepad API，2026-12-15 Mo 指定 Logitech）。
 *
 * 支援範圍：
 * - Logitech F310 / F510 / F710（背後切 X = XInput，瀏覽器給 standard
 *   mapping，LT/RT 是類比扳機；切 D = DirectInput 時 mapping 非標準、
 *   按鈕順序重排、扳機變數位，本模組也做對應並提示切回 X）。
 * - Logitech 飛行搖桿（Extreme 3D Pro 等單桿）：X/Y 駕駛移動、
 *   扭轉軸轉視角、油門滑桿當油門。
 * - 其他 standard mapping 手把（Xbox / PlayStation / MFi）同樣可用。
 *
 * 校準：連上後前約 0.5 秒取樣靜止中心（搖桿放著別動），之後用
 * 放射狀死區＋重新縮放＋輕微指數曲線，小推精準、大推到位，
 * 不會因為中心漂移自己走路／轉向。
 */

export type GamepadButtonName =
  | 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'lt' | 'rt'
  | 'back' | 'start' | 'l3' | 'r3'
  | 'dup' | 'ddown' | 'dleft' | 'dright' | 'home';

export interface HardwareGamepadState {
  connected: boolean;
  id: string;
  /** 顯示用短名（去掉 Vendor/Product 尾巴） */
  label: string;
  isLogitech: boolean;
  isFlightStick: boolean;
  mapping: string;
  /** 左搖桿（已校準＋死區＋曲線），-1..1；ly 上推為負（同 Gamepad API） */
  lx: number;
  ly: number;
  /** 右搖桿（飛行搖桿 = 扭轉軸，ry 恆 0） */
  rx: number;
  ry: number;
  /** 類比扳機 0..1（D 模式為數位 0/1） */
  lt: number;
  rt: number;
  /** 飛行搖桿油門滑桿 -1..1（上推到底 = 1）；一般手把恆 0 */
  throttleAxis: number;
  /** 目前按住的按鈕 */
  held: ReadonlySet<GamepadButtonName>;
  /** 這一幀剛按下的按鈕（邊緣觸發） */
  pressed: GamepadButtonName[];
}

export const EMPTY_GAMEPAD_STATE: HardwareGamepadState = {
  connected: false,
  id: '',
  label: '',
  isLogitech: false,
  isFlightStick: false,
  mapping: '',
  lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, throttleAxis: 0,
  held: new Set(),
  pressed: [],
};

const STANDARD_BUTTONS: GamepadButtonName[] = [
  'a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt',
  'back', 'start', 'l3', 'r3', 'dup', 'ddown', 'dleft', 'dright', 'home',
];

/**
 * Logitech F310/F510/F710 的 D（DirectInput）模式：按鈕依實體編號 1..12
 * 排列（1=X、2=A、3=B、4=Y、5=LB、6=RB、7=LT、8=RT、9=Back、
 * 10=Start、11=L3、12=R3），十字鍵走 POV hat 軸（axis 9）。
 */
const LOGITECH_DINPUT_BUTTONS: GamepadButtonName[] = [
  'x', 'a', 'b', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start', 'l3', 'r3',
];

export function isLogitechId(id: string): boolean {
  return /logitech|046d/i.test(id);
}

export function isFlightStickId(id: string): boolean {
  return /extreme|attack\s*3|force\s*3d|flight|joystick|freedom/i.test(id);
}

export function gamepadLabel(id: string): string {
  const clean = id
    .replace(/\s*\(Vendor:.*$/i, '')
    .replace(/\s*\(STANDARD GAMEPAD.*$/i, '')
    .trim();
  return clean || '手把';
}

/** 放射狀死區＋重新縮放＋指數曲線：死區外從 0 平滑長到 1。 */
export function applyDeadzone(
  x: number,
  y: number,
  deadzone: number,
  exponent = 1.25
): { x: number; y: number } {
  const mag = Math.hypot(x, y);
  if (mag <= deadzone || mag === 0) return { x: 0, y: 0 };
  const scaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
  const curved = Math.pow(scaled, exponent);
  const k = curved / mag;
  return { x: x * k, y: y * k };
}

/** POV hat 軸（D 模式十字鍵）：-1=上，順時針每 45° 加 2/7，>1 或約 1.2857=沒按。 */
export function decodeHatAxis(v: number): GamepadButtonName[] {
  if (!Number.isFinite(v) || v > 1.01) return [];
  const step = Math.round((v + 1) / (2 / 7));
  const dirs: GamepadButtonName[][] = [
    ['dup'], ['dup', 'dright'], ['dright'], ['ddown', 'dright'],
    ['ddown'], ['ddown', 'dleft'], ['dleft'], ['dup', 'dleft'],
  ];
  return dirs[((step % 8) + 8) % 8] ?? [];
}

interface Calibration {
  key: string;
  samples: number;
  sum: [number, number, number, number];
  center: [number, number, number, number];
  done: boolean;
}

const CALIBRATION_SAMPLES = 30;

export class HardwareGamepad {
  private prevHeld = new Set<GamepadButtonName>();
  private calibration: Calibration | null = null;
  private lastKey = '';
  /** 連接狀態變化回呼（id 變化或斷線時觸發，含首次偵測） */
  onConnectionChange: ((state: HardwareGamepadState) => void) | null = null;

  private pickPad(): Gamepad | null {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    let pads: (Gamepad | null)[];
    try {
      pads = navigator.getGamepads();
    } catch {
      return null;
    }
    const live = pads.filter((p): p is Gamepad => Boolean(p && p.connected));
    if (live.length === 0) return null;
    // Mo 的 Logitech 優先，其次 standard mapping，再來第一支
    return (
      live.find((p) => isLogitechId(p.id)) ??
      live.find((p) => p.mapping === 'standard') ??
      live[0]
    );
  }

  poll(): HardwareGamepadState {
    const gp = this.pickPad();
    if (!gp) {
      if (this.lastKey !== '') {
        this.lastKey = '';
        this.prevHeld.clear();
        this.calibration = null;
        this.onConnectionChange?.(EMPTY_GAMEPAD_STATE);
      }
      return EMPTY_GAMEPAD_STATE;
    }

    const key = `${gp.index}:${gp.id}`;
    const isLogitech = isLogitechId(gp.id);
    const flightStick = isFlightStickId(gp.id);
    const standard = gp.mapping === 'standard';
    const axes = gp.axes ?? [];
    const axis = (i: number) => {
      const v = axes[i] ?? 0;
      return Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
    };

    // 原始軸位：standard 左(0,1) 右(2,3)；Logitech D 模式右搖桿在 (3,4)
    // （axis 2 是合併扳機軸）；飛行搖桿扭轉在 axis 2、油門滑桿 axis 3。
    let rawLx = axis(0);
    let rawLy = axis(1);
    let rawRx = 0;
    let rawRy = 0;
    let throttleAxis = 0;
    if (flightStick) {
      rawRx = axis(2);
      // 油門滑桿：上推到底 -1、下到底 +1 → 轉成上推 = +1
      throttleAxis = axes.length > 3 ? -axis(3) : 0;
      if (Math.abs(throttleAxis) < 0.08) throttleAxis = 0;
    } else if (!standard && isLogitech && axes.length >= 5) {
      rawRx = axis(3);
      rawRy = axis(4);
    } else {
      rawRx = axis(2);
      rawRy = axis(3);
    }

    // 中心校準：連上後取樣靜止位置（只收接近中心的樣本，推著搖桿
    // 連接也不會把推到底的位置誤當中心）
    if (!this.calibration || this.calibration.key !== key) {
      this.calibration = {
        key, samples: 0, sum: [0, 0, 0, 0], center: [0, 0, 0, 0], done: false,
      };
    }
    const cal = this.calibration;
    if (!cal.done) {
      const raw = [rawLx, rawLy, rawRx, rawRy];
      if (raw.every((v) => Math.abs(v) < 0.35)) {
        for (let i = 0; i < 4; i++) cal.sum[i] += raw[i];
        cal.samples++;
        if (cal.samples >= CALIBRATION_SAMPLES) {
          for (let i = 0; i < 4; i++) {
            cal.center[i] = Math.max(-0.25, Math.min(0.25, cal.sum[i] / cal.samples));
          }
          cal.done = true;
        }
      } else if (cal.samples >= 6) {
        // 使用者已經在推搖桿了：用已收到的靜止樣本先完成校準
        for (let i = 0; i < 4; i++) {
          cal.center[i] = Math.max(-0.25, Math.min(0.25, cal.sum[i] / cal.samples));
        }
        cal.done = true;
      }
    }
    const [cx, cy, crx, cry] = cal.done ? cal.center : [0, 0, 0, 0];
    const left = applyDeadzone(rawLx - cx, rawLy - cy, 0.14);
    const right = flightStick
      ? applyDeadzone(rawRx - crx, 0, 0.16, 1.1)
      : applyDeadzone(rawRx - crx, rawRy - cry, 0.12, 1.35);

    // 按鈕
    const held = new Set<GamepadButtonName>();
    const names = !standard && isLogitech && !flightStick
      ? LOGITECH_DINPUT_BUTTONS
      : STANDARD_BUTTONS;
    let lt = 0;
    let rt = 0;
    (gp.buttons ?? []).forEach((btn, i) => {
      const name = names[i];
      if (!name || !btn) return;
      const value = typeof btn.value === 'number' ? btn.value : btn.pressed ? 1 : 0;
      if (name === 'lt') lt = Math.max(lt, value);
      if (name === 'rt') rt = Math.max(rt, value);
      if (btn.pressed || value > 0.5) held.add(name);
    });
    // D 模式十字鍵是 POV hat 軸
    if (!standard && axes.length > 9) {
      for (const dir of decodeHatAxis(axis(9))) held.add(dir);
    }
    // 飛行搖桿：扳機鈕（button 0）當 A 互動，其餘照 standard 順序
    const pressed: GamepadButtonName[] = [];
    for (const name of held) {
      if (!this.prevHeld.has(name)) pressed.push(name);
    }
    this.prevHeld = held;

    const state: HardwareGamepadState = {
      connected: true,
      id: gp.id,
      label: gamepadLabel(gp.id),
      isLogitech,
      isFlightStick: flightStick,
      mapping: gp.mapping ?? '',
      lx: left.x,
      ly: left.y,
      rx: right.x,
      ry: right.y,
      lt,
      rt,
      throttleAxis,
      held,
      pressed,
    };
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.onConnectionChange?.(state);
    }
    return state;
  }

  /** 震動回饋（F510/F710 等有馬達的型號；F310 無馬達會靜默略過） */
  rumble(strong: number, weak: number, durationMs: number): void {
    const gp = this.pickPad() as (Gamepad & {
      vibrationActuator?: {
        playEffect: (type: string, params: Record<string, number>) => Promise<string>;
      };
    }) | null;
    try {
      void gp?.vibrationActuator?.playEffect('dual-rumble', {
        duration: durationMs,
        strongMagnitude: Math.max(0, Math.min(1, strong)),
        weakMagnitude: Math.max(0, Math.min(1, weak)),
      });
    } catch {
      // 不支援震動就略過
    }
  }
}
