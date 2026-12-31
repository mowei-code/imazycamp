import * as THREE from 'three';
import type { Obstacle } from './types';
import { attachParkedCar } from './parkedCars';

/**
 * 收費自動停車＋電動車充電停車場（2026-12-18 Mo）：
 * 比照車庫旁家前五格停車場，在全家、7-Eleven、山頂露營場、
 * 黃金海岸營地附近各設置一座；便利商店兩座位於商店斜對面後方
 * 28m（2026-12-19 Mo：直接面對面會與店門口格感應混淆，往後移
 * 至少 20m 分開感應區），閘門凹入場地退離路緣 7.3m，
 * 不凸出路面；每座距景點／店門 10m 以上，
 * 五個車位、自動停車、進場計次繳費閘門，每格一座國際標準
 * IEC 62196 Type 2 交流＋CCS Combo 2 直流雙槍充電座。
 * 山頂沿用既有東側五格（已整平的營地平台），只補閘門／繳費／
 * 充電座，不另塞一座到不平的山坡；黃金海岸選海岸路南側平坦
 * 沙地整地壓平（terrain 同步壓平），不壓營地與沙灘活動區。
 */
export interface PaidParkingStall {
  id: string;
  index: number;
  x: number;
  z: number;
  yaw: number;
  occupied: boolean;
  charger: { x: number; z: number; yaw: number };
}
export interface PaidParkingLot {
  id: 'familymart' | 'seven' | 'summit' | 'beach';
  name: string;
  shortName: string;
  fee: number;
  groundY: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  gate: { x: number; z: number; side: 'east' | 'west' | 'north' | 'south' };
  /** 景點／店門座標：驗證停車場邊界距景點 >10m。 */
  attraction: { x: number; z: number; label: string };
  /** 通道中心線（自動停車進格前對齊點的軸） */
  aisle: { x: number; z: number };
  stalls: PaidParkingStall[];
}

const stallRow = (
  lotId: string,
  centers: [number, number][],
  yaw: number,
  occupiedIndex: number,
  chargerAt: (x: number, z: number, i: number) => { x: number; z: number; yaw: number },
): PaidParkingStall[] => centers.map(([x, z], i) => ({
  id: `paid-${lotId}-${i + 1}`,
  index: i,
  x, z, yaw,
  occupied: i === occupiedIndex,
  charger: chargerAt(x, z, i),
}));

export const PAID_PARKING_LOTS: PaidParkingLot[] = [
  {
    // 全家在公路西側、店門 (193,-640)；智慧停車場在斜對面東側
    // 後方 28m（閘門軸線 z=-668），與店門口格感應區完全分開。
    // 閘門 x=218，退離東側路緣 x=210.7 共 7.3m，入口車道凹入
    // 場地，等待車輛不凸出路面。車格倒車入格、車頭朝西向通道。
    id: 'familymart', name: '全家斜對面後方智慧充電停車場', shortName: '全家後方智慧停車場',
    fee: 30, groundY: 2,
    bounds: { minX: 218, maxX: 242.4, minZ: -684, maxZ: -652 }, // 兩端各加 4.8m 迴轉淨空，邊格定位點不穿圍籬,
    gate: { x: 218, z: -668, side: 'west' },
    attraction: { x: 193, z: -640, label: '全家店門' },
    aisle: { x: 225.5, z: -668 },
    stalls: stallRow('familymart',
      [[233.5, -660.4], [233.5, -664.2], [233.5, -668], [233.5, -671.8], [233.5, -675.6]],
      Math.PI / 2, 4,
      (x, z) => ({ x: 237.1, z: z - 1.25, yaw: -Math.PI / 2 })),
  },
  {
    // 7-Eleven 在公路東側、店門 (219,-1080)；智慧停車場在斜對面
    // 西側後方 28m（閘門軸線 z=-1108），感應區與店門口格分開。
    // 閘門 x=194，退離西側路緣 x=201.3 共 7.3m，入口車道凹入
    // 場地不凸出路面。車格倒車入格、車頭朝東向通道。
    id: 'seven', name: '7-Eleven 斜對面後方智慧充電停車場', shortName: '7-Eleven 後方智慧停車場',
    fee: 30, groundY: 2,
    bounds: { minX: 169.6, maxX: 194, minZ: -1124, maxZ: -1092 }, // 兩端各加 4.8m 迴轉淨空，邊格換格不穿圍籬卡住,
    gate: { x: 194, z: -1108, side: 'east' },
    attraction: { x: 219, z: -1080, label: '7-Eleven 店門' },
    aisle: { x: 186.5, z: -1108 },
    stalls: stallRow('seven',
      [[178.5, -1100.4], [178.5, -1104.2], [178.5, -1108], [178.5, -1111.8], [178.5, -1115.6]],
      -Math.PI / 2, 4,
      (x, z) => ({ x: 174.9, z: z + 1.25, yaw: Math.PI / 2 })),
  },
  {
    // 山頂既有東側五格（營地平台已整平 26m）：格心距營地中心
    // (-50,-68) 約 13m 以上；補南側通道閘門、繳費機與每格充電座。
    id: 'summit', name: '山頂露營場收費充電停車場', shortName: '山頂停車場',
    fee: 30, groundY: 26,
    bounds: { minX: -45.7, maxX: -27.2, minZ: -75.2, maxZ: -50.2 }, // 架橋平台東側：寬通道＋南端迴轉灣；西界退離泥土路轉彎軌跡，路過單格出場不誤入智慧場
    gate: { x: -43.6, z: -75.2, side: 'south' },
    attraction: { x: -50, z: -68, label: '山頂營地中心' },
    aisle: { x: -43.6, z: -65.2 },
    stalls: stallRow('summit',
      [[-36.5, -71], [-36.5, -68.1], [-36.5, -65.2], [-36.5, -62.3], [-36.5, -59.4]],
      Math.PI / 2, 3,
      (x, z) => ({ x: -32.55, z: z + 1.05, yaw: -Math.PI / 2 })),
  },
  {
    // 黃金海岸：海岸路南側平坦沙地整地（terrain 壓平 1.85m），
    // 西緣 x=18 距金黃沙灘停車位／營地 (2,21.5) 16m，閘門朝北
    // 接海岸路，不塞進不平的沙丘或營地活動區。
    id: 'beach', name: '黃金海岸收費充電停車場', shortName: '黃金海岸停車場',
    fee: 30, groundY: 1.85,
    bounds: { minX: 13.2, maxX: 46.8, minZ: 13, maxZ: 31 }, // 左右各加 4.8m 迴轉淨空，邊格定位點不穿圍籬,
    gate: { x: 30, z: 13, side: 'north' },
    attraction: { x: 2, z: 21.5, label: '金黃沙灘營地' },
    aisle: { x: 30, z: 16.8 },
    stalls: stallRow('beach',
      [[22.4, 24.2], [26.2, 24.2], [30, 24.2], [33.8, 24.2], [37.6, 24.2]],
      0, 4,
      (x, z) => ({ x: x + 1.25, z: 27.35, yaw: Math.PI })),
  },
];

