import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RiggedFigure, type RigPoseTargets, solveKnee2D } from './figureDetails';

// ---------------------------------------------------------------------------
// 男女主角（2026-12-15 Mo：「外面找更好男女 3D 模型套用，減少小地方
// 修補」「強化細緻主角造型服飾，不要說一樣改一樣；那根本不是棒球帽，
// 是西瓜皮」）。
//
// 模型：Ara 3D Gen 以 MakeHuman CC0 資料集產生的年輕男女（CC0，授權
// 乾淨可上 GitHub）：真人五官／頭髮／布料貼圖，Mixamo 骨名，內建
// Idle/Walk/Run/Drive car/Sit (passenger)/Sit idle/Wave 動畫。
//  - 男主角 1.73m：薄荷綠露營襯衫、卡其長褲、白球鞋、短髮。
//  - 女主角 1.69m：陶土色露營襯衫、牛仔藍長褲、白球鞋、長髮、淡妝。
// 產出參數存 hidden_files/hero-model-search/man2.json / woman2.json，
// 貼圖已縮至 512px（每檔約 4MB）。
//
// 服飾穿戴件全部掛骨頭（Head/Chest/Hand/Foot），跟著動畫走不漂移：
// 棒球帽（六片帽身＋縫線＋透氣孔＋弧形帽簷＋車縫線＋後調節帶）、
// 遮陽帽、墨鏡、登山鞋、球鞋、拖鞋、手套、圍巾、背心外套、登山
// 背包、斜背包，以及隨身物品（鑰匙／手機／水壺／耳機／雨傘／手錶／
// 手電筒）。客廳勾選才顯示（setOutfit）。
//
// 姿勢：stand/walk/run/drive/passenger/sit/wave 用模型內建動畫；
// shop/coffee/guitar/remote/pano 用骨架 IK 目標擺姿勢。
// 人物本地座標面朝 -Z、原點在地面（坐姿原點在椅面中心，內部用
// rigGroup offset 把動畫原點換算回來，呼叫端不用改）。
// ---------------------------------------------------------------------------

export type HeroGender = 'man' | 'woman';
export type HeroPose =
  | 'stand' | 'walk' | 'run' | 'drive' | 'passenger' | 'sit' | 'sitLow'
  | 'shop' | 'coffee' | 'guitar' | 'remote' | 'pano' | 'wave' | 'lie';

const MINT = 0x6fae9c;
const MINT_DARK = 0x4f8a7a;
const MINT_DEEP = 0x3d7263;
const CREAM = 0xf2e8d5;
const TERRA = 0xc97b5a;
const TERRA_DARK = 0xa85f42;
const LEATHER = 0x7a5230;
const DARK = 0x2b2f36;

const MODEL: Record<HeroGender, string> = {
  man: 'assets/models/hero_man.glb',
  woman: 'assets/models/hero_woman.glb',
};

function mat(color: number, rough = 0.85): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough });
}
function mesh(
  geo: THREE.BufferGeometry, material: THREE.Material,
  x = 0, y = 0, z = 0
): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
/** 車縫線：一圈虛線小段（帽簷／遮陽帽共用）。 */
function stitchRing(
  rx: number, rz: number, y: number, color: number,
  arcStart = 0, arcEnd = Math.PI * 2, dash = 0.012
): THREE.Group {
  const g = new THREE.Group();
  const m = mat(color, 0.9);
  const n = Math.max(8, Math.floor(((arcEnd - arcStart) * (rx + rz) * 0.5) / (dash * 1.9)));
  for (let i = 0; i < n; i++) {
    const a = arcStart + ((arcEnd - arcStart) * i) / n;
    const seg = mesh(new THREE.BoxGeometry(dash, 0.0016, 0.0028), m,
      Math.cos(a) * rx, y, Math.sin(a) * rz);
    seg.rotation.y = -a;
    seg.castShadow = false;
    g.add(seg);
  }
  return g;
}

/**
 * 真棒球帽（2026-12-15 Mo 參考 mint.gg 黑色棒球帽：「這個才叫棒球帽，
 * 我們的帽子像鍋蓋」）：直接用該 CC0 模型（六片帽冠＋彎帽簷＋頂釦＋
 * 透氣孔，19,438 tris 減面至約 4.3k、貼圖 256px），掛 Head 骨。
 * 模型空間面朝 +Z、眼睛約 y=0.04；帽寬 20.5cm、帽簷伸出額頭約 9cm，
 * 前緣微微壓低。黑色布料貼圖換成主角配色（男薄荷綠／女米白），
 * 保留法線貼圖的縫線與布紋細節。
 */
let capModelPromise: Promise<THREE.Group> | null = null;
function loadCapModel(): Promise<THREE.Group> {
  if (!capModelPromise) {
    capModelPromise = new Promise((resolve, reject) => {
      new GLTFLoader().load('assets/models/baseball_cap.glb',
        (gltf) => resolve(gltf.scene as THREE.Group), undefined, reject);
    });
  }
  return capModelPromise;
}
function buildBaseballCap(main: number, woman: boolean): THREE.Group {
  const g = new THREE.Group();
  loadCapModel().then((src) => {
    const cap = src.clone(true);
    const scale = woman ? 0.16 : 0.168;
    cap.scale.setScalar(scale);
    // 模型原點在中心、帽簷朝 +Z、帽冠中心約 z=-0.3（模型單位）
    cap.position.set(0, 0.175 - 0.533 * scale, 0.042);
    cap.rotation.x = 0.045;
    cap.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        const orig = m.material as THREE.MeshStandardMaterial;
        const tinted = orig.clone();
        tinted.map = null;
        tinted.normalMap = null;
        tinted.metalnessMap = null;
        tinted.roughnessMap = null;
        tinted.metalness = 0;
        tinted.color = new THREE.Color(main);
        tinted.emissive = new THREE.Color(main);
        tinted.emissiveMap = null;
        tinted.emissiveIntensity = 0.12;
        tinted.roughness = 0.92;
        m.material = tinted;
      }
    });
    g.add(cap);
  }).catch(() => { /* 載入失敗就不顯示帽子，不用鍋蓋假帽 */ });
  return g;
}

