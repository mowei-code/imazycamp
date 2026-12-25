import * as THREE from 'three';

export interface MailibaoContext {
  location: string;
  stage: string;
  mode: string;
  prompt: string;
  destination: string;
  distanceText: string;
  autopilotText: string;
  parkingText: string;
  engineOn: boolean;
  speedKmh: number;
}

type Topic = 'here' | 'route' | 'parking' | 'shopping' | 'campsite' | 'carplay' | 'key';

const TOPICS: { id: Topic; label: string }[] = [
  { id: 'here', label: '📍 我們到哪了？' },
  { id: 'route', label: '🗺 路線怎麼走？' },
  { id: 'parking', label: '🅿 停車怎麼辦？' },
  { id: 'shopping', label: '🧺 購物怎麼做？' },
  { id: 'campsite', label: '⛺ 營地怎麼玩？' },
  { id: 'carplay', label: '🎵 CarPlay 功能' },
  { id: 'key', label: '🔑 車鑰匙引擎' },
];

function merciTexture(): THREE.CanvasTexture {
  // 透明底、只畫粗黑手寫 MERCI，避免舊版灰色矩形貼片；字形逐字傾斜像原玩偶刺繡。
  const c = document.createElement('canvas'); c.width = 640; c.height = 300;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, 640, 300);
  x.strokeStyle = '#111111'; x.fillStyle = '#111111';
  x.lineCap = 'round'; x.lineJoin = 'round';
  const letter = (ch: string, cx: number, cy: number, size: number, rot: number) => {
    x.save(); x.translate(cx, cy); x.rotate(rot);
    x.font = `700 ${size}px "Comic Sans MS", "Segoe Print", cursive`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.lineWidth = 7; x.strokeText(ch, 0, 0); x.fillText(ch, 0, 0);
    x.restore();
  };
  letter('M', 105, 128, 118, -0.06);
  letter('E', 215, 122, 104, 0.10);
  letter('R', 318, 116, 118, -0.04);
  letter('c', 420, 132, 96, 0.05);
  letter('i', 505, 126, 112, -0.05);
  x.lineWidth = 8; x.beginPath(); x.arc(512, 48, 10, 0, Math.PI * 2); x.stroke();
  x.lineWidth = 10; x.beginPath(); x.arc(320, 178, 78, 0.30, Math.PI - 0.30); x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 2; return t;
}

function plushBumpTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const x = c.getContext('2d')!; x.fillStyle = '#808080'; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 5200; i++) {
    const g = 104 + Math.floor(Math.random() * 52);
    x.strokeStyle = `rgb(${g},${g},${g})`; x.lineWidth = 1;
    const px = Math.random() * 128, py = Math.random() * 128, a = Math.random() * Math.PI;
    x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * 3, py + Math.sin(a) * 3); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(5, 5);
  return t;
}

function curvedPlane(width: number, height: number, bend: number): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 16, 4);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    pos.setZ(i, -bend * (px / (width / 2)) ** 2);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 麥力寶：駕駛檯左上角的小小 3D 絨毛玩偶，待機呼吸眨眼，點了活過來回答。 */
export class MailibaoDoll {
  public group = new THREE.Group();
  private body = new THREE.Group();
  private head = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private eyes: THREE.Object3D[] = [];
  private mouth: THREE.Object3D | null = null;
  private t = Math.random() * 10;
  private wakeUntil = 0;
  private talkUntil = 0;
  private panel: HTMLDivElement;
  private answerEl: HTMLDivElement;
  private contextEl: HTMLDivElement;
  private voiceOn = true;
  private voiceEl: HTMLAudioElement | null = null;
  private getContext: () => MailibaoContext = () => ({
    location: '露營路上', stage: '', mode: '', prompt: '', destination: '', distanceText: '',
    autopilotText: '', parkingText: '', engineOn: false, speedKmh: 0,
  });