export const paidLotById = (id: string): PaidParkingLot | undefined =>
  PAID_PARKING_LOTS.find((l) => l.id === id);
export const inPaidLot = (lot: PaidParkingLot, x: number, z: number, y?: number): boolean =>
  x >= lot.bounds.minX && x <= lot.bounds.maxX && z >= lot.bounds.minZ && z <= lot.bounds.maxZ &&
  // 山頂架橋平台與下層環山公路平面重疊：高度不在場地層不算進場，
  // 下層車輛不會被誤認在智慧場內而直切上層通道。
  (y === undefined || Math.abs(y - lot.groundY) < 3);
/** 停車場邊界距景點的最近距離（驗證 >10m）。 */
export const paidLotAttractionDist = (lot: PaidParkingLot): number => {
  const dx = Math.max(lot.bounds.minX - lot.attraction.x, 0, lot.attraction.x - lot.bounds.maxX);
  const dz = Math.max(lot.bounds.minZ - lot.attraction.z, 0, lot.attraction.z - lot.bounds.maxZ);
  return Math.hypot(dx, dz);
};

function mat(color: number, rough = 0.85, emissive = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color, roughness: rough, metalness: 0.08,
    emissive, emissiveIntensity: emissive ? 0.85 : 0,
  });
}
function box(parent: THREE.Object3D, w: number, h: number, d: number,
  x: number, y: number, z: number, color: number,
  opts: { rough?: number; emissive?: number; cast?: boolean; ry?: number } = {}): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, opts.rough, opts.emissive));
  m.position.set(x, y, z);
  if (opts.ry) m.rotation.y = opts.ry;
  m.castShadow = opts.cast !== false;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
function cyl(parent: THREE.Object3D, r: number, h: number,
  x: number, y: number, z: number, color: number, rough = 0.5): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 10), mat(color, rough));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
