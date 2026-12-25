import * as THREE from 'three';
import type { Obstacle } from './types';
import {
  getMountainRoadPointAtArc,
  getMountainRoadProgress,
  getMountainRoadHeightAtArc,
  getSurfaceHeight,
  getTerrainHeight,
  MOUNTAIN_CARRIAGEWAY_HALF,
  MOUNTAIN_GUARDRAIL_OFFSET,
  MOUNTAIN_LANE_CENTER_OFFSET,
  MOUNTAIN_ROAD_LENGTH,
  MOUNTAIN_SHOULDER_HALF,
} from './terrain';

/**
 * 第二階段完善（2026-12-14）：海邊⇄山頂完整遊玩補齊。
 * - 出發前收拾清單（大按鈕、✕、引導手指、一鍵收回／堅持出發明示）
 * - 山路里程路標（距山頂／海邊剩餘公尺）、半山觀景停靠區（停車拍照）
 * - 兩端營地停車位地面標記＋抵達引導箭頭
 * 視覺沿用原美術：暖木、米白、鼠尾草綠，與 mountain.ts 同一套語言。
 */

/** 半山觀景停靠區（雙線道外側的碎石平台，離中心線約 9m 不侵入車道，
 *  護欄在這段留缺口供進出；面向海岸山谷）。 */
export const VIEWPOINT_PARK = { x: -21.6, z: -54.8 };
export const VIEWPOINT_SIGN = { x: -15.2, z: -50.8 }; // 東側淨空，不擋進出
export const BEACH_PARK_POS = { x: 2.0, z: 21.5 };

const WOOD = '#7a5a38';
const WOOD_DARK = '#5d4126';
const CREAM = '#efe6d0';
const SAGE = '#5d8f73';

