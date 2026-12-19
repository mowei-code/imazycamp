import * as THREE from 'three';
import type { Obstacle, WeatherType } from './types';
import { attachParkedCar } from './parkedCars';
import { getTerrainHeight, MOUNTAIN_CAMP, MOUNTAIN_CAMP_HEIGHT, MOUNTAIN_DIRT_ROAD, MOUNTAIN_OVERLOOK, MOUNTAIN_PARKING_STALLS, MOUNTAIN_ROAD_LENGTH } from './terrain';

// ---------------------------------------------------------------------------
// Mountain campsite (second scene) — same art style as the beach scene:
// sage / cream / warm-wood palette, the same pine_tree + rock GLBs, the same
// dirt-road texture language. Nothing here introduces a new visual style.
// ---------------------------------------------------------------------------

export const MOUNTAIN_SIGN_BEACH = { x: -71.4, z: -12 }; // 環山公路入口大路標位置（phase2 建模，退到護欄外 5m 不擋路）
export const MOUNTAIN_SIGN = { x: -35.2, z: -79.2 }; // 營地入口歡迎牌（退到泥土路東側，不擋出口視線）
export const MOUNTAIN_WASHROOM = { x: -54, z: -62 }; // 營地北側
export const MOUNTAIN_WATER_TAP = { x: -50, z: -60.5 };
export const MOUNTAIN_POWER_POST = { x: -47, z: -61 };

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
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 2.4, 8), std(WOOD_DARK, 0.9));
      add(post, x, z, 1.1);
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(2.2 * scale, 1.25 * scale, 0.1),
        new THREE.MeshStandardMaterial({ map: makeSignTexture(lines), roughness: 0.85 })
      );
      board.position.set(x, getTerrainHeight(x, z) + 2.15, z);
      board.rotation.y = yaw;
      board.castShadow = true;
      g.add(board);
      // Small roof cap so the sign reads as a trail marker, not a billboard
      const cap = new THREE.Mesh(new THREE.BoxGeometry(2.4 * scale, 0.08, 0.5), std(SLATE, 0.7, 0.3));
      cap.position.set(x, getTerrainHeight(x, z) + 2.15 + 0.7 * scale, z);
      cap.rotation.y = yaw;
      cap.castShadow = true;
      g.add(cap);
    };
    // 山腳入口只留 phase2 的環山公路大路標一塊（Mo：接口雜物拿走，
    // 兩塊牌疊在入口擋路）；這裡只立營地歡迎牌，縮小退到路邊。
    makeSignpost(MOUNTAIN_SIGN.x, MOUNTAIN_SIGN.z, Math.PI * 0.75, ['🏕 山頂森林農場', '歡迎來露營'], 0.85);

    // 山路護欄已由 phase2.ts 的雙線道金屬護欄取代（2026-12-14）。

    // --- Overlook deck（擴大後營地東南觀景角，面朝海邊沙灘）---
    const deckY = getTerrainHeight(MOUNTAIN_OVERLOOK.x, MOUNTAIN_OVERLOOK.z);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.35, 3.0), std(WOOD, 0.9));
    deck.position.set(MOUNTAIN_OVERLOOK.x, deckY + 0.1, MOUNTAIN_OVERLOOK.z);
    deck.castShadow = true;
    deck.receiveShadow = true;
    g.add(deck);
    const railMat = std(WOOD_DARK, 0.9);
    // 南側＋東側欄杆（看海方向，擋住不掉下去）
    for (const ry of [1.15, 0.65]) {
      const railS = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.09, 0.09), railMat);
      railS.position.set(MOUNTAIN_OVERLOOK.x, deckY + ry, MOUNTAIN_OVERLOOK.z + 1.4);
      g.add(railS);
      const railE = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 3.0), railMat);
      railE.position.set(MOUNTAIN_OVERLOOK.x + 3.1, deckY + ry, MOUNTAIN_OVERLOOK.z);
      g.add(railE);
    }
    for (let i = -3; i <= 3; i += 1.5) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.1, 8), railMat);
      post.position.set(MOUNTAIN_OVERLOOK.x + i, deckY + 0.8, MOUNTAIN_OVERLOOK.z + 1.4);
      g.add(post);
    }
    for (const pz of [-1.4, 0, 1.4]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.1, 8), railMat);
      post.position.set(MOUNTAIN_OVERLOOK.x + 3.1, deckY + 0.8, MOUNTAIN_OVERLOOK.z + pz);
      g.add(post);
    }
    // 觀景台不另立牌（Mo：沿路亂七八糟的東西拿走，只留必要路標）

    // --- Washroom block (sage walls + cream trim + wood door, same palette as the van) ---
    const w = MOUNTAIN_WASHROOM;
    const wy = getTerrainHeight(w.x, w.z);
    const wash = new THREE.Group();
    const walls = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.6, 2.6), std(CREAM, 0.9));
    walls.position.y = 1.3;
    wash.add(walls);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(3.55, 0.18, 2.75), std(SAGE, 0.85));
    trim.position.y = 2.62;
    wash.add(trim);
    const roofL = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.12, 1.7), std(WOOD, 0.85));
    roofL.position.set(0, 3.0, -0.72);
    roofL.rotation.x = 0.42;
    wash.add(roofL);
    const roofR = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.12, 1.7), std(WOOD, 0.85));
    roofR.position.set(0, 3.0, 0.72);
    roofR.rotation.x = -0.42;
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
    const ty = getTerrainHeight(t.x, t.z);
    const tapPost = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.5, 0.28), std(WOOD_DARK, 0.9));
    add(tapPost, t.x, t.z, 0.75);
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
    add(basin, t.x + 0.44, t.z, 0.2);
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
    const py = getTerrainHeight(p.x, p.z);
    const pPost = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.7, 0.3), std(WOOD_DARK, 0.9));
    add(pPost, p.x, p.z, 0.85);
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


    // --- 山頂森林農場陸地營地（2026-12-14 Mo）：拿掉黑色圓形停車
    // 平台，螺旋內側陸地開發平坦寬敞營地：碎石營地地面＋草地
    // 帳篷區＋泥土路進場＋邊界木護欄，車輪不陷、置放空間足夠。
    {
      const cy = MOUNTAIN_CAMP_HEIGHT;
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
      // 營地地面（淺色碎石）：東/南緣退開下層公路不突出（Mo 截圖），
      // 裙邊加深接地成擋土坡面，不再是懸空突出的平板。
      const groundGeo = new THREE.ExtrudeGeometry(roundedRect(26, 16.5, 3.5), { depth: 7, bevelEnabled: false });
      groundGeo.rotateX(Math.PI / 2);
      const ground = new THREE.Mesh(groundGeo, std('#b8a888', 0.98));
      ground.position.set(-47, cy + 0.03, -68.8);
      ground.receiveShadow = true;
      g.add(ground);
      // 草地帳篷區（西側）
      const lawnGeo = new THREE.ShapeGeometry(roundedRect(11, 13, 3));
      lawnGeo.rotateX(-Math.PI / 2);
      const lawn = new THREE.Mesh(lawnGeo, std('#6f9e57', 0.95));
      lawn.position.set(-54, cy + 0.06, -68);
      lawn.receiveShadow = true;
      g.add(lawn);
      // 營火石圈（草地旁，置放營火的自然中心）
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        const stone = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), std('#8a8f96', 0.95));
        stone.position.set(-50 + Math.cos(a) * 1.05, cy + 0.14, -70 + Math.sin(a) * 1.05);
        stone.scale.y = 0.65;
        stone.castShadow = true;
        g.add(stone);
      }
      // 泥土路：環山公路出口 → 營地停車區（像金色沙灘進場）。
      // 一體帶狀路面鋪平接口（Mo：公路接口亂、鋪平路面移除雜物），
      // 不再用重疊方塊段拼湊，出口瀝青與泥土路同高銜接無落差。
      {
        const curve = new THREE.CatmullRomCurve3(
          MOUNTAIN_DIRT_ROAD.map(([x, z]) => new THREE.Vector3(x, 0, z))
        );
        const pts = curve.getPoints(28);
        const verts: number[] = [];
        const idx: number[] = [];
        pts.forEach((pt, i) => {
          const tan = curve.getTangent(i / 28);
          const nx = -tan.z, nz = tan.x;
          for (const e of [-2.3, 2.3]) verts.push(pt.x + nx * e, cy + 0.045, pt.z + nz * e);
          if (i > 0) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const dirt = new THREE.Mesh(geo, std('#9a7d55', 0.98));
        dirt.receiveShadow = true;
        g.add(dirt);
        // 出口銜接坪：瀝青出口與泥土路之間一塊平整碎石坪，轉彎不跳土
        const apron = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.9, 0.09, 28), std('#a08b66', 0.98));
        apron.position.set(-42.4, cy + 0.01, -79.6);
        apron.receiveShadow = true;
        g.add(apron);
      }
      // 東側五格停車場（Mo：至少增加可停 5 輛車的停車場）：
      // 瀝青坪＋白線格＋編號，西側通道連泥土路與主停車位。
      {
        // 瀝青坪裙邊加深接地，東緣不懸空突出到下層公路上方
        const pad = new THREE.Mesh(new THREE.BoxGeometry(7.2, 3.2, 15.6), std('#454b52', 0.95));
        pad.position.set(-37.0, cy + 0.055 - 1.565, -65.4); // 與內縮後山頂收費場 bounds 同步
        pad.receiveShadow = true;
        g.add(pad);
        const lineMat = new THREE.MeshStandardMaterial({ color: '#fdf6e3', roughness: 0.7 });
        MOUNTAIN_PARKING_STALLS.forEach((stall, i) => {
          for (const dz of [-1.45, 1.45]) {
            const line = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.03, 0.14), lineMat);
            line.position.set(stall.x, cy + 0.1, stall.z + dz);
            g.add(line);
          }
          const back = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 2.9), lineMat);
          back.position.set(stall.x + 3.2, cy + 0.1, stall.z);
          g.add(back);
          // 格號（貼地數字，不立牌擋路）
          const c = document.createElement('canvas');
          c.width = c.height = 96;
          const ctx = c.getContext('2d')!;
          ctx.fillStyle = 'rgba(253,246,227,0.9)';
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
          num.position.set(stall.x - 2.3, cy + 0.115, stall.z);
          g.add(num);
        });
        // 停放車輛（2026-12-15 Mo：打 X 的 2 號格那台刪除，其餘方塊車
        // 換真實模型）：只留 4 號格一台 SUV，1/2/3/5 格空著可停。
        const demoAnchor = new THREE.Group();
        demoAnchor.position.set(MOUNTAIN_PARKING_STALLS[3].x, cy + 0.09, MOUNTAIN_PARKING_STALLS[3].z);
        demoAnchor.rotation.y = Math.PI / 2; // 車頭朝西（倒車入格姿態）
        g.add(demoAnchor);
        attachParkedCar(demoAnchor, 'suv', 0xd9c9a3, 4.7);
      }
      // 邊界木護欄（北/西/南緣，東南泥土路入口留缺口）
      const fenceMat = std(WOOD_DARK, 0.9);
      const fenceRun = (x1: number, z1: number, x2: number, z2: number) => {
        const len = Math.hypot(x2 - x1, z2 - z1);
        const n = Math.max(2, Math.round(len / 2.2));
        for (let i = 0; i <= n; i++) {
          const px = x1 + (x2 - x1) * (i / n);
          const pz = z1 + (z2 - z1) * (i / n);
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 1.0, 7), fenceMat);
          post.position.set(px, cy + 0.5, pz);
          post.castShadow = true;
          g.add(post);
        }
        for (const ry of [0.92, 0.55]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, len), fenceMat);
          rail.position.set((x1 + x2) / 2, cy + ry, (z1 + z2) / 2);
          rail.rotation.y = Math.atan2(x2 - x1, z2 - z1);
          g.add(rail);
        }
      };

      // 杉木參天（Mo）：營地北/西/西南緣高大杉木森林感，
      // 東南一角留空無樹，開闊視角看海邊和沙灘，觀景角拍照。
      const cedarSpots: [number, number, number][] = [
        [-58, -61.5, 2.1], [-54, -61.2, 1.8], [-50, -61.2, 2.2], [-46, -61.5, 1.9], [-45.8, -63.5, 2.0],
        [-59, -65, 2.2], [-59, -69, 1.9], [-58.5, -73, 2.1],
        [-55, -74, 1.8],
        [-57.5, -63, 1.6],
      ];
      for (const [tx, tz, ts] of cedarSpots) {
        const tree = models.pineTree.clone();
        tree.scale.set(ts * 0.72, ts * 1.05, ts * 0.72); // 參天高瘦，不擋鏡頭
        tree.rotation.y = (tx * 7 + tz * 3) % Math.PI;
        tree.position.set(tx, cy - 0.1, tz);
        g.add(tree);
      }
      // 東南觀景角長椅（無樹遮擋，面朝海邊沙灘拍照）
      const bench = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.09, 0.5), std(WOOD, 0.9));
      seat.position.y = 0.48;
      bench.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.42, 0.07), std(WOOD, 0.9));
      back.position.set(0, 0.85, -0.24);
      back.rotation.x = -0.16;
      bench.add(back);
      for (const sx of [-0.8, 0.8]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.48, 0.44), std(SAGE_DARK, 0.8, 0.2));
        leg.position.set(sx, 0.24, 0);
        bench.add(leg);
      }
      bench.position.set(-46.8, cy + 0.28, -61.8);
      bench.rotation.y = 0.7; // 面朝東南海岸沙灘
      bench.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
      g.add(bench);
      fenceRun(-58.6, -61.2, -45.6, -61.2); // 南緣（螺旋車道不蹭欄；東南觀景角留空看海）
      fenceRun(-58.6, -61.2, -58.6, -73.8); // 西緣（退到下層車道外）
      fenceRun(-58.6, -73.8, -53.5, -73.8); // 北緣（入口＋迴轉淨空留寬缺口）
      fenceRun(-36.9, -73.2, -33.3, -73.2); // 停車場南緣（閘口東側至閘門機，開口寬 7.9m 供倒車出格車尾掃掠）
      fenceRun(-33.3, -73.2, -33.3, -57.6); // 停車場東緣（格後護欄）
      fenceRun(-40.6, -57.6, -33.3, -57.6); // 停車場北緣（5 號格後方）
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
    const obs: Obstacle[] = [
      // 山腳大路標碰撞由 phase2 提供（同一位置不重複）
      { x: MOUNTAIN_SIGN.x, z: MOUNTAIN_SIGN.z, radius: 0.22, label: '路牌' },
      { x: MOUNTAIN_WASHROOM.x, z: MOUNTAIN_WASHROOM.z, radius: 0, hw: 1.75, hl: 1.35, label: '盥洗間' },
      { x: MOUNTAIN_WATER_TAP.x, z: MOUNTAIN_WATER_TAP.z, radius: 0.4, label: '取水龍頭' },
      { x: MOUNTAIN_POWER_POST.x, z: MOUNTAIN_POWER_POST.z, radius: 0.4, label: '電源樁' },
      // 觀景台山谷側欄杆（平台可走上，欄杆擋住不掉下去）
      { x: MOUNTAIN_OVERLOOK.x, z: MOUNTAIN_OVERLOOK.z + 1.4, radius: 0, hw: 3.2, hl: 0.14, label: '觀景台欄杆' },
      { x: MOUNTAIN_OVERLOOK.x + 3.1, z: MOUNTAIN_OVERLOOK.z, radius: 0, hw: 0.14, hl: 1.5, label: '觀景台欄杆' },
      { x: -52.1, z: -61.2, radius: 0, hw: 6.5, hl: 0.14, label: '營地護欄' },
      { x: -58.6, z: -67.5, radius: 0, hw: 0.14, hl: 6.3, label: '營地護欄' },
      { x: -56.05, z: -73.8, radius: 0, hw: 2.55, hl: 0.14, label: '營地護欄' },
      { x: -46.8, z: -61.8, radius: 0.7, label: '觀景角長椅' },
      { x: -35.1, z: -73.2, radius: 0, hw: 1.8, hl: 0.14, label: '停車場護欄' },
      { x: -33.3, z: -65.4, radius: 0, hw: 0.14, hl: 7.8, label: '停車場護欄' },
      { x: -36.95, z: -57.6, radius: 0, hw: 3.65, hl: 0.14, label: '停車場護欄' },
      { x: MOUNTAIN_PARKING_STALLS[3].x, z: MOUNTAIN_PARKING_STALLS[3].z, radius: 0, hw: 2.35, hl: 1.0, label: '停放車輛' },
      ...([[-58,-61.5],[-54,-61.2],[-50,-61.2],[-46,-61.5],[-45.8,-63.5],[-59,-65],[-59,-69],[-58.5,-73],[-55,-74],[-57.5,-63]] as const)
        .map(([x, z]) => ({ x, z, radius: 0.85, label: '杉木' })),
    ];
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
      Math.abs(px - MOUNTAIN_OVERLOOK.x) < 3.2 &&
      Math.abs(pz - MOUNTAIN_OVERLOOK.z) < 1.6
    );
  }

  /** Camera anchor for the overlook view: standing on the deck, looking south down the valley. */
  public getOverlookEye(): THREE.Vector3 {
    const y = getTerrainHeight(MOUNTAIN_OVERLOOK.x, MOUNTAIN_OVERLOOK.z);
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
