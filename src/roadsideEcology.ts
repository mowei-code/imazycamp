import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Obstacle } from './types';
import { getRoadCenterZ, getShoreZ, getTerrainHeight } from './terrain';
import { applyWindSway } from './vegetation';

// 墾丁熱帶海岸風格（Mo）：椰子樹沿公路東側沙灘邊與西側路邊、
// 金色水岸沙灘邊，碧海白沙＋遊客車流渡假感。椰子樹 instanced
// （樹幹／葉片／椰子三個批次），葉片隨風微飄，效能友善。
//
// 公路東側海景段（家→全家延伸全程）兩旁生態植栽帶（2026-12-21 Mo）：
// 東側護欄外沙灘邊（x212.5..215.5）與西側路肩外草地（x196..199.5）
// 灌木／花叢／草叢／蕨類 instanced 隨風微飄，駕駛兩側都看得到綠意；
// 避開隧道、全家／咖啡店面與停車區、7-Eleven 店面、全家智慧場
// 閘門車道、7-Eleven 智慧場閘門、家門口車道與路牌，不擋路不擋視線。
// 低矮植栽（s<=0.95）不加碰撞，不影響自動駕駛／停車動線。
//
// 營地海岸公路兩旁可停下走走的觀景生態區（2026-12-21 Mo）：
// 路邊停車灣（不佔車道）＋碎石觀景坪＋木棧步道＋長椅＋解說牌＋
// 灌木／花叢／草叢／小樹生態植栽，全部 instanced 共享材質、
// 隨風微飄。觀景坪與步道可步行（無碰撞），只有長椅／牌／灌木
// 本體有小碰撞；不擋海岸公路、停車場與營地動線。


