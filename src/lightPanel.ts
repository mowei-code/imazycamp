export interface LightPanelCallbacks {
  onColorChange: (hexColor: string) => void;
  onBrightnessChange: (brightness: number) => void;
  onTogglePower: () => void;
  onResetWarmWhite: () => void;
  onClose: () => void;
}

interface ColorPreset {
  name: string;
  hex: string;
}

const COLOR_PRESETS: ColorPreset[] = [
  { name: '暖白', hex: '#ffdca0' },
  { name: '營火琥珀', hex: '#ff9a42' },
  { name: '海岸冰藍', hex: '#72d2ff' },
  { name: '森林微綠', hex: '#72e8a4' },
  { name: '星夜紫霞', hex: '#d08aff' },
];

function hsvToHex(hDeg: number, s: number, v: number): string {
  const h = ((hDeg % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) {
    r = c; g = x; b = 0;
  } else if (h < 120) {
    r = x; g = c; b = 0;
  } else if (h < 180) {
    r = 0; g = c; b = x;
  } else if (h < 240) {
    r = 0; g = x; b = c;
  } else if (h < 300) {
    r = x; g = 0; b = c;
  } else {
    r = c; g = 0; b = x;
  }
  const toHex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { h: 38, s: 0.37, v: 1 };
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 1e-5) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max <= 1e-5 ? 0 : d / max;
  return { h, s, v: max };
}

/**
 * Diegetic RV Circular Color Wheel popup (圓形色盤) for adjusting campervan interior light
 * color, brightness, and power state on both mouse and iPad touch.
 */
export class CabinLightPanelUI {
  private modalEl: HTMLElement;
  private cardEl: HTMLElement;
  private wheelCanvas: HTMLCanvasElement;
  private wheelCtx: CanvasRenderingContext2D | null;
  private wheelKnobEl: HTMLElement;
  private swatchEl: HTMLElement;
  private brightnessSlider: HTMLInputElement;
  private brightnessValueEl: HTMLElement;
  private btnPowerEl: HTMLButtonElement;
  private btnResetEl: HTMLButtonElement;
  private btnCloseTopEl: HTMLButtonElement;
  private btnDoneEl: HTMLButtonElement;
  private presetsWrapEl: HTMLElement;
  private powerSummaryEl: HTMLElement | null;

  private callbacks: LightPanelCallbacks;
  private visible = false;
  private wheelPointerId: number | null = null;
  private currentHue = 38;
  private currentSat = 0.37;
  private currentHex = '#ffdca0';
  private currentBrightness = 0.85;
  private currentOn = true;

  private readonly wheelCssSize = 168; // 第一人稱電源觸控螢幕不要太大、不蓋滿（Mo 2026-12-24）

  constructor(callbacks: LightPanelCallbacks) {
    this.callbacks = callbacks;

    this.modalEl = document.getElementById('light-wheel-modal')!;
    this.cardEl = document.getElementById('light-wheel-card')!;
    this.wheelCanvas = document.getElementById('light-wheel-canvas') as HTMLCanvasElement;
    this.wheelCtx = this.wheelCanvas.getContext('2d');
    this.wheelKnobEl = document.getElementById('light-wheel-knob')!;
    this.swatchEl = document.getElementById('light-color-swatch')!;
    this.brightnessSlider = document.getElementById('light-brightness-slider') as HTMLInputElement;
    this.brightnessValueEl = document.getElementById('light-brightness-val')!;
    this.btnPowerEl = document.getElementById('btn-light-power') as HTMLButtonElement;
    this.btnResetEl = document.getElementById('btn-light-reset') as HTMLButtonElement;
    this.btnCloseTopEl = document.getElementById('btn-light-close') as HTMLButtonElement;
    this.btnDoneEl = document.getElementById('btn-light-done') as HTMLButtonElement;
    this.presetsWrapEl = document.getElementById('light-presets-row')!;
    this.powerSummaryEl = document.getElementById('light-power-summary');

    this.renderWheelBitmap();
    this.buildPresetButtons();
    this.bindEvents();
    this.syncState(this.currentHex, this.currentBrightness, this.currentOn);
  }

