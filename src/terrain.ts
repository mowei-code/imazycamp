import * as THREE from 'three';
import type { SurfaceType } from './types';

export const WORLD_HALF = 115;
export const WATER_LEVEL = 0.0;

/**
 * Coastal road centerline Z coordinate as a gentle winding curve along X.
 */
export function getRoadCenterZ(x: number): number {
  return -2.5 + Math.sin(x * 0.035) * 6.5 + Math.cos(x * 0.018) * 3.0;
}

/**
 * Shoreline Z coordinate (where terrain crosses Y = 0 into the ocean).
 */
export function getShoreZ(x: number): number {
  return 31.0 + Math.sin(x * 0.04) * 5.0 + Math.cos(x * 0.022) * 3.2;
}

/**
 * 黃金海岸產業道路縱斷面（2026-12-30 Mo 全面整頓）：
 * 聯絡小路匯入點 x=88 高 2.22m，往西用 41m 長緩坡降到
 * 智慧停車場／前庭坪面 1.85m；場前與往營地段全程同高，
 * 不再在停車場東西邊緣突然掉 0.55m。高度只隨 x 變化，
 * 車道橫向零坡度，左右輪同高、不再左右搖晃像要翻車。
 */
export function getGoldenCoastRoadHeight(x: number): number {
  if (x >= 84) return 2.22;
  if (x <= 47) return 1.85;
  const u = (84 - x) / 37;
  const sm = u * u * (3 - 2 * u);
  return 2.22 + (1.85 - 2.22) * sm;
}

/** 產業道路南轉進金黃沙灘營地停車位的支線中心線。 */
export const GOLDEN_BEACH_ACCESS_POINTS: [number, number][] = [
  [15, 3.8], [11, 7.2], [7.5, 10.2], [5, 12], [3.2, 16.5], [2, 21.5],
];
const GOLDEN_BEACH_ACCESS_SEG_LENS: number[] = [];
let goldenBeachAccessLength = 0;
for (let i = 0; i < GOLDEN_BEACH_ACCESS_POINTS.length - 1; i++) {
  const [ax, az] = GOLDEN_BEACH_ACCESS_POINTS[i];
  const [bx, bz] = GOLDEN_BEACH_ACCESS_POINTS[i + 1];
  const len = Math.hypot(bx - ax, bz - az);
  GOLDEN_BEACH_ACCESS_SEG_LENS.push(len);
  goldenBeachAccessLength += len;
}
/** 營地支線最近距離與沿線進度；高度由產業道路 1.85m 緩降到停車位 1.12m。 */
export function getGoldenBeachAccessProgress(x: number, z: number): { dist: number; height: number } {
  let bestDist = Infinity;
  let bestArc = 0;
  let acc = 0;
  for (let i = 0; i < GOLDEN_BEACH_ACCESS_POINTS.length - 1; i++) {
    const [ax, az] = GOLDEN_BEACH_ACCESS_POINTS[i];
    const [bx, bz] = GOLDEN_BEACH_ACCESS_POINTS[i + 1];
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const u = lenSq > 0 ? THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
    const d = Math.hypot(x - (ax + dx * u), z - (az + dz * u));
    if (d < bestDist) {
      bestDist = d;
      bestArc = acc + GOLDEN_BEACH_ACCESS_SEG_LENS[i] * u;
    }
    acc += GOLDEN_BEACH_ACCESS_SEG_LENS[i];
  }
  const u = THREE.MathUtils.clamp(bestArc / goldenBeachAccessLength, 0, 1);
  // 路口前段先與產業道路／前庭同高，離開停車場坪面後才緩降，
  // 支線收坡不拉低智慧停車場西緣、車輪不陷進瀝青坪。
  const v = THREE.MathUtils.clamp((u - 0.16) / 0.84, 0, 1);
  const sm = v * v * (3 - 2 * v);
  return { dist: bestDist, height: 1.85 + (1.12 - 1.85) * sm };
}

// --- Mountain campsite (second scene, same art style: grass / pine / rock / dirt road) ---
export const MOUNTAIN_CAMP = { x: -50, z: -68 }; // 螺旋內側陸地營地（離大馬路出口，泥土路進場）
export const MOUNTAIN_OVERLOOK = { x: -55, z: -52.5 }; // 擴大後南側木棧觀景台，遠離車輛通道
export const MOUNTAIN_PARK = { x: -50, z: -74.5 }; // 營地內單格：入口西側獨立停車灣，不佔智慧場通道
/** 環山公路出口 → 山頂營地的泥土路（像金色沙灘進場，營地離大馬路安靜安全）。 */
export const MOUNTAIN_DIRT_ROAD: [number, number][] = [[-42, -80], [-43.2, -77.6], [-44.6, -75.4], [-47.2, -74.6], [-50, -74.5]];
export const MOUNTAIN_VIEWPOINT_PARK = { x: -21.6, z: -54.8 }; // 螺旋外側觀景停靠
/** 環山盤旋公路（2026-12-14 Mo：整條重新做，盤旋繞圈下降）。
 *  中心線是一條連續螺旋：海岸路口引道 → 繞山體 1.5 圈（半徑
 *  34m 收至 11.7m）→ 山頂停車位。相鄰圈層徑向間距約 15m，
 *  路面、標線、護欄、地形淨空、自動駕駛共用同一中心線與
 *  弧長高度，路面一體成形不破碎、地形不穿路面、車不掉山谷。 */
const SPIRAL_CENTER = { x: -48, z: -70 };
const SPIRAL_START_DEG = 120;
const SPIRAL_END_DEG = 661; // 120 + 541°（1.5 圈）→ 山頂停車位方向
const SPIRAL_R0 = 34;
const SPIRAL_R1 = 11.7;
function buildMountainRoadPoints(): [number, number][] {
  const pts: [number, number][] = [];
  const startRad = (SPIRAL_START_DEG * Math.PI) / 180;
  const spiralStart: [number, number] = [
    SPIRAL_CENTER.x + SPIRAL_R0 * Math.cos(startRad),
    SPIRAL_CENTER.z + SPIRAL_R0 * Math.sin(startRad),
  ];
  // 引道：海岸路口 (-62,-6) 三次貝茲接螺旋起點，末端切線對齊螺旋切線
  const tangent: [number, number] = [-Math.sin(startRad), Math.cos(startRad)];
  const p0: [number, number] = [-62, -6];
  const p1: [number, number] = [-62, -19];
  const p2: [number, number] = [spiralStart[0] - tangent[0] * 13, spiralStart[1] - tangent[1] * 13];
  for (let i = 0; i < 14; i++) {
    const u = i / 14;
    const v = 1 - u;
    pts.push([
      v * v * v * p0[0] + 3 * v * v * u * p1[0] + 3 * v * u * u * p2[0] + u * u * u * spiralStart[0],
      v * v * v * p0[1] + 3 * v * v * u * p1[1] + 3 * v * u * u * p2[1] + u * u * u * spiralStart[1],
    ]);
  }
  for (let deg = SPIRAL_START_DEG; deg <= SPIRAL_END_DEG; deg += 5) {
    const u = (deg - SPIRAL_START_DEG) / (SPIRAL_END_DEG - SPIRAL_START_DEG);
    const r = SPIRAL_R0 + (SPIRAL_R1 - SPIRAL_R0) * u;
    const rad = (deg * Math.PI) / 180;
    pts.push([SPIRAL_CENTER.x + r * Math.cos(rad), SPIRAL_CENTER.z + r * Math.sin(rad)]);
  }
  // 公路終點在出口 (-42,-80)；之後是泥土路進營地，不鋪瀝青。
  return pts;
}
export const MOUNTAIN_ROAD_POINTS: [number, number][] = buildMountainRoadPoints();
/** 雙線道幾何（公尺）：每車道 3.3m（露營車半寬 1.02m，兩車交會餘裕足夠），
 *  車道外加 0.85m 路肩，護欄在路肩外。 */
