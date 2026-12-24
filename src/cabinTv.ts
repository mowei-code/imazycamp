/**
 * 車內電視娛樂面板（Mo 2026-12-24）：第一人稱點車內電視開啟，
 * 只放 CarPlay 非車控娛樂（音樂／收音機・Podcast）＋ YouTube 網路視頻，
 * 不含導航／車控／自動駕駛。面板尺寸克制（寬 ≤680px、高 ≤82vh），
 * 背景只輕微壓暗，不蓋滿整個畫面，車廂仍看得見。
 * YouTube 以官方 embed（youtube-nocookie）播放，需網路；離線時顯示提示，
 * 並可貼上自己的 YouTube 連結播放。關閉面板即停止 iframe（不背景出聲）。
 */
export interface CabinTvCallbacks {
  onOpenCarPlayEntertainment: (page: 'music' | 'radio') => void;
  onPowerOff: () => void;
  onClose: () => void;
}

const VIDEOS: { id: string; title: string }[] = [
  { id: 'pKs9yhn4TLU', title: '🌊 荷蘭北海海岸露營車旅行' },
  { id: 'F1Nk4grcgHc', title: '🗻 日本露營車旅行・富士山與海岸' },
  { id: 'jI20f-KVLU0', title: '🏖 台灣西部海岸沉浸式車泊' },
];

const STYLE = `
#cabin-tv{position:fixed;inset:0;z-index:79;display:none;align-items:center;justify-content:center;background:rgba(8,12,18,.18);font-family:system-ui,-apple-system,"PingFang TC","Microsoft JhengHei",sans-serif}
#cabin-tv.open{display:flex}
.ctv-card{width:min(680px,88vw);max-height:82vh;overflow-y:auto;background:rgba(13,18,27,.95);border:1px solid rgba(255,255,255,.2);border-radius:22px;padding:16px 18px;color:#f4f7fb;box-shadow:0 24px 64px rgba(0,0,0,.55)}
.ctv-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}
.ctv-title{font-size:20px;font-weight:850}
.ctv-sub{font-size:13px;color:#aeb9c6}
.ctv-x{border:0;border-radius:50%;width:36px;height:36px;background:#242b36;color:#e8eef6;font-size:16px;cursor:pointer;flex:none}
.ctv-screen{position:relative;width:100%;aspect-ratio:16/9;background:#000;border-radius:14px;overflow:hidden}
.ctv-screen iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.ctv-idle{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:#cfe0f2;text-align:center;padding:16px;background:linear-gradient(160deg,#17384c,#1e355e)}
.ctv-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.ctv-btn{border:0;border-radius:12px;background:#242b36;color:#e8eef6;padding:11px 14px;font-size:15px;font-weight:750;cursor:pointer}
.ctv-btn.active{background:#c81e1e;color:#fff}
.ctv-btn:active{transform:scale(.97)}
.ctv-link{display:flex;gap:8px;margin-top:10px}
.ctv-link input{flex:1;min-width:0;border-radius:12px;border:1px solid rgba(255,255,255,.25);background:#0b1119;color:#f4f7fb;padding:11px 12px;font-size:15px}
.ctv-note{font-size:13px;color:#aeb9c6;line-height:1.55;margin-top:10px}
@media(max-width:640px){.ctv-card{width:92vw;padding:13px}.ctv-title{font-size:17px}.ctv-btn{font-size:14px;padding:10px 11px}}
`;

