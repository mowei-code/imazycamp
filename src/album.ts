import { PanoViewer, viewerInitialYaw } from './pano';

// ---------------------------------------------------------------------------
// 相簿：照片只存在這次遊戲的記憶體裡（關掉遊戲重開會不見），
// 每張照片都可以看（全景照片用 360 度瀏覽器）和下載。
// ---------------------------------------------------------------------------

export type AlbumPhotoKind = 'drone' | 'pano' | 'viewpoint';

export interface AlbumPhoto {
  id: string;
  kind: AlbumPhotoKind;
  label: string;
  dataUrl: string;
  takenAt: Date;
  yaw?: number; // 全景照片拍攝當下玩家的朝向（瀏覽器打開時先看這個方向）
}

const MAX_PHOTOS = 30;

export class PhotoAlbum {
  private photos: AlbumPhoto[] = [];
  private seq = 0;

  public get count(): number {
    return this.photos.length;
  }

  public addPhoto(kind: AlbumPhotoKind, dataUrl: string, yaw?: number): AlbumPhoto {
    const takenAt = new Date();
    const label = `${kind === 'drone' ? '空拍機' : kind === 'viewpoint' ? '觀景點' : '全景'} ${this.formatTime(takenAt)}`;
    const photo: AlbumPhoto = {
      id: `photo-${Date.now()}-${this.seq++}`,
      kind,
      label,
      dataUrl,
      takenAt,
      yaw,
    };
    this.photos.push(photo);
    // 最多留 30 張，超過就先刪掉最舊的。
    while (this.photos.length > MAX_PHOTOS) this.photos.shift();
    return photo;
  }

  /** 新的在前面。 */
  public list(): AlbumPhoto[] {
    return [...this.photos].reverse();
  }

  private formatTime(d: Date): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
}

export function downloadFileName(photo: AlbumPhoto): string {
  const d = photo.takenAt;
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  return `${photo.kind === 'drone' ? '空拍機' : photo.kind === 'viewpoint' ? '觀景點' : '全景'}-${stamp}.jpg`;
}

export class AlbumUI {
  private album: PhotoAlbum;
  private rootEl: HTMLElement;
  private gridEl: HTMLElement;
  private viewerWrapEl: HTMLElement;
  private viewerTitleEl: HTMLElement;
  private downloadBtn: HTMLButtonElement;
  private emptyEl: HTMLElement;
  private viewer: PanoViewer | null = null;
  private current: AlbumPhoto | null = null;
  private openFlag = false;
  private onClose: () => void;

  constructor(album: PhotoAlbum, opts: { onClose: () => void }) {
    this.album = album;
    this.onClose = opts.onClose;

    const existing = document.getElementById('album-modal');
    this.rootEl = existing ?? document.createElement('div');
    this.rootEl.id = 'album-modal';
    this.rootEl.className = 'album-modal hud-hidden';
    if (!existing) {
      this.rootEl.innerHTML = `
        <div class="album-card" role="dialog" aria-label="我的相簿">
          <div class="album-header">
            <span class="album-title">📷 我的相簿</span>
            <button id="album-btn-close" class="light-close-x" type="button" aria-label="關閉相簿">✕</button>
          </div>
          <p class="album-note">照片只保留在這次遊戲裡，關掉遊戲重開會不見，記得下載存起來。<br>iPad 上點「下載」會開啟照片，長按圖片再存到裝置裡。</p>
          <div id="album-grid" class="album-grid"></div>
          <div id="album-empty" class="album-empty">還沒有照片 — 用空拍機或環景相機拍一張吧！</div>
          <div id="album-viewer" class="album-viewer hud-hidden">
            <div class="album-viewer-title-row">
              <span id="album-viewer-title" class="album-viewer-title"></span>
              <span class="album-viewer-hint">全景照片：拖動看四面八方 • 雙指捏合縮放</span>
            </div>
            <div id="album-viewer-body" class="album-viewer-body"></div>
            <div class="album-viewer-actions">
              <button id="album-btn-download" class="light-ctrl-btn primary" type="button">⬇ 下載這張照片</button>
              <button id="album-btn-back" class="light-ctrl-btn" type="button">← 回到縮圖列表</button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(this.rootEl);
    }
    this.gridEl = this.rootEl.querySelector('#album-grid') as HTMLElement;
    this.viewerWrapEl = this.rootEl.querySelector('#album-viewer') as HTMLElement;
    this.viewerTitleEl = this.rootEl.querySelector('#album-viewer-title') as HTMLElement;
    this.downloadBtn = this.rootEl.querySelector('#album-btn-download') as HTMLButtonElement;
    this.emptyEl = this.rootEl.querySelector('#album-empty') as HTMLElement;

    this.rootEl.querySelector('#album-btn-close')?.addEventListener('click', () => this.close());
    this.rootEl.addEventListener('click', (e) => {
      if (e.target === this.rootEl) this.close();
    });
    this.rootEl.querySelector('#album-btn-back')?.addEventListener('click', () => this.showGrid());
    this.downloadBtn.addEventListener('click', () => this.downloadCurrent());
  }

  public isOpen(): boolean {
    return this.openFlag;
  }

  public open(): void {
    this.openFlag = true;
    this.showGrid();
    this.rootEl.classList.remove('hud-hidden');
  }

  public close(): void {
    if (!this.openFlag) return;
    this.openFlag = false;
    this.disposeViewer();
    this.rootEl.classList.add('hud-hidden');
    this.onClose();
  }

  private disposeViewer(): void {
    this.viewer?.dispose();
    this.viewer = null;
    const body = this.rootEl.querySelector('#album-viewer-body') as HTMLElement;
    body.innerHTML = '';
  }

  private showGrid(): void {
    this.disposeViewer();
    this.current = null;
    this.viewerWrapEl.classList.add('hud-hidden');
    const photos = this.album.list();
    this.gridEl.innerHTML = '';
    this.emptyEl.classList.toggle('hud-hidden', photos.length > 0);
    for (const photo of photos) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'album-thumb';
      const badge = photo.kind === 'drone' ? '🛸 空拍機' : photo.kind === 'viewpoint' ? '📸 觀景點' : '🌐 全景';
      cell.innerHTML = `<img src="${photo.dataUrl}" alt="${photo.label}"><span class="album-thumb-badge">${badge}</span><span class="album-thumb-label">${photo.label}</span>`;
      cell.addEventListener('click', () => this.showPhoto(photo));
      this.gridEl.appendChild(cell);
    }
  }

  private showPhoto(photo: AlbumPhoto): void {
    this.current = photo;
    this.viewerWrapEl.classList.remove('hud-hidden');
    this.viewerTitleEl.textContent = photo.label;
    this.disposeViewer();
    const body = this.rootEl.querySelector('#album-viewer-body') as HTMLElement;
    if (photo.kind === 'pano') {
      this.viewer = new PanoViewer(
        body,
        photo.dataUrl,
        photo.yaw !== undefined ? viewerInitialYaw(photo.yaw) : 0
      );
    } else {
      const img = document.createElement('img');
      img.className = 'album-photo-img';
      img.src = photo.dataUrl;
      img.alt = photo.label;
      body.appendChild(img);
    }
  }

  private downloadCurrent(): void {
    if (!this.current) return;
    const a = document.createElement('a');
    a.href = this.current.dataUrl;
    a.download = downloadFileName(this.current);
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}