export const MOUNTAIN_LANE_WIDTH = 3.3;
export const MOUNTAIN_CARRIAGEWAY_HALF = MOUNTAIN_LANE_WIDTH; // 中央雙黃線到白邊線
export const MOUNTAIN_SHOULDER_HALF = 4.15; // 含路肩的鋪面半寬
export const MOUNTAIN_LANE_CENTER_OFFSET = MOUNTAIN_LANE_WIDTH / 2; // 靠右車道中心
export const MOUNTAIN_GUARDRAIL_OFFSET = 4.85;
export const MOUNTAIN_CAMP_HEIGHT = 26;
/**
 * 山頂營地完整土木重整（2026-12-20 Mo）：舊平台只有約 456㎡，
 * 東／南擋土裙邊又壓到下層環山公路。架橋平台東側車輛區、
 * 西側草地營位、南側觀景棧道、北側入口與設施，動線分區
 * 不再全部擠在停車格旁。
 *
 * 入口缺陷修復（2026-12-20 晚）：下層環山公路在平台西南／
 * 西／西北下方爬升到 23–25m，矩形平台西緣與西北角直接壓在
 * 車道包絡上、車頂穿梁穿板。平台改為多邊形：西緣退到
 * x=-60.6、西北角斜切（(-60.6,-70)→(-52,-79)），整片退出
 * 下層車道（中心線外 3.3m 車行道）包絡；南側跨路處橋板
 * 改薄板（底 25.87m），下層車頂（含車頂行李以 2.6m 計）
 * 最小淨空約 0.58m。平台面積約 975㎡，仍為舊平台兩倍以上。
 */
export const MOUNTAIN_CAMP_BOUNDS = { minX: -60.6, maxX: -26, minZ: -79, maxZ: -49 };
export const MOUNTAIN_DECK_RADIUS = 6;
/** 平台多邊形（平面 x,z，順序連續）：北緣→東北圓角→東緣→
 *  東南圓角→南緣→西南圓角→西緣→西北斜切回北緣。
 *  建模（mountain.ts 橋板／邊梁／護欄）與分層高度共用同一形狀，
 *  不再出現「看得見的平台」與「高度判定的平台」不一致。 */
export const MOUNTAIN_DECK_POLYGON: [number, number][] = (() => {
  const poly: [number, number][] = [[-52, -79], [-32, -79]];
  const corner = (cx: number, cz: number, a0: number, a1: number) => {
    for (let a = a0; a <= a1; a += 15) {
      const rad = (a * Math.PI) / 180;
      poly.push([cx + MOUNTAIN_DECK_RADIUS * Math.cos(rad), cz + MOUNTAIN_DECK_RADIUS * Math.sin(rad)]);
    }
  };
  corner(-32, -73, -75, 0); // 東北圓角 → (-26,-73)
  poly.push([-26, -55]);
  corner(-32, -55, 15, 90); // 東南圓角 → (-32,-49)
  poly.push([-54.6, -49]);
  corner(-54.6, -55, 105, 180); // 西南圓角 → (-60.6,-55)
  poly.push([-60.6, -70]);
  return poly; // 斜切邊 (-60.6,-70)→(-52,-79) 閉合
})();
export const MOUNTAIN_DECK_AREA = (() => {
  let a = 0;
  const p = MOUNTAIN_DECK_POLYGON;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i];
    const [x2, z2] = p[(i + 1) % p.length];
    a += x1 * z2 - x2 * z1;
  }
  return Math.abs(a) / 2;
})();
/** 原有山體核心（只供地形貼圖／土方收坡；擴大區是架橋面，不是填土牆）。 */
export const MOUNTAIN_CAMP_CORE_BOUNDS = { minX: -60, maxX: -33.2, minZ: -77, maxZ: -60 };
/** 平台平面判定（多邊形）：下層道路與上層營地在平面上重疊，
 *  高度必須依目前所在層判定，不能只用單值地形高度。 */
export function isSummitDeck(x: number, z: number): boolean {
  const b = MOUNTAIN_CAMP_BOUNDS;
  if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return false;
  let inside = false;
  const p = MOUNTAIN_DECK_POLYGON;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i];
    const [xj, zj] = p[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
/** 營地東側五格停車場：格心 x=-36.5，車長方向東西向，西側留寬通道。
 *  格寬 2.9m、格深 6.4m；格後保留充電座與行人淨空。 */
export const MOUNTAIN_PARKING_STALLS: { x: number; z: number }[] = [
  { x: -36.5, z: -71.0 }, { x: -36.5, z: -68.1 }, { x: -36.5, z: -65.2 },
  { x: -36.5, z: -62.3 }, { x: -36.5, z: -59.4 },
];

// --- New scenery (2026-12-11, drone views) — same art style: grass / pine / rock / water ---
/** Mountain lake + waterfall, east foothills (visible from the drone, walkable to the shore). */
export const LAKE_CENTER = { x: 72, z: -62 };
export const LAKE_WATER_Y = 4.6;
export const LAKE_BED_Y = 3.2;
/** Rocky bluff the waterfall pours over, on the lake's north rim. */
export const WATERFALL_BLUFF = { x: 72, z: -80 };
/** Coastal cliff headland + lighthouse, far west end of the beach. */
export const LIGHTHOUSE_HEADLAND = { x: -102, z: 12 };
export const LIGHTHOUSE_POS = { x: -102, z: 10 };
/** Flower meadow, east of the beach camp and north of the coastal road. */
export const MEADOW_CENTER = { x: 48, z: -30 };
/** Dense eastern pine forest patch. */
export const FOREST_CENTER = { x: 92, z: -30 };

/** Distance to the mountain road polyline and progress along it (t = 0 junction, 1 summit). */
export function getMountainRoadDistanceAndT(x: number, z: number): { dist: number; t: number } {
  let bestDist = Infinity;
  let bestT = 0;
  const pts = MOUNTAIN_ROAD_POINTS;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const u = lenSq > 0 ? THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
    const px = ax + dx * u;
    const pz = az + dz * u;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestDist) {
      bestDist = d;
      bestT = (i + u) / (pts.length - 1);
    }
  }
  return { dist: bestDist, t: bestT };
}

export function getMountainRoadDistance(x: number, z: number): number {
  return getMountainRoadDistanceAndT(x, z).dist;
}

// --- Arc-length progress along the mountain road (phase 2 navigation) ---
// The legacy t above is segment-index normalised and still drives road
// height / terrain blending, so its feel is untouched. Navigation needs
// real metres: cumulative segment lengths give a remaining distance that
// decreases steadily through the switchbacks instead of straight-line
// distance that goes up and down.
const MOUNTAIN_ROAD_SEG_LENS: number[] = [];
let mountainRoadTotal = 0;
for (let i = 0; i < MOUNTAIN_ROAD_POINTS.length - 1; i++) {
  const [ax, az] = MOUNTAIN_ROAD_POINTS[i];
  const [bx, bz] = MOUNTAIN_ROAD_POINTS[i + 1];
  const len = Math.hypot(bx - ax, bz - az);
  MOUNTAIN_ROAD_SEG_LENS.push(len);
  mountainRoadTotal += len;
}
export const MOUNTAIN_ROAD_LENGTH = mountainRoadTotal;

export interface MountainRoadProgress {
  /** Perpendicular distance to the road centreline (m). */
  dist: number;
  /** Arc length from the coastal junction to the nearest road point (m). */
  arc: number;
  /** Total road length (m). */
  total: number;
  /** Nearest point on the centreline. */
  px: number;
  pz: number;
}

