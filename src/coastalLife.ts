import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Obstacle } from './types';
import { getRoadCenterZ, getShoreZ, getTerrainHeight } from './terrain';

// 海岸活動（2026-12-21 Mo）：
// (1) 營地海岸公路南側：遠岸大輪船、近岸風帆與衝浪、沙灘遊客坐臥。
// (2) 家→全家實際公路段（HIGHWAY_X=206、z-44..-640，延伸全程至
//     z≈-1440）：海在公路東側（沙灘 x212..225、海 x228+），沿途
//     沙灘泳裝／便服坐臥＋陽傘、近岸衝浪／游泳、風帆、遠船，
//     駕駛座右側一路看得到。避開隧道 z-430..-530 內活動、全家
//     智慧停車場（東側 z-652..-684）、7-Eleven 店面（東側 z-1080）、
//     家門口車道（z>-80）與護欄／車道，活動不擋路。
// 全部低多邊形＋共享幾何材質；人物用 InstancedMesh 分部位組裝
// （約十個 draw call 組完整批人），不載新模型、不加貼圖，
// 不增加 iPad 材質負擔。人物／陽傘有碰撞。
// 墾丁渡假感（Mo 補充）：公路雙向車流（靠右行駛：東側車道往南、
// 西側車道往北，速度快於玩家自動駕駛不擋路）＋沙灘／西側路邊
// 行人散步，商店段也有人煙，不像沒人煙的月球。

type Pose = 'stand' | 'walk' | 'sit' | 'recline' | 'lie';

/** 公路交通車即時狀態（自駕跟車／超車判斷用，2026-12-30 Mo）。 */
export interface HighwayTrafficState {
  id: number;
  laneX: number;
  z: number;
  dir: 1 | -1;
  speed: number;
  cruise: number;
  length: number;
  width: number;
  braking: boolean;
}

interface BeachPerson {
  x: number; z: number; y: number; yaw: number; pose: Pose;
  skin: string; top: string; bottom: string; hair: string;
  casual: boolean; hat: boolean; scale: number;
}

interface Surfer {
  x: number; z: number; phase: number; speed: number; dir: 1 | -1;
  skin: string; top: string; bottom: string; hair: string; board: string;
  /** 'x'=營地海岸沿岸滑行；'z'=公路東側海面沿公路滑行。 */
  axis: 'x' | 'z'; baseY: number; range: [number, number];
}

const SKINS = ['#f2c49b', '#e8b088', '#c98a5e', '#a96b42', '#f6d3ae'];
const HAIRS = ['#2b211c', '#4a3220', '#17130f', '#6e4a26', '#8a8a8a'];
const SWIM = ['#e14b4b', '#1f8ac0', '#f2a03d', '#37b06f', '#7a4fd0', '#ef6aa5', '#159a9c', '#f5d13d'];
const CASUAL_TOP = ['#f3ead8', '#9fc7e8', '#f2b8c6', '#b7d8a8', '#f6d38a', '#d9d9d9', '#7fb3a3'];
const CASUAL_BOTTOM = ['#3d5a80', '#6b705c', '#8a5a44', '#44546a', '#a26769', '#555b6e'];

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

/** 把一個單位幾何部位放到人物局部座標（原點在地面、面朝 +Z），再轉到世界。 */
function partMatrix(
  px: number, py: number, pz: number, yaw: number,
  lx: number, ly: number, lz: number,
  rx: number, ry: number, rz: number,
  sx: number, sy: number, sz: number,
): THREE.Matrix4 {
  _e.set(rx, ry, rz); _q.setFromEuler(_e);
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  _v.set(px + lx * cos + lz * sin, py + ly, pz - lx * sin + lz * cos);
  _s.set(sx, sy, sz);
  // 局部旋轉先、再繞 Y 朝向：M = T * Ry(yaw) * R_local * S
  const local = new THREE.Matrix4().compose(new THREE.Vector3(0, 0, 0), _q, _s);
  const facing = new THREE.Matrix4().makeRotationY(yaw);
  _m.makeTranslation(_v.x, _v.y, _v.z).multiply(facing).multiply(local);
  return _m;
}

type Vec3Tuple = [number, number, number];

/** 膠囊部位連接兩個局部關節點（大腿／小腿／上臂／前臂），不再用單根直棍假裝四肢。 */
function limbMatrix(
  px: number, py: number, pz: number, yaw: number,
  a: Vec3Tuple, b: Vec3Tuple, radius: number,
): THREE.Matrix4 {
  const av = new THREE.Vector3(...a);
  const bv = new THREE.Vector3(...b);
  const dir = bv.clone().sub(av);
  const len = Math.max(0.01, dir.length());
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), dir.normalize(),
  );
  const mid = av.add(bv).multiplyScalar(0.5);
  const local = new THREE.Matrix4().compose(
    mid, q, new THREE.Vector3(radius * 2, len / 2, radius * 2),
  );
  // local 已含 mid，世界平移只加人物原點，避免 mid 被套兩次。
  return new THREE.Matrix4().makeTranslation(px, py, pz)
    .multiply(new THREE.Matrix4().makeRotationY(yaw)).multiply(local);
}