function signTexture(lines: string[], bg: string, fg = '#ffffff'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 768; c.height = lines.length > 1 ? 320 : 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect(4, 4, c.width - 8, c.height - 8, 30); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.roundRect(10, 10, c.width - 20, c.height - 20, 24); ctx.stroke();
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  lines.forEach((line, i) => {
    ctx.font = `bold ${lines.length > 1 && i > 0 ? 58 : 72}px "PingFang TC","Microsoft JhengHei",sans-serif`;
    ctx.fillText(line, c.width / 2, c.height * (i + 0.5) / lines.length, c.width - 60);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 2;
  return tex;
}
/** 實體牌面：背板＋雙面字面，固定在柱體／機身上，不用浮空 Sprite。 */
function plaque(parent: THREE.Object3D, text: string, w: number, h: number,
  x: number, y: number, z: number, ry: number, bg: string): THREE.Group {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; g.name = 'parking-sign-plaque';
  const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.045), mat(0x394353, 0.5));
  back.castShadow = true; back.receiveShadow = true; g.add(back);
  const tex = signTexture([text], bg);
  for (const side of [1, -1]) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.03, h - 0.03),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 }));
    face.position.z = side * 0.026; if (side < 0) face.rotation.y = Math.PI;
    g.add(face);
  }
  parent.add(g); return g;
}
/** 地面標線字：平貼瀝青，車輪壓過是標線不是穿模。 */
function groundMark(parent: THREE.Object3D, text: string, w: number, h: number,
  x: number, y: number, z: number, rz: number, bg: string): void {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ map: signTexture([text], bg), roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.rotation.set(-Math.PI / 2, 0, rz); m.position.set(x, y, z);
  m.receiveShadow = true; m.name = 'parking-ground-mark'; parent.add(m);
}
/** 閘門立柱牌位置：整塊牌面退到開口外至少 0.7m，柱腳也不佔車道（碰撞同步）。 */
function gateSignPose(lot: PaidParkingLot): { x: number; z: number; ry: number; poles: [number, number][] } {
  switch (lot.id) {
    case 'familymart': return { x: lot.gate.x + 0.35, z: lot.gate.z + 9.6, ry: -Math.PI / 2, poles: [[lot.gate.x + 0.35, lot.gate.z + 8.4], [lot.gate.x + 0.35, lot.gate.z + 10.8]] };
    case 'seven': return { x: lot.gate.x - 0.35, z: lot.gate.z - 9.6, ry: Math.PI / 2, poles: [[lot.gate.x - 0.35, lot.gate.z - 10.8], [lot.gate.x - 0.35, lot.gate.z - 8.4]] };
    // 開口 x25.4..34.6；牌面 x35.3..38.5，東側淨空 0.7m。
    case 'beach': return { x: 38.8, z: 13.35, ry: Math.PI, poles: [[37.6, 13.35], [40.0, 13.35]] };
    // 牌面 x-42.0..-38.8：退在入口通道 x=-42.8 東側，柱腳不進車輛掃掠路徑。
    case 'summit': return { x: -34.8, z: -74.9, ry: Math.PI, poles: [[-36.0, -74.9], [-33.6, -74.9]] }; // 閘口東側，避開通道與倒車掃掠
  }
}
/** 繳費機位置：放在閘口旁的場內邊緣，不壓開口邊線、不進車輛掃掠路徑。 */
function paymentPose(lot: PaidParkingLot): { x: number; z: number } {
  switch (lot.id) {
    case 'familymart': return { x: lot.gate.x + 1.2, z: lot.gate.z - 9.5 };
    case 'seven': return { x: lot.gate.x - 1.2, z: lot.gate.z + 9.5 };
    case 'beach': return { x: 38.1, z: 15.0 };
    case 'summit': return { x: -38.2, z: -77.2 }; // 閘口東北場外邊緣：避開通道、迴轉灣與倒車弧掃掠
  }
}
/** 閘門機箱（2026-12-19 Mo）：由開口邊緣往中間移，距行車中心線
 *  約 3.35m（山頂受格位限制 4.2m），退入場內側不壓公路車道；
 *  桿身加長全跨開口（2026-12-23 Mo 全五座加長完整）。 */
function gateMachinePose(lot: PaidParkingLot): { x: number; z: number; dx: number; dz: number } {
  switch (lot.id) {
    case 'familymart': return { x: lot.gate.x + 0.8, z: lot.gate.z + 3.35, dx: 0, dz: -1 };
    case 'seven': return { x: lot.gate.x + 0.6, z: lot.gate.z - 3.35, dx: 0, dz: 1 };
    case 'beach': return { x: 23.2, z: 13.8, dx: 1, dz: 0 };
    case 'summit': return { x: -39.4, z: -75.9, dx: -1, dz: 0 }; // 機箱向通道中間移，長桿向上抬，避開掃掠
  }
}

/** 國際標準充電座：Type 2（IEC 62196）＋ CCS Combo 2 雙槍、螢幕、狀態燈、電纜。 */
function buildCharger(parent: THREE.Group, lot: PaidParkingLot, stall: PaidParkingStall,
  leds: Map<string, THREE.MeshStandardMaterial>): void {
  const { x, z, yaw } = stall.charger;
  const g = new THREE.Group();
  g.position.set(x, lot.groundY, z);
  g.rotation.y = yaw;
  g.name = `charger-${stall.id}`;
  parent.add(g);
  // 底座＋機身（深灰＋薄荷綠飾條，與露營車同色系）
  box(g, 0.72, 0.12, 0.52, 0, 0.06, 0, 0x394353);
  box(g, 0.62, 1.42, 0.42, 0, 0.82, 0, 0x222831, { rough: 0.45 });
  box(g, 0.64, 0.16, 0.44, 0, 1.46, 0, 0x2e9e7b, { rough: 0.4 });
  // 螢幕（充電狀態／電量／金額）
  box(g, 0.44, 0.34, 0.04, 0, 1.18, 0.23, 0x9fe4ff, { emissive: 0x5fb6dd, cast: false });
  box(g, 0.36, 0.05, 0.045, 0, 1.24, 0.235, 0xffffff, { cast: false });
  box(g, 0.28, 0.05, 0.045, -0.04, 1.12, 0.235, 0x2e9e7b, { cast: false });
  // 狀態燈（待機藍／充電綠，main 切換）
  const ledMat = new THREE.MeshStandardMaterial({
    color: 0x3a9bdc, emissive: 0x1f7fc4, emissiveIntensity: 1.4, roughness: 0.35,
  });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), ledMat);
  led.position.set(0.22, 1.46, 0.2);
  g.add(led);
  leds.set(stall.id, ledMat);
  // 雙槍掛座：左 Type 2 交流、右 CCS Combo 2 直流，槍柄＋接頭
  for (const [gx, color] of [[-0.17, 0x2e7d6b], [0.17, 0x1f5fa8]] as const) {
    box(g, 0.16, 0.3, 0.08, gx, 0.72, 0.24, 0x11161c, { cast: false });
    const gun = box(g, 0.09, 0.34, 0.13, gx, 0.74, 0.31, color, { rough: 0.4 });
    gun.rotation.x = 0.18;
    cyl(g, 0.045, 0.12, gx, 0.56, 0.33, 0xd8dee6, 0.3).rotation.x = Math.PI / 2;
  }
  // 電纜：槍座垂到機身下方的彎曲線（靜態掛線；充電中另有連車電纜）
  const cablePts = [
    new THREE.Vector3(0.17, 0.58, 0.3),
    new THREE.Vector3(0.34, 0.34, 0.34),
    new THREE.Vector3(0.3, 0.12, 0.26),
    new THREE.Vector3(0.12, 0.2, 0.22),
  ];
  const cable = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cablePts), 16, 0.028, 7),
    mat(0x14181e, 0.6));
  cable.castShadow = true;
  g.add(cable);
  // 標示牌由充電座頂部雙短柱固定（不再浮空），編號牌貼機身正面；
  // 柱頂齊平牌底，不穿進牌面（Mo 2026-12-25 牌柱不穿插）
  for (const px of [-0.24, 0.24]) cyl(g, 0.022, 0.34, px, 1.70, 0, 0x6b7682, 0.35);
  plaque(g, '⚡ Type 2・CCS2', 0.78, 0.22, 0, 1.98, 0, 0, 'rgba(10,70,60,0.96)');
  plaque(g, `${stall.index + 1} 號充電座`, 0.52, 0.16, 0, 0.3, 0.235, 0, 'rgba(20,60,120,0.96)');
}