export function getMountainRoadProgress(x: number, z: number): MountainRoadProgress {
  let bestDist = Infinity;
  let bestArc = 0;
  let bestPx = MOUNTAIN_ROAD_POINTS[0][0];
  let bestPz = MOUNTAIN_ROAD_POINTS[0][1];
  let acc = 0;
  const pts = MOUNTAIN_ROAD_POINTS;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const u = lenSq > 0 ? THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
    const px = ax + dx * u;
    const pz = az + dz * u;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestDist) {
      bestDist = d;
      bestArc = acc + MOUNTAIN_ROAD_SEG_LENS[i] * u;
      bestPx = px;
      bestPz = pz;
    }
    acc += MOUNTAIN_ROAD_SEG_LENS[i];
  }
  return { dist: bestDist, arc: bestArc, total: MOUNTAIN_ROAD_LENGTH, px: bestPx, pz: bestPz };
}

/** 弧長 arc 處的中心線座標與上山方向（單位向量）。 */
export function getMountainRoadPointAtArc(arc: number): { x: number; z: number; dx: number; dz: number } {
  let rest = Math.max(0, Math.min(MOUNTAIN_ROAD_LENGTH, arc));
  const pts = MOUNTAIN_ROAD_POINTS;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const len = MOUNTAIN_ROAD_SEG_LENS[i];
    if (rest <= len || i === pts.length - 2) {
      const u = len > 0 ? Math.min(1, rest / len) : 0;
      return { x: ax + (bx - ax) * u, z: az + (bz - az) * u, dx: (bx - ax) / len, dz: (bz - az) / len };
    }
    rest -= len;
  }
  const [lx, lz] = pts[pts.length - 1];
  return { x: lx, z: lz, dx: 0, dz: -1 };
}

/**
 * 靠右行駛的車道中心點：up=true 上山（弧長遞增方向的右側車道），
 * up=false 下山（反方向的右側車道，即中心線另一邊）。自動駕駛與
 * 雙向交會都走這裡，不逆向、不壓中央雙黃線。
 */
export function getMountainLanePoint(arc: number, up: boolean): { x: number; z: number } {
  const p = getMountainRoadPointAtArc(arc);
  // 行進方向 d 的右側法線（xz 平面）= (-dz, dx)
  const s = (up ? 1 : -1) * MOUNTAIN_LANE_CENTER_OFFSET;
  return { x: p.x - p.dz * s, z: p.z + p.dx * s };
}

/** Road surface height: smooth paved climb from ~2 m at the junction to the
 *  26 m summit. Arc-length based with eased ends so the grade is continuous
 *  through every switchback (no kinks at polyline vertices). */
export function getMountainRoadHeightAtArc(arc: number): number {
  const u = THREE.MathUtils.clamp(arc / MOUNTAIN_ROAD_LENGTH, 0, 1);
  const eased = u * u * u * (u * (u * 6 - 15) + 10); // smootherstep
  return 2.0 + 24.0 * (u * 0.7 + eased * 0.3);
}
export function getMountainRoadHeight(x: number, z: number): number {
  const { arc } = getMountainRoadProgress(x, z);
  return getMountainRoadHeightAtArc(arc);
}
/** 觀景休息站中心線弧長（地形走廊壓平用，預先算好不逐點重掃）。 */
const VIEWPOINT_ARC = getMountainRoadProgress(MOUNTAIN_VIEWPOINT_PARK.x, MOUNTAIN_VIEWPOINT_PARK.z).arc;
/**
 * 地形淨空上限：螺旋相鄰圈層上下重疊，任一點的地形不得高於
 * 附近任一圈層路面（離路面越遠允許越高）。逐段檢查 9.5m 內
 * 所有圈層取最小上限，保證山體永遠不穿出路面（Mo 截圖紅圈）。
 */
function mountainClearanceCap(x: number, z: number): number {
  if (x < -92 || x > -8 || z < -108 || z > 4) return Infinity;
  let cap = Infinity;
  let acc = 0;
  const pts = MOUNTAIN_ROAD_POINTS;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const u = lenSq > 0 ? THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
    const d = Math.hypot(x - (ax + dx * u), z - (az + dz * u));
    if (d < 9.5) {
      const roadH = getMountainRoadHeightAtArc(acc + MOUNTAIN_ROAD_SEG_LENS[i] * u);
      const c = roadH - 0.1 + THREE.MathUtils.smoothstep(d, 4.45, 9.5) * 7;
      if (c < cap) cap = c;
    }
    acc += MOUNTAIN_ROAD_SEG_LENS[i];
  }
  return cap;
}


// --- 營地聯絡小路（2026-12-14 Mo：公路接露營場要用正式小路走進去，
// 不要淡入轉場突然衝進營場）---
// 公路南端（x=206, z≈-1478）過門牌後收窄，西彎大弧（R33）轉向、
// 沿 x≈140 走廊北上，再西彎匯入原來營地海岸道路東端（x=88），
// 沿海岸路到金黃沙灘或山路口。路面、護欄/木欄、路標、高度函數、
// 車輛邊界、自動駕駛共用同一條中心線，全程連續開、零 teleport。
export const CONNECTOR_LANE_OFFSET = 1.65; // 靠右車道中心（雙向各一車道）
export const CONNECTOR_HALF_WIDTH = 3.6; // 鋪面半寬（公路 4.7 收窄成小路）
export const CONNECTOR_RAIL_OFFSET = 4.35; // 護欄/木欄位置
export const CONNECTOR_MERGE = { x: 88, z: getRoadCenterZ(88) };

function buildConnectorPoints(): [number, number][] {
  const pts: [number, number][] = [[206, -1426], [206, -1452], [206, -1478]];
  // 南端大彎：圓心 (173,-1478) 半徑 33，從朝 -Z 行駛轉到朝 +Z 北上
  for (let i = 1; i <= 24; i++) {
    const th = (Math.PI * i) / 24;
    pts.push([173 + 33 * Math.cos(th), -1478 - 33 * Math.sin(th)]);
  }
  // 北上走廊：緩彎蛇行（Catmull-Rom），不是一條死直線
  const ctrl: [number, number][] = [
    [140, -1478], [140, -1290], [145, -1040], [138, -790],
    [144, -540], [140, -300], [140, -170], [140, -110],
  ];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const steps = Math.max(4, Math.round(segLen / 14));
    for (let j = 1; j <= steps; j++) {
      const u = j / steps, u2 = u * u, u3 = u2 * u;
      pts.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * u + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * u2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * u3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * u + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u3),
      ]);
    }
  }
  // 匯入海岸路：三次貝茲，起點切線朝 +Z、終點切線對齊海岸路西行方向
  const p0: [number, number] = [140, -110];
  const p1: [number, number] = [140, -45];
  const p3: [number, number] = [CONNECTOR_MERGE.x, CONNECTOR_MERGE.z];
  const p2: [number, number] = [p3[0] + 0.963 * 38, p3[1] - 0.27 * 38];
  for (let i = 1; i <= 30; i++) {
    const u = i / 30, v = 1 - u;
    pts.push([
      v * v * v * p0[0] + 3 * v * v * u * p1[0] + 3 * v * u * u * p2[0] + u * u * u * p3[0],
      v * v * v * p0[1] + 3 * v * v * u * p1[1] + 3 * v * u * u * p2[1] + u * u * u * p3[1],
    ]);
  }
  return pts;
}
export const CONNECTOR_POINTS: [number, number][] = buildConnectorPoints();
const CONNECTOR_SEG_LENS: number[] = [];
let connectorTotal = 0;
for (let i = 0; i < CONNECTOR_POINTS.length - 1; i++) {
  const [ax, az] = CONNECTOR_POINTS[i];
  const [bx, bz] = CONNECTOR_POINTS[i + 1];
  const len = Math.hypot(bx - ax, bz - az);
  CONNECTOR_SEG_LENS.push(len);
  connectorTotal += len;
}
export const CONNECTOR_LENGTH = connectorTotal;
/** 南端大彎弧長範圍（速限/護欄樣式用）。 */
export const CONNECTOR_SOUTH_ARC: [number, number] = [52, 52 + Math.PI * 33];
/** 匯入海岸路曲線弧長起點。 */
export const CONNECTOR_MERGE_ARC = CONNECTOR_LENGTH - 130;