/** 寬簷遮陽帽：波浪帽簷＋帽冠＋薄荷綠帽帶＋蝴蝶結。 */
function buildSunHat(): THREE.Group {
  const g = new THREE.Group();
  const straw = mat(0xe3c98f, 0.95);
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    pts.push(new THREE.Vector2(0.088 + t * 0.125, 0.108 - t * t * 0.045 + Math.sin(t * 9) * 0.004));
  }
  const brim = mesh(new THREE.LatheGeometry(pts, 36),
    new THREE.MeshStandardMaterial({ color: 0xe3c98f, roughness: 0.95, side: THREE.DoubleSide }));
  brim.scale.set(1, 1, 1.08);
  g.add(brim);
  g.add(stitchRing(0.165, 0.178, 0.082, 0xb89a5e, 0, Math.PI * 2, 0.011));
  g.add(stitchRing(0.195, 0.21, 0.068, 0xb89a5e, 0, Math.PI * 2, 0.011));
  const crown = mesh(new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.55),
    straw, 0, 0.088, 0.004);
  crown.scale.set(0.097, 0.1, 0.107);
  g.add(crown);
  const band = mesh(new THREE.CylinderGeometry(1, 1.01, 0.034, 28, 1, true),
    mat(MINT_DARK, 0.9), 0, 0.1, 0.004);
  band.scale.set(0.0985, 1, 0.1085);
  g.add(band);
  for (const sx of [-1, 1]) {
    const loop = mesh(new THREE.SphereGeometry(0.026, 10, 8), mat(MINT_DARK, 0.9),
      sx * 0.032, 0.1, -0.108);
    loop.scale.set(1.25, 0.62, 0.4);
    loop.rotation.z = sx * 0.5;
    g.add(loop);
  }
  g.add(mesh(new THREE.SphereGeometry(0.013, 10, 8), mat(MINT_DEEP, 0.9), 0, 0.1, -0.11));
  return g;
}

/** 墨鏡：鏡框＋深色鏡片＋鼻橋＋鏡腳＋鉸鏈＋鼻墊。 */
function buildSunglasses(): THREE.Group {
  const g = new THREE.Group();
  const frame = mat(DARK, 0.45);
  const lensMat = new THREE.MeshStandardMaterial({
    color: 0x10151c, roughness: 0.12, metalness: 0.55,
  });
  for (const sx of [-1, 1]) {
    const rim = mesh(new THREE.TorusGeometry(0.03, 0.0045, 8, 22), frame,
      sx * 0.036, 0.04, 0.09);
    rim.scale.set(1.18, 0.92, 1);
    g.add(rim);
    const lens = mesh(new THREE.SphereGeometry(0.03, 18, 12), lensMat,
      sx * 0.036, 0.04, 0.088);
    lens.scale.set(1.14, 0.88, 0.32);
    g.add(lens);
    const temple = mesh(new THREE.BoxGeometry(0.007, 0.009, 0.115), frame,
      sx * 0.074, 0.052, 0.032);
    temple.rotation.y = sx * 0.06;
    g.add(temple);
    g.add(mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.012, 8),
      new THREE.MeshStandardMaterial({ color: 0xc0c6cc, metalness: 0.85, roughness: 0.3 }),
      sx * 0.072, 0.05, 0.088));
    g.add(mesh(new THREE.SphereGeometry(0.006, 8, 6), mat(0xd8d2c4, 0.7),
      sx * 0.012, 0.032, 0.082));
  }
  g.add(mesh(new THREE.BoxGeometry(0.026, 0.006, 0.006), frame, 0, 0.052, 0.092));
  return g;
}

/** 登山背包（掛 Chest，背在身後 -Z）：主袋＋頂蓋＋前袋＋側袋＋肩帶＋腰帶＋扣具。 */
function buildBackpack(main: number, accent: number): THREE.Group {
  const g = new THREE.Group();
  const body = mesh(new THREE.SphereGeometry(1, 20, 16), mat(main, 0.92), 0, -0.04, -0.225);
  body.scale.set(0.175, 0.27, 0.105);
  g.add(body);
  const lid = mesh(new THREE.SphereGeometry(1, 18, 12), mat(accent, 0.92), 0, 0.185, -0.225);
  lid.scale.set(0.165, 0.085, 0.1);
  g.add(lid);
  const pocket = mesh(new THREE.SphereGeometry(1, 16, 12), mat(accent, 0.92), 0, -0.14, -0.315);
  pocket.scale.set(0.115, 0.13, 0.045);
  g.add(pocket);
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.008, 0.006), mat(DARK, 0.6), 0, -0.045, -0.352));
  g.add(mesh(new THREE.BoxGeometry(0.012, 0.03, 0.005),
    new THREE.MeshStandardMaterial({ color: 0xc0c6cc, metalness: 0.8, roughness: 0.35 }),
    0.07, -0.065, -0.355));
  for (const sx of [-1, 1]) {
    g.add(mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.15, 12, 1, true),
      new THREE.MeshStandardMaterial({ color: accent, roughness: 0.95, side: THREE.DoubleSide }),
      sx * 0.175, -0.18, -0.225));
    const pts = [
      new THREE.Vector3(sx * 0.1, 0.16, -0.2),
      new THREE.Vector3(sx * 0.13, 0.24, -0.05),
      new THREE.Vector3(sx * 0.135, 0.18, 0.1),
      new THREE.Vector3(sx * 0.14, -0.08, 0.135),
      new THREE.Vector3(sx * 0.16, -0.3, 0.02),
    ];
    g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 0.026, 8),
      mat(accent, 0.95)));
    g.add(mesh(new THREE.BoxGeometry(0.045, 0.055, 0.018), mat(DARK, 0.6),
      sx * 0.14, -0.12, 0.145));
  }
  g.add(mesh(new THREE.TorusGeometry(0.045, 0.011, 8, 16, Math.PI),
    mat(accent, 0.95), 0, 0.255, -0.225));
  const belt = mesh(new THREE.TorusGeometry(0.19, 0.02, 8, 24), mat(accent, 0.95), 0, -0.3, -0.02);
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1, 0.72, 1);
  g.add(belt);
  return g;
}