class PartBatch {
  mesh: THREE.InstancedMesh;
  private i = 0;
  constructor(geo: THREE.BufferGeometry, count: number, rough = 0.82, metalness = 0, emissiveIntensity = 0.07, opacity = 1) {
    // 白底＋instanceColor；emissive 微量平色保險，夜間人物不變黑，
    // 且不使用任何貼圖，不會重演材質消失。
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff', roughness: rough, metalness,
      emissive: '#ffffff', emissiveIntensity,
      transparent: opacity < 1, opacity, depthWrite: opacity >= 1,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  add(matrix: THREE.Matrix4, color: string): void {
    this.mesh.setMatrixAt(this.i, matrix);
    this.mesh.setColorAt(this.i, _c.set(color));
    this.i++;
  }
  set(index: number, matrix: THREE.Matrix4): void {
    this.mesh.setMatrixAt(index, matrix);
  }
  setColor(index: number, color: string): void {
    this.mesh.setColorAt(index, _c.set(color));
  }
  flushColor(): void {
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  finish(): void {
    this.mesh.count = this.i;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  flush(): void { this.mesh.instanceMatrix.needsUpdate = true; }
}

export class CoastalLifeSystem {
  public group = new THREE.Group();
  private obstacles: Obstacle[] = [];
  private ship = new THREE.Group();
  private ferry = new THREE.Group();
  private sailboats: { g: THREE.Group; x: number; z: number; speed: number; phase: number; axis: 'x' | 'z'; baseY: number }[] = [];
  private highwayShips: { g: THREE.Group; x: number; z: number; speed: number; phase: number }[] = [];
  private highwayPeople = 0;
  private highwaySurfers = 0;
  private walkers: { x: number; z: number; y: number; dir: 1 | -1; speed: number; phase: number; range: [number, number]; scale: number; hat: boolean }[] = [];
  private walkerPartStart = 0;
  private traffic: {
    laneX: number; z: number; dir: 1 | -1; speed: number; cruise: number;
    color: string; kind: 'sedan' | 'hatch' | 'suv'; length: number; width: number;
    height: number; wheelAngle: number; braking: boolean; obstacle: Obstacle;
  }[] = [];
  private trafficMinGap = 999;
  private trafficBatches: PartBatch[] = [];
  private surfers: Surfer[] = [];
  private batches: PartBatch[] = [];
  private surferPartStart = 0;
  private boardBatch!: PartBatch;
  private surferForearmL!: PartBatch;
  private surferForearmR!: PartBatch;
  private surferShinL!: PartBatch;
  private surferShinR!: PartBatch;
  private surferFeet!: PartBatch;
  private surferHands!: PartBatch;
  private surferFoam!: PartBatch;
  private surferWave!: PartBatch;
  private elapsed = 0;
  // 國際航班（2026-12-23 Mo）：幾分鐘一班客機掠過海岸公路上空，
  // 起飛爬升／降落下降交替，機場起飛氛圍。程序化平色模型、
  // 無貼圖、無碰撞、不擋路，簡單不弄錯。
  private plane = new THREE.Group();
  private planeGear = new THREE.Group();
  private planeStripeMats: THREE.MeshStandardMaterial[] = [];
  private planeLightMats: THREE.MeshBasicMaterial[] = [];
  private flight = {
    active: false, t: 0, dur: 12, nextIn: 22, no: 0,
    from: new THREE.Vector3(), to: new THREE.Vector3(),
    alt0: 62, alt1: 118, takeoff: true,
  };

  constructor(scene: THREE.Scene) {
    const rng = mulberry32(20261221);
    const pick = <T,>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];

    // ---------- 沙灘遊客（零散群聚，避開停車場 x8..52 與營地中央） ----------
    const people: BeachPerson[] = [];
    const clusters = [-82, -70, -58, -45, -33, 57, 68, 80, 91];
    const poses: Pose[] = ['stand', 'walk', 'sit', 'recline', 'lie', 'sit', 'stand'];
    for (const cx of clusters) {
      const n = 3 + Math.floor(rng() * 3); // 每群 3~5 人
      for (let i = 0; i < n; i++) {
        const x = cx + (rng() - 0.5) * 7;
        const shore = getShoreZ(x);
        const z = shore - 3.6 - rng() * 8.5; // 乾沙帶，不進水、不靠路
        if (Math.abs(z - getRoadCenterZ(x)) < 9) continue;
        const y = getTerrainHeight(x, z);
        if (y < 0.12) continue;
        const casual = rng() < 0.45;
        people.push({
          x, z, y, yaw: rng() * Math.PI * 2,
          pose: poses[Math.floor(rng() * poses.length)],
          skin: pick(SKINS), hair: pick(HAIRS),
          top: casual ? pick(CASUAL_TOP) : pick(SWIM),
          bottom: casual ? pick(CASUAL_BOTTOM) : pick(SWIM),
          casual, hat: rng() < 0.4, scale: 0.92 + rng() * 0.14,
        });
      }
    }
    // 沿路零散單人／雙人（西段與東段各幾位散步、看海）
    for (const x of [-88, -64, -39, -26, 62, 75, 87]) {
      const z = getShoreZ(x) - 5 - rng() * 6;
      const y = getTerrainHeight(x, z);
      if (y < 0.12 || Math.abs(z - getRoadCenterZ(x)) < 9) continue;
      const casual = rng() < 0.6;
      people.push({
        x, z, y, yaw: Math.PI + (rng() - 0.5), // 大致面海
        pose: rng() < 0.5 ? 'walk' : 'stand',
        skin: pick(SKINS), hair: pick(HAIRS),
        top: casual ? pick(CASUAL_TOP) : pick(SWIM),
        bottom: casual ? pick(CASUAL_BOTTOM) : pick(SWIM),
        casual, hat: rng() < 0.5, scale: 0.94 + rng() * 0.12,
      });
    }

    // ---------- 公路東側沙灘遊客（家→全家延伸全程） ----------
    // 沙灘面 y≈1.98（journey sand 平面 fy-0.02）；x216..224 在護欄
    // (211.1) 外、浪線 (226) 內，駕駛右側近距離看得到坐臥／陽傘。
    // 零星分散即可（Mo 澄清）：公路段重海景／沙灘／植栽，
    // 活動約每 120m 一小群、不擠；水上活動加強在營地金色水岸。
    const highwayClusters = [
      -115, -235, -355, -595, -735, -855, -975, -1175, -1295, -1415,
    ];
    for (const cz of highwayClusters) {
      const n = 2 + Math.floor(rng() * 3); // 每群 2~4 人
      for (let i = 0; i < n; i++) {
        const x = 216.5 + rng() * 7.5;
        const z = cz + (rng() - 0.5) * 9;
        const casual = rng() < 0.45;
        people.push({
          x, z, y: 1.98,
          // 大致面海（+X）或隨意朝向，坐臥看海為主
          yaw: Math.PI / 2 + (rng() - 0.5) * 1.6,
          pose: poses[Math.floor(rng() * poses.length)],
          skin: pick(SKINS), hair: pick(HAIRS),
          top: casual ? pick(CASUAL_TOP) : pick(SWIM),
          bottom: casual ? pick(CASUAL_BOTTOM) : pick(SWIM),
          casual, hat: rng() < 0.4, scale: 0.92 + rng() * 0.14,
        });
        this.highwayPeople++;
      }
    }

    // ---------- 衝浪者（近岸浪區） ----------
    const surferSpots: [number, number][] = [
      [-72, 9], [-55, 12], [-38, 8], [-24, 13], [58, 10], [70, 14], [83, 9], [93, 12],
    ];
    for (const [x, off] of surferSpots) {
      this.surfers.push({
        x, z: getShoreZ(x) + off, phase: rng() * Math.PI * 2,
        speed: 1.65 + rng() * 0.75, dir: rng() < 0.5 ? 1 : -1,
        skin: pick(SKINS), hair: pick(HAIRS), top: pick(SWIM), bottom: pick(SWIM),
        board: pick(SWIM), axis: 'x', baseY: 0.12, range: [-112, 112],
      });
    }
    // 公路東側衝浪者：x233..240 近岸浪區，沿公路方向滑行，
    // 各自在一段海面來回（避隧道／全家智慧場／7-Eleven 店前水域）。
    const highwaySurferSpots: [number, number, number, number][] = [
      // [x, z, rangeMin, rangeMax] 零星分散
      [235, -150, -200, -100], [234, -370, -410, -320],
      [237, -745, -800, -700], [238, -985, -1040, -935],
      [237, -1290, -1345, -1240],
    ];
    for (const [x, z, rMin, rMax] of highwaySurferSpots) {
      this.surfers.push({
        x, z, phase: rng() * Math.PI * 2,
        speed: 1.35 + rng() * 0.6, dir: rng() < 0.5 ? 1 : -1,
        skin: pick(SKINS), hair: pick(HAIRS), top: pick(SWIM), bottom: pick(SWIM),
        board: pick(SWIM), axis: 'z', baseY: 1.79, range: [rMin, rMax],
      });
      this.highwaySurfers++;
    }
    const swimmerCount = 10 + 8;
    // 公路行人：東側沙灘散步＋西側路邊步行（避隧道／智慧場／店面進出）
    const walkerSpots: [number, number, number, number, number][] = [
      // [x, z, rangeMin, rangeMax, y]
      [220.5, -150, -205, -95, 1.98], [222, -300, -360, -240, 1.98],
      [219.5, -600, -640, -552, 1.98], [221, -790, -850, -725, 1.98],
      [220, -960, -1020, -900, 1.98], [222.5, -1200, -1260, -1140, 1.98],
      [220.5, -1350, -1410, -1290, 1.98],
      [199.6, -220, -280, -160, 1.96], [199.6, -820, -880, -760, 1.96],
      [199.6, -1220, -1280, -1160, 1.96],
    ];
    for (const [x, z, rMin, rMax, y] of walkerSpots) {
      this.walkers.push({
        x, z, y, dir: rng() < 0.5 ? 1 : -1,
        speed: 0.9 + rng() * 0.5, phase: rng() * 6.28,
        range: [rMin, rMax], scale: 0.94 + rng() * 0.12, hat: rng() < 0.5,
      });
    }

    // ---------- 人物部位批次 ----------
    const total = people.length + this.surfers.length + this.walkers.length;
    const sphere = new THREE.SphereGeometry(0.5, 10, 8);
    const capsule = new THREE.CapsuleGeometry(0.5, 1, 3, 8); // 總高 2、半徑 .5，靠 scale 調
    const cylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
    const head = new PartBatch(sphere, total + swimmerCount);
    const hair = new PartBatch(sphere, total);
    const torso = new PartBatch(capsule, total + swimmerCount);
    const hips = new PartBatch(capsule, total);
    const armL = new PartBatch(capsule, total);
    const armR = new PartBatch(capsule, total);
    const legL = new PartBatch(capsule, total);
    const legR = new PartBatch(capsule, total);
    const hat = new PartBatch(new THREE.CylinderGeometry(0.5, 0.56, 0.32, 10), total);
    this.batches = [head, hair, torso, hips, armL, armR, legL, legR, hat];
    // 每位衝浪者兩片板面（板身＋中央彩條），其餘 14 片是沙灘備用板。
    this.boardBatch = new PartBatch(sphere, this.surfers.length * 2 + 14, 0.5, 0, 0.08);
    this.batches.push(this.boardBatch);
    // 衝浪專用關節與水花：前臂／小腿／腳掌／手掌、浪面與尾跡泡沫。
    // 全部 instanced 平色，不加貼圖，iPad 不增加材質上傳負擔。
    this.surferForearmL = new PartBatch(capsule, this.surfers.length);
    this.surferForearmR = new PartBatch(capsule, this.surfers.length);
    this.surferShinL = new PartBatch(capsule, this.surfers.length);
    this.surferShinR = new PartBatch(capsule, this.surfers.length);
    this.surferFeet = new PartBatch(new THREE.BoxGeometry(1, 1, 1), this.surfers.length * 2);
    this.surferHands = new PartBatch(sphere, this.surfers.length * 2);
    this.surferFoam = new PartBatch(sphere, this.surfers.length * 10, 0.35, 0, 0.18, 0.62);
    this.surferWave = new PartBatch(sphere, this.surfers.length, 0.28, 0, 0.1, 0.34);
    this.batches.push(
      this.surferForearmL, this.surferForearmR, this.surferShinL, this.surferShinR,
      this.surferFeet, this.surferHands, this.surferFoam, this.surferWave,
    );

    const addPerson = (
      px: number, py: number, pz: number, yaw: number, pose: Pose, sc: number,
      skin: string, top: string, bottom: string, hairCol: string,
      casual: boolean, withHat: boolean, baseY = 0,
    ): void => {
      // 局部座標：站立總高約 1.7m。capsule scale y = 長度/2。
      const limb = (batch: PartBatch, lx: number, ly: number, lz: number,
        rx: number, rz: number, r: number, len: number, color: string) => {
        batch.add(partMatrix(px, py + baseY, pz, yaw,
          lx * sc, ly * sc, lz * sc, rx, 0, rz, r * 2 * sc, (len / 2) * sc, r * 2 * sc), color);
      };
      const legColor = casual ? bottom : skin;
      const armColor = casual && pose !== 'lie' ? top : skin;
      if (pose === 'stand' || pose === 'walk') {
        const swing = pose === 'walk' ? 0.5 : 0.06;
        limb(legL, -0.11, 0.42, 0, swing, 0.03, 0.075, 0.78, legColor);
        limb(legR, 0.11, 0.42, 0, -swing, -0.03, 0.075, 0.78, legColor);
        limb(hips, 0, 0.86, 0, 0, Math.PI / 2, 0.14, 0.34, bottom);
        limb(torso, 0, 1.18, 0, 0.05, 0, 0.155, 0.55, top);
        limb(armL, -0.27, 1.12, 0, -swing * 0.8, 0.22, 0.055, 0.58, armColor);
        limb(armR, 0.27, 1.12, 0, swing * 0.8, -0.22, 0.055, 0.58, armColor);
        head.add(partMatrix(px, py + baseY, pz, yaw, 0, 1.58 * sc, 0.01, 0, 0, 0,
          0.24 * sc, 0.28 * sc, 0.25 * sc), skin);
        hair.add(partMatrix(px, py + baseY, pz, yaw, 0, 1.66 * sc, -0.025, 0.25, 0, 0,
          0.26 * sc, 0.2 * sc, 0.27 * sc), hairCol);
        if (withHat) hat.add(partMatrix(px, py + baseY, pz, yaw, 0, 1.72 * sc, 0.01, 0.08, 0, 0,
          0.52 * sc, 0.3 * sc, 0.52 * sc), pick(SWIM));
        else hat.add(partMatrix(px, py - 5, pz, yaw, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001), hairCol);
      } else if (pose === 'sit' || pose === 'recline') {
        const lean = pose === 'recline' ? -0.62 : -0.12; // 向後靠
        const hipY = pose === 'recline' ? 0.16 : 0.34;
        limb(legL, -0.12, hipY - 0.04, 0.34, Math.PI / 2 - 0.12, 0.05, 0.075, 0.72, legColor);
        limb(legR, 0.12, hipY - 0.04, 0.34, Math.PI / 2 - 0.12, -0.05, 0.075, 0.72, legColor);
        limb(hips, 0, hipY + 0.06, 0, lean * 0.5, Math.PI / 2, 0.14, 0.34, bottom);
        limb(torso, 0, hipY + 0.34, -Math.sin(-lean) * 0.18, lean, 0, 0.155, 0.55, top);
        limb(armL, -0.28, hipY + 0.22, -0.1, 0.7, 0.5, 0.055, 0.56, armColor);
        limb(armR, 0.28, hipY + 0.22, -0.1, 0.7, -0.5, 0.055, 0.56, armColor);
        const headY = hipY + (pose === 'recline' ? 0.62 : 0.78);
        const headZ = pose === 'recline' ? -0.34 : -0.06;
        head.add(partMatrix(px, py + baseY, pz, yaw, 0, headY * sc, headZ * sc, lean * 0.6, 0, 0,
          0.24 * sc, 0.28 * sc, 0.25 * sc), skin);
        hair.add(partMatrix(px, py + baseY, pz, yaw, 0, (headY + 0.07) * sc, (headZ - 0.03) * sc, lean * 0.6 + 0.25, 0, 0,
          0.26 * sc, 0.2 * sc, 0.27 * sc), hairCol);
        if (withHat) hat.add(partMatrix(px, py + baseY, pz, yaw, 0, (headY + 0.13) * sc, headZ * sc, lean * 0.6, 0, 0,
          0.52 * sc, 0.3 * sc, 0.52 * sc), pick(SWIM));
        else hat.add(partMatrix(px, py - 5, pz, yaw, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001), hairCol);
      } else { // lie：仰臥曬太陽，頭朝 -Z、腳朝 +Z
        limb(legL, -0.11, 0.1, 0.62, Math.PI / 2, 0.04, 0.075, 0.8, legColor);
        limb(legR, 0.11, 0.1, 0.62, Math.PI / 2, -0.04, 0.075, 0.8, legColor);
        limb(hips, 0, 0.13, 0.12, Math.PI / 2, Math.PI / 2, 0.14, 0.34, bottom);
        limb(torso, 0, 0.16, -0.28, Math.PI / 2 - 0.16, 0, 0.155, 0.55, top);
        limb(armL, -0.3, 0.1, -0.3, Math.PI / 2, 0.35, 0.055, 0.56, skin);
        limb(armR, 0.3, 0.1, -0.3, Math.PI / 2, -0.35, 0.055, 0.56, skin);
        head.add(partMatrix(px, py + baseY, pz, yaw, 0, 0.2 * sc, -0.68 * sc, 0, 0, 0,
          0.24 * sc, 0.26 * sc, 0.28 * sc), skin);
        hair.add(partMatrix(px, py + baseY, pz, yaw, 0, 0.22 * sc, -0.74 * sc, 0, 0, 0,
          0.26 * sc, 0.2 * sc, 0.26 * sc), hairCol);
        hat.add(partMatrix(px, py - 5, pz, yaw, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001), hairCol);
      }
    };

    for (const p of people) {
      addPerson(p.x, p.y, p.z, p.yaw, p.pose, p.scale, p.skin, p.top, p.bottom, p.hair, p.casual, p.hat);
      this.obstacles.push({ x: p.x, z: p.z, radius: p.pose === 'lie' ? 0.85 : 0.45, label: '沙灘遊客' });
    }

    // 衝浪者先佔位（update 逐幀更新矩陣），板在腳下
    this.surferPartStart = people.length;
    for (const s of this.surfers) {
      const yaw0 = s.axis === 'x'
        ? (s.dir > 0 ? Math.PI / 2 : -Math.PI / 2)
        : (s.dir > 0 ? 0 : Math.PI);
      const bodyYaw0 = s.axis === 'x' ? Math.PI : -Math.PI / 2;
      addPerson(s.x, s.baseY, s.z, bodyYaw0, 'stand', 0.98,
        s.skin, s.top, s.bottom, s.hair, false, false);
      this.boardBatch.add(partMatrix(s.x, s.baseY - 0.04, s.z, yaw0,
        0, 0, 0, 0, 0, 0, 0.58, 0.075, 2.58), s.board);
      this.boardBatch.add(partMatrix(s.x, s.baseY + 0.005, s.z, yaw0,
        0, 0, 0, 0, 0, 0, 0.16, 0.035, 2.28), '#ffffff');
      for (const batch of [this.surferForearmL, this.surferForearmR, this.surferShinL, this.surferShinR]) {
        batch.add(partMatrix(s.x, s.baseY - 5, s.z, bodyYaw0, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001), s.skin);
      }
      for (let k = 0; k < 2; k++) {
        this.surferFeet.add(partMatrix(s.x, s.baseY - 5, s.z, bodyYaw0, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001), s.skin);
        this.surferHands.add(partMatrix(s.x, s.baseY - 5, s.z, bodyYaw0, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001), s.skin);
      }
      for (let k = 0; k < 10; k++) {
        this.surferFoam.add(partMatrix(s.x, s.baseY - 5, s.z, yaw0, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001), '#ffffff');
      }
      this.surferWave.add(partMatrix(s.x, s.baseY - 5, s.z, yaw0, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001), '#37b6c9');
    }
    // 沙灘上靠著的備用衝浪板（靜態）
    for (const [x, col] of [[-60, '#f2a03d'], [-36, '#1f8ac0'], [66, '#e14b4b'], [85, '#37b06f']] as [number, string][]) {
      const z = getShoreZ(x) - 6.5;
      this.boardBatch.add(partMatrix(x, getTerrainHeight(x, z) + 0.85, z, 0.6,
        0, 0, 0, 0.35, 0, 0.12, 0.55, 2.2, 0.09), col);
      this.obstacles.push({ x, z, radius: 0.35, label: '衝浪板' });
    }

    // 行人先佔位（update 逐幀走路擺動更新矩陣）
    this.walkerPartStart = people.length + this.surfers.length;
    for (const w of this.walkers) {
      const casual = rng() < 0.7;
      addPerson(w.x, w.y, w.z, w.dir > 0 ? 0 : Math.PI, 'walk', w.scale,
        pick(SKINS), casual ? pick(CASUAL_TOP) : pick(SWIM),
        casual ? pick(CASUAL_BOTTOM) : pick(SWIM), pick(HAIRS), casual, w.hat);
    }

    // 公路沙灘靠著的備用衝浪板（靜態，x215 護欄外沙灘邊）
    for (const [z, col] of [[-180, '#f2a03d'], [-600, '#e14b4b'], [-990, '#ef6aa5'], [-1340, '#159a9c']] as [number, string][]) {
      this.boardBatch.add(partMatrix(215.2, 2.83, z, Math.PI / 2,
        0, 0, 0, 0.35, 0, 0.12, 0.55, 2.2, 0.09), col);
      this.obstacles.push({ x: 215.2, z, radius: 0.35, label: '衝浪板' });
    }

    // 游泳者：只露頭與肩，近岸水面
    for (let i = 0; i < swimmerCount; i++) {
      const x = -80 + i * 17 + rng() * 6;
      if (x > 6 && x < 54) continue;
      const z = getShoreZ(x) + 3.5 + rng() * 4;
      head.add(partMatrix(x, 0.16, z, rng() * 6.28, 0, 0, 0, 0, 0, 0, 0.24, 0.27, 0.25), pick(SKINS));
      torso.add(partMatrix(x, -0.05, z, 0, 0, 0, 0, 0, 0, 0, 0.42, 0.3, 0.3), pick(SWIM));
    }

    // 公路東側游泳者：x230..236 水線外，海面 y≈1.65，頭肩露出水面
    for (const z of [-205, -360, -625, -810, -1025, -1230, -1360]) {
      const x = 230.5 + rng() * 5.5;
      head.add(partMatrix(x, 1.81, z + (rng() - 0.5) * 6, rng() * 6.28, 0, 0, 0, 0, 0, 0, 0.24, 0.27, 0.25), pick(SKINS));
      torso.add(partMatrix(x, 1.6, z, 0, 0, 0, 0, 0, 0, 0, 0.42, 0.3, 0.3), pick(SWIM));
    }

    // ---------- 沙灘配件：毛巾、陽傘、沙灘球、冰桶 ----------
    const towelBatch = new PartBatch(new THREE.BoxGeometry(1, 1, 1), 96, 0.95);
    const umbrellaTop = new PartBatch(new THREE.ConeGeometry(0.5, 0.32, 10), 56, 0.9);
    const umbrellaPole = new PartBatch(cylinder, 56, 0.6);
    const ballBatch = new PartBatch(sphere, 40, 0.5);
    const coolerBatch = new PartBatch(new THREE.BoxGeometry(1, 1, 1), 44, 0.7);
    this.batches.push(towelBatch, umbrellaTop, umbrellaPole, ballBatch, coolerBatch);
    let towelI = 0, umbI = 0, ballI = 0, coolerI = 0;
    for (const p of people) {
      if ((p.pose === 'lie' || p.pose === 'recline' || p.pose === 'sit') && towelI < 96) {
        towelBatch.add(partMatrix(p.x, p.y + 0.035, p.z, p.yaw, 0, 0, 0.05, 0, 0, 0, 0.85, 0.05, 1.9), pick(SWIM));
        towelI++;
      }
      if (rng() < 0.3 && umbI < 56) {
        const ux = p.x + 1.1, uz = p.z - 0.4, uy = getTerrainHeight(ux, uz);
        umbrellaPole.add(partMatrix(ux, uy + 1.05, uz, 0, 0, 0, 0, 0.14, 0, 0.1, 0.07, 2.2, 0.07), '#e8e2d4');
        umbrellaTop.add(partMatrix(ux + 0.16, uy + 2.18, uz, 0, 0, 0, 0, 0.14, 0, 0.1, 3.1, 1.5, 3.1), pick(SWIM));
        this.obstacles.push({ x: ux, z: uz, radius: 0.22, label: '沙灘陽傘' });
        umbI++;
      }
      if (rng() < 0.18 && ballI < 40) {
        const bx = p.x + 0.8, bz = p.z + 0.7;
        ballBatch.add(partMatrix(bx, getTerrainHeight(bx, bz) + 0.27, bz, 0, 0, 0, 0, 0, 0, 0, 0.55, 0.55, 0.55), pick(SWIM));
        ballI++;
      }
      if (rng() < 0.2 && coolerI < 44) {
        const cx2 = p.x - 0.85, cz2 = p.z + 0.3;
        coolerBatch.add(partMatrix(cx2, getTerrainHeight(cx2, cz2) + 0.21, cz2, rng() * 3, 0, 0, 0, 0, 0, 0, 0.55, 0.42, 0.38), pick(['#e8e2d4', '#1f8ac0', '#e14b4b']));
        coolerI++;
      }
    }
    for (const b of this.batches) { b.finish(); this.group.add(b.mesh); }

    // ---------- 風帆（近岸） ----------
    const sailMat = new THREE.MeshStandardMaterial({ color: '#f7f3e8', roughness: 0.75, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: 0.06 });
    const hullMats = ['#e8e2d4', '#1f8ac0', '#e14b4b', '#f2a03d', '#37b06f', '#f7f3e8']
      .map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, emissive: c, emissiveIntensity: 0.05 }));
    const mastMat = new THREE.MeshStandardMaterial({ color: '#8a8f96', roughness: 0.45, metalness: 0.5 });
    const wakeMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.28, depthWrite: false });
    const sailSpots: [number, number][] = [[-66, 26], [-44, 34], [-20, 24], [62, 30], [78, 24], [92, 38]];
    // 公路東側風帆：x246..274 海面，沿公路方向航行（避隧道段與店前）
    const highwaySailSpots: [number, number][] = [
      [252, -180], [262, -610], [250, -900], [268, -1300],
    ];
    const allSailSpots: { x: number; z: number; axis: 'x' | 'z'; baseY: number }[] = [
      ...sailSpots.map(([x, off]) => ({ x, z: getShoreZ(x) + off, axis: 'x' as const, baseY: 0 })),
      ...highwaySailSpots.map(([x, z]) => ({ x, z, axis: 'z' as const, baseY: 1.65 })),
    ];
    allSailSpots.forEach(({ x, z, axis, baseY }, i) => {
      const g = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.75, 1.35), hullMats[i % hullMats.length]);
      hull.position.y = 0.32; hull.castShadow = true; g.add(hull);
      const bow = new THREE.Mesh(new THREE.ConeGeometry(0.68, 1.7, 4), hullMats[i % hullMats.length]);
      bow.rotation.set(0, Math.PI / 4, -Math.PI / 2); bow.scale.set(1, 1, 0.55);
      bow.position.set(3.05, 0.32, 0); g.add(bow);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.55, 1.0),
        new THREE.MeshStandardMaterial({ color: '#f7f3e8', roughness: 0.6 }));
      cabin.position.set(-0.3, 0.95, 0); g.add(cabin);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 5.6, 6), mastMat);
      mast.position.set(0.55, 3.4, 0); g.add(mast);
      // 主帆＋前帆（三角形）
      const tri = (pts: [number, number, number][], mat: THREE.Material) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = true; return mesh;
      };
      g.add(tri([[0.5, 1.0, 0], [0.5, 6.05, 0], [-2.15, 1.15, 0]], sailMat));
      const jibMat = new THREE.MeshStandardMaterial({
        color: SWIM[i % SWIM.length], roughness: 0.75, side: THREE.DoubleSide,
        emissive: SWIM[i % SWIM.length], emissiveIntensity: 0.06,
      });
      g.add(tri([[0.62, 1.05, 0], [0.62, 5.5, 0], [2.85, 1.0, 0]], jibMat));
      const wake = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.7), wakeMat);
      wake.rotation.x = -Math.PI / 2; wake.position.set(-6.2, 0.06, 0); g.add(wake);
      g.position.set(x, baseY, z);
      this.group.add(g);
      this.sailboats.push({ g, x, z, speed: (0.7 + rng() * 0.6) * (i % 2 ? -1 : 1), phase: rng() * 6.28, axis, baseY });
    });

    // ---------- 遠岸大輪船（貨櫃船）＋中距離渡輪 ----------
    this.ship = this.buildShip(46, '#7a2e2e', true);
    this.ship.position.set(-70, 0, getShoreZ(0) + 112);
    this.group.add(this.ship);
    this.ferry = this.buildShip(24, '#e8eef2', false);
    this.ferry.position.set(85, 0, getShoreZ(0) + 74);
    this.ferry.rotation.y = Math.PI;
    this.group.add(this.ferry);
    // 公路東側遠船：貨櫃船 x≈296、渡輪 x≈274，沿公路方向緩行，
    // 駕駛右側遠海看得到；船身沿 Z（buildShip 長軸 X，轉 90°）。
    const hShip = this.buildShip(46, '#31556e', true);
    hShip.position.set(296, 1.65, -320);
    this.group.add(hShip);
    this.highwayShips.push({ g: hShip, x: 296, z: -320, speed: -2.0, phase: 0 });
    const hFerry = this.buildShip(24, '#e8eef2', false);
    hFerry.position.set(274, 1.65, -980);
    this.group.add(hFerry);
    this.highwayShips.push({ g: hFerry, x: 274, z: -980, speed: 2.8, phase: 2.1 });

    // ---------- 公路車流（墾丁渡假路上車來車往） ----------
    // 靠右行駛：東側車道往南、西側往北。車身用圓潤膠囊＋斜引擎蓋／
    // 車尾、玻璃座艙、車頂、保險桿、水箱罩、後視鏡、門把、車牌、
    // 輪拱、輪胎＋輪圈輻條與前後燈組裝，不再是方塊車；全部 instanced
    // 平色材質，不載新貼圖、不增加商店材質壓力。
    const carColors = ['#f2f2f2', '#e14b4b', '#2e7fc2', '#f2c14e', '#37b06f', '#ef7d3c', '#d9d9d9', '#7a4fd0', '#159a9c', '#f5f0dc'];
    const carKinds = ['sedan', 'hatch', 'suv', 'sedan', 'hatch'] as const;
    for (let i = 0; i < 5; i++) {
      for (const dir of [-1, 1] as const) {
        const kind = carKinds[(i + (dir > 0 ? 2 : 0)) % carKinds.length];
        const length = kind === 'suv' ? 4.72 : kind === 'hatch' ? 4.18 : 4.55;
        const z = dir < 0 ? -140 - i * 285 : -280 - i * 285;
        const laneX = dir < 0 ? 208.35 : 203.65;
        this.traffic.push({
          laneX, z, dir, speed: 0, cruise: 11.5 + rng() * 3.2,
          color: carColors[(i * 2 + (dir > 0 ? 1 : 0)) % carColors.length],
          kind, length, width: kind === 'suv' ? 1.92 : 1.82,
          height: kind === 'suv' ? 1.72 : kind === 'hatch' ? 1.48 : 1.42,
          wheelAngle: rng() * 6.28, braking: false,
          obstacle: { x: laneX, z, radius: 0, hw: 0.96, hl: length / 2, yaw: 0, label: '公路交通車' },
        });
      }
    }
    for (const car of this.traffic) car.speed = car.cruise;
    const n = this.traffic.length;
    // 實心圓角箱體（2026-12-22 Mo：每輛車破一個大洞）：舊版膠囊
    // 車身頂部與膠囊座艙底部之間有一道透空縫，側面看像破洞。
    // 改圓角箱體且座艙下緣壓進車身腰線以下重疊，整車無透空。
    const roundedGeo = new RoundedBoxGeometry(1, 1, 1, 3, 0.16);
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const cylinderGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);
    const trafficBody = new PartBatch(roundedGeo, n, 0.34, 0.18, 0.05);
    const trafficCabin = new PartBatch(roundedGeo, n, 0.16, 0.08, 0.04);
    const trafficRoof = new PartBatch(roundedGeo, n, 0.34, 0.18, 0.05);
    const trafficTrim = new PartBatch(boxGeo, n * 20, 0.55, 0.08, 0.03);
    const trafficWheel = new PartBatch(cylinderGeo, n * 4, 0.92, 0, 0.02);
    const trafficHub = new PartBatch(cylinderGeo, n * 4, 0.32, 0.55, 0.05);
    const trafficSpoke = new PartBatch(boxGeo, n * 12, 0.32, 0.55, 0.05);
    const trafficArch = new PartBatch(new THREE.TorusGeometry(0.5, 0.07, 6, 14, Math.PI), n * 4, 0.7, 0, 0.02);
    const trafficLight = new PartBatch(sphere, n * 6, 0.28, 0, 0.35);
    this.trafficBatches = [
      trafficBody, trafficCabin, trafficRoof, trafficTrim,
      trafficWheel, trafficHub, trafficSpoke, trafficArch, trafficLight,
    ];
    // 先佔位，updateTrafficVisuals 逐幀依速度／煞車更新。
    for (const b of this.trafficBatches) {
      const count = b.mesh.instanceMatrix.count;
      for (let i = 0; i < count; i++) b.add(partMatrix(0, -20, 0, 0, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001), '#ffffff');
      b.finish();
      this.group.add(b.mesh);
    }
    this.updateTrafficVisuals();

    this.plane = this.buildAirliner();
    this.plane.visible = false;
    this.group.add(this.plane);

    scene.add(this.group);
  }

  /** 國際航班客機：機身／機翼／雙引擎／尾翼／窗帶／航行燈／
   *  起落架／凝結尾，全部平色幾何，機頭朝 local +X。 */
  private buildAirliner(): THREE.Group {
    const g = new THREE.Group();
    const std = (c: string, rough = 0.42) => new THREE.MeshStandardMaterial({
      color: c, roughness: rough, metalness: 0.12, emissive: c, emissiveIntensity: 0.05,
    });
    const white = std('#f4f6f8', 0.36);
    const stripe = std('#1f6fb2', 0.4);
    this.planeStripeMats = [stripe];
    const dark = std('#1d2f3e', 0.3);
    const grey = std('#c8ced6', 0.5);
    // 機身：圓柱＋圓機頭＋收尾
    const fus = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 30, 18), white);
    fus.rotation.z = Math.PI / 2; g.add(fus);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(1.9, 18, 12), white);
    nose.scale.set(1.9, 1, 1); nose.position.x = 15; g.add(nose);
    const tailCone = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.85, 7, 14), white);
    tailCone.rotation.z = Math.PI / 2; tailCone.position.set(-18.2, 0.55, 0); g.add(tailCone);
    // 駕駛艙窗＋客艙窗帶＋航空公司色帶（每班換色，不用真商標）
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.85, 2.5), dark);
    cockpit.position.set(16.4, 0.72, 0); cockpit.rotation.z = -0.18; g.add(cockpit);
    for (const side of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(24, 0.5, 0.08), dark);
      win.position.set(1.5, 0.62, side * 1.88); g.add(win);
      const band = new THREE.Mesh(new THREE.BoxGeometry(27, 0.62, 0.08), stripe);
      band.position.set(0.5, -0.55, side * 1.9); g.add(band);
    }
    // 主翼：後掠＋上反角，翼尖小翼
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.32, 17.5), grey);
      wing.position.set(-1.2, -0.55, side * 9.2);
      wing.rotation.y = side * 0.42; wing.rotation.x = side * -0.07;
      g.add(wing);
      const winglet = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.7, 0.18), stripe);
      winglet.position.set(-4.9, 0.35, side * 17.4); winglet.rotation.y = side * 0.42;
      g.add(winglet);
      // 引擎：吊艙＋進氣口深色圓面
      const eng = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 0.92, 4.6, 14), white);
      eng.rotation.z = Math.PI / 2; eng.position.set(1.6, -1.85, side * 7.2); g.add(eng);
      const intake = new THREE.Mesh(new THREE.CircleGeometry(0.88, 14),
        new THREE.MeshBasicMaterial({ color: '#10161c' }));
      intake.position.set(3.92, -1.85, side * 7.2); intake.rotation.y = Math.PI / 2; g.add(intake);
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.1, 0.24), grey);
      pylon.position.set(0.8, -1.05, side * 7.2); g.add(pylon);
      // 凝結尾：引擎後方半透明長帶
      const trail = new THREE.Mesh(new THREE.PlaneGeometry(52, 1.5),
        new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }));
      trail.rotation.x = -Math.PI / 2;
      trail.position.set(-28, -1.8, side * 7.2); g.add(trail);
    }
    // 垂直尾翼（航空色）＋水平尾翼
    const fin = new THREE.Mesh(new THREE.BoxGeometry(5.4, 6.4, 0.34), stripe);
    fin.position.set(-19.2, 3.6, 0); fin.rotation.z = 0.42; g.add(fin);
    for (const side of [-1, 1]) {
      const stab = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.24, 7.2), grey);
      stab.position.set(-19.6, 1.15, side * 3.9); stab.rotation.y = side * 0.38; g.add(stab);
    }
    // 起落架：前輪＋主輪，起飛初段／降落末段放下
    this.planeGear = new THREE.Group();
    const gearAt = (x: number, z: number) => {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.9, 8), grey);
      strut.position.set(x, -2.6, z); this.planeGear.add(strut);
      for (const dz of [-0.42, 0.42]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.34, 12), dark);
        wheel.rotation.x = Math.PI / 2; wheel.position.set(x, -3.65, z + dz);
        this.planeGear.add(wheel);
      }
    };
    gearAt(12.5, 0); gearAt(-1.5, -2.4); gearAt(-1.5, 2.4);
    g.add(this.planeGear);
    // 航行燈：左紅右綠尾白，update 閃爍
    const lightGeo = new THREE.SphereGeometry(0.34, 8, 6);
    this.planeLightMats = ['#ff4438', '#38e07a', '#ffffff'].map((c) =>
      new THREE.MeshBasicMaterial({ color: c }));
    const lightPos: [number, number, number][] = [[-4.9, 0.4, -17.6], [-4.9, 0.4, 17.6], [-21.6, 1.2, 0]];
    lightPos.forEach((p, i) => {
      const m = new THREE.Mesh(lightGeo, this.planeLightMats[i]);
      m.position.set(p[0], p[1], p[2]); g.add(m);
    });
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = false; });
    return g;
  }

  /** 航班調度：每 2.5–3.5 分鐘一班，穿越玩家附近海岸公路上空。
   *  起飛班由海上機場方向爬升西行，降落班下降東行回機場。 */
  private updateFlight(dt: number, elapsed: number, context?: { vanX: number; vanZ: number }): void {
    const f = this.flight;
    if (!f.active) {
      f.nextIn -= dt;
      if (f.nextIn > 0) return;
      f.no++;
      f.takeoff = f.no % 2 === 1;
      const vanX = context?.vanX ?? 206;
      const vanZ = context?.vanZ ?? -300;
      const onHighway = vanX > 140 && vanX < 280 && vanZ < 10 && vanZ > -1500;
      const cx = onHighway ? 206 : Math.max(-60, Math.min(90, vanX));
      const cz = onHighway
        ? Math.max(-1330, Math.min(-130, vanZ - 70))
        : getRoadCenterZ(cx);
      const dir = f.takeoff ? -1 : 1; // 起飛西行爬升、降落東行下降
      f.from.set(cx - dir * 340, 0, cz - 26);
      f.to.set(cx + dir * 340, 0, cz + 26);
      f.alt0 = f.takeoff ? 60 : 118;
      f.alt1 = f.takeoff ? 118 : 60;
      f.dur = 680 / 58;
      f.t = 0;
      f.active = true;
      this.plane.visible = true;
      const colors = ['#1f6fb2', '#c0272d', '#159a7c', '#7a4fd0', '#e07b24'];
      const c = colors[(f.no - 1) % colors.length];
      for (const m of this.planeStripeMats) { m.color.set(c); m.emissive.set(c); }
    }
    f.t += dt;
    const u = Math.min(1, f.t / f.dur);
    const x = f.from.x + (f.to.x - f.from.x) * u;
    const z = f.from.z + (f.to.z - f.from.z) * u;
    const y = f.alt0 + (f.alt1 - f.alt0) * u;
    this.plane.position.set(x, y, z);
    // 機頭朝行進方向（local +X），爬升／下降俯仰，輕微坡度
    const heading = Math.atan2(-(f.to.z - f.from.z), f.to.x - f.from.x);
    this.plane.rotation.set(0, heading, 0);
    this.plane.rotateZ(f.takeoff ? 0.085 : -0.07);
    this.plane.rotateX(Math.sin(elapsed * 0.5) * 0.012);
    // 起落架：起飛前 25%／降落後 25% 放下，其餘收起
    this.planeGear.visible = f.takeoff ? u < 0.25 : u > 0.75;
    const blink = Math.sin(elapsed * 6.2) > 0.55 ? 1 : 0.25;
    this.planeLightMats.forEach((m, i) => m.color.setScalar(i === 2 ? blink : 1).multiply(
      new THREE.Color(i === 0 ? '#ff4438' : i === 1 ? '#38e07a' : '#ffffff')));
    if (u >= 1) {
      f.active = false;
      this.plane.visible = false;
      f.nextIn = 150 + ((f.no * 37) % 61); // 2.5–3.5 分鐘下一班
    }
  }

  private buildShip(len: number, hullColor: string, containers: boolean): THREE.Group {
    const g = new THREE.Group();
    const std = (c: string, rough = 0.65) => new THREE.MeshStandardMaterial({
      color: c, roughness: rough, metalness: 0.08, emissive: c, emissiveIntensity: 0.045,
    });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(len, 3.4, len * 0.16), std(hullColor, 0.55));
    hull.position.y = 1.15; g.add(hull);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(len * 0.08, len * 0.16, 4), std(hullColor, 0.55));
    bow.rotation.set(0, Math.PI / 4, -Math.PI / 2); bow.scale.set(1, 1, 0.62);
    bow.position.set(len / 2 + len * 0.07, 1.15, 0); g.add(bow);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len * 0.96, 0.35, len * 0.145), std('#4a5560'));
    deck.position.y = 3.0; g.add(deck);
    if (containers) {
      const cols = ['#c0504d', '#3d7ea6', '#4f9d69', '#d9a441', '#7a6aa8', '#b8b0a0'];
      const rng = mulberry32(777);
      for (let row = 0; row < 7; row++) {
        for (let stack = 0; stack < 3; stack++) {
          if (rng() < 0.18) continue;
          const box = new THREE.Mesh(
            new THREE.BoxGeometry(4.6, 1.55, len * 0.125),
            std(cols[Math.floor(rng() * cols.length)], 0.8));
          box.position.set(-len * 0.34 + row * 5.0, 3.95 + stack * 1.6, 0);
          g.add(box);
        }
      }
    } else {
      // 渡輪客艙＋窗帶
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(len * 0.72, 2.6, len * 0.13), std('#f4f1e8'));
      cabin.position.set(-len * 0.05, 4.4, 0); g.add(cabin);
      const winMat = new THREE.MeshBasicMaterial({ color: '#2e4a5e' });
      for (const side of [-1, 1]) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(len * 0.66, 0.8, 0.08), winMat);
        win.position.set(-len * 0.05, 4.9, side * len * 0.067); g.add(win);
      }
    }
    // 艦橋＋煙囪（船尾）
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.6, len * 0.14), std('#f4f1e8'));
    bridge.position.set(-len * 0.42, 5.4, 0); g.add(bridge);
    const bridgeWin = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.0, len * 0.125),
      new THREE.MeshBasicMaterial({ color: '#1d2f3e' }));
    bridgeWin.position.set(-len * 0.42 + 2.15, 6.9, 0); g.add(bridgeWin);
    const funnel = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.2, 3.4, 10), std(containers ? '#2e4a5e' : '#c0504d'));
    funnel.position.set(-len * 0.47, 8.6, 0); g.add(funnel);
    // 航行燈（夜間可見）
    const lightGeo = new THREE.SphereGeometry(0.32, 8, 6);
    const mkLight = (c: string, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(lightGeo, new THREE.MeshBasicMaterial({ color: c }));
      m.position.set(x, y, z); g.add(m);
    };
    mkLight('#fff6d8', -len * 0.42, 8.1, 0);
    mkLight('#ff5544', len * 0.3, 3.6, len * 0.085);
    mkLight('#44ff88', len * 0.3, 3.6, -len * 0.085);
    // 尾流
    const wake = new THREE.Mesh(new THREE.PlaneGeometry(len * 1.5, len * 0.3),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.2, depthWrite: false }));
    wake.rotation.x = -Math.PI / 2;
    wake.position.set(-len * 1.15, 0.08, 0);
    g.add(wake);
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = false; });
    return g;
  }

  getObstacles(): Obstacle[] { return this.obstacles; }

  /** 交通車動態 OBB：main 併入 allObstacles，玩家車／單車／人物都不能穿過。 */
  getTrafficObstacles(): Obstacle[] { return this.traffic.map((c) => c.obstacle); }

  /** 自駕感知：回傳每輛交通車的車道／位置／方向／速度，不靠碰撞猜前車。 */
  getTrafficState(): HighwayTrafficState[] {
    return this.traffic.map((c, id) => ({
      id, laneX: c.laneX, z: c.z, dir: c.dir, speed: c.speed,
      cruise: c.cruise, length: c.length, width: c.width, braking: c.braking,
    }));
  }

  /**
   * 驗證專用：把指定交通車放到確定位置／速度，其餘車停到路段兩端
   * 不干擾情境（cruise=0 不會自己開回來）。只供 headless 實駕測試
   * 重現慢車／對向車／停住前車，玩家流程不會呼叫。
   */
  debugSetTraffic(specs: { dir: 1 | -1; z: number; speed: number; cruise?: number }[]): void {
    this.traffic.forEach((car, i) => {
      const spec = specs[i];
      if (spec) {
        car.dir = spec.dir;
        car.laneX = spec.dir < 0 ? 208.35 : 203.65;
        car.z = spec.z;
        car.speed = spec.speed;
        car.cruise = spec.cruise ?? spec.speed;
      } else {
        car.speed = 0;
        car.cruise = 0;
        car.z = car.dir < 0 ? -1446 : -90;
      }
      car.braking = false;
    });
    this.updateTrafficVisuals();
  }

  private updateTrafficVisuals(): void {
    if (!this.trafficBatches.length) return;
    const [body, cabin, roof, trim, wheel, hub, spoke, arch, light] = this.trafficBatches;
    this.traffic.forEach((car, i) => {
      const dir = car.dir;
      const groundY = 2.0;
      const cabinLen = car.kind === 'suv' ? car.length * 0.58 : car.kind === 'hatch' ? car.length * 0.52 : car.length * 0.46;
      const cabinZ = car.z - dir * (car.kind === 'sedan' ? 0.22 : 0.05);
      const cabinY = groundY + car.height - 0.27;
      // 實心車身：下半身圓角箱體頂到腰線（約 0.95m），座艙玻璃
      // 下緣壓到腰線以下 0.12m 重疊，側面不再有透空破洞。
      const bodyH = car.kind === 'suv' ? 0.78 : 0.68;
      body.set(i, partMatrix(car.laneX, groundY + 0.24 + bodyH / 2, car.z, 0, 0, 0, 0, 0, 0, 0, car.width, bodyH, car.length * 0.97));
      body.setColor(i, car.color);
      const cabinH = car.height - bodyH;
      const cabinCenterY = groundY + car.height - cabinH / 2 - 0.04;
      cabin.set(i, partMatrix(car.laneX, cabinCenterY, cabinZ, 0, 0, 0, 0, 0, 0, 0, car.width * 0.88, cabinH, cabinLen));
      cabin.setColor(i, '#20313f');
      roof.set(i, partMatrix(car.laneX, groundY + car.height - 0.02, cabinZ, 0, 0, 0, 0, 0, 0, 0, car.width * 0.84, 0.09, cabinLen * 0.92));
      roof.setColor(i, car.color);
      const frontZ = car.z + dir * (car.length / 2 - 0.03);
      const rearZ = car.z - dir * (car.length / 2 - 0.03);
      const trimParts: [number, number, number, number, number, number, string][] = [
        [car.laneX, groundY + 0.38, frontZ, car.width * 0.96, 0.24, 0.18, '#2b3138'],
        [car.laneX, groundY + 0.38, rearZ, car.width * 0.96, 0.24, 0.18, '#2b3138'],
        [car.laneX, groundY + 0.62, frontZ + dir * 0.035, car.width * 0.52, 0.2, 0.06, '#151a20'],
        [car.laneX, groundY + 0.4, frontZ + dir * 0.1, 0.46, 0.16, 0.035, '#f4f6f8'],
        [car.laneX, groundY + 0.44, rearZ - dir * 0.1, 0.46, 0.16, 0.035, '#f4f6f8'],
        [car.laneX - car.width / 2 - 0.13, cabinY + 0.05, cabinZ + dir * cabinLen * 0.34, 0.24, 0.16, 0.1, car.color],
        [car.laneX + car.width / 2 + 0.13, cabinY + 0.05, cabinZ + dir * cabinLen * 0.34, 0.24, 0.16, 0.1, car.color],
        [car.laneX - car.width / 2 - 0.015, groundY + 0.78, car.z + dir * 0.42, 0.035, 0.055, 0.34, '#20262d'],
        [car.laneX + car.width / 2 + 0.015, groundY + 0.78, car.z + dir * 0.42, 0.035, 0.055, 0.34, '#20262d'],
        [car.laneX - car.width / 2 - 0.015, groundY + 0.78, car.z - dir * 0.55, 0.035, 0.055, 0.34, '#20262d'],
        [car.laneX + car.width / 2 + 0.015, groundY + 0.78, car.z - dir * 0.55, 0.035, 0.055, 0.34, '#20262d'],
        [car.laneX, groundY + 0.24, car.z, car.width * 0.9, 0.16, car.length * 0.82, '#20262d'],
        // A/B/C 柱（車身色）＋腰線飾條：座艙玻璃被柱子框住，
        // 不再是一塊浮在車身上的深色膠囊。
        [car.laneX - car.width * 0.44, cabinCenterY, cabinZ + dir * cabinLen * 0.46, 0.07, cabinH, 0.09, car.color],
        [car.laneX + car.width * 0.44, cabinCenterY, cabinZ + dir * cabinLen * 0.46, 0.07, cabinH, 0.09, car.color],
        [car.laneX - car.width * 0.44, cabinCenterY, cabinZ - dir * cabinLen * 0.46, 0.07, cabinH, 0.09, car.color],
        [car.laneX + car.width * 0.44, cabinCenterY, cabinZ - dir * cabinLen * 0.46, 0.07, cabinH, 0.09, car.color],
        [car.laneX - car.width * 0.445, cabinCenterY, cabinZ, 0.05, cabinH * 0.92, 0.07, '#20262d'],
        [car.laneX + car.width * 0.445, cabinCenterY, cabinZ, 0.05, cabinH * 0.92, 0.07, '#20262d'],
        [car.laneX - car.width / 2 - 0.01, groundY + 0.92, car.z, 0.03, 0.05, car.length * 0.9, '#20262d'],
        [car.laneX + car.width / 2 + 0.01, groundY + 0.92, car.z, 0.03, 0.05, car.length * 0.9, '#20262d'],
      ];
      trimParts.forEach(([x, y, z, sx, sy, sz, color], ti) => {
        trim.set(i * 20 + ti, partMatrix(x, y, z, 0, 0, 0, 0, 0, 0, 0, sx, sy, sz));
        trim.setColor(i * 20 + ti, color);
      });
      const wheelR = car.kind === 'suv' ? 0.39 : 0.34;
      const wheelY = groundY + wheelR;
      [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(([side, end], wi) => {
        const wx = car.laneX + side * (car.width / 2 - 0.07);
        const wz = car.z + end * car.length * 0.32;
        wheel.set(i * 4 + wi, partMatrix(wx, wheelY, wz, 0, 0, 0, 0, 0, 0, Math.PI / 2, wheelR * 2, 0.25, wheelR * 2));
        wheel.setColor(i * 4 + wi, '#171a1e');
        hub.set(i * 4 + wi, partMatrix(wx + side * 0.015, wheelY, wz, 0, 0, 0, 0, 0, 0, Math.PI / 2, wheelR * 1.08, 0.27, wheelR * 1.08));
        hub.setColor(i * 4 + wi, '#c8ced6');
        arch.set(i * 4 + wi, partMatrix(car.laneX + side * (car.width / 2 + 0.012), wheelY + 0.02, wz, 0, 0, 0, 0, 0, Math.PI / 2, 0, wheelR * 2.25, wheelR * 2.25, wheelR * 2.25)); // ry=π/2：半環落在 YZ 車側面
        arch.setColor(i * 4 + wi, '#20262d');
        for (let si = 0; si < 3; si++) {
          spoke.set(i * 12 + wi * 3 + si, partMatrix(
            wx + side * 0.145, wheelY, wz, 0, 0, 0, 0,
            car.wheelAngle + si * Math.PI / 3, 0, 0,
            0.045, wheelR * 1.55, 0.075,
          ));
          spoke.setColor(i * 12 + wi * 3 + si, '#eef1f4');
        }
      });
      [-0.58, 0.58].forEach((dx, li) => {
        light.set(i * 6 + li, partMatrix(car.laneX + dx, groundY + 0.66, frontZ + dir * 0.06, 0, 0, 0, 0, 0, 0, 0, 0.42, 0.2, 0.1));
        light.setColor(i * 6 + li, '#fff3c4');
        light.set(i * 6 + 2 + li, partMatrix(car.laneX + dx, groundY + 0.68, rearZ - dir * 0.06, 0, 0, 0, 0, 0, 0, 0, 0.42, 0.18, 0.1));
        light.setColor(i * 6 + 2 + li, car.braking ? '#ff2d20' : '#9e241f');
        light.set(i * 6 + 4 + li, partMatrix(car.laneX + dx * 1.28, groundY + 0.52, frontZ + dir * 0.055, 0, 0, 0, 0, 0, 0, 0, 0.18, 0.13, 0.08));
        light.setColor(i * 6 + 4 + li, '#f5a623');
      });
      car.obstacle.x = car.laneX;
      car.obstacle.z = car.z;
      car.obstacle.hw = car.width / 2 + 0.04;
      car.obstacle.hl = car.length / 2 + 0.04;
    });
    for (const b of this.trafficBatches) { b.flush(); b.flushColor(); }
  }

  private updateTraffic(dt: number, context?: {
    vanX: number; vanZ: number; vanVelZ: number; vanYaw?: number;
    personX: number; personZ: number; personActive: boolean;
  }): void {
    if (!this.traffic.length || dt <= 0) return;
    const maxSpeed = Math.max(...this.traffic.map((c) => Math.max(c.speed, c.cruise)));
    const steps = Math.min(16, Math.max(1, Math.ceil((maxSpeed * dt) / 0.18)));
    const h = dt / steps;
    for (let step = 0; step < steps; step++) {
      const targets = this.traffic.map((car) => {
        let target = car.cruise;
        const consider = (gap: number, leaderSpeed: number) => {
          if (gap < 36) target = Math.min(target, Math.max(0, leaderSpeed + Math.max(0, gap - 7) * 0.55));
          if (gap < 7) target = Math.min(target, Math.max(0, leaderSpeed * 0.65));
          if (gap < 4.4) target = 0;
        };
        for (const other of this.traffic) {
          if (other === car || other.dir !== car.dir || Math.abs(other.laneX - car.laneX) > 0.2) continue;
          const gap = car.dir * (other.z - car.z) - (car.length + other.length) / 2;
          if (gap > -2) consider(gap, other.speed);
        }
        if (context) {
          // 露營車轉彎／斜切車道時依車身姿態算實際佔據範圍，
          // 交通車提早煞停避讓，不穿過車角（Mo 2026-12-23）。
          const vy = context.vanYaw ?? 0;
          const vanHalfX = Math.abs(Math.sin(vy)) * 2.85 + Math.abs(Math.cos(vy)) * 1.05;
          const vanHalfZ = Math.abs(Math.cos(vy)) * 2.85 + Math.abs(Math.sin(vy)) * 1.05;
          if (Math.abs(context.vanX - car.laneX) < car.width / 2 + vanHalfX + 0.3) {
            const gap = car.dir * (context.vanZ - car.z) - (car.length / 2 + vanHalfZ);
            if (gap > -3) consider(gap, Math.max(0, car.dir * context.vanVelZ));
          }
          if (context.personActive && Math.abs(context.personX - car.laneX) < car.width / 2 + 0.55) {
            const gap = car.dir * (context.personZ - car.z) - (car.length / 2 + 0.5);
            if (gap > -2) consider(gap, 0);
          }
        }
        return target;
      });
      this.traffic.forEach((car, i) => {
        const target = targets[i];
        car.braking = target < car.speed - 0.25;
        if (car.speed < target) car.speed = Math.min(target, car.speed + 2.3 * h);
        else car.speed = Math.max(target, car.speed - 8.5 * h);
        let nextZ = car.z + car.dir * car.speed * h;
        // 硬性防穿透：跟車／玩家／行人前方保留最小間隙，煞停不重疊。
        const clampAhead = (obstacleZ: number, half: number, leaderSpeed: number) => {
          const gap = car.dir * (obstacleZ - nextZ) - (car.length / 2 + half);
          if (gap < 3.4 && car.dir * (obstacleZ - car.z) > -1) {
            const maxNext = obstacleZ - car.dir * (car.length / 2 + half + 3.4);
            // 只限制前進，絕不把已煞停的車往後推（玩家迎面駛來時由玩家車碰撞停下）。
            nextZ = car.dir * (maxNext - car.z) > 0 ? maxNext : car.z;
            car.speed = Math.min(car.speed, Math.max(0, leaderSpeed));
            car.braking = true;
          }
        };
        for (const other of this.traffic) {
          if (other !== car && other.dir === car.dir && Math.abs(other.laneX - car.laneX) < 0.2) {
            clampAhead(other.z, other.length / 2, other.speed);
          }
        }
        if (context) {
          const vy = context.vanYaw ?? 0;
          const vanHalfX = Math.abs(Math.sin(vy)) * 2.85 + Math.abs(Math.cos(vy)) * 1.05;
          const vanHalfZ = Math.abs(Math.cos(vy)) * 2.85 + Math.abs(Math.sin(vy)) * 1.05;
          if (Math.abs(context.vanX - car.laneX) < car.width / 2 + vanHalfX + 0.3) {
            clampAhead(context.vanZ, vanHalfZ, Math.max(0, car.dir * context.vanVelZ));
          }
        }
        if (context?.personActive && Math.abs(context.personX - car.laneX) < car.width / 2 + 0.55) {
          clampAhead(context.personZ, 0.5, 0);
        }
        car.z = nextZ;
        car.wheelAngle -= (car.dir * car.speed * h) / 0.35;
        // 路段兩端重生前檢查淨空，不瞬移到別車／玩家身上。
        if (car.z < -1452 || car.z > -84) {
          const spawnZ = car.dir < 0 ? -84 : -1452;
          const clear = this.traffic.every((other) => other === car || other.dir !== car.dir || Math.abs(other.z - spawnZ) > 38)
            && (!context || (Math.hypot(context.vanX - car.laneX, context.vanZ - spawnZ) > 34 && (!context.personActive || Math.hypot(context.personX - car.laneX, context.personZ - spawnZ) > 34)));
          if (clear) {
            car.z = spawnZ;
            car.speed = Math.min(car.cruise, 8);
          } else {
            car.z = car.dir < 0 ? -1452 : -84;
            car.speed = 0;
            car.braking = true;
          }
        }
      });
    }
    this.trafficMinGap = 999;
    for (const car of this.traffic) {
      for (const other of this.traffic) {
        if (other === car || other.dir !== car.dir) continue;
        const gap = car.dir * (other.z - car.z) - (car.length + other.length) / 2;
        if (gap > -10) this.trafficMinGap = Math.min(this.trafficMinGap, gap);
      }
    }
    this.updateTrafficVisuals();
  }

  /** 除錯／驗證用：活動數量與船位。 */
  getInfo(): { obstacles: number; surfers: number; sailboats: number; shipX: number; ferryX: number; highwayPeople: number; highwaySurfers: number; highwayShips: number[]; walkers: number; traffic: number; trafficMinGap: number; trafficBraking: number; trafficPositions: { x: number; z: number; dir: number; speed: number }[]; surferPositions: { x: number; z: number; axis: string; dir: number; speed: number }[]; plane: { active: boolean; x: number; y: number; z: number; takeoff: boolean; flightNo: number; nextInSec: number; gearDown: boolean } } {
    return {
      obstacles: this.obstacles.length, surfers: this.surfers.length,
      sailboats: this.sailboats.length,
      shipX: Math.round(this.ship.position.x), ferryX: Math.round(this.ferry.position.x),
      highwayPeople: this.highwayPeople, highwaySurfers: this.highwaySurfers, walkers: this.walkers.length, traffic: this.traffic.length,
      highwayShips: this.highwayShips.map((s) => Math.round(s.z)),
      trafficMinGap: Number(this.trafficMinGap.toFixed(2)),
      trafficBraking: this.traffic.filter((c) => c.braking).length,
      trafficPositions: this.traffic.map((c) => ({ x: c.laneX, z: Number(c.z.toFixed(1)), dir: c.dir, speed: Number(c.speed.toFixed(1)) })),
      surferPositions: this.surfers.map((s) => ({ x: Number(s.x.toFixed(1)), z: Number(s.z.toFixed(1)), axis: s.axis, dir: s.dir, speed: Number(s.speed.toFixed(2)) })),
      plane: {
        active: this.flight.active,
        x: Number(this.plane.position.x.toFixed(1)),
        y: Number(this.plane.position.y.toFixed(1)),
        z: Number(this.plane.position.z.toFixed(1)),
        takeoff: this.flight.takeoff, flightNo: this.flight.no,
        nextInSec: Number(Math.max(0, this.flight.nextIn).toFixed(1)),
        gearDown: this.planeGear.visible,
      },
    };
  }

  update(dt: number, elapsed: number, context?: {
    vanX: number; vanZ: number; vanVelZ: number; vanYaw?: number;
    personX: number; personZ: number; personActive: boolean;
  }): void {
    this.elapsed = elapsed;
    this.updateFlight(dt, elapsed, context);
    // 大輪船向東緩行、渡輪向西，超出視野範圍繞回
    this.ship.position.x += dt * 2.1;
    if (this.ship.position.x > 215) this.ship.position.x = -215;
    this.ship.position.y = Math.sin(elapsed * 0.32) * 0.14;
    this.ship.rotation.z = Math.sin(elapsed * 0.24) * 0.006;
    this.ferry.position.x -= dt * 3.0;
    if (this.ferry.position.x < -190) this.ferry.position.x = 190;
    this.ferry.position.y = Math.sin(elapsed * 0.45 + 2) * 0.12;
    this.ferry.rotation.z = Math.sin(elapsed * 0.36) * 0.01;

    for (const b of this.sailboats) {
      if (b.axis === 'x') {
        b.x += dt * b.speed;
        if (b.x > 118) b.x = -118;
        if (b.x < -118) b.x = 118;
        b.g.position.set(b.x, b.baseY + Math.sin(elapsed * 0.9 + b.phase) * 0.13, b.z + Math.sin(elapsed * 0.16 + b.phase) * 1.6);
        b.g.rotation.y = b.speed > 0 ? 0 : Math.PI;
        b.g.rotation.x = Math.sin(elapsed * 0.8 + b.phase) * 0.055; // 迎風傾斜搖晃
        b.g.rotation.z = Math.sin(elapsed * 0.62 + b.phase) * 0.03;
      } else {
        // 公路東側：沿 Z 航行，船頭（local +X）對準行進方向；
        // 在各自海段來回，避隧道／全家智慧場／7-Eleven 店前水域。
        b.z += dt * b.speed;
        const inTunnel = b.z < -415 && b.z > -545;
        const inLot = b.z < -645 && b.z > -692;
        const inStore = b.z < -1052 && b.z > -1108;
        if (inTunnel || inLot || inStore || b.z > -82 || b.z < -1452) {
          b.speed = -b.speed;
          b.z += dt * b.speed * 2;
        }
        b.g.position.set(
          b.x + Math.sin(elapsed * 0.16 + b.phase) * 1.6,
          b.baseY + Math.sin(elapsed * 0.9 + b.phase) * 0.13,
          b.z,
        );
        b.g.rotation.y = b.speed > 0 ? -Math.PI / 2 : Math.PI / 2;
        b.g.rotation.x = Math.sin(elapsed * 0.62 + b.phase) * 0.03;
        b.g.rotation.z = Math.sin(elapsed * 0.8 + b.phase) * 0.055;
      }
    }
    for (const s of this.highwayShips) {
      s.z += dt * s.speed;
      if (s.z < -1520) s.z = -40;
      if (s.z > -40) s.z = -1520;
      s.g.position.set(s.x, 1.65 + Math.sin(elapsed * 0.35 + s.phase) * 0.13, s.z);
      s.g.rotation.y = s.speed > 0 ? -Math.PI / 2 : Math.PI / 2;
      s.g.rotation.x = Math.sin(elapsed * 0.28 + s.phase) * 0.006;
    }

    // 衝浪者沿浪面滑行：身體側向岸邊、前後腳沿板長分開、雙膝彎曲、
    // 軀幹扭向行進方向、雙臂一前一後平衡；板邊泡沫、浪面與 V 形
    // 尾跡一起動，才讀得出真的站在浪上衝，而不是直立站在水面。
    const [head, hair, torso, hips, armL, armR, legL, legR, hat] = this.batches;
    this.surfers.forEach((s, i) => {
      if (s.axis === 'x') {
        s.x += dt * s.speed * s.dir;
        if (s.x > s.range[1]) s.dir = -1;
        if (s.x < s.range[0]) s.dir = 1;
        if (s.x > 4 && s.x < 56) s.dir = s.x < 30 ? -1 : 1; // 不滑進停車場前水域中央動線
      } else {
        s.z += dt * s.speed * s.dir;
        if (s.z > s.range[1]) s.dir = -1;
        if (s.z < s.range[0]) s.dir = 1;
      }
      const wavePhase = elapsed * 2.15 + s.phase;
      const bob = s.baseY + 0.03 + Math.sin(wavePhase) * 0.075;
      const boardYaw = s.axis === 'x'
        ? (s.dir > 0 ? Math.PI / 2 : -Math.PI / 2)
        : (s.dir > 0 ? 0 : Math.PI);
      // 身體永遠側向岸邊（黃金海岸朝 -Z、公路東岸朝 -X），
      // 不再面朝行進方向像在板上走路。
      const bodyYaw = s.axis === 'x' ? Math.PI : -Math.PI / 2;
      // 人物局部 +X 沿板長；frontSign 指出哪一側是行進方向的前腳。
      const frontSign = s.axis === 'x' ? -s.dir : s.dir;
      const shoreSide = s.axis === 'x' ? s.dir : -s.dir; // 板座標中岸邊那一側
      const idx = this.surferPartStart + i;
      const balance = Math.sin(elapsed * 1.85 + s.phase);
      const crouch = 0.035 + Math.sin(wavePhase + 0.7) * 0.035;
      const swayZ = balance * 0.045;
      const mx = (x: number): number => x * frontSign;
      const pt = (x: number, y: number, z: number): Vec3Tuple => [mx(x), y, z + swayZ];
      // 前後腳平貼板面、腳尖朝岸；膝蓋向前彎，髖部壓低。
      const frontAnkle = pt(0.38, 0.13, 0.0);
      const backAnkle = pt(-0.38, 0.13, -0.02);
      const frontKnee = pt(0.43, 0.5 - crouch * 0.4, 0.24);
      const backKnee = pt(-0.4, 0.48 - crouch * 0.4, 0.2);
      const frontHip = pt(0.15, 0.82 - crouch, -0.03);
      const backHip = pt(-0.15, 0.8 - crouch, -0.05);
      legL.set(idx, limbMatrix(s.x, bob, s.z, bodyYaw, frontHip, frontKnee, 0.082));
      legR.set(idx, limbMatrix(s.x, bob, s.z, bodyYaw, backHip, backKnee, 0.082));
      this.surferShinL.set(i, limbMatrix(s.x, bob, s.z, bodyYaw, frontKnee, frontAnkle, 0.064));
      this.surferShinR.set(i, limbMatrix(s.x, bob, s.z, bodyYaw, backKnee, backAnkle, 0.064));
      this.surferFeet.set(i * 2, partMatrix(s.x, bob, s.z, bodyYaw,
        frontAnkle[0], 0.1, frontAnkle[2] + 0.08, 0, 0, 0, 0.13, 0.055, 0.3));
      this.surferFeet.set(i * 2 + 1, partMatrix(s.x, bob, s.z, bodyYaw,
        backAnkle[0], 0.1, backAnkle[2] + 0.08, 0, 0, 0, 0.13, 0.055, 0.3));
      hips.set(idx, partMatrix(s.x, bob, s.z, bodyYaw,
        0, 0.83 - crouch, -0.04 + swayZ, 0.16, 0, Math.PI / 2, 0.29, 0.19, 0.29));
      // 軀幹前傾並扭向行進方向；頭看前方浪線，不低頭看板。
      const pelvis = pt(0, 0.86 - crouch, -0.02);
      const chest = pt(0.1, 1.3 - crouch, 0.16);
      torso.set(idx, limbMatrix(s.x, bob, s.z, bodyYaw, pelvis, chest, 0.165));
      head.set(idx, partMatrix(s.x, bob, s.z, bodyYaw,
        mx(0.14), 1.58 - crouch, 0.2 + swayZ, 0.08, mx(-0.32), balance * 0.05,
        0.24, 0.28, 0.25));
      hair.set(idx, partMatrix(s.x, bob, s.z, bodyYaw,
        mx(0.13), 1.66 - crouch, 0.15 + swayZ, 0.32, mx(-0.32), balance * 0.05,
        0.27, 0.2, 0.28));
      hat.set(idx, partMatrix(s.x, bob - 5, s.z, bodyYaw, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001));
      // 前臂伸向行進方向壓低、後臂向後上方平衡，肘部都彎曲，
      // 隨浪上下微調，不再是兩根水平直棍。
      const leadShoulder = pt(0.24, 1.32 - crouch, 0.18);
      const leadElbow = pt(0.58, 1.2 - crouch + balance * 0.05, 0.34);
      const leadHand = pt(0.86, 1.04 - crouch + balance * 0.09, 0.24);
      const trailShoulder = pt(-0.18, 1.3 - crouch, 0.08);
      const trailElbow = pt(-0.56, 1.4 - crouch - balance * 0.05, -0.1);
      const trailHand = pt(-0.84, 1.3 - crouch - balance * 0.09, -0.02);
      armL.set(idx, limbMatrix(s.x, bob, s.z, bodyYaw, leadShoulder, leadElbow, 0.058));
      armR.set(idx, limbMatrix(s.x, bob, s.z, bodyYaw, trailShoulder, trailElbow, 0.058));
      this.surferForearmL.set(i, limbMatrix(s.x, bob, s.z, bodyYaw, leadElbow, leadHand, 0.048));
      this.surferForearmR.set(i, limbMatrix(s.x, bob, s.z, bodyYaw, trailElbow, trailHand, 0.048));
      this.surferHands.set(i * 2, partMatrix(s.x, bob, s.z, bodyYaw,
        leadHand[0], leadHand[1], leadHand[2], 0, 0, 0, 0.11, 0.09, 0.13));
      this.surferHands.set(i * 2 + 1, partMatrix(s.x, bob, s.z, bodyYaw,
        trailHand[0], trailHand[1], trailHand[2], 0, 0, 0, 0.11, 0.09, 0.13));
      // 板身沿行進方向傾斜切浪，中央白條讓板長與方向一眼可讀。
      const boardPitch = Math.sin(wavePhase) * 0.075;
      const boardRoll = shoreSide * (0.13 + balance * 0.045);
      this.boardBatch.set(i * 2, partMatrix(s.x, bob + 0.015, s.z, boardYaw,
        0, 0, 0, boardPitch, 0, boardRoll, 0.68, 0.13, 2.68));
      this.boardBatch.set(i * 2 + 1, partMatrix(s.x, bob + 0.085, s.z, boardYaw,
        0, 0, 0, boardPitch, 0, boardRoll, 0.18, 0.045, 2.36));
      // 海側半透明浪面托住板身；浪唇泡沫沿板長捲起。
      this.surferWave.set(i, partMatrix(s.x, bob - 0.02, s.z, boardYaw,
        -shoreSide * 0.95, 0.1, -0.25, 0, 0, shoreSide * 0.46,
        0.52, 0.42, 3.7));
      const foam = (slot: number, lx: number, ly: number, lz: number,
        sx: number, sy: number, sz: number, rz = 0): void => {
        this.surferFoam.set(i * 10 + slot, partMatrix(
          s.x, bob - 0.055, s.z, boardYaw, lx, ly, lz, 0, 0, rz, sx, sy, sz,
        ));
      };
      // 浪唇＋板邊切水泡沫
      foam(0, -shoreSide * 0.36, 0.34 + Math.sin(wavePhase + 1.2) * 0.035, -0.2, 0.18, 0.11, 3.05);
      foam(1, shoreSide * 0.34, 0.025, 0.42, 0.15, 0.045, 1.05);
      foam(2, -shoreSide * 0.34, 0.035, -0.55, 0.16, 0.05, 1.15);
      // V 形尾跡向板尾後方擴散，長度隨速度感拉開。
      foam(3, 0.24, 0.005, -1.55, 0.24, 0.035, 1.15, 0.24);
      foam(4, -0.24, 0.005, -1.55, 0.24, 0.035, 1.15, -0.24);
      foam(5, 0.46, 0.0, -2.55, 0.3, 0.03, 1.3, 0.3);
      foam(6, -0.46, 0.0, -2.55, 0.3, 0.03, 1.3, -0.3);
      foam(7, 0, 0.008, -2.05, 0.36, 0.035, 1.55);
      // 板尾濺起的水花，兩側交替跳動。
      const spray = 0.16 + Math.max(0, Math.sin(wavePhase * 1.7)) * 0.14;
      foam(8, 0.3, spray, -1.18, 0.2, 0.2, 0.2);
      foam(9, -0.3, 0.3 - spray * 0.55, -1.28, 0.16, 0.16, 0.16);
    });
    // 行人散步：沿沙灘／路邊來回，腿臂擺動
    this.walkers.forEach((w, i) => {
      w.z += dt * w.speed * w.dir;
      if (w.z > w.range[1]) w.dir = -1;
      if (w.z < w.range[0]) w.dir = 1;
      const idx = this.walkerPartStart + i;
      const yaw = w.dir > 0 ? 0 : Math.PI;
      const swing = Math.sin(elapsed * 5.2 + w.phase) * 0.5;
      const bobY = w.y + Math.abs(Math.sin(elapsed * 5.2 + w.phase)) * 0.035;
      const sc = w.scale;
      const put = (batch: PartBatch, lx: number, ly: number, lz: number,
        rx: number, rz: number, r: number, len: number) => {
        batch.set(idx, partMatrix(w.x, bobY, w.z, yaw, lx * sc, ly * sc, lz * sc, rx, 0, rz, r * 2 * sc, (len / 2) * sc, r * 2 * sc));
      };
      put(legL, -0.11, 0.42, 0, swing, 0.03, 0.075, 0.78);
      put(legR, 0.11, 0.42, 0, -swing, -0.03, 0.075, 0.78);
      put(hips, 0, 0.86, 0, 0, Math.PI / 2, 0.14, 0.34);
      put(torso, 0, 1.18, 0, 0.05, 0, 0.155, 0.55);
      put(armL, -0.27, 1.12, 0, -swing * 0.8, 0.22, 0.055, 0.58);
      put(armR, 0.27, 1.12, 0, swing * 0.8, -0.22, 0.055, 0.58);
      head.set(idx, partMatrix(w.x, bobY, w.z, yaw, 0, 1.58 * sc, 0.01, 0, 0, 0, 0.24 * sc, 0.28 * sc, 0.25 * sc));
      hair.set(idx, partMatrix(w.x, bobY, w.z, yaw, 0, 1.66 * sc, -0.025, 0.25, 0, 0, 0.26 * sc, 0.2 * sc, 0.27 * sc));
      if (w.hat) hat.set(idx, partMatrix(w.x, bobY, w.z, yaw, 0, 1.72 * sc, 0.01, 0.08, 0, 0, 0.52 * sc, 0.3 * sc, 0.52 * sc));
      else hat.set(idx, partMatrix(w.x, bobY - 5, w.z, yaw, 0, 0, 0, 0, 0, 0, 0.001, 0.001, 0.001));
    });
    this.updateTraffic(dt, context);
    for (const b of [head, hair, torso, hips, armL, armR, legL, legR, hat, this.boardBatch,
      this.surferForearmL, this.surferForearmR, this.surferShinL, this.surferShinR,
      this.surferFeet, this.surferHands, this.surferFoam, this.surferWave]) b.flush();
  }
}
