import * as THREE from 'three';
import type { Obstacle } from './types';

/**
 * 濱海露營場（2026-12-30 Mo 新增，依參考圖佈局）：
 * 過 7-Eleven 斜對面智慧停車場（閘門 z=-1108）再往南約 50m，
 * 公路東側路邊木柵門入口（z=-1158）→ 柏油路穿樹林進場 →
 * 車泊分區（西南）與五座方形木平台（東側草地）以綠地／步道
 * 隔開、不貼車；五平台圍小廣場營火，草地不佔沙灘，東側留
 * 沙灘帶與小路走過去。木門感應汽車／單車／行人往裡開，
 * 門扇本身有動態碰撞，開門過程不穿人穿車。
 */
export const COASTAL_CAMP = {
  entrance: { x: 216, z: -1158 },
  gateX: 216,
  park: { x: 228, z: -1193.5, yaw: Math.PI }, // 車頭朝北停入車泊格
  plaza: { x: 247, z: -1165 },
  bounds: { minX: 212, maxX: 262, minZ: -1206, maxZ: -1132 },
  platforms: [
    { x: 247, z: -1149 },
    { x: 259, z: -1158 },
    { x: 256, z: -1177 },
    { x: 241, z: -1180 },
    { x: 239, z: -1168 }, // 西南平台：離車道轉彎掃掠區夠遠
  ],
};
export const inCoastalCamp = (x: number, z: number): boolean =>
  x >= COASTAL_CAMP.bounds.minX - 6 && x <= 278 &&
  z >= COASTAL_CAMP.bounds.minZ - 4 && z <= COASTAL_CAMP.bounds.maxZ + 4;