/** 鞋子（掛 Foot 骨，腳踝原點、腳尖 +Z）：鞋身＋鞋頭＋鞋底紋＋鞋帶。 */
function buildShoe(kind: 'boots' | 'sneakers' | 'slippers'): THREE.Group {
  const g = new THREE.Group();
  if (kind === 'slippers') {
    g.add(mesh(new THREE.BoxGeometry(0.095, 0.022, 0.27), mat(TERRA, 0.9), 0, -0.082, 0.055));
    const toe = mesh(new THREE.SphereGeometry(0.048, 12, 8), mat(TERRA, 0.9), 0, -0.082, 0.185);
    toe.scale.set(1, 0.24, 1);
    g.add(toe);
    for (const sx of [-1, 1]) {
      const strap = mesh(new THREE.BoxGeometry(0.02, 0.012, 0.14), mat(TERRA_DARK, 0.9),
        sx * 0.026, -0.048, 0.105);
      strap.rotation.y = sx * 0.42;
      strap.rotation.x = -0.32;
      g.add(strap);
    }
    return g;
  }
  const upper = kind === 'boots' ? LEATHER : 0xf4f1e8;
  const accent = kind === 'boots' ? 0x5d3f22 : MINT;
  const body = mesh(new THREE.SphereGeometry(1, 16, 12), mat(upper, 0.88), 0, -0.045, 0.045);
  body.scale.set(0.052, 0.045, 0.135);
  g.add(body);
  const toeCap = mesh(new THREE.SphereGeometry(1, 14, 10), mat(accent, 0.85), 0, -0.058, 0.15);
  toeCap.scale.set(0.05, 0.034, 0.055);
  g.add(toeCap);
  g.add(mesh(new THREE.BoxGeometry(0.102, 0.026, 0.285),
    mat(kind === 'boots' ? 0x3a3230 : 0xffffff, 0.95), 0, -0.088, 0.055));
  for (let i = 0; i < 6; i++) {
    g.add(mesh(new THREE.BoxGeometry(0.104, 0.008, 0.018), mat(0x4a423c, 0.95),
      0, -0.1, -0.055 + i * 0.045));
  }
  if (kind === 'boots') {
    g.add(mesh(new THREE.CylinderGeometry(0.056, 0.06, 0.11, 14), mat(0x8a6238, 0.9),
      0, 0.015, -0.015));
    const cuffTop = mesh(new THREE.TorusGeometry(0.056, 0.01, 8, 18), mat(0x6e4c2a, 0.9),
      0, 0.07, -0.015);
    cuffTop.rotation.x = Math.PI / 2;
    g.add(cuffTop);
  }
  for (let i = 0; i < 4; i++) {
    const z = 0.02 + i * 0.032;
    const y = -0.008 - i * 0.009;
    for (const s of [-1, 1]) {
      const lace = mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.075, 6),
        mat(kind === 'boots' ? 0xd8c8a8 : MINT_DARK, 0.9), 0, y, z);
      lace.rotation.z = Math.PI / 2;
      lace.rotation.y = s * 0.5;
      g.add(lace);
    }
    for (const sx of [-1, 1]) {
      g.add(mesh(new THREE.SphereGeometry(0.005, 8, 6),
        new THREE.MeshStandardMaterial({ color: 0xc0c6cc, metalness: 0.8, roughness: 0.35 }),
        sx * 0.038, y, z));
    }
  }
  return g;
}

