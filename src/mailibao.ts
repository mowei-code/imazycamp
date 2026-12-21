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
    const cream = new THREE.MeshStandardMaterial({ color: '#f6e7cf', roughness: 1 });
    const black = new THREE.MeshStandardMaterial({ color: '#111111', roughness: 0.92 });
    const white = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.94 });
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
    // 頭頂毛撮：扁平毛束往左前方倒伏，像原玩偶，不是皇冠尖刺。
    for (let i = 0; i < 6; i++) {
      const tuft = add(this.head, new THREE.SphereGeometry(0.016, 12, 8), cream,
        -0.040 + i * 0.014, 0.071 + Math.sin(i * 1.7) * 0.004, 0.018 - Math.abs(i - 2.5) * 0.003,
        1.55, 0.42, 0.72);
      tuft.rotation.z = 0.55 - i * 0.20; tuft.rotation.y = -0.35 + i * 0.12;
    }
    // 不對稱大眼：左直立粗橢圓 0，右同尺寸條紋橢圓（原玩偶招牌）。
    const eyeL = add(this.head, new THREE.TorusGeometry(0.017, 0.0068, 10, 24), black, -0.031, 0.018, 0.066, 0.74, 1.42, 0.55);
    const eyeR = new THREE.Group(); eyeR.position.set(0.032, 0.018, 0.066); eyeR.name = 'MailibaoPart'; this.head.add(eyeR);
    add(eyeR, new THREE.SphereGeometry(0.018, 16, 12), cream, 0, 0, -0.003, 0.74, 1.42, 0.32);
    for (let i = 0; i < 7; i++) {
      const yy = -0.020 + i * 0.0067;
      const w = 0.024 * Math.sqrt(Math.max(0.12, 1 - (yy / 0.026) ** 2));
      add(eyeR, new THREE.BoxGeometry(w, 0.0038, 0.004), black, 0, yy, 0.004);
    }
    add(eyeR, new THREE.BoxGeometry(0.0038, 0.050, 0.004), black, 0, 0, 0.004);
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
    this.panel.style.cssText = [
      'position:fixed', 'left:max(12px,env(safe-area-inset-left))', 'top:23%',
      'width:min(330px,72vw)', 'z-index:46', 'display:none',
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
      if (!this.voiceOn && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    });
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
    this.panel.style.display = 'block';
    this.ask('here');
  }

  public close(): void {
    this.panel.style.display = 'none';
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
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
    this.talkUntil = performance.now() + Math.min(6500, 1400 + text.length * 85);
    if (this.voiceOn && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        window.speechSynthesis.resume();
        const u = new SpeechSynthesisUtterance(text.replace(/🧸|🔑/g, ''));
        u.lang = 'zh-TW'; u.rate = 1.02; u.pitch = 1.25; u.volume = 1;
        const voice = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith('zh'));
        if (voice) u.voice = voice;
        window.speechSynthesis.speak(u);
      } catch { /* 語音不可用只留氣泡 */ }
    }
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
