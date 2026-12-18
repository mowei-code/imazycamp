import type { AlbumPhotoKind } from './album';

// ---------------------------------------------------------------------------
// 打卡明信片：拍照完立刻跳出一張明信片卡片（蓋住遊戲畫面、遊戲先暫停），
// 讓玩家明確地「下載存檔」或「收入相簿」，不用自己去找相簿按鈕。
// 關閉不代表丟掉照片：照片會自動收進相簿。
// 明信片本身是一張合成圖（照片＋地點＋日期＋打卡印章＋郵票），
// 卡片上顯示的就是這張圖，下載的也是同一張圖。
// ---------------------------------------------------------------------------

export interface PostcardPhoto {
  kind: AlbumPhotoKind;
  dataUrl: string;
  location: string; // 例如「金黃海岸沙灘」「⛰ 山頂露營場」
  takenAt: Date;
}

const FONT_UI = '"PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif';

/** 明信片檔名用的地點：去掉 emoji 和空白，例如「⛰ 山頂露營場」→「山頂露營場」。 */
export function cleanLocationName(location: string): string {
  return location.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '') || '露營地';
}

export function postcardFileName(photo: PostcardPhoto): string {
  const d = photo.takenAt;
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  return `打卡-${cleanLocationName(photo.location)}-${stamp}.jpg`;
}

export function postcardDateLabel(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('postcard photo failed to load'));
    img.src = src;
  });
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * 把照片＋地點＋日期＋打卡印章＋郵票合成一張明信片（1080×760 JPG）。
 * 全景照片用展開的全景圖直接放進照片區。
 */