/** 露營服飾穿戴件：全部掛骨頭跟著身體走，勾選才顯示。 */
export function buildHeroOutfit(rig: RiggedFigure, gender: HeroGender): { groups: Map<string, THREE.Group[]>; crossbody: THREE.Group | null } {
  const groups = new Map<string, THREE.Group[]>();
  let crossbody: THREE.Group | null = null;
  const woman = gender === 'woman';
  const reg = (id: string, bone: string, g: THREE.Group): void => {
    rig.attachToBone(bone, g);
    const arr = groups.get(id) ?? [];
    arr.push(g);
    groups.set(id, arr);
  };
  reg('cap', 'Head', buildBaseballCap(woman ? CREAM : MINT, woman));
  reg('sunhat', 'Head', buildSunHat());
  reg('sunglasses', 'Head', buildSunglasses());
  // 🎧 耳機：頭帶＋耳罩＋耳墊＋標誌
  {
    const g = new THREE.Group();
    g.add(mesh(new THREE.TorusGeometry(0.108, 0.013, 8, 24, Math.PI),
      mat(DARK, 0.55), 0, 0.055, 0.004));
    for (const sx of [-1, 1]) {
      const cup = mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.036, 18),
        mat(DARK, 0.5), sx * 0.104, 0.04, 0.004);
      cup.rotation.z = Math.PI / 2;
      g.add(cup);
      const pad = mesh(new THREE.TorusGeometry(0.034, 0.011, 8, 18),
        mat(0x454b54, 0.85), sx * 0.09, 0.04, 0.004);
      pad.rotation.y = Math.PI / 2;
      g.add(pad);
      const logo = mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.004, 14),
        mat(MINT, 0.5), sx * 0.124, 0.04, 0.004);
      logo.rotation.z = Math.PI / 2;
      g.add(logo);
    }
    reg('earphones', 'Head', g);
  }
  // 🧣 圍巾：雙圈脖圈＋垂尾＋流蘇
  {
    const g = new THREE.Group();
    const scarfMat = mat(0xc9553e, 0.95);
    const ring = mesh(new THREE.TorusGeometry(0.078, 0.033, 10, 22), scarfMat, 0, 0.02, 0.01);
    ring.rotation.x = Math.PI / 2 - 0.16;
    g.add(ring);
    const ring2 = mesh(new THREE.TorusGeometry(0.072, 0.028, 10, 22), mat(0xb84a34, 0.95),
      0, 0.055, 0.005);
    ring2.rotation.x = Math.PI / 2 - 0.1;
    g.add(ring2);
    const tail = mesh(new THREE.BoxGeometry(0.075, 0.26, 0.024), scarfMat, 0.055, -0.13, 0.105);
    tail.rotation.x = 0.08;
    g.add(tail);
    for (let i = 0; i < 5; i++) {
      g.add(mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.035, 5), scarfMat,
        0.028 + i * 0.014, -0.275, 0.115));
    }
    reg('scarf', 'Neck', g);
  }
  // 🧥 背心外套：外罩＋領口＋拉鍊齒＋口袋＋下襬束口
  {
    const g = new THREE.Group();
    const shell = mesh(new THREE.SphereGeometry(1, 22, 16),
      new THREE.MeshStandardMaterial({ color: MINT_DARK, roughness: 0.9, side: THREE.DoubleSide }),
      0, 0.01, -0.008);
    shell.scale.set(0.205, 0.23, 0.15); // 下襬不包住大腿，坐沙發不變綠蛋（Mo 2026-12-25）
    g.add(shell);
    const collar = mesh(new THREE.TorusGeometry(0.085, 0.026, 10, 22), mat(MINT_DEEP, 0.9),
      0, 0.225, 0.01);
    collar.rotation.x = Math.PI / 2 - 0.22;
    collar.scale.set(1, 0.85, 1);
    g.add(collar);
    for (let i = 0; i < 14; i++) {
      for (const sx of [-1, 1]) {
        g.add(mesh(new THREE.BoxGeometry(0.009, 0.012, 0.006),
          new THREE.MeshStandardMaterial({ color: 0xd7dde3, metalness: 0.75, roughness: 0.35 }),
          sx * 0.007, 0.17 - i * 0.03, 0.142 - Math.abs(i - 6) * 0.0012));
      }
    }
    g.add(mesh(new THREE.BoxGeometry(0.02, 0.045, 0.01), mat(DARK, 0.5), 0, 0.12, 0.15));
    for (const sx of [-1, 1]) {
      const pocket = mesh(new THREE.BoxGeometry(0.085, 0.1, 0.02), mat(MINT_DEEP, 0.92),
        sx * 0.105, -0.16, 0.125);
      pocket.rotation.y = -sx * 0.28;
      g.add(pocket);
      const flap = mesh(new THREE.BoxGeometry(0.088, 0.03, 0.022), mat(MINT, 0.92),
        sx * 0.105, -0.105, 0.128);
      flap.rotation.y = -sx * 0.28;
      g.add(flap);
    }
    const hem = mesh(new THREE.TorusGeometry(0.19, 0.018, 8, 26), mat(MINT_DEEP, 0.92),
      0, -0.2, -0.005);
    hem.rotation.x = Math.PI / 2;
    hem.scale.set(1, 0.74, 1);
    g.add(hem);
    reg('jacket', 'Chest', g);
  }
  // 🎒 登山背包（男女都有，勾選才背）
  reg('backpack', 'Chest', buildBackpack(
    woman ? TERRA : MINT_DARK, woman ? TERRA_DARK : MINT_DEEP));
  // 👝 斜背小包（女，造型常駐、開車時藏）：包身＋翻蓋＋扣＋斜背帶
  if (woman) {
    const g = new THREE.Group();
    const pouch = mesh(new THREE.SphereGeometry(1, 16, 12), mat(TERRA, 0.9), 0.165, -0.28, 0.1);
    pouch.scale.set(0.085, 0.07, 0.038);
    g.add(pouch);
    const flap = mesh(new THREE.SphereGeometry(1, 16, 10), mat(TERRA_DARK, 0.9),
      0.165, -0.235, 0.105);
    flap.scale.set(0.086, 0.038, 0.04);
    g.add(flap);
    const clasp = mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.008, 12),
      new THREE.MeshStandardMaterial({ color: 0xd8b25e, metalness: 0.85, roughness: 0.3 }),
      0.165, -0.265, 0.142);
    clasp.rotation.x = Math.PI / 2;
    g.add(clasp);
    const strapPts = [
      new THREE.Vector3(0.15, -0.22, 0.1),
      new THREE.Vector3(0.02, -0.02, 0.145),
      new THREE.Vector3(-0.12, 0.18, 0.09),
      new THREE.Vector3(-0.15, 0.24, -0.04),
    ];
    g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(strapPts), 16, 0.014, 7),
      mat(0x8a5a3a, 0.92)));
    rig.attachToBone('Chest', g);
    crossbody = g;
  }
  for (const kind of ['boots', 'sneakers', 'slippers'] as const) {
    for (const bone of ['Foot_L', 'Foot_R']) reg(kind, bone, buildShoe(kind));
  }
  // 🧤 手套：手掌＋拇指＋袖口
  for (const bone of ['Hand_L', 'Hand_R']) {
    const g = new THREE.Group();
    const palm = mesh(new THREE.SphereGeometry(0.047, 14, 11), mat(TERRA, 0.92), 0, -0.05, 0);
    palm.scale.set(0.88, 1.3, 0.62);
    g.add(palm);
    const thumb = mesh(new THREE.CapsuleGeometry(0.013, 0.035, 4, 8), mat(TERRA, 0.92),
      bone === 'Hand_L' ? 0.038 : -0.038, -0.045, 0.012);
    thumb.rotation.z = bone === 'Hand_L' ? -0.6 : 0.6;
    g.add(thumb);
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.044, 0.045, 12), mat(TERRA_DARK, 0.95),
      0, 0.015, 0));
    reg('gloves', bone, g);
  }
  // ⌚ 手錶：錶帶＋錶殼＋錶面＋指針
  {
    const g = new THREE.Group();
    const strap = mesh(new THREE.TorusGeometry(0.04, 0.011, 8, 20), mat(LEATHER, 0.85), 0, 0.025, 0);
    strap.rotation.x = Math.PI / 2;
    g.add(strap);
    const caseM = mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.015, 18),
      new THREE.MeshStandardMaterial({ color: 0xc0c6cc, metalness: 0.85, roughness: 0.28 }),
      0, 0.025, 0.042);
    caseM.rotation.x = Math.PI / 2;
    g.add(caseM);
    const face = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.004, 18),
      mat(0xf6f1e2, 0.35), 0, 0.025, 0.05);
    face.rotation.x = Math.PI / 2;
    g.add(face);
    const hour = mesh(new THREE.BoxGeometry(0.003, 0.013, 0.002), mat(DARK, 0.5),
      0.004, 0.03, 0.053);
    hour.rotation.z = -0.8;
    g.add(hour);
    const minute = mesh(new THREE.BoxGeometry(0.0025, 0.018, 0.002), mat(DARK, 0.5),
      -0.003, 0.033, 0.053);
    minute.rotation.z = 0.5;
    g.add(minute);
    reg('watch', 'Hand_L', g);
  }
  // 🔑 車鑰匙：鑰匙圈＋遙控器＋按鈕＋鑰匙片（掛腰間）
  {
    const g = new THREE.Group();
    g.add(mesh(new THREE.TorusGeometry(0.026, 0.005, 8, 18),
      new THREE.MeshStandardMaterial({ color: 0xc0c6cc, metalness: 0.85, roughness: 0.3 }),
      0.165, -0.33, 0.09));
    g.add(mesh(new THREE.BoxGeometry(0.036, 0.062, 0.016), mat(0x22262b, 0.45),
      0.165, -0.395, 0.09));
    for (let i = 0; i < 3; i++) {
      const btn = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.004, 10),
        mat(i === 0 ? 0xc9553e : 0xd7dde3, 0.4), 0.165, -0.375 - i * 0.018, 0.1);
      btn.rotation.x = Math.PI / 2;
      g.add(btn);
    }
    const blade = mesh(new THREE.BoxGeometry(0.013, 0.052, 0.004),
      new THREE.MeshStandardMaterial({ color: 0xd7dde3, metalness: 0.9, roughness: 0.25 }),
      0.14, -0.4, 0.09);
    blade.rotation.z = 0.22;
    g.add(blade);
    reg('keys', 'Chest', g);
  }
  // 📱 手機：胸前口袋露出上半截，螢幕微亮
  {
    const g = new THREE.Group();
    const phone = mesh(new THREE.BoxGeometry(0.074, 0.15, 0.011), mat(0x1c2026, 0.4),
      -0.095, 0.03, 0.14);
    phone.rotation.x = -0.07;
    g.add(phone);
    const screen = mesh(new THREE.BoxGeometry(0.064, 0.134, 0.003),
      new THREE.MeshStandardMaterial({
        color: 0x9fd8e8, emissive: 0x3a7a8c, emissiveIntensity: 0.75, roughness: 0.2,
      }), -0.095, 0.032, 0.147);
    screen.rotation.x = -0.07;
    g.add(screen);
    reg('phone', 'Chest', g);
  }
  // 🍶 水壺：掛腰側＋瓶蓋＋提環
  {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.043, 0.19, 16), mat(MINT_DARK, 0.45),
      -0.215, -0.36, 0.02));
    g.add(mesh(new THREE.CylinderGeometry(0.026, 0.04, 0.035, 16), mat(MINT_DARK, 0.45),
      -0.215, -0.25, 0.02));
    g.add(mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.034, 14), mat(TERRA, 0.6),
      -0.215, -0.218, 0.02));
    g.add(mesh(new THREE.TorusGeometry(0.024, 0.005, 6, 14, Math.PI), mat(DARK, 0.7),
      -0.215, -0.2, 0.02));
    reg('bottle', 'Chest', g);
  }
  // 🔦 手電筒：掛腰側另一邊，燈頭微亮
  {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.023, 0.027, 0.13, 14), mat(0x374151, 0.45),
      0.215, -0.38, 0.05));
    g.add(mesh(new THREE.CylinderGeometry(0.034, 0.029, 0.042, 14),
      new THREE.MeshStandardMaterial({
        color: 0xfff2c4, emissive: 0xccaa55, emissiveIntensity: 0.55, roughness: 0.3,
      }), 0.215, -0.295, 0.05));
    const ring = mesh(new THREE.TorusGeometry(0.026, 0.005, 6, 14), mat(TERRA, 0.7),
      0.215, -0.335, 0.05);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    reg('flashlight', 'Chest', g);
  }
  // ☂ 雨傘：收起斜插背後，傘面褶線＋彎柄
  {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.64, 8), mat(0x3a3f47, 0.5)));
    g.add(mesh(new THREE.CylinderGeometry(0.018, 0.056, 0.44, 16), mat(MINT_DARK, 0.85),
      0, 0.08, 0));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rib = mesh(new THREE.BoxGeometry(0.004, 0.42, 0.004), mat(MINT_DEEP, 0.85),
        Math.cos(a) * 0.04, 0.08, Math.sin(a) * 0.04);
      rib.rotation.z = Math.cos(a) * 0.09;
      rib.rotation.x = -Math.sin(a) * 0.09;
      g.add(rib);
    }
    const hook = mesh(new THREE.TorusGeometry(0.036, 0.01, 8, 16, Math.PI), mat(0x8a5a3a, 0.7),
      0, -0.34, 0);
    hook.rotation.z = Math.PI;
    g.add(hook);
    g.position.set(0.15, -0.02, -0.26);
    g.rotation.z = 0.32;
    reg('umbrella', 'Chest', g);
  }
  return { groups, crossbody };
}