export interface ConnectorProgress {
  dist: number;
  /** 沿中心線弧長：0 = 公路端，CONNECTOR_LENGTH = 海岸路匯入點。 */
  arc: number;
  total: number;
  px: number;
  pz: number;
  /** 最近點的去程方向（公路 → 營地）單位向量。 */
  dx: number;
  dz: number;
}

export function getConnectorProgress(x: number, z: number): ConnectorProgress {
  // 走廊外快速排除，營地一般座標不付折線搜尋成本
  if (x < 74 || x > 222 || z < -1530 || z > 14) {
    return { dist: Infinity, arc: 0, total: CONNECTOR_LENGTH, px: CONNECTOR_MERGE.x, pz: CONNECTOR_MERGE.z, dx: -1, dz: 0 };
  }
  let bestDist = Infinity;
  let bestArc = 0;
  let bestPx = CONNECTOR_POINTS[0][0];
  let bestPz = CONNECTOR_POINTS[0][1];
  let bestDx = 0;
  let bestDz = -1;
  let acc = 0;
  const pts = CONNECTOR_POINTS;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const u = lenSq > 0 ? THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
    const px = ax + dx * u, pz = az + dz * u;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestDist) {
      bestDist = d;
      bestArc = acc + CONNECTOR_SEG_LENS[i] * u;
      bestPx = px; bestPz = pz;
      const dl = Math.sqrt(lenSq) || 1;
      bestDx = dx / dl; bestDz = dz / dl;
    }
    acc += CONNECTOR_SEG_LENS[i];
  }
  return { dist: bestDist, arc: bestArc, total: CONNECTOR_LENGTH, px: bestPx, pz: bestPz, dx: bestDx, dz: bestDz };
}

/** 弧長 arc 處的中心線座標與去程方向。 */
export function getConnectorPointAtArc(arc: number): { x: number; z: number; dx: number; dz: number } {
  let rest = Math.max(0, Math.min(CONNECTOR_LENGTH, arc));
  const pts = CONNECTOR_POINTS;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const len = CONNECTOR_SEG_LENS[i];
    if (rest <= len || i === pts.length - 2) {
      const u = len > 0 ? Math.min(1, rest / len) : 0;
      return { x: ax + (bx - ax) * u, z: az + (bz - az) * u, dx: (bx - ax) / len, dz: (bz - az) / len };
    }
    rest -= len;
  }
  const [lx, lz] = pts[pts.length - 1];
  return { x: lx, z: lz, dx: -1, dz: 0 };
}

/** 靠右車道中心：outbound=true 去營地（弧長遞增方向右側），false 回公路。 */
export function getConnectorLanePoint(arc: number, outbound: boolean): { x: number; z: number } {
  const p = getConnectorPointAtArc(arc);
  const s = (outbound ? 1 : -1) * CONNECTOR_LANE_OFFSET;
  return { x: p.x - p.dz * s, z: p.z + p.dx * s };
}

/** 小路路面高度：公路端與走廊平坦 2m，匯入海岸路前緩升到海岸路高。 */
export function connectorHeightAtArc(arc: number): number {
  const u = THREE.MathUtils.clamp((arc - (CONNECTOR_LENGTH - 110)) / 110, 0, 1);
  const sm = u * u * (3 - 2 * u);
  return 2.0 + 0.22 * sm;
}

/**
 * 小路速限（自動駕駛用）：南端大彎與匯入曲線減速，進出彎前後
 * 緩坡升降速，直線段回傳 Infinity（用巡航速度）。
 */
export function connectorSpeedCapAtArc(arc: number): number {
  let cap = Infinity;
  const [a0, a1] = CONNECTOR_SOUTH_ARC;
  if (arc >= a0 && arc <= a1) cap = Math.min(cap, 8.5);
  else {
    const d = arc < a0 ? a0 - arc : arc - a1;
    if (d < 60) cap = Math.min(cap, 8.5 + (d / 60) * 7.5);
  }
  if (arc >= CONNECTOR_MERGE_ARC) {
    const u = THREE.MathUtils.clamp((arc - CONNECTOR_MERGE_ARC) / 130, 0, 1);
    cap = Math.min(cap, 8.2 - 2.0 * u);
  } else if (arc > CONNECTOR_MERGE_ARC - 90) {
    const d = CONNECTOR_MERGE_ARC - arc;
    cap = Math.min(cap, 8.2 + (d / 90) * 7.8);
  }
  return cap;
}

/** 0..1 blend of the mountain massif at (x, z) — 1 on the summit plateau, 0 far away. */
export function getMountainBlend(x: number, z: number): number {
  const d = Math.hypot(x - MOUNTAIN_CAMP.x, z - MOUNTAIN_CAMP.z);
  return 1 - THREE.MathUtils.smoothstep(d, 22, 58);
}

/**
 * Continuous analytical terrain height at world (x, z).
 * - Forest hills for z < -12
 * - Scenic coastal trail around z ~ -2.5
 * - Wide golden sandy beach sloping gently from z ~ 8 to shoreZ (~31)
 * - Ocean floor sloping smoothly below WATER_LEVEL for z > shoreZ
 */
