import * as THREE from 'three';
import type { Obstacle, WeatherType } from './types';
import { attachParkedCar } from './parkedCars';
import { getMountainRoadDistance, getTerrainHeight, isSummitDeck, MOUNTAIN_CAMP, MOUNTAIN_CAMP_BOUNDS, MOUNTAIN_CAMP_HEIGHT, MOUNTAIN_DECK_POLYGON, MOUNTAIN_DIRT_ROAD, MOUNTAIN_OVERLOOK, MOUNTAIN_PARK, MOUNTAIN_PARKING_STALLS, MOUNTAIN_ROAD_LENGTH } from './terrain';

// ---------------------------------------------------------------------------
// Mountain campsite (second scene) — same art style as the beach scene:
// sage / cream / warm-wood palette, the same pine_tree + rock GLBs, the same
// dirt-road texture language. Nothing here introduces a new visual style.
// ---------------------------------------------------------------------------

export const MOUNTAIN_SIGN_BEACH = { x: -71.4, z: -12 }; // 環山公路入口大路標位置（phase2 建模，退到護欄外 5m 不擋路）
export const MOUNTAIN_SIGN = { x: -35.2, z: -79.2 }; // 營地入口歡迎牌（退到泥土路東側，不擋出口視線）
export const MOUNTAIN_WASHROOM = { x: -56.4, z: -71 }; // 西側草地北緣（西北斜切退出下層車道後移入平台內）
export const MOUNTAIN_WATER_TAP = { x: -54.2, z: -73.8 }; // 單格停車灣西側、斜切邊內，退離掃掠範圍
export const MOUNTAIN_POWER_POST = { x: -51.8, z: -77.8 }; // 北側設施帶，不擋單格進出

export type MountainTargetKind =
  | 'sign_beach'
  | 'sign_mountain'
  | 'washroom'
  | 'water'
  | 'power'
  | 'overlook';

export interface MountainTarget {
  kind: MountainTargetKind;
  label: string;
  x: number;
  z: number;
}

// Original palette, reused from the beach scene / van
const SAGE = '#5d8f73';
const SAGE_DARK = '#476f58';
const CREAM = '#efe6d0';
const WOOD = '#7a5a38';
const WOOD_DARK = '#5d4126';
const SLATE = '#2e3a3f';
const METAL = '#b9c0c7';