export class HeroFigure {
  public readonly root = new THREE.Group();
  public gender: HeroGender;
  public ready = false;

  private rig: RiggedFigure | null = null;
  private rigGroup: THREE.Group | null = null;
  private phase = 0;
  private time = 0;
  private lastDt = 0.016;
  private targets: RigPoseTargets = {
    hip: new THREE.Vector3(), shoulderL: new THREE.Vector3(), shoulderR: new THREE.Vector3(),
    elbowL: new THREE.Vector3(), elbowR: new THREE.Vector3(),
    handL: new THREE.Vector3(), handR: new THREE.Vector3(),
    kneeL: new THREE.Vector3(), kneeR: new THREE.Vector3(),
    footL: new THREE.Vector3(), footR: new THREE.Vector3(),
  };
  private bag = new THREE.Group();
  private cup = new THREE.Group();
  private remote = new THREE.Group();
  private panoStick = new THREE.Group();
  private guitar = new THREE.Group();
  private crossbodyGroup: THREE.Group | null = null;
  private loadingGender: HeroGender | null = null; // 防啟動雙載（constructor+setGender 競態）
  /** 客廳勾選的露營服飾（出發去車庫前勾選，穿戴顯示）。 */
  private outfit = new Set<string>(['cap', 'backpack']);
  private outfitGroups = new Map<string, THREE.Group[]>();