  constructor() {
    this.group.name = 'MailibaoDoll';
    // 紅圈位置：坐在儀表台上蓋板靠駕駛側的窗台上，離擋風玻璃一段距離，
    // 不黏玻璃；小體積不擋路況。
    this.group.position.set(-0.70, 1.462, -1.62);
    this.group.scale.setScalar(0.66);
    this.group.rotation.y = 0.16;
    const plushBump = plushBumpTexture();
    const cream = new THREE.MeshStandardMaterial({ color: '#f8ecd9', roughness: 1, bumpMap: plushBump, bumpScale: 0.35, emissive: '#3a2d1d', emissiveIntensity: 0.16 });
    const black = new THREE.MeshStandardMaterial({ color: '#111111', roughness: 0.92 });
    const white = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.98, bumpMap: plushBump, bumpScale: 0.18, emissive: '#2c2c2c', emissiveIntensity: 0.12 });
    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material,
      x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz);
      m.name = 'MailibaoPart'; parent.add(m); return m;
    };
    this.group.add(this.body);
    // 原玩偶比例：頭佔全身一半以上、寬胖圓臉；身體短小，坐在儀表台上。
    // 大腳掌朝前、黑短褲分兩褲管，不再是一團黑球。
    add(this.body, new THREE.SphereGeometry(0.030, 18, 12), cream, -0.040, 0.018, 0.045, 1.05, 0.68, 1.35);
    add(this.body, new THREE.SphereGeometry(0.030, 18, 12), cream, 0.040, 0.018, 0.045, 1.05, 0.68, 1.35);
    add(this.body, new THREE.CylinderGeometry(0.058, 0.062, 0.034, 20), black, 0, 0.050, 0.002, 1, 1, 0.82);
    add(this.body, new THREE.CylinderGeometry(0.030, 0.033, 0.040, 16), black, -0.034, 0.034, 0.018, 1, 1, 0.9);
    add(this.body, new THREE.CylinderGeometry(0.030, 0.033, 0.040, 16), black, 0.034, 0.034, 0.018, 1, 1, 0.9);
    // 白 T：寬短梯形身，MERCI 透明手寫字貼合胸前曲面、清楚可讀。
    add(this.body, new THREE.CylinderGeometry(0.052, 0.064, 0.062, 24), white, 0, 0.096, 0, 1.08, 1, 0.82);
    const shirt = new THREE.Mesh(curvedPlane(0.104, 0.049, 0.012),
      new THREE.MeshBasicMaterial({ map: merciTexture(), transparent: true, depthWrite: false }));
    shirt.position.set(0, 0.096, 0.052); shirt.name = 'MailibaoPart'; this.body.add(shirt);
    // 短袖＋米白粗手臂（肩膀 pivot，揮手用）
    for (const [arm, side] of [[this.armL, -1], [this.armR, 1]] as const) {
      arm.position.set(side * 0.058, 0.116, 0.004); this.body.add(arm);
      const sleeve = add(arm, new THREE.CylinderGeometry(0.024, 0.027, 0.034, 14), white, side * 0.010, -0.010, 0);
      sleeve.rotation.z = side * 0.85;
      add(arm, new THREE.CapsuleGeometry(0.019, 0.030, 6, 12), cream, side * 0.030, -0.038, 0.004);
      arm.rotation.z = side * 0.48;
    }
    // 大寬胖圓頭：寬度明顯大於身體，臉頰飽滿。
    this.head.position.set(0, 0.190, 0); this.body.add(this.head);
    add(this.head, new THREE.SphereGeometry(0.078, 32, 22), cream, 0, 0, 0, 1.16, 0.94, 0.90);
    // 頭頂幾根毛線頭髮（Mo 2026-12-25 主頁入口照片）：只在頭頂中央一小撮，
    // 幾根短毛線向上散開像小芽，不往左邊倒、不貼側邊；布偶毛絨靠 bump＋毛線管。
    const yarn = new THREE.MeshStandardMaterial({ color: '#f3e3c8', roughness: 1, bumpMap: plushBump, bumpScale: 0.5, emissive: '#3a2d1d', emissiveIntensity: 0.16 });
    const tuft: [number, number, number][] = [
      // [尖端 x, 尖端 y, 尖端 z]：中央小撮、向上扇形散開，長短不一
      [-0.042, 0.088, 0.014], [-0.026, 0.098, 0.022], [-0.008, 0.102, 0.010],
      [0.010, 0.100, 0.024], [0.028, 0.094, 0.012], [0.044, 0.086, 0.020],
      [0.000, 0.096, -0.008],
    ];
    for (const [tx, ty, tz] of tuft) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(tx * 0.25, 0.068, tz * 0.4),
        new THREE.Vector3(tx * 0.65, 0.082, tz * 0.8),
        new THREE.Vector3(tx, ty, tz),
      ]);
      const strand = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.0078, 7), yarn);
      strand.name = 'MailibaoPart'; this.head.add(strand);
      // 毛線尖端小絨球，避免尖刺感，像主頁照片的蓬鬆毛束
      add(this.head, new THREE.SphereGeometry(0.0085, 10, 8), yarn, tx, ty, tz, 1.7, 0.62, 1.05);
    }
    // 不對稱大眼：左直立粗橢圓 0，右同尺寸條紋橢圓（原玩偶招牌）。
    const eyeL = add(this.head, new THREE.TorusGeometry(0.017, 0.0068, 10, 24), black, -0.031, 0.018, 0.066, 0.74, 1.42, 0.55);
    const eyeR = new THREE.Group(); eyeR.position.set(0.032, 0.018, 0.066); eyeR.name = 'MailibaoPart'; this.head.add(eyeR);
    add(eyeR, new THREE.SphereGeometry(0.018, 16, 12), cream, 0, 0, -0.003, 0.74, 1.42, 0.32);
    // 右眼（Mo 2026-12-25）：一條一條虛線刺繡勾出的條紋橢圓眼，
    // 中央留米白縫、沒有黑直條、更不是打叉叉。
    for (let i = 0; i < 9; i++) {
      const yy = -0.021 + i * 0.00525;
      const half = 0.0125 * Math.sqrt(Math.max(0.10, 1 - (yy / 0.026) ** 2));
      const seg = Math.max(0.0035, half - 0.0022);
      add(eyeR, new THREE.BoxGeometry(seg, 0.0032, 0.004), black, -(0.0022 + seg / 2), yy, 0.004);
      add(eyeR, new THREE.BoxGeometry(seg, 0.0032, 0.004), black, 0.0022 + seg / 2, yy, 0.004);
    }
    this.eyes = [eyeL, eyeR];
    // 寬弧大笑嘴：橫跨大半張臉、淺弧上揚，說話時上下動。
    const mouth = add(this.head, new THREE.TorusGeometry(0.052, 0.0052, 10, 36, Math.PI * 0.92), black, 0, -0.012, 0.064);
    mouth.rotation.z = Math.PI + Math.PI * 0.04; mouth.scale.set(1, 0.62, 0.6); this.mouth = mouth;
    // 隱形大一點的點按範圍，iPad 手指好點
    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    hit.position.y = 0.125; hit.name = 'MailibaoHit'; this.group.add(hit);

    // 說話氣泡＋問答選單（左側，不擋右欄 HUD 與左下搖桿）
    this.panel = document.createElement('div');
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', '麥力寶問答');
    this.panel.id = 'mailibao-panel';
    this.panel.style.cssText = [
      'position:fixed', 'z-index:46', 'display:none', 'max-height:min(72vh,560px)', 'overflow:auto',
      // Mo 2026-12-21：訊息框底色透明；保留薄霜面、深色字與白色字暈，亮／暗場景都可讀。
      'background:rgba(255,250,238,.18)', 'color:#241a12', 'border:1.5px solid rgba(255,255,255,.72)',
      'backdrop-filter:blur(9px) saturate(1.12)', '-webkit-backdrop-filter:blur(9px) saturate(1.12)',
      'text-shadow:0 1px 2px rgba(255,255,255,.88),0 0 8px rgba(255,255,255,.58)',
      'border-radius:20px', 'padding:14px 14px 12px', 'box-shadow:0 10px 30px rgba(0,0,0,.22)',
      'font-family:system-ui,-apple-system,"PingFang TC","Microsoft JhengHei",sans-serif',
    ].join(';');
    this.panel.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px">
        <strong style="font-size:17px">🧸 麥力寶</strong>
        <span data-ctx style="font-size:12px;opacity:.72;flex:1"></span>
        <button data-voice aria-label="語音開關" style="border:1px solid rgba(255,255,255,.72);background:rgba(255,255,255,.20);border-radius:999px;padding:6px 9px;font-size:13px;color:#241a12">🔊</button>
        <button data-close aria-label="關閉" style="border:1px solid rgba(255,255,255,.72);background:rgba(255,255,255,.20);border-radius:999px;padding:6px 10px;font-size:13px;color:#241a12">✕</button>
      </div>
      <div data-answer style="font-size:15px;line-height:1.55;margin:10px 2px 12px;min-height:44px"></div>
      <div data-topics style="display:flex;flex-wrap:wrap;gap:7px"></div>`;
    document.body.appendChild(this.panel);
    this.layoutPanel();
    window.addEventListener('resize', () => this.layoutPanel());
    window.addEventListener('orientationchange', () => window.setTimeout(() => this.layoutPanel(), 60));
    this.answerEl = this.panel.querySelector('[data-answer]') as HTMLDivElement;
    this.contextEl = this.panel.querySelector('[data-ctx]') as HTMLDivElement;
    const topics = this.panel.querySelector('[data-topics]') as HTMLDivElement;
    for (const topic of TOPICS) {
      const b = document.createElement('button');
      b.textContent = topic.label;
      b.style.cssText = 'border:1px solid rgba(255,255,255,.78);background:rgba(255,255,255,.24);border-radius:999px;padding:7px 10px;font-size:13px;font-weight:650;color:#241a12;text-shadow:0 1px 2px rgba(255,255,255,.88)';
      b.addEventListener('click', () => this.ask(topic.id));
      topics.appendChild(b);
    }
    (this.panel.querySelector('[data-close]') as HTMLButtonElement).addEventListener('click', () => this.close());
    const voiceBtn = this.panel.querySelector('[data-voice]') as HTMLButtonElement;
    voiceBtn.addEventListener('click', () => {
      this.voiceOn = !this.voiceOn;
      voiceBtn.textContent = this.voiceOn ? '🔊' : '🔇';
      if (!this.voiceOn) this.stopVoice();
    });
  }

  /** 資訊欄移到麥力寶右邊，不蓋住儀表台上的可愛玩偶（Mo 2026-12-25 紅圈箭頭）。 */
  private layoutPanel(): void {
    const w = window.innerWidth, h = window.innerHeight;
    if (w >= 760) {
      // 橫向 iPad／電腦：玩偶在左下儀表台，面板開在她右側中段，右欄 HUD 仍留空。
      this.panel.style.left = `${Math.min(Math.max(300, w * 0.335), w - 372)}px`;
      this.panel.style.top = `${Math.max(92, h * 0.17)}px`;
      this.panel.style.bottom = 'auto';
      this.panel.style.width = 'min(336px,38vw)';
    } else {
      // 窄螢幕：底部橫條，避開左下搖桿與右欄。
      this.panel.style.left = '12px';
      this.panel.style.top = 'auto';
      this.panel.style.bottom = 'max(96px,env(safe-area-inset-bottom))';
      this.panel.style.width = 'min(340px,calc(100vw - 96px))';
    }
  }

  public setContextProvider(fn: () => MailibaoContext): void { this.getContext = fn; }
  public isOpen(): boolean { return this.panel.style.display !== 'none'; }

  public hitTest(raycaster: THREE.Raycaster): boolean {
    this.group.updateMatrixWorld(true);
    return raycaster.intersectObject(this.group, true).some((h) => h.distance <= 2.6);
  }

  /** 點麥力寶：活過來揮手跳一下，依目前地點/階段/提示開口。 */
  public wake(): void {
    this.wakeUntil = performance.now() + 2600;
    this.layoutPanel();
    this.panel.style.display = 'block';
    this.ask('here');
  }

  public close(): void {
    this.panel.style.display = 'none';
    this.stopVoice();
  }

  private stopVoice(): void {
    if (this.voiceEl) { this.voiceEl.pause(); this.voiceEl.currentTime = 0; }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    this.talkUntil = 0;
  }

  private answerFor(topic: Topic, c: MailibaoContext): string {
    const here = c.location || '露營路上';
    const prompt = c.prompt ? `現在畫面提示：「${c.prompt}」照著做就對了。` : '';
    switch (topic) {
      case 'here': {
        const dest = c.destination ? `我們正往${c.destination}${c.distanceText ? `，還有${c.distanceText}` : ''}。` : '';
        const auto = c.autopilotText ? `${c.autopilotText}。` : '';
        return `嗨！我是麥力寶 🧸 我們現在在${here}。${dest}${auto}${prompt || '點下面的問題，我陪你一路回答！'}`;
      }
      case 'route':
        return `路線在 CarPlay「導航／自動駕駛」裡選：先停全家、7-Eleven、機器人咖啡補給，再去金黃海岸或山頂營地。${c.destination ? `目前目的地是${c.destination}${c.distanceText ? `，約${c.distanceText}` : ''}。` : ''}開車靠右，轉彎記得打方向燈喔！`;
      case 'parking':
        return `${c.parkingText ? `${c.parkingText}。` : ''}看到空格提示就點「自動停車」，我會倒車停正置中；智慧停車場出場前在車內點繳費，閘桿往上抬起再開出去。店門口格不要擋住店門喔！`;
      case 'shopping':
        return '進全家或 7-Eleven，白點指到商品點一下就放進購物籃，櫃檯可以加減數量；結帳拿到收據，東西就進露營車庫存。沒結帳就上車，我會提醒你回櫃檯！';
      case 'campsite':
        return '到營地停好車下車，從底部器材選單把帳篷、桌椅、營火擺出來；白點指到器材就能移動、旋轉。晚上點營火、彈吉他、看星星，就是露營的味道！';
      case 'carplay':
        return '點 CarPlay 電源開主畫面：音樂有主題曲卡拉OK歌詞，導航看路線，自動駕駛設定停靠站，車控有車燈、雨刷、車窗變色和車鑰匙。副駕也能點喔！';
      case 'key':
        return c.engineOn
          ? '引擎現在運轉中 🔑 停妥後在 CarPlay 車控點「車鑰匙・引擎」就能熄火；行駛中不能熄火，安全第一！'
          : '引擎現在熄火中 🔑 上車或開自動駕駛會自動發動，也可以在 CarPlay 車控點「車鑰匙・引擎」發動。';
    }
  }

  private ask(topic: Topic): void {
    const c = this.getContext();
    this.contextEl.textContent = c.location;
    const text = this.answerFor(topic, c);
    this.answerEl.textContent = text;
    this.wakeUntil = Math.max(this.wakeUntil, performance.now() + 1800);
    this.talkUntil = performance.now() + Math.min(18000, 1400 + text.length * 110);
    if (this.voiceOn) this.playVoiceClip(topic, c, text);
  }

  /**
   * 正常人聲回覆（Mo 2026-12-25）：iPad 內建合成聲仍被壓扁平，
   * 改播預錄的台灣神經女聲 mp3（assets/audio/mailibao/，zh-TW-HsiaoChenNeural），
   * 像正常人說話；文字欄仍顯示即時地點／提示。檔案載入失敗才退回合成聲備援。
   */
  private playVoiceClip(topic: Topic, c: MailibaoContext, fallbackText: string): void {
    const file = topic === 'key' ? (c.engineOn ? 'key-on' : 'key-off') : topic;
    try {
      this.stopVoice();
      if (!this.voiceEl) { this.voiceEl = new Audio(); this.voiceEl.preload = 'auto'; }
      const el = this.voiceEl;
      el.src = `assets/audio/mailibao/${file}.mp3`;
      el.onloadedmetadata = () => {
        if (Number.isFinite(el.duration)) this.talkUntil = performance.now() + el.duration * 1000;
      };
      el.onerror = () => this.speakFormal(fallbackText);
      void el.play().catch(() => this.speakFormal(fallbackText));
    } catch { this.speakFormal(fallbackText); }
  }

  /**
   * 合成聲備援（僅預錄檔失敗時）：挑 zh-TW 自然女聲、pitch 1.0。
   * 挑 zh-TW 自然女聲（iPad 美佳／Mei-Jia 優先，其次婷婷等），
   * pitch 回到 1.0、語速略慢，分句排隊讓標點有自然停頓。
   */
  private pickFormalVoice(): SpeechSynthesisVoice | null {
    const voices = window.speechSynthesis.getVoices();
    const score = (v: SpeechSynthesisVoice): number => {
      const name = v.name.toLowerCase(); const lang = v.lang.toLowerCase().replace('_', '-');
      let n = 0;
      if (lang === 'zh-tw') n += 60; else if (lang.startsWith('zh-hant')) n += 45;
      else if (lang.startsWith('zh')) n += 18; else return -1;
      if (/mei[- ]?jia|美佳/.test(name)) n += 40;
      if (/ting[- ]?ting|婷婷/.test(name)) n += 28;
      if (/sin[- ]?ji|善怡/.test(name)) n += 16;
      if (/natural|neural|enhanced|premium|siri/.test(name)) n += 22;
      if (/compact|eloquence|robot|flat/.test(name)) n -= 35;
      if (v.localService) n += 6;
      if (v.default) n += 3;
      return n;
    };
    return voices.map((v) => ({ v, n: score(v) })).filter((x) => x.n >= 0)
      .sort((a, b) => b.n - a.n)[0]?.v ?? null;
  }

  private speakFormal(text: string): void {
    if (!('speechSynthesis' in window)) return;
    try {
      const synth = window.speechSynthesis;
      synth.cancel(); synth.resume();
      const clean = text.replace(/[🧸🔑📍🗺🅿🧺⛺🎵「」]/g, '').replace(/\s+/g, ' ').trim();
      const sentences = clean.match(/[^。！？；]+[。！？；]?/g)?.map((x) => x.trim()).filter(Boolean) ?? [clean];
      const speakAll = () => {
        const voice = this.pickFormalVoice();
        for (const sentence of sentences) {
          const u = new SpeechSynthesisUtterance(sentence);
          u.lang = voice?.lang || 'zh-TW';
          u.rate = 0.96; u.pitch = 1.0; u.volume = 1;
          if (voice) { try { u.voice = voice; } catch { /* 部分瀏覽器拒絕指定聲時用 zh-TW 預設正式聲 */ } }
          synth.speak(u);
        }
      };
      // iPad Safari 語音清單常非同步載入：空清單時等 voiceschanged 再念，
      // 不先用預設扁平聲搶念。
      if (synth.getVoices().length === 0) {
        let done = false;
        const onVoices = () => { if (!done) { done = true; synth.removeEventListener('voiceschanged', onVoices); speakAll(); } };
        synth.addEventListener('voiceschanged', onVoices);
        window.setTimeout(onVoices, 650);
      } else speakAll();
    } catch { /* 語音不可用只留氣泡 */ }
  }

  public update(dt: number): void {
    this.t += dt;
    const now = performance.now();
    const awake = now < this.wakeUntil || this.isOpen();
    const talking = now < this.talkUntil;
    // 待機：呼吸＋微微搖晃；活過來：跳動＋揮手＋說話嘴巴動
    const breathe = Math.sin(this.t * 2.1) * 0.012;
    this.body.scale.set(1 + breathe, 1 - breathe * 0.7, 1 + breathe);
    const jump = awake ? Math.abs(Math.sin(this.t * 7)) * 0.018 : 0;
    this.body.position.y = jump + Math.sin(this.t * 2.1) * 0.0015;
    this.body.rotation.z = Math.sin(this.t * (awake ? 5.2 : 1.4)) * (awake ? 0.07 : 0.025);
    this.head.rotation.z = Math.sin(this.t * (talking ? 6.5 : 1.7)) * (talking ? 0.09 : 0.04);
    this.head.rotation.y = Math.sin(this.t * 0.9) * 0.10;
    // 眨眼：每約 3.4 秒閉 0.12 秒
    const blink = (this.t % 3.4) > 3.28 ? 0.12 : 1;
    this.eyes[0].scale.y = 1.42 * blink;
    this.eyes[1].scale.y = blink;
    // 右手揮手、左手跟著擺
    this.armR.rotation.z = awake ? 2.45 + Math.sin(this.t * 11) * 0.55 : 0.55 + Math.sin(this.t * 2.1) * 0.05;
    this.armL.rotation.z = -0.55 + Math.sin(this.t * (awake ? 7 : 2.1)) * (awake ? 0.3 : 0.05);
    if (this.mouth) {
      const open = talking ? 0.72 + Math.abs(Math.sin(this.t * 13)) * 0.55 : 1;
      this.mouth.scale.set(1, 0.62 * open, 0.6);
    }
  }
}