function std(color: string, roughness = 0.85, metalness = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function makeSignTexture(lines: string[]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 288;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = WOOD;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = CREAM;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, c.width - 28, c.height - 28);
  ctx.fillStyle = '#fdf6e3';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 64px sans-serif';
  lines.forEach((line, i) => {
    ctx.fillText(line, c.width / 2, 84 + i * 78);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePanelTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0e1720';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#3c5a6e';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, c.width - 16, c.height - 16);
  ctx.fillStyle = '#f4c26b';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('🔌 電源樁', c.width / 2, 62);
  ctx.fillStyle = '#c8f5db';
  ctx.font = '26px sans-serif';
  ctx.fillText('營地供電 240W', c.width / 2, 118);
  ctx.fillStyle = '#8ea4ba';
  ctx.font = '22px sans-serif';
  ctx.fillText('靠近點按鈕接上 / 拔下', c.width / 2, 158);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCloudTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const blob = (x: number, y: number, r: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.85)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  blob(80, 78, 52);
  blob(130, 62, 58);
  blob(180, 80, 46);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface MountainModels {
  pineTree: THREE.Group;
  rock: THREE.Group;
}

export class MountainSystem {
  public group = new THREE.Group();
  private clouds: THREE.Sprite[] = [];
  private cloudBaseOpacity = 0.12;
  private powerLedMat: THREE.MeshStandardMaterial;
  private waterStream: THREE.Mesh;
  private waterBurst = 0;

  constructor(scene: THREE.Scene, models: MountainModels) {
    const g = this.group;

    const add = (mesh: THREE.Mesh, x: number, z: number, yOff = 0) => {
      mesh.position.set(x, getTerrainHeight(x, z) + yOff, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };

    // --- Wooden signposts (same warm wood + cream paint as the camp gear) ---
    const makeSignpost = (x: number, z: number, yaw: number, lines: string[], scale = 1) => {
      // 牌柱分開不穿插（Mo 2026-12-25 山頂停車說明牌木頭穿插）：
      // 木柱退到牌面後方 0.19m，兩支橫支架齊平接牌背與柱面，
      // 柱身不再穿過牌面中心。
      const nx = Math.sin(yaw), nz = Math.cos(yaw);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 2.4, 8), std(WOOD_DARK, 0.9));
      post.position.set(x - nx * 0.19, getTerrainHeight(x, z) + 1.1, z - nz * 0.19);
      post.castShadow = true;
      post.receiveShadow = true;
      g.add(post);
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(2.2 * scale, 1.25 * scale, 0.1),
        new THREE.MeshStandardMaterial({ map: makeSignTexture(lines), roughness: 0.85 })
      );
      board.position.set(x, getTerrainHeight(x, z) + 2.15, z);
      board.rotation.y = yaw;
      board.castShadow = true;
      g.add(board);
      // 背面同文案牌夾住木柱（雙面夾柱）：柱在兩牌之間，
      // 兩面字都不被柱擋、柱不穿任何一面。
      const backBoard = new THREE.Mesh(
        new THREE.BoxGeometry(2.2 * scale, 1.25 * scale, 0.1),
        new THREE.MeshStandardMaterial({ map: makeSignTexture(lines), roughness: 0.85 })
      );
      backBoard.position.set(x - nx * 0.38, getTerrainHeight(x, z) + 2.15, z - nz * 0.38);
      backBoard.rotation.y = yaw + Math.PI;
      backBoard.castShadow = true;
      g.add(backBoard);
      // Small roof cap so the sign reads as a trail marker, not a billboard
      const cap = new THREE.Mesh(new THREE.BoxGeometry(2.4 * scale, 0.08, 0.58), std(SLATE, 0.7, 0.3));
      cap.position.set(x - nx * 0.19, getTerrainHeight(x, z) + 2.15 + 0.7 * scale, z - nz * 0.19);
      cap.rotation.y = yaw;
      cap.castShadow = true;
      g.add(cap);
    };
    // 山腳入口只留 phase2 的環山公路大路標一塊（Mo：接口雜物拿走，
    // 兩塊牌疊在入口擋路）；這裡只立營地歡迎牌，縮小退到路邊。
    makeSignpost(MOUNTAIN_SIGN.x, MOUNTAIN_SIGN.z, Math.PI * 0.75, ['🏕 山頂森林農場', '歡迎來露營'], 0.85);

    // 山路護欄已由 phase2.ts 的雙線道金屬護欄取代（2026-12-14）。

    // --- Overlook deck（擴大後營地東南觀景角，面朝海邊沙灘）---
    const deckY = MOUNTAIN_CAMP_HEIGHT; // 南側架橋觀景棧道面
    const deck = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.35, 4.6), std(WOOD, 0.9));
    deck.position.set(MOUNTAIN_OVERLOOK.x + 0.6, deckY + 0.08, MOUNTAIN_OVERLOOK.z); // 西緣退到平台西緣內，不壓下層車道
    deck.castShadow = true;
    deck.receiveShadow = true;
    g.add(deck);
    const railMat = std(WOOD_DARK, 0.9);
    // 南側＋東側欄杆（看海方向，擋住不掉下去）
    for (const ry of [1.15, 0.65]) {
      const railS = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.09, 0.09), railMat);
      railS.position.set(MOUNTAIN_OVERLOOK.x + 0.6, deckY + ry, MOUNTAIN_OVERLOOK.z + 2.2);
      g.add(railS);
      const railE = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 4.6), railMat);
      railE.position.set(MOUNTAIN_OVERLOOK.x + 6.65, deckY + ry, MOUNTAIN_OVERLOOK.z);
      g.add(railE);
    }
    for (let i = -5.7; i <= 6.4; i += 1.85) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.1, 8), railMat);
      post.position.set(MOUNTAIN_OVERLOOK.x + i, deckY + 0.8, MOUNTAIN_OVERLOOK.z + 2.2);
      g.add(post);
    }
    for (const pz of [-2.2, 0, 2.2]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.1, 8), railMat);
      post.position.set(MOUNTAIN_OVERLOOK.x + 6.65, deckY + 0.8, MOUNTAIN_OVERLOOK.z + pz);
      g.add(post);
    }
    // 觀景台不另立牌（Mo：沿路亂七八糟的東西拿走，只留必要路標）

    // --- Washroom block (sage walls + cream trim + wood door, same palette as the van) ---
    const w = MOUNTAIN_WASHROOM;
    const wy = MOUNTAIN_CAMP_HEIGHT;
    const wash = new THREE.Group();
    const walls = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.6, 2.6), std(CREAM, 0.9));
    walls.position.y = 1.3;
    wash.add(walls);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(3.55, 0.18, 2.75), std(SAGE, 0.85));
    trim.position.y = 2.62;
    wash.add(trim);
    // 雙坡屋頂：屋脊在中央最高、兩側往外下斜（2026-12-30 Mo：
    // 舊符號相反，兩片屋頂變成中央低谷的反屋頂）。
    const roofL = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.12, 1.7), std(WOOD, 0.85));
    roofL.position.set(0, 3.0, -0.72);
    roofL.rotation.x = -0.42;
    wash.add(roofL);
    const roofR = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.12, 1.7), std(WOOD, 0.85));
    roofR.position.set(0, 3.0, 0.72);
    roofR.rotation.x = 0.42;
    wash.add(roofR);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.9, 0.08), std(WOOD_DARK, 0.9));
    door.position.set(0, 0.95, 1.33);
    wash.add(door);
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.7, 0.06), std('#9fc3d8', 0.25, 0.4));
    win.position.set(-0.9, 1.7, 1.32);
    wash.add(win);
    const wSign = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 0.6, 0.06),
      new THREE.MeshStandardMaterial({ map: makeSignTexture(['🚿 盥洗間']), roughness: 0.85 })
    );
    wSign.position.set(0, 2.35, 1.36);
    wash.add(wSign);
    wash.position.set(w.x, wy, w.z);
    wash.rotation.y = Math.PI; // 門朝南向營地
    wash.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    g.add(wash);

    // --- Water tap (wooden post + metal tap + stone basin, stream animates on refill) ---
    const t = MOUNTAIN_WATER_TAP;
    const ty = MOUNTAIN_CAMP_HEIGHT;
    const tapPost = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.5, 0.28), std(WOOD_DARK, 0.9));
    tapPost.position.set(t.x, ty + 0.75, t.z); tapPost.castShadow = true; g.add(tapPost);
    const tapArm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.5, 8), std(METAL, 0.3, 0.8));
    tapArm.rotation.z = Math.PI / 2;
    tapArm.position.set(t.x + 0.22, ty + 1.42, t.z);
    g.add(tapArm);
    const tapSpout = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.3, 8), std(METAL, 0.3, 0.8));
    tapSpout.position.set(t.x + 0.44, ty + 1.3, t.z);
    g.add(tapSpout);
    const basin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.42, 0.4, 12),
      std('#8a8f96', 0.95)
    );
    basin.position.set(t.x + 0.44, ty + 0.2, t.z); basin.castShadow = true; g.add(basin);
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#7ec8e8',
      roughness: 0.15,
      metalness: 0.1,
      transparent: true,
      opacity: 0.85,
    });
    this.waterStream = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.95, 8), waterMat);
    this.waterStream.position.set(t.x + 0.44, ty + 0.85, t.z);
    this.waterStream.visible = false;
    g.add(this.waterStream);

    // --- Power post (dark housing + canvas panel + charge LED, same style as cabin panels) ---
    const p = MOUNTAIN_POWER_POST;
    const py = MOUNTAIN_CAMP_HEIGHT;
    const pPost = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.7, 0.3), std(WOOD_DARK, 0.9));
    pPost.position.set(p.x, py + 0.85, p.z); pPost.castShadow = true; g.add(pPost);
    const pBox = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.22), std('#1b2026', 0.45, 0.5));
    pBox.position.set(p.x, py + 1.35, p.z);
    pBox.rotation.y = Math.PI * 0.1;
    pBox.castShadow = true;
    g.add(pBox);
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(0.78, 0.58),
      new THREE.MeshStandardMaterial({ map: makePanelTexture(), roughness: 0.5 })
    );
    panel.position.set(p.x, py + 1.42, p.z + 0.12);
    panel.rotation.y = Math.PI * 0.1;
    g.add(panel);
    this.powerLedMat = new THREE.MeshStandardMaterial({
      color: '#222222',
      emissive: new THREE.Color('#cc3a2b'),
      emissiveIntensity: 1.4,
      roughness: 0.3,
    });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), this.powerLedMat);
    led.position.set(p.x + 0.32, py + 1.82, p.z + 0.12);
    g.add(led);


    // --- 山頂森林農場完整重整（2026-12-20 Mo）---
    // 架橋平台（多邊形約 975㎡，舊平台兩倍以上）：東側車輛／
    // 充電停車、西側草地帳篷與營火、盥洗設施、北側正式入口、
    // 南側觀景棧道。入口修復：西緣退到 x=-60.6、西北斜切，
    // 平台與橫梁整片退出下層環山公路車道包絡，車不穿平台；
    // 橋墩退離車道中心 5.8m 以上，不再用填土高牆壓住公路。
    {
      const cy = MOUNTAIN_CAMP_HEIGHT;
      const b = MOUNTAIN_CAMP_BOUNDS;
      const roundedRect = (w: number, d: number, r: number) => {
        const sh = new THREE.Shape();
        const x = -w / 2, y = -d / 2;
        sh.moveTo(x + r, y);
        sh.lineTo(x + w - r, y); sh.quadraticCurveTo(x + w, y, x + w, y + r);
        sh.lineTo(x + w, y + d - r); sh.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
        sh.lineTo(x + r, y + d); sh.quadraticCurveTo(x, y + d, x, y + d - r);
        sh.lineTo(x, y + r); sh.quadraticCurveTo(x, y, x + r, y);
        return sh;
      };
      const flatSlab = (w: number, d: number, r: number, x: number, z: number, y: number, color: string, depth = 0.08) => {
        const geo = new THREE.ExtrudeGeometry(roundedRect(w, d, r), { depth, bevelEnabled: false });
        geo.rotateX(Math.PI / 2);
        const mesh = new THREE.Mesh(geo, std(color, 0.97));
        mesh.position.set(x, y, z);
        mesh.receiveShadow = true;
        g.add(mesh);
        return mesh;
      };
      const slabBox = (w: number, h: number, d: number, x: number, y: number, z: number, color: string, ry = 0) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), std(color, 0.92));
        mesh.position.set(x, y, z);
        mesh.rotation.y = ry;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        g.add(mesh);
        return mesh;
      };

      // 橋面主體：多邊形薄板，頂面 26.03m、底面 25.87m。
      // 南側跨下層公路處不再有深裙邊／橫梁壓低淨空（舊版梁底
      // 24.35m，下層車頂必然穿梁）；車輪／人腳由分層高度貼合。
      {
        const sh = new THREE.Shape();
        MOUNTAIN_DECK_POLYGON.forEach(([px, pz], i) => {
          if (i === 0) sh.moveTo(px, pz); else sh.lineTo(px, pz);
        });
        sh.closePath();
        const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.16, bevelEnabled: false });
        geo.rotateX(Math.PI / 2); // shape (x,z) → 世界 (x,z)，擠出向下
        const deckMesh = new THREE.Mesh(geo, std('#b8a888', 0.97));
        deckMesh.position.y = cy + 0.03;
        deckMesh.receiveShadow = true;
        g.add(deckMesh);
        // 周邊邊梁（深色 fascia）：沿多邊形邊緣垂下 0.55m，
        // 只在平台邊界平面上，不進下層車道包絡；北緣入口段
        // （x -48.5..-38.3）留空，車輛由同高坡面直接上橋，
        // 不橫切一條梁／板邊過轉彎車道。
        const poly = MOUNTAIN_DECK_POLYGON;
        for (let i = 0; i < poly.length; i++) {
          const [x1, z1] = poly[i];
          const [x2, z2] = poly[(i + 1) % poly.length];
          const len = Math.hypot(x2 - x1, z2 - z1);
          if (len < 0.3) continue;
          const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
          if (mz < -78.5 && mx > -48.5 && mx < -38.3) continue; // 入口缺口
          const fascia = slabBox(0.18, 0.55, len, mx, cy - 0.245, mz, '#5d5142');
          fascia.rotation.y = Math.atan2(x2 - x1, z2 - z1);
        }
      }
      // 橋下橫梁：只放在下層車道包絡外。橫向梁縮到東段
      // x -46..-27.2（南側跨路點車頂淨空 >2m）；縱向梁
      // x=-45/-38/-29 全長、x=-53 只留中段 z -74..-57，
      // 西側 x=-61 舊梁（壓西緣車道）整根移除。梁頂貼薄板底，
      // 梁底 25.175m，不再垂到下層車頂高度。
      for (const bz of [-76, -68, -60, -52]) slabBox(18.8, 0.85, 0.55, -36.6, cy - 0.4, bz, '#6b5a43');
      for (const bx of [-45, -38, -29]) slabBox(0.55, 0.85, 27.8, bx, cy - 0.4, -64, '#77644a');
      slabBox(0.55, 0.85, 17, -53, cy - 0.4, -65.5, '#77644a');
      // 橋墩：墩位在平台多邊形內且避開下層車道中心 5.8m 以上，
      // 不把柱子種進馬路；墩頂接梁底。
      for (const px of [-58, -53, -45, -38, -29]) {
        for (const pz of [-76, -68, -60, -52]) {
          if (!isSummitDeck(px, pz)) continue;
          if (getMountainRoadDistance(px, pz) < 5.8) continue;
          const groundY = Math.min(getTerrainHeight(px, pz), cy - 2.2);
          const hgt = (cy - 0.85) - groundY;
          if (hgt < 1.2) continue;
          const pier = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, hgt, 12), std('#8d8a82', 0.95));
          pier.position.set(px, groundY + hgt / 2, pz);
          pier.castShadow = true;
          pier.receiveShadow = true;
          g.add(pier);
          slabBox(1.35, 0.32, 1.35, px, cy - 1.0, pz, '#7c766c');
          slabBox(1.5, 0.35, 1.5, px, groundY + 0.17, pz, '#7c766c');
        }
      }

      // 分區地面：東側瀝青車輛區、西側草地、中央碎石步道、
      // 南側木棧觀景區。車與人不再共用同一塊擁擠坪面。
      slabBox(18.4, 0.09, 24.4, -36.7, cy + 0.055, -62.7, '#454b52');
      flatSlab(12.4, 18, 3.2, -54.5, -62, cy + 0.075, '#6f9e57', 0.07); // 草地退回多邊形內，不懸出西緣／斜切
      // 中央碎石板整塊拿掉（2026-12-30 Mo：進入營場前平台有
      // 一塊不必要的板子，車子會撞到）：舊板 x=-47.2、北端到
      // z=-76.25，正好橫切泥土路進單格停車灣的車行路線，凸起
      // 板邊壓在輪胎／車身掃掠範圍。拿掉後露出同高橋面，入口
      // 路線不再有一塊凸板；橫向步道與步道燈保留不動。
      slabBox(16.5, 0.08, 2.2, -54.5, cy + 0.07, -64, '#c9b995');
      slabBox(12.2, 0.1, 4.9, -54.4, cy + 0.06, -52.5, '#8a6544');
      for (let x = -60.2; x <= -48.6; x += 1.15) slabBox(0.07, 0.025, 4.7, x, cy + 0.125, -52.5, '#6f4f33');
      slabBox(6.8, 0.1, 4.6, -30.8, cy + 0.06, -52.7, '#8a6544'); // 東南行人露台
      for (let x = -33.8; x <= -27.8; x += 1.15) slabBox(0.07, 0.025, 4.4, x, cy + 0.125, -52.7, '#6f4f33');

      // 北側正式入口：舊入口銜接坪板（8.6×5.2m 橫跨轉彎車道）
      // 整塊拿掉。泥土路改同高連續坡面：起點貼齊環山公路出口
      // 路面高（約 25.96m），平順爬升到橋面 26.09m，寬度只沿
      // 泥土路本身，不再有一塊板邊橫切轉彎車道。
      {
        const curve = new THREE.CatmullRomCurve3(
          MOUNTAIN_DIRT_ROAD.map(([x, z]) => new THREE.Vector3(x, 0, z))
        );
        const pts = curve.getPoints(32);
        const verts: number[] = [];
        const idx: number[] = [];
        pts.forEach((pt, i) => {
          const u = i / 32;
          const tan = curve.getTangent(u);
          const nx = -tan.z, nz = tan.x;
          const sm = Math.min(1, u / 0.35);
          const y = (cy - 0.04) + 0.13 * (sm * sm * (3 - 2 * sm));
          for (const e of [-2.45, 2.45]) verts.push(pt.x + nx * e, y, pt.z + nz * e);
          if (i > 0) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const dirt = new THREE.Mesh(geo, std('#9a7d55', 0.98));
        dirt.receiveShadow = true;
        g.add(dirt);
      }

      // 東側五格：白線、編號、通道箭頭與南端迴轉灣標線。
      const lineMat = new THREE.MeshStandardMaterial({ color: '#fdf6e3', roughness: 0.7 });
      MOUNTAIN_PARKING_STALLS.forEach((stall, i) => {
        for (const dz of [-1.45, 1.45]) {
          const line = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.03, 0.14), lineMat);
          line.position.set(stall.x, cy + 0.12, stall.z + dz);
          g.add(line);
        }
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 2.9), lineMat);
        back.position.set(stall.x + 3.2, cy + 0.12, stall.z);
        g.add(back);
        const c = document.createElement('canvas');
        c.width = c.height = 96;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = 'rgba(253,246,227,0.92)';
        ctx.font = 'bold 64px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(i + 1), 48, 52);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        const num = new THREE.Mesh(
          new THREE.PlaneGeometry(0.9, 0.9),
          new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
        );
        num.rotation.x = -Math.PI / 2;
        num.rotation.z = Math.PI / 2;
        num.position.set(stall.x - 2.3, cy + 0.135, stall.z);
        g.add(num);
      });
      const demoAnchor = new THREE.Group();
      demoAnchor.position.set(MOUNTAIN_PARKING_STALLS[3].x, cy + 0.11, MOUNTAIN_PARKING_STALLS[3].z);
      demoAnchor.rotation.y = Math.PI / 2;
      g.add(demoAnchor);
      attachParkedCar(demoAnchor, 'suv', 0xd9c9a3, 4.7);
      const arrow = (ax: number, az: number, ry: number) => {
        const shaft = slabBox(0.45, 0.03, 2.2, ax, cy + 0.12, az, '#f5f0dc', ry);
        shaft.castShadow = false;
        const head = slabBox(1.25, 0.03, 0.45, ax - Math.sin(ry) * 1.25, cy + 0.12, az - Math.cos(ry) * 1.25, '#f5f0dc', ry);
        head.castShadow = false;
      };
      arrow(-44.7, -69, Math.PI); // 進場往南
      arrow(-42.5, -57, 0); // 出場往北
      arrow(-40.5, -52.3, -Math.PI / 2); // 南端迴轉灣
      // 車輛區與東南露台之間以短柱分流，車不開上行人棧道。
      for (const bz of [-55.2, -53.6, -52.0, -50.6]) {
        const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.75, 10), std('#394353', 0.55, 0.35));
        bollard.position.set(-34.4, cy + 0.48, bz);
        bollard.castShadow = true;
        g.add(bollard);
        slabBox(0.2, 0.08, 0.2, -34.4, cy + 0.88, bz, '#f2c14e');
      }

      // 營地單格（入口西側獨立停車灣）地面框線。
      for (const dz of [-1.55, 1.55]) slabBox(6.6, 0.03, 0.14, MOUNTAIN_PARK.x, cy + 0.11, MOUNTAIN_PARK.z + dz, '#fdf6e3');
      slabBox(0.14, 0.03, 3.1, MOUNTAIN_PARK.x - 3.3, cy + 0.11, MOUNTAIN_PARK.z, '#fdf6e3');

      // 草地營位：兩個帳篷墊、營火石圈、野餐桌、柴堆與串燈，
      // 形成真正的露營氛圍，且全部退離車輛通道。
      for (const [tx, tz] of [[-58, -66.5], [-58, -59.5]] as const) {
        flatSlab(5.0, 5.2, 1.2, tx, tz, cy + 0.11, '#cbb98f', 0.05); // 西緣退回平台內
        slabBox(4.6, 0.025, 0.12, tx, cy + 0.145, tz - 2.25, '#efe6d0');
        slabBox(4.6, 0.025, 0.12, tx, cy + 0.145, tz + 2.25, '#efe6d0');
      }
      for (let i = 0; i < 11; i++) {
        const a = (i / 11) * Math.PI * 2;
        const stone = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 6), std('#8a8f96', 0.95));
        stone.position.set(-52 + Math.cos(a) * 1.15, cy + 0.2, -64 + Math.sin(a) * 1.15);
        stone.scale.y = 0.65;
        stone.castShadow = true;
        g.add(stone);
      }
      for (const [lx, lz, ry] of [[-52.25, -64.1, 0.5], [-51.8, -63.9, -0.7], [-52, -64.35, 1.2]] as const) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.95, 8), std(WOOD_DARK, 0.95));
        log.position.set(lx, cy + 0.22, lz);
        log.rotation.set(Math.PI / 2, 0, ry);
        log.castShadow = true;
        g.add(log);
      }
      const picnic = (x: number, z: number, ry: number) => {
        const grp = new THREE.Group();
        grp.position.set(x, cy + 0.1, z);
        grp.rotation.y = ry;
        const top = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.09, 0.95), std(WOOD, 0.9));
        top.position.y = 0.74; top.castShadow = true; grp.add(top);
        for (const sz of [-0.72, 0.72]) {
          const seat = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.32), std(WOOD, 0.9));
          seat.position.set(0, 0.45, sz); seat.castShadow = true; grp.add(seat);
        }
        for (const sx of [-0.72, 0.72]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.72, 1.45), std(WOOD_DARK, 0.9));
          leg.position.set(sx, 0.36, 0); leg.castShadow = true; grp.add(leg);
        }
        g.add(grp);
      };
      picnic(-49.5, -59.5, 0.25);
      picnic(-49.5, -68.5, -0.2);
      // 柴堆（營火旁整齊堆放）
      for (let row = 0; row < 3; row++) {
        for (let i = 0; i < 4 - row; i++) {
          const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.05, 8), std(row % 2 ? WOOD : WOOD_DARK, 0.95));
          log.position.set(-49.8, cy + 0.22 + row * 0.2, -61.7 + i * 0.24 + row * 0.12);
          log.rotation.z = Math.PI / 2;
          log.castShadow = true;
          g.add(log);
        }
      }
      // 串燈：四支木柱圍住草地營火區，暖黃燈泡垂線（夜晚氛圍）。
      const lightPoles: [number, number][] = [[-59.9, -69.9], [-48.8, -70.5], [-48.8, -57.8], [-59.9, -57.8]]; // 西柱退回西緣／斜切內
      for (const [px, pz] of lightPoles) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3.1, 8), std(WOOD_DARK, 0.9));
        pole.position.set(px, cy + 1.65, pz);
        pole.castShadow = true;
        g.add(pole);
      }
      const bulbMat = new THREE.MeshStandardMaterial({
        color: '#ffd98a', emissive: new THREE.Color('#ffb84d'), emissiveIntensity: 1.6, roughness: 0.4,
      });
      for (let i = 0; i < lightPoles.length; i++) {
        const [ax, az] = lightPoles[i];
        const [bx, bz] = lightPoles[(i + 1) % lightPoles.length];
        const pts: THREE.Vector3[] = [];
        for (let k = 0; k <= 12; k++) {
          const u = k / 12;
          pts.push(new THREE.Vector3(ax + (bx - ax) * u, cy + 3.15 - Math.sin(u * Math.PI) * 0.42, az + (bz - az) * u));
        }
        const wire = new THREE.Mesh(
          new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.018, 5),
          std('#2e2a24', 0.8)
        );
        g.add(wire);
        for (let k = 1; k < 8; k++) {
          const u = k / 8;
          const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 7), bulbMat);
          bulb.position.set(ax + (bx - ax) * u, cy + 3.08 - Math.sin(u * Math.PI) * 0.42, az + (bz - az) * u);
          g.add(bulb);
        }
      }
      // 步道地燈（低矮暖光，不擋路）
      for (const [lx, lz] of [[-47.2, -71.2], [-47.2, -67], [-47.2, -61], [-47.2, -55], [-54, -64.9], [-59, -64.9]] as const) {
        slabBox(0.22, 0.42, 0.22, lx, cy + 0.31, lz, '#394353');
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 7), bulbMat);
        lamp.position.set(lx, cy + 0.58, lz);
        g.add(lamp);
      }

      // 杉木森林邊：西／北／南緣參天，東南觀景與車輛區留空。
      // 杉木全部種回平台多邊形內（舊西／北緣樹位在下層車道上方，
      // 樹幹穿車身）；植栽盆不懸出平台邊。
      const cedarSpots: [number, number, number][] = [
        [-59.6, -63, 2.0], [-59.6, -56.5, 1.8], [-59.9, -54.8, 1.5],
        [-49.6, -77.6, 1.6], [-28.3, -75.5, 1.55], [-28.3, -56.5, 1.45],
      ];
      for (const [tx, tz, ts] of cedarSpots) {
        const tree = models.pineTree.clone();
        tree.scale.set(ts * 0.72, ts * 1.05, ts * 0.72);
        tree.rotation.y = (tx * 7 + tz * 3) % Math.PI;
        tree.position.set(tx, cy - 0.02, tz);
        g.add(tree);
        const planter = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.95, 0.42, 12), std('#7a5a38', 0.95));
        planter.position.set(tx, cy + 0.24, tz);
        planter.castShadow = true;
        planter.receiveShadow = true;
        g.add(planter);
      }
      // 觀景長椅（南側棧道，面朝海岸）
      for (const bx of [-58.5, -51.5]) {
        const bench = new THREE.Group();
        const seat = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.09, 0.5), std(WOOD, 0.9));
        seat.position.y = 0.48; bench.add(seat);
        const back = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.42, 0.07), std(WOOD, 0.9));
        back.position.set(0, 0.85, -0.24); back.rotation.x = -0.16; bench.add(back);
        for (const sx of [-0.8, 0.8]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.48, 0.44), std(SAGE_DARK, 0.8, 0.2));
          leg.position.set(sx, 0.24, 0); bench.add(leg);
        }
        bench.position.set(bx, cy + 0.12, -51.7);
        bench.rotation.y = Math.PI;
        bench.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
        g.add(bench);
      }

      // 平台周邊護欄：沿圓角邊界連續設置，北側只留正式入口缺口。
      // 護欄在橋面上（碰撞帶高度），下層車輛不受影響。
      const fenceMat = std(WOOD_DARK, 0.9);
      const railRun = (x1: number, z1: number, x2: number, z2: number) => {
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.3) return;
        const n = Math.max(1, Math.round(len / 2.1));
        for (let i = 0; i <= n; i++) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 1.05, 7), fenceMat);
          post.position.set(x1 + (x2 - x1) * (i / n), cy + 0.58, z1 + (z2 - z1) * (i / n));
          post.castShadow = true;
          g.add(post);
        }
        for (const ry of [1.02, 0.62]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, len), fenceMat);
          rail.position.set((x1 + x2) / 2, cy + ry, (z1 + z2) / 2);
          rail.rotation.y = Math.atan2(x2 - x1, z2 - z1);
          rail.castShadow = true;
          g.add(rail);
        }
      };
      const inset = 0.45;
      const minZ = b.minZ + inset, maxZ = b.maxZ - inset;
      // 護欄沿平台多邊形內縮 0.45m 連續設置，北側只留正式入口
      // 缺口（-48.2..-38.6）；西北斜切段護欄跟著斜切走，
      // 不再有一段護欄浮在下層車道上方。碰撞盒在 getObstacles
      // 逐段對齊同一座標，車頭到護欄才停、不提前 3m。
      railRun(-51.6, minZ, -48.2, minZ); // 北緣西段（斜切頂點到入口）
      railRun(-38.6, minZ, -31.45, minZ); // 北緣東段
      railRun(-60.15, -69.8, -51.6, minZ); // 西北斜切段
      railRun(-60.15, -69.8, -60.15, -55); // 西緣
      railRun(b.maxX - inset, -73, b.maxX - inset, -55); // 東緣
      railRun(-54.6, maxZ, -32, maxZ); // 南緣
      // 三個圓角以短段連接（圓心／半徑與平台多邊形一致）
      const corner = (cx0: number, cz0: number, a0: number, a1: number) => {
        let prev: [number, number] | null = null;
        for (let i = 0; i <= 5; i++) {
          const a = a0 + (a1 - a0) * (i / 5);
          const pt: [number, number] = [cx0 + Math.cos(a) * (6 - inset), cz0 + Math.sin(a) * (6 - inset)];
          if (prev) railRun(prev[0], prev[1], pt[0], pt[1]);
          prev = pt;
        }
      };
      corner(-32, -73, -Math.PI / 2, 0); // 東北
      corner(-32, -55, 0, Math.PI / 2); // 東南
      corner(-54.6, -55, Math.PI / 2, Math.PI); // 西南
    }

    // 大岩石已移除（2026-12-14 Mo）：營地邊緣不再放巨石，護欄守邊界。

    // --- Drifting valley clouds (soft white sprites; opacity follows the weather) ---
    const cloudTex = makeCloudTexture();
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.SpriteMaterial({
        map: cloudTex,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      const cx = -100 + Math.random() * 120;
      const cz = -72 + Math.random() * 85;
      sp.position.set(cx, 15 + Math.random() * 9, cz);
      sp.scale.set(26 + Math.random() * 18, 10 + Math.random() * 6, 1);
      sp.userData.drift = 0.25 + Math.random() * 0.35;
      this.clouds.push(sp);
      g.add(sp);
    }

    scene.add(g);
  }

  /** 全域碰撞障礙：路牌、盥洗間、取水/電源樁、觀景台欄杆、邊緣巨石。 */
  public getObstacles(): Obstacle[] {
    const cy = MOUNTAIN_CAMP_HEIGHT;
    // 高度帶 cy+1.55..cy+1.8（碰撞以車高 1.8m 計）：橋面車輛／
    // 行人（y=26）生效；下層車輛爬升到 y≤25.7（入口北緣轉彎）
    // 時 bodyY+1.8 仍低於 minY，不被橋上護欄／杉木隔空擋住
    // （舊帶 cy+1.1 起，入口轉彎車 y=25.6 就撞北緣護欄盒）。
    const deckObs = (o: Obstacle): Obstacle => ({ ...o, minY: cy + 1.55, maxY: cy + 1.8 });
    const obs: Obstacle[] = [
      { x: MOUNTAIN_SIGN.x, z: MOUNTAIN_SIGN.z, radius: 0.34, label: '路牌' },
      deckObs({ x: MOUNTAIN_WASHROOM.x, z: MOUNTAIN_WASHROOM.z, radius: 0, hw: 1.75, hl: 1.35, label: '盥洗間' }),
      deckObs({ x: MOUNTAIN_WATER_TAP.x, z: MOUNTAIN_WATER_TAP.z, radius: 0.45, label: '取水龍頭' }),
      deckObs({ x: MOUNTAIN_POWER_POST.x, z: MOUNTAIN_POWER_POST.z, radius: 0.45, label: '電源樁' }),
      // 南側觀景棧道欄杆與長椅
      deckObs({ x: MOUNTAIN_OVERLOOK.x + 0.6, z: MOUNTAIN_OVERLOOK.z + 2.2, radius: 0, hw: 6.1, hl: 0.14, label: '觀景台欄杆' }),
      deckObs({ x: MOUNTAIN_OVERLOOK.x + 6.65, z: MOUNTAIN_OVERLOOK.z, radius: 0, hw: 0.14, hl: 2.3, label: '觀景台欄杆' }),
      deckObs({ x: -58.5, z: -51.7, radius: 0.75, label: '觀景長椅' }),
      deckObs({ x: -51.5, z: -51.7, radius: 0.75, label: '觀景長椅' }),
      // 平台周邊護欄（只擋橋面上的人車，下層道路淨空）：
      // 碰撞盒逐段對齊視覺護欄座標（入口修復前北緣東段碰撞盒
      // 伸到 x=-26.2、視覺只到 -31.45，車在東北角被隱形牆擋；
      // 西緣碰撞盒在 x=-63.55 壓下層車道）。車身前子圓到
      // 護欄線才停，車頭與護欄間隙約 0.16m，不提前 3m。
      deckObs({ x: -49.9, z: -78.55, radius: 0, hw: 1.7, hl: 0.14, label: '營地護欄' }), // 北緣西段
      deckObs({ x: -35.03, z: -78.55, radius: 0, hw: 3.58, hl: 0.14, label: '營地護欄' }), // 北緣東段
      deckObs({ x: -55.88, z: -74.18, radius: 0, hw: 6.12, hl: 0.14, yaw: 0.796, label: '營地護欄' }), // 西北斜切段
      deckObs({ x: -60.15, z: -62.4, radius: 0, hw: 0.14, hl: 7.4, label: '營地護欄' }), // 西緣
      deckObs({ x: -26.45, z: -64, radius: 0, hw: 0.14, hl: 9, label: '營地護欄' }), // 東緣
      deckObs({ x: -43.3, z: -49.45, radius: 0, hw: 11.3, hl: 0.14, label: '營地護欄' }), // 南緣
      deckObs({ x: -28.07, z: -76.93, radius: 0.35, label: '營地護欄' }), // 東北圓角
      deckObs({ x: -28.07, z: -51.07, radius: 0.35, label: '營地護欄' }), // 東南圓角
      deckObs({ x: -58.53, z: -51.07, radius: 0.35, label: '營地護欄' }), // 西南圓角
      // 營火、野餐桌、柴堆、串燈柱、步道燈
      deckObs({ x: -52, z: -64, radius: 1.25, label: '營火石圈' }),
      deckObs({ x: -49.5, z: -59.5, radius: 1.05, label: '野餐桌' }),
      deckObs({ x: -49.5, z: -68.5, radius: 1.05, label: '野餐桌' }),
      deckObs({ x: -49.8, z: -61.3, radius: 0.65, label: '柴堆' }),
      ...([[-59.9, -69.9], [-48.8, -70.5], [-48.8, -57.8], [-59.9, -57.8]] as const)
        .map(([x, z]) => deckObs({ x, z, radius: 0.22, label: '串燈柱' })),
      ...([[-47.2, -71.2], [-47.2, -67], [-47.2, -61], [-47.2, -55]] as const)
        .map(([x, z]) => deckObs({ x, z, radius: 0.24, label: '步道燈' })),
      // 車輛區分流短柱（不讓車開上東南行人露台）
      ...([-55.2, -53.6, -52.0, -50.6] as const)
        .map((z) => deckObs({ x: -34.4, z, radius: 0.24, label: '分流短柱' })),
      deckObs({ x: MOUNTAIN_PARKING_STALLS[3].x, z: MOUNTAIN_PARKING_STALLS[3].z, radius: 0, hw: 2.35, hl: 1.0, label: '停放車輛' }),
      ...([[-59.6, -63], [-59.6, -56.5], [-59.9, -54.8], [-49.6, -77.6], [-28.3, -75.5], [-28.3, -56.5]] as const)
        .map(([x, z]) => deckObs({ x, z, radius: 0.95, label: '杉木' })),
    ];
    // 橋墩碰撞只在橋下高度生效，墩位與建模同一組（平台內＋避車道）。
    for (const px of [-58, -53, -45, -38, -29]) {
      for (const pz of [-76, -68, -60, -52]) {
        if (!isSummitDeck(px, pz)) continue;
        if (getMountainRoadDistance(px, pz) < 5.8) continue;
        obs.push({ x: px, z: pz, radius: 0.62, label: '平台橋墩', minY: 0, maxY: cy - 0.6 });
      }
    }
    return obs;
  }

  /** Nearest mountain facility / sign / overlook within interaction range, if any. */
  public getTarget(px: number, pz: number): MountainTarget | null {
    const spots: { kind: MountainTargetKind; label: string; x: number; z: number; range: number }[] = [
      {
        kind: 'sign_beach',
        label: `⛰ 路牌：山頂露營場沿山路約 ${Math.round(MOUNTAIN_ROAD_LENGTH)} 公尺 — 開車上去，CarPlay 導航中`,
        x: MOUNTAIN_SIGN_BEACH.x,
        z: MOUNTAIN_SIGN_BEACH.z,
        range: 3.6,
      },
      {
        kind: 'sign_mountain',
        label: '🏕 山頂森林農場 — 平坦寬敞營地，泥土路進場，離大馬路安靜安全',
        x: MOUNTAIN_SIGN.x,
        z: MOUNTAIN_SIGN.z,
        range: 3.6,
      },
      {
        kind: 'washroom',
        label: '按 E 進盥洗間梳洗一番',
        x: MOUNTAIN_WASHROOM.x,
        z: MOUNTAIN_WASHROOM.z,
        range: 3.4,
      },
      {
        kind: 'water',
        label: '按 E 在取水龍頭補滿車內清水箱',
        x: MOUNTAIN_WATER_TAP.x,
        z: MOUNTAIN_WATER_TAP.z,
        range: 3.0,
      },
      {
        kind: 'power',
        label: '按 E 接上 / 拔下營地電源樁（幫電池充電）',
        x: MOUNTAIN_POWER_POST.x,
        z: MOUNTAIN_POWER_POST.z,
        range: 3.0,
      },
      {
        kind: 'overlook',
        label: '按 E 站上觀景台鳥瞰山下',
        x: MOUNTAIN_OVERLOOK.x,
        z: MOUNTAIN_OVERLOOK.z,
        range: 4.2,
      },
    ];
    let best: MountainTarget | null = null;
    let bestD = Infinity;
    for (const s of spots) {
      const d = Math.hypot(px - s.x, pz - s.z);
      if (d < s.range && d < bestD) {
        bestD = d;
        best = { kind: s.kind, label: s.label, x: s.x, z: s.z };
      }
    }
    return best;
  }

  public isOnOverlook(px: number, pz: number): boolean {
    return (
      Math.abs(px - MOUNTAIN_OVERLOOK.x) < 6.7 &&
      Math.abs(pz - MOUNTAIN_OVERLOOK.z) < 2.4
    );
  }

  /** Camera anchor for the overlook view: standing on the deck, looking south down the valley. */
  public getOverlookEye(): THREE.Vector3 {
    const y = MOUNTAIN_CAMP_HEIGHT;
    return new THREE.Vector3(MOUNTAIN_OVERLOOK.x, y + 1.9, MOUNTAIN_OVERLOOK.z + 0.6);
  }

  public getOverlookLookAt(): THREE.Vector3 {
    return new THREE.Vector3(5, 3, 60);
  }

  public burstWater(): void {
    this.waterBurst = 2.2;
    this.waterStream.visible = true;
  }

  public setPowerLed(on: boolean): void {
    this.powerLedMat.emissive.set(on ? '#56f09e' : '#cc3a2b');
    this.powerLedMat.emissiveIntensity = on ? 2.2 : 1.2;
  }

  public update(dt: number, elapsed: number, weather: WeatherType, nightFactor: number): void {
    // Cloud sea: thicker in mist / rain / cloud, thin in clear skies, faint at night
    const base =
      weather === 'mist' ? 0.55 : weather === 'rain' ? 0.48 : weather === 'cloudy' ? 0.38 : 0.13;
    this.cloudBaseOpacity = base * (1 - nightFactor * 0.55);
    for (const c of this.clouds) {
      c.position.x += c.userData.drift * 0.016;
      if (c.position.x > 30) c.position.x = -105;
      const mat = c.material as THREE.SpriteMaterial;
      mat.opacity = this.cloudBaseOpacity * (0.8 + Math.sin(elapsed * 0.5 + c.position.z) * 0.2);
    }
    if (this.waterBurst > 0) {
      this.waterBurst -= dt;
      const pulse = 0.9 + Math.sin(elapsed * 24) * 0.12;
      this.waterStream.scale.set(pulse, 1, pulse);
      if (this.waterBurst <= 0) this.waterStream.visible = false;
    }
    void MOUNTAIN_CAMP;
  }
}