function std(color: string, roughness = 0.85, metalness = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function signTexture(lines: string[], w = 512, h = 288): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = WOOD;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = CREAM;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.fillStyle = '#fdf6e3';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${lines.length > 2 ? 52 : 60}px sans-serif`;
  lines.forEach((line, i) => {
    ctx.fillText(line, w / 2, h / 2 + (i - (lines.length - 1) / 2) * 72);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 山路弧長 arc 處的中心線座標與行進方向（往山頂）。 */
export function mountainRoadPointAtArc(arc: number): { x: number; z: number; dx: number; dz: number } {
  return getMountainRoadPointAtArc(arc);
}

/** 里程路標位置：護欄外側（離中心線 5.7m），不擋雙線道。 */
function milestoneSignPos(frac: number): { x: number; z: number; dx: number; dz: number } {
  const p = mountainRoadPointAtArc(MOUNTAIN_ROAD_LENGTH * frac);
  const nx = -p.dz;
  const nz = p.dx;
  const side = -1; // 螺旋外側（右側法線指向山體內側）
  return { x: p.x + nx * 6.6 * side, z: p.z + nz * 6.6 * side, dx: p.dx, dz: p.dz };
}

/** 護欄缺口：兩端出入口＋觀景停靠區進出（上山右側）。 */
function guardrailGap(arc: number, side: number): boolean {
  if (arc < 3.5 || arc > MOUNTAIN_ROAD_LENGTH - 18) return true; // 山頂出口泥土路入口＋迴轉淨空
  // 山頂下方螺旋護欄不挖缺口：碰撞改帶高度範圍，上層停車場
  // 車輛不會被下層護欄隔空擋住，下層車道護欄保持完整。
  const vpArc = getMountainRoadProgress(VIEWPOINT_PARK.x, VIEWPOINT_PARK.z).arc;
  return side < 0 && Math.abs(arc - vpArc) < 16; // 觀景點在螺旋外側，進出走廊整段留缺口
}

export class Phase2Scenery {
  public group = new THREE.Group();
  private guide = new THREE.Group();
  private guideRing: THREE.Mesh;

  constructor(scene: THREE.Scene) {
    const g = this.group;

    const makeSign = (x: number, z: number, yaw: number, lines: string[], scale = 1) => {
      const y = getTerrainHeight(x, z);
      // 牌柱分開不穿插（Mo 2026-12-25）：木柱退到牌面後方 0.19m，
      // 橫支架齊平接牌背與柱面，柱身不穿牌面、背面字不被柱擋。
      const nx = Math.sin(yaw), nz = Math.cos(yaw);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 2.4, 8), std(WOOD_DARK, 0.9));
      post.position.set(x - nx * 0.19, y + 1.1, z - nz * 0.19);
      post.castShadow = true;
      g.add(post);
      const boardMat = new THREE.MeshStandardMaterial({ map: signTexture(lines), roughness: 0.85 });
      const board = new THREE.Mesh(new THREE.BoxGeometry(2.3 * scale, 1.3 * scale, 0.1), boardMat);
      board.position.set(x, y + 2.15, z);
      board.rotation.y = yaw;
      board.castShadow = true;
      g.add(board);
      // 背面同文案牌夾住木柱（雙面夾柱，下山也看得到）：
      // 柱在兩牌之間，兩面字都不被柱擋、柱不穿任何一面。
      const backBoard = new THREE.Mesh(new THREE.BoxGeometry(2.3 * scale, 1.3 * scale, 0.1), boardMat);
      backBoard.position.set(x - nx * 0.38, y + 2.15, z - nz * 0.38);
      backBoard.rotation.y = yaw + Math.PI;
      backBoard.castShadow = true;
      g.add(backBoard);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(2.5 * scale, 0.08, 0.58), std('#2e3a3f', 0.7, 0.3));
      cap.position.set(x - nx * 0.19, y + 2.15 + 0.72 * scale, z - nz * 0.19);
      cap.rotation.y = yaw;
      g.add(cap);
    };

    // --- 完整雙線道（2026-12-14 Mo）：瀝青路面＋路肩＋中央雙黃線＋
    // 白色邊線＋車道方向箭頭＋貓眼反光＋金屬護欄＋彎道反光標誌。
    // 全部沿 terrain.ts 的平滑中心線取樣，貼地形高度鋪設。 ---
    {
      const step = 1.0;
      const samples: { arc: number; x: number; z: number; dx: number; dz: number }[] = [];
      for (let arc = 0; arc <= MOUNTAIN_ROAD_LENGTH + 0.001; arc += step) {
        const p = mountainRoadPointAtArc(Math.min(arc, MOUNTAIN_ROAD_LENGTH));
        samples.push({ arc: Math.min(arc, MOUNTAIN_ROAD_LENGTH), ...p });
      }
      // 沿中心線的帶狀幾何：offset 為右側法線方向的中心偏移（上山為正）
      const ribbon = (offset: number, width: number, yOff: number, mat: THREE.Material, uvV = 0) => {
        const verts: number[] = [];
        const uvs: number[] = [];
        const idx: number[] = [];
        samples.forEach((s, i) => {
          const nx = -s.dz;
          const nz = s.dx;
          for (const e of [-width / 2, width / 2]) {
            const x = s.x + nx * (offset + e);
            const z = s.z + nz * (offset + e);
            verts.push(x, getMountainRoadHeightAtArc(s.arc) + yOff, z); // 一體成形：路面高只由弧長決定，不跟地形破碎
            uvs.push(e / width + 0.5, uvV > 0 ? s.arc / uvV : s.arc);
          }
          if (i > 0) {
            const a = (i - 1) * 2;
            idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, mat);
        mesh.receiveShadow = true;
        g.add(mesh);
        return mesh;
      };
      // 瀝青質感：深灰底＋細骨材噪點（canvas 程序繪製，沿路重複）
      const asphaltCanvas = document.createElement('canvas');
      asphaltCanvas.width = asphaltCanvas.height = 256;
      const actx = asphaltCanvas.getContext('2d')!;
      actx.fillStyle = '#3a3f45';
      actx.fillRect(0, 0, 256, 256);
      let seed = 7;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (let i = 0; i < 5200; i++) {
        const v = 46 + Math.floor(rnd() * 52);
        actx.fillStyle = `rgb(${v},${v + 3},${v + 8})`;
        actx.fillRect(rnd() * 256, rnd() * 256, 1.6, 1.6);
      }
      const asphaltTex = new THREE.CanvasTexture(asphaltCanvas);
      asphaltTex.wrapS = asphaltTex.wrapT = THREE.RepeatWrapping;
      asphaltTex.colorSpace = THREE.SRGBColorSpace;
      asphaltTex.anisotropy = 2;
      // 路肩碎石帶（鋪面全寬）→ 瀝青車道面 → 標線（逐層微抬高避免閃爍）
      ribbon(0, MOUNTAIN_SHOULDER_HALF * 2, 0.0, std('#8d7d64', 0.98), 5);
      ribbon(0, MOUNTAIN_CARRIAGEWAY_HALF * 2, 0.06,
        new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.94, metalness: 0.02 }), 6);
      const edgeMat = new THREE.MeshStandardMaterial({
        color: '#f5f2e8', roughness: 0.55,
        emissive: new THREE.Color('#8a877c'), emissiveIntensity: 0.35,
      });
      ribbon(-(MOUNTAIN_CARRIAGEWAY_HALF - 0.22), 0.15, 0.1, edgeMat);
      ribbon(MOUNTAIN_CARRIAGEWAY_HALF - 0.22, 0.15, 0.1, edgeMat);
      // 中央黃色雙實線（山路禁止跨越超車，雙向分向清楚）
      const yellowMat = new THREE.MeshStandardMaterial({
        color: '#f2c14e', roughness: 0.5,
        emissive: new THREE.Color('#9a7414'), emissiveIntensity: 0.45,
      });
      ribbon(-0.17, 0.14, 0.1, yellowMat);
      ribbon(0.17, 0.14, 0.1, yellowMat);
      // 擋土裙邊＋護坡：一體路面兩側垂直擋土牆下伸 3.4m，外加
      // 護坡斜面接到地形，盤旋圈層之間不露空、不掉山谷。
      const strip = (offA: number, yA: number, offB: number, yB: number, mat: THREE.Material) => {
        const verts: number[] = [];
        const idx: number[] = [];
        samples.forEach((sm, i) => {
          const nx = -sm.dz;
          const nz = sm.dx;
          const roadY = getMountainRoadHeightAtArc(sm.arc);
          // 兩端接口收平：山腳接海岸路、山頂接營地坪，護坡帶不在
          // 接口處斜切橫過路面（Mo 截圖接口亂），漸層收到路面高。
          const endFade = Math.min(
            THREE.MathUtils.smoothstep(sm.arc, 0, 9),
            THREE.MathUtils.smoothstep(MOUNTAIN_ROAD_LENGTH - sm.arc, 0, 9)
          );
          const yB2 = yA + (yB - yA) * endFade;
          verts.push(sm.x + nx * offA, roadY + yA, sm.z + nz * offA);
          verts.push(sm.x + nx * offB, roadY + yB2, sm.z + nz * offB);
          if (i > 0) {
            const a = (i - 1) * 2;
            idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, mat);
        mesh.receiveShadow = true;
        g.add(mesh);
      };
      const wallMat = new THREE.MeshStandardMaterial({ color: '#6e6257', roughness: 0.95, side: THREE.DoubleSide });
      const apronMat2 = new THREE.MeshStandardMaterial({ color: '#7d8f5f', roughness: 1, side: THREE.DoubleSide });
      for (const side of [-1, 1]) {
        strip(side * MOUNTAIN_SHOULDER_HALF, 0.0, side * MOUNTAIN_SHOULDER_HALF, -3.4, wallMat);
        strip(side * MOUNTAIN_SHOULDER_HALF, -0.05, side * 7.8, -2.7, apronMat2);
      }

      // 車道方向箭頭：每約 26m 一組，左右車道各指自己行進方向
      const arrowMat = new THREE.MeshStandardMaterial({
        color: '#eef0e6', roughness: 0.6,
        emissive: new THREE.Color('#77776c'), emissiveIntensity: 0.3,
      });
      for (let arc = 14; arc < MOUNTAIN_ROAD_LENGTH - 8; arc += 26) {
        const p = mountainRoadPointAtArc(arc);
        for (const up of [true, false]) {
          const s = (up ? 1 : -1) * MOUNTAIN_LANE_CENTER_OFFSET;
          const ax = p.x - p.dz * s;
          const az = p.z + p.dx * s;
          const arrow = new THREE.Group();
          const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.03, 1.7), arrowMat);
          shaft.position.z = 0.35;
          arrow.add(shaft);
          // 扁平三角箭頭（Shape 在 XZ 平面，指本地 -Z 行進方向）
          const tri = new THREE.Shape();
          tri.moveTo(0, 1.55);
          tri.lineTo(0.68, 0.45);
          tri.lineTo(-0.68, 0.45);
          tri.closePath();
          const headGeo = new THREE.ShapeGeometry(tri);
          headGeo.rotateX(-Math.PI / 2); // shape +Y -> 本地 -Z（行進方向），法線朝上
          const head = new THREE.Mesh(headGeo, arrowMat);
          head.position.y = 0.02;
          arrow.add(head);
          arrow.position.set(ax, getMountainRoadHeightAtArc(arc) + 0.12, az);
          const dirx = up ? p.dx : -p.dx;
          const dirz = up ? p.dz : -p.dz;
          arrow.rotation.y = Math.atan2(-dirx, -dirz);
          g.add(arrow);
        }
      }

      // 貓眼反光標：中央雙黃線兩側每 8m，夜間車燈下引導彎道
      const catEyeMat = new THREE.MeshStandardMaterial({
        color: '#ffd76a', emissive: new THREE.Color('#f5a623'), emissiveIntensity: 1.6, roughness: 0.3,
      });
      const catEyeGeo = new THREE.BoxGeometry(0.16, 0.07, 0.16);
      for (let arc = 6; arc < MOUNTAIN_ROAD_LENGTH - 4; arc += 8) {
        const p = mountainRoadPointAtArc(arc);
        for (const off of [-0.42, 0.42]) {
          const x = p.x - p.dz * off;
          const z = p.z + p.dx * off;
          const m = new THREE.Mesh(catEyeGeo, catEyeMat);
          m.position.set(x, getMountainRoadHeightAtArc(arc) + 0.13, z);
          g.add(m);
        }
      }

      // 金屬護欄：兩側路肩外，銀色波形樑＋立柱＋紅白反光片
      const railMat = new THREE.MeshStandardMaterial({ color: '#d3d8de', roughness: 0.35, metalness: 0.75, emissive: new THREE.Color('#3a4048'), emissiveIntensity: 0.35 });
      const postMat = std('#7d858e', 0.5, 0.6);
      const reflRed = new THREE.MeshStandardMaterial({
        color: '#e23b2e', emissive: new THREE.Color('#c81e12'), emissiveIntensity: 1.5, roughness: 0.3,
      });
      const reflWhite = new THREE.MeshStandardMaterial({
        color: '#f4f6f8', emissive: new THREE.Color('#cfd8e2'), emissiveIntensity: 1.2, roughness: 0.3,
      });
      for (const side of [-1, 1]) {
        let prev: THREE.Vector3 | null = null;
        let prevArc = 0;
        for (let arc = 2; arc <= MOUNTAIN_ROAD_LENGTH - 2; arc += 2) {
          const p = mountainRoadPointAtArc(arc);
          const x = p.x - p.dz * MOUNTAIN_GUARDRAIL_OFFSET * side;
          const z = p.z + p.dx * MOUNTAIN_GUARDRAIL_OFFSET * side;
          const y = getMountainRoadHeightAtArc(arc) - 0.05;
          if (guardrailGap(arc, side)) { prev = null; continue; }
          if (Math.round(arc) % 4 === 0) {
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.78, 0.14), postMat);
            post.position.set(x, y + 0.39, z);
            post.castShadow = true;
            g.add(post);
            // 反光片面向車道（上山右側紅、下山側白，夜間分向）
            const refl = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.04), side > 0 ? reflRed : reflWhite);
            const ix = p.x - p.dz * (MOUNTAIN_GUARDRAIL_OFFSET - 0.12) * side;
            const iz = p.z + p.dx * (MOUNTAIN_GUARDRAIL_OFFSET - 0.12) * side;
            refl.position.set(ix, y + 0.72, iz);
            refl.rotation.y = Math.atan2(p.dx, p.dz);
            g.add(refl);
          }
          const top = new THREE.Vector3(x, y + 0.66, z);
          if (prev && arc - prevArc <= 2.5) {
            const mid = prev.clone().add(top).multiplyScalar(0.5);
            const len = prev.distanceTo(top) + 0.06;
            const beam = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.34, len), railMat);
            beam.position.copy(mid);
            beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), top.clone().sub(prev).normalize());
            beam.castShadow = true;
            g.add(beam);
            const beam2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, len), railMat);
            beam2.position.set(mid.x, mid.y - 0.34, mid.z);
            beam2.quaternion.copy(beam.quaternion);
            g.add(beam2);
          }
          prev = top;
          prevArc = arc;
        }
      }

      // 彎道反光標誌：每個髮夾彎外側黃底黑箭頭，雙面（上下山都看得到）
      const chevronTexture = (right: boolean): THREE.CanvasTexture => {
        const c = document.createElement('canvas');
        c.width = 384;
        c.height = 192;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#f7b500';
        ctx.fillRect(0, 0, 384, 192);
        ctx.strokeStyle = '#1c1c1c';
        ctx.lineWidth = 12;
        ctx.strokeRect(8, 8, 368, 176);
        ctx.fillStyle = '#1c1c1c';
        for (let i = 0; i < 3; i++) {
          const cx = 78 + i * 114;
          ctx.beginPath();
          if (right) {
            ctx.moveTo(cx - 34, 34); ctx.lineTo(cx + 38, 96); ctx.lineTo(cx - 34, 158);
            ctx.lineTo(cx - 34, 118); ctx.lineTo(cx + 2, 96); ctx.lineTo(cx - 34, 74);
          } else {
            ctx.moveTo(cx + 34, 34); ctx.lineTo(cx - 38, 96); ctx.lineTo(cx + 34, 158);
            ctx.lineTo(cx + 34, 118); ctx.lineTo(cx - 2, 96); ctx.lineTo(cx + 34, 74);
          }
          ctx.closePath();
          ctx.fill();
        }
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
      };
      const bendFracs = [0.16, 0.34, 0.52, 0.7, 0.86];
      for (const frac of bendFracs) {
        const arc = MOUNTAIN_ROAD_LENGTH * frac;
        const before = mountainRoadPointAtArc(Math.max(0, arc - 7));
        const after = mountainRoadPointAtArc(Math.min(MOUNTAIN_ROAD_LENGTH, arc + 7));
        const cross = before.dz * after.dx - before.dx * after.dz;
        const side = -1; // 螺旋彎道外側
        const p = mountainRoadPointAtArc(arc);
        const sx = p.x - p.dz * 6.9 * side;
        const sz = p.z + p.dx * 6.9 * side;
        const sy = getMountainRoadHeightAtArc(arc) - 0.6;
        for (const px of [-0.85, 0.85]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.9, 7), postMat);
          post.position.set(
            sx + Math.cos(Math.atan2(-before.dx, -before.dz)) * px,
            sy + 0.95,
            sz - Math.sin(Math.atan2(-before.dx, -before.dz)) * px
          );
          post.castShadow = true;
          g.add(post);
        }
        const boardMat = new THREE.MeshStandardMaterial({
          map: chevronTexture(cross < 0), roughness: 0.45,
          emissive: new THREE.Color('#7a5600'), emissiveIntensity: 0.35,
        });
        const board = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.15, 0.08), boardMat);
        board.position.set(sx, sy + 1.75, sz);
        board.rotation.y = Math.atan2(-before.dx, -before.dz);
        board.castShadow = true;
        g.add(board);
      }
    }

    // --- 環山公路出入口銜接＋沿途路標風景（2026-12-14 Mo）---
    {
      // 出入口瀝青 apron：山腳接海岸路、山頂接營地停車區，轉彎不跳土路
      // 山腳接口鋪平：碎石扇形坪貼齊海岸路與雙線道高，不再用
      // 黑色圓盤壓在路口（Mo：接口亂、鋪平路面移除雜物）。
      {
        const p = mountainRoadPointAtArc(0);
        const apron = new THREE.Mesh(
          new THREE.CylinderGeometry(6.4, 6.7, 0.07, 28),
          std('#8d7d64', 0.98)
        );
        apron.position.set(p.x, getMountainRoadHeightAtArc(0) - 0.015, p.z);
        apron.receiveShadow = true;
        g.add(apron);
      }
      // 入口大路標（山腳）：環山公路＋山頂距離；出口路標（山頂）：回沙灘距離
      const total = Math.round(MOUNTAIN_ROAD_LENGTH);
      const entry = mountainRoadPointAtArc(5);
      // 路牌退到護欄外約 5m 並縮小（Mo：沙灘出口路牌擋住路）
      makeSign(entry.x + entry.dz * 9.8, entry.z - entry.dx * 9.8,
        Math.atan2(-entry.dx, -entry.dz), ['⛰ 環山公路', `山頂露營場 ↑ ${total}m`], 0.92);
      // 沿途不另立風景牌（Mo：亂七八糟的東西拿走，里程牌已足夠）
      // 路邊花草：護欄外側交錯花叢（粉／黃／白），風景不擋路
      const flowerMats = ['#e88bb0', '#f2c14e', '#f5f0e6', '#b48ce0'].map((c) => std(c, 0.8));
      const leafMat = std('#4d7a36', 0.9);
      let fi = 0;
      for (let arc = 10; arc < MOUNTAIN_ROAD_LENGTH - 6; arc += 9) {
        const p = mountainRoadPointAtArc(arc);
        const side = fi % 2 === 0 ? 1 : -1;
        fi++;
        if (guardrailGap(arc, side)) continue;
        const bx = p.x - p.dz * 6.3 * side;
        const bz = p.z + p.dx * 6.3 * side;
        for (let k = 0; k < 7; k++) {
          const ox = Math.sin(arc * 3.1 + k * 2.4) * 1.1;
          const oz = Math.cos(arc * 2.3 + k * 1.7) * 1.1;
          const x = bx + ox;
          const z = bz + oz;
          const y = getTerrainHeight(x, z);
          const bush = new THREE.Mesh(new THREE.SphereGeometry(0.34, 8, 6), leafMat);
          bush.position.set(x, y + 0.24, z);
          bush.scale.y = 0.72;
          g.add(bush);
          const flower = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), flowerMats[(fi + k) % flowerMats.length]);
          flower.position.set(x, y + 0.52, z);
          g.add(flower);
        }
      }
    }

    // --- 里程路標：弧長 1/4、1/2、3/4，寫明距山頂／海邊剩餘公尺 ---
    for (const frac of [0.25, 0.5, 0.75]) {
      const arc = MOUNTAIN_ROAD_LENGTH * frac;
      const p = milestoneSignPos(frac); // 護欄外側 5.7m
      const sx = p.x;
      const sz = p.z;
      const toSummit = Math.round(MOUNTAIN_ROAD_LENGTH - arc);
      const toBeach = Math.round(arc);
      // 板面朝向來車（上山方向的反面），背面給下山車看
      makeSign(sx, sz, Math.atan2(-p.dx, -p.dz), [
        `⛰ 山頂 ↑ ${toSummit}m`,
        `🏖 海邊 ↓ ${toBeach}m`,
      ], 0.92);
    }

    // --- 半山觀景停靠區：碎石平台＋P 標記＋木牌＋山谷側護欄＋長椅 ---
    {
      const { x, z } = VIEWPOINT_PARK;
      const y = getTerrainHeight(x, z);
      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(4.2, 4.5, 0.22, 24),
        std('#b3a284', 0.95)
      );
      pad.position.set(x, y + 0.02, z);
      pad.receiveShadow = true;
      g.add(pad);
      this.addParkingMarking(x, z, y + 0.16, Math.atan2(20, 12), 'P');
      makeSign(VIEWPOINT_SIGN.x, VIEWPOINT_SIGN.z, Math.PI * 0.85, [
        '📸 山路觀景點',
        '停車下車拍照',
      ]);
      // 東側木護欄（進出路線繞南/北/西，東側淨空不擋車）
      const railMat = std(WOOD_DARK, 0.9);
      for (let i = -3; i <= 3; i++) {
        const px = x + 7.1 - Math.abs(i) * 0.22;
        const pz = z + i * 1.35;
        const py = getTerrainHeight(px, pz);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.05, 7), railMat);
        post.position.set(px, py + 0.52, pz);
        post.castShadow = true;
        g.add(post);
      }
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 8.4), railMat);
      rail.position.set(x + 7.1, getTerrainHeight(x + 7.1, z) + 1.0, z);
      g.add(rail);
      // 長椅（暖木＋鼠尾草腳架）
      const bench = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.09, 0.5), std(WOOD, 0.9));
      seat.position.y = 0.48;
      bench.add(seat);
      const backrest = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.42, 0.07), std(WOOD, 0.9));
      backrest.position.set(0, 0.85, -0.24);
      backrest.rotation.x = -0.16;
      bench.add(backrest);
      for (const s of [-0.8, 0.8]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.48, 0.44), std(SAGE, 0.8, 0.2));
        leg.position.set(s, 0.24, 0);
        bench.add(leg);
      }
      bench.position.set(x + 5.4, getTerrainHeight(x + 5.4, z - 1.5) + 0.1, z - 1.5);
      bench.rotation.y = Math.PI / 2;
      bench.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = true;
      });
      g.add(bench);
    }

    // --- 兩端營地停車位：白線框＋P＋角落三角錐 ---
    this.addParkingSpot(BEACH_PARK_POS.x, BEACH_PARK_POS.z, 0.5);
    // 山頂單格框線由 mountain.ts 架橋平台統一繪製，不重複疊線。

    // --- 抵達引導箭頭（琥珀色浮動錐＋地面光圈，main 控制顯示目標）---
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.85, 1.7, 20),
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: new THREE.Color('#b45309'),
        emissiveIntensity: 0.85,
        roughness: 0.4,
      })
    );
    cone.rotation.x = Math.PI;
    cone.position.y = 3.4;
    this.guide.add(cone);
    this.guideRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.5, 0.09, 10, 40),
      new THREE.MeshStandardMaterial({
        color: '#fbbf24',
        emissive: new THREE.Color('#d97706'),
        emissiveIntensity: 1.1,
        roughness: 0.4,
      })
    );
    this.guideRing.rotation.x = Math.PI / 2;
    this.guideRing.position.y = 0.25;
    this.guide.add(this.guideRing);
    this.guide.visible = false;
    g.add(this.guide);

    scene.add(g);
  }

  /** 地面停車格白線＋中央 P（貼地平面，隨地形高度）。 */
  private addParkingMarking(x: number, z: number, y: number, yaw: number, label: string): void {
    const grp = new THREE.Group();
    const lineMat = new THREE.MeshStandardMaterial({ color: '#fdf6e3', roughness: 0.7 });
    const W = 3.1;
    const L = 6.2;
    const mkLine = (w: number, l: number, ox: number, oz: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, l), lineMat);
      m.position.set(ox, 0, oz);
      m.receiveShadow = true;
      grp.add(m);
    };
    mkLine(0.16, L, -W / 2, 0);
    mkLine(0.16, L, W / 2, 0);
    mkLine(W, 0.16, 0, -L / 2);
    mkLine(W, 0.16, 0, L / 2);
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'rgba(253,246,227,0.92)';
    ctx.font = 'bold 96px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 64, 70);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const pPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 1.5),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    );
    pPlane.rotation.x = -Math.PI / 2;
    pPlane.position.y = 0.035;
    grp.add(pPlane);
    grp.position.set(x, y, z);
    grp.rotation.y = yaw;
    this.group.add(grp);
  }

  /** 沙灘停車位四角三角錐座標（建模與碰撞共用，避免人車穿錐）。 */
  private beachConePositions(): { x: number; z: number }[] {
    const yaw = 0.5;
    return ([[-3.8, -5.0], [3.8, -5.0], [-3.8, 5.0], [3.8, 5.0]] as const).map(([ox, oz]) => ({
      x: BEACH_PARK_POS.x + ox * Math.cos(yaw) + oz * Math.sin(yaw),
      z: BEACH_PARK_POS.z - ox * Math.sin(yaw) + oz * Math.cos(yaw),
    }));
  }

  private addParkingSpot(x: number, z: number, yaw: number, cones = true): void {
    const y = getTerrainHeight(x, z);
    this.addParkingMarking(x, z, y + 0.045, yaw, 'P'); // 貼地標線，車輪不陷
    if (!cones) return;
    // 角落三角錐（橘白）；座標與 getObstacles 共用同一份。
    for (const { x: cx, z: cz } of this.beachConePositions()) {
      const cy = getTerrainHeight(cx, cz);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.55, 12), std('#e8641c', 0.7));
      cone.position.set(cx, cy + 0.28, cz);
      cone.castShadow = true;
      this.group.add(cone);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.175, 0.12, 12), std(CREAM, 0.7));
      band.position.set(cx, cy + 0.3, cz);
      this.group.add(band);
    }
  }

  /** 全域碰撞障礙：里程路標桿、觀景點木牌/長椅/護欄、停車格三角錐。 */
  public getObstacles(): Obstacle[] {
    const obs: Obstacle[] = [
      { x: VIEWPOINT_SIGN.x, z: VIEWPOINT_SIGN.z, radius: 0.34, label: '觀景點木牌' },
      { x: VIEWPOINT_PARK.x + 5.4, z: VIEWPOINT_PARK.z - 1.5, radius: 0, hw: 0.32, hl: 0.98, label: '長椅' },
      { x: VIEWPOINT_PARK.x + 7.1, z: VIEWPOINT_PARK.z, radius: 0, hw: 0.14, hl: 4.2, label: '觀景護欄' },
      ...this.beachConePositions().map((pt) => ({ ...pt, radius: 0.24, label: '停車格三角錐' })),
    ];
    for (const frac of [0.25, 0.5, 0.75]) {
      const pt = milestoneSignPos(frac);
      obs.push({ x: pt.x, z: pt.z, radius: 0.34, label: '里程路標' });
    }
    // 環山公路出入口與風景路標桿（與建模同一位置公式）
    {
      const entry = mountainRoadPointAtArc(5);
      obs.push({ x: entry.x + entry.dz * 9.8, z: entry.z - entry.dx * 9.8, radius: 0.34, label: '環山公路路標' });
    }
    // 雙線道金屬護欄：每 6m 一段 OBB（與建模同一缺口邏輯），
    // 人車撞到停住滑開，不穿出路外。
    for (const side of [-1, 1]) {
      for (let arc = 6; arc < MOUNTAIN_ROAD_LENGTH - 3; arc += 6) {
        if (guardrailGap(arc, side)) continue;
        const p = mountainRoadPointAtArc(arc);
        obs.push({
          x: p.x - p.dz * MOUNTAIN_GUARDRAIL_OFFSET * side,
          z: p.z + p.dx * MOUNTAIN_GUARDRAIL_OFFSET * side,
          radius: 0,
          hw: 0.16,
          hl: 3.1,
          yaw: Math.atan2(p.dx, p.dz),
          label: '山路護欄',
          minY: getMountainRoadHeightAtArc(arc) - 0.1,
          maxY: getMountainRoadHeightAtArc(arc) + 0.9,
        });
      }
    }
    return obs;
  }

  /** 引導箭頭指向目標停車位；target=null 隱藏。elapsed 驅動浮動動畫。 */
  public updateGuide(elapsed: number, target: { x: number; z: number } | null): void {
    if (!target) {
      this.guide.visible = false;
      return;
    }
    this.guide.visible = true;
    const y = getSurfaceHeight(target.x, target.z);
    this.guide.position.set(target.x, y + Math.sin(elapsed * 2.4) * 0.28, target.z);
    this.guide.rotation.y = elapsed * 0.9;
    const s = 1 + Math.sin(elapsed * 3.2) * 0.07;
    this.guideRing.scale.set(s, s, 1);
  }

  public get guideVisible(): boolean {
    return this.guide.visible;
  }
}

// ---------------------------------------------------------------------------
// 出發前收拾清單：坐上駕駛座、營地還有裝備未收時跳出。
// 大按鈕（觸控）、✕ 可關、引導手指點「一鍵收回」；
// 「堅持出發」明示裝備留在原營地不會遺失。
// ---------------------------------------------------------------------------
export interface DeparturePackCallbacks {
  onCollectAll: () => void;
  onInsist: () => void;
  onClose: () => void;
}

export class DeparturePackUI {
  private root: HTMLDivElement;
  private listEl: HTMLUListElement;
  private subEl: HTMLParagraphElement;
  private openFlag = false;

  constructor(callbacks: DeparturePackCallbacks) {
    if (!document.getElementById('departure-pack-style')) {
      const style = document.createElement('style');
      style.id = 'departure-pack-style';
      style.textContent = `
#departure-pack{position:fixed;inset:0;z-index:86;display:none;align-items:center;justify-content:center;background:rgba(8,18,16,.45);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);font-family:system-ui,-apple-system,"PingFang TC","Microsoft JhengHei",sans-serif}
#departure-pack.open{display:flex}
.dp-card{position:relative;width:min(480px,92vw);max-height:88vh;overflow:auto;background:rgba(255,251,240,.97);border:2px solid #d9c9a3;border-radius:24px;padding:22px 22px 18px;color:#3d2f1a;box-shadow:0 24px 70px rgba(0,0,0,.45)}
.dp-title{font-size:23px;font-weight:900;margin:0 44px 4px 0}
.dp-sub{font-size:15px;line-height:1.55;color:#6b5a3e;margin:0 0 12px}
.dp-list{list-style:none;margin:0 0 16px;padding:12px 14px;background:#f3ead2;border-radius:16px;font-size:17px;font-weight:700;line-height:1.9}
.dp-close{position:absolute;top:12px;right:12px;width:46px;height:46px;border:0;border-radius:999px;background:#e7dcc0;color:#5d4126;font-size:20px;font-weight:900;cursor:pointer}
.dp-btn{position:relative;display:block;width:100%;min-height:58px;border:0;border-radius:16px;font-size:18px;font-weight:900;cursor:pointer;margin-top:10px;padding:12px 14px}
.dp-btn:active{transform:scale(.97)}
.dp-collect{background:#2f7d4f;color:#f2fff6;box-shadow:0 8px 22px rgba(47,125,79,.4)}
.dp-insist{background:#fff;border:2px solid #c9b586;color:#7a5a38}
.dp-self{background:transparent;color:#6b5a3e;font-size:16px;min-height:50px}
.dp-finger{position:absolute;right:16px;top:-14px;font-size:30px;animation:dp-tap 1.1s ease-in-out infinite;pointer-events:none}
@keyframes dp-tap{0%,100%{transform:translateY(0) rotate(-8deg)}50%{transform:translateY(7px) rotate(-8deg) scale(.92)}}
@media(max-width:640px){.dp-title{font-size:20px}.dp-btn{font-size:16px;min-height:54px}.dp-list{font-size:16px}}`;
      document.head.appendChild(style);
    }
    this.root = document.createElement('div');
    this.root.id = 'departure-pack';
    this.root.innerHTML = `
      <div class="dp-card" role="dialog" aria-label="出發前收拾提醒">
        <button class="dp-close" type="button" aria-label="關閉收拾提醒">✕</button>
        <h2 class="dp-title">🧺 出發前收拾一下？</h2>
        <p class="dp-sub"></p>
        <ul class="dp-list"></ul>
        <button class="dp-btn dp-collect" type="button"><span class="dp-finger">👆</span>🧺 一鍵全部收回庫存，帶去新營地</button>
        <button class="dp-btn dp-insist" type="button">🚐 堅持出發（裝備留在原營地，回來還在）</button>
        <button class="dp-btn dp-self" type="button">先下車自己慢慢收</button>
      </div>`;
    document.body.appendChild(this.root);
    this.listEl = this.root.querySelector('.dp-list') as HTMLUListElement;
    this.subEl = this.root.querySelector('.dp-sub') as HTMLParagraphElement;
    const bind = (sel: string, fn: () => void) => {
      const btn = this.root.querySelector(sel) as HTMLButtonElement;
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    };
    bind('.dp-collect', callbacks.onCollectAll);
    bind('.dp-insist', callbacks.onInsist);
    bind('.dp-self', callbacks.onClose);
    bind('.dp-close', callbacks.onClose);
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) callbacks.onClose();
    });
  }

  public show(items: string[], destName: string, distanceM: number): void {
    this.subEl.textContent =
      `營地裡還有東西沒收。收好再開山路去${destName}（沿路約 ${Math.round(distanceM)} 公尺），` +
      '到新營地就能從底部裝備選單再擺出來。';
    this.listEl.innerHTML = items.map((t) => `<li>• ${t}</li>`).join('');
    this.root.classList.add('open');
    this.openFlag = true;
  }

  public hide(): void {
    this.root.classList.remove('open');
    this.openFlag = false;
  }

  public isOpen(): boolean {
    return this.openFlag;
  }
}