function baseTerrainHeight(x: number, z: number): number {
  // 第一階段旅程佈景（客廳／車庫／公路）在主地圖東邊 x>150 的獨立區域，
  // 地面平坦高度 2m；主地圖地形完全不受影響。
  if (x > 150) return 2;
  const shoreZ = getShoreZ(x);
  const distFromShore = shoreZ - z; // positive inland, negative offshore

  // Base coastal slope
  let h = 0;
  if (distFromShore <= 0) {
    // Ocean seabed sloping downward smoothly
    h = distFromShore * 0.14;
  } else if (distFromShore < 22) {
    // Gentle golden beach rise (0m to ~1.8m)
    const t = distFromShore / 22;
    h = Math.pow(t, 1.15) * 1.85;
  } else {
    // Coastal plateau & rolling pine forest hills inland
    const inland = distFromShore - 22;
    h = 1.85 + Math.min(inland * 0.085, 6.5);
    const hill =
      (Math.sin(x * 0.045 + 0.7) * Math.cos(z * 0.04) * 2.2 +
        Math.sin(x * 0.09 - z * 0.07) * 0.85) *
      Math.min(1, inland / 18);
    h += hill;
  }

  // Smoothly flatten along the coastal trail so driving feels great
  const roadZ = getRoadCenterZ(x);
  const roadDist = Math.abs(z - roadZ);
  if (roadDist < 8.5) {
    const roadBlend = Math.exp(-Math.pow(roadDist / 4.2, 2));
    const targetRoadH = 2.05 + Math.sin(x * 0.025) * 0.35;
    h = h * (1 - roadBlend * 0.85) + targetRoadH * (roadBlend * 0.85);
  }

  // Mountain massif rising in the far north (z < -20): smooth summit plateau
  const mBlend = getMountainBlend(x, z);
  if (mBlend > 0) {
    const summitH =
      MOUNTAIN_CAMP_HEIGHT +
      Math.sin(x * 0.09 + 1.3) * Math.cos(z * 0.07) * 0.5;
    h = h * (1 - mBlend * 0.95) + summitH * (mBlend * 0.95);
  }

  // 山頂森林農場陸地開發（2026-12-14 Mo）：螺旋內側整片壓平到
  // 營地高 26m，寬敞平地停車＋搭帳，車輪不陷、不再窄小平台。
  {
    // 平台縮減（2026-12-14 Mo 截圖）：壓平範圍退到雙線道外，
    // 西緣不壓下層車道、北緣不壓上層車道，入口只留泥土路缺口。
    const ex = (x + 47) / 13.5;
    const ez = (z + 68) / 8.8;
    const ed = Math.hypot(ex, ez);
    if (ed < 1.12) {
      const blend = 1 - THREE.MathUtils.smoothstep(ed, 0.82, 1.12);
      h = h * (1 - blend) + MOUNTAIN_CAMP_HEIGHT * blend;
    }
    // 泥土路進場段同樣壓平
    for (let i = 0; i < MOUNTAIN_DIRT_ROAD.length - 1; i++) {
      const [ax, az] = MOUNTAIN_DIRT_ROAD[i];
      const [bx, bz] = MOUNTAIN_DIRT_ROAD[i + 1];
      const dx = bx - ax, dz = bz - az;
      const u = THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
      const d = Math.hypot(x - (ax + dx * u), z - (az + dz * u));
      if (d < 3.4) {
        const blend = 1 - THREE.MathUtils.smoothstep(d, 1.9, 3.4);
        h = h * (1 - blend) + MOUNTAIN_CAMP_HEIGHT * blend;
      }
    }
  }

  // 環山盤旋公路地形：一體成形路面下地形貼齊路高（車輪貼地），
  // 路外填方護坡、且受所有圈層淨空上限約束，山體不穿路面。
  {
    const prog = getMountainRoadProgress(x, z);
    if (prog.dist < 4.45) {
      h = getMountainRoadHeightAtArc(prog.arc) - 0.02;
    } else if (prog.dist < 12) {
      const roadH = getMountainRoadHeightAtArc(prog.arc);
      const fill = roadH - 0.25 - (prog.dist - 4.45) * 0.85;
      if (fill > h) h = fill;
      const cap = mountainClearanceCap(x, z);
      if (cap < h) h = cap;
    } else {
      const cap = mountainClearanceCap(x, z);
      if (cap < h) h = cap;
    }
    // 觀景休息站進出走廊整段剷平（2026-12-15 Mo 截圖：平台兩邊
    // 突出地面把車架起來，無法駕駛停車、自動駕駛也不能用）：
    // 沿弧長 vpArc±22m、螺旋外側橫向 4~13m 的地形一律貼齊該弧長
    // 路面高，進出通道與路面同高；平台中心再壓到停車格高不傾斜。
    if (x > -48 && x < -10 && z > -88 && z < -38) {
      const vpArc = VIEWPOINT_ARC;
      const dArc = Math.abs(prog.arc - vpArc);
      if (dArc < 24 && prog.dist > 3.6 && prog.dist < 14) {
        const c = getMountainRoadPointAtArc(prog.arc);
        const off = (x - c.x) * -c.dz + (z - c.z) * c.dx; // 右側法線偏移，外側為負
        if (off < -3.6) {
          const arcBlend = 1 - THREE.MathUtils.smoothstep(dArc, 16, 24);
          const latBlend = THREE.MathUtils.smoothstep(-off, 3.8, 5.4) *
            (1 - THREE.MathUtils.smoothstep(-off, 10.5, 14));
          const blend = arcBlend * latBlend;
          if (blend > 0) {
            const target = getMountainRoadHeightAtArc(prog.arc) - 0.02;
            h = h * (1 - blend) + target * blend;
          }
        }
      }
      const vpD = Math.hypot(x - MOUNTAIN_VIEWPOINT_PARK.x, z - MOUNTAIN_VIEWPOINT_PARK.z);
      if (vpD < 7.5) {
        const target = getMountainRoadHeightAtArc(vpArc) - 0.02;
        const blend = (1 - THREE.MathUtils.smoothstep(vpD, 4.6, 7.5)) * THREE.MathUtils.smoothstep(prog.dist, 4.45, 6.2);
        h = h * (1 - blend) + target * blend;
      }
    }
  }

  // 擴大營地最終壓平：營地內地形 26m（停車場/觀景角不被相鄰圈層
  // 淨空上限削低，車輪不陷），但邊緣平滑收坡、且離下層公路越近
  // 壓平越弱（2026-12-15 Mo：山頂入口前地面突出到公路上）——
  // 護欄外不再有 26m 高牆貼著車道，營地地面退回山坡。
  {
    const cb4 = MOUNTAIN_CAMP_CORE_BOUNDS;
    const outX = Math.max(cb4.minX - x, 0, x - cb4.maxX);
    const outZ = Math.max(cb4.minZ - z, 0, z - cb4.maxZ);
    const outD = Math.hypot(outX, outZ);
    if (outD < 4) {
      const edgeBlend = 1 - THREE.MathUtils.smoothstep(outD, 0, 4);
      const roadBlend = THREE.MathUtils.smoothstep(getMountainRoadDistance(x, z), 5.0, 6.8);
      const blend = edgeBlend * roadBlend;
      if (blend > 0) h = h * (1 - blend) + MOUNTAIN_CAMP_HEIGHT * blend;
    }
  }

  // 山頂南端迴轉區已改為架橋平台面（mountain.ts 橋面＋橋墩），
  // 不再把地形填高到 26m；下層環山公路保持完整淨空與路面高度。

  // Mountain lake basin (east foothills): carve a shallow bowl down to the lake bed
  const lakeD = Math.hypot(x - LAKE_CENTER.x, z - LAKE_CENTER.z);
  if (lakeD < 26) {
    const lakeBlend = 1 - THREE.MathUtils.smoothstep(lakeD, 13, 24);
    h = h * (1 - lakeBlend) + LAKE_BED_Y * lakeBlend;
  }

  // Waterfall bluff: rocky hill on the lake's north rim that the falls pour over
  const bluffD = Math.hypot(x - WATERFALL_BLUFF.x, z - WATERFALL_BLUFF.z);
  if (bluffD < 15) {
    const bluffBlend = 1 - THREE.MathUtils.smoothstep(bluffD, 5, 14);
    h += bluffBlend * 7.0;
  }

  // Lighthouse headland: rocky cliff rising from the beach at the far west end.
  // Guard the coastal road so the headland never raises the driving surface.
  const headD = Math.hypot(x - LIGHTHOUSE_HEADLAND.x, z - LIGHTHOUSE_HEADLAND.z);
  if (headD < 22) {
    const roadGuard = THREE.MathUtils.smoothstep(Math.abs(z - getRoadCenterZ(x)), 4, 9);
    const headBlend = 1 - THREE.MathUtils.smoothstep(headD, 7, 22);
    h += headBlend * 9.0 * roadGuard;
  }

  // 營地支線：產業道路南轉進沙灘停車位，中心線兩側 3.8m 全平、
  // 8m 收坡，高度 1.85m 緩降到停車位 1.12m；舊版這段是未整地
  // 沙丘（高低差逾 1m、左右傾斜），車開進營地一路搖晃。
  if (x > -6 && x < 23 && z > -2 && z < 30) {
    const access = getGoldenBeachAccessProgress(x, z);
    if (access.dist < 8) {
      const blend = 1 - THREE.MathUtils.smoothstep(access.dist, 3.8, 8);
      h = h * (1 - blend) + access.height * blend;
    }
  }


  // 黃金海岸智慧停車場前庭重整（2026-12-20 Mo；2026-12-30
  // 產業道路全面整頓）：閘門前整片開拓 33.6×12.2m 迴轉空間，
  // 連同場內坪面 x13.2..46.8、z0.8..31 全面壓平到 1.85m。
  // 東／西／北邊緣改 7m 長距離收坡（舊版 3m 收坡在前庭兩端
  // 形成陡坎，車跨邊緣左右輪高差大、車身搖晃像要翻車）；
  // 南側近海只收 3m，不把坪面填進海裡。
  {
    const outX = Math.max(13.2 - x, 0, x - 46.8);
    const outNorth = Math.max(0.8 - z, 0);
    const outSouth = Math.max(z - 31, 0) * (7 / 3);
    const outD = Math.hypot(outX, Math.max(outNorth, outSouth));
    if (outD < 7) {
      const blend = 1 - THREE.MathUtils.smoothstep(outD, 0, 7);
      h = h * (1 - blend) + 1.85 * blend;
    }
  }

  // 黃金海岸產業道路全段整頓（2026-12-30 Mo）：聯絡小路匯入
  // （x≈88）→ 智慧停車場前庭 → 營地支線口，整條走廊依縱斷面
  // 壓平。車道＋路肩半寬 4.8m 內完全貼齊縱斷面（橫向零坡度，
  // 左右輪同高）；北側山坡用 14m 長收坡做路堤邊坡，南側沙灘
  // 用 8.5m 收坡，不再有凹凸路面與陡坎。西端 x=-20..-34
  // 緩退回原海岸路，不影響環山公路路口；東端 x=90..96 緩退
  // 回聯絡小路走廊。
  if (x > -34 && x < 96) {
    const dz = z - getRoadCenterZ(x);
    const roadDist = Math.abs(dz);
    const latBlend = dz < 0
      ? 1 - THREE.MathUtils.smoothstep(roadDist, 4.8, 14)
      : 1 - THREE.MathUtils.smoothstep(roadDist, 4.8, 8.5);
    if (latBlend > 0) {
      const fadeEast = 1 - THREE.MathUtils.smoothstep(x, 90, 96);
      const fadeWest = THREE.MathUtils.smoothstep(x, -34, -20);
      const blend = latBlend * Math.min(fadeEast, fadeWest);
      if (blend > 0) h = h * (1 - blend) + getGoldenCoastRoadHeight(x) * blend;
    }
  }

  return h;
}