export function parseYouTubeId(text: string): string | null {
  const t = text.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(t)) return t;
  const m = t.match(/(?:youtube\.com\/(?:watch\?[^#]*v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

export class CabinTvUI {
  private root: HTMLDivElement;
  private screen: HTMLDivElement;
  private callbacks: CabinTvCallbacks;
  private currentId: string | null = null;

  constructor(callbacks: CabinTvCallbacks) {
    this.callbacks = callbacks;
    if (!document.getElementById('cabin-tv-style')) {
      const style = document.createElement('style');
      style.id = 'cabin-tv-style';
      style.textContent = STYLE;
      document.head.appendChild(style);
    }
    this.root = document.createElement('div');
    this.root.id = 'cabin-tv';
    this.root.innerHTML = `
      <div class="ctv-card" role="dialog" aria-label="車內電視娛樂">
        <div class="ctv-head">
          <div><div class="ctv-title">📺 車內電視・娛樂</div>
          <div class="ctv-sub">CarPlay 非車控娛樂＋YouTube 網路視頻（需網路）</div></div>
          <button class="ctv-x" data-ctv="close" aria-label="關閉電視面板">✕</button>
        </div>
        <div class="ctv-screen" data-ctv="screen"></div>
        <div class="ctv-row" data-ctv="videos"></div>
        <div class="ctv-link">
          <input data-ctv="url" type="url" inputmode="url" placeholder="貼上 YouTube 連結播放自己的影片">
          <button class="ctv-btn" data-ctv="play-url">▶ 播放</button>
        </div>
        <div class="ctv-row">
          <button class="ctv-btn" data-ctv="music">♫ CarPlay 音樂</button>
          <button class="ctv-btn" data-ctv="radio">📻 收音機・Podcast</button>
          <button class="ctv-btn" data-ctv="power">⏻ 關閉視聽設備</button>
        </div>
        <div class="ctv-note">電視只播娛樂，不含導航、車控與自動駕駛；那些仍在駕駛座 CarPlay 操作。影片由 YouTube 官方播放器串流，離線或影片不開放嵌入時，請改用下方連結在 YouTube 開啟，或貼其他影片連結。</div>
      </div>`;
    document.body.appendChild(this.root);
    this.screen = this.root.querySelector('[data-ctv="screen"]') as HTMLDivElement;
    const videos = this.root.querySelector('[data-ctv="videos"]') as HTMLDivElement;
    for (const v of VIDEOS) {
      const b = document.createElement('button');
      b.className = 'ctv-btn';
      b.textContent = v.title;
      b.dataset.videoId = v.id;
      b.addEventListener('click', () => this.play(v.id));
      videos.appendChild(b);
    }
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === this.root) this.close();
    });
    const on = (key: string, fn: () => void) =>
      this.root.querySelector(`[data-ctv="${key}"]`)?.addEventListener('click', fn);
    on('close', () => this.close());
    on('music', () => { this.stopVideo(); this.callbacks.onOpenCarPlayEntertainment('music'); });
    on('radio', () => { this.stopVideo(); this.callbacks.onOpenCarPlayEntertainment('radio'); });
    on('power', () => { this.close(); this.callbacks.onPowerOff(); });
    on('play-url', () => {
      const input = this.root.querySelector('[data-ctv="url"]') as HTMLInputElement;
      const id = parseYouTubeId(input.value);
      if (id) this.play(id);
      else this.showIdle('連結看不懂', '請貼完整的 YouTube 影片連結（youtube.com/watch?v=… 或 youtu.be/…）。');
    });
    this.showIdle('選一支影片開始看', '點下方露營／海岸影片，或貼上自己的 YouTube 連結。');
  }

  public isOpen(): boolean { return this.root.classList.contains('open'); }
  public currentVideoId(): string | null { return this.currentId; }

  public open(): void { this.root.classList.add('open'); }

  public close(): void {
    if (!this.isOpen()) return;
    this.stopVideo();
    this.root.classList.remove('open');
    this.callbacks.onClose();
  }

  private showIdle(title: string, sub: string): void {
    this.currentId = null;
    this.screen.innerHTML = `<div class="ctv-idle"><div style="font-size:34px">📺</div><div style="font-weight:800">${title}</div><div style="font-size:13px">${sub}</div></div>`;
    this.markActive();
  }

  private stopVideo(): void {
    if (this.currentId) this.showIdle('已暫停', '選一支影片繼續看，或關閉面板回車廂。');
  }

  private markActive(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-video-id]').forEach((b) =>
      b.classList.toggle('active', b.dataset.videoId === this.currentId));
  }

  public play(id: string): void {
    if (!this.isOpen()) return;
    this.currentId = id;
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;
    iframe.title = 'YouTube 網路視頻';
    iframe.allow = 'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; web-share';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    this.screen.replaceChildren(iframe);
    this.markActive();
  }
}