/** 黃金海岸前庭植栽：北側兩座貼齊前庭極角，完全退出海岸路
 *  雙向車道與進出場掃掠路徑；北側與海岸路西行車道重疊不設植栽
 *  （2026-12-20 實測碰撞後修正）。 */
const BEACH_FORECOURT_PLANTERS = [[15.0, 11.2], [45.0, 11.2]] as const;

export class PaidParkingSystem {
  public group = new THREE.Group();
  /** 每座停車場的場景群組（依玩家距離分段顯示，2026-12-30 效能）。 */
  private lotGroups = new Map<string, THREE.Group>();
  private gateArms = new Map<string, { arm: THREE.Group; open01: number; hold: boolean; obstacle: Obstacle; homeX: number; homeZ: number }>();
  private chargerLeds = new Map<string, THREE.MeshStandardMaterial>();
  private chargeCable: THREE.Line;
  private cableMat = new THREE.LineBasicMaterial({ color: 0x14181e, linewidth: 3 });

  constructor(scene: THREE.Scene) {
    for (const lot of PAID_PARKING_LOTS) this.buildLot(lot);
    // 充電中連到車身的電纜（下垂曲線，main 每幀更新端點）
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(20 * 3), 3));
    this.chargeCable = new THREE.Line(geo, this.cableMat);
    this.chargeCable.visible = false;
    this.chargeCable.frustumCulled = false;
    this.group.add(this.chargeCable);
    scene.add(this.group);
  }

  private buildLot(lot: PaidParkingLot): void {
    const g = new THREE.Group();
    g.name = `paid-parking-${lot.id}`;
    this.group.add(g);
    this.lotGroups.set(lot.id, g);
    const gy = lot.groundY;
    const b = lot.bounds;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    const summit = lot.id === 'summit';
    if (!summit) {
      // 瀝青坪面（頂面 gy+0.02，輪胎貼地不陷）＋整地裙邊接地
      const apron = box(g, w, 0.5, d, cx, gy - 0.23, cz, 0x565d66, { rough: 0.95 });
      apron.castShadow = false;
      // 閘門內縮（Mo 2026-12-18：閘門離馬路太近）：場地整體退離
      // 馬路 6m，閘口前留進場車道，車停在閘門前不佔馬路車道。
      const driveway = lot.id === 'familymart' ? { x: lot.gate.x - 3.65, z: lot.gate.z, w: 7.3, d: 13 }
        : lot.id === 'seven' ? { x: lot.gate.x + 3.65, z: lot.gate.z, w: 7.3, d: 13 }
        : { x: 30, z: 6.9, w: 33.6, d: 12.2 }; // 黃金海岸：閘門前全寬迴轉前庭
      const driveApron = box(g, driveway.w, 0.5, driveway.d, driveway.x, gy - 0.23, driveway.z, 0x565d66, { rough: 0.95 });
      driveApron.castShadow = false;
      if (lot.id === 'beach') {
        // 前庭分流標線：西側進場、東側出場，中間保留完整迴轉淨空；
        // 邊緣低緣石與植栽只放在掃掠路徑外，草坡不再侵入車道。
        for (const lx of [23.5, 36.5]) box(g, 0.16, 0.03, 11.4, lx, gy + 0.035, 6.9, 0xf5f0dc, { cast: false });
        for (let z = 2.2; z <= 11.8; z += 2.4) box(g, 0.14, 0.03, 1.15, 30, gy + 0.035, z, 0xf2c14e, { cast: false });
        groundMark(g, '↺ 迴轉區', 4.8, 1.15, 19.2, gy + 0.06, 9.8, 0, 'rgba(20,60,120,0.96)');
        groundMark(g, '進場 ↓', 3.4, 0.95, 26.7, gy + 0.06, 10.6, 0, 'rgba(10,90,60,0.96)');
        groundMark(g, '出場 ↑', 3.4, 0.95, 33.3, gy + 0.06, 3.2, Math.PI, 'rgba(150,24,30,0.96)');
        for (const [px, pz] of BEACH_FORECOURT_PLANTERS) {
          box(g, 2.4, 0.42, 1.15, px, gy + 0.21, pz, 0x8a6a48, { rough: 0.9 });
          const shrub = new THREE.Mesh(new THREE.SphereGeometry(0.72, 10, 8), mat(0x4f7d4a, 0.95));
          shrub.position.set(px, gy + 0.72, pz); shrub.scale.y = 0.72; shrub.castShadow = true; g.add(shrub);
        }
        // 北緣與海岸路銜接處只畫邊線，不立圍籬擋迴轉。
        box(g, 33.6, 0.035, 0.16, 30, gy + 0.035, 0.95, 0xf5f0dc, { cast: false });
      }
      // 通道方向箭頭（進場／出場）
      const arrow = (ax: number, az: number, ry: number) => {
        const shaft = box(g, 0.5, 0.03, 2.4, ax, gy + 0.035, az, 0xf5f0dc, { cast: false });
        shaft.rotation.y = ry;
        const head = box(g, 1.3, 0.03, 0.5, ax, gy + 0.035, az, 0xf5f0dc, { cast: false });
        head.rotation.y = ry;
        head.position.x += Math.sin(ry) * -1.3;
        head.position.z += Math.cos(ry) * -1.3;
      };
      if (lot.id === 'beach') { arrow(26, 16.8, Math.PI); arrow(34, 16.8, 0); arrow(26.7, 7.2, Math.PI); arrow(33.3, 7.2, 0); arrow(19.2, 5.2, -Math.PI / 2); arrow(40.8, 8.6, Math.PI / 2); }
      else if (lot.id === 'familymart') { arrow(227, lot.gate.z + 6, -Math.PI / 2); arrow(227, lot.gate.z - 6, Math.PI / 2); }
      else { arrow(185, lot.gate.z + 6, Math.PI / 2); arrow(185, lot.gate.z - 6, -Math.PI / 2); }
      // 五格格線＋編號＋輪檔（格深 7.5m、格寬 3.8m，同家前停車場）
      for (const stall of lot.stalls) {
        const alongX = lot.id !== 'beach'; // 商店格深東西向、海岸格深南北向
        for (const s of [-1.9, 1.9]) {
          if (alongX) box(g, 7.5, 0.03, 0.18, stall.x, gy + 0.035, stall.z + s, 0xf5f0dc, { cast: false });
          else box(g, 0.18, 0.03, 7.5, stall.x + s, gy + 0.035, stall.z, 0xf5f0dc, { cast: false });
        }
        // 格尾線＋EV 充電格綠框（倒車入格：車頭朝通道，格尾在車尾後方）
        const fx = Math.sin(stall.yaw), fz = Math.cos(stall.yaw); // 格尾方向（車尾朝向）
        const backX = stall.x + fx * 3.75, backZ = stall.z + fz * 3.75;
        if (alongX) box(g, 0.18, 0.03, 3.8, backX, gy + 0.035, stall.z, 0x2e9e7b, { cast: false });
        else box(g, 3.8, 0.03, 0.18, stall.x, gy + 0.035, backZ, 0x2e9e7b, { cast: false });
        // 格號／EV 改地面標線（平貼坪面，車壓過不穿牌）
        groundMark(g, `${stall.index + 1}`, 1.25, 0.62,
          stall.x - fx * 2.55, gy + 0.06, stall.z - fz * 2.55, stall.yaw, 'rgba(20,60,120,0.96)');
        groundMark(g, '⚡ EV', 1.45, 0.55,
          stall.x + fx * 2.35, gy + 0.06, stall.z + fz * 2.35, stall.yaw, 'rgba(10,90,60,0.96)');
        // 輪檔
        if (alongX) box(g, 0.22, 0.16, 1.9, stall.x + fx * 3.1, gy + 0.08, stall.z, 0xf2c14e, { cast: false });
        else box(g, 1.9, 0.16, 0.22, stall.x, gy + 0.08, stall.z + fz * 3.1, 0xf2c14e, { cast: false });
      }
      // 圍籬：四邊整段，閘門邊留 5.6m 開口（不擋店門／營地動線）
      const fence = (x: number, z: number, fw: number, fd: number) => {
        if (fw < 0.4 && fd < 0.4) return;
        box(g, fw, 0.08, fd, x, gy + 1.02, z, 0x8a949e, { rough: 0.4 });
        box(g, fw, 0.08, fd, x, gy + 0.55, z, 0x8a949e, { rough: 0.4 });
        const n = Math.max(2, Math.round(Math.max(fw, fd) / 2.2));
        for (let i = 0; i <= n; i++) {
          const t = i / n - 0.5;
          cyl(g, 0.045, 1.1, x + (fw > fd ? t * fw : 0), gy + 0.55, z + (fd >= fw ? t * fd : 0), 0x6b7682, 0.35);
        }
      };
      const gateHalf = 6.5; // 13m 寬開口，露營車轉彎尾巴不掃圍籬角
      // 北／南邊（z 固定）
      for (const zEdge of [b.maxZ, b.minZ]) {
        if (lot.gate.z === zEdge) {
          const leftW = (lot.gate.x - gateHalf) - b.minX;
          const rightW = b.maxX - (lot.gate.x + gateHalf);
          fence(b.minX + leftW / 2, zEdge, leftW, 0.1);
          fence(b.maxX - rightW / 2, zEdge, rightW, 0.1);
        } else fence(cx, zEdge, w, 0.1);
      }
      // 西／東邊（x 固定）
      for (const xEdge of [b.minX, b.maxX]) {
        if (lot.gate.x === xEdge) {
          const topD = b.maxZ - (lot.gate.z + gateHalf);
          const botD = (lot.gate.z - gateHalf) - b.minZ;
          fence(xEdge, b.maxZ - topD / 2, 0.1, topD);
          fence(xEdge, b.minZ + botD / 2, 0.1, botD);
        } else fence(xEdge, cz, 0.1, d);
      }
      // 佔用格停放車（真實模型）
      for (const stall of lot.stalls) {
        if (!stall.occupied) continue;
        const car = new THREE.Group();
        car.position.set(stall.x, gy + 0.02, stall.z);
        car.rotation.y = stall.yaw + Math.PI;
        g.add(car);
        attachParkedCar(car, 'suv', lot.id === 'beach' ? 0xe8b13c : 0x7fb69e, 4.7);
      }
    }
    // 每格充電座（山頂既有五格也補齊）；山頂格號已是貼地數字，再補 EV 地面標線
    for (const stall of lot.stalls) buildCharger(g, lot, stall, this.chargerLeds);
    if (summit) for (const stall of lot.stalls)
      groundMark(g, '⚡ EV', 1.45, 0.55, stall.x + 2.35, gy + 0.13, stall.z, stall.yaw, 'rgba(10,90,60,0.96)');
    // 收費閘門：機箱＋完整紅白桿全跨開口（2026-12-23 Mo：好幾座
    // 閘門太短，全五座加長完整往上；家前場在 journey 同規格）。
    // 進場靠近自動往上抬；出場繳費後放行。
    const gate = lot.gate;
    const machine = gateMachinePose(lot);
    const armDir = { x: machine.dx, z: machine.dz };
    const postX = machine.x; // 機箱退入場內側，不壓公路車道
    const postZ = machine.z;
    box(g, 0.55, 1.15, 0.45, postX, gy + 0.58, postZ, 0xf2c14e, { rough: 0.5 });
    box(g, 0.4, 0.3, 0.05, postX, gy + 0.88, postZ, 0x222831, { cast: false });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), mat(0xff5a4e, 0.4, 0xff2d1e));
    beacon.position.set(postX, gy + 1.28, postZ);
    g.add(beacon);
    const arm = new THREE.Group();
    arm.position.set(postX, gy + 1.02, postZ);
    g.add(arm);
    // 桿長算到開口遠端邊緣（開口半寬 6.5m）再多跨一點：舊 7 段
    // 約 3.6m 只到中心線，另一半開口沒欄（Mo 指太短）。機箱位置
    // 不動（避開車輛掃掠），只加長桿身，開啟整支往上抬。
    const armReach = armDir.z !== 0
      ? Math.abs(machine.z - (gate.z + armDir.z * 6.5))
      : Math.abs(machine.x - (gate.x + armDir.x * 6.5));
    const armSegments = Math.ceil((armReach + 0.25 - 0.3) / 0.52) + 1;
    for (let i = 0; i < armSegments; i++) {
      const seg = box(arm, 0.09, 0.16, 0.52,
        armDir.x * (0.3 + i * 0.52), 0, armDir.z * (0.3 + i * 0.52),
        i % 2 ? 0xffffff : 0xe1251b, { cast: false });
      if (armDir.x !== 0) seg.rotation.y = Math.PI / 2;
    }
    // 閘桿本體碰撞（2026-12-26 Mo：人騎單車直接穿過欄杆）：桿放下
    // 就是實體障礙，車／單車／步行／夥伴共用同一份清單擋住；桿抬起
    // 超過 0.72 才移開障礙放行。動態物件參照常駐，update 每幀切換。
    const armHalfLen = armReach / 2 + 0.15;
    const armObsX = postX + armDir.x * (armReach / 2);
    const armObsZ = postZ + armDir.z * (armReach / 2);
    const obstacle: Obstacle = {
      x: armObsX, z: armObsZ, radius: 0,
      hw: armDir.x !== 0 ? armHalfLen : 0.09,
      hl: armDir.z !== 0 ? armHalfLen : 0.09,
      label: '收費閘門欄杆',
      ...(lot.id === 'summit' ? { minY: gy - 0.5, maxY: gy + 1.6 } : {}),
    };
    this.gateArms.set(lot.id, { arm, open01: 0, hold: false, obstacle, homeX: armObsX, homeZ: armObsZ });
    // 閘門牌：雙立柱＋實體牌面，立在開口外側圍籬邊，不浮在車道上方
    const pose = gateSignPose(lot);
    for (const [px, pz] of pose.poles) {
      // 牌柱分開不穿插（Mo 2026-12-25 山頂停車說明牌）：柱退到牌背後
      // 0.13m（舊 0.09 柱面穿過背面字面），支架齊平連接不遮字。
      const bx = px - Math.sin(pose.ry) * 0.13, bz = pz - Math.cos(pose.ry) * 0.13;
      cyl(g, 0.055, 3.15, bx, gy + 1.575, bz, 0x6b7682, 0.35);
      box(g, 0.34, 0.1, 0.34, bx, gy + 0.05, bz, 0x394353, { rough: 0.6 });
    }
    const gateBoard = new THREE.Group();
    gateBoard.position.set(pose.x, gy + 2.55, pose.z); gateBoard.rotation.y = pose.ry;
    gateBoard.name = 'parking-gate-sign'; g.add(gateBoard);
    // 雙面夾柱：前後兩塊牌夾住雙柱，兩面字都不被柱擋、柱不穿牌
    for (const bz of [0, -0.26]) {
      const boardBack = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.15, 0.07), mat(0x394353, 0.5));
      boardBack.position.z = bz;
      boardBack.castShadow = true; boardBack.receiveShadow = true; gateBoard.add(boardBack);
    }
    const boardTex = signTexture([`🅿 ${lot.shortName}・充電`, `出場繳費 NT$${lot.fee}／次・充電 NT$12／度`], 'rgba(20,60,120,0.97)');
    for (const [fz, flip] of [[0.041, false], [-0.301, true]] as const) {
      const face = new THREE.Mesh(new THREE.PlaneGeometry(3.14, 1.09),
        new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.55 }));
      face.position.z = fz; if (flip) face.rotation.y = Math.PI;
      gateBoard.add(face);
    }
    // 繳費機（閘口旁場內邊緣；建模與碰撞共用 paymentPose，不壓開口邊線）
    const { x: payX, z: payZ } = paymentPose(lot);
    box(g, 0.6, 1.35, 0.5, payX, gy + 0.68, payZ, 0x394353, { rough: 0.45 });
    box(g, 0.44, 0.34, 0.04, payX, gy + 1.08, payZ, 0x9fe4ff, { emissive: 0x5fb6dd, cast: false });
    box(g, 0.34, 0.06, 0.04, payX, gy + 0.78, payZ, 0x11161c, { cast: false });
    for (const px of [-0.2, 0.2]) cyl(g, 0.02, 0.24, payX + px, gy + 1.45, payZ, 0x6b7682, 0.35); // 柱頂齊平牌底不穿插
    plaque(g, '🎫 繳費機', 0.68, 0.22, payX, gy + 1.68, payZ, 0, 'rgba(20,32,28,0.96)');
    // 自動販賣機（角落不擋通道，比照家前停車場）
    if (!summit) {
      const vmX = lot.id === 'beach' ? b.minX + 1.2 : lot.id === 'familymart' ? b.maxX - 2.6 : b.minX + 2.6;
      const vmZ = lot.id === 'beach' ? b.minZ + 1.4 : b.maxZ - 1.6;
      box(g, 1.15, 1.95, 0.75, vmX, gy + 0.98, vmZ, 0xc0272d, { rough: 0.45 });
      box(g, 0.78, 1.25, 0.05, vmX, gy + 1.22, vmZ, 0xbfe3f2, { cast: false });
      plaque(g, '🥤 自動販賣機', 1.0, 0.26, vmX, gy + 1.76, vmZ + (lot.id === 'beach' ? -0.4 : 0.4),
        lot.id === 'beach' ? Math.PI : 0, 'rgba(150,24,30,0.97)');
    }
  }

  /** main 設定閘門鎖定（出場未繳費不抬起欄杆）。 */
  public setGateHold(lotId: string, hold: boolean): void {
    const e = this.gateArms.get(lotId);
    if (e) e.hold = hold;
  }
  public gateOpen01(lotId: string): number {
    return this.gateArms.get(lotId)?.open01 ?? 0;
  }
  /** 充電座狀態燈：充電中綠、待機藍。 */
  public setCharging(stallId: string | null): void {
    for (const [id, m] of this.chargerLeds) {
      const on = id === stallId;
      m.color.set(on ? 0x51e07a : 0x3a9bdc);
      m.emissive.set(on ? 0x1fae4e : 0x1f7fc4);
    }
    if (!stallId) this.chargeCable.visible = false;
  }
  /** 充電電纜：充電座槍口 → 車身充電口（下垂曲線）。 */
  public updateChargeCable(from: THREE.Vector3, to: THREE.Vector3): void {
    const pos = this.chargeCable.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < 20; i++) {
      const t = i / 19;
      const sag = Math.sin(t * Math.PI) * 0.45;
      pos.setXYZ(i,
        from.x + (to.x - from.x) * t,
        from.y + (to.y - from.y) * t - sag,
        from.z + (to.z - from.z) * t);
    }
    pos.needsUpdate = true;
    this.chargeCable.visible = true;
  }

  public update(dt: number, vanX: number, vanZ: number, playerX?: number, playerZ?: number): void {
    for (const lot of PAID_PARKING_LOTS) {
      // 分段顯示：離玩家 340m 以上的停車場不參與繪製／陰影遍歷
      // （濱海營地抵達後原本五座全常駐）。閘桿感應／碰撞在下方
      // 照常更新，開近 340m 內自動恢復顯示，不影響進出繳費。
      const lotGroup = this.lotGroups.get(lot.id);
      if (lotGroup) {
        const cx = (lot.bounds.minX + lot.bounds.maxX) / 2;
        const cz = (lot.bounds.minZ + lot.bounds.maxZ) / 2;
        const focusX = playerX ?? vanX;
        const focusZ = playerZ ?? vanZ;
        const show = Math.hypot(cx - focusX, cz - focusZ) < 300 ||
          Math.hypot(cx - vanX, cz - vanZ) < 300;
        if (lotGroup.visible !== show) lotGroup.visible = show;
      }
      const e = this.gateArms.get(lot.id);
      if (!e) continue;
      // 感應含步行／騎單車玩家（2026-12-26 Mo）：繳費後騎車到閘門
      // 桿也要抬起放行，不能只認露營車、讓人車卡在桿前或穿桿。
      // 未繳費 hold 時照樣鎖桿，碰撞障礙擋住不穿透。
      let dist = Math.hypot(vanX - lot.gate.x, vanZ - lot.gate.z);
      if (playerX !== undefined && playerZ !== undefined) {
        dist = Math.min(dist, Math.hypot(playerX - lot.gate.x, playerZ - lot.gate.z));
      }
      const target = dist < 8.5 && !e.hold ? 1 : 0;
      const step = dt / 1.4;
      e.open01 = THREE.MathUtils.clamp(
        e.open01 + Math.sign(target - e.open01) * Math.min(step, Math.abs(target - e.open01)), 0, 1);
      const ease = e.open01 * e.open01 * (3 - 2 * e.open01);
      // 長桿開啟時一律往上抬起（Mo 2026-12-19 再次確認；各場桿向不同，符號逐場對應）
      if (lot.gate.side === 'east') e.arm.rotation.x = -ease * 1.45;
      else if (lot.gate.side === 'west') e.arm.rotation.x = ease * 1.45;
      else e.arm.rotation.z = (gateMachinePose(lot).dx < 0 ? -1 : 1) * ease * 1.45;
      // 桿未抬到位就是實體障礙；抬起後移開不擋通道。
      if (e.open01 < 0.72) { e.obstacle.x = e.homeX; e.obstacle.z = e.homeZ; }
      else { e.obstacle.x = 9999; e.obstacle.z = 9999; }
    }
  }

  /** 圍籬／閘門機箱／繳費機／充電座／佔用車碰撞（閘門開口留空）。 */
  public getObstacles(): Obstacle[] {
    const obs: Obstacle[] = [];
    const boxObs = (x: number, z: number, hw: number, hl: number, label: string) =>
      obs.push({ x, z, radius: 0, hw, hl, label });
    const circ = (x: number, z: number, radius: number, label: string, groundY?: number) =>
      obs.push(groundY === undefined ? { x, z, radius, label }
        : { x, z, radius, label, minY: groundY + 1.55, maxY: groundY + 1.8 }); // 山頂：下層接近橋面車輛不被隔空擋
    for (const lot of PAID_PARKING_LOTS) {
      const b = lot.bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cz = (b.minZ + b.maxZ) / 2;
      const w = b.maxX - b.minX;
      const d = b.maxZ - b.minZ;
      if (lot.id !== 'summit') {
        const gateHalf = 6.5; // 13m 寬開口，露營車轉彎尾巴不掃圍籬角
        for (const zEdge of [b.maxZ, b.minZ]) {
          if (lot.gate.z === zEdge) {
            const leftW = (lot.gate.x - gateHalf) - b.minX;
            const rightW = b.maxX - (lot.gate.x + gateHalf);
            boxObs(b.minX + leftW / 2, zEdge, leftW / 2, 0.12, '停車場圍籬');
            boxObs(b.maxX - rightW / 2, zEdge, rightW / 2, 0.12, '停車場圍籬');
          } else boxObs(cx, zEdge, w / 2, 0.12, '停車場圍籬');
        }
        for (const xEdge of [b.minX, b.maxX]) {
          if (lot.gate.x === xEdge) {
            const topD = b.maxZ - (lot.gate.z + gateHalf);
            const botD = (lot.gate.z - gateHalf) - b.minZ;
            boxObs(xEdge, b.maxZ - topD / 2, 0.12, topD / 2, '停車場圍籬');
            boxObs(xEdge, b.minZ + botD / 2, 0.12, botD / 2, '停車場圍籬');
          } else boxObs(xEdge, cz, 0.12, d / 2, '停車場圍籬');
        }
      }
      for (const stall of lot.stalls) {
        circ(stall.charger.x, stall.charger.z, 0.42, '充電座', lot.id === 'summit' ? lot.groundY : undefined);
        if (stall.occupied && lot.id !== 'summit') {
          obs.push({
            x: stall.x, z: stall.z, radius: 0,
            hw: lot.id === 'beach' ? 0.92 : 2.18,
            hl: lot.id === 'beach' ? 2.18 : 0.92,
            yaw: stall.yaw, label: '停放車輛',
          });
        }
      }
      // 閘桿本體動態碰撞（放下擋人車、抬起放行，update 每幀切換）
      const armEntry = this.gateArms.get(lot.id);
      if (armEntry) obs.push(armEntry.obstacle);
      // 閘門機箱／繳費機／販賣機碰撞
      const machine = gateMachinePose(lot);
      circ(machine.x, machine.z, 0.45, '收費閘門機', lot.id === 'summit' ? lot.groundY : undefined);
      for (const [px, pz] of gateSignPose(lot).poles) circ(px, pz, 0.22, '停車場標示牌柱', lot.id === 'summit' ? lot.groundY : undefined);
      const { x: payX, z: payZ } = paymentPose(lot);
      circ(payX, payZ, 0.42, '繳費機', lot.id === 'summit' ? lot.groundY : undefined);
      if (lot.id === 'beach') {
        for (const [px, pz] of BEACH_FORECOURT_PLANTERS)
          circ(px, pz, 0.8, '前庭植栽');
      }
      if (lot.id !== 'summit') {
        const vmX = lot.id === 'beach' ? b.minX + 1.2 : lot.id === 'familymart' ? b.maxX - 2.6 : b.minX + 2.6;
        const vmZ = lot.id === 'beach' ? b.minZ + 1.4 : b.maxZ - 1.6;
        circ(vmX, vmZ, 0.72, '自動販賣機');
      }
    }
    return obs;
  }
}