/**
 * 地面高度（含營地聯絡小路）：走廊內貼齊小路路面高（輪胎貼地），
 * 路外緩坡接到營地地形或旅程平地，路面不懸空、匯入海岸路無落差。
 */
export function getTerrainHeight(x: number, z: number): number {
  const conn = getConnectorProgress(x, z);
  if (conn.dist < 15) {
    const roadH = connectorHeightAtArc(conn.arc);
    if (conn.dist < 4.6) return roadH;
    const base = x > 132 || z < -132 ? 2 : baseTerrainHeight(x, z);
    const blend = 1 - THREE.MathUtils.smoothstep(conn.dist, 4.6, 15);
    return base * (1 - blend) + roadH * blend;
  }
  if (x > 150 || z < -150 || x > 138) return 2;
  return baseTerrainHeight(x, z);
}

/**
 * 分層表面高度：山頂架橋平台與下層環山公路平面重疊。
 * 目前高度在上層（>23.5m）且位於平台內時回傳橋面 26m；
 * 在下層道路時回傳道路地形，車輛不會被平台抬起或掉落。
 * 無目前高度時（傳送／出生）只在遠離下層中心線的平台核心
 * 視為上層，避免把下層車輛誤放到營地。
 */
export function getSurfaceHeight(x: number, z: number, currentY?: number): number {
  if (isSummitDeck(x, z)) {
    const prog = getMountainRoadProgress(x, z);
    // 分層判定（2026-12-20 入口修復）：已在橋面高度（≥25.55m，
    // 含入口銜接坡頂段）的車輛／行人留在上層，跨過下層中心線
    // 投影也不掉下去；高度未到橋面且位於公路走廊（中心線
    // 4.6m 內，含路肩）者一律是下層車輛，留在道路高度，
    // 不被平台抬起、也不在轉彎跨界時跳高。入口最後一段
    // 路面已爬升到 25.55m 以上，進橋面只差 ≤0.45m 連續銜接，
    // 不再有舊版「最後 10m 直接回 26」的跳升。
    if (currentY !== undefined) {
      if (currentY >= MOUNTAIN_CAMP_HEIGHT - 0.45) return MOUNTAIN_CAMP_HEIGHT;
      if (prog.dist < 4.6) return getTerrainHeight(x, z);
      if (currentY > 23.5) return MOUNTAIN_CAMP_HEIGHT;
    } else if (prog.dist > 6.2) {
      return MOUNTAIN_CAMP_HEIGHT;
    }
  }
  return getTerrainHeight(x, z);
}

export function getTerrainNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const eps = 0.4;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  out.set(hL - hR, 2 * eps, hD - hU).normalize();
  return out;
}

export function getSurfaceType(x: number, z: number): SurfaceType {
  if (x > 150) return 'road';
  if (getConnectorProgress(x, z).dist < CONNECTOR_RAIL_OFFSET) return 'road';
  const h = getTerrainHeight(x, z);
  if (h < WATER_LEVEL + 0.05) return 'water';

  const roadDist = Math.min(Math.abs(z - getRoadCenterZ(x)), getMountainRoadDistance(x, z));
  if (roadDist < MOUNTAIN_SHOULDER_HALF) return 'road';

  // 黃金海岸收費停車場瀝青坪面
  if (x >= 13.2 && x <= 46.8 && z >= 0.8 && z <= 31) return 'road'; // 場內＋閘門前迴轉前庭
  // 黃金海岸產業道路營地支線（整頓後壓實路面，不是沙地）
  if (x > -6 && x < 23 && z > -2 && z < 30 && getGoldenBeachAccessProgress(x, z).dist < 3.8) return 'road';
  // Summit camp clearing is packed dirt, same as the coastal road surface
  const cb = MOUNTAIN_CAMP_BOUNDS;
  if (x >= cb.minX && x <= cb.maxX && z >= cb.minZ && z <= cb.maxZ) return 'road';
  if (isSummitDeck(x, z)) return 'road'; // 山頂架橋平台（上層）

  const shoreDist = getShoreZ(x) - z;
  if (shoreDist < 20.5) return 'sand';
  return 'grass';
}

export function getLocationName(x: number, z: number): string {
  if (getConnectorProgress(x, z).dist < 8) return '🛣 營地聯絡小路';
  if (x > -6 && x < 23 && z > -2 && z < 30 && getGoldenBeachAccessProgress(x, z).dist < 5) return '🏖 黃金海岸產業道路';
  if (x >= -20 && x <= 90 && Math.abs(z - getRoadCenterZ(x)) < 5.2) return '🏖 黃金海岸產業道路';
  if (x >= 212 && x <= 278 && z >= -1210 && z <= -1128) return x > 262 ? '🏖 濱海營地沙灘' : '🌴 濱海露營場';
  if (x > 190 && z < -40) return '🌊 海岸公路';
  const cb2 = MOUNTAIN_CAMP_BOUNDS;
  if (x >= cb2.minX - 2 && x <= cb2.maxX + 2 && z >= cb2.minZ - 2 && z <= cb2.maxZ + 2) return '⛰ 山頂露營場';
  if (getMountainRoadDistance(x, z) < 6) return '蜿蜒山路';
  // New drone scenery (checked before the generic forest / beach names)
  if (Math.hypot(x - LAKE_CENTER.x, z - LAKE_CENTER.z) < 20) return '💧 山湖瀑布';
  if (Math.hypot(x - LIGHTHOUSE_POS.x, z - LIGHTHOUSE_POS.z) < 16) return '🗼 燈塔懸崖';
  if (Math.hypot(x - MEADOW_CENTER.x, z - MEADOW_CENTER.z) < 22) return '🌸 花海草原';
  if (Math.hypot(x - FOREST_CENTER.x, z - FOREST_CENTER.z) < 26) return '🌲 東部松林';
  if (getMountainBlend(x, z) > 0.25) return '雲霧山林';
  const surf = getSurfaceType(x, z);
  if (surf === 'sand' || surf === 'water') return '金黃海岸沙灘';
  if (surf === 'road') return '海岸景觀林道';
  const shoreDist = getShoreZ(x) - z;
  if (shoreDist > 52) return '靜謐松林高地';
  return '海濱松樹林';
}