  public setOutfit(ids: Iterable<string>): void {
    this.outfit = new Set(ids);
    this.applyOutfitVisibility();
  }

  private applyOutfitVisibility(): void {
    for (const [id, groups] of this.outfitGroups) {
      for (const g of groups) g.visible = this.outfit.has(id);
    }
  }

  constructor(scene: THREE.Scene, gender: HeroGender) {
    this.gender = gender;
    this.buildAccessories();
    this.root.visible = false;
    scene.add(this.root);
    void this.loadGender(gender);
  }

  public async setGender(gender: HeroGender): Promise<void> {
    if (gender === this.gender && (this.rig || this.loadingGender === gender)) return;
    this.gender = gender;
    await this.loadGender(gender);
  }

  private async loadGender(gender: HeroGender): Promise<void> {
    this.loadingGender = gender;
    try {
      const rig = await RiggedFigure.load(MODEL[gender], {});
      if (this.gender !== gender) return;
      if (this.rigGroup) this.root.remove(this.rigGroup);
      rig.group.rotation.y = Math.PI;
      const built = buildHeroOutfit(rig, gender);
      this.outfitGroups = built.groups;
      this.crossbodyGroup = built.crossbody;
      this.applyOutfitVisibility();
      this.root.add(rig.group);
      this.rigGroup = rig.group;
      this.rig = rig;
      this.ready = true;
      this.applyPose('stand', 0);
    } catch (err) {
      console.error(`[hero] 載入 ${MODEL[gender]} 失敗`, err);
    } finally {
      if (this.loadingGender === gender) this.loadingGender = null;
    }
  }