export async function composePostcard(photo: PostcardPhoto): Promise<string> {
  const img = await loadImage(photo.dataUrl);
  const W = 1080;
  const H = 760;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // 明信片底色（米白）
  ctx.fillStyle = '#fdf6e3';
  ctx.fillRect(0, 0, W, H);

  // 照片區：上方 24..524，cover 填滿（裁掉超出部分，照片不變形）
  const px = 24;
  const py = 24;
  const pw = W - 48;
  const ph = 500;
  ctx.save();
  roundRectPath(ctx, px, py, pw, ph, 14);
  ctx.clip();
  const scale = Math.max(pw / img.width, ph / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, px + (pw - dw) / 2, py + (ph - dh) / 2, dw, dh);
  ctx.restore();
  ctx.strokeStyle = 'rgba(120, 100, 60, 0.35)';
  ctx.lineWidth = 3;
  roundRectPath(ctx, px, py, pw, ph, 14);
  ctx.stroke();

  // 郵票：照片右上角一枚小郵票（白色底＋虛線邊＋露營圖案）
  const sx = 948;
  const sy = 40;
  const sw = 108;
  const sh = 128;
  ctx.fillStyle = '#fffdf4';
  ctx.fillRect(sx, sy, sw, sh);
  ctx.strokeStyle = '#8a7a58';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 5]);
  ctx.strokeRect(sx + 4, sy + 4, sw - 8, sh - 8);
  ctx.setLineDash([]);
  ctx.fillStyle = '#4a3f2a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `30px ${FONT_UI}`;
  ctx.fillText('⛰', sx + sw / 2, sy + 34);
  ctx.font = `800 24px ${FONT_UI}`;
  ctx.fillText('露營', sx + sw / 2, sy + 72);
  ctx.font = `11px ${FONT_UI}`;
  ctx.fillStyle = '#7a6a48';
  ctx.fillText('MAZYLAB', sx + sw / 2, sy + 102);

  // 地點＋日期＋出處（照片下方）
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#4a3f2a';
  ctx.font = `800 54px ${FONT_UI}`;
  ctx.fillText(photo.location, 48, 606);
  ctx.fillStyle = '#7a6a48';
  ctx.font = `32px ${FONT_UI}`;
  ctx.fillText(postcardDateLabel(photo.takenAt), 48, 660);
  ctx.font = `26px ${FONT_UI}`;
  ctx.fillText('我要趣露營 • MAZYLAB', 48, 712);

  // 打卡印章：紅色圓章，蓋在右下角（微微歪一點，像真的蓋章）
  ctx.save();
  ctx.translate(928, 640);
  ctx.rotate(-0.2);
  ctx.strokeStyle = '#d94f3d';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(0, 0, 76, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#d94f3d';
  ctx.font = `800 34px ${FONT_UI}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('打卡', 0, -20);
  ctx.fillText('成功', 0, 20);
  ctx.restore();

  // 明信片外框
  ctx.strokeStyle = 'rgba(120, 100, 60, 0.55)';
  ctx.lineWidth = 6;
  roundRectPath(ctx, 10, 10, W - 20, H - 20, 20);
  ctx.stroke();

  return canvas.toDataURL('image/jpeg', 0.88);
}

export interface PostcardCallbacks {
  /** 玩家點「收入相簿」：主程式把照片收進相簿（已收過就不再收）。 */
  onSaveToAlbum: () => void;
  /** 卡片關掉（✕ 或 Esc）：主程式恢復暫停狀態、清掉待處理的照片。 */
  onClose: () => void;
}

export class PostcardUI {
  private rootEl: HTMLElement;
  private imgEl: HTMLImageElement;
  private downloadBtn: HTMLButtonElement;
  private saveBtn: HTMLButtonElement;
  private openFlag = false;
  private busyFlag = false;
  private lastPointerActionAt = 0;
  private current: PostcardPhoto | null = null;
  private composedUrl: string | null = null;
  private onSaveToAlbum: () => void;
  private onClose: () => void;

  constructor(callbacks: PostcardCallbacks) {
    this.onSaveToAlbum = callbacks.onSaveToAlbum;
    this.onClose = callbacks.onClose;

    const existing = document.getElementById('postcard-modal');
    this.rootEl = existing ?? document.createElement('div');
    this.rootEl.id = 'postcard-modal';
    this.rootEl.className = 'postcard-modal hud-hidden';
    if (!existing) {
      this.rootEl.innerHTML = `
        <div class="postcard-card" role="dialog" aria-label="打卡明信片">
          <div class="postcard-header">
            <span class="postcard-title">📮 打卡成功！</span>
            <button id="postcard-btn-close" class="light-close-x" type="button" aria-label="關閉明信片">✕</button>
          </div>
          <img id="postcard-img" class="postcard-img" alt="打卡明信片">
          <p class="postcard-note">關閉後照片也會自動收入相簿，不會不見。<br>記得點「下載存檔」把明信片存到裝置裡才不會不見。</p>
          <div class="postcard-actions">
            <button id="postcard-btn-download" class="postcard-btn primary" type="button">⬇ 下載存檔</button>
            <button id="postcard-btn-save" class="postcard-btn secondary" type="button">📷 收入相簿</button>
          </div>
          <p class="postcard-tip">💡 點右上角 ✕ 或卡片外面也可以關閉。iPad 上點「下載」會開啟照片，長按圖片再存到裝置裡。</p>
        </div>`;
      document.body.appendChild(this.rootEl);
    }
    this.imgEl = this.rootEl.querySelector('#postcard-img') as HTMLImageElement;
    this.downloadBtn = this.rootEl.querySelector('#postcard-btn-download') as HTMLButtonElement;
    this.saveBtn = this.rootEl.querySelector('#postcard-btn-save') as HTMLButtonElement;

    const closeBtn = this.rootEl.querySelector('#postcard-btn-close') as HTMLButtonElement;
    // 明信片按鈕不用 click：卡片本身可以捲動，iPad 上手指只要稍微一滑，
    // 瀏覽器就會把 tap 當成捲動開頭、不發 click，明信片就關不掉。
    // 改用 pointerdown／pointerup 自己認 tap（移動 ≤12px 才算點到），
    // 手指／滑鼠／觸控筆都吃得到；click 只留給鍵盤（Tab＋Enter／空白鍵），
    // 並用時間戳擋掉 pointer 觸發後又補發的合成 click，避免同一點觸發兩次。
    this.bindTap(closeBtn, () => this.close());
    this.bindTap(this.downloadBtn, () => this.download());
    this.bindTap(this.saveBtn, () => this.onSaveToAlbum());
    // 點卡片外面的暗處也可以關（目標必須是遮罩本身，點卡片本體不算，
    // 卡片內的捲動也不會被攔截）。
    this.bindTap(this.rootEl, () => this.close(), true);
  }

  /**
   * 把一個元素的「點按」綁成 pointer tap（不用 click）。
   * onlyWhenTargetIsSelf：只有手指落下的目標就是元素本身才算（給遮罩用）。
   */
  private bindTap(el: HTMLElement, action: () => void, onlyWhenTargetIsSelf = false): void {
    let downX = 0;
    let downY = 0;
    let downTarget: EventTarget | null = null;
    let active = false;
    el.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary) return;
      if (onlyWhenTargetIsSelf && e.target !== el) return;
      downX = e.clientX;
      downY = e.clientY;
      downTarget = e.target;
      active = true;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // 指針已經不在了就不抓，照樣用移動距離判斷。
      }
      e.preventDefault();
      e.stopPropagation();
    });
    el.addEventListener('pointercancel', () => {
      active = false;
      downTarget = null;
    });
    el.addEventListener('pointerup', (e) => {
      if (!active) return;
      active = false;
      const moved = Math.max(Math.abs(e.clientX - downX), Math.abs(e.clientY - downY));
      const targetOk = !onlyWhenTargetIsSelf || downTarget === el;
      downTarget = null;
      if (moved <= 12 && targetOk) {
        this.lastPointerActionAt = Date.now();
        e.preventDefault();
        e.stopPropagation();
        action();
      }
    });
    el.addEventListener('click', (e) => {
      if (onlyWhenTargetIsSelf && e.target !== el) return;
      // 剛用手指／滑鼠點過：pointerup 已經觸發過，忽略補發的合成 click。
      if (Date.now() - this.lastPointerActionAt < 600) return;
      e.stopPropagation();
      action();
    });
  }

  public isOpen(): boolean {
    return this.openFlag;
  }

  /** 合成中（照片剛拍下、明信片還沒跳出來）：這段時間也不要再拍照。 */
  public isBusy(): boolean {
    return this.busyFlag;
  }

  /**
   * 合成明信片、顯示卡片。合成是非同步的（要等照片圖片載入），
   * 期間遊戲已經先暫停了，所以空拍機不會在背後繼續飛。
   */
  public async show(photo: PostcardPhoto): Promise<void> {
    this.busyFlag = true;
    this.current = photo;
    this.composedUrl = null;
    this.downloadBtn.textContent = '⬇ 下載存檔';
    this.downloadBtn.classList.remove('done');
    this.saveBtn.textContent = '📷 收入相簿';
    this.saveBtn.disabled = false;
    this.saveBtn.classList.remove('done');
    try {
      this.composedUrl = await composePostcard(photo);
    } finally {
      this.busyFlag = false;
    }
    this.imgEl.src = this.composedUrl;
    this.openFlag = true;
    this.rootEl.classList.remove('hud-hidden');
  }

  public close(): void {
    if (!this.openFlag) return;
    this.openFlag = false;
    this.rootEl.classList.add('hud-hidden');
    this.onClose();
  }

  /** 主程式把照片收進相簿後呼叫：按鈕變成「✓ 已收入相簿」，不能再點一次。 */
  public markSaved(): void {
    this.saveBtn.textContent = '✓ 已收入相簿';
    this.saveBtn.disabled = true;
    this.saveBtn.classList.add('done');
  }

  /** 下載這張明信片（合成圖）：下載鍵變成「✓ 已下載」，還可以再點一次重下。 */
  private download(): void {
    if (!this.composedUrl || !this.current) return;
    const a = document.createElement('a');
    a.href = this.composedUrl;
    a.download = postcardFileName(this.current);
    document.body.appendChild(a);
    a.click();
    a.remove();
    this.downloadBtn.textContent = '✓ 已下載';
    this.downloadBtn.classList.add('done');
  }
}