export interface TerrainSystem {
  group: THREE.Group;
  oceanMaterial: THREE.ShaderMaterial;
  update(elapsed: number, sunDir: THREE.Vector3, sunColor: THREE.Color, skyColor: THREE.Color, nightFactor: number, rainIntensity?: number, windBoost?: number, fogColor?: THREE.Color, fogDensity?: number): void;
}

export function createTerrain(scene: THREE.Scene): TerrainSystem {
  const group = new THREE.Group();

  const texLoader = new THREE.TextureLoader();
  const loadTile = (url: string, repeat: number) => {
    const t = texLoader.load(url);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 2;
    return t;
  };

  const sandTex = loadTile('assets/textures/sand.png', 28);
  const grassTex = loadTile('assets/textures/grass.png', 32);
  const roadTex = loadTile('assets/textures/road.png', 26);

  // Terrain geometry with vertex-color splat weights (R=sand, G=grass, B=road)
  const size = WORLD_HALF * 2 + 40;
  const segs = 224; // finer mesh so the paved road surface matches analytic height (wheels stay planted)
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const weights = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getTerrainHeight(x, z);
    pos.setY(i, y);

    const shoreDist = getShoreZ(x) - z;
    const coastalDist = Math.abs(z - getRoadCenterZ(x));
    const connectorDist = getConnectorProgress(x, z).dist;
    const mountainDist = getMountainRoadDistance(x, z);
    const cb3 = MOUNTAIN_CAMP_CORE_BOUNDS;
    const campDist = Math.hypot(Math.max(cb3.minX - x, 0, x - cb3.maxX), Math.max(cb3.minZ - z, 0, z - cb3.maxZ));

    // Smooth sand -> grass transition around shoreDist 17..24
    let sandW = 1.0 - THREE.MathUtils.smoothstep(shoreDist, 16.5, 24.5);
    let grassW = 1.0 - sandW;
    // Coastal dirt/gravel road blend; the mountain two-lane asphalt is a
    // separate ribbon mesh (phase2.ts), terrain under it only needs the
    // gravel shoulder fringe so the ribbon edge meets dirt, not grass.
    let roadW = 1.0 - THREE.MathUtils.smoothstep(coastalDist, 2.3, 4.6);
    // 黃金海岸產業道路支線同樣鋪壓實路面材質，看見的路與高度一致；
    // 支線直達沙灘停車位，不受下方近海淡出影響。
    let accessRoadW = 0;
    if (x > -6 && x < 23 && z > -2 && z < 30) {
      accessRoadW = 1.0 - THREE.MathUtils.smoothstep(getGoldenBeachAccessProgress(x, z).dist, 2.6, 4.4);
    }
    roadW = Math.max(roadW, 1.0 - THREE.MathUtils.smoothstep(connectorDist, 2.8, 5.2));
    roadW = Math.max(roadW, 0.9 * (1.0 - THREE.MathUtils.smoothstep(mountainDist, MOUNTAIN_SHOULDER_HALF, 5.6)));
    roadW = Math.max(roadW, 0.55 * (1.0 - THREE.MathUtils.smoothstep(campDist, 0, 5)));
    // Keep road subtle where it approaches very close to beach
    roadW *= THREE.MathUtils.smoothstep(shoreDist, 14, 21);
    roadW = Math.max(roadW, accessRoadW);

    const rem = Math.max(0, 1.0 - roadW);
    sandW *= rem;
    grassW *= rem;

    const sum = sandW + grassW + roadW || 1;
    weights[i * 3 + 0] = sandW / sum;
    weights[i * 3 + 1] = grassW / sum;
    weights[i * 3 + 2] = roadW / sum;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(weights, 3));
  geo.computeVertexNormals();

  // Standard PBR material patched via onBeforeCompile to blend our 3 generated tile textures!
  const terrainMat = new THREE.MeshStandardMaterial({
    roughness: 0.92,
    metalness: 0.02,
    vertexColors: true,
  });

  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSandMap = { value: sandTex };
    shader.uniforms.uGrassMap = { value: grassTex };
    shader.uniforms.uRoadMap = { value: roadTex };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 wp = modelMatrix * vec4(transformed, 1.0);
        vWorldPos = wp.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uSandMap;
        uniform sampler2D uGrassMap;
        uniform sampler2D uRoadMap;
        varying vec3 vWorldPos;`
      )
      .replace(
        '#include <color_fragment>',
        `vec2 uvTile = vWorldPos.xz * 0.14;
        vec3 cSand = texture2D(uSandMap, uvTile).rgb * vec3(1.12, 1.02, 0.84);
        vec3 cGrass = texture2D(uGrassMap, uvTile * 1.15).rgb * vec3(0.92, 1.0, 0.86);
        vec3 cRoad = texture2D(uRoadMap, uvTile * 1.25).rgb * vec3(1.04, 0.98, 0.90);
        // Wet sand darkening right near waterline
        float wet = 1.0 - smoothstep(0.0, 0.42, vWorldPos.y);
        cSand = mix(cSand, cSand * vec3(0.58, 0.54, 0.48), wet * 0.72);
        vec3 w = vColor.rgb;
        diffuseColor.rgb = cSand * w.r + cGrass * w.g + cRoad * w.b;`
      );
  };

  const terrainMesh = new THREE.Mesh(geo, terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // --- ANIMATED OCEAN WITH ROLLING WAVES & WASHING SHORELINE FOAM ---
  const oceanGeo = new THREE.PlaneGeometry(520, 260, 140, 80);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.25, 0.88).normalize() },
      uSunColor: { value: new THREE.Color('#ffaa58') },
      uSkyColor: { value: new THREE.Color('#5a7ba6') },
      uNight: { value: 0.0 },
      uRain: { value: 0.0 },
      uWind: { value: 0.0 },
      uFogColor: { value: new THREE.Color('#dfa172') },
      uFogDensity: { value: 0.0052 },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uWind;
      varying vec3 vWorldPos;
      varying float vWave;
      varying vec3 vNormalW;

      float getShoreZ(float x) {
        return 31.0 + sin(x * 0.04) * 5.0 + cos(x * 0.022) * 3.2;
      }

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float shoreDist = wp.z - getShoreZ(wp.x);
        // 近岸波高衰減：浪到水線只剩約三成，不穿出濕沙像紙片。
        float shoreFade = mix(0.30, 1.0, smoothstep(0.0, 7.0, shoreDist));
        float amp = shoreFade * (1.0 + max(uWind, 0.0) * 0.35);
        // 三組不同波長的湧浪朝岸推進；細碎波紋在 fragment 法線處理。
        float p1 = wp.z * 0.28 + uTime * 1.05 + wp.x * 0.045;
        float p2 = wp.x * 0.15 - uTime * 0.72 + wp.z * 0.11;
        float p3 = wp.z * 0.62 + uTime * 1.65 + sin(wp.x * 0.08) * 0.8;
        float h = (sin(p1) * 0.13 + cos(p2) * 0.065 + sin(p3) * 0.035) * amp;
        wp.y += h;
        float dhdZ = (cos(p1) * 0.13 * 0.28 - sin(p2) * 0.065 * 0.11 + cos(p3) * 0.035 * 0.62) * amp;
        float dhdX = (cos(p1) * 0.13 * 0.045 - sin(p2) * 0.065 * 0.15) * amp;
        vNormalW = normalize(vec3(-dhdX, 1.0, -dhdZ));
        vWave = h;
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
      uniform float uNight;
      uniform float uRain;
      uniform float uWind;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorldPos;
      varying float vWave;
      varying vec3 vNormalW;

      float getShoreZ(float x) {
        return 31.0 + sin(x * 0.04) * 5.0 + cos(x * 0.022) * 3.2;
      }
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
                   mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) {
        return noise2(p) * 0.65 + noise2(p * 2.17 + 11.3) * 0.35;
      }
      // 五組方向/波長/速度不同的細波法線，取代平滑塑膠面。
      vec2 rippleGradient(vec2 p, float t) {
        vec2 g = vec2(0.0);
        g += vec2(0.20, 0.98) * cos(dot(p, vec2(0.20, 0.98)) * 2.4 + t * 1.55) * 0.055;
        g += vec2(-0.72, 0.70) * cos(dot(p, vec2(-0.72, 0.70)) * 3.7 - t * 1.15) * 0.040;
        g += vec2(0.88, 0.48) * cos(dot(p, vec2(0.88, 0.48)) * 5.9 + t * 2.05) * 0.026;
        g += vec2(-0.31, 0.95) * cos(dot(p, vec2(-0.31, 0.95)) * 9.4 - t * 2.65) * 0.016;
        g += vec2(0.64, -0.77) * cos(dot(p, vec2(0.64, -0.77)) * 14.0 + t * 3.3) * 0.009;
        return g;
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        float shoreDist = vWorldPos.z - getShoreZ(vWorldPos.x);
        float camDist = length(cameraPosition.xz - vWorldPos.xz);
        // 細波隨距離淡出，避免遠海閃爍；風大時略增強。
        float detailFade = 1.0 - smoothstep(55.0, 125.0, camDist);
        vec2 grad = rippleGradient(vWorldPos.xz, uTime) * detailFade * (1.0 + max(uWind, 0.0) * 0.45);
        vec3 N = normalize(vNormalW + vec3(-grad.x, 0.0, -grad.y));
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);

        vec3 deepDay = vec3(0.035, 0.17, 0.27);
        vec3 shallowDay = vec3(0.13, 0.43, 0.44);
        vec3 deepNight = vec3(0.025, 0.06, 0.12);
        vec3 shallowNight = vec3(0.06, 0.15, 0.21);
        vec3 deepCol = mix(deepDay, deepNight, uNight);
        vec3 shallowCol = mix(shallowDay, shallowNight, uNight);
        // 海床坡度約 0.14/m：以近似水深的指數吸收呈現淺灘色帶。
        float depth = max(shoreDist, 0.0) * 0.14;
        float shallowMask = exp(-depth * 0.42);
        vec3 waterCol = mix(deepCol, shallowCol, shallowMask);
        waterCol += vec3(0.015, 0.035, 0.03) * clamp(vWave * 4.0, 0.0, 1.0) * (1.0 - uNight);

        // 天空反射與碎裂的太陽/月亮 glitter 路徑。
        waterCol = mix(waterCol, uSkyColor * 0.92, fresnel * (0.58 - uRain * 0.18));
        vec3 H = normalize(L + V);
        float ndh = max(dot(N, H), 0.0);
        float spec = pow(ndh, 150.0) * 1.65 + pow(ndh, 36.0) * 0.34;
        waterCol += uSunColor * spec * (1.0 - uRain * 0.72);

        // 泡沫：約 8 秒洗岸週期（與海浪聲接近），noise 打碎平行條紋。
        float foamNoise = fbm(vec2(vWorldPos.x * 0.34, shoreDist * 0.55 - uTime * 0.16));
        float foamNoise2 = fbm(vec2(vWorldPos.x * 0.09 + 7.0, shoreDist * 0.22 - uTime * 0.07));
        float swash = sin(shoreDist * 0.72 - uTime * 0.78 + sin(vWorldPos.x * 0.10) * 1.7 + foamNoise2 * 2.2);
        float washBand = (1.0 - smoothstep(-2.2, 4.6, shoreDist)) * smoothstep(0.05, 0.82, swash + foamNoise * 0.55);
        float crestPos = 0.8 + sin(uTime * 0.72 + vWorldPos.x * 0.07) * 1.25 + (foamNoise2 - 0.5) * 1.6;
        float crest = (1.0 - smoothstep(0.25, 1.65, abs(shoreDist - crestPos)))
          * smoothstep(0.38, 0.72, foamNoise + foamNoise2 * 0.35);
        // 離岸間歇碎浪；風越大越明顯。
        float breakerLine = 1.0 - smoothstep(0.7, 2.4, abs(shoreDist - 8.0 - sin(vWorldPos.x * 0.05 + uTime * 0.35) * 1.8));
        float breaker = breakerLine * smoothstep(0.68 - max(uWind, 0.0) * 0.18, 0.92, foamNoise2 + foamNoise * 0.28)
          * (0.28 + max(uWind, 0.0) * 0.75);
        float foam = clamp(washBand * 0.72 + crest * 0.88 + breaker * 0.65, 0.0, 1.0);
        vec3 foamColor = mix(vec3(0.96, 0.94, 0.88), vec3(0.48, 0.58, 0.72), uNight * 0.72);
        waterCol = mix(waterCol, foamColor, foam * 0.84);

        // 雨天降飽和、壓暗；霧用與場景 FogExp2 相同公式，海天一致。
        float lum = dot(waterCol, vec3(0.299, 0.587, 0.114));
        waterCol = mix(waterCol, vec3(lum) * vec3(0.82, 0.90, 1.0), uRain * 0.42);
        float fogF = 1.0 - exp(-pow(camDist * uFogDensity, 2.0));
        waterCol = mix(waterCol, uFogColor, clamp(fogF, 0.0, 1.0));

        float lace = (foamNoise - 0.5) * 0.9;
        float alpha = smoothstep(-2.5 + lace, 1.9 + lace, shoreDist) * (0.90 + shallowMask * 0.04);
        alpha = max(alpha, foam * 0.90);
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(waterCol, clamp(alpha, 0.0, 0.97));
      }
    `,
  });
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.position.set(0, WATER_LEVEL + 0.02, 140);
  group.add(oceanMesh);

  scene.add(group);

  return {
    group,
    oceanMaterial: oceanMat,
    update(elapsed, sunDir, sunColor, skyColor, nightFactor, rainIntensity = 0, windBoost = 0, fogColor, fogDensity = 0.0052) {
      oceanMat.uniforms.uTime.value = elapsed;
      oceanMat.uniforms.uSunDir.value.copy(sunDir);
      oceanMat.uniforms.uSunColor.value.copy(sunColor);
      oceanMat.uniforms.uSkyColor.value.copy(skyColor);
      oceanMat.uniforms.uNight.value = nightFactor;
      oceanMat.uniforms.uRain.value = rainIntensity;
      oceanMat.uniforms.uWind.value = windBoost;
      if (fogColor) oceanMat.uniforms.uFogColor.value.copy(fogColor);
      oceanMat.uniforms.uFogDensity.value = fogDensity;
    },
  };
}