  private buildAccessories(): void {
    // 購物袋（商店互動：提在左手）
    this.bag.add(mesh(new THREE.BoxGeometry(0.26, 0.32, 0.14), mat(CREAM, 0.9), 0, -0.24, 0));
    this.bag.add(mesh(new THREE.BoxGeometry(0.265, 0.07, 0.145), mat(MINT, 0.9), 0, -0.18, 0));
    for (const sx of [-0.07, 0.07]) {
      this.bag.add(mesh(new THREE.TorusGeometry(0.045, 0.008, 6, 12, Math.PI),
        mat(MINT_DARK, 0.9), sx, -0.08, 0));
    }
    this.root.add(this.bag);
    // 咖啡杯（吧台捧杯）
    this.cup.add(mesh(new THREE.CylinderGeometry(0.04, 0.032, 0.11, 14), mat(0xffffff, 0.5)));
    this.cup.add(mesh(new THREE.CylinderGeometry(0.041, 0.038, 0.045, 14), mat(TERRA, 0.8)));
    this.cup.add(mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.015, 14), mat(CREAM, 0.7), 0, 0.06, 0));
    this.root.add(this.cup);
    // 空拍機遙控器
    const dark = mat(0x2e2a26, 0.6);
    this.remote.add(mesh(new THREE.BoxGeometry(0.24, 0.06, 0.15), dark));
    for (const sx of [-0.06, 0.06]) {
      this.remote.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 8), dark, sx, 0.05, 0));
    }
    const rScreen = mesh(new THREE.PlaneGeometry(0.12, 0.045),
      new THREE.MeshBasicMaterial({ color: 0x7ee0c0 }), 0, 0.032, 0);
    rScreen.rotation.x = -Math.PI / 2;
    this.remote.add(rScreen);
    this.remote.position.set(0, 1.15, -0.36);
    this.root.add(this.remote);
    // 360 自拍棒
    const stickMat = mat(0x24262a, 0.5);
    this.panoStick.add(mesh(new THREE.CylinderGeometry(0.012, 0.017, 0.55, 8), stickMat, 0, 0.28, 0));
    this.panoStick.add(mesh(new THREE.BoxGeometry(0.1, 0.16, 0.055), mat(0x3a3f45, 0.5), 0, 0.66, 0));
    for (const sz of [-1, 1]) {
      this.panoStick.add(mesh(new THREE.SphereGeometry(0.03, 12, 8),
        new THREE.MeshStandardMaterial({ color: 0x0d1420, roughness: 0.1, metalness: 0.8 }),
        0, 0.7, sz * 0.035));
    }
    this.panoStick.rotation.set(-0.12, 0, 0.06);
    this.root.add(this.panoStick);
    // 木吉他（第三人稱抱琴：琴身貼腹、琴頸往左上，雙手位置與 IK 目標對齊）
    const gWood = mat(0xb5773a, 0.55);
    const gWoodDark = mat(0x8a5a2b, 0.6);
    const lower = mesh(new THREE.SphereGeometry(0.21, 20, 14), gWood, 0.12, 0.88, -0.30);
    lower.scale.set(1, 1.12, 0.42);
    const upper = mesh(new THREE.SphereGeometry(0.155, 18, 12), gWood, 0.02, 1.03, -0.30);
    upper.scale.set(1, 1.05, 0.42);
    const hole = mesh(new THREE.CircleGeometry(0.055, 20), mat(0x2a1a0e, 0.9), 0.05, 0.99, -0.392);
    hole.rotation.y = Math.PI;
    const rosette = mesh(new THREE.TorusGeometry(0.068, 0.008, 6, 24), gWoodDark, 0.05, 0.99, -0.39);
    const bridge = mesh(new THREE.BoxGeometry(0.13, 0.025, 0.012), gWoodDark, 0.10, 0.84, -0.392);
    const neck = mesh(new THREE.BoxGeometry(0.56, 0.045, 0.03), gWoodDark, -0.17, 1.17, -0.30);
    neck.rotation.z = 2.54;
    const fret = mesh(new THREE.BoxGeometry(0.56, 0.036, 0.008), mat(0x3a2a1a, 0.7), -0.17, 1.17, -0.322);
    fret.rotation.z = 2.54;
    const head = mesh(new THREE.BoxGeometry(0.13, 0.055, 0.028), gWoodDark, -0.40, 1.31, -0.30);
    head.rotation.z = 2.54;
    this.guitar.add(lower, upper, hole, rosette, bridge, neck, fret, head);
    this.root.add(this.guitar);
  }

  /**
   * 每幀擺姿勢。speed＝移動速度 m/s（walk/run 步頻），steer 保留介面
   * 相容（駕駛動畫自帶轉向動作）。root 位置／朝向由呼叫端設定。
   */
  public update(dt: number, pose: HeroPose, speed = 0, steer = 0): void {
    void steer;
    this.time += dt;
    this.lastDt = Math.min(dt, 0.1);
    if (pose === 'walk' || pose === 'run') {
      this.phase += dt * (pose === 'run' ? 9.5 : 6.2) * Math.max(0.35, speed / (pose === 'run' ? 4.9 : 2.9));
    }
    this.applyPose(pose, speed);
  }

  private applyPose(pose: HeroPose, speed: number): void {
    const rig = this.rig;
    this.bag.visible = pose === 'shop';
    this.cup.visible = pose === 'coffee';
    this.remote.visible = pose === 'remote';
    this.panoStick.visible = pose === 'pano';
    this.guitar.visible = pose === 'guitar';
    if (this.crossbodyGroup) {
      this.crossbodyGroup.visible = pose !== 'drive' && pose !== 'passenger' && pose !== 'lie';
    }
    // 坐下／開車／躺下時背包卸下（Mo 2026-12-24 人物穿物體）：
    // 背著大背包坐沙發，背包必然插進靠墊／椅背，看起來整個人
    // 被家具吞掉。站立／走動／購物才背著。
    const bp = this.outfitGroups.get('backpack');
    if (bp) {
      const showBp = this.outfit.has('backpack') &&
        pose !== 'sit' && pose !== 'sitLow' && pose !== 'coffee' &&
        pose !== 'drive' && pose !== 'passenger' && pose !== 'lie';
      for (const g of bp) g.visible = showBp;
    }
    if (!rig || !this.rigGroup) return;
    // 模型內建動畫：站／走／跑／開車／副駕／坐椅／揮手。
    // 坐姿原點約定是椅面中心，動畫原點在地面，offset 換算回來：
    // drive 臀高 0.57、passenger 0.51、sit 臀高 0.53 且在原點後 0.55。
    const clips: Partial<Record<HeroPose, [string, number, number, number]>> = {
      stand: ['Idle', 1, 0, 0],
      walk: ['Walk', THREE.MathUtils.clamp(speed / 1.45, 0.55, 1.7), 0, 0],
      run: ['Run', THREE.MathUtils.clamp(speed / 3.4, 0.7, 1.6), 0, 0],
      drive: ['Drive car', 0.55, -0.47, -0.02],
      passenger: ['Sit (passenger)', 0.8, -0.4, -0.02],
      wave: ['Wave', 1, 0, 0],
      lie: ['Idle', 0.35, 0, 0], // 躺姿由 placeLying 旋轉整身，呼吸微動
    };
    const clip = clips[pose];
    if (clip && rig.playClip(clip[0], this.lastDt, clip[1])) {
      this.rigGroup.position.set(0, clip[2], clip[3]);
      return;
    }
    this.rigGroup.position.set(0, 0, 0);
    const t = this.targets;
    const hipY = rig.hipHeight;
    const shHW = rig.shoulderHalfWidth;
    const shH = rig.shoulderHeight;
    const hipHW = rig.hipHalfWidth;
    let lean = 0;
    if (pose === 'sit') {
      // 沙發／椅子坐姿 IK（Mo 2026-12-24 截圖：腳掌穿出沙發正面）：
      // 原點約定＝椅面下 0.48m（臀 +0.10 貼椅面）。舊腳掌只在原點
      // 前 0.40m，沙發座深 1.08m 時小腿／腳掌整段埋進沙發底座，
      // 鞋尖從正面穿出來。腳掌前移到 0.54m、小腿在椅面前緣外
      // 垂下、腳踝離地 0.08m（與站姿一致，鞋底貼地不埋地板），
      // 雙手放膝上（膝約在前 0.48m），軀幹直立背靠靠墊不前傾。
      lean = 0.0;
      t.hip.set(0, 0.1, 0.05);
      t.footL.set(-hipHW - 0.02, -0.4, -0.54);
      t.footR.set(hipHW + 0.02, -0.4, -0.54);
      t.handL.set(-0.17, 0.24, -0.44);
      t.handR.set(0.17, 0.24, -0.44);
    } else if (pose === 'sitLow') {
      // 低椅坐姿（帳篷充氣椅，椅面僅 0.26m）：原點約定＝椅面下
      // 0.16m，臀 +0.10 貼椅面，雙腿向前伸直放鬆，腳踝離地
      // 0.08m。用一般 sit 會把腳埋進地板、臀陷進椅子。
      lean = 0.02;
      t.hip.set(0, 0.1, 0.04);
      t.footL.set(-hipHW - 0.03, -0.08, -0.66);
      t.footR.set(hipHW + 0.03, -0.08, -0.66);
      t.handL.set(-0.2, 0.16, -0.3);
      t.handR.set(0.2, 0.16, -0.3);
    } else if (pose === 'coffee') {
      lean = 0.1;
      t.hip.set(0, 0.1, 0.03);
      t.footL.set(-hipHW - 0.03, -0.44, -0.46);
      t.footR.set(hipHW + 0.03, -0.44, -0.46);
      t.handL.set(-0.07, 0.52, -0.42); // 手抬到檯面上，不埋進檯面木板
      t.handR.set(0.07, 0.52, -0.42);
      this.cup.position.set(0, 0.55, -0.44); // 杯底落在檯面頂
    } else if (pose === 'shop') {
      const reach = (Math.sin(this.time * 2.4) + 1) / 2;
      t.hip.set(0, hipY, 0);
      t.footL.set(-hipHW, 0.08, 0.02);
      t.footR.set(hipHW, 0.08, 0.02);
      t.handR.set(0.16, 1.28 + reach * 0.14, -0.28 - reach * 0.3);
      t.handL.set(-shHW - 0.08, 0.82, -0.05);
      this.bag.position.copy(t.handL);
      lean = 0.08 + reach * 0.06;
    } else if (pose === 'guitar') {
      const strum = Math.sin(this.time * 7) * 0.07;
      t.hip.set(0, hipY, 0);
      t.footL.set(-hipHW, 0.08, 0.02);
      t.footR.set(hipHW, 0.08, 0.02);
      t.handR.set(0.14, 0.98 + strum, -0.3);
      t.handL.set(-0.36, 1.24, -0.24);
      lean = 0.05;
    } else if (pose === 'remote') {
      t.hip.set(0, hipY, 0);
      t.footL.set(-hipHW, 0.08, 0.02);
      t.footR.set(hipHW, 0.08, 0.02);
      t.handL.set(-0.13, 1.15, -0.34);
      t.handR.set(0.13, 1.15, -0.34);
    } else if (pose === 'pano') {
      t.hip.set(0, hipY, 0);
      t.footL.set(-hipHW, 0.08, 0.02);
      t.footR.set(hipHW, 0.08, 0.02);
      t.handL.set(-0.25, 0.87, 0.05);
      t.handR.set(0.3, 1.86, -0.12);
      this.panoStick.position.copy(t.handR);
    } else {
      const sway = Math.sin(this.time * 1.6) * 0.015;
      t.hip.set(0, hipY + Math.sin(this.time * 1.6) * 0.008, 0);
      t.footL.set(-hipHW, 0.08, 0.02);
      t.footR.set(hipHW, 0.08, 0.02);
      t.handL.set(-shHW - 0.07, hipY - 0.02, 0.03 + sway);
      t.handR.set(shHW + 0.07, hipY - 0.02, 0.03 - sway);
      lean = 0.02;
    }
    t.shoulderL.set(-shHW, t.hip.y + shH, t.hip.z - lean * shH * 0.7);
    t.shoulderR.set(shHW, t.hip.y + shH, t.hip.z - lean * shH * 0.7);
    const hipL = new THREE.Vector3(-hipHW, t.hip.y, t.hip.z);
    const hipR = new THREE.Vector3(hipHW, t.hip.y, t.hip.z);
    solveKnee2D(hipL, t.footL, rig.thighLen, rig.shinLen, -1, t.kneeL);
    solveKnee2D(hipR, t.footR, rig.thighLen, rig.shinLen, -1, t.kneeR);
    solveKnee2D(t.shoulderL, t.handL, rig.upperArmLen, rig.forearmLen, 1, t.elbowL);
    solveKnee2D(t.shoulderR, t.handR, rig.upperArmLen, rig.forearmLen, 1, t.elbowR);
    rig.pose(t, lean);
  }

  public placeAt(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z);
    this.root.rotation.order = 'XYZ';
    this.root.rotation.set(0, yaw, 0);
    this.root.scale.setScalar(1);
    this.root.visible = true;
    this.applyOutfitVisibility();
  }

  /**
   * 躺下：原點在腳（車尾端）、頭朝 -Z（車頭）仰躺（雙層床下鋪）。
   * Mo 2026-12-24：舊版頭朝車尾伸出床外，換方向躺；床長約 1.35m
   * 比身高短，躺姿縮到 0.8 倍，頭腳都落在床面內不伸出去。
   */
  public placeLying(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(-Math.PI / 2, yaw, 0);
    this.root.scale.setScalar(0.8);
    this.root.visible = true;
    const bp = this.outfitGroups.get('backpack');
    if (bp) for (const g of bp) g.visible = false;
  }

  public hide(): void {
    this.root.visible = false;
  }

  public get visible(): boolean {
    return this.root.visible;
  }
}