// 細緻植栽幾何（2026-12-22 Mo）：彎垂葉片／多葉草叢／蕨葉，
// 取代單一圓錐，全部 instanced 共用幾何、無新貼圖。
function frondGeometry(len = 3.1, width = 0.55): THREE.BufferGeometry {
  const seg = 7;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const y = t * len;
    const droop = -Math.pow(t, 2.1) * len * 0.34;
    const w = width * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.62) * (1 - t * 0.72);
    pos.push(-w, y, droop, 0, y, droop + 0.07, w, y, droop);
    if (i < seg) {
      const a = i * 3;
      idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
function grassGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const blade = new THREE.ConeGeometry(0.035, 0.62, 4);
    blade.translate(0, 0.31, 0);
    blade.rotateZ(0.28 + (i % 3) * 0.13);
    blade.rotateY(a);
    blade.translate(Math.cos(a) * 0.07, 0, Math.sin(a) * 0.07);
    parts.push(blade);
  }
  return mergeGeometries(parts)!;
}
function fernGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const leaf = frondGeometry(0.72, 0.16);
    leaf.rotateZ(0.85);
    leaf.rotateY((i / 8) * Math.PI * 2);
    parts.push(leaf);
  }
  return mergeGeometries(parts)!;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function signTexture(title: string, sub: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 288;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#5d4630'; ctx.fillRect(0, 0, 512, 288);
  ctx.strokeStyle = '#efe6d0'; ctx.lineWidth = 10; ctx.strokeRect(14, 14, 484, 260);
  ctx.fillStyle = '#fdf6e3'; ctx.textAlign = 'center';
  ctx.font = 'bold 64px sans-serif';
  ctx.fillText(title, 256, 118);
  ctx.font = '38px sans-serif';
  ctx.fillStyle = '#e8dcc0';
  ctx.fillText(sub, 256, 196);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface ViewpointDef { x: number; side: 1 | -1; name: string; sub: string }

// side +1 = 路南（海側），-1 = 路北（山側往海看）
export const COASTAL_VIEWPOINTS: ViewpointDef[] = [
  { x: -68, side: 1, name: '海岸觀景點', sub: '風帆・衝浪・遠洋輪船' },
  { x: -38, side: -1, name: '生態步道', sub: '灌木花草・請勿採摘' },
  { x: 58, side: 1, name: '沙灘步道', sub: '沿步道下沙灘戲水' },
  { x: 84, side: -1, name: '海景平台', sub: '停車休息・眺望海平面' },
];

export class RoadsideEcologySystem {
  public group = new THREE.Group();
  private obstacles: Obstacle[] = [];
  private viewpointCount = 0;
  private highwayPlantings = 0;
  private palmCount = 0;

  constructor(scene: THREE.Scene) {
    const rng = mulberry32(20261222);
    const std = (c: string, rough = 0.88) => new THREE.MeshStandardMaterial({
      color: c, roughness: rough, metalness: 0.02, emissive: c, emissiveIntensity: 0.05,
    });
    const gravelMat = std('#c9b48c', 0.96);
    const woodMat = std('#8a6544', 0.9);
    const woodDark = std('#5d4630', 0.9);
    const stoneMat = std('#9aa0a4', 0.92);

    // instanced 植栽收集器
    const shrubPts: { x: number; y: number; z: number; s: number; c: string }[] = [];
    const flowerPts: { x: number; y: number; z: number; s: number; c: string }[] = [];
    const grassPts: { x: number; y: number; z: number; s: number; c: string }[] = [];
    const fernPts: { x: number; y: number; z: number; s: number; c: string }[] = [];
    const SHRUB = ['#3e7d4e', '#4d8f5a', '#356b45', '#5d9c66', '#2f6b4f'];
    const FLOWER = ['#e8a0b4', '#f5d76e', '#b9a7e6', '#f2e6c8', '#ef6aa5', '#d98a5f'];
    const GRASS = ['#5d9c4a', '#4d8a3e', '#6fae55', '#87b86a'];

    const addPlanting = (cx: number, cz: number, radius: number, density: number) => {
      for (let i = 0; i < density; i++) {
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * radius;
        const x = cx + Math.cos(a) * r;
        const z = cz + Math.sin(a) * r * 0.72;
        if (Math.abs(z - getRoadCenterZ(x)) < 5.4) continue; // 不進車道
        // 不擋觀景坪心、步道走廊與面海視線
        let blocked = false;
        for (const vp of COASTAL_VIEWPOINTS) {
          const padZ = getRoadCenterZ(vp.x) + vp.side * 8.6;
          if (Math.hypot(x - vp.x, z - padZ) < 5.6) blocked = true;
          if (Math.abs(x - (vp.x + 2.6)) < 1.6 && Math.abs(z - getRoadCenterZ(x)) < 15) blocked = true;
        }
        if (blocked) continue;
        if (z > getShoreZ(x) - 2.5) continue; // 不進水線
        const y = getTerrainHeight(x, z);
        const kind = rng();
        if (kind < 0.34) shrubPts.push({ x, y, z, s: 0.42 + rng() * 0.5, c: SHRUB[Math.floor(rng() * SHRUB.length)] });
        else if (kind < 0.62) flowerPts.push({ x, y, z, s: 0.8 + rng() * 0.7, c: FLOWER[Math.floor(rng() * FLOWER.length)] });
        else if (kind < 0.85) grassPts.push({ x, y, z, s: 0.9 + rng() * 1.1, c: GRASS[Math.floor(rng() * GRASS.length)] });
        else fernPts.push({ x, y, z, s: 0.8 + rng() * 0.8, c: SHRUB[Math.floor(rng() * SHRUB.length)] });
      }
    };

    for (const vp of COASTAL_VIEWPOINTS) {
      const roadZ = getRoadCenterZ(vp.x);
      const padZ = roadZ + vp.side * 8.6;
      const padY = getTerrainHeight(vp.x, padZ);
      this.viewpointCount++;

      // 停車灣：路肩外碎石帶（車可停、不佔車道），與路面同高貼齊
      const layby = new THREE.Mesh(new THREE.BoxGeometry(13, 0.12, 3.4), gravelMat);
      layby.position.set(vp.x, getTerrainHeight(vp.x, roadZ + vp.side * 5.6) + 0.03, roadZ + vp.side * 5.6);
      layby.receiveShadow = true;
      this.group.add(layby);
      // 觀景碎石坪（可步行）
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.9, 0.14, 24), gravelMat);
      pad.scale.set(1.35, 1, 0.82);
      pad.position.set(vp.x, padY + 0.04, padZ);
      pad.receiveShadow = true;
      this.group.add(pad);
      // 木棧步道：停車灣 → 觀景坪（南側再延伸往沙灘）
      const pathLen = vp.side > 0 ? 13 : 6.5;
      // 分段貼地形：往沙灘地勢下降，整條固定高度會懸空
      const segCount = Math.floor(pathLen / 0.85);
      for (let i = 0; i < segCount; i++) {
        const segZ = roadZ + vp.side * (5.2 + i * 0.85);
        const segY = getTerrainHeight(vp.x + 2.6, segZ);
        const seg = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.1, 0.88), i % 2 ? woodMat : woodDark);
        seg.position.set(vp.x + 2.6, segY + 0.07, segZ);
        seg.receiveShadow = true;
        this.group.add(seg);
      }
      // 長椅（面海）＋解說牌＋踏石
      const bench = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.1, 0.55), woodMat);
      seat.position.y = 0.48; seat.castShadow = true; bench.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.5, 0.09), woodMat);
      back.position.set(0, 0.82, -0.3); back.rotation.x = -0.16; bench.add(back);
      for (const lx of [-0.9, 0.9]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.48, 0.5), woodDark);
        leg.position.set(lx, 0.24, 0); bench.add(leg);
      }
      bench.position.set(vp.x - 1.6, padY + 0.1, padZ + (vp.side > 0 ? 1.2 : 0.6));
      this.group.add(bench);
      this.obstacles.push({ x: vp.x - 1.6, z: bench.position.z, radius: 0.85, label: '觀景長椅' });

      const sign = new THREE.Group();
      // 牌柱分開不穿插（Mo 2026-12-25）：木柱退到牌面後方，
      // 橫支架齊平接牌背與柱面，柱身不穿過解說牌中心。
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.7, 7), woodDark);
      post.position.set(0, 0.85, -0.17); post.castShadow = true; sign.add(post);
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(1.9, 1.05, 0.08),
        new THREE.MeshStandardMaterial({ map: signTexture(vp.name, vp.sub), roughness: 0.85 }),
      );
      board.position.y = 1.55; board.castShadow = true; sign.add(board);
      // 背面同文案牌夾住木柱（雙面夾柱）：兩面字都不被柱擋。
      const backBoard = new THREE.Mesh(
        new THREE.BoxGeometry(1.9, 1.05, 0.08),
        new THREE.MeshStandardMaterial({ map: signTexture(vp.name, vp.sub), roughness: 0.85 }),
      );
      backBoard.position.set(0, 1.55, -0.34);
      backBoard.rotation.y = Math.PI;
      backBoard.castShadow = true;
      sign.add(backBoard);
      sign.position.set(vp.x + 4.3, padY + 0.08, padZ - vp.side * 1.4);
      sign.rotation.y = vp.side > 0 ? Math.PI : 0; // 面向來車／步道
      this.group.add(sign);
      this.obstacles.push({ x: sign.position.x, z: sign.position.z, radius: 0.35, label: '解說牌' });

      // 坪邊踏石與低矮石緣（不擋步行）
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const sx = vp.x + Math.cos(a) * 5.6;
        const sz = padZ + Math.sin(a) * 3.5;
        if (Math.abs(sz - getRoadCenterZ(sx)) < 5.2) continue;
        const stone = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32 + rng() * 0.2, 0), stoneMat);
        stone.scale.y = 0.55;
        stone.position.set(sx, getTerrainHeight(sx, sz) + 0.1, sz);
        stone.castShadow = true;
        this.group.add(stone);
      }
      // 觀景點周邊生態植栽（坪外環帶，不擋坪心與步道）
      addPlanting(vp.x - 7.5, padZ, 4.5, 46);
      addPlanting(vp.x + 7.5, padZ, 4.5, 46);
      addPlanting(vp.x, padZ + vp.side * 5.2, 5.5, 40);
    }

    // 沿海岸公路兩旁零散生態植栽帶（避開停車場 x8..52、營地與路口）
    for (let x = -96; x <= 100; x += 4) {
      if (x > 6 && x < 54) continue;
      if (x > -70 && x < -54) continue; // 山腳路口淨空
      const roadZ = getRoadCenterZ(x);
      for (const side of [-1, 1] as const) {
        if (rng() < 0.42) continue;
        const z = roadZ + side * (6.4 + rng() * 4.5);
        if (z > getShoreZ(x) - 3) continue;
        addPlanting(x + (rng() - 0.5) * 2, z, 2.1, 7);
      }
    }

    // ---------- 公路兩旁生態植栽帶（家→全家延伸全程） ----------
    const highwayExcluded = (side: 1 | -1, z: number): boolean => {
      if (z > -86) return true; // 家門口彎曲車道淨空
      if (z < -415 && z > -545) return true; // 隧道段不植栽
      if (side > 0) {
        if (z < -642 && z > -694) return true; // 全家智慧場＋閘門車道
        if (z < -1058 && z > -1102) return true; // 7-Eleven 店面／停車區
        // 路牌柱 x213.6 淨空
        for (const sz of [-120, -330, -560, -700, -745, -980, -1180, -1360, -1456]) {
          if (Math.abs(z - sz) < 3.2) return true;
        }
      } else {
        if (Math.abs(z + 640) < 21) return true; // 全家店面／停車區
        if (Math.abs(z + 1340) < 21) return true; // 機器人咖啡
        if (z < -1094 && z > -1122) return true; // 7-Eleven 智慧場閘門
      }
      return false;
    };
    let highwayPlantings = 0;
    const palmSpots: { x: number; y: number; z: number; lean: number; s: number }[] = [];
    for (let z = -90; z >= -1446; z -= 6) {
      for (const side of [-1, 1] as const) {
        if (highwayExcluded(side, z)) continue;
        if (rng() < 0.3) continue; // 零散不整排，像自然生長
        const cx = side > 0 ? 213.4 + rng() * 2.6 : 197.2 + rng() * 2.2;
        const cz = z + (rng() - 0.5) * 3;
        const n = 4 + Math.floor(rng() * 3);
        for (let i = 0; i < n; i++) {
          const x = cx + (rng() - 0.5) * 2.2;
          const zz = cz + (rng() - 0.5) * 3.4;
          if (highwayExcluded(side, zz)) continue;
          // 東側沙灘面 y1.98、西側草地 y1.96（journey 平面高度）
          const y = side > 0 ? 1.98 : 1.96;
          // 東側沙灘邊以低灌木／花為主，草錐縮小不像尖刺插沙
          const kind = rng();
          if (kind < 0.36) shrubPts.push({ x, y, z: zz, s: 0.34 + rng() * 0.4, c: SHRUB[Math.floor(rng() * SHRUB.length)] });
          else if (kind < 0.72) flowerPts.push({ x, y, z: zz, s: 0.8 + rng() * 0.7, c: FLOWER[Math.floor(rng() * FLOWER.length)] });
          else if (kind < 0.88) grassPts.push({ x, y, z: zz, s: 0.55 + rng() * 0.6, c: GRASS[Math.floor(rng() * GRASS.length)] });
          else fernPts.push({ x, y, z: zz, s: 0.6 + rng() * 0.55, c: SHRUB[Math.floor(rng() * SHRUB.length)] });
          highwayPlantings++;
        }
      }
    }
    this.highwayPlantings = highwayPlantings;
    // 椰子樹：東側沙灘邊約每 55m、西側路邊約每 75m，避開同植栽排除區
    for (let z = -100; z >= -1440; z -= 55) {
      const zz = z + (rng() - 0.5) * 18;
      if (!highwayExcluded(1, zz)) {
        palmSpots.push({ x: 213.8 + rng() * 1.6, y: 1.98, z: zz, lean: 0.1 + rng() * 0.14, s: 0.9 + rng() * 0.35 });
      }
    }
    for (let z = -130; z >= -1440; z -= 75) {
      const zz = z + (rng() - 0.5) * 20;
      if (!highwayExcluded(-1, zz)) {
        palmSpots.push({ x: 197.6 + rng() * 1.4, y: 1.96, z: zz, lean: -(0.06 + rng() * 0.1), s: 0.9 + rng() * 0.35 });
      }
    }
    // 金色水岸沙灘邊椰子樹（避停車場 x8..52 與海岸路）
    for (const x of [-92, -78, -64, -50, -36, -24, 58, 70, 82, 94]) {
      const z = getShoreZ(x) - 7.5 - rng() * 3;
      if (Math.abs(z - getRoadCenterZ(x)) < 8) continue;
      palmSpots.push({ x: x + (rng() - 0.5) * 4, y: getTerrainHeight(x, z), z, lean: (rng() - 0.5) * 0.16, s: 0.9 + rng() * 0.35 });
    }
    this.palmCount = palmSpots.length;
    {
      const dummyP = new THREE.Object3D();
      const colP = new THREE.Color();
      const trunkMat = std('#8a6a4a', 0.95);
      const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.19, 5.6, 7), trunkMat, palmSpots.length);
      const frondMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, emissive: '#ffffff', emissiveIntensity: 0.05, side: THREE.DoubleSide });
      applyWindSway(frondMat, 1.4, 0.07);
      const frondsPerPalm = 12;
      const frondGeo = frondGeometry(3.15, 0.58);
      const fronds = new THREE.InstancedMesh(frondGeo, frondMat, palmSpots.length * frondsPerPalm);
      const coconuts = new THREE.InstancedMesh(
        new THREE.SphereGeometry(0.14, 7, 6), std('#6b8f3e', 0.8), palmSpots.length * 3);
      const rings = new THREE.InstancedMesh(
        new THREE.TorusGeometry(0.16, 0.028, 5, 10), std('#6f5138', 0.95), palmSpots.length * 6);
      const FROND = ['#2e8b57', '#37a05e', '#2f7d4f', '#45b06a'];
      palmSpots.forEach((palm, i) => {
        const topX = palm.x + Math.sin(palm.lean) * 5.6 * palm.s;
        const topY = palm.y + Math.cos(palm.lean) * 5.6 * palm.s;
        dummyP.position.set(palm.x + (topX - palm.x) / 2, palm.y + (topY - palm.y) / 2, palm.z);
        dummyP.rotation.set(0, rng() * 6.28, -palm.lean);
        dummyP.scale.setScalar(palm.s);
        dummyP.updateMatrix();
        trunk.setMatrixAt(i, dummyP.matrix);
        for (let f = 0; f < frondsPerPalm; f++) {
          const a = (f / frondsPerPalm) * Math.PI * 2 + rng() * 0.4;
          dummyP.position.set(topX, topY, palm.z);
          // 葉片向外垂散：先繞 Z 傾 1.15rad 再繞 Y 分散方向
          dummyP.rotation.set(0, a, 1.18 + rng() * 0.35, 'YXZ');
          dummyP.scale.set(1.15, palm.s * (0.92 + rng() * 0.32), 1);
          dummyP.updateMatrix();
          fronds.setMatrixAt(i * frondsPerPalm + f, dummyP.matrix);
          fronds.setColorAt(i * frondsPerPalm + f, colP.set(FROND[Math.floor(rng() * FROND.length)]));
        }
        for (let c = 0; c < 3; c++) {
          const a = rng() * 6.28;
          dummyP.position.set(topX + Math.cos(a) * 0.24, topY - 0.22, palm.z + Math.sin(a) * 0.24);
          dummyP.rotation.set(0, 0, 0);
          dummyP.scale.setScalar(palm.s);
          dummyP.updateMatrix();
          coconuts.setMatrixAt(i * 3 + c, dummyP.matrix);
        }
        for (let r = 0; r < 6; r++) {
          const t = 0.16 + r * 0.15;
          dummyP.position.set(palm.x + (topX - palm.x) * t, palm.y + (topY - palm.y) * t, palm.z);
          dummyP.rotation.set(Math.PI / 2, 0, -palm.lean);
          dummyP.scale.setScalar(palm.s * (1.12 - t * 0.35));
          dummyP.updateMatrix();
          rings.setMatrixAt(i * 6 + r, dummyP.matrix);
        }
        this.obstacles.push({ x: palm.x, z: palm.z, radius: 0.38, label: '椰子樹' });
      });
      trunk.castShadow = fronds.castShadow = true;
      trunk.receiveShadow = true;
      this.group.add(trunk, fronds, coconuts, rings);
    }

    // ---------- instanced 植栽（隨風微飄） ----------
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const buildBatch = (
      geo: THREE.BufferGeometry, pts: typeof shrubPts,
      yOff: (s: number) => number, scaleFn: (s: number) => [number, number, number],
      windH: number, windAmp: number, rough = 0.88,
    ) => {
      if (!pts.length) return;
      const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: rough, emissive: '#ffffff', emissiveIntensity: 0.05 });
      applyWindSway(mat, windH, windAmp);
      const inst = new THREE.InstancedMesh(geo, mat, pts.length);
      pts.forEach((p, i) => {
        dummy.position.set(p.x, p.y + yOff(p.s), p.z);
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        const [sx, sy, sz] = scaleFn(p.s);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        inst.setColorAt(i, col.set(p.c));
      });
      inst.castShadow = true;
      inst.receiveShadow = true;
      this.group.add(inst);
    };
    // 灌木：壓扁球體叢
    buildBatch(new THREE.IcosahedronGeometry(0.62, 1), shrubPts,
      (s) => 0.34 * s, (s) => [s * 1.25, s * 0.78, s * 1.1], 0.75, 0.035);
    for (const p of shrubPts) if (p.s > 0.95) this.obstacles.push({ x: p.x, z: p.z, radius: 0.55 * p.s, label: '灌木' });
    // 灌木第二層小團，輪廓不規則不像一顆球
    buildBatch(new THREE.IcosahedronGeometry(0.44, 1), shrubPts,
      (s) => 0.62 * s, (s) => [s * 0.95, s * 0.62, s * 0.9], 0.85, 0.04);
    // 花叢：綠莖＋花頭
    {
      const stemGeo = new THREE.CylinderGeometry(0.016, 0.024, 0.42, 5);
      stemGeo.translate(0, 0.21, 0);
      const stemPts = flowerPts.map((p) => ({ ...p, c: '#4d8a3e' }));
      buildBatch(stemGeo, stemPts, () => 0, (s) => [s, s, s], 0.42, 0.04);
    }
    buildBatch(new THREE.IcosahedronGeometry(0.085, 1), flowerPts,
      (s) => 0.44 * s, (s) => [s, s * 0.78, s], 0.5, 0.045, 0.7);
    // 草叢：九片彎葉；蕨類：八片垂葉
    buildBatch(grassGeometry(), grassPts, () => 0, (s) => [s, s, s], 0.62, 0.055);
    const fernMatPts = fernPts;
    buildBatch(fernGeometry(), fernMatPts, () => 0.02, (s) => [s, s, s], 0.55, 0.045);

    scene.add(this.group);
  }

  getObstacles(): Obstacle[] { return this.obstacles; }
  getInfo(): { viewpoints: number; obstacles: number; highwayPlantings: number; palms: number } {
    return { viewpoints: this.viewpointCount, obstacles: this.obstacles.length, highwayPlantings: this.highwayPlantings, palms: this.palmCount };
  }
}