  public isOpen(): boolean {
    return this.visible;
  }

  /** 電力分析摘要與燈光盤同框（Mo 2026-12-25）：main 餵即時太陽能／
   *  淨功率／負載／電池清水，彈窗上方常顯，不再只剩燈光盤。 */
  public setPowerSummary(html: string): void {
    if (this.powerSummaryEl) this.powerSummaryEl.innerHTML = html;
  }

  public open(hexColor: string, brightness: number, on: boolean): void {
    this.visible = true;
    this.syncState(hexColor, brightness, on);
    this.modalEl.classList.remove('hud-hidden');
  }

  public close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.wheelPointerId = null;
    this.modalEl.classList.add('hud-hidden');
  }

  public syncState(hexColor: string, brightness: number, on: boolean): void {
    this.currentHex = hexColor;
    this.currentBrightness = Math.max(0.05, Math.min(1.0, brightness));
    this.currentOn = on;

    const hsv = hexToHsv(hexColor);
    this.currentHue = hsv.h;
    this.currentSat = hsv.s;

    this.updateKnobPosition();
    this.updateVisualReadouts();
  }

  private renderWheelBitmap(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = Math.round(this.wheelCssSize * dpr);
    this.wheelCanvas.width = px;
    this.wheelCanvas.height = px;
    const ctx = this.wheelCtx;
    if (!ctx) return;

    const img = ctx.createImageData(px, px);
    const data = img.data;
    const cx = px * 0.5;
    const cy = px * 0.5;
    const radius = px * 0.5 - 2 * dpr;

    for (let y = 0; y < px; y++) {
      const dy = y - cy;
      for (let x = 0; x < px; x++) {
        const dx = x - cx;
        const dist = Math.hypot(dx, dy);
        const idx = (y * px + x) * 4;
        if (dist > radius + dpr) {
          data[idx + 3] = 0;
          continue;
        }
        const sat = Math.min(1, dist / radius);
        let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (angle < 0) angle += 360;

        // HSV (angle, sat, 1.0) -> RGB
        const c = sat;
        const xVal = c * (1 - Math.abs(((angle / 60) % 2) - 1));
        const m = 1 - c;
        let r = 0;
        let g = 0;
        let b = 0;
        if (angle < 60) {
          r = c; g = xVal; b = 0;
        } else if (angle < 120) {
          r = xVal; g = c; b = 0;
        } else if (angle < 180) {
          r = 0; g = c; b = xVal;
        } else if (angle < 240) {
          r = 0; g = xVal; b = c;
        } else if (angle < 300) {
          r = xVal; g = 0; b = c;
        } else {
          r = c; g = 0; b = xVal;
        }

        // Smooth anti-aliased outer edge
        const alpha = dist > radius - dpr ? Math.max(0, Math.min(1, (radius + dpr - dist) / (2 * dpr))) : 1;
        data[idx] = Math.round((r + m) * 255);
        data[idx + 1] = Math.round((g + m) * 255);
        data[idx + 2] = Math.round((b + m) * 255);
        data[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  private buildPresetButtons(): void {
    this.presetsWrapEl.innerHTML = '';
    for (const preset of COLOR_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'light-preset-dot';
      btn.title = preset.name;
      btn.setAttribute('aria-label', preset.name);
      btn.style.background = preset.hex;
      btn.dataset.hex = preset.hex;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.currentHex = preset.hex;
        const hsv = hexToHsv(preset.hex);
        this.currentHue = hsv.h;
        this.currentSat = hsv.s;
        this.currentOn = true;
        this.updateKnobPosition();
        this.updateVisualReadouts();
        this.callbacks.onColorChange(preset.hex);
      });
      this.presetsWrapEl.appendChild(btn);
    }
  }

  private bindEvents(): void {
    const pickFromClientPos = (clientX: number, clientY: number) => {
      const rect = this.wheelCanvas.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const radius = rect.width * 0.5 - 4;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      const sat = Math.min(1, dist / Math.max(1, radius));
      let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (hue < 0) hue += 360;

      this.currentHue = hue;
      this.currentSat = sat;
      this.currentHex = hsvToHex(hue, sat, 1.0);
      this.currentOn = true;

      this.updateKnobPosition();
      this.updateVisualReadouts();
      this.callbacks.onColorChange(this.currentHex);
    };

    this.wheelCanvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.wheelPointerId = e.pointerId;
      try {
        this.wheelCanvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if unsupported
      }
      pickFromClientPos(e.clientX, e.clientY);
    });

    this.wheelCanvas.addEventListener('pointermove', (e) => {
      if (this.wheelPointerId !== e.pointerId) return;
      e.preventDefault();
      pickFromClientPos(e.clientX, e.clientY);
    });

    const endPick = (e: PointerEvent) => {
      if (this.wheelPointerId !== e.pointerId) return;
      this.wheelPointerId = null;
    };
    this.wheelCanvas.addEventListener('pointerup', endPick);
    this.wheelCanvas.addEventListener('pointercancel', endPick);
    this.wheelCanvas.addEventListener('lostpointercapture', endPick);

    this.brightnessSlider.addEventListener('input', (e) => {
      e.stopPropagation();
      const pct = Number(this.brightnessSlider.value);
      const norm = Math.max(0.05, Math.min(1.0, pct / 100));
      this.currentBrightness = norm;
      this.currentOn = true;
      this.updateVisualReadouts();
      this.callbacks.onBrightnessChange(norm);
    });

    this.btnPowerEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onTogglePower();
    });

    this.btnResetEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onResetWarmWhite();
    });

    this.btnCloseTopEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onClose();
    });

    this.btnDoneEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onClose();
    });

    // Clicking the translucent backdrop outside the panel card closes the popup
    this.modalEl.addEventListener('pointerdown', (e) => {
      if (e.target === this.modalEl) {
        e.stopPropagation();
        this.callbacks.onClose();
      }
    });

    // Prevent clicks/drags inside the card from bubbling to the 3D canvas
    this.cardEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
  }

  private updateKnobPosition(): void {
    const rad = (this.currentHue * Math.PI) / 180;
    const r = this.currentSat * (this.wheelCssSize * 0.5 - 8);
    const x = this.wheelCssSize * 0.5 + Math.cos(rad) * r;
    const y = this.wheelCssSize * 0.5 + Math.sin(rad) * r;
    this.wheelKnobEl.style.left = `${x.toFixed(1)}px`;
    this.wheelKnobEl.style.top = `${y.toFixed(1)}px`;
    this.wheelKnobEl.style.background = this.currentHex;
  }

  private updateVisualReadouts(): void {
    const pct = Math.round(this.currentBrightness * 100);
    this.brightnessSlider.value = String(pct);
    this.brightnessValueEl.textContent = this.currentOn ? `${pct}%` : '已關閉';

    // Tint slider track from dark to currently selected color
    this.brightnessSlider.style.background = `linear-gradient(90deg, #1d252e 0%, ${this.currentHex} 100%)`;

    // Live color swatch preview
    this.swatchEl.style.background = this.currentOn ? this.currentHex : '#2a3038';
    this.swatchEl.style.boxShadow = this.currentOn
      ? `0 0 ${Math.round(8 + this.currentBrightness * 14)}px ${this.currentHex}`
      : 'none';

    // Power button label & active state
    this.btnPowerEl.textContent = this.currentOn ? '💡 車內燈光：開啟' : '💡 車內燈光：關閉';
    this.btnPowerEl.classList.toggle('is-on', this.currentOn);

    // Highlight matching preset dot
    const dots = this.presetsWrapEl.querySelectorAll<HTMLButtonElement>('.light-preset-dot');
    dots.forEach((dot) => {
      dot.classList.toggle('active', dot.dataset.hex?.toLowerCase() === this.currentHex.toLowerCase());
    });
  }
}