const Y = 2; // 公路平地高度（terrain x>150 回傳 2）
// 共享材質／幾何（2026-12-30 Mo 濱海到達後卡頓優化）：營地有
// 數百個小 mesh，原本每個都新建材質與幾何，繪製狀態切換與
// 幾何上傳都加重 iPad 負擔。改為同色同粗糙度共享材質、同尺寸
// 共享幾何；外觀、位置、碰撞完全不變。
const stdCache = new Map<string, THREE.MeshStandardMaterial>();
const std = (color: number, rough = 0.9, metal = 0): THREE.MeshStandardMaterial => {
  const key = `${color}|${rough}|${metal}`;
  let m = stdCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    stdCache.set(key, m);
  }
  return m;
};
const geoCache = new Map<string, THREE.BufferGeometry>();
const sharedGeo = <T extends THREE.BufferGeometry>(key: string, make: () => T): T => {
  let g = geoCache.get(key) as T | undefined;
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
};
const boxGeo = (w: number, h: number, d: number): THREE.BoxGeometry =>
  sharedGeo(`box|${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));
const planeGeo = (w: number, d: number): THREE.PlaneGeometry =>
  sharedGeo(`plane|${w}|${d}`, () => new THREE.PlaneGeometry(w, d));

export class CoastalCamp {
  public group = new THREE.Group();
  public gateOpen01 = 0;
  private gateL = new THREE.Group();
  private gateR = new THREE.Group();
  private flames: THREE.Mesh[] = [];
  private sensorPts: { x: number; z: number }[] = [];
  private elapsed = 0;
  private obstacles: Obstacle[] = [];
  private gateDyn: Obstacle[] = Array.from({ length: 6 }, () => ({ x: 9999, z: 9999, radius: 0, label: '濱海營地木門' }));

  constructor() {
    this.group.name = 'coastal-camp';
    this.build();
  }

  public setSensorPoints(pts: { x: number; z: number }[]): void {
    this.sensorPts = pts;
  }

  public update(dt: number): void {
    this.elapsed += dt;
    const g = COASTAL_CAMP.entrance;
    const near = this.sensorPts.some((p) => Math.hypot(p.x - g.x, p.z - g.z) < 10.5);
    const target = near ? 1 : 0;
    const step = dt / 1.6;
    this.gateOpen01 = THREE.MathUtils.clamp(
      this.gateOpen01 + Math.sign(target - this.gateOpen01) * Math.min(step, Math.abs(target - this.gateOpen01)), 0, 1);
    const e = this.gateOpen01 * this.gateOpen01 * (3 - 2 * this.gateOpen01);
    // 往裡（東）開：左扇（北）順時針、右扇（南）逆時針貼齊柵欄
    this.gateL.rotation.y = -e * 1.85;
    this.gateR.rotation.y = e * 1.85;
    // 動態門扇碰撞物件常駐清單、每幀更新位置（全開後半徑歸零放行）
    let gi = 0;
    for (const side of [-1, 1]) {
      const hingeZ = COASTAL_CAMP.entrance.z + side * 2.9;
      const ang = side * e * 1.85;
      for (const t of [0.9, 1.8, 2.7]) {
        const o = this.gateDyn[gi++];
        o.x = COASTAL_CAMP.gateX + Math.sin(ang) * t;
        o.z = hingeZ - side * Math.cos(ang) * t;
        o.radius = this.gateOpen01 < 0.92 ? 0.42 : 0;
      }
    }
    this.flames.forEach((f, i) => {
      const s = 1 + Math.sin(this.elapsed * 7 + i * 2.1) * 0.16;
      f.scale.set(s, 1 + Math.sin(this.elapsed * 9 + i) * 0.22, s);
    });
  }

  public getObstacles(): Obstacle[] {
    return [...this.obstacles, ...this.gateDyn];
  }

  private box(w: number, h: number, d: number, x: number, y: number, z: number,
    color: number, opts: { ry?: number; rough?: number; cast?: boolean; label?: string; hw?: number; hl?: number } = {}): THREE.Mesh {
    const m = new THREE.Mesh(boxGeo(w, h, d), std(color, opts.rough ?? 0.9));
    m.position.set(x, y, z);
    if (opts.ry) m.rotation.y = opts.ry;
    m.castShadow = opts.cast ?? true;
    m.receiveShadow = true;
    this.group.add(m);
    if (opts.label) {
      this.obstacles.push({
        x, z, radius: 0,
        hw: opts.hw ?? w / 2, hl: opts.hl ?? d / 2,
        yaw: opts.ry ?? 0, label: opts.label,
      });
    }
    return m;
  }

  private flat(w: number, d: number, x: number, z: number, color: number, yOff = 0.03, ry = 0): void {
    const m = new THREE.Mesh(planeGeo(w, d), std(color, 1));
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = ry;
    m.position.set(x, Y + yOff, z);
    m.receiveShadow = true;
    this.group.add(m);
  }

  /** 兩點間的地面帶（柏油路／步道）：寬 w，貼地不抬高車輪。 */
  private ribbon(x1: number, z1: number, x2: number, z2: number, w: number, color: number, yOff = 0.045): void {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const m = new THREE.Mesh(planeGeo(w, len), std(color, 0.96));
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = Math.atan2(x2 - x1, z2 - z1);
    m.position.set((x1 + x2) / 2, Y + yOff, (z1 + z2) / 2);
    m.receiveShadow = true;
    this.group.add(m);
  }

  private sign(text: string, sub: string, x: number, z: number, ry: number, w = 4.6): void {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 160;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#5d4630'; ctx.fillRect(0, 0, 512, 160);
    ctx.strokeStyle = '#e8d9b8'; ctx.lineWidth = 8; ctx.strokeRect(10, 10, 492, 140);
    ctx.fillStyle = '#fff6e0'; ctx.textAlign = 'center';
    ctx.font = '900 58px sans-serif'; ctx.fillText(text, 256, 74);
    ctx.font = '700 34px sans-serif'; ctx.fillStyle = '#ffe9b8'; ctx.fillText(sub, 256, 126);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const board = new THREE.Mesh(new THREE.BoxGeometry(w, w * 0.31, 0.12),
      [std(0x5d4630), std(0x5d4630), std(0x5d4630), std(0x5d4630),
       new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }), std(0x5d4630)]);
    board.position.set(x, Y + 2.15, z);
    board.rotation.y = ry;
    board.castShadow = true;
    this.group.add(board);
    for (const s of [-1, 1]) {
      const px = x + Math.cos(ry) * s * (w / 2 - 0.35);
      const pz = z - Math.sin(ry) * s * (w / 2 - 0.35);
      this.box(0.18, 2.0, 0.18, px, Y + 1.0, pz, 0x6b4f33, { label: '濱海營地牌柱', hw: 0.14, hl: 0.14, cast: false });
    }
  }

  private tree(x: number, z: number, s = 1, palm = false): void {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * s, 0.24 * s, 2.6 * s, 7), std(0x7a5a3c, 1));
    trunk.position.set(x, Y + 1.3 * s, z);
    trunk.castShadow = true;
    this.group.add(trunk);
    if (palm) {
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.32 * s, 2.6 * s, 5), std(0x3f9e57, 0.95));
        leaf.position.set(x + Math.cos(a) * 1.05 * s, Y + (2.6 + 0.55) * s, z + Math.sin(a) * 1.05 * s);
        leaf.rotation.set(Math.sin(a) * 1.15, 0, -Math.cos(a) * 1.15);
        leaf.castShadow = true;
        this.group.add(leaf);
      }
    } else {
      const greens = [0x3e7d46, 0x4c9153, 0x35703f];
      for (let i = 0; i < 3; i++) {
        const blob = new THREE.Mesh(new THREE.IcosahedronGeometry((1.35 - i * 0.28) * s, 1), std(greens[i], 1));
        blob.position.set(x + (i - 1) * 0.35 * s, Y + (3.0 + i * 0.75) * s, z + (i % 2 ? 0.3 : -0.25) * s);
        blob.castShadow = true;
        this.group.add(blob);
      }
    }
    this.obstacles.push({ x, z, radius: 0.34 * s, label: '濱海營地樹木' });
  }

  private fenceRun(x1: number, z1: number, x2: number, z2: number): void {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const ry = Math.atan2(x2 - x1, z2 - z1);
    const n = Math.max(2, Math.round(len / 2.4));
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      this.box(0.14, 1.15, 0.14, x1 + (x2 - x1) * u, Y + 0.57, z1 + (z2 - z1) * u, 0x8a6844,
        { label: '濱海營地木柵欄', hw: 0.12, hl: 0.12, cast: false });
    }
    for (const h of [0.45, 0.9]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.13, len), std(0x9a764e, 0.95));
      rail.position.set((x1 + x2) / 2, Y + h, (z1 + z2) / 2);
      rail.rotation.y = ry;
      rail.castShadow = false;
      this.group.add(rail);
    }
    this.obstacles.push({
      x: (x1 + x2) / 2, z: (z1 + z2) / 2, radius: 0,
      hw: 0.16, hl: len / 2, yaw: ry, label: '濱海營地木柵欄',
    });
  }

  private tent(x: number, z: number, ry: number, color: number): void {
    const g = new THREE.Group();
    g.position.set(x, Y + 0.24, z);
    g.rotation.y = ry;
    const body = new THREE.Mesh(new THREE.ConeGeometry(1.85, 1.75, 4), std(color, 0.92));
    body.rotation.y = Math.PI / 4;
    body.scale.set(1, 1, 1.25);
    body.position.y = 0.88;
    body.castShadow = true;
    g.add(body);
    const door = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 1.05), std(0x2e3a34, 1));
    door.position.set(0, 0.55, 1.62);
    door.rotation.x = -0.32;
    g.add(door);
    this.group.add(g);
    this.obstacles.push({ x, z, radius: 0, hw: 1.55, hl: 1.95, yaw: ry, label: '濱海營地帳篷' });
  }

  private build(): void {
    const B = COASTAL_CAMP.bounds;
    // 草地頭地（海邊草地，不是沙灘）＋東側保留沙灘帶與浪線
    this.flat(B.maxX - B.minX + 4, B.maxZ - B.minZ + 4, (B.minX + B.maxX) / 2, (B.minZ + B.maxZ) / 2, 0x6fae5e, 0.025);
    this.flat(15, B.maxZ - B.minZ + 10, 269.5, (B.minZ + B.maxZ) / 2, 0xf2ddae, 0.02);
    this.flat(2.2, B.maxZ - B.minZ + 10, 276.5, (B.minZ + B.maxZ) / 2, 0xfbf6e8, 0.035);
    // 柏油路：入口東行穿樹林 → 南轉車泊分區（與平台區隔綠地）
    this.ribbon(205, -1158, 234, -1158, 5.6, 0x4c5158);
    this.ribbon(234, -1158, 234, -1184, 5.6, 0x4c5158);
    this.flat(17, 15, 228.5, -1191.5, 0x4c5158, 0.04); // 車泊坪
    for (let i = 0; i < 5; i++) { // 車泊格線（南排五格）
      const bx = 222.4 + i * 3.1;
      this.flat(0.14, 6.4, bx - 1.45, -1193.5, 0xf5f0dc, 0.06);
      this.flat(0.14, 6.4, bx + 1.45, -1193.5, 0xf5f0dc, 0.06);
      this.flat(2.9, 0.14, bx, -1196.6, 0xf5f0dc, 0.06);
    }
    // 步道：車泊→小廣場、廣場→五平台、廣場→沙灘
    const P = COASTAL_CAMP.plaza;
    this.ribbon(234, -1184, P.x, P.z, 2.0, 0xcbb489, 0.055);
    for (const pf of COASTAL_CAMP.platforms) this.ribbon(P.x, P.z, pf.x, pf.z, 1.7, 0xcbb489, 0.055);
    this.ribbon(P.x, P.z, 272, -1165, 2.0, 0xdcc493, 0.055);
    this.ribbon(247, -1149, 247, -1134, 1.7, 0xcbb489, 0.055);
    // 小廣場（圓形碎石）＋營火
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(5.2, 28), std(0xd8c096, 1));
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.set(P.x, Y + 0.06, P.z);
    plaza.receiveShadow = true;
    this.group.add(plaza);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const stone = new THREE.Mesh(new THREE.IcosahedronGeometry(0.24, 0), std(0x8d9299, 1));
      stone.position.set(P.x + Math.cos(a) * 0.85, Y + 0.16, P.z + Math.sin(a) * 0.85);
      stone.castShadow = true;
      this.group.add(stone);
    }
    for (let i = 0; i < 4; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 1.1, 6), std(0x6b4a2e, 1));
      log.rotation.set(Math.PI / 2.4, 0, i * 0.8);
      log.position.set(P.x, Y + 0.22, P.z);
      this.group.add(log);
    }
    for (let i = 0; i < 3; i++) {
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.34 - i * 0.08, 0.95 - i * 0.16, 8),
        new THREE.MeshStandardMaterial({ color: [0xff7a26, 0xffa63d, 0xffd76a][i], emissive: [0xd8540d, 0xe07f16, 0xe8a820][i], emissiveIntensity: 1.4, roughness: 0.6 }));
      flame.position.set(P.x + (i - 1) * 0.14, Y + 0.62, P.z + (i % 2 ? 0.1 : -0.08));
      this.group.add(flame);
      this.flames.push(flame);
    }
    this.obstacles.push({ x: P.x, z: P.z, radius: 1.05, label: '濱海營地營火' });
    // 五座方形木平台（5×5m 木棧板）＋帳篷／桌椅
    const tentColors = [0xe08a4c, 0x5f9e8f, 0xd9b84a];
    COASTAL_CAMP.platforms.forEach((pf, i) => {
      this.box(5.2, 0.22, 5.2, pf.x, Y + 0.11, pf.z, 0xa87c50, { rough: 0.95 });
      for (let p = -2; p <= 2; p++) {
        this.flat(5.2, 0.07, pf.x, pf.z + p * 1.04, 0x8a6844, 0.225);
      }
      // 平台邊緣碰撞：四邊擋人車穿台，朝小廣場步道側留踏步缺口可走上台
      {
        const dx = P.x - pf.x, dz = P.z - pf.z;
        const gapSide = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'east' : 'west') : (dz > 0 ? 'south' : 'north');
        const edge = (ex: number, ez: number, hw: number, hl: number) =>
          this.obstacles.push({ x: ex, z: ez, radius: 0, hw, hl, label: `濱海營地木平台${i + 1}` });
        if (gapSide !== 'east') edge(pf.x + 2.6, pf.z, 0.14, 2.6); else { edge(pf.x + 2.6, pf.z - 1.85, 0.14, 0.75); edge(pf.x + 2.6, pf.z + 1.85, 0.14, 0.75); }
        if (gapSide !== 'west') edge(pf.x - 2.6, pf.z, 0.14, 2.6); else { edge(pf.x - 2.6, pf.z - 1.85, 0.14, 0.75); edge(pf.x - 2.6, pf.z + 1.85, 0.14, 0.75); }
        if (gapSide !== 'south') edge(pf.x, pf.z + 2.6, 2.6, 0.14); else { edge(pf.x - 1.85, pf.z + 2.6, 0.75, 0.14); edge(pf.x + 1.85, pf.z + 2.6, 0.75, 0.14); }
        if (gapSide !== 'north') edge(pf.x, pf.z - 2.6, 2.6, 0.14); else { edge(pf.x - 1.85, pf.z - 2.6, 0.75, 0.14); edge(pf.x + 1.85, pf.z - 2.6, 0.75, 0.14); }
        // 踏步石
        const sx = gapSide === 'east' ? pf.x + 2.95 : gapSide === 'west' ? pf.x - 2.95 : pf.x;
        const sz = gapSide === 'south' ? pf.z + 2.95 : gapSide === 'north' ? pf.z - 2.95 : pf.z;
        this.box(0.8, 0.12, 0.8, sx, Y + 0.06, sz, 0xb98d5e);
      }
      if (i < 3) this.tent(pf.x, pf.z - 0.4, Math.atan2(P.x - pf.x, P.z - pf.z), tentColors[i]);
      else {
        // 空平台留給玩家擺裝備：野餐桌＋長椅
        this.box(1.7, 0.09, 0.9, pf.x, Y + 0.78, pf.z, 0xb98d5e, { label: '濱海營地野餐桌', hw: 0.9, hl: 0.5 });
        for (const s of [-1, 1]) this.box(1.7, 0.08, 0.32, pf.x, Y + 0.5, pf.z + s * 0.72, 0xa87c50, { label: '濱海營地長椅', hw: 0.9, hl: 0.2 });
        for (const sx of [-0.7, 0.7]) this.box(0.12, 0.78, 0.8, pf.x + sx, Y + 0.39, pf.z, 0x8a6844);
      }
      this.sign(`營位 ${i + 1}`, '木平台', i === 4 ? pf.x + 3.1 : pf.x - 3.1, i === 4 ? pf.z - 2.4 : pf.z + 2.4, -Math.PI / 2, 1.5); // 5號西側是車道，牌柱移東側
    });
    // 盥洗小屋（西北草地，離平台與車泊都有距離）＋水龍頭／電源樁
    const wx = 222, wz = -1144;
    this.box(5.4, 2.6, 3.6, wx, Y + 1.3, wz, 0xe8e0cc, { label: '濱海營地盥洗間', hw: 2.75, hl: 1.85 });
    const roofL = this.box(5.9, 0.14, 2.25, wx, Y + 3.05, wz - 0.92, 0x7a5a44);
    roofL.rotation.x = -0.42;
    const roofR = this.box(5.9, 0.14, 2.25, wx, Y + 3.05, wz + 0.92, 0x7a5a44);
    roofR.rotation.x = 0.42;
    this.box(0.95, 2.05, 0.1, wx - 1.4, Y + 1.05, wz + 1.84, 0x5f7d8a);
    this.box(0.95, 2.05, 0.1, wx + 1.4, Y + 1.05, wz + 1.84, 0x5f7d8a);
    this.sign('盥洗間', '淋浴・洗手台', wx, wz + 3.4, 0, 2.6);
    for (const [px, pz] of [[237, -1188], [252, -1152], [242, -1174]] as const) {
      this.box(0.34, 1.05, 0.34, px, Y + 0.52, pz, 0x3f6d5a, { label: '濱海營地電源樁', hw: 0.22, hl: 0.22 });
      this.box(0.4, 0.12, 0.4, px, Y + 1.1, pz, 0xf2c14e);
    }
    // 單車停放架（車泊與步道交界）
    for (let i = 0; i < 4; i++) {
      const bx = 236.5, bz = -1180 + i * 1.1;
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.045, 6, 14, Math.PI), std(0x9aa2ab, 0.45, 0.6));
      hoop.position.set(bx, Y + 0.05, bz);
      hoop.rotation.y = Math.PI / 2;
      this.group.add(hoop);
    }
    this.obstacles.push({ x: 236.5, z: -1178.4, radius: 0, hw: 0.4, hl: 2.0, label: '濱海營地單車架' });
    // 木柵欄圍場：西側入口留門洞、東側沙灘小路留缺口
    this.fenceRun(213, B.maxZ, 213, -1152.6);
    this.fenceRun(213, -1163.4, 213, B.minZ);
    this.fenceRun(213, B.maxZ, B.maxX, B.maxZ);
    this.fenceRun(213, B.minZ, B.maxX, B.minZ);
    this.fenceRun(B.maxX, B.maxZ, B.maxX, -1167.5);
    this.fenceRun(B.maxX, -1162.5, B.maxX, B.minZ);
    // 入口木門：雙扇往裡開（感應），門柱＋招牌
    for (const side of [-1, 1]) {
      this.box(0.34, 2.5, 0.34, COASTAL_CAMP.gateX, Y + 1.25, COASTAL_CAMP.entrance.z + side * 3.1, 0x6b4f33,
        { label: '濱海營地門柱', hw: 0.22, hl: 0.22 });
    }
    const leaf = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(COASTAL_CAMP.gateX, Y, COASTAL_CAMP.entrance.z + side * 2.9);
      for (let i = 0; i < 5; i++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.5, 0.42), std(i % 2 ? 0x9a764e : 0x8a6844, 0.95));
        slat.position.set(0, 0.85, -side * (0.35 + i * 0.55));
        slat.castShadow = true;
        pivot.add(slat);
      }
      for (const h of [0.45, 1.3]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.16, 2.85), std(0x7a5a3c, 0.95));
        rail.position.set(0.08, h, -side * 1.45);
        pivot.add(rail);
      }
      this.group.add(pivot);
      return pivot;
    };
    this.gateL = leaf(1);
    this.gateR = leaf(-1);
    this.sign('濱海露營場', '木平台・車泊・沙灘小路', 213.5, -1147.5, -Math.PI / 2, 5.2);
    this.sign('濱海露營場', '前方 50m 右轉', 213.5, -1136, -Math.PI / 2, 4.2);
    // 樹林圍路與分區綠帶（不擋路／平台／步道）
    const trees: [number, number, number, boolean][] = [
      [219, -1152, 1.1, false], [225, -1152.5, 1.25, false], [231, -1152, 1.05, true],
      [219, -1164, 1.2, false], [225, -1164.5, 1.0, true], [229, -1170, 1.15, false],
      [240, -1170, 0.95, false], [253, -1166, 1.1, true], [260, -1146, 1.2, true],
      [254, -1140, 1.0, false], [242, -1140, 1.15, false], [230, -1140, 1.0, true],
      [217, -1176, 1.1, false], [217, -1190, 1.25, true], [217, -1202, 1.0, false],
      [228, -1202.5, 1.1, false], [240, -1196, 1.2, false], [252, -1190, 1.05, true],
      [259, -1200, 1.15, false], [260, -1138, 1.0, true], [238, -1154, 0.9, false],
      [244, -1188, 1.0, false], [234, -1146, 0.95, true],
    ];
    for (const [tx, tz, s, palm] of trees) this.tree(tx, tz, s, palm);
    // 步道燈
    for (const [lx, lz] of [[220, -1155.4], [230, -1160.6], [236.5, -1172], [243, -1161], [255, -1168.5], [265, -1162.5]] as const) {
      this.box(0.14, 0.85, 0.14, lx, Y + 0.42, lz, 0x4a4238, { label: '濱海營地步道燈', hw: 0.12, hl: 0.12, cast: false });
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: 0xffc46a, emissiveIntensity: 1.2 }));
      bulb.position.set(lx, Y + 0.95, lz);
      this.group.add(bulb);
    }
  }
}
