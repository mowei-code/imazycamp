import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GearType, Obstacle } from './types';
import { attachParkedCar } from './parkedCars';
import { CABIN_PACKAGE } from './cabinPackage';
import { PAID_PARKING_LOTS } from './parkingLots';
import { CoastalCamp, COASTAL_CAMP, inCoastalCamp } from './coastalCamp';
import { normalizeImportedMaterial, normalizeImportedModel, prepareTextureForIPad } from './materialFallback';
import { applyWindSway, buildDetailedTrees, type DetailedTreePoint } from './vegetation';
import {
  CONNECTOR_LENGTH, CONNECTOR_MERGE_ARC, CONNECTOR_RAIL_OFFSET, CONNECTOR_SOUTH_ARC,
  connectorHeightAtArc, getConnectorPointAtArc, getConnectorProgress,
  getRoadCenterZ, getTerrainHeight,
} from './terrain';

/**
 * 第一階段「旅程的開頭」（2026-12-13 Mo 的故事）：
 * 客廳沙發 → 選男女主角與個人服裝／隨身裝備 → 選擇目的地 → 車庫勾選並裝露營器材（白點取用直放上車）→
 * 公路狂奔（海岸公路／隧道／橋／休息站）→ 抵達金黃沙灘營地接現有遊戲。
 *
 * 佈景放在主地圖東邊 x>150 的獨立區域（terrain 在那邊回傳平坦高度），
 * 不碰海濱／山頂營地的地形與玩法。流程狀態由 main.ts 驅動，
 * 這裡負責場景幾何、清單 DOM、字幕、淡入轉場與瞄準目標計算。
 */

export type JourneyStage = 'none' | 'sofa' | 'living' | 'garage' | 'highway' | 'arrived' | 'returning' | 'returned';
/**
 * 可擴充目的地清單（2026-12-13 Mo：以後擴充其他露營地，從照片牆選擇）。
 * 新增營地只要在這裡加一筆資料（名稱、照片、路牌、抵達場景 site），
 * 照片牆會自動多一張可選照片（photo 座標填牆上預留位置）、公路路牌與
 * 抵達門牌自動跟著換、導航目的地自動更新；main.ts 抵達轉場依 site 處理，
 * 新場景在那邊加一個 case 即可。照片牆下方已預留「敬請期待」空框位置。
 */
export interface JourneyDestinationDef {
  id: string;
  /** 完整名稱（清單、導航、門牌） */
  name: string;
  /** 短名（路牌、距離顯示） */
  shortName: string;
  icon: string;
  /** 照片牆上的照片種類與位置（相對 HOME_CENTER.x、JOURNEY_FLOOR_Y） */
  photoKind: SceneKind;
  photo: { dx: number; dy: number; w: number; h: number };
  tag: string;
  tagColor: string;
  gateSub: string;
  /** 抵達後接的場景（main.ts 依此轉場） */
  site: 'beach' | 'mountain';
}
export const JOURNEY_DESTINATIONS: JourneyDestinationDef[] = [
  {
    id: 'beach', name: '金黃沙灘營地', shortName: '金黃沙灘', icon: '🏖',
    photoKind: 'beach', photo: { dx: -0.35, dy: 1.58, w: 1.28, h: 0.94 },
    tag: '🏖 去海邊金黃沙灘', tagColor: 'rgba(180,90,30,0.95)',
    gateSub: '歡迎光臨 🏖', site: 'beach',
  },
  {
    id: 'mountain', name: '山頂露營場', shortName: '山頂營地', icon: '⛰',
    photoKind: 'mountain', photo: { dx: 1.38, dy: 1.58, w: 1.12, h: 0.94 },
    tag: '⛰ 去山上山頂營地', tagColor: 'rgba(30,90,70,0.95)',
    gateSub: '歡迎光臨 ⛰', site: 'mountain',
  },
  {
    // 濱海露營場（2026-12-30 Mo）：過 7-Eleven 智慧停車場約 50m
    // 公路東側木柵門進場，五木平台圍小廣場、車泊分區、草地通沙灘。
    // site 沿用 beach 抵達玩法（底部裝備列／露營互動），位置在公路段。
    id: 'coastal', name: '濱海露營場', shortName: '濱海營地', icon: '🌴',
    photoKind: 'beach', photo: { dx: 0.52, dy: 0.62, w: 1.12, h: 0.82 },
    tag: '🌴 去濱海露營場', tagColor: 'rgba(24,110,90,0.95)',
    gateSub: '歡迎光臨 🌴', site: 'beach',
  },
  // 未來新營地加在這裡，例如湖邊、森林、星空營地（照片牆下方預留空框）。
];
export type JourneyDestination = string;
export const destinationDef = (id: string): JourneyDestinationDef =>
  JOURNEY_DESTINATIONS.find((d) => d.id === id) ?? JOURNEY_DESTINATIONS[0];

/** 公路便利商店（2026-12-13 Mo：公路兩邊／休息站各一間，可開進去暫停買東西）。
 * 招牌用程式繪製的色帶＋文字，不用商標圖片檔。 */
export interface StoreProductDef { id: string; label: string; icon: string; price: number; color: number }
export const STORE_PRODUCTS: StoreProductDef[] = [
  { id: 'drink', label: '冰涼飲料', icon: '🥤', price: 35, color: 0x4f7de8 },
  { id: 'onigiri', label: '鮭魚飯糰', icon: '🍙', price: 45, color: 0xf5f0dc },
  { id: 'noodle', label: '牛肉泡麵', icon: '🍜', price: 59, color: 0xc8553d },
  { id: 'coffee_cup', label: '熱拿鐵咖啡', icon: '☕', price: 55, color: 0x8a5a3b },
  { id: 'snack', label: '洋芋片零食', icon: '🍟', price: 40, color: 0xf2c14e },
  { id: 'icecream', label: '香草冰淇淋', icon: '🍦', price: 50, color: 0xf7c8d8 },
];
export const CAFE_PRODUCTS: StoreProductDef[] = [
  { id: 'americano', label: '機器人美式咖啡', icon: '☕', price: 80, color: 0x4a2f22 },
  { id: 'latte', label: '機器人拿鐵', icon: '🥛', price: 100, color: 0xc89b6d },
  { id: 'cappuccino', label: '卡布奇諾', icon: '🫧', price: 110, color: 0xa97a4e },
  { id: 'matcha', label: '抹茶拿鐵', icon: '🍵', price: 110, color: 0x6fae6a },
];
export const ALL_STORE_PRODUCTS: StoreProductDef[] = [...STORE_PRODUCTS, ...CAFE_PRODUCTS];
export interface HighwayStoreDef {
  id: string; name: string; shortName: string; side: -1 | 1; z: number;
  signBg: string; stripes: string[]; signFg: string; accent: number;
  kind: 'store' | 'cafe'; products: StoreProductDef[];
}
export const HIGHWAY_STORES: HighwayStoreDef[] = [
  { id: 'familymart', name: '全家便利商店', shortName: '全家', side: -1, z: -640,
    signBg: '#ffffff', stripes: ['#009944', '#00a0e9'], signFg: '#007a3d', accent: 0x009944,
    kind: 'store', products: STORE_PRODUCTS },
  { id: 'seven', name: '7-ELEVEN 便利商店', shortName: '7-Eleven', side: 1, z: -1080,
    signBg: '#ffffff', stripes: ['#f5821f', '#e1251b', '#008061'], signFg: '#008061', accent: 0xf5821f,
    kind: 'store', products: STORE_PRODUCTS },
  // 快抵達營地前：機器人咖啡露天吧台（2026-12-13 Mo 參考圖：黑色貨櫃、木檯面、
  // 白色高腳椅、植栽暖燈、MAZY AI 機器人揮手、機器手臂沖咖啡）。
  { id: 'robotcafe', name: 'MAZY 機器人咖啡', shortName: '機器人咖啡', side: -1, z: -1340,
    signBg: '#1c1f24', stripes: ['#c89b6d'], signFg: '#ffd9a0', accent: 0x2b2f36,
    kind: 'cafe', products: CAFE_PRODUCTS },
];
// 吧台檯面靠公路邊緣 u=12.85；椅心/坐姿根節點必須在檯面外，
// 否則軀幹會穿過檯面與吧台融為一體（2026-12-21 Mo 截圖）。
export const CAFE_STOOL_U = 12.58; // 椅心在檯面東緣外 0.27m：軀幹不穿檯、手杯落在檯面上（2026-12-21）
export const storeProductPos = (store: HighwayStoreDef, i: number): THREE.Vector3 => {
  if (store.kind === 'cafe')
    return new THREE.Vector3(HIGHWAY_X + store.side * 13.6, JOURNEY_FLOOR_Y + 1.35, store.z - 3.6 + i * 2.4);
  // 便利商店分區（2026-12-16 Mo）：飲料在飲料冰櫃、冰品在紅冰櫃、
  // 咖啡在櫃檯咖啡機、其餘在後牆貨架；白點位置與實物對齊。
  // 全家 GLB（2026-12-17 Mo 自製模型）：店面較深，白點對齊 GLB 實物
  // （冰箱牆／中島貨架／FamiCafe 咖啡機／冷凍櫃），u 為離公路中心距離。
  if (store.id === 'familymart') {
    const fmSpots: [number, number, number][] = [
      [15.0, 1.5, -4.83],  // drink 前段飲料冰箱牆
      [19.44, 1.55, -0.4], // onigiri 中央貨架
      [21.28, 1.55, -0.4], // noodle 中央貨架
      [27.3, 1.45, 3.04],  // coffee_cup FamiCafe 咖啡機
      [23.12, 1.55, -0.4], // snack 中央貨架
      [15.8, 1.0, 5.0], // icecream 小紅冰櫃（靠北牆，不擋動線）
    ];
    const [u, y, dz] = fmSpots[i] ?? fmSpots[0];
    return new THREE.Vector3(HIGHWAY_X + store.side * u, JOURNEY_FLOOR_Y + y, store.z + dz * STORE_GLB_WIDE);
  }
  // 7-Eleven GLB（2026-12-17 Mo 自製模型）：白點對齊 GLB 實物
  // （後牆冰箱／中央貨架／咖啡機／冰淇淋冷凍櫃）。
  if (store.id === 'seven') {
    const svSpots: [number, number, number][] = [
      [28.32, 1.5, -0.18], // drink 後牆飲料冰箱
      [19.44, 1.55, -0.74], // onigiri 中央貨架
      [21.28, 1.55, -0.74], // noodle 中央貨架
      [16.04, 1.45, -3.59], // coffee_cup 咖啡機
      [23.12, 1.55, -0.74], // snack 中央貨架
      [15.8, 1.0, -5.0],   // icecream 小紅冰櫃（靠南牆）
    ];
    const [u, y, dz] = svSpots[i] ?? svSpots[0];
    return new THREE.Vector3(HIGHWAY_X + store.side * u, JOURNEY_FLOOR_Y + y, store.z + dz * STORE_GLB_WIDE);
  }
  const spots: [number, number, number][] = [
    [21.5, 1.5, -5.4],  // drink 飲料冰櫃
    [21.4, 1.55, -2.2], // onigiri 貨架
    [21.4, 1.55, -0.2], // noodle 貨架
    [14.6, 1.62, 6.05], // coffee_cup 櫃檯咖啡機
    [21.4, 1.55, 1.8],  // snack 貨架
    [22.0, 1.05, 5.3],  // icecream 紅冰櫃
  ];
  const [u, y, dz] = spots[i] ?? spots[0];
  return new THREE.Vector3(HIGHWAY_X + store.side * u, JOURNEY_FLOOR_Y + y, store.z + dz);
};

/** 露營個人服飾清單（2026-12-15 Mo：客廳出發去車庫前勾選，勾了主角夥伴穿戴）。 */
export const OUTFIT_ITEMS: { id: string; label: string; icon: string; hint: string }[] = [
  { id: 'sunglasses', label: '墨鏡', icon: '🕶️', hint: '防曬耍帥' },
  { id: 'cap', label: '棒球帽', icon: '🧢', hint: '薄荷綠／米白' },
  { id: 'sunhat', label: '遮陽帽', icon: '👒', hint: '寬帽簷防曬' },
  { id: 'boots', label: '登山鞋', icon: '🥾', hint: '走山路好走' },
  { id: 'sneakers', label: '球鞋', icon: '👟', hint: '輕便好走跳' },
  { id: 'slippers', label: '拖鞋', icon: '🩴', hint: '營地放鬆穿' },
  { id: 'jacket', label: '外套', icon: '🧥', hint: '山上保暖' },
  { id: 'gloves', label: '手套', icon: '🧤', hint: '搭帳篷護手' },
  { id: 'scarf', label: '圍巾', icon: '🧣', hint: '夜晚營火旁' },
  { id: 'backpack', label: '背包', icon: '🎒', hint: '隨身小物' },
];

/** 出門隨身物品（2026-12-15 Mo：車鑰匙手機等戴在身上的都列清單勾選）。 */
export const CARRY_ITEMS: { id: string; label: string; icon: string; hint: string }[] = [
  { id: 'keys', label: '車鑰匙', icon: '🔑', hint: '掛腰間，開車必備' },
  { id: 'phone', label: '手機', icon: '📱', hint: '放胸前口袋' },
  { id: 'wallet', label: '錢包', icon: '👛', hint: '收進背包' },
  { id: 'keepsake', label: '重要小物', icon: '🎒', hint: '放進隨身包' },
  { id: 'bottle', label: '水壺', icon: '🍶', hint: '掛背包側邊' },
  { id: 'sunscreen', label: '防曬乳', icon: '🧴', hint: '海邊山上都要擦' },
  { id: 'powerbank', label: '行動電源', icon: '🔋', hint: '手機沒電救星' },
  { id: 'earphones', label: '耳機', icon: '🎧', hint: '戴耳朵聽音樂' },
  { id: 'tissue', label: '衛生紙', icon: '🧻', hint: '收進背包' },
  { id: 'wipes', label: '濕紙巾', icon: '🧽', hint: '擦手擦桌子' },
  { id: 'medicine', label: '常備藥品', icon: '💊', hint: '暈車藥 OK 繃' },
  { id: 'umbrella', label: '雨傘', icon: '☂️', hint: '插背包後面' },
  { id: 'watch', label: '手錶', icon: '⌚', hint: '戴手腕看時間' },
  { id: 'flashlight', label: '手電筒', icon: '🔦', hint: '夜晚營地照明' },
];

export interface JourneyItemDef {
  id: string;
  label: string;
  icon: string;
  /** 貨架上的位置（世界座標） */
  shelf: THREE.Vector3;
  color: number;
  /** 到營地後啟用的裝備列類型；單車走車尾架互動，所以是 null。 */
  gear: GearType | null;
  /** 營地裝備列的快捷鍵提示（單一資料來源，HUD 不再另寫一份）。 */
  hotkey: string;
  /** 車庫勾選表預設是否勾選。 */
  defaultSelected: boolean;
  /** 車庫裡找器材的位置提示（點清單列時顯示）。 */
  storageHint: string;
  /** 取用後直接放到露營車的合理位置名稱。 */
  loadSpot: string;
  /** 上車模型相對露營車的位置／朝向／縮放，不吊在車外。 */
  loadTransform: { x: number; y: number; z: number; ry: number; rx?: number; scale: number };
  /** 上車後是否顯示模型；小器材收進收納櫃不顯示，只在清單知道已帶（Mo 2026-12-13）。 */
  loadVisible?: boolean;
  /** 貨架模型微調與白點判定半徑。 */
  shelfYOffset: number;
  shelfScale: number;
  aimRadius: number;
}

export const JOURNEY_FLOOR_Y = 2;
export const HOME_CENTER = { x: 180, z: 0 };
export const GARAGE_CENTER = { x: 206, z: 0 };
export const GARAGE_VAN = { x: 206, z: 0.5, yaw: 0 };
export const HIGHWAY_X = 206;
export const HIGHWAY_START_Z = -8;
export const HIGHWAY_END_Z = -1490;
/** 雙線道靠右行駛（2026-12-14 Mo 行車規則）：路面寬 9.4m，
 *  去程（往 -Z）走東側車道中心 +2.35、回程（往 +Z）走西側 -2.35，
 *  不壓中線不逆向。自動駕駛與路牌導航共用。 */
export const HIGHWAY_LANE_OFFSET = 2.35;
export const highwayLaneX = (outbound: boolean): number =>
  HIGHWAY_X + (outbound ? HIGHWAY_LANE_OFFSET : -HIGHWAY_LANE_OFFSET);
/**
 * 家門口彎曲車道（2026-12-14 Mo：公路不能直通車庫大門）。
 * 出門：車庫往北出門 → 右彎東行一小段（約 15m）→ 左轉北上 →
 * 併入海岸公路右側車道。回家反向：公路左轉進車道 → 西行 →
 * 左轉南下進車庫。座標為出門方向折線（取樣平滑曲線用）。
 */
export const HOME_DRIVEWAY_POINTS: [number, number][] = [
  [206, 0.5], [206, -9], [207.5, -13.5], [211, -16.5], [215.5, -18],
  [218.5, -21], [219.5, -26], [218, -33], [214.5, -41], [210.5, -50],
  [208.35, -62],
];
/** 車道折線取樣平滑（Catmull-Rom），建模與自動駕駛共用同一條中心線。 */
export function homeDrivewayCurve(stepsPerSeg = 6): { x: number; z: number }[] {
  const pts = HOME_DRIVEWAY_POINTS;
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let j = 0; j < stepsPerSeg; j++) {
      const u = j / stepsPerSeg, u2 = u * u, u3 = u2 * u;
      out.push({
        x: 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * u + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * u2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * u3),
        z: 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * u + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u3),
      });
    }
  }
  out.push({ x: pts[pts.length - 1][0], z: pts[pts.length - 1][1] });
  return out;
}
/**
 * 商店垂直停車格（2026-12-14 Mo：不能停大門堵門，要倒車進格；
 * 有其他車就選另外的位子）。格子在店門兩側（中央 ±5.8m 留
 * 出入口步道不畫格），車尾朝店、車頭朝路倒車入格。
 * 每店兩格已有其他車停放（佔用表），自動駕駛依接近順序選
 * 第一個空位——首選被佔就自動換下一格。
 */
export const STORE_STALL_Z = [-12.2, -7.8, 7.8, 12.2];
/** 家車庫前停車場（2026-12-17 Mo）：草皮空地五格，閘門在東側接車道，
 *  格中心 x=190、車頭朝西，5 號格已有車停放。 */
export const HOME_PARK_STALL_X = 184.5;
export const HOME_PARK_STALL_Z = [-11.8, -15.6, -19.4, -23.2, -27.0];
export const HOME_PARK_GATE = { x: 202.4, z: -19.4 };
/** 商店 GLB 寬度放大（2026-12-17 Mo：店內太擠第三人稱走不動）：
 *  深度不變、寬度 ×1.38，貨架間走道由約 0.8m 放寬到約 1.4m。 */
export const STORE_GLB_WIDE = 1.38;
export const STORE_STALL_CENTER_U = 9.7; // 格中心離公路中心線（朝店方向）
export const STORE_STALL_OCCUPIED: Record<string, number[]> = {
  // 兩端格子有車：去程／回程首選格都被佔，改停內側空位；
  // 鄰車在接近側，倒車擺尾朝另一側不擦鄰車。
  familymart: [12.2, -12.2],
  seven: [12.2, -12.2],
  robotcafe: [12.2, -12.2],
};
export const STORE_PARKED_CAR_COLORS: Record<string, number[]> = {
  familymart: [0x4f7de8, 0xd8d3c8],
  seven: [0xc8553d, 0x3a4356],
  robotcafe: [0xe8b13c, 0x7fb69e],
};
/** 依行進方向接近順序選空位：去程由 +Z 側接近、回程由 -Z 側。 */
export function chooseStoreStall(store: HighwayStoreDef, outbound: boolean): number {
  const occupied = new Set(STORE_STALL_OCCUPIED[store.id] ?? []);
  const ordered = outbound ? [...STORE_STALL_Z].reverse() : [...STORE_STALL_Z];
  return ordered.find((z) => !occupied.has(z)) ?? ordered[0];
}
export const SOFA_POS = { x: 180, z: 3.15, yaw: 0 };
/** 客廳／車庫室內範圍：雨霧不進室內（atmosphere.setIndoorZones 用）。 */
export const JOURNEY_INDOOR_ZONES = [
  { minX: HOME_CENTER.x - 6.7, maxX: HOME_CENTER.x + 6.7, minZ: -5.3, maxZ: 5.3, maxY: JOURNEY_FLOOR_Y + 3.8 },
  { minX: GARAGE_CENTER.x - 9.3, maxX: GARAGE_CENTER.x + 9.3, minZ: -8.3, maxZ: 8.3, maxY: JOURNEY_FLOOR_Y + 4.65 },
];
export const PHOTO_WALL_POS = new THREE.Vector3(180, JOURNEY_FLOOR_Y + 1.75, -4.72);

/**
 * 倉庫器材入庫清單：唯一資料來源。
 * 以後只要在這裡新增一筆（貨架位置、模型 id、上車位置、營地 gear），
 * 車庫勾選表、車庫清單／貨架模型／白點指令、營地裝備列都會自動同步出現，
 * 不需要在三個地方各寫一份。
 */
export const JOURNEY_ITEMS: JourneyItemDef[] = [
  { id: 'tent', label: '帳篷', icon: '⛺', shelf: new THREE.Vector3(198.6, JOURNEY_FLOOR_Y + 1.58, -4.6), color: 0xe8834f, gear: 'tent', hotkey: '1', defaultSelected: false, storageHint: '西側貨架中層，靠捲門那一端', loadSpot: '車頂行李架左側綁放', loadTransform: { x: -0.44, y: 2.69, z: 0.38, ry: Math.PI / 2, scale: 0.85 }, shelfYOffset: 0.02, shelfScale: 1, aimRadius: 0.95 },
  { id: 'lantern', label: '營燈', icon: '🏮', shelf: new THREE.Vector3(198.6, JOURNEY_FLOOR_Y + 1.58, 3.85), color: 0xf2c14e, gear: 'lantern', hotkey: '2', defaultSelected: false, storageHint: '西側貨架中層最後一格', loadSpot: '收進車廂收納櫃（不顯示）', loadTransform: { x: -0.56, y: 0.78, z: -0.4, ry: 0.2, scale: 0.42 }, loadVisible: false, shelfYOffset: 0.02, shelfScale: 0.9, aimRadius: 0.9 },
  { id: 'chair', label: '摺疊椅', icon: '🪑', shelf: new THREE.Vector3(213.4, JOURNEY_FLOOR_Y + 1.58, 2.0), color: 0xe8834f, gear: 'chair', hotkey: '3', defaultSelected: false, storageHint: '東側貨架中層，靠後牆那一端', loadSpot: '車頂行李架左前側收納包綁放', loadTransform: { x: -0.44, y: 2.68, z: -0.62, ry: Math.PI / 2, scale: 1 }, shelfYOffset: 0.02, shelfScale: 0.9, aimRadius: 0.95 },
  { id: 'table', label: '露營桌椅', icon: '🪵', shelf: new THREE.Vector3(213.4, JOURNEY_FLOOR_Y + 1.58, 3.85), color: 0xa97a4e, gear: 'table_set', hotkey: '4', defaultSelected: false, storageHint: '東側貨架中層最後一格', loadSpot: '車頂行李架右前側收納包綁放', loadTransform: { x: 0.44, y: 2.69, z: -0.62, ry: Math.PI / 2, scale: 1 }, shelfYOffset: 0.02, shelfScale: 0.9, aimRadius: 0.95 },
  { id: 'cooking', label: '瓦斯爐具', icon: '🍳', shelf: new THREE.Vector3(198.6, JOURNEY_FLOOR_Y + 1.58, -6.35), color: 0x4f7de8, gear: 'cooking', hotkey: '5', defaultSelected: false, storageHint: '西側貨架中層最靠捲門的一格', loadSpot: '收進車廂收納櫃（不顯示）', loadTransform: { x: 0.3, y: 0.78, z: -0.4, ry: 0, scale: 0.5 }, loadVisible: false, shelfYOffset: 0.02, shelfScale: 0.95, aimRadius: 0.95 },
  { id: 'coffee', label: '咖啡器具', icon: '☕', shelf: new THREE.Vector3(213.4, JOURNEY_FLOOR_Y + 1.58, 0.95), color: 0x8a5a3b, gear: 'coffee', hotkey: '6', defaultSelected: false, storageHint: '東側貨架中層，吉他旁邊', loadSpot: '收進車廂收納櫃（不顯示）', loadTransform: { x: 0.56, y: 0.78, z: -0.4, ry: -0.15, scale: 0.5 }, loadVisible: false, shelfYOffset: 0.02, shelfScale: 0.9, aimRadius: 0.9 },
  { id: 'firewood', label: '木柴', icon: '🪵', shelf: new THREE.Vector3(198.6, JOURNEY_FLOOR_Y + 1.58, -0.2), color: 0x9a6a42, gear: 'campfire', hotkey: '7', defaultSelected: false, storageHint: '西側貨架中層正中央', loadSpot: '車頂行李架後段綁放', loadTransform: { x: 0, y: 2.68, z: 1.74, ry: 0, scale: 0.85 }, shelfYOffset: 0.05, shelfScale: 1, aimRadius: 0.95 },
  { id: 'guitar', label: '木吉他', icon: '🎸', shelf: new THREE.Vector3(213.4, JOURNEY_FLOOR_Y + 1.58, -0.2), color: 0xb5773a, gear: 'guitar', hotkey: 'G', defaultSelected: false, storageHint: '東側貨架中層正中央', loadSpot: CABIN_PACKAGE.gearSlots.guitar.label, loadTransform: { ...CABIN_PACKAGE.gearSlots.guitar }, shelfYOffset: 0.03, shelfScale: 0.5, aimRadius: 0.95 },
  { id: 'drone', label: '空拍機', icon: '🛸', shelf: new THREE.Vector3(213.4, JOURNEY_FLOOR_Y + 1.58, -4.6), color: 0x3a4356, gear: 'drone', hotkey: '8', defaultSelected: false, storageHint: '東側貨架中層，靠捲門那一端', loadSpot: '收進車廂收納櫃（不顯示）', loadTransform: { x: -0.3, y: 0.78, z: -0.4, ry: 0.2, scale: 0.3 }, loadVisible: false, shelfYOffset: 0.08, shelfScale: 0.92, aimRadius: 0.95 },
  { id: 'pano', label: '全景相機', icon: '🌐', shelf: new THREE.Vector3(213.4, JOURNEY_FLOOR_Y + 1.58, -2.4), color: 0x222831, gear: 'pano360', hotkey: '9', defaultSelected: false, storageHint: '東側貨架中層，空拍機旁邊', loadSpot: '收進車廂收納櫃（不顯示）', loadTransform: { x: 0.05, y: 0.78, z: -0.4, ry: -0.2, scale: 0.35 }, loadVisible: false, shelfYOffset: 0.22, shelfScale: 0.78, aimRadius: 0.9 },
  { id: 'sleeping', label: '睡袋', icon: '🛌', shelf: new THREE.Vector3(198.6, JOURNEY_FLOOR_Y + 1.58, -2.4), color: 0x4f7de8, gear: 'sleeping', hotkey: '睡', defaultSelected: false, storageHint: '西側貨架中層，帳篷旁邊', loadSpot: '車頂行李架右側綁放', loadTransform: { x: 0.44, y: 2.69, z: 0.38, ry: Math.PI / 2, scale: 0.85 }, shelfYOffset: 0.02, shelfScale: 1, aimRadius: 0.95 },
  { id: 'cooler', label: '食材冰桶', icon: '🧊', shelf: new THREE.Vector3(198.6, JOURNEY_FLOOR_Y + 1.58, 2.0), color: 0x7fd4c9, gear: 'cooler', hotkey: '冰', defaultSelected: false, storageHint: '西側貨架中層，靠後牆那一端', loadSpot: '車頂行李架前段綁放', loadTransform: { x: 0, y: 2.73, z: 1.24, ry: 0, scale: 0.8 }, shelfYOffset: 0.04, shelfScale: 0.96, aimRadius: 0.95 },
  { id: 'backpack', label: '登山背包', icon: '🎒', shelf: new THREE.Vector3(213.4, JOURNEY_FLOOR_Y + 1.58, -6.35), color: 0x2e7d6b, gear: 'backpack', hotkey: '包', defaultSelected: false, storageHint: '東側貨架中層最靠捲門的一格', loadSpot: CABIN_PACKAGE.gearSlots.backpack.label, loadTransform: { ...CABIN_PACKAGE.gearSlots.backpack }, shelfYOffset: 0.04, shelfScale: 0.92, aimRadius: 0.95 },
  { id: 'bike', label: '登山單車', icon: '🚲', shelf: new THREE.Vector3(212.75, JOURNEY_FLOOR_Y + 0.95, 6.05), color: 0x8fd0b2, gear: null, hotkey: '車', defaultSelected: false, storageHint: '東側貨架旁靠牆停放架', loadSpot: '車尾單車架', loadTransform: { x: 0, y: 1.1, z: 2.75, ry: 0, scale: 1 }, shelfYOffset: 0, shelfScale: 1, aimRadius: 1.15 },
];

export const journeyItemDef = (id: string): JourneyItemDef | undefined =>
  JOURNEY_ITEMS.find((item) => item.id === id);

/**
 * 收納範圍格位（2026-12-14 Mo：不管收到車裡或車頂都應有一定範圍，
 * 不能隨便亂放）。車頂架與車廂收納區各定義固定範圍，每件器材有
 * 專屬格位（中心＋半寬/半長），上車時自動校正夾回範圍內，整齊
 * 排列不重疊不懸空；車頂格位另自動加綁繩捆住固定。
 * 座標為露營車 local（-Z 車頭、+Z 車尾、Y 車頂架面約 2.52）。
 */
export const ROOF_RACK_ZONE = { minX: -0.88, maxX: 0.88, minZ: -1.08, maxZ: 1.98, floorY: 2.52 };
export const CABIN_STORAGE_ZONE = { minX: -0.82, maxX: 0.82, minZ: -0.65, maxZ: 1.65 };
export interface LoadSlot { zone: 'roof' | 'cabin' | 'rear'; hw: number; hl: number; topY: number }
export const LOAD_SLOTS: Record<string, LoadSlot> = {
  chair:    { zone: 'roof', hw: 0.17, hl: 0.42, topY: 2.85 },
  table:    { zone: 'roof', hw: 0.19, hl: 0.46, topY: 2.88 },
  tent:     { zone: 'roof', hw: 0.19, hl: 0.46, topY: 2.88 },
  sleeping: { zone: 'roof', hw: 0.20, hl: 0.46, topY: 2.89 },
  cooler:   { zone: 'roof', hw: 0.35, hl: 0.24, topY: 2.95 },
  firewood: { zone: 'roof', hw: 0.38, hl: 0.20, topY: 2.85 },
  guitar:   { zone: 'cabin', hw: 0.20, hl: 0.30, topY: 1.6 },
  backpack: { zone: 'cabin', hw: 0.24, hl: 0.20, topY: 1.1 },
  lantern:  { zone: 'cabin', hw: 0.12, hl: 0.12, topY: 1.0 },
  cooking:  { zone: 'cabin', hw: 0.16, hl: 0.16, topY: 1.0 },
  coffee:   { zone: 'cabin', hw: 0.18, hl: 0.14, topY: 1.0 },
  drone:    { zone: 'cabin', hw: 0.16, hl: 0.20, topY: 1.0 },
  pano:     { zone: 'cabin', hw: 0.12, hl: 0.10, topY: 1.1 },
  bike:     { zone: 'rear', hw: 0.30, hl: 0.55, topY: 1.9 },
};
/** 把格位中心夾回範圍內（器材半寬/半長不超出範圍邊界）。 */
export function clampLoadSlot(id: string, x: number, z: number): { x: number; z: number; inside: boolean } {
  const slot = LOAD_SLOTS[id];
  if (!slot || slot.zone === 'rear') return { x, z, inside: true };
  const zone = slot.zone === 'roof' ? ROOF_RACK_ZONE : CABIN_STORAGE_ZONE;
  const cx = Math.max(zone.minX + slot.hw, Math.min(zone.maxX - slot.hw, x));
  const cz = Math.max(zone.minZ + slot.hl, Math.min(zone.maxZ - slot.hl, z));
  return { x: cx, z: cz, inside: cx === x && cz === z };
}

const mat = (color: number, rough = 0.85, metal = 0.02) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });

type MatOpts = {
  ry?: number; rx?: number; rz?: number; rough?: number; emissive?: number;
  material?: THREE.Material | THREE.Material[]; cast?: boolean; receive?: boolean;
};

function box(
  parent: THREE.Object3D,
  w: number, h: number, d: number,
  x: number, y: number, z: number,
  color: number,
  opts: MatOpts = {}
): THREE.Mesh {
  const material = opts.material ?? mat(color, opts.rough);
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  if (opts.emissive !== undefined && !Array.isArray(material)) {
    const sm = material as THREE.MeshStandardMaterial;
    sm.emissive = new THREE.Color(opts.emissive);
    sm.emissiveIntensity = 0.30;
  }
  m.position.set(x, y, z);
  m.rotation.set(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0);
  m.castShadow = opts.cast ?? true;
  m.receiveShadow = opts.receive ?? true;
  parent.add(m);
  return m;
}

function roundedBox(
  parent: THREE.Object3D,
  w: number, h: number, d: number,
  x: number, y: number, z: number,
  color: number,
  opts: MatOpts & { radius?: number } = {}
): THREE.Mesh {
  const radius = Math.min(opts.radius ?? 0.045, Math.min(w, h, d) * 0.46);
  const m = new THREE.Mesh(
    new RoundedBoxGeometry(w, h, d, 3, radius),
    opts.material ?? mat(color, opts.rough)
  );
  m.position.set(x, y, z);
  m.rotation.set(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0);
  m.castShadow = opts.cast ?? true;
  m.receiveShadow = opts.receive ?? true;
  parent.add(m);
  return m;
}

function cyl(
  parent: THREE.Object3D,
  rTop: number, rBot: number, h: number,
  x: number, y: number, z: number,
  color: number,
  opts: MatOpts & { seg?: number; open?: boolean } = {}
): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.CylinderGeometry(rTop, rBot, h, opts.seg ?? 18, 1, opts.open ?? false),
    opts.material ?? mat(color, opts.rough)
  );
  m.position.set(x, y, z);
  m.rotation.set(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0);
  m.castShadow = opts.cast ?? true;
  m.receiveShadow = opts.receive ?? true;
  parent.add(m);
  return m;
}

function sphere(
  parent: THREE.Object3D, r: number, x: number, y: number, z: number, color: number,
  opts: MatOpts & { sx?: number; sy?: number; sz?: number } = {}
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), opts.material ?? mat(color, opts.rough));
  m.position.set(x, y, z);
  m.rotation.set(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0);
  m.scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
  m.castShadow = opts.cast ?? true;
  m.receiveShadow = opts.receive ?? true;
  parent.add(m);
  return m;
}

function torus(
  parent: THREE.Object3D, r: number, tube: number, x: number, y: number, z: number, color: number,
  opts: MatOpts & { arc?: number; sx?: number; sy?: number; sz?: number } = {}
): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.TorusGeometry(r, tube, 10, 28, opts.arc ?? Math.PI * 2),
    opts.material ?? mat(color, opts.rough)
  );
  m.position.set(x, y, z);
  m.rotation.set(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0);
  m.scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
  m.castShadow = opts.cast ?? true;
  m.receiveShadow = opts.receive ?? true;
  parent.add(m);
  return m;
}

/** 兩點之間的細桿：提把、支架、琴弦、植物莖都用它，避免懸空感。 */
function tubeBetween(
  parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, r: number, color: number,
  opts: MatOpts = {}
): THREE.Mesh {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), opts.material ?? mat(color, opts.rough));
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  m.castShadow = opts.cast ?? true;
  m.receiveShadow = opts.receive ?? true;
  parent.add(m);
  return m;
}

function canvasTexture(
  w: number, h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeat?: [number, number]
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  return tex;
}

const texMat = (tex: THREE.Texture, rough = 0.82, metal = 0.0) =>
  new THREE.MeshStandardMaterial({ map: tex, roughness: rough, metalness: metal });

const textureCache = new Map<string, THREE.CanvasTexture>();
function cachedTexture(key: string, make: () => THREE.CanvasTexture): THREE.CanvasTexture {
  const hit = textureCache.get(key);
  if (hit) return hit;
  const tex = make();
  textureCache.set(key, tex);
  return tex;
}

function woodTexture(base = '#9a6a42', dark = '#6f4828', light = '#c08b58', planks = 0): THREE.CanvasTexture {
  return cachedTexture(`wood:${base}:${dark}:${light}:${planks}`, () => canvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    let seed = 19;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 92; i++) {
      const y = rand() * h;
      ctx.strokeStyle = i % 3 ? dark : light;
      ctx.globalAlpha = 0.16 + rand() * 0.28;
      ctx.lineWidth = 1 + rand() * 3.2;
      ctx.beginPath();
      ctx.moveTo(-10, y);
      for (let x = 0; x <= w; x += 42) ctx.lineTo(x, y + Math.sin(x * 0.018 + i) * 5 + (rand() - 0.5) * 4);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < 7; i++) {
      const x = rand() * w, y = rand() * h;
      ctx.strokeStyle = dark;
      for (let r = 3; r < 18; r += 4) { ctx.beginPath(); ctx.ellipse(x, y, r * 1.7, r, 0.2, 0, Math.PI * 2); ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    if (planks > 0) {
      const ph = h / planks;
      for (let i = 0; i <= planks; i++) {
        ctx.fillStyle = 'rgba(70,42,22,0.72)';
        ctx.fillRect(0, i * ph - 2, w, 4);
        ctx.fillRect(((i * 197) % w), i * ph, 4, ph);
      }
    }
  }, [1, 1]));
}

function fabricTexture(base: string, thread = 'rgba(255,255,255,0.20)', repeat: [number, number] = [5, 5]): THREE.CanvasTexture {
  return cachedTexture(`fabric:${base}:${thread}:${repeat.join('x')}`, () => canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      ctx.fillStyle = y % 8 ? thread : 'rgba(0,0,0,0.13)';
      ctx.fillRect(0, y, w, 1.4);
    }
    for (let x = 0; x < w; x += 4) {
      ctx.fillStyle = x % 8 ? 'rgba(0,0,0,0.08)' : thread;
      ctx.fillRect(x, 0, 1.2, h);
    }
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.10)';
      ctx.fillRect((i * 73) % w, (i * 131) % h, 2, 1);
    }
  }, repeat));
}

function plasterTexture(base = '#f1dfc2'): THREE.CanvasTexture {
  return canvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 5200; i++) {
      ctx.fillStyle = i % 3 ? 'rgba(255,255,255,0.10)' : 'rgba(122,92,58,0.09)';
      ctx.fillRect((i * 83) % w, (i * 149) % h, 2, 2);
    }
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(255,255,255,0.16)');
    grad.addColorStop(1, 'rgba(105,76,45,0.10)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }, [3, 1.4]);
}

function concreteTexture(): THREE.CanvasTexture {
  return canvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#9ba1a6';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      ctx.fillStyle = i % 4 ? 'rgba(255,255,255,0.10)' : 'rgba(45,52,58,0.13)';
      ctx.fillRect((i * 67) % w, (i * 113) % h, 2, 2);
    }
    ctx.strokeStyle = 'rgba(62,70,76,0.55)';
    ctx.lineWidth = 5;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h); ctx.stroke();
  }, [4, 4]);
}


/** 老車庫程序化紋理：斑駁磚牆、裂縫油漬地坪、鏽蝕金屬、牛皮紙箱、海報、灰塵玻璃。 */
function agedBrickTexture(): THREE.CanvasTexture {
  return cachedTexture('aged-brick', () => canvasTexture(768, 512, (ctx, w, h) => {
    ctx.fillStyle = '#b7a58c'; ctx.fillRect(0, 0, w, h);
    let seed = 41; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const bh = 42, bw = 118;
    for (let row = 0; row * bh < h; row++) {
      for (let col = -1; col * bw < w; col++) {
        const x = col * bw + (row % 2 ? bw / 2 : 0), y = row * bh;
        const tones = ['#a9826a', '#b28a6d', '#9c7a63', '#ac8668', '#96755e'];
        ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
        ctx.fillRect(x + 3, y + 3, bw - 6, bh - 6);
        ctx.fillStyle = 'rgba(255,240,215,0.13)'; ctx.fillRect(x + 3, y + 3, bw - 6, 7);
        ctx.fillStyle = 'rgba(60,42,28,0.20)'; ctx.fillRect(x + 3, y + bh - 11, bw - 6, 8);
      }
    }
    // 斑駁灰泥殘片
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(216,204,182,${0.14 + rand() * 0.2})`;
      ctx.beginPath();
      const x = rand() * w, y = rand() * h, r = 18 + rand() * 58;
      ctx.ellipse(x, y, r, r * (0.35 + rand() * 0.5), rand() * 3, 0, Math.PI * 2); ctx.fill();
    }
    // 水痕與油漬往下流
    for (let i = 0; i < 18; i++) {
      const x = rand() * w, y = rand() * h * 0.5, len = 70 + rand() * 220;
      const gr = ctx.createLinearGradient(0, y, 0, y + len);
      gr.addColorStop(0, 'rgba(74,62,46,0.34)'); gr.addColorStop(1, 'rgba(74,62,46,0)');
      ctx.fillStyle = gr; ctx.fillRect(x, y, 5 + rand() * 16, len);
    }
    // 裂紋
    ctx.strokeStyle = 'rgba(52,40,28,0.55)'; ctx.lineWidth = 1.6;
    for (let i = 0; i < 9; i++) {
      let x = rand() * w, y = rand() * h * 0.6;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let k = 0; k < 8; k++) { x += (rand() - 0.5) * 46; y += 18 + rand() * 30; ctx.lineTo(x, y); }
      ctx.stroke();
    }
    for (let i = 0; i < 7000; i++) {
      ctx.fillStyle = i % 3 ? 'rgba(255,246,228,0.08)' : 'rgba(50,38,24,0.10)';
      ctx.fillRect(rand() * w, rand() * h, 2, 2);
    }
    const vg = ctx.createLinearGradient(0, h * 0.72, 0, h);
    vg.addColorStop(0, 'rgba(48,38,24,0)'); vg.addColorStop(1, 'rgba(48,38,24,0.38)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
  }, [3, 1.6]));
}

function agedConcreteTexture(): THREE.CanvasTexture {
  return cachedTexture('aged-concrete', () => canvasTexture(768, 768, (ctx, w, h) => {
    ctx.fillStyle = '#8f959a'; ctx.fillRect(0, 0, w, h);
    let seed = 97; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(${90 + rand() * 50},${92 + rand() * 46},${94 + rand() * 42},${0.16 + rand() * 0.22})`;
      ctx.beginPath(); ctx.ellipse(rand() * w, rand() * h, 40 + rand() * 150, 30 + rand() * 100, rand() * 3, 0, Math.PI * 2); ctx.fill();
    }
    for (let i = 0; i < 16000; i++) {
      ctx.fillStyle = i % 4 ? 'rgba(255,255,255,0.09)' : 'rgba(40,46,52,0.14)';
      ctx.fillRect(rand() * w, rand() * h, 2, 2);
    }
    // 油漬
    for (let i = 0; i < 12; i++) {
      const x = rand() * w, y = rand() * h, r = 24 + rand() * 74;
      const gr = ctx.createRadialGradient(x, y, 2, x, y, r);
      gr.addColorStop(0, 'rgba(28,30,34,0.5)'); gr.addColorStop(0.7, 'rgba(28,30,34,0.26)'); gr.addColorStop(1, 'rgba(28,30,34,0)');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.62, rand() * 3, 0, Math.PI * 2); ctx.fill();
    }
    // 裂縫
    ctx.strokeStyle = 'rgba(46,50,54,0.6)';
    for (let i = 0; i < 11; i++) {
      ctx.lineWidth = 1 + rand() * 1.8;
      let x = rand() * w, y = rand() * h;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let k = 0; k < 9; k++) { x += (rand() - 0.5) * 90; y += (rand() - 0.5) * 90; ctx.lineTo(x, y); }
      ctx.stroke();
    }
    // 輪胎痕弧線
    ctx.strokeStyle = 'rgba(34,36,40,0.30)'; ctx.lineCap = 'round';
    for (const [x, y, r, a0] of [[190, 620, 300, -0.4], [250, 660, 300, -0.4], [640, 140, 260, 2.4], [590, 110, 260, 2.4]] as const) {
      ctx.lineWidth = 17; ctx.beginPath(); ctx.arc(x, y, r, a0, a0 + 1.15); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(58,64,70,0.65)'; ctx.lineWidth = 6; ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  }, [3, 3]));
}

function rustTexture(base: string): THREE.CanvasTexture {
  return cachedTexture(`rust:${base}`, () => canvasTexture(384, 384, (ctx, w, h) => {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    let seed = base.length * 31 + 7; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 30; i++) { // 刮痕露金屬
      ctx.strokeStyle = `rgba(210,216,220,${0.12 + rand() * 0.25})`; ctx.lineWidth = 1 + rand() * 2;
      const x = rand() * w, y = rand() * h;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (rand() - 0.5) * 130, y + (rand() - 0.5) * 40); ctx.stroke();
    }
    for (let i = 0; i < 46; i++) { // 鏽斑
      const x = rand() * w, y = rand() * h, r = 4 + rand() * 20;
      const gr = ctx.createRadialGradient(x, y, 1, x, y, r);
      gr.addColorStop(0, 'rgba(122,66,32,0.42)'); gr.addColorStop(0.55, 'rgba(150,84,40,0.22)'); gr.addColorStop(1, 'rgba(150,84,40,0)');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.7, rand() * 3, 0, Math.PI * 2); ctx.fill();
    }
    for (let i = 0; i < 12; i++) { // 鏽水流痕
      const x = rand() * w, y = rand() * h * 0.6;
      const gr = ctx.createLinearGradient(0, y, 0, y + 90);
      gr.addColorStop(0, 'rgba(130,72,36,0.22)'); gr.addColorStop(1, 'rgba(130,72,36,0)');
      ctx.fillStyle = gr; ctx.fillRect(x, y, 3 + rand() * 7, 90);
    }
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.07)' : 'rgba(30,26,20,0.10)';
      ctx.fillRect(rand() * w, rand() * h, 2, 2);
    }
  }, [1.6, 1.6]));
}

function cardboardTexture(hand: string): THREE.CanvasTexture {
  return cachedTexture(`cardboard:${hand}`, () => canvasTexture(384, 320, (ctx, w, h) => {
    ctx.fillStyle = '#b08254'; ctx.fillRect(0, 0, w, h);
    let seed = hand.length * 53 + 3; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let y = 0; y < h; y += 5) { ctx.fillStyle = y % 10 ? 'rgba(255,240,210,0.06)' : 'rgba(80,52,26,0.08)'; ctx.fillRect(0, y, w, 1.6); }
    for (let i = 0; i < 22; i++) {
      ctx.fillStyle = `rgba(96,64,34,${0.08 + rand() * 0.16})`;
      ctx.beginPath(); ctx.ellipse(rand() * w, rand() * h, 14 + rand() * 52, 8 + rand() * 30, rand() * 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(226,204,164,0.85)'; ctx.fillRect(w / 2 - 26, 0, 52, h); // 膠帶
    ctx.fillStyle = 'rgba(255,252,240,0.35)'; ctx.fillRect(w / 2 - 26, 0, 10, h);
    ctx.save(); ctx.translate(w / 2, h * 0.56); ctx.rotate(-0.045);
    ctx.fillStyle = 'rgba(58,40,24,0.88)'; ctx.textAlign = 'center';
    ctx.font = 'bold 54px "PingFang TC","Microsoft JhengHei",sans-serif';
    ctx.fillText(hand, 0, 0);
    ctx.font = '26px "PingFang TC","Microsoft JhengHei",sans-serif'; ctx.fillStyle = 'rgba(58,40,24,0.62)';
    ctx.fillText('小心輕放 · MAZYLAB', 0, 44);
    ctx.restore();
    ctx.strokeStyle = 'rgba(70,46,24,0.5)'; ctx.lineWidth = 5; ctx.strokeRect(4, 4, w - 8, h - 8);
  }));
}

function posterTexture(kind: 'van' | 'map' | 'camp'): THREE.CanvasTexture {
  return cachedTexture(`poster:${kind}`, () => canvasTexture(448, 608, (ctx, w, h) => {
    ctx.fillStyle = '#e9dcbc'; ctx.fillRect(0, 0, w, h);
    let seed = kind.length * 71; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    if (kind === 'van') {
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#7ec8e8'); sky.addColorStop(0.6, '#f6dfae'); sky.addColorStop(1, '#e8a56b');
      ctx.fillStyle = sky; ctx.fillRect(24, 24, w - 48, h - 150);
      ctx.fillStyle = '#f7e3ac'; ctx.beginPath(); ctx.arc(w * 0.76, 130, 52, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3f7d9e'; ctx.fillRect(24, 330, w - 48, 90);
      ctx.fillStyle = '#efd9a0'; ctx.beginPath(); ctx.moveTo(24, h - 126); ctx.quadraticCurveTo(w / 2, 400, w - 24, 452); ctx.lineTo(w - 24, h - 126); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#7fb69e'; ctx.beginPath(); ctx.roundRect(96, 356, 256, 104, 38); ctx.fill();
      ctx.fillStyle = '#dff3f2'; ctx.fillRect(122, 378, 150, 42);
      ctx.fillStyle = '#31594c'; ctx.fillRect(168, 378, 7, 42); ctx.fillRect(224, 378, 7, 42);
      ctx.fillStyle = '#12161c'; ctx.fillRect(282, 408, 48, 36);
      ctx.strokeStyle = '#20c8ee'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(306, 426, 11, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff8ea'; ctx.fillRect(96, 444, 256, 12);
      ctx.fillStyle = '#26313a'; for (const x of [150, 306]) { ctx.beginPath(); ctx.arc(x, 466, 27, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#28473d'; ctx.textAlign = 'center';
      ctx.font = 'bold 56px "PingFang TC","Microsoft JhengHei",sans-serif'; ctx.fillText('我要趣露營', w / 2, h - 62);
      ctx.font = '27px Arial'; ctx.fillStyle = '#7a6a4c'; ctx.fillText('MAZYLAB · EST. 2016', w / 2, h - 24);
    } else if (kind === 'map') {
      ctx.fillStyle = '#efe3c2'; ctx.fillRect(24, 24, w - 48, h - 48);
      ctx.fillStyle = '#a9d8df'; ctx.beginPath(); ctx.moveTo(w * 0.6, 24); ctx.quadraticCurveTo(w * 0.78, h * 0.4, w - 24, h * 0.52); ctx.lineTo(w - 24, 24); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#b7d3a8';
      for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.ellipse(90 + (i % 3) * 120, 130 + Math.floor(i / 3) * 150, 88, 58, i, 0, Math.PI * 2); ctx.fill(); }
      ctx.strokeStyle = '#c8553d'; ctx.lineWidth = 8; ctx.setLineDash([20, 13]); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(84, 500); ctx.bezierCurveTo(190, 410, 240, 460, 300, 340); ctx.bezierCurveTo(340, 260, 330, 180, 372, 110); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#28473d'; ctx.textAlign = 'center';
      ctx.font = 'bold 44px "PingFang TC","Microsoft JhengHei",sans-serif'; ctx.fillText('露營地圖', w / 2, 84);
      ctx.font = 'bold 30px "PingFang TC","Microsoft JhengHei",sans-serif';
      ctx.fillText('溫暖的家', 96, 548); ctx.fillText('金黃沙灘', 300, 312); ctx.fillText('山頂營地', 356, 160);
      for (const [x, y, c] of [[84, 500, '#2e7d6b'], [300, 340, '#e8834f'], [372, 110, '#4f7de8']] as const) {
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, 17, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
      }
    } else {
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#16264a'); sky.addColorStop(0.65, '#2c4a6e'); sky.addColorStop(1, '#6e5248');
      ctx.fillStyle = sky; ctx.fillRect(24, 24, w - 48, h - 150);
      for (let i = 0; i < 220; i++) { ctx.fillStyle = `rgba(255,255,255,${0.3 + rand() * 0.7})`; ctx.beginPath(); ctx.arc(30 + rand() * (w - 60), 30 + rand() * 300, rand() * 1.8 + 0.4, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#f7ead0'; ctx.beginPath(); ctx.arc(w * 0.8, 110, 34, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#1d3358'; ctx.beginPath(); ctx.arc(w * 0.77, 100, 30, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#17392f'; ctx.fillRect(24, 420, w - 48, h - 546);
      ctx.fillStyle = '#e8834f'; ctx.beginPath(); ctx.moveTo(120, 470); ctx.lineTo(224, 330); ctx.lineTo(330, 470); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#8a4b2a'; ctx.beginPath(); ctx.moveTo(196, 470); ctx.lineTo(224, 382); ctx.lineTo(254, 470); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#28473d'; ctx.textAlign = 'center';
      ctx.font = 'bold 50px "PingFang TC","Microsoft JhengHei",sans-serif'; ctx.fillText('星空下見', w / 2, h - 62);
      ctx.font = '26px Arial'; ctx.fillStyle = '#7a6a4c'; ctx.fillText('CAMP MORE · WORRY LESS', w / 2, h - 24);
    }
    // 泛黃、摺痕、圖釘孔
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(160,120,64,${0.05 + rand() * 0.13})`;
      ctx.beginPath(); ctx.ellipse(rand() * w, rand() * h, 16 + rand() * 60, 10 + rand() * 40, rand() * 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(120,92,52,0.35)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, h * 0.38); ctx.lineTo(w, h * 0.42); ctx.stroke();
    ctx.fillStyle = '#8a4b2a';
    for (const [x, y] of [[26, 26], [w - 26, 26]]) { ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill(); }
  }));
}

function dustyGlassTexture(): THREE.CanvasTexture {
  return cachedTexture('dusty-glass', () => canvasTexture(384, 256, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#cfe4e2'); gr.addColorStop(0.6, '#b9cbc0'); gr.addColorStop(1, '#93a894');
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    let seed = 13; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 46; i++) { // 灰塵污漬
      ctx.fillStyle = `rgba(112,102,78,${0.08 + rand() * 0.2})`;
      ctx.beginPath(); ctx.ellipse(rand() * w, rand() * h, 12 + rand() * 58, 8 + rand() * 34, rand() * 3, 0, Math.PI * 2); ctx.fill();
    }
    for (let i = 0; i < 16; i++) { // 雨痕
      const x = rand() * w;
      ctx.strokeStyle = 'rgba(90,96,84,0.35)'; ctx.lineWidth = 2 + rand() * 3;
      ctx.beginPath(); ctx.moveTo(x, rand() * 40); ctx.lineTo(x + (rand() - 0.5) * 14, h); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,252,238,0.5)'; // 擦拭過的亮區
    ctx.beginPath(); ctx.ellipse(w * 0.36, h * 0.42, 74, 52, -0.4, 0, Math.PI * 2); ctx.fill();
  }));
}

function rugTexture(): THREE.CanvasTexture {
  return canvasTexture(768, 512, (ctx, w, h) => {
    ctx.fillStyle = '#477f72';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d9c49a';
    ctx.fillRect(26, 26, w - 52, h - 52);
    ctx.fillStyle = '#8db8a4';
    ctx.fillRect(58, 58, w - 116, h - 116);
    ctx.strokeStyle = '#f3e5c3';
    ctx.lineWidth = 5;
    ctx.strokeRect(82, 82, w - 164, h - 164);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    for (let i = 0; i < 9; i++) {
      ctx.rotate(Math.PI / 4.5);
      ctx.strokeStyle = i % 2 ? 'rgba(255,246,220,0.62)' : 'rgba(55,105,91,0.62)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(0, -150); ctx.lineTo(105, 0); ctx.lineTo(0, 150); ctx.lineTo(-105, 0); ctx.closePath(); ctx.stroke();
    }
    ctx.restore();
    for (let y = 0; y < h; y += 5) {
      ctx.fillStyle = y % 10 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(0, y, w, 1.5);
    }
  });
}

type SceneKind = 'beach' | 'mountain' | 'campfire' | 'stars' | 'lake' | 'forest' | 'window' | 'tv';

/** 程序繪製的風景圖：有天空漸層、遠近景、光影與顆粒，讀起來像照片而非色塊。 */
function sceneryTexture(kind: SceneKind): THREE.CanvasTexture {
  return cachedTexture(`scenery:${kind}`, () => canvasTexture(640, 480, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    if (kind === 'stars' || kind === 'campfire') {
      sky.addColorStop(0, '#101c3d'); sky.addColorStop(0.62, '#27476d'); sky.addColorStop(1, '#7a5a68');
    } else if (kind === 'beach' || kind === 'tv') {
      sky.addColorStop(0, '#72c7ec'); sky.addColorStop(0.55, '#cdeffd'); sky.addColorStop(1, '#fff0bd');
    } else {
      sky.addColorStop(0, '#8fd0ef'); sky.addColorStop(0.58, '#dff3e4'); sky.addColorStop(1, '#fff2c8');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    let seed = kind.length * 101 + 17;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    if (kind === 'stars' || kind === 'campfire') {
      for (let i = 0; i < 260; i++) {
        ctx.fillStyle = `rgba(255,255,255,${0.35 + rand() * 0.65})`;
        ctx.beginPath(); ctx.arc(rand() * w, rand() * h * 0.62, rand() * 1.8 + 0.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#f7ead0';
      ctx.beginPath(); ctx.arc(w * 0.82, h * 0.18, 30, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#1b2c50';
      ctx.beginPath(); ctx.arc(w * 0.795, h * 0.165, 27, 0, Math.PI * 2); ctx.fill();
    } else {
      const sun = ctx.createRadialGradient(w * 0.78, h * 0.2, 4, w * 0.78, h * 0.2, 105);
      sun.addColorStop(0, 'rgba(255,246,180,1)');
      sun.addColorStop(0.28, 'rgba(255,220,110,0.92)');
      sun.addColorStop(1, 'rgba(255,220,110,0)');
      ctx.fillStyle = sun;
      ctx.fillRect(w * 0.48, 0, w * 0.52, h * 0.52);
      ctx.fillStyle = 'rgba(255,255,255,0.82)';
      for (const [cx, cy, s] of [[0.2, 0.2, 1], [0.48, 0.14, 0.72], [0.66, 0.3, 0.58]] as const) {
        for (let i = 0; i < 5; i++) {
          ctx.beginPath();
          ctx.ellipse(w * cx + (i - 2) * 34 * s, h * cy + Math.sin(i) * 7, 48 * s, 18 * s, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    const ridge = (base: number, amp: number, color: string, snow = false) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, h);
      const pts: [number, number][] = [];
      for (let x = 0; x <= w; x += 64) {
        const y = base - Math.abs(Math.sin(x * 0.012 + base)) * amp - rand() * amp * 0.35;
        pts.push([x, y]);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath(); ctx.fill();
      if (snow) {
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        for (const [x, y] of pts.filter((_, i) => i % 2 === 0)) {
          ctx.beginPath(); ctx.moveTo(x - 28, y + 34); ctx.lineTo(x, y); ctx.lineTo(x + 30, y + 36);
          ctx.lineTo(x + 12, y + 28); ctx.lineTo(x, y + 40); ctx.lineTo(x - 13, y + 27); ctx.closePath(); ctx.fill();
        }
      }
    };
    if (kind === 'mountain' || kind === 'stars') {
      ridge(h * 0.72, 150, '#6d8fa8', true);
      ridge(h * 0.88, 105, '#315f52');
    } else if (kind === 'forest' || kind === 'window') {
      ridge(h * 0.76, 95, '#7fae8b');
      ridge(h * 0.94, 70, '#3f7d55');
    } else if (kind === 'lake') {
      ridge(h * 0.68, 120, '#6689a0', true);
    }
    const pine = (x: number, y: number, s: number, color = '#245c3d') => {
      ctx.fillStyle = '#5b3d25';
      ctx.fillRect(x - 3 * s, y - 28 * s, 6 * s, 30 * s);
      ctx.fillStyle = color;
      for (let i = 0; i < 3; i++) {
        const ww = (46 - i * 10) * s, yy = y - (24 + i * 30) * s;
        ctx.beginPath(); ctx.moveTo(x - ww / 2, yy); ctx.lineTo(x, yy - 48 * s); ctx.lineTo(x + ww / 2, yy); ctx.closePath(); ctx.fill();
      }
    };
    if (kind === 'beach' || kind === 'tv') {
      const sea = ctx.createLinearGradient(0, h * 0.52, 0, h * 0.82);
      sea.addColorStop(0, '#2e9fc4'); sea.addColorStop(1, '#75d2dc');
      ctx.fillStyle = sea; ctx.fillRect(0, h * 0.52, w, h * 0.3);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 4;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 18) ctx.lineTo(x, h * (0.58 + i * 0.045) + Math.sin(x * 0.035 + i) * 4);
        ctx.stroke();
      }
      ctx.fillStyle = '#f4d894'; ctx.beginPath(); ctx.moveTo(0, h); ctx.lineTo(0, h * 0.82);
      ctx.quadraticCurveTo(w * 0.52, h * 0.72, w, h * 0.88); ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
      // 薄荷綠露營車剪影與遮陽棚
      ctx.fillStyle = '#7fb69e'; ctx.beginPath(); ctx.roundRect(w * 0.58, h * 0.66, 150, 72, 24); ctx.fill();
      ctx.fillStyle = '#dff3f2'; ctx.fillRect(w * 0.615, h * 0.69, 92, 28);
      ctx.fillStyle = '#31594c'; ctx.fillRect(w * 0.655, h * 0.69, 5, 28); ctx.fillRect(w * 0.705, h * 0.69, 5, 28);
      ctx.fillStyle = '#12161c'; ctx.fillRect(w * 0.735, h * 0.735, 34, 24);
      ctx.strokeStyle = '#20c8ee'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(w * 0.762, h * 0.76, 8, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff8ea'; ctx.fillRect(w * 0.58, h * 0.795, 150, 9);
      ctx.fillStyle = '#26313a';
      for (const x of [0.625, 0.76]) { ctx.beginPath(); ctx.arc(w * x, h * 0.815, 17, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#f7ead0'; ctx.beginPath(); ctx.moveTo(w * 0.58, h * 0.67); ctx.lineTo(w * 0.42, h * 0.76); ctx.lineTo(w * 0.43, h * 0.83); ctx.lineTo(w * 0.58, h * 0.76); ctx.closePath(); ctx.fill();
    } else if (kind === 'lake') {
      const lake = ctx.createLinearGradient(0, h * 0.62, 0, h);
      lake.addColorStop(0, '#8fd3e8'); lake.addColorStop(1, '#2f7fa8');
      ctx.fillStyle = lake; ctx.fillRect(0, h * 0.62, w, h * 0.38);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      for (let i = 0; i < 22; i++) {
        const y = h * 0.66 + rand() * h * 0.3, x = rand() * w;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 35 + rand() * 70, y); ctx.stroke();
      }
      for (let i = 0; i < 13; i++) pine(20 + i * 52 + rand() * 18, h * 0.68 + rand() * 12, 0.62 + rand() * 0.5);
    } else {
      ctx.fillStyle = kind === 'campfire' || kind === 'stars' ? '#18392f' : '#4d8a5c';
      ctx.fillRect(0, h * 0.82, w, h * 0.18);
      for (let i = 0; i < 15; i++) pine(18 + i * 44 + rand() * 16, h * (0.88 + rand() * 0.08), 0.72 + rand() * 0.75, kind === 'campfire' ? '#173f32' : '#245c3d');
    }
    if (kind === 'mountain' || kind === 'forest' || kind === 'stars') {
      // 帳篷與營地燈
      ctx.fillStyle = '#e8834f';
      ctx.beginPath(); ctx.moveTo(w * 0.36, h * 0.9); ctx.lineTo(w * 0.5, h * 0.68); ctx.lineTo(w * 0.65, h * 0.9); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#8a4b2a';
      ctx.beginPath(); ctx.moveTo(w * 0.465, h * 0.9); ctx.lineTo(w * 0.5, h * 0.76); ctx.lineTo(w * 0.54, h * 0.9); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffe3a3'; ctx.beginPath(); ctx.arc(w * 0.7, h * 0.86, 9, 0, Math.PI * 2); ctx.fill();
    }
    if (kind === 'campfire') {
      ctx.strokeStyle = '#5b3d25'; ctx.lineWidth = 13; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(w * 0.39, h * 0.91); ctx.lineTo(w * 0.61, h * 0.84); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w * 0.4, h * 0.84); ctx.lineTo(w * 0.62, h * 0.92); ctx.stroke();
      for (const [s, col] of [[1, '#e85d26'], [0.72, '#f49c2e'], [0.45, '#ffe08a']] as const) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(w * 0.5, h * (0.88 - 0.34 * s));
        ctx.quadraticCurveTo(w * (0.5 + 0.11 * s), h * 0.78, w * 0.5, h * 0.9);
        ctx.quadraticCurveTo(w * (0.5 - 0.11 * s), h * 0.78, w * 0.5, h * (0.88 - 0.34 * s));
        ctx.fill();
      }
      ctx.fillStyle = '#7fb69e'; ctx.beginPath(); ctx.roundRect(w * 0.66, h * 0.72, 132, 64, 20); ctx.fill();
      ctx.fillStyle = '#dff3f2'; ctx.fillRect(w * 0.695, h * 0.75, 76, 24);
      ctx.fillStyle = '#31594c'; ctx.fillRect(w * 0.73, h * 0.75, 4, 24); ctx.fillRect(w * 0.775, h * 0.75, 4, 24);
      ctx.fillStyle = '#12161c'; ctx.fillRect(w * 0.8, h * 0.79, 28, 20);
      ctx.fillStyle = '#26313a'; for (const x of [0.7, 0.83]) { ctx.beginPath(); ctx.arc(w * x, h * 0.875, 14, 0, Math.PI * 2); ctx.fill(); }
    }
    // 照片顆粒與暗角
    for (let i = 0; i < 1800; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.045)';
      ctx.fillRect(rand() * w, rand() * h, 1.4, 1.4);
    }
    const vig = ctx.createRadialGradient(w / 2, h / 2, h * 0.28, w / 2, h / 2, h * 0.82);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(20,18,12,0.24)');
    ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
  }));
}

function mapTexture(): THREE.CanvasTexture {
  return canvasTexture(768, 512, (ctx, w, h) => {
    ctx.fillStyle = '#efe3c2'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#a9d8df'; ctx.beginPath(); ctx.moveTo(w * 0.58, 0); ctx.quadraticCurveTo(w * 0.72, h * 0.42, w, h * 0.5); ctx.lineTo(w, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#b7d3a8';
    for (let i = 0; i < 9; i++) { ctx.beginPath(); ctx.ellipse(80 + (i % 3) * 150, 90 + Math.floor(i / 3) * 130, 105, 62, i, 0, Math.PI * 2); ctx.fill(); }
    ctx.strokeStyle = 'rgba(122,145,105,0.55)'; ctx.lineWidth = 2;
    for (let x = 0; x < w; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y < h; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    ctx.strokeStyle = '#c8553d'; ctx.lineWidth = 9; ctx.setLineDash([22, 14]); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(92, 414); ctx.bezierCurveTo(250, 330, 330, 390, 462, 282); ctx.bezierCurveTo(560, 202, 590, 150, 668, 104); ctx.stroke();
    ctx.setLineDash([]);
    const pin = (x: number, y: number, label: string, col: string) => {
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, 21, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x - 13, y + 14); ctx.lineTo(x, y + 42); ctx.lineTo(x + 13, y + 14); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#28473d'; ctx.font = 'bold 31px "PingFang TC","Microsoft JhengHei",sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(label, x, y - 34);
    };
    pin(92, 414, '溫暖的家', '#2e7d6b');
    pin(462, 282, '金黃沙灘', '#e8834f');
    pin(668, 104, '山頂營地', '#4f7de8');
    ctx.fillStyle = '#28473d'; ctx.font = 'bold 38px "PingFang TC","Microsoft JhengHei",sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('週末露營路線', 34, 52);
    ctx.font = '24px "PingFang TC","Microsoft JhengHei",sans-serif'; ctx.fillStyle = '#6b5a43';
    ctx.fillText('海岸公路 5.0 km · 山路慢慢開', 36, 88);
  });
}

function mazePlaqueTexture(): THREE.CanvasTexture {
  return canvasTexture(640, 360, (ctx, w, h) => {
    ctx.fillStyle = '#12161c'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d7dde2'; ctx.lineWidth = 10; ctx.strokeRect(112, 28, 416, 205);
    ctx.lineWidth = 17; ctx.strokeStyle = '#f4f7f8'; ctx.lineCap = 'square';
    const seg = (x1: number, y1: number, x2: number, y2: number) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
    seg(150, 205, 150, 72); seg(150, 72, 260, 72); seg(260, 72, 260, 150); seg(205, 150, 380, 150);
    seg(380, 150, 380, 72); seg(380, 72, 492, 72); seg(492, 72, 492, 205); seg(405, 205, 492, 205);
    seg(205, 205, 205, 112); seg(320, 205, 320, 112);
    ctx.strokeStyle = '#20c8ee'; ctx.lineWidth = 12;
    for (const r of [42, 27, 13]) { ctx.beginPath(); ctx.arc(320, 140, r, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = '#20c8ee';
    for (const [x, y] of [[112, 28], [528, 28], [112, 233], [528, 233]]) { ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#e8edf0'; ctx.textAlign = 'center'; ctx.font = 'bold 54px Arial,sans-serif';
    ctx.fillText('MAZYLAB', w / 2, 292);
    ctx.fillStyle = '#9fb3bd'; ctx.font = 'bold 25px Arial,sans-serif';
    ctx.fillText('TECH STATE', w / 2, 330);
  });
}

function labelTexture(title: string, sub: string, bg = '#f7ead0', fg = '#31594c'): THREE.CanvasTexture {
  return cachedTexture(`label:${title}:${sub}:${bg}:${fg}`, () => canvasTexture(384, 192, (ctx, w, h) => {
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = fg; ctx.lineWidth = 8; ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = fg; ctx.textAlign = 'center';
    ctx.font = 'bold 48px "PingFang TC","Microsoft JhengHei",sans-serif';
    ctx.fillText(title, w / 2, 82);
    ctx.font = '28px "PingFang TC","Microsoft JhengHei",sans-serif';
    ctx.fillText(sub, w / 2, 132);
  }));
}

function logEndTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#c99a63'; ctx.fillRect(0, 0, w, h);
    for (let r = 112; r > 8; r -= 13) {
      ctx.strokeStyle = r % 26 ? '#9a6a42' : '#7c512e';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(w / 2, h / 2, r, r * 0.92, 0.15, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = '#6f4828'; ctx.beginPath(); ctx.arc(w / 2, h / 2, 7, 0, Math.PI * 2); ctx.fill();
  });
}

const glassMat = () => new THREE.MeshPhysicalMaterial({
  color: 0xdff4ff, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.18,
  clearcoat: 0.7, clearcoatRoughness: 0.12,
});
const metalMat = (color = 0x8d99a5, rough = 0.34) => mat(color, rough, 0.72);
const plasticMat = (color: number, rough = 0.48) => mat(color, rough, 0.02);


function textSprite(text: string, scale = 1, bg = 'rgba(24,34,30,0.82)', fg = '#fff6e0'): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  const r = 34;
  ctx.beginPath();
  ctx.roundRect(6, 18, 500, 92, r);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.font = 'bold 52px "PingFang TC","Microsoft JhengHei",sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(2.2 * scale, 0.55 * scale, 1);
  return sp;
}

/** 停車場實體標示（2026-12-18 Mo：標示牌浮空、車穿過）：
 *  牌面一律背板＋雙面字面固定在柱體／機身上；格號與禁停字改地面標線。 */
function parkingSignTexture(lines: string[], bg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 768; c.height = lines.length > 1 ? 320 : 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect(4, 4, c.width - 8, c.height - 8, 30); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.roundRect(10, 10, c.width - 20, c.height - 20, 24); ctx.stroke();
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  lines.forEach((line, i) => {
    ctx.font = `bold ${lines.length > 1 && i > 0 ? 58 : 72}px "PingFang TC","Microsoft JhengHei",sans-serif`;
    ctx.fillText(line, c.width / 2, c.height * (i + 0.5) / lines.length, c.width - 60);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 2;
  return tex;
}
function parkingPlaque(parent: THREE.Object3D, text: string, w: number, h: number,
  x: number, y: number, z: number, ry: number, bg: string): void {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; g.name = 'parking-sign-plaque';
  box(g, w, h, 0.045, 0, 0, 0, 0x394353, { rough: 0.5 });
  const tex = parkingSignTexture([text], bg);
  for (const side of [1, -1]) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.03, h - 0.03),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 }));
    face.position.z = side * 0.026; if (side < 0) face.rotation.y = Math.PI;
    g.add(face);
  }
  parent.add(g);
}
function parkingGroundMark(parent: THREE.Object3D, text: string, w: number, h: number,
  x: number, y: number, z: number, rz: number, bg: string): void {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshStandardMaterial({ map: parkingSignTexture([text], bg), roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.rotation.set(-Math.PI / 2, 0, rz); m.position.set(x, y, z);
  m.receiveShadow = true; m.name = 'parking-ground-mark'; parent.add(m);
}
/** 雙立柱牌：柱腳落地、牌面鎖在柱上，位置由呼叫端放在車道外。 */
function parkingPoleSign(parent: THREE.Object3D, lines: string[], bg: string,
  x: number, groundY: number, z: number, ry: number, w = 3.0): void {
  const g = new THREE.Group(); g.position.set(x, groundY, z); g.rotation.y = ry; g.name = 'parking-gate-sign';
  for (const px of [-w / 2 + 0.3, w / 2 - 0.3]) {
    // 牌柱分開不穿插（Mo 2026-12-25）：柱退到牌背後 0.13m，
    // 支架齊平接牌背與柱面，柱身不穿背面字面。
    cyl(g, 0.055, 0.055, 3.15, px, 1.575, -0.13, 0x6b7682, { rough: 0.35 });
    box(g, 0.34, 0.1, 0.34, px, 0.05, -0.13, 0x394353, { rough: 0.6 });
  }
  // 雙面夾柱：前後兩塊牌夾住雙柱，兩面字都不被柱擋、柱不穿牌
  box(g, w, 1.15, 0.07, 0, 2.55, 0, 0x394353, { rough: 0.5 });
  box(g, w, 1.15, 0.07, 0, 2.55, -0.26, 0x394353, { rough: 0.5 });
  const tex = parkingSignTexture(lines, bg);
  for (const [fz, flip] of [[0.041, false], [-0.301, true]] as const) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.06, 1.09),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 }));
    face.position.set(0, 2.55, fz); if (flip) face.rotation.y = Math.PI;
    g.add(face);
  }
  parent.add(g);
}

function signBoard(text: string, sub: string, w = 4.6, h = 1.5): THREE.Group {
  const g = new THREE.Group();
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 340;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#14532d';
  ctx.fillRect(0, 0, 1024, 340);
  ctx.strokeStyle = '#f5f0dc';
  ctx.lineWidth = 14;
  ctx.strokeRect(18, 18, 988, 304);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = 'bold 118px "PingFang TC","Microsoft JhengHei",sans-serif';
  ctx.fillText(text, 512, 158);
  ctx.font = 'bold 72px "PingFang TC","Microsoft JhengHei",sans-serif';
  ctx.fillStyle = '#cdeeda';
  ctx.fillText(sub, 512, 268);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, 0.12),
    [mat(0x8a8f96), mat(0x8a8f96), mat(0x8a8f96), mat(0x8a8f96),
     new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }), mat(0x14532d)]
  );
  board.castShadow = true;
  g.add(board);
  // 柱頂齊平托住牌底，不穿進牌面（Mo 2026-12-25 牌柱不穿插）
  cyl(g, 0.07, 0.07, 2.6, -w / 2 + 0.5, -h / 2 - 1.3, 0, 0x9aa0a8);
  cyl(g, 0.07, 0.07, 2.6, w / 2 - 0.5, -h / 2 - 1.3, 0, 0x9aa0a8);
  return g;
}

/** 每件裝備的小模型（貨架、搬運、上車共用同一造型）。 */
function buildItemModel(id: string, color: number): THREE.Group {
  const g = new THREE.Group();
  const dark = 0x2b333c;
  if (id === 'tent') {
    const fabric = texMat(fabricTexture('#d97742', 'rgba(255,255,255,0.16)', [7, 3]), 0.94);
    const body = cyl(g, 0.2, 0.2, 1.02, 0, 0, 0, color, { rz: Math.PI / 2, material: fabric, seg: 24 });
    body.scale.z = 0.92;
    for (const x of [-0.51, 0.51]) {
      cyl(g, 0.195, 0.195, 0.035, x, 0, 0, 0xb95f32, { rz: Math.PI / 2, material: texMat(fabricTexture('#b95f32', 'rgba(255,255,255,0.13)', [4, 4]), 0.96), seg: 24 });
      torus(g, 0.2, 0.012, x * 0.96, 0, 0, 0x8a4b2a, { ry: Math.PI / 2, rough: 0.9 });
    }
    // 拉鍊、縫線與壓縮綁帶
    box(g, 0.9, 0.018, 0.026, 0, 0.105, 0.172, 0x5b4632, { rough: 0.75 });
    for (let i = 0; i < 13; i++) box(g, 0.018, 0.028, 0.01, -0.42 + i * 0.07, 0.105, 0.19, 0xd8c7a8, { cast: false });
    for (const x of [-0.31, 0.31]) {
      torus(g, 0.212, 0.035, x, 0, 0, 0x5b4632, { ry: Math.PI / 2, material: texMat(fabricTexture('#5b4632', 'rgba(255,255,255,0.12)', [3, 2]), 0.98) });
      roundedBox(g, 0.09, 0.07, 0.035, x, 0.19, 0.1, dark, { material: plasticMat(dark, 0.42), radius: 0.012 });
    }
    torus(g, 0.17, 0.022, 0, 0.2, 0, 0x6b4f30, { arc: Math.PI, material: texMat(fabricTexture('#6b4f30'), 0.98) });
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.15), texMat(fabricTexture('#b95f32', 'rgba(255,240,210,0.25)', [4, 4]), 0.98));
    patch.position.set(-0.34, 0.1, 0.175); patch.rotation.set(-0.35, 0.1, 0.12); g.add(patch);
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.17), texMat(labelTexture('帳篷', 'TENT · 4人', '#fff3d6', '#8a4b2a'), 0.8));
    label.position.set(0, -0.03, 0.196);
    g.add(label);
  } else if (id === 'sleeping') {
    const fabric = texMat(fabricTexture('#496fc4', 'rgba(255,255,255,0.17)', [7, 4]), 0.97);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.215, 0.58, 6, 18), fabric);
    body.rotation.z = Math.PI / 2;
    body.scale.z = 0.94;
    body.castShadow = body.receiveShadow = true;
    g.add(body);
    for (let i = 0; i < 6; i++) {
      torus(g, 0.216, 0.009, -0.38 + i * 0.15, 0, 0, 0x36579f, { ry: Math.PI / 2, rough: 0.96, cast: false });
    }
    for (const x of [-0.24, 0.24]) {
      torus(g, 0.228, 0.032, x, 0, 0, 0xf2c14e, { ry: Math.PI / 2, material: texMat(fabricTexture('#d9a92f', 'rgba(255,255,255,0.14)', [3, 2]), 0.95) });
      roundedBox(g, 0.1, 0.065, 0.04, x, 0.2, 0.09, dark, { material: plasticMat(dark, 0.4), radius: 0.012 });
    }
    cyl(g, 0.13, 0.17, 0.12, 0.52, 0, 0, 0x36579f, { rz: Math.PI / 2, material: fabric, seg: 20 });
    torus(g, 0.075, 0.012, 0.6, 0.08, 0, 0xf7ead0, { ry: 0.5, rz: 0.7, rough: 0.9 });
    const spatch = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.13), texMat(fabricTexture('#7d9bd8', 'rgba(255,255,255,0.3)', [4, 4]), 0.98));
    spatch.position.set(0.3, 0.12, 0.185); spatch.rotation.set(-0.4, -0.15, -0.1); g.add(spatch);
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.15), texMat(labelTexture('睡袋', 'SLEEPING BAG', '#eef3ff', '#36579f'), 0.85));
    label.position.set(-0.02, -0.02, 0.205);
    label.rotation.x = -0.08;
    g.add(label);
  } else if (id === 'firewood') {
    const bark = texMat(woodTexture('#7c512e', '#4e3018', '#a97848'), 1);
    const end = texMat(logEndTexture(), 0.92);
    const spots: [number, number, number][] = [
      [-0.17, -0.13, 0], [0, -0.14, 0.02], [0.17, -0.13, -0.01],
      [-0.09, 0.03, 0.01], [0.09, 0.03, -0.01], [0, 0.18, 0],
    ];
    for (const [z, y, xo] of spots) {
      const log = cyl(g, 0.082, 0.088, 0.86, xo, y, z, color, {
        rz: Math.PI / 2, material: [bark, end, end], seg: 18,
      });
      log.rotation.x = z * 2;
    }
    for (const x of [-0.28, 0.28]) {
      torus(g, 0.29, 0.018, x, 0.02, 0, 0xc9a86a, { ry: Math.PI / 2, sx: 1, sy: 1, sz: 0.82, rough: 1 });
      sphere(g, 0.035, x, 0.31, 0, 0xa9854f, { rough: 1 });
    }
    const tag = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.14), texMat(labelTexture('木柴', 'FIREWOOD', '#f7ead0', '#6f4828'), 0.9));
    tag.position.set(0, 0.02, 0.29);
    g.add(tag);
  } else if (id === 'cooler') {
    const shell = plasticMat(0xf2f5f2, 0.42);
    const lidMat = plasticMat(0x63b8ad, 0.46);
    roundedBox(g, 0.78, 0.5, 0.5, 0, -0.02, 0, 0xf2f5f2, { material: shell, radius: 0.055 });
    roundedBox(g, 0.82, 0.15, 0.54, 0, 0.29, 0, color, { material: lidMat, radius: 0.045 });
    roundedBox(g, 0.62, 0.055, 0.36, 0, 0.385, 0, 0x7fd4c9, { material: plasticMat(0x7fd4c9, 0.5), radius: 0.02 });
    for (const x of [-0.24, 0.24]) {
      roundedBox(g, 0.11, 0.17, 0.035, x, 0.18, 0.272, dark, { material: plasticMat(dark, 0.38), radius: 0.014 });
      box(g, 0.055, 0.025, 0.012, x, 0.18, 0.295, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.28), cast: false });
    }
    for (const side of [-1, 1]) {
      torus(g, 0.14, 0.022, side * 0.42, 0.08, 0, dark, {
        ry: Math.PI / 2, arc: Math.PI, rz: side > 0 ? -Math.PI / 2 : Math.PI / 2,
        material: plasticMat(dark, 0.45),
      });
      cyl(g, 0.045, 0.045, 0.035, side * 0.4, -0.16, 0.16, 0x63b8ad, { rz: Math.PI / 2, material: lidMat });
    }
    for (const x of [-0.3, -0.1, 0.1, 0.3]) box(g, 0.018, 0.36, 0.012, x, -0.03, 0.257, 0xd7dedb, { cast: false });
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.21), texMat(labelTexture('食材冰桶', 'COOLER · 保冷', '#eafffb', '#27766d'), 0.55));
    label.position.set(0, -0.02, 0.259);
    g.add(label);
    torus(g, 0.2, 0.024, 0, 0.42, 0, dark, { arc: Math.PI, material: plasticMat(dark, 0.45) });
    for (const [sx, sy, rz] of [[-0.28, 0.12, 0.5], [0.3, -0.18, -0.35], [0.12, 0.16, 0.9]] as const) {
      box(g, 0.14, 0.008, 0.006, sx, sy, 0.262, 0xb9c4c0, { rz, cast: false });
    }
  } else if (id === 'drone') {
    const shell = plasticMat(0x394353, 0.34);
    const carbon = plasticMat(0x171d26, 0.42);
    roundedBox(g, 0.48, 0.17, 0.62, 0, 0.02, 0, color, { material: shell, radius: 0.07 });
    roundedBox(g, 0.36, 0.08, 0.42, 0, 0.13, -0.02, 0x4a5768, { material: plasticMat(0x4a5768, 0.3), radius: 0.035 });
    box(g, 0.2, 0.018, 0.08, 0, 0.18, -0.16, 0x20c8ee, { material: plasticMat(0x20c8ee, 0.3), cast: false });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const ax = sx * 0.38, az = sz * 0.36;
      tubeBetween(g, new THREE.Vector3(sx * 0.16, 0.05, sz * 0.18), new THREE.Vector3(ax, 0.09, az), 0.035, 0x2b333c, { material: carbon });
      cyl(g, 0.065, 0.075, 0.11, ax, 0.13, az, 0x222831, { material: metalMat(0x596270, 0.3), seg: 18 });
      cyl(g, 0.028, 0.028, 0.07, ax, 0.21, az, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.22) });
      for (const a of [0.35, 0.35 + Math.PI / 2]) {
        const blade = roundedBox(g, 0.46, 0.012, 0.055, ax, 0.25, az, 0x20262f, {
          material: plasticMat(0x20262f, 0.36), radius: 0.006, ry: a + sx * sz * 0.4, cast: false,
        });
        blade.rotation.z = sx * 0.025;
      }
      sphere(g, 0.028, ax, 0.02, az + sz * 0.055, sz < 0 ? 0xff5a4e : 0x51e07a, {
        material: new THREE.MeshStandardMaterial({ color: sz < 0 ? 0xff5a4e : 0x51e07a, emissive: sz < 0 ? 0xff2d20 : 0x18b84e, emissiveIntensity: 0.8, roughness: 0.3 }),
        cast: false,
      });
      tubeBetween(g, new THREE.Vector3(sx * 0.17, -0.05, sz * 0.2), new THREE.Vector3(sx * 0.24, -0.28, sz * 0.27), 0.018, 0x222831, { material: carbon });
      box(g, 0.16, 0.025, 0.05, sx * 0.24, -0.29, sz * 0.27, 0x222831, { material: carbon });
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      torus(g, 0.24, 0.011, sx * 0.38, 0.24, sz * 0.36, 0x394353, { rx: Math.PI / 2, material: plasticMat(0x394353, 0.5), cast: false });
    }
    sphere(g, 0.105, 0, -0.08, 0.34, 0x171d26, { material: carbon });
    cyl(g, 0.062, 0.07, 0.07, 0, -0.08, 0.43, 0x0d1117, { rx: Math.PI / 2, material: plasticMat(0x0d1117, 0.24) });
    const lens = cyl(g, 0.045, 0.045, 0.012, 0, -0.08, 0.472, 0x6fd3ff, {
      rx: Math.PI / 2, material: new THREE.MeshPhysicalMaterial({ color: 0x6fd3ff, roughness: 0.05, metalness: 0.1, clearcoat: 1 }), cast: false,
    });
    lens.castShadow = false;
    for (const x of [-0.12, 0.12]) sphere(g, 0.035, x, 0.03, 0.325, 0x11161d, { material: plasticMat(0x11161d, 0.2), sz: 0.45 });
  } else if (id === 'pano') {
    const shell = plasticMat(0x20262f, 0.36);
    roundedBox(g, 0.34, 0.62, 0.22, 0, 0.05, 0, color, { material: shell, radius: 0.055 });
    roundedBox(g, 0.28, 0.5, 0.025, 0, 0.02, 0.117, 0x11161d, { material: plasticMat(0x11161d, 0.24), radius: 0.018 });
    for (const side of [-1, 1]) {
      sphere(g, 0.125, 0, 0.24, side * 0.105, 0x10151c, { material: plasticMat(0x10151c, 0.22), sz: 0.62 });
      const lens = sphere(g, 0.088, 0, 0.24, side * 0.16, 0x6fd3ff, {
        material: new THREE.MeshPhysicalMaterial({ color: 0x7fdcff, roughness: 0.04, metalness: 0.05, clearcoat: 1, transparent: true, opacity: 0.88 }),
        sz: 0.42, cast: false,
      });
      sphere(g, 0.026, -0.035, 0.285, side * 0.205, 0xffffff, { material: new THREE.MeshBasicMaterial({ color: 0xffffff }), sz: 0.25, cast: false });
      lens.castShadow = false;
    }
    const screenTex = canvasTexture(256, 320, (ctx, w, h) => {
      ctx.fillStyle = '#0d2733'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#20c8ee'; ctx.beginPath(); ctx.arc(w / 2, 118, 58, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#dff8ff'; ctx.font = 'bold 34px Arial'; ctx.textAlign = 'center'; ctx.fillText('360°', w / 2, 132);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 27px Arial'; ctx.fillText('5.7K  ● REC', w / 2, 232);
      ctx.fillStyle = '#8fe3ff'; ctx.font = '23px Arial'; ctx.fillText('MAZYLAB CAM', w / 2, 278);
    });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.24),
      new THREE.MeshStandardMaterial({ map: screenTex, emissive: 0xffffff, emissiveMap: screenTex, emissiveIntensity: 0.42, roughness: 0.22 }));
    screen.position.set(0, -0.08, 0.134);
    g.add(screen);
    cyl(g, 0.035, 0.035, 0.018, 0.1, -0.27, 0.125, 0xe84b3c, { rx: Math.PI / 2, material: plasticMat(0xe84b3c, 0.35) });
    cyl(g, 0.026, 0.026, 0.018, -0.1, -0.27, 0.125, 0x596270, { rx: Math.PI / 2, material: metalMat(0x596270, 0.3) });
    // 自拍桿：三段伸縮桿與握把
    tubeBetween(g, new THREE.Vector3(0.22, -0.18, -0.03), new THREE.Vector3(0.42, -0.58, -0.1), 0.026, 0x596270, { material: metalMat(0x8d99a5, 0.28) });
    tubeBetween(g, new THREE.Vector3(0.36, -0.47, -0.085), new THREE.Vector3(0.5, -0.76, -0.13), 0.034, 0x222831, { material: plasticMat(0x222831, 0.62) });
    for (let i = 0; i < 4; i++) torus(g, 0.037, 0.006, 0.415 + i * 0.028, -0.59 - i * 0.055, -0.1 - i * 0.01, 0x394353, { rx: 0.45, rz: -0.45, cast: false });
  } else if (id === 'guitar') {
    const wood = texMat(woodTexture('#b5773a', '#7c4a20', '#d9a05f'), 0.58);
    const darkWood = texMat(woodTexture('#6b4423', '#402712', '#96643a'), 0.66);
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.46);
    shape.bezierCurveTo(0.34, -0.46, 0.42, -0.22, 0.34, -0.02);
    shape.bezierCurveTo(0.28, 0.12, 0.2, 0.16, 0.22, 0.3);
    shape.bezierCurveTo(0.24, 0.46, 0.12, 0.54, 0, 0.54);
    shape.bezierCurveTo(-0.12, 0.54, -0.24, 0.46, -0.22, 0.3);
    shape.bezierCurveTo(-0.2, 0.16, -0.28, 0.12, -0.34, -0.02);
    shape.bezierCurveTo(-0.42, -0.22, -0.34, -0.46, 0, -0.46);
    const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 2, curveSegments: 24 });
    const body = new THREE.Mesh(bodyGeo, wood);
    body.position.set(0, -0.08, -0.09);
    body.castShadow = body.receiveShadow = true;
    g.add(body);
    cyl(g, 0.125, 0.125, 0.018, 0, 0.08, 0.105, 0x1d120a, { rx: Math.PI / 2, rough: 1 });
    torus(g, 0.145, 0.016, 0, 0.08, 0.112, 0xe8d3ae, { material: texMat(woodTexture('#e8d3ae', '#b08968', '#fff3d6'), 0.7) });
    torus(g, 0.168, 0.008, 0, 0.08, 0.112, 0x6b4423, { material: darkWood });
    const guard = sphere(g, 0.17, 0.14, -0.02, 0.1, 0x3a2415, { material: plasticMat(0x3a2415, 0.5), sx: 1, sy: 1.25, sz: 0.08, cast: false });
    guard.rotation.z = -0.4;
    roundedBox(g, 0.24, 0.055, 0.035, 0, -0.28, 0.105, 0x2b1d12, { material: darkWood, radius: 0.012 });
    box(g, 0.18, 0.014, 0.012, 0, -0.255, 0.128, 0xf7ead0, { cast: false });
    const neck = roundedBox(g, 0.105, 0.78, 0.055, 0.035, 0.72, 0.045, 0x6b4423, { material: darkWood, radius: 0.018, rz: -0.09 });
    neck.rotation.x = -0.03;
    roundedBox(g, 0.14, 0.24, 0.06, 0.105, 1.18, 0.035, 0x4e3018, { material: darkWood, radius: 0.025, rz: -0.09 });
    for (let i = 0; i < 9; i++) {
      box(g, 0.105, 0.008, 0.008, 0.012 + i * 0.006, 0.42 + i * 0.075, 0.078, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.25), rz: -0.09, cast: false });
    }
    for (let i = 0; i < 6; i++) {
      const x = -0.045 + i * 0.018;
      tubeBetween(g, new THREE.Vector3(x, -0.27, 0.132), new THREE.Vector3(0.075 + x * 0.65, 1.24, 0.075), 0.0028, i < 3 ? 0xb08a57 : 0xd7dde2, {
        material: metalMat(i < 3 ? 0xb08a57 : 0xd7dde2, 0.25), cast: false,
      });
      const side = i < 3 ? -1 : 1;
      cyl(g, 0.018, 0.018, 0.055, 0.105 + side * 0.09, 1.08 + (i % 3) * 0.09, 0.035, 0xc8ccd2, { rz: Math.PI / 2, material: metalMat(0xc8ccd2, 0.25) });
      sphere(g, 0.026, 0.105 + side * 0.13, 1.08 + (i % 3) * 0.09, 0.035, 0xf7ead0, { material: plasticMat(0xf7ead0, 0.45), sx: 0.65, sy: 1.25 });
    }
    g.scale.setScalar(0.78);
    g.position.y -= 0.08;
  } else if (id === 'lantern') {
    cyl(g, 0.17, 0.2, 0.09, 0, -0.24, 0, 0x394353, { material: metalMat(0x394353, 0.38), seg: 20 });
    cyl(g, 0.14, 0.16, 0.42, 0, 0.02, 0, 0xffe3a3, {
      material: new THREE.MeshStandardMaterial({ color: 0xffe3a3, emissive: 0xffc46b, emissiveIntensity: 0.75, roughness: 0.25, transparent: true, opacity: 0.92 }), seg: 20,
    });
    cyl(g, 0.19, 0.14, 0.12, 0, 0.29, 0, 0x2e7d6b, { material: metalMat(0x2e7d6b, 0.4), seg: 20 });
    torus(g, 0.17, 0.016, 0, 0.36, 0, 0x222831, { arc: Math.PI });
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.4;
      tubeBetween(g, new THREE.Vector3(Math.cos(a) * 0.17, -0.2, Math.sin(a) * 0.17), new THREE.Vector3(Math.cos(a) * 0.15, 0.26, Math.sin(a) * 0.15), 0.012, 0x394353);
    }
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.14), texMat(labelTexture('營燈', 'LANTERN', '#fff3d6', '#8a6a1f'), 0.7));
    label.position.set(0, -0.34, 0.16); g.add(label);
  } else if (id === 'cooking') {
    // 瓦斯罐＋爐頭＋小鍋，是一套可啟用的戶外炊具
    cyl(g, 0.17, 0.185, 0.42, -0.18, -0.08, 0, 0x4f7de8, { material: texMat(rustTexture('#4f7de8'), 0.44, 0.55), seg: 24 });
    sphere(g, 0.17, -0.18, 0.13, 0, 0x4f7de8, { material: texMat(rustTexture('#4f7de8'), 0.44, 0.55), sy: 0.55 });
    cyl(g, 0.055, 0.07, 0.1, -0.18, 0.25, 0, 0xb08a57, { material: metalMat(0xb08a57, 0.32), seg: 16 });
    torus(g, 0.075, 0.016, -0.18, 0.32, 0, 0xc8553d, { rx: Math.PI / 2, material: plasticMat(0xc8553d, 0.5) });
    cyl(g, 0.16, 0.19, 0.08, 0.24, -0.2, 0.02, 0x596270, { material: metalMat(0x8d99a5, 0.34), seg: 22 });
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.4;
      tubeBetween(g, new THREE.Vector3(0.24, -0.15, 0.02), new THREE.Vector3(0.24 + Math.cos(a) * 0.2, -0.02, 0.02 + Math.sin(a) * 0.2), 0.014, 0x394353, { material: metalMat(0x394353, 0.42) });
    }
    cyl(g, 0.21, 0.18, 0.16, 0.24, 0.08, 0.02, 0x394353, { material: metalMat(0x596270, 0.32), seg: 24 });
    cyl(g, 0.22, 0.22, 0.025, 0.24, 0.175, 0.02, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.26), seg: 24 });
    torus(g, 0.11, 0.014, 0.24, 0.22, 0.02, 0x222831, { arc: Math.PI });
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.15), texMat(labelTexture('瓦斯爐具', 'STOVE', '#eef3ff', '#36579f'), 0.65));
    label.position.set(-0.02, -0.34, 0.2); g.add(label);
  } else if (id === 'chair') {
    const fab = texMat(fabricTexture('#e8834f', 'rgba(255,255,255,0.16)', [5, 3]), 0.97);
    roundedBox(g, 0.56, 0.07, 0.5, 0, -0.02, 0.02, color, { material: fab, radius: 0.03, rx: 0.06 });
    roundedBox(g, 0.56, 0.62, 0.07, 0, 0.34, -0.26, color, { material: fab, radius: 0.03, rx: -0.16 });
    roundedBox(g, 0.4, 0.13, 0.05, 0, 0.58, -0.31, 0xf7ead0, { material: texMat(fabricTexture('#e8dcc0'), 0.97), radius: 0.02, rx: -0.16 });
    for (const sx of [-1, 1]) {
      tubeBetween(g, new THREE.Vector3(sx * 0.27, -0.34, 0.24), new THREE.Vector3(sx * 0.27, 0.02, -0.2), 0.02, 0x8d99a5, { material: metalMat(0x8d99a5, 0.34) });
      tubeBetween(g, new THREE.Vector3(sx * 0.27, -0.34, -0.24), new THREE.Vector3(sx * 0.27, 0.62, -0.32), 0.02, 0x8d99a5, { material: metalMat(0x8d99a5, 0.34) });
      roundedBox(g, 0.09, 0.045, 0.42, sx * 0.31, 0.2, 0, color, { material: fab, radius: 0.02 });
    }
  } else if (id === 'table') {
    const topMat = texMat(woodTexture('#a97a4e', '#75502f', '#c99a63', 4), 0.8);
    for (let i = 0; i < 5; i++) roundedBox(g, 0.92, 0.035, 0.115, 0, 0.3, -0.26 + i * 0.13, 0xa97a4e, { material: topMat, radius: 0.014 });
    for (const sx of [-1, 1]) {
      tubeBetween(g, new THREE.Vector3(sx * 0.4, -0.32, 0.26), new THREE.Vector3(sx * 0.34, 0.28, -0.24), 0.018, 0x596270, { material: metalMat(0x8d99a5, 0.34) });
      tubeBetween(g, new THREE.Vector3(sx * 0.4, -0.32, -0.26), new THREE.Vector3(sx * 0.34, 0.28, 0.24), 0.018, 0x596270, { material: metalMat(0x8d99a5, 0.34) });
      roundedBox(g, 0.34, 0.05, 0.34, sx * 0.62, -0.02, 0, 0x7fb69e, { material: texMat(fabricTexture('#7fb69e'), 0.97), radius: 0.02 });
      roundedBox(g, 0.34, 0.42, 0.05, sx * 0.62, 0.24, -0.18, 0x7fb69e, { material: texMat(fabricTexture('#7fb69e'), 0.97), radius: 0.02, rx: -0.14 });
    }
    cyl(g, 0.07, 0.055, 0.11, -0.28, 0.375, 0.08, 0xc8553d, { material: plasticMat(0xc8553d, 0.4), seg: 18 });
  } else if (id === 'coffee') {
    roundedBox(g, 0.62, 0.08, 0.42, 0, -0.28, 0, 0x6b4423, { material: texMat(woodTexture('#6b4423', '#402712', '#96643a'), 0.75), radius: 0.025 });
    cyl(g, 0.11, 0.14, 0.24, -0.18, -0.08, 0, 0xf7ead0, { material: plasticMat(0xf7ead0, 0.42), seg: 22 });
    cyl(g, 0.13, 0.08, 0.16, -0.18, 0.1, 0, 0x8a5a3b, { material: plasticMat(0x8a5a3b, 0.5), seg: 22 });
    cyl(g, 0.035, 0.045, 0.2, 0.14, -0.08, 0.05, 0x394353, { material: metalMat(0x596270, 0.3), seg: 16 });
    sphere(g, 0.13, 0.14, 0.12, 0.05, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.28), sy: 0.82 });
    tubeBetween(g, new THREE.Vector3(0.2, 0.16, 0.05), new THREE.Vector3(0.36, 0.24, 0.05), 0.018, 0x394353, { material: metalMat(0x394353, 0.42) });
    cyl(g, 0.075, 0.06, 0.11, 0.28, -0.18, -0.12, 0xc8553d, { material: plasticMat(0xc8553d, 0.42), seg: 18 });
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.15), texMat(labelTexture('咖啡器具', 'COFFEE', '#fff3d6', '#6b4423'), 0.7));
    label.position.set(0, -0.38, 0.16); g.add(label);
  } else if (id === 'backpack') {
    const fab = texMat(fabricTexture('#2e7d6b', 'rgba(255,255,255,0.15)', [6, 5]), 0.98);
    sphere(g, 0.34, 0, 0, 0, color, { material: fab, sx: 0.92, sy: 1.22, sz: 0.72 });
    roundedBox(g, 0.42, 0.34, 0.16, 0, -0.14, 0.24, color, { material: fab, radius: 0.06 });
    torus(g, 0.13, 0.02, 0, 0.46, 0, 0x394353, { arc: Math.PI, material: texMat(fabricTexture('#394353'), 0.98) });
    for (const sx of [-1, 1]) {
      torus(g, 0.2, 0.032, sx * 0.2, 0.08, -0.2, 0x394353, { ry: 0.5, sx: 0.7, sy: 1.35, material: texMat(fabricTexture('#394353'), 0.98) });
      cyl(g, 0.075, 0.085, 0.3, sx * 0.34, -0.18, 0.05, 0x7fd4c9, { material: plasticMat(0x7fd4c9, 0.4), seg: 16 });
      cyl(g, 0.04, 0.04, 0.06, sx * 0.34, 0, 0.05, 0x222831, { seg: 12 });
    }
    tubeBetween(g, new THREE.Vector3(0, 0.34, 0.26), new THREE.Vector3(0, -0.3, 0.3), 0.014, 0x2b333c, { cast: false });
    for (const y of [0.18, -0.05]) {
      box(g, 0.5, 0.045, 0.02, 0, y, 0.27, 0xf2c14e, { cast: false });
      roundedBox(g, 0.09, 0.07, 0.035, 0, y, 0.29, 0x222831, { radius: 0.012 });
    }
    cyl(g, 0.11, 0.11, 0.62, 0, 0.5, -0.02, 0xe8834f, { rz: Math.PI / 2, material: texMat(fabricTexture('#d97742'), 0.97), seg: 18 });

  } else if (id === 'bike') {
    const sp = textSprite('🚲 旅行單車', 0.8);
    sp.position.y = 0.55;
    g.add(sp);
  }
  return g;
}


/** 摺疊器材上車的收納包形態（一包一包）：桌椅摺疊後是長條收納袋，不是展開的桌椅塞進車。 */
function buildStorageBag(label: string, sub: string, color: number, len = 0.82, r = 0.16): THREE.Group {
  const g = new THREE.Group();
  const fabric = texMat(fabricTexture('#' + color.toString(16).padStart(6, '0'), 'rgba(255,255,255,0.15)', [6, 3]), 0.97);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(r, len - r * 2, 6, 18), fabric);
  body.rotation.z = Math.PI / 2;
  body.scale.z = 0.92;
  body.castShadow = body.receiveShadow = true;
  g.add(body);
  for (const x of [-len * 0.3, len * 0.3]) {
    torus(g, r + 0.012, 0.028, x, 0, 0, 0x5b4632, { ry: Math.PI / 2, material: texMat(fabricTexture('#5b4632'), 0.98) });
    roundedBox(g, 0.085, 0.06, 0.035, x, r + 0.02, 0.07, 0x2b333c, { radius: 0.012 });
  }
  box(g, len * 0.78, 0.016, 0.024, 0, r * 0.62, r * 0.82, 0x5b4632, { rough: 0.75 });
  torus(g, r * 0.85, 0.02, 0, r + 0.02, 0, 0x6b4f30, { arc: Math.PI, material: texMat(fabricTexture('#6b4f30'), 0.98) });
  const tag = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.15), texMat(labelTexture(label, sub, '#fff3d6', '#8a4b2a'), 0.85));
  tag.position.set(0, -0.02, r * 0.95);
  g.add(tag);
  return g;
}


/** 可辨識的便利商店商品（2026-12-16 Mo：不要方塊看不出東西）。
 *  每種都有真實輪廓：瓶身瓶蓋、飯糰三角與海苔、泡麵杯與筷子、
 *  咖啡杯套杯蓋、洋芋片袋封口、冰淇淋甜筒與球。dir=朝店門方向。 */
function buildStoreProduct(parent: THREE.Object3D, prod: StoreProductDef,
  x: number, y: number, z: number, dir: number, scale = 1): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2; // 正面朝店門
  g.scale.setScalar(scale);
  parent.add(g);
  const label = (w: number, h: number, ly: number, lz: number, color: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({ color, roughness: 0.55 }));
    m.position.set(0, ly, lz); g.add(m); return m;
  };
  if (prod.id === 'drink') {
    const bottleMat = new THREE.MeshStandardMaterial({ color: 0x7fc4ee, roughness: 0.12, transparent: true, opacity: 0.78 });
    cyl(g, 0.085, 0.095, 0.34, 0, 0.17, 0, 0x7fc4ee, { material: bottleMat, seg: 20 });
    cyl(g, 0.035, 0.082, 0.1, 0, 0.39, 0, 0x7fc4ee, { material: bottleMat, seg: 20 });
    cyl(g, 0.042, 0.042, 0.055, 0, 0.465, 0, 0x1e6fd9, { seg: 16 });
    cyl(g, 0.097, 0.097, 0.16, 0, 0.18, 0, 0xffffff, { seg: 20, cast: false });
    cyl(g, 0.099, 0.099, 0.07, 0, 0.18, 0, prod.color, { seg: 20, cast: false });
    label(0.1, 0.035, 0.18, 0.101, 0xffffff);
  } else if (prod.id === 'onigiri') {
    const shape = new THREE.Shape();
    shape.moveTo(-0.19, 0); shape.lineTo(0.19, 0); shape.lineTo(0, 0.34); shape.closePath();
    const rice = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth: 0.11, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 2 }),
      mat(0xfffaf0, 0.92));
    rice.position.z = -0.055; rice.castShadow = rice.receiveShadow = true; g.add(rice);
    roundedBox(g, 0.17, 0.2, 0.145, 0, 0.1, 0, 0x1d2b24, { radius: 0.02, rough: 0.85 }); // 海苔
    sphere(g, 0.045, 0, 0.27, 0.075, 0xf28c5a, { sz: 0.45 }); // 鮭魚餡露出
    label(0.12, 0.05, 0.1, 0.078, 0xf28c5a);
  } else if (prod.id === 'noodle') {
    cyl(g, 0.16, 0.115, 0.3, 0, 0.15, 0, 0xf5ead2, { seg: 24 });
    cyl(g, 0.163, 0.145, 0.13, 0, 0.16, 0, prod.color, { seg: 24, cast: false });
    cyl(g, 0.17, 0.17, 0.025, 0, 0.312, 0, 0xc8553d, { seg: 24 }); // 杯蓋
    label(0.16, 0.06, 0.16, 0.16, 0xfff3d6);
    tubeBetween(g, new THREE.Vector3(-0.05, 0.3, 0.02), new THREE.Vector3(-0.16, 0.55, 0.05), 0.012, 0x8a5a3b);
    tubeBetween(g, new THREE.Vector3(0.0, 0.3, 0.04), new THREE.Vector3(-0.08, 0.57, 0.07), 0.012, 0xa97a4e);
    sphere(g, 0.055, 0.07, 0.34, 0.03, 0xf2c14e, { sy: 0.55 }); // 麵條
  } else if (prod.id === 'coffee_cup') {
    cyl(g, 0.115, 0.082, 0.32, 0, 0.16, 0, 0xfffaf0, { seg: 24 });
    cyl(g, 0.105, 0.092, 0.14, 0, 0.15, 0, 0xb5773a, { seg: 24, cast: false }); // 杯套
    cyl(g, 0.125, 0.125, 0.035, 0, 0.335, 0, 0x3a2c1c, { seg: 24 }); // 杯蓋
    roundedBox(g, 0.09, 0.025, 0.06, 0.03, 0.36, 0, 0x3a2c1c, { radius: 0.01 });
    label(0.1, 0.05, 0.15, 0.108, 0xfff3d6);
    sphere(g, 0.035, 0, 0.15, 0.112, 0x4a2f22, { sz: 0.35 }); // 咖啡豆圖案
  } else if (prod.id === 'snack') {
    roundedBox(g, 0.34, 0.42, 0.13, 0, 0.23, 0, prod.color, { radius: 0.055, rough: 0.5 });
    box(g, 0.35, 0.045, 0.1, 0, 0.455, 0, 0xd99a26); // 上封口
    box(g, 0.35, 0.045, 0.1, 0, 0.012, 0, 0xd99a26); // 下封口
    const logo = cyl(g, 0.105, 0.105, 0.012, 0, 0.28, 0.07, 0xc8553d, { rx: Math.PI / 2, seg: 24, cast: false });
    logo.scale.y = 1;
    label(0.2, 0.055, 0.28, 0.078, 0xfff3d6);
    for (const [px, py] of [[-0.09, 0.1], [0.02, 0.07], [0.1, 0.12]] as const)
      sphere(g, 0.055, px, py, 0.068, 0xf7d774, { sy: 0.62, sz: 0.3 }); // 洋芋片圖案
  } else { // icecream
    cyl(g, 0.105, 0.015, 0.3, 0, 0.15, 0, 0xc98d54, { seg: 20 }); // 甜筒（尖端朝下由半徑決定）
    for (let i = 0; i < 3; i++) torus(g, 0.085 - i * 0.024, 0.008, 0, 0.24 - i * 0.07, 0, 0xa97a4e, { rx: Math.PI / 2, cast: false });
    sphere(g, 0.135, 0, 0.38, 0, 0xfff3e0, { sy: 0.92 }); // 香草球
    sphere(g, 0.1, 0.05, 0.48, 0.02, 0xf7c8d8, { sy: 0.85 }); // 草莓球
    sphere(g, 0.032, 0.05, 0.58, 0.02, 0xc0392b); // 櫻桃
    tubeBetween(g, new THREE.Vector3(0.05, 0.6, 0.02), new THREE.Vector3(0.1, 0.68, 0.02), 0.008, 0x5a3d20);
  }
  return g;
}

export class JourneySystem {
  public group = new THREE.Group();
  public stage: JourneyStage = 'none';
  public destination: JourneyDestination = 'beach';
  public carrying: string | null = null;
  /** 車庫勾選要帶出門的器材；預設全部未選，由玩家自己勾選（2026-12-17 Mo）。 */
  public selected = new Set<string>();
  public selectionOpen = false;
  public selectionConfirmed = false;
  /** 勾選的露營服飾與隨身物品；預設全部未選，由玩家自己勾選（2026-12-17 Mo）。變更時通知 main 讓主角夥伴穿戴。 */
  public outfit = new Set<string>();
  public onOutfitChange: ((ids: string[]) => void) | null = null;
  private focusedItemId: string | null = null;
  private photoChoice = new Map<string, THREE.Group>();
  private photoGlow = new Map<string, THREE.Mesh>();
  private destSigns = new Map<string, THREE.Group[]>();
  public loaded = new Set<string>();
  private shelfModels = new Map<string, THREE.Group>();
  private loadedModels = new Map<string, THREE.Group>();
  private loadedStraps = new Map<string, THREE.Group>();
  private roofFrames: THREE.Group[] = [];

  private carryModel: THREE.Group | null = null;
  private garageDoor: THREE.Mesh;
  private doorOpen01 = 0;
  /** 車開出車庫後，捲門晚幾秒才開始關（Mo 2026-12-20 更正：
   *  不是放慢關門速度，關門速度維持原樣）。 */
  private garageDoorCloseWait = 0;
  public doorOpening = false;
  private tvScreen: THREE.Mesh;
  /** 客廳電視介紹影片（2026-12-20 Mo）：進客廳就在電視上靜音循環播放；
   *  觸控電視放大到第一人稱眼前（不要全螢幕），放大後預設仍靜音，
   *  是否開聲音由使用者按「開聲音」決定；關閉回客廳續靜音循環。 */
  private tvVideoEl: HTMLVideoElement | null = null;
  private tvPanelEl: HTMLDivElement | null = null;
  private tvPlayBtnEl: HTMLButtonElement | null = null;
  private tvSoundBtnEl: HTMLButtonElement | null = null;
  private tvVolumeEl: HTMLInputElement | null = null;
  private tvStatusEl: HTMLDivElement | null = null;
  private tvTextureAttached = false;
  /** 電視本體用 CanvasTexture 逐格畫影片畫面：面板隱藏時 VideoTexture
   *  在部分瀏覽器（尤其 iPad）不送畫格會黑屏，手動 drawImage 較可靠。 */
  private tvCanvas: HTMLCanvasElement | null = null;
  private tvCanvasCtx: CanvasRenderingContext2D | null = null;
  private tvCanvasTexture: THREE.CanvasTexture | null = null;
  private tvFrameTimer = 0;
  private tvLastDrawnTime = -1;
  private tvTmpVec = new THREE.Vector3();
  public tvVideoOpen = false;
  /** 介紹影片流暢排程（2026-12-23 Mo 進入遊戲後影片仍卡）：
   *  首頁不載入；進客廳才串流，緩衝足夠才起播，避免邊載邊卡。
   *  tvPlayWanted 記住「應該播」意圖，canplay/progress 到達時再真正 play；
   *  tvPlayPending 防止重複 play() 互相打斷（AbortError／起播抖動）。 */
  private tvSourceAttached = false;
  private tvPlayWanted = false;
  private tvPlayPending = false;
  private tvBuffering = false;
  private tvBlobUrl: string | null = null;
  private tvBlobFetching = false;
  /** 供實機／headless 定位卡頓：緩衝秒數、readyState、貼圖預算。 */
  public get tvDebugState(): Record<string, unknown> {
    const v = this.tvVideoEl;
    let bufferedAhead = 0;
    if (v) {
      for (let i = 0; i < v.buffered.length; i++) {
        if (v.buffered.start(i) <= v.currentTime + 0.05 && v.buffered.end(i) > v.currentTime) {
          bufferedAhead = Math.max(bufferedAhead, v.buffered.end(i) - v.currentTime);
        }
      }
    }
    return {
      sourceAttached: this.tvSourceAttached,
      playWanted: this.tvPlayWanted,
      playPending: this.tvPlayPending,
      buffering: this.tvBuffering,
      panelOpen: this.tvVideoOpen,
      paused: v?.paused ?? null,
      muted: v?.muted ?? null,
      currentTime: v ? Number(v.currentTime.toFixed(3)) : null,
      duration: v && Number.isFinite(v.duration) ? Number(v.duration.toFixed(3)) : null,
      readyState: v?.readyState ?? null,
      networkState: v?.networkState ?? null,
      bufferedAhead: Number(bufferedAhead.toFixed(3)),
      textureWidth: this.tvCanvas?.width ?? null,
      textureHeight: this.tvCanvas?.height ?? null,
      textureFpsCap: 6,
      blobReady: !!this.tvBlobUrl,
    };
  }
  /** 電視影片目前是否真的出聲（播放中、未靜音、音量>0）：
   *  main 據此讓背景音樂自動讓路，不與電視聲重疊（2026-12-22 Mo）。 */
  public get tvAudioAudible(): boolean {
    const v = this.tvVideoEl;
    return !!v && !v.paused && !v.ended && !v.muted && v.volume > 0;
  }
  private checklistEl: HTMLDivElement;
  private gearSelectionEl: HTMLDivElement;
  /** 點客廳男女主角橢圓按鈕跳出的服飾勾選選單（2026-12-15 Mo）。 */
  private outfitEl: HTMLDivElement;
  public outfitOpen = false;
  /** 個人服裝／隨身裝備是否已確認；未確認前不得開露營器材清單或選目的地。 */
  public outfitConfirmed = false;
  /** 返回上一步：直接回前一選單，不再彈出重選選單（2026-12-16 Mo）。 */
  private reselectBtnEl: HTMLButtonElement;
  public onReturnToLiving: ((reason: 'personal' | 'destination') => void) | null = null;
  public onLoadedGearRemoved: ((ids: string[]) => void) | null = null;
  private checklistReopenEl: HTMLButtonElement;
  /** 清單目前是否允許顯示（車庫徒步時 true；坐上車／進車廂／離開車庫 false）。 */
  private checklistAllowed = false;
  /** 使用者按 ✕ 收起清單（2026-12-13 Mo：手機上清單擋正中間又關不掉）。 */
  private checklistCollapsed = false;
  private subtitleEl: HTMLDivElement;
  private fadeEl: HTMLDivElement;
  private subtitleTimer: number | null = null;
  private elapsed = 0;
  private livingGroup: THREE.Group | null = null;
  private garageGroup: THREE.Group | null = null;
  private highwayGroup: THREE.Group | null = null;
  /** 營地聯絡小路：常駐顯示，營地回望也看得到路接進來（不隨 stage 隱藏）。 */
  private connectorGroup: THREE.Group | null = null;
  /**
   * 公路／聯絡小路分段顯示索引（2026-12-30 Mo 濱海到達後操作卡很久）：
   * 濱海營地在公路段內，抵達後整條 1.4km 公路（兩店、隧道、橋、
   * 家前停車場、招牌）原本全部留在繪製與陰影遍歷裡。改為依焦點
   * 距離只顯示 320m 內的分段；路面／草地／沙灘／海面等長條幾何
   * 與目的地牌不分段，近處場景與碰撞完全不變，開近自動恢復。
   */
  private highwayChunks: { obj: THREE.Object3D; cx: number; cz: number; span: number }[] | null = null;
  private connectorChunks: { obj: THREE.Object3D; cx: number; cz: number; span: number }[] | null = null;
  private highwayVisibleChunks = 0;
  private highwayTotalChunks = 0;
  private connectorSignPosts: { x: number; z: number }[] = [];
  /** 公路東側海面／濕沙泡沫波紋 shader 時間 uniform（無貼圖）。 */
  private shoreTime = { value: 0 };
  private connectorTreeObstacles: { x: number; z: number }[] = [];
  private focusX = GARAGE_CENTER.x;
  private focusZ = 0;
  private indoorLights: { light: THREE.PointLight; base: number }[] = [];
  /** 便利商店買到的商品（id -> 數量），到營地可食用。 */
  public purchased = new Map<string, number>();
  private shopEl: HTMLDivElement;
  private shopOpenStore: string | null = null;
  /** 購物籃（storeId -> 商品id -> 數量）：白點/選單先加籃，櫃檯結帳才入庫存。 */
  public carts = new Map<string, Map<string, number>>();
  private lastReceipt = '';
  private lastReceiptStore: string | null = null;
  private storeSignMats: THREE.MeshStandardMaterial[] = [];
  private robotWaveArm: THREE.Group | null = null;
  private brewArm: THREE.Group | null = null;
  /** GLB 機器人／咖啡手臂關節（vinish.dev CC BY 4.0，見 README 署名）。 */
  private robotJoints: Record<string, THREE.Object3D> = {};
  private brewJoints: Record<string, THREE.Object3D> = {};
  private brewJoints2: Record<string, THREE.Object3D> = {};
  private coffeeStream: THREE.Mesh | null = null;
  private coffeeStream2: THREE.Mesh | null = null;
  /** 商店玻璃電動門（2026-12-16 Mo）：平常關閉，客人到門口才滑開。 */
  private storeDoors = new Map<string, { panels: THREE.Group[]; open01: number; target: number; sensor: THREE.Mesh; store: HighwayStoreDef }>();
  private doorSensorPos = { x: 0, z: 0, active: false };
  /** 全家／7-Eleven 機器人店員關節（CC BY 模型複本）。 */
  private clerkJoints: { joints: Record<string, THREE.Object3D>; phase: number }[] = [];
  public robotClerkCount = 0;
  /** 全家 GLB 已載入的 mesh 數（合併材質後約 17），供驗證。 */
  public familyMartModelMeshes = 0;
  /** 7-Eleven GLB 已載入的 mesh 數（合併材質後約 15），供驗證。 */
  public sevenModelMeshes = 0;
  /** 濱海露營場（公路東側 z=-1158 木柵門進場）。 */
  public coastalCamp = new CoastalCamp();
  /** 商店 GLB 分段載入狀態：遠店卸載釋放貼圖，避免新場景累積壓垮 iPad 材質。 */
  private storeGlbLoaders = new Map<string, () => Promise<void>>();
  private storeGlbLoaded = new Map<string, THREE.Group>();
  private storeGlbLoading = new Set<string>();
  private storeGlbGeneration = new Map<string, number>();
  private storeGlbRetryAt = 0;
  /** 家前停車場收費閘門欄杆（完整跨開口，車靠近自動往上抬）。 */
  private homeGateArm: THREE.Group | null = null;
  public homeGateOpen01 = 0;
  /** 閘桿本體動態碰撞（2026-12-26 Mo 人騎單車穿桿）：桿放下擋
   *  車／單車／步行／夥伴，抬起超過 0.72 移開放行，update 切換。 */
  public homeGateArmObstacle: Obstacle = {
    x: 200.2, z: -18.35, radius: 0, hw: 0.09, hl: 4.15, label: '收費閘門欄杆',
  };
  /** 出場未繳費時 main 鎖住閘門不抬起欄杆（2026-12-17 Mo：離開要繳費）。 */
  public homeGateHold = false;
  public coffeeArmCount = 0;
  /** MAZY 機器人只載入一份 geometry/texture，咖啡吧台與兩店店員 clone 共用。 */
  private mazyRobotPromise: Promise<THREE.Group> | null = null;
  private loadMazyRobot(): Promise<THREE.Group> {
    if (!this.mazyRobotPromise) {
      this.mazyRobotPromise = new GLTFLoader().loadAsync('assets/models/mazy_robot.glb')
        .then((gltf) => {
          normalizeImportedModel(gltf.scene, { preserveColor: true, emissiveIntensity: 0.07 });
          return gltf.scene as THREE.Group;
        });
    }
    return this.mazyRobotPromise.then((scene) => scene.clone(true) as THREE.Group);
  }
  /** 客廳茶几咖啡杯的熱氣（2026-12-14 Mo：咖啡色液面＋冒熱氣）。 */
  private livingCoffeeSteams: { sprite: THREE.Sprite; phase: number; x: number; y: number; z: number }[] = [];

  constructor(scene: THREE.Scene, private vanRoot: THREE.Group, private camera: THREE.Camera) {
    scene.add(this.group);
    this.livingGroup = this.buildLivingRoom();
    this.garageDoor = this.buildGarage();
    this.highwayGroup = this.buildHighway();
    this.connectorGroup = this.buildConnectorRoad();
    scene.add(this.connectorGroup);
    this.tvScreen = this.group.getObjectByName('journey-tv') as THREE.Mesh;
    this.buildLoadedModels();
    // DOM：清單、字幕、淡入淡出
    this.checklistEl = document.createElement('div');
    this.checklistEl.id = 'journey-checklist';
    // 出門清單在 HUD 根層（z-index:10）之下：右側資訊／功能彈出面板
    // 打開時要蓋在清單上，視角切換才按得到，不被清單擋住。
    this.checklistEl.style.cssText =
      'position:fixed;right:58px;top:150px;z-index:9;background:rgba(20,32,28,0.86);width:min(300px,calc(100vw - 76px));max-height:calc(100vh - 176px);overflow-y:auto;' +
      'border:2px solid rgba(255,240,200,0.65);border-radius:16px;padding:12px 14px;' +
      'color:#fff6e0;font:600 15px/1.65 "PingFang TC","Microsoft JhengHei",sans-serif;' +
      'pointer-events:none;display:none;box-shadow:0 8px 24px rgba(0,0,0,0.35)';
    document.body.appendChild(this.checklistEl);
    // 收起後靠右邊的小標籤，進度看得到、點了重開清單。
    this.checklistReopenEl = document.createElement('button');
    this.checklistReopenEl.id = 'journey-checklist-reopen';
    this.checklistReopenEl.type = 'button';
    this.checklistReopenEl.setAttribute('aria-label', '打開出門清單');
    this.checklistReopenEl.style.cssText =
      'position:fixed;right:76px;top:172px;z-index:9;display:none;min-height:44px;' +
      'background:rgba(20,32,28,0.88);border:2px solid rgba(255,240,200,0.65);' +
      'border-radius:999px;padding:8px 14px;color:#fff6e0;cursor:pointer;' +
      'font:700 15px/1.3 "PingFang TC","Microsoft JhengHei",sans-serif;' +
      'box-shadow:0 8px 24px rgba(0,0,0,0.35);touch-action:manipulation';
    this.checklistReopenEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.checklistReopenEl.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    this.checklistReopenEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.checklistCollapsed = false;
      this.renderChecklist();
      this.applyChecklistVisibility();
    });
    document.body.appendChild(this.checklistReopenEl);
    // 手機直式：清單靠右下、不要擋正中間（2026-12-13 Mo 手機實測）。
    const checklistStyle = document.createElement('style');
    checklistStyle.id = 'journey-checklist-style';
    checklistStyle.textContent =
      '@media (max-width: 600px) {' +
      '  #journey-checklist { right:8px !important; left:auto !important; top:auto !important;' +
      '    bottom:148px !important; min-width:0 !important; width:min(62vw, 230px) !important;' +
      '    max-height:46vh !important; overflow-y:auto; padding:10px 12px !important;' +
      '    font-size:14px !important; line-height:1.55 !important; }' +
      '  #journey-checklist-reopen { right:8px !important; top:auto !important; bottom:148px !important; }' +
      '}';
    document.head.appendChild(checklistStyle);
    // 車庫器材勾選表：選完目的地進車庫才出現，內容直接由入庫清單產生。
    this.gearSelectionEl = document.createElement('div');
    this.gearSelectionEl.id = 'journey-gear-selection';
    this.gearSelectionEl.setAttribute('role', 'dialog');
    this.gearSelectionEl.setAttribute('aria-label', '勾選要帶出門的器材');
    this.gearSelectionEl.style.cssText =
      'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:55;display:none;' +
      'width:min(680px,calc(100vw - 24px));height:min(84vh,760px);overflow:hidden;flex-direction:column;' +
      'background-color:rgba(255,255,255,0.10) !important;border:2px solid #000000;border-radius:22px;' +
      'color:#ffffff;font:600 16px/1.45 "PingFang TC","Microsoft JhengHei",sans-serif;' +
      'box-shadow:none;backdrop-filter:blur(8px) saturate(1.08);-webkit-backdrop-filter:blur(8px) saturate(1.08);text-shadow:0 1px 5px rgba(0,0,0,0.72)';
    this.gearSelectionEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.gearSelectionEl.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    document.body.appendChild(this.gearSelectionEl);
    const selectionStyle = document.createElement('style');
    selectionStyle.id = 'journey-gear-selection-style';
    selectionStyle.textContent =
      '#journey-gear-selection .gear-choice{display:flex;align-items:center;gap:10px;min-height:52px;padding:8px 12px;' +
      'border:1.5px solid #000000;border-radius:14px;background:rgba(255,255,255,0.10);cursor:pointer;touch-action:manipulation}' +
      '#journey-gear-selection .gear-choice:has(input:checked){background:rgba(127,212,201,0.30);border-color:#000000}' +
      '#journey-gear-selection input{width:26px;height:26px;flex:none;accent-color:#2e9e7b}' +
      '#journey-gear-confirm{position:relative}' +
      '#journey-gear-confirm::after{content:"👈";position:absolute;right:-34px;top:50%;transform:translateY(-50%);font-size:28px;' +
      'opacity:0.82;pointer-events:none;animation:guide-finger-tap 1.15s ease-in-out infinite}' +
      '@media (max-width:600px){#journey-gear-selection{top:auto;bottom:12px;transform:translateX(-50%);max-height:82vh}}';
    document.head.appendChild(selectionStyle);
    // 服飾選單：客廳點男女主角橢圓按鈕跳出，勾選即時穿戴，確認後接去車庫流程。
    this.outfitEl = document.createElement('div');
    this.outfitEl.id = 'journey-outfit-selection';
    this.outfitEl.setAttribute('role', 'dialog');
    this.outfitEl.setAttribute('aria-label', '勾選露營個人服飾');
    this.outfitEl.style.cssText =
      'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:56;display:none;' +
      'width:min(560px,calc(100vw - 24px));max-height:min(84vh,680px);overflow:hidden;flex-direction:column;' +
      'background-color:rgba(255,255,255,0.10) !important;border:2px solid #000000;border-radius:22px;' +
      'color:#ffffff;font:600 16px/1.45 "PingFang TC","Microsoft JhengHei",sans-serif;' +
      'box-shadow:none;backdrop-filter:blur(8px) saturate(1.08);-webkit-backdrop-filter:blur(8px) saturate(1.08);text-shadow:0 1px 5px rgba(0,0,0,0.72)';
    this.outfitEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.outfitEl.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    document.body.appendChild(this.outfitEl);
    const outfitStyle = document.createElement('style');
    outfitStyle.id = 'journey-outfit-selection-style';
    outfitStyle.textContent =
      '#journey-outfit-selection .gear-choice{display:flex;align-items:center;gap:10px;min-height:52px;padding:8px 12px;' +
      'border:1.5px solid #000000;border-radius:14px;background:rgba(255,255,255,0.10);cursor:pointer;touch-action:manipulation}' +
      '#journey-outfit-selection .gear-choice:has(input:checked){background:rgba(127,212,201,0.30);border-color:#000000}' +
      '#journey-outfit-selection input{width:26px;height:26px;flex:none;accent-color:#2e9e7b}' +
      '@media (max-width:600px){#journey-outfit-selection{top:auto;bottom:12px;transform:translateX(-50%);max-height:82vh}}';
    document.head.appendChild(outfitStyle);
    // 返回上一步：客廳目的地階段回個人裝備，車庫裝車階段回器材清單；不彈第二層選單。
    // 2026-12-21 Mo：不要再壓住左側麥力寶訊息框；固定最右上角只留返回圖示，
    // rollover／鍵盤 focus 才顯示「回上個設定」，觸控第一次點先顯示說明、再點才返回。
    this.reselectBtnEl = document.createElement('button');
    this.reselectBtnEl.id = 'journey-reselect-btn';
    this.reselectBtnEl.type = 'button';
    this.reselectBtnEl.innerHTML =
      '<span aria-hidden="true">↩</span>' +
      '<span id="journey-reselect-tooltip" role="tooltip">回上個設定</span>';
    this.reselectBtnEl.setAttribute('aria-label', '回上個設定');
    this.reselectBtnEl.setAttribute('aria-describedby', 'journey-reselect-tooltip');
    this.reselectBtnEl.style.cssText =
      'position:fixed;right:max(10px,env(safe-area-inset-right));top:max(8px,env(safe-area-inset-top));z-index:54;display:none;' +
      'width:clamp(44px,calc((100dvh - 54px) / 10),54px);height:clamp(44px,calc((100dvh - 54px) / 10),54px);' +
      'align-items:center;justify-content:center;padding:0;border-radius:50%;border:2px solid rgba(255,255,255,0.92);' +
      'background:transparent;color:#ffffff;font:800 clamp(22px,3dvh,28px)/1 "PingFang TC","Microsoft JhengHei",sans-serif;' +
      'box-shadow:none;text-shadow:0 1px 4px rgba(0,0,0,0.65);cursor:pointer;touch-action:manipulation;overflow:visible;' +
      'backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)';
    const reselectStyle = document.createElement('style');
    reselectStyle.id = 'journey-reselect-style';
    reselectStyle.textContent =
      '#journey-reselect-btn:hover,#journey-reselect-btn:focus-visible,#journey-reselect-btn:active{background:rgba(255,255,255,0.22)}' +
      '#journey-reselect-tooltip{position:absolute;right:calc(100% + 8px);top:50%;transform:translate(4px,-50%);' +
      'padding:7px 11px;border-radius:999px;border:1.5px solid rgba(255,255,255,0.88);' +
      'background:rgba(20,32,28,0.82);color:#fff6e0;font:700 14px/1.25 "PingFang TC","Microsoft JhengHei",sans-serif;' +
      'white-space:nowrap;pointer-events:none;opacity:0;visibility:hidden;transition:opacity .14s ease,transform .14s ease,visibility .14s}' +
      '#journey-reselect-btn:hover #journey-reselect-tooltip,' +
      '#journey-reselect-btn:focus-visible #journey-reselect-tooltip,' +
      '#journey-reselect-btn.tooltip-visible #journey-reselect-tooltip{' +
      'opacity:1;visibility:visible;transform:translate(0,-50%)}';
    document.head.appendChild(reselectStyle);
    let touchTooltipArmed = false;
    let suppressTouchClick = false;
    let touchTooltipTimer: number | null = null;
    this.reselectBtnEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        if (!touchTooltipArmed) {
          touchTooltipArmed = true;
          suppressTouchClick = true;
          this.reselectBtnEl.classList.add('tooltip-visible');
          if (touchTooltipTimer !== null) window.clearTimeout(touchTooltipTimer);
          touchTooltipTimer = window.setTimeout(() => {
            touchTooltipArmed = false;
            this.reselectBtnEl.classList.remove('tooltip-visible');
            touchTooltipTimer = null;
          }, 4000);
        } else {
          suppressTouchClick = false;
        }
      }
    });
    this.reselectBtnEl.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    this.reselectBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (suppressTouchClick) {
        suppressTouchClick = false;
        return;
      }
      touchTooltipArmed = false;
      this.reselectBtnEl.classList.remove('tooltip-visible');
      if (touchTooltipTimer !== null) window.clearTimeout(touchTooltipTimer);
      touchTooltipTimer = null;
      this.returnToPreviousStep();
    });
    document.body.appendChild(this.reselectBtnEl);
    // 便利商店購物選單（白點指櫃檯開啟，商品也可白點直接買）。
    this.shopEl = document.createElement('div');
    this.shopEl.id = 'journey-shop';
    this.shopEl.setAttribute('role', 'dialog');
    this.shopEl.setAttribute('aria-label', '便利商店購物');
    this.shopEl.style.cssText =
      'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:45;display:none;' +
      'flex-direction:column;width:min(560px,calc(100vw - 24px));max-height:min(78vh,640px);' +
      'background:rgba(20,32,28,0.94);border:2px solid rgba(255,240,200,0.7);border-radius:20px;' +
      'color:#fff6e0;font:600 16px/1.5 "PingFang TC","Microsoft JhengHei",sans-serif;' +
      'box-shadow:0 18px 50px rgba(0,0,0,0.45);overflow:hidden';
    document.body.appendChild(this.shopEl);
    this.subtitleEl = document.createElement('div');
    this.subtitleEl.id = 'journey-subtitle';
    this.subtitleEl.style.cssText =
      'position:fixed;left:50%;bottom:19%;transform:translateX(-50%);z-index:41;' +
      'background:rgba(16,24,22,0.78);color:#fff6e0;border-radius:999px;padding:9px 22px;' +
      'font:700 19px/1.4 "PingFang TC","Microsoft JhengHei",sans-serif;pointer-events:none;' +
      'display:none;text-align:center;max-width:88vw;box-shadow:0 6px 20px rgba(0,0,0,0.35)';
    document.body.appendChild(this.subtitleEl);
    this.fadeEl = document.createElement('div');
    this.fadeEl.id = 'journey-fade';
    this.fadeEl.style.cssText =
      'position:fixed;inset:0;background:#101613;opacity:0;pointer-events:none;' +
      'transition:opacity 0.38s ease;z-index:60';
    document.body.appendChild(this.fadeEl);
    this.buildTvVideoPanel();
    this.applyVisibility();
  }

  // ---------- 客廳電視介紹影片 ----------
  private buildTvVideoPanel(): void {
    const panel = document.createElement('div');
    panel.id = 'journey-tv-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '我要趣露營介紹影片');
    // 放大到第一人稱眼前但不要全螢幕：四周留客廳可見（Mo 2026-12-20）。
    // 2026-12-21 Mo：影片仍卡、面板佔比太大——再壓到約 1/3 螢幕寬，
    // 邊框／陰影也縮小，減少 iPad 每格合成面板的面積與模糊範圍。
    panel.style.cssText =
      'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%) translateZ(0);z-index:58;display:block;' +
      'width:min(430px,84vw,calc((100vh - 64px) * 16 / 9));contain:layout paint;' +
      'background:rgba(10,16,14,0.96);border:2px solid rgba(255,240,200,0.85);border-radius:10px;' +
      // 陰影模糊半徑是 iPad 每格合成成本：縮小陰影，影片畫面本身不降質。
      'box-shadow:0 4px 12px rgba(0,0,0,0.4);overflow:hidden;' +
      'font:700 14px/1.4 "PingFang TC","Microsoft JhengHei",sans-serif;color:#fff6e0';
    const video = document.createElement('video');
    video.id = 'journey-tv-video';
    // 首頁完全不掛 src、不預載（2026-12-23）：Journey 在首頁就建構，
    // 舊版建構時就掛 src+metadata，瀏覽器可能提前下載/建解碼器和
    // 首頁/進場載入搶資源。進客廳 attachTvSource() 才掛來源串流；
    // 原片維持 640×360/20fps/H.264 Main 無 B-frame，不再重編碼降質，
    // 故事、聲音、燒錄字幕完整保留。
    video.preload = 'none';
    video.disablePictureInPicture = true;
    video.playsInline = true;
    // 進客廳自動在電視上播放必須靜音（瀏覽器 autoplay 政策，iPad 亦然）；
    // 聲音只在使用者於放大面板明確按「開聲音」後才開啟。
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.volume = 0.9;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.style.cssText = 'display:block;width:100%;aspect-ratio:16/9;background:#000;transform:translateZ(0)';
    // 精簡控制列（2026-12-21 Mo）：面板下方只留小圖示按鈕壓到最小，
    // 不用大按鈕和整行說明字佔比例；返回原電視用轉彎箭頭圖示。
    const bar = document.createElement('div');
    bar.id = 'journey-tv-bar';
    bar.style.cssText = 'display:flex;align-items:center;gap:5px;padding:3px 6px;flex-wrap:nowrap';
    const iconBtnCss =
      'flex:0 0 auto;width:30px;height:30px;min-height:30px;padding:0;border-radius:999px;' +
      'border:1.5px solid rgba(255,240,200,0.75);color:#fff6e0;' +
      'font:800 13px/1 "PingFang TC","Microsoft JhengHei",sans-serif;' +
      'cursor:pointer;touch-action:manipulation;display:flex;align-items:center;justify-content:center';
    const playBtn = document.createElement('button');
    playBtn.id = 'journey-tv-play';
    playBtn.type = 'button';
    playBtn.textContent = '⏸';
    playBtn.title = '播放／暫停';
    playBtn.setAttribute('aria-label', '播放或暫停介紹影片');
    playBtn.style.cssText = iconBtnCss + ';background:rgba(46,158,123,0.9);color:#fff';
    const soundBtn = document.createElement('button');
    soundBtn.id = 'journey-tv-sound';
    soundBtn.type = 'button';
    soundBtn.textContent = '🔇';
    soundBtn.title = '開聲音／靜音';
    soundBtn.setAttribute('aria-pressed', 'false');
    soundBtn.setAttribute('aria-label', '開啟或靜音介紹影片聲音');
    soundBtn.style.cssText = iconBtnCss + ';background:rgba(255,246,224,0.16)';
    const vol = document.createElement('input');
    vol.id = 'journey-tv-volume';
    vol.type = 'range';
    vol.min = '0'; vol.max = '1'; vol.step = '0.05'; vol.value = '0.9';
    vol.title = '音量';
    vol.setAttribute('aria-label', '影片音量');
    vol.style.cssText = 'flex:1 1 auto;min-width:40px;max-width:76px;height:22px;accent-color:#2e9e7b';
    const status = document.createElement('div');
    status.id = 'journey-tv-status';
    status.textContent = '麥力寶介紹影片・靜音播放中';
    status.setAttribute('aria-live', 'polite');
    // 狀態只供輔助科技讀取，不在半尺寸面板下佔一整行字。
    status.style.cssText =
      'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
    const closeBtn = document.createElement('button');
    closeBtn.id = 'journey-tv-close';
    closeBtn.type = 'button';
    closeBtn.textContent = '↩';
    closeBtn.title = '回到原來電視';
    closeBtn.setAttribute('aria-label', '縮小回到原來電視');
    closeBtn.style.cssText = iconBtnCss + ';margin-left:auto;background:transparent;font-size:17px';
    bar.append(playBtn, soundBtn, vol, status, closeBtn);
    panel.append(video, bar);
    document.body.appendChild(panel);
    this.tvPanelEl = panel;
    this.tvVideoEl = video;
    this.tvPlayBtnEl = playBtn;
    this.tvSoundBtnEl = soundBtn;
    this.tvVolumeEl = vol;
    this.tvStatusEl = status;
    this.setTvPanelVisible(false);
    const sync = () => this.syncTvControls();
    video.addEventListener('playing', () => { this.tvBuffering = false; sync(); });
    video.addEventListener('play', sync);
    video.addEventListener('pause', sync);
    video.addEventListener('ended', sync);
    video.addEventListener('volumechange', sync);
    // 緩衝中只標記狀態，不重複呼叫 play() 硬催（會打斷起播造成抖動）；
    // 電視貼圖在 currentTime 不前進時本來就不重畫/重傳。
    const onBuffering = () => { if (this.tvPlayWanted) this.tvBuffering = true; sync(); };
    video.addEventListener('waiting', onBuffering);
    video.addEventListener('stalled', onBuffering);
    // 資料就緒才貼電視貼圖（載入前保留原風景圖，不黑屏）；緩衝達門檻
    // 才真正起播。progress 也檢查：Safari 有時不送 canplaythrough，
    // 但 buffered 秒數已足夠順播，不必等整支下載完。
    const onReady = () => {
      this.attachTvVideoTexture();
      if (this.tvPlayWanted) this.tryPlayTvVideo();
      sync();
    };
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('canplay', onReady);
    video.addEventListener('canplaythrough', onReady);
    video.addEventListener('progress', onReady);
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (video.paused || video.ended) {
        if (video.ended) video.currentTime = 0;
        // 播放／暫停不改變聲音選擇：靜音就靜音播，開了聲音才有聲。
        // 使用者明確按播放：不等緩衝門檻，立即嘗試起播。
        this.requestTvPlayback(true);
      } else {
        this.tvPlayWanted = false;
        video.pause();
      }
      sync();
    });
    soundBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (video.muted) {
        if (video.volume <= 0) { video.volume = 0.9; vol.value = '0.9'; }
        video.muted = false;
        // iPad Safari：靜音 autoplay 的影片直接 unmute 常不出聲或
        // 語音卡住，要在使用者手勢內 pause+play 重新啟動音訊管線，
        // 聲音才立即出來（2026-12-23 Mo 講一句卡很久）。
        if (!video.paused) video.pause();
        this.requestTvPlayback(true);
      } else {
        video.muted = true;
      }
      sync();
    });
    vol.addEventListener('input', () => {
      const wasMuted = video.muted;
      video.volume = Number(vol.value);
      // 拉音量滑桿是使用者明確操作：拉到 >0 即開聲音，拉到 0 即靜音。
      video.muted = video.volume <= 0;
      if (wasMuted && !video.muted) {
        if (!video.paused) video.pause();
        this.requestTvPlayback(true);
      }
      sync();
    });
    closeBtn.addEventListener('click', (e) => { e.stopPropagation(); this.closeTvVideo(); });
    panel.addEventListener('pointerdown', (e) => e.stopPropagation());
    panel.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    document.addEventListener('keydown', (e) => {
      if (this.tvVideoOpen && e.key === 'Escape') this.closeTvVideo();
    });
    // 保險：若瀏覽器擋下進客廳的靜音 autoplay，使用者任何一次點按後
    // 再試著讓客廳電視靜音循環（面板開著時不干預使用者的播放／聲音選擇）。
    document.addEventListener('pointerdown', () => {
      if (!this.tvVideoOpen && this.tvPlayWanted && this.tvVideoEl?.paused) this.ensureLivingTvPlayback();
    }, { passive: true });
    sync();
  }

  private isLivingStage(): boolean {
    return this.stage === 'sofa' || this.stage === 'living' || this.stage === 'returned';
  }

  /** 進客廳／開面板才掛影片來源並開始串流；首頁零載入、零解碼。 */
  private attachTvSource(): void {
    const video = this.tvVideoEl;
    if (!video || this.tvSourceAttached) return;
    this.tvSourceAttached = true;
    video.preload = 'auto';
    video.src = 'assets/video/intro-mailibao.mp4';
    video.load();
    this.preloadTvBlob();
  }

  /** 語音卡頓根治（2026-12-23 Mo：講一句卡很久才出來，音量沒問題）：
   *  邊串流邊播時緩衝只領先一點點，網路/伺服器一慢就 waiting 停住，
   *  語音一句一句卡。進客廳同時把整支 1.6MB 影片抓成本地 blob，
   *  抓完無縫換成本地來源（保留播放位置/靜音/播放意圖），之後
   *  循環與開聲音都不再受網路緩衝影響。抓取失敗就維持串流。 */
  private preloadTvBlob(): void {
    if (this.tvBlobFetching || this.tvBlobUrl || typeof fetch !== 'function') return;
    this.tvBlobFetching = true;
    fetch('assets/video/intro-mailibao.mp4', { cache: 'force-cache' })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((blob) => {
        const video = this.tvVideoEl;
        if (!video || blob.size < 100000) return;
        this.tvBlobUrl = URL.createObjectURL(blob);
        if (video.src.startsWith('blob:')) return;
        const t = video.currentTime;
        const wasMuted = video.muted;
        const wasPaused = video.paused;
        video.src = this.tvBlobUrl;
        video.load();
        const restore = () => {
          video.removeEventListener('loadedmetadata', restore);
          try { video.currentTime = Math.min(t, Math.max(0, (video.duration || 20) - 0.1)); } catch { /* ignore */ }
          video.muted = wasMuted;
          if (!wasPaused || this.tvPlayWanted) this.requestTvPlayback(true);
          this.syncTvControls();
        };
        video.addEventListener('loadedmetadata', restore);
      })
      .catch(() => { /* 維持串流來源，不中斷播放 */ })
      .finally(() => { this.tvBlobFetching = false; });
  }

  /** 目前播放點往前已緩衝秒數。 */
  private tvBufferedAhead(): number {
    const video = this.tvVideoEl;
    if (!video) return 0;
    let ahead = 0;
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= video.currentTime + 0.05 && video.buffered.end(i) > video.currentTime) {
        ahead = Math.max(ahead, video.buffered.end(i) - video.currentTime);
      }
    }
    return ahead;
  }

  /** 緩衝是否足夠順播：readyState>=3（未來資料）或往前緩衝>=1.5 秒。
   *  不等 canplaythrough／整支下載完，Safari 該事件可能永遠不來。 */
  private tvReadyToPlay(): boolean {
    const video = this.tvVideoEl;
    if (!video) return false;
    return video.readyState >= 3 || this.tvBufferedAhead() >= 1.5;
  }

  /** 唯一 play() 入口：已在播／起播中就不重複呼叫，避免互相打斷。 */
  private tryPlayTvVideo(force = false): void {
    const video = this.tvVideoEl;
    if (!video || !this.tvPlayWanted || this.tvPlayPending || !video.paused) return;
    if (!force && !this.tvReadyToPlay()) {
      this.tvBuffering = true;
      this.syncTvControls();
      return;
    }
    this.tvPlayPending = true;
    const done = () => {
      this.tvPlayPending = false;
      this.syncTvControls();
    };
    try {
      const p = video.play();
      if (p && typeof p.then === 'function') p.then(done, done);
      else done();
    } catch {
      done();
    }
  }

  /** 表達播放意圖並嘗試起播；force=true 供使用者明確操作（按播放/開聲音/點電視）。 */
  private requestTvPlayback(force = false): void {
    this.attachTvSource();
    this.tvPlayWanted = true;
    this.tryPlayTvVideo(force);
    this.syncTvControls();
  }

  /** 放大面板顯示／隱藏。隱藏時不 display:none，而是縮到 2px 近透明，
   *  讓影片元素保持渲染、持續送畫格給客廳電視貼圖（iPad 黑屏保險）。 */
  private setTvPanelVisible(open: boolean): void {
    const panel = this.tvPanelEl;
    if (!panel) return;
    if (open) {
      panel.style.width = 'min(430px,84vw,calc((100vh - 64px) * 16 / 9))';
      panel.style.height = 'auto';
      panel.style.left = '50%';
      panel.style.top = '50%';
      panel.style.transform = 'translate(-50%,-50%) translateZ(0)';
      panel.style.opacity = '1';
      panel.style.pointerEvents = 'auto';
      panel.style.border = '2px solid rgba(255,240,200,0.85)';
      panel.style.boxShadow = '0 4px 12px rgba(0,0,0,0.4)';
      panel.style.zIndex = '58';
      panel.setAttribute('aria-hidden', 'false');
    } else {
      panel.style.width = '2px';
      panel.style.height = '2px';
      panel.style.left = '0';
      panel.style.top = '0';
      panel.style.transform = 'none';
      panel.style.opacity = '0.01';
      panel.style.pointerEvents = 'none';
      panel.style.border = 'none';
      panel.style.boxShadow = 'none';
      panel.style.zIndex = '0';
      panel.setAttribute('aria-hidden', 'true');
    }
  }

  /** 把介紹影片貼到客廳電視本體（只貼一次，CanvasTexture 逐格更新）。 */
  private attachTvVideoTexture(): void {
    if (this.tvTextureAttached || !this.tvScreen || !this.tvVideoEl) return;
    if (this.tvVideoEl.readyState < 2) return;
    const canvas = document.createElement('canvas');
    // 電視本體在畫面中不大：256x144 足夠辨識故事畫面，配合 6fps 上傳量
    // 約為舊 320x180/8fps 的 48%。放大面板直接播原片 640x360，
    // 字幕清晰度不受此貼圖預算影響（2026-12-23 Mo 影片仍卡）。
    canvas.width = 256;
    canvas.height = 144;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    this.tvCanvas = canvas;
    this.tvCanvasCtx = ctx;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    // 逐格更新的貼圖不產生 mipmap：每格 needsUpdate 都重建 mipmap 是 iPad 卡頓主因之一。
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    this.tvCanvasTexture = tex;
    const m = this.tvScreen.material as THREE.MeshStandardMaterial;
    m.map = tex; m.emissiveMap = tex; m.emissiveIntensity = 0.65; m.needsUpdate = true;
    this.tvTextureAttached = true;
    this.drawTvFrame();
  }

  /** 電視螢幕中心是否在鏡頭畫面內（含一點邊界餘裕）；不在就不更新貼圖。 */
  private tvScreenInView(): boolean {
    if (!this.tvScreen) return false;
    this.tvTmpVec.setFromMatrixPosition(this.tvScreen.matrixWorld).project(this.camera);
    return this.tvTmpVec.z > -1 && this.tvTmpVec.z < 1 &&
      Math.abs(this.tvTmpVec.x) < 1.15 && Math.abs(this.tvTmpVec.y) < 1.15;
  }

  /** 把目前影片畫格畫到客廳電視貼圖。 */
  private drawTvFrame(): void {
    const video = this.tvVideoEl;
    if (!video || !this.tvCanvas || !this.tvCanvasCtx || !this.tvCanvasTexture) return;
    if (video.readyState < 2) return;
    if (Math.abs(video.currentTime - this.tvLastDrawnTime) < 0.01) return; // 同一畫格不重畫/重傳
    try {
      this.tvCanvasCtx.drawImage(video, 0, 0, this.tvCanvas.width, this.tvCanvas.height);
      this.tvLastDrawnTime = video.currentTime;
      this.tvCanvasTexture.needsUpdate = true;
    } catch {
      // 畫格尚未可畫時略過，下一格再試，不讓電視邏輯中斷遊戲。
    }
  }

  /** 同步放大面板的播放／聲音按鈕與狀態字。 */
  private syncTvControls(): void {
    const video = this.tvVideoEl;
    if (!video) return;
    if (this.tvPlayBtnEl) {
      this.tvPlayBtnEl.textContent = video.paused || video.ended ? '▶' : '⏸';
    }
    if (this.tvSoundBtnEl) {
      this.tvSoundBtnEl.textContent = video.muted ? '🔇' : '🔊';
      this.tvSoundBtnEl.setAttribute('aria-pressed', String(!video.muted));
    }
    if (this.tvStatusEl) {
      this.tvStatusEl.textContent = video.ended
        ? '播完了'
        : this.tvBuffering && this.tvPlayWanted
          ? '麥力寶介紹影片・載入中'
          : video.paused
            ? '已暫停'
            : video.muted
              ? '麥力寶介紹影片・靜音播放中'
              : '麥力寶介紹影片・聲音開啟';
    }
  }

  /** 在客廳且面板未開：電視本體靜音循環播放介紹影片。
   *  緩衝未達門檻先不硬播，保留風景圖，canplay/progress 到達自動起播。 */
  private ensureLivingTvPlayback(): void {
    const video = this.tvVideoEl;
    if (!video || this.tvVideoOpen || !this.isLivingStage()) return;
    video.loop = true;
    video.muted = true;
    this.attachTvSource();
    this.attachTvVideoTexture();
    if (video.ended) video.currentTime = 0;
    this.requestTvPlayback(false);
    this.drawTvFrame();
    this.syncTvControls();
  }

  /** 離開客廳：關面板、靜音並暫停，不在車庫／路上繼續播。 */
  private suspendTvVideo(): void {
    this.tvVideoOpen = false;
    this.tvPlayWanted = false;
    this.tvBuffering = false;
    this.setTvPanelVisible(false);
    if (this.tvVideoEl) {
      this.tvVideoEl.muted = true;
      this.tvVideoEl.pause();
    }
    this.syncTvControls();
  }

  /** 觸控／白點點電視：放大到第一人稱眼前，預設仍靜音，聲音由使用者開。
   *  使用者明確點開：立即嘗試起播（不等緩衝門檻），已在播則不重複 play。 */
  public openTvVideo(): void {
    if (!this.tvPanelEl || !this.tvVideoEl) return;
    this.tvVideoOpen = true;
    this.setTvPanelVisible(true);
    const video = this.tvVideoEl;
    video.loop = true;
    video.muted = true;
    if (video.volume <= 0) {
      video.volume = 0.9;
      if (this.tvVolumeEl) this.tvVolumeEl.value = '0.9';
    }
    if (video.ended) video.currentTime = 0;
    this.attachTvSource();
    this.attachTvVideoTexture();
    this.requestTvPlayback(true);
    this.syncTvControls();
  }

  /** 關閉放大面板回客廳：電視續靜音循環播放（已在播不重複起播）。 */
  public closeTvVideo(): void {
    this.tvVideoOpen = false;
    this.setTvPanelVisible(false);
    if (this.tvVideoEl) {
      this.tvVideoEl.muted = true;
      this.tvVideoEl.loop = true;
    }
    if (this.isLivingStage()) this.ensureLivingTvPlayback();
    else {
      this.tvPlayWanted = false;
      this.tvVideoEl?.pause();
    }
    this.syncTvControls();
  }

  /** 直接觸控點到客廳電視螢幕範圍。 */
  public pickTvAtPointer(camera: THREE.PerspectiveCamera, ndcX: number, ndcY: number): boolean {
    if (this.stage !== 'sofa' && this.stage !== 'living' && this.stage !== 'returned') return false;
    if (this.tvVideoOpen || this.selectionOpen || this.outfitOpen) return false;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const o = ray.ray.origin; const d = ray.ray.direction;
    const planeZ = -4.845;
    if (Math.abs(d.z) < 1e-5) return false;
    const t = (planeZ - o.z) / d.z;
    if (t < 0.2 || t > 14) return false;
    const hx = o.x + d.x * t; const hy = o.y + d.y * t;
    return Math.abs(hx - (HOME_CENTER.x - 3.6)) <= 1.3 &&
      Math.abs(hy - (JOURNEY_FLOOR_Y + 1.58)) <= 0.78;
  }

  // ---------- 客廳 ----------
  private buildLivingRoom(): THREE.Group {
    const g = new THREE.Group();
    const cx = HOME_CENTER.x;
    const fy = JOURNEY_FLOOR_Y;
    const floorTex = woodTexture('#a97a4e', '#75502f', '#c99a63', 7);
    floorTex.repeat.set(3.2, 2.5);
    const floorMat = texMat(floorTex, 0.72);
    const wallMat = texMat(plasterTexture('#f2e2c6'), 0.96);
    const wallMat2 = texMat(plasterTexture('#ead7b8'), 0.96);
    const trimMat = texMat(woodTexture('#8a6844', '#5f4126', '#b08968'), 0.68);
    const darkWoodMat = texMat(woodTexture('#6f4a2c', '#472b16', '#9a6a42'), 0.64);
    const lightWoodMat = texMat(woodTexture('#b98958', '#7c512e', '#d9b07c'), 0.66);

    // 木地板、地毯與流蘇
    box(g, 13.4, 0.18, 10.6, cx, fy - 0.09, 0, 0xb08968, {
      material: [darkWoodMat, darkWoodMat, floorMat, darkWoodMat, darkWoodMat, darkWoodMat],
    });
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(6.7, 4.7), texMat(rugTexture(), 0.98));
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(cx, fy + 0.025, 0.65);
    rug.receiveShadow = true;
    g.add(rug);
    for (let i = 0; i < 25; i++) {
      box(g, 0.035, 0.012, 0.24, cx - 3.2 + i * 0.267, fy + 0.018, 3.12, 0xe8d3ae, { cast: false });
      box(g, 0.035, 0.012, 0.24, cx - 3.2 + i * 0.267, fy + 0.018, -1.82, 0xe8d3ae, { cast: false });
    }

    // 牆面、護牆板、踢腳板與天花板樑
    box(g, 13.4, 3.6, 0.25, cx, fy + 1.8, -5.15, 0xf3e5cf, { material: wallMat });
    box(g, 13.4, 3.6, 0.25, cx, fy + 1.8, 5.15, 0xead9bd, { material: wallMat2 });
    box(g, 0.25, 3.6, 10.6, cx - 6.6, fy + 1.8, 0, 0xf0dfc4, { material: wallMat2 });
    box(g, 0.25, 3.6, 10.6, cx + 6.6, fy + 1.8, 0, 0xf0dfc4, { material: wallMat });
    box(g, 13.4, 0.22, 10.6, cx, fy + 3.65, 0, 0xe8d3ae, { material: texMat(plasterTexture('#e8d3ae'), 0.98) });
    for (const z of [-5.0, 5.0]) {
      box(g, 13.1, 0.18, 0.08, cx, fy + 0.12, z, 0x8a6844, { material: trimMat });
      box(g, 13.1, 0.08, 0.06, cx, fy + 1.02, z, 0x9a7a52, { material: trimMat });
      for (let i = 0; i < 9; i++) box(g, 0.07, 0.82, 0.045, cx - 5.6 + i * 1.4, fy + 0.58, z, 0x9a7a52, { material: trimMat, cast: false });
    }
    for (const x of [cx - 6.45, cx + 6.45]) {
      box(g, 0.08, 0.18, 10.3, x, fy + 0.12, 0, 0x8a6844, { material: trimMat });
      box(g, 0.06, 0.08, 10.3, x, fy + 1.02, 0, 0x9a7a52, { material: trimMat });
    }
    for (const bx of [-4.2, 0, 4.2]) box(g, 0.28, 0.24, 10.4, cx + bx, fy + 3.48, 0, 0x6f4a2c, { material: darkWoodMat });

    // 東牆大窗：窗外風景、玻璃、窗框、窗簾與窗台
    const view = new THREE.Mesh(new THREE.PlaneGeometry(4.75, 2.25),
      new THREE.MeshStandardMaterial({ map: sceneryTexture('window'), emissive: 0xffffff, emissiveMap: sceneryTexture('window'), emissiveIntensity: 0.34, roughness: 0.9 }));
    view.position.set(cx + 6.46, fy + 1.98, -0.6);
    view.rotation.y = -Math.PI / 2;
    g.add(view);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(4.75, 2.25), glassMat());
    glass.position.set(cx + 6.38, fy + 1.98, -0.6);
    glass.rotation.y = -Math.PI / 2;
    g.add(glass);
    for (const z of [-3.02, 1.82]) box(g, 0.16, 2.42, 0.16, cx + 6.4, fy + 1.98, z, 0x8a6844, { material: trimMat });
    for (const y of [0.82, 3.14]) box(g, 0.16, 0.16, 5.0, cx + 6.4, fy + y, -0.6, 0x8a6844, { material: trimMat });
    box(g, 0.1, 2.25, 0.09, cx + 6.4, fy + 1.98, -0.6, 0x8a6844, { material: trimMat });
    box(g, 0.1, 0.09, 4.75, cx + 6.4, fy + 1.98, -0.6, 0x8a6844, { material: trimMat });
    box(g, 0.42, 0.09, 5.2, cx + 6.28, fy + 0.78, -0.6, 0xb98958, { material: lightWoodMat });
    tubeBetween(g, new THREE.Vector3(cx + 6.25, fy + 3.3, -3.35), new THREE.Vector3(cx + 6.25, fy + 3.3, 2.15), 0.035, 0x596270, { material: metalMat(0x596270, 0.3) });
    for (const z of [-3.42, 2.22]) sphere(g, 0.075, cx + 6.25, fy + 3.3, z, 0xb08a57, { material: metalMat(0xb08a57, 0.3) });
    const curtainMat = texMat(fabricTexture('#d9b98c', 'rgba(255,255,255,0.22)', [6, 3]), 0.98);
    curtainMat.side = THREE.DoubleSide;
    for (const cz of [-2.78, 1.58]) {
      const geo = new THREE.PlaneGeometry(0.78, 2.55, 18, 8);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        pos.setZ(i, Math.sin((x + 0.39) * 24) * 0.075);
      }
      geo.computeVertexNormals();
      const curtain = new THREE.Mesh(geo, curtainMat);
      curtain.position.set(cx + 6.25, fy + 2.02, cz);
      curtain.rotation.y = -Math.PI / 2;
      curtain.castShadow = curtain.receiveShadow = true;
      g.add(curtain);
      torus(g, 0.16, 0.018, cx + 6.18, fy + 1.35, cz, 0x8a6844, { ry: Math.PI / 2, material: trimMat });
    }

    // 沙發：圓潤座墊、靠墊、扶手、縫線、抱枕與毯子
    const sofa = new THREE.Group();
    sofa.position.set(cx, fy, 3.55);
    const sofaMat = texMat(fabricTexture('#5f9e8f', 'rgba(255,255,255,0.16)', [7, 4]), 0.98);
    const sofaDarkMat = texMat(fabricTexture('#4f887b', 'rgba(255,255,255,0.14)', [7, 4]), 0.98);
    // 座高 0.58m（2026-12-18 Mo：第三人稱兩人被沙發包住）——
    // 原座墊頂 0.92m 太高、坐姿臀部陷進座墊 0.4m；整座比例
    // 降到真實沙發高度，臀貼座墊、腳掌落地、背靠靠墊不包人。
    // 座深改真實比例（Mo 2026-12-24 截圖腳穿沙發正面）：舊底座深
    // 1.32m／座墊深 1.08m 遠超真沙發，坐下小腿必然埋進底座。
    // 底座深 1.14m、座墊深 0.94m，椅面前緣退到 z≈3.0，腳掌
    // （坐姿前移 0.54m）落在椅面前方地板，背仍靠得到靠墊。
    roundedBox(sofa, 3.85, 0.42, 1.14, 0, 0.28, 0.04, 0x5f9e8f, { material: sofaDarkMat, radius: 0.12 });
    roundedBox(sofa, 3.85, 1.0, 0.38, 0, 0.78, 0.55, 0x548c7e, { material: sofaDarkMat, radius: 0.14 });
    for (const side of [-1, 1]) {
      roundedBox(sofa, 0.48, 0.75, 1.24, side * 1.92, 0.55, 0.04, 0x548c7e, { material: sofaDarkMat, radius: 0.16 });
      cyl(sofa, 0.045, 0.065, 0.22, side * 1.72, 0.08, -0.48, 0x4e3018, { material: darkWoodMat });
      cyl(sofa, 0.045, 0.065, 0.22, side * 1.72, 0.08, 0.48, 0x4e3018, { material: darkWoodMat });
    }
    for (const x of [-0.88, 0.88]) {
      roundedBox(sofa, 1.62, 0.24, 0.94, x, 0.46, 0.0, 0x74b3a2, { material: sofaMat, radius: 0.11 });
      roundedBox(sofa, 1.58, 0.72, 0.26, x, 0.88, 0.33, 0x6cab9c, { material: sofaMat, radius: 0.12, rx: -0.08 });
      // 前緣縫線管移除：坐下大腿／手必然穿過（Mo 2026-12-25）
      for (const bx of [-0.42, 0, 0.42]) sphere(sofa, 0.035, x + bx, 0.92, 0.185, 0x3f7467, { sz: 0.35, cast: false });
    }
    // 抱枕靠扶手放、毯子搭扶手外側：兩人各坐座墊中心（±0.88）時
    // 抱枕／毯子在身體外側，不包住人、不與肩背重疊（Mo 穿物體）。
    const pillow1 = roundedBox(sofa, 0.52, 0.52, 0.18, -1.52, 0.8, 0.3, 0xf2c14e, {
      material: texMat(fabricTexture('#e9b84a', 'rgba(255,255,255,0.2)', [5, 5]), 0.98), radius: 0.13, rz: 0.13, rx: -0.1,
    });
    const pillow2 = roundedBox(sofa, 0.5, 0.5, 0.18, 1.52, 0.78, 0.3, 0xe8834f, {
      material: texMat(fabricTexture('#d97742', 'rgba(255,255,255,0.18)', [5, 5]), 0.98), radius: 0.13, rz: -0.1, rx: -0.08,
    });
    pillow1.castShadow = pillow2.castShadow = true;
    const throwMat = texMat(fabricTexture('#c8553d', 'rgba(255,240,210,0.22)', [6, 3]), 0.99);
    roundedBox(sofa, 0.56, 0.08, 0.95, -1.92, 0.95, 0.0, 0xc8553d, { material: throwMat, radius: 0.035, rz: 0.04 });
    roundedBox(sofa, 0.08, 0.5, 0.85, -2.18, 0.68, 0.0, 0xc8553d, { material: throwMat, radius: 0.03 });
    for (let i = 0; i < 7; i++) box(sofa, 0.015, 0.14, 0.035, -2.2, 0.38, -0.36 + i * 0.12, 0xf2d492, { cast: false });
    g.add(sofa);

    // 茶几：木紋桌面、下層板、錐形桌腳、咖啡、書與遙控器
    roundedBox(g, 2.15, 0.12, 1.08, cx, fy + 0.5, 1.55, 0x8a6844, { material: lightWoodMat, radius: 0.035 });
    box(g, 1.85, 0.06, 0.82, cx, fy + 0.18, 1.55, 0x8a6844, { material: trimMat });
    for (const [lx, lz] of [[-0.95, 1.14], [0.95, 1.14], [-0.95, 1.96], [0.95, 1.96]] as const) {
      cyl(g, 0.035, 0.055, 0.5, cx + lx, fy + 0.25, lz, 0x6b4f30, { material: darkWoodMat });
    }
    cyl(g, 0.16, 0.16, 0.018, cx - 0.58, fy + 0.575, 1.42, 0x6b4f30, { material: darkWoodMat });
    cyl(g, 0.105, 0.082, 0.15, cx - 0.58, fy + 0.66, 1.42, 0xfff8ea, { material: plasticMat(0xfff8ea, 0.28), seg: 24 });
    // 咖啡液面要高於杯身實心頂面才看得到（舊版埋在杯口下，只剩白頂）：
    // 深咖啡色液面＋中央淺色 crema，邊緣留一圈白杯口。
    cyl(g, 0.092, 0.092, 0.012, cx - 0.58, fy + 0.733, 1.42, 0x4b2c17, { rough: 0.25, seg: 24 });
    cyl(g, 0.052, 0.052, 0.004, cx - 0.585, fy + 0.74, 1.415, 0x9a6a3d, { rough: 0.4, seg: 20, cast: false });
    torus(g, 0.065, 0.014, cx - 0.465, fy + 0.66, 1.42, 0xfff8ea, { arc: Math.PI, rz: -Math.PI / 2, material: plasticMat(0xfff8ea, 0.28) });
    // 熱氣：柔邊白色 sprite 緩緩上升、左右輕擺、漸淡（update 驅動）
    const steamTex = canvasTexture(128, 128, (ctx, w, h) => {
      const grad = ctx.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
      grad.addColorStop(0, 'rgba(255,255,255,0.85)');
      grad.addColorStop(0.45, 'rgba(255,255,255,0.38)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    });
    for (let i = 0; i < 9; i++) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: steamTex, transparent: true, opacity: 0, depthWrite: false,
      }));
      const bx = cx - 0.58 + Math.sin(i * 2.4) * 0.035;
      const bz = 1.42 + Math.cos(i * 1.9) * 0.03;
      sprite.position.set(bx, fy + 0.76, bz);
      sprite.scale.set(0.07, 0.1, 1);
      sprite.name = 'living-coffee-steam';
      g.add(sprite);
      this.livingCoffeeSteams.push({ sprite, phase: i / 9, x: bx, y: fy + 0.76, z: bz });
    }
    const bookCols = [0x2e7d6b, 0xc8553d, 0xf2c14e];
    bookCols.forEach((col, i) => {
      roundedBox(g, 0.58 - i * 0.05, 0.045, 0.43 - i * 0.03, cx + 0.42, fy + 0.585 + i * 0.048, 1.62, col, {
        material: texMat(fabricTexture(`#${col.toString(16).padStart(6, '0')}`, 'rgba(255,255,255,0.14)', [3, 3]), 0.9),
        radius: 0.012, ry: 0.24 - i * 0.13,
      });
      box(g, 0.5 - i * 0.05, 0.032, 0.39 - i * 0.03, cx + 0.435, fy + 0.585 + i * 0.048, 1.62, 0xfff8ea, { ry: 0.24 - i * 0.13, cast: false });
    });
    const magLabel = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.28), texMat(labelTexture('露營趣', '週末出發', '#2e7d6b', '#fff6e0'), 0.75));
    magLabel.rotation.set(-Math.PI / 2, 0, Math.PI - 0.18);
    magLabel.position.set(cx + 0.42, fy + 0.735, 1.62);
    g.add(magLabel);
    // 遙控器本體與按鈕放同一旋轉群組，按鈕以本體座標整齊排列
    // （舊版按鈕用世界座標軸對齊、本體卻轉了 -0.35 rad，看起來歪掉）。
    const remote = new THREE.Group();
    remote.position.set(cx + 0.02, fy + 0.58, 1.28);
    remote.rotation.y = -0.35;
    remote.name = 'living-remote';
    g.add(remote);
    roundedBox(remote, 0.16, 0.035, 0.42, 0, 0, 0, 0x222831, { material: plasticMat(0x222831, 0.4), radius: 0.018 });
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 2; col++) {
        const i = row * 2 + col;
        cyl(remote, 0.018, 0.018, 0.012, -0.033 + col * 0.066, 0.024, -0.135 + row * 0.085,
          i ? 0x596270 : 0xe84b3c, { cast: false });
      }
    }

    // 電視櫃與電視：木門、把手、黑邊框、風景畫面、玻璃反光、Soundbar
    roundedBox(g, 2.65, 0.5, 0.55, cx - 3.6, fy + 0.34, -4.62, 0x8a6844, { material: lightWoodMat, radius: 0.035 });
    for (const dx of [-0.65, 0.65]) {
      box(g, 1.16, 0.36, 0.035, cx - 3.6 + dx, fy + 0.34, -4.33, 0x9a6a42, { material: trimMat });
      tubeBetween(g, new THREE.Vector3(cx - 3.6 + dx - 0.22, fy + 0.34, -4.29), new THREE.Vector3(cx - 3.6 + dx + 0.22, fy + 0.34, -4.29), 0.018, 0xb08a57, { material: metalMat(0xb08a57, 0.3) });
    }
    for (const dx of [-1.15, 1.15]) cyl(g, 0.035, 0.05, 0.18, cx - 3.6 + dx, fy + 0.06, -4.45, 0x4e3018, { material: darkWoodMat });
    roundedBox(g, 2.42, 1.42, 0.09, cx - 3.6, fy + 1.58, -4.9, 0x11161d, { material: plasticMat(0x11161d, 0.32), radius: 0.025 });
    const tvTex = sceneryTexture('tv');
    const tv = new THREE.Mesh(new THREE.PlaneGeometry(2.28, 1.28),
      new THREE.MeshStandardMaterial({ map: tvTex, emissive: 0xffffff, emissiveMap: tvTex, emissiveIntensity: 0.52, roughness: 0.18 }));
    tv.position.set(cx - 3.6, fy + 1.58, -4.845);
    tv.name = 'journey-tv';
    g.add(tv);
    const tvGlass = new THREE.Mesh(new THREE.PlaneGeometry(2.28, 1.28), glassMat());
    tvGlass.position.set(cx - 3.6, fy + 1.58, -4.838);
    g.add(tvGlass);
    box(g, 0.18, 0.28, 0.08, cx - 3.6, fy + 0.76, -4.78, 0x222831, { material: plasticMat(0x222831, 0.4) });
    roundedBox(g, 1.35, 0.11, 0.13, cx - 3.6, fy + 0.68, -4.42, 0x222831, { material: plasticMat(0x222831, 0.48), radius: 0.035 });
    for (let i = 0; i < 12; i++) cyl(g, 0.018, 0.018, 0.012, cx - 4.15 + i * 0.1, fy + 0.68, -4.35, 0x394353, { rx: Math.PI / 2, cast: false });

    // 照片牆：木紋背板、錯落相框、白邊、玻璃反光、真實風景照片
    roundedBox(g, 3.75, 2.32, 0.1, cx + 0.65, fy + 1.9, -4.97, 0xd9c49a, {
      material: texMat(woodTexture('#d9c49a', '#a9854f', '#f3e5c3'), 0.78), radius: 0.035,
    });
    for (let i = 0; i < 7; i++) box(g, 3.55, 0.035, 0.025, cx + 0.65, fy + 0.92 + i * 0.32, -4.905, 0xb08968, { material: trimMat, cast: false });
    const framePhoto = (x: number, y: number, w: number, h: number, kind: SceneKind, frameMat: THREE.Material, dest?: JourneyDestinationDef) => {
      const holder = new THREE.Group();
      holder.position.set(x, y, -4.9);
      g.add(holder);
      if (dest) {
        const glow = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.34, h + 0.34),
          new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0, depthWrite: false }));
        glow.position.set(0, 0, -0.025);
        holder.add(glow);
        this.photoGlow.set(dest.id, glow);
        this.photoChoice.set(dest.id, holder);
      }
      roundedBox(holder, w + 0.1, h + 0.1, 0.07, 0, 0, 0, 0x6b4f30, { material: frameMat, radius: 0.018 });
      box(holder, w + 0.035, h + 0.035, 0.025, 0, 0, 0.045, 0xfffaf0, { rough: 0.92 });
      const photo = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
        new THREE.MeshStandardMaterial({ map: sceneryTexture(kind), roughness: 0.42 }));
      photo.position.set(0, 0, 0.062);
      holder.add(photo);
      const shine = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.42, h * 1.25),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, depthWrite: false }));
      shine.position.set(-w * 0.2, 0, 0.068);
      shine.rotation.z = -0.42;
      holder.add(shine);
      if (dest) {
        const tag = textSprite(dest.tag, 0.5, dest.tagColor);
        tag.position.set(0, h / 2 + 0.24, 0.12);
        holder.add(tag);
      }
    };
    // 可選目的地照片：由 JOURNEY_DESTINATIONS 資料產生（加營地＝加一筆資料）
    for (const dest of JOURNEY_DESTINATIONS) {
      framePhoto(cx + dest.photo.dx, fy + dest.photo.dy, dest.photo.w, dest.photo.h,
        dest.photoKind, dest.id === 'beach' ? darkWoodMat : metalMat(0x596270, 0.32), dest);
    }
    // 預留擴充空框：之後新營地的照片就掛這裡
    for (const dx of [-0.7, 0.42, 1.68]) {
      roundedBox(g, 0.72, 0.4, 0.05, cx + dx, fy + 0.86, -4.92, 0x8a6844, { material: trimMat, radius: 0.015 });
      box(g, 0.62, 0.3, 0.02, cx + dx, fy + 0.86, -4.885, 0xf3e5c3, { rough: 0.95 });
      const soon = textSprite('敬請期待…', 0.3, 'rgba(120,90,50,0.9)');
      soon.position.set(cx + dx, fy + 0.86, -4.85);
      g.add(soon);
    }
    // 裝飾照片只放上排小張，避免跟可選目的地照片混淆（2026-12-13 Mo 實測：
    // 標籤下方的湖景／森林裝飾照被誤認成目的地，白點指了沒反應）。
    framePhoto(cx - 0.72, fy + 2.66, 0.72, 0.5, 'lake', trimMat);
    framePhoto(cx + 0.28, fy + 2.66, 0.72, 0.5, 'campfire', trimMat);
    framePhoto(cx + 1.28, fy + 2.66, 0.72, 0.5, 'forest', darkWoodMat);
    framePhoto(cx + 2.18, fy + 2.66, 0.52, 0.5, 'stars', metalMat(0xb08a57, 0.34));
    // 地圖牌與 MAZYLAB 牌
    roundedBox(g, 2.15, 1.32, 0.08, cx + 3.85, fy + 1.72, -4.94, 0x6b4f30, { material: darkWoodMat, radius: 0.025 });
    const map = new THREE.Mesh(new THREE.PlaneGeometry(1.98, 1.16), texMat(mapTexture(), 0.72));
    map.position.set(cx + 3.85, fy + 1.72, -4.89);
    g.add(map);
    const mapGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.98, 1.16), glassMat());
    mapGlass.position.set(cx + 3.85, fy + 1.72, -4.884);
    g.add(mapGlass);
    roundedBox(g, 1.55, 0.88, 0.08, cx + 3.85, fy + 2.86, -4.94, 0x12161c, { material: plasticMat(0x12161c, 0.34), radius: 0.025 });
    const plaque = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.8),
      new THREE.MeshStandardMaterial({ map: mazePlaqueTexture(), roughness: 0.32, metalness: 0.12 }));
    plaque.position.set(cx + 3.85, fy + 2.86, -4.89);
    g.add(plaque);

    // 書櫃：層板、書本、收納盒、時鐘、花瓶
    const shelfX = cx - 6.22;
    box(g, 0.08, 2.45, 2.75, shelfX - 0.22, fy + 1.23, 1.75, 0x6f4a2c, { material: darkWoodMat });
    for (const z of [0.42, 3.08]) box(g, 0.5, 2.45, 0.09, shelfX, fy + 1.23, z, 0x8a6844, { material: trimMat });
    for (let s = 0; s < 4; s++) box(g, 0.52, 0.07, 2.72, shelfX, fy + 0.12 + s * 0.72, 1.75, 0x8a6844, { material: lightWoodMat });
    const bookPalette = [0xc8553d, 0x2e7d6b, 0xf2c14e, 0x4f7de8, 0xe8834f, 0x7fb69e, 0x8a5a7a, 0x31594c];
    for (let s = 0; s < 3; s++) {
      let z = 0.62;
      for (let b = 0; b < 11 && z < 2.75; b++) {
        const bw = 0.11 + ((b + s) % 3) * 0.035;
        const bh = 0.42 + ((b * 2 + s) % 4) * 0.055;
        if ((s === 1 && b === 7) || (s === 2 && b === 3)) { z += 0.42; continue; }
        roundedBox(g, 0.34, bh, bw, shelfX + 0.02, fy + 0.16 + s * 0.72 + bh / 2, z + bw / 2, bookPalette[(b + s * 3) % bookPalette.length], {
          material: texMat(fabricTexture(`#${bookPalette[(b + s * 3) % bookPalette.length].toString(16).padStart(6, '0')}`, 'rgba(255,255,255,0.12)', [2, 3]), 0.9),
          radius: 0.012, rx: b === 10 ? 0.1 : 0,
        });
        box(g, 0.012, bh * 0.46, bw * 0.52, shelfX + 0.2, fy + 0.16 + s * 0.72 + bh / 2, z + bw / 2, 0xfff8ea, { cast: false });
        z += bw + 0.018;
      }
    }
    roundedBox(g, 0.38, 0.34, 0.52, shelfX, fy + 1.18, 2.55, 0x7fb69e, { material: texMat(fabricTexture('#7fb69e'), 0.96), radius: 0.025 });
    cyl(g, 0.11, 0.16, 0.42, shelfX, fy + 1.82, 1.05, 0x9fd8f2, { material: glassMat(), seg: 20 });
    for (let i = 0; i < 5; i++) {
      tubeBetween(g, new THREE.Vector3(shelfX, fy + 2.0, 1.05), new THREE.Vector3(shelfX + 0.08, fy + 2.38, 0.88 + i * 0.09), 0.012, 0x4e9a5f);
      sphere(g, 0.07, shelfX + 0.09, fy + 2.42, 0.88 + i * 0.09, i % 2 ? 0xf2c14e : 0xe8834f, { sy: 0.72 });
    }
    cyl(g, 0.3, 0.3, 0.06, shelfX + 0.08, fy + 2.72, 2.35, 0xfff8ea, { rz: Math.PI / 2, material: plasticMat(0xfff8ea, 0.5), seg: 28 });
    torus(g, 0.3, 0.025, shelfX + 0.12, fy + 2.72, 2.35, 0x6b4f30, { ry: Math.PI / 2, material: darkWoodMat });
    tubeBetween(g, new THREE.Vector3(shelfX + 0.13, fy + 2.72, 2.35), new THREE.Vector3(shelfX + 0.13, fy + 2.9, 2.35), 0.014, 0x222831);
    tubeBetween(g, new THREE.Vector3(shelfX + 0.13, fy + 2.72, 2.35), new THREE.Vector3(shelfX + 0.13, fy + 2.62, 2.52), 0.014, 0x222831);

    // 落地燈、邊桌、單人椅與盆栽
    cyl(g, 0.28, 0.34, 0.07, cx + 5.55, fy + 0.04, 3.85, 0x3a4356, { material: metalMat(0x3a4356, 0.36), seg: 24 });
    cyl(g, 0.028, 0.028, 1.55, cx + 5.55, fy + 0.82, 3.85, 0x596270, { material: metalMat(0x596270, 0.3) });
    const shadeMat = texMat(fabricTexture('#ffe3a3', 'rgba(255,255,255,0.24)', [6, 3]), 0.96);
    shadeMat.emissive = new THREE.Color(0xffc46b);
    shadeMat.emissiveIntensity = 0.48;
    shadeMat.side = THREE.DoubleSide;
    cyl(g, 0.3, 0.43, 0.52, cx + 5.55, fy + 1.78, 3.85, 0xffe3a3, { material: shadeMat, seg: 26, open: true });
    sphere(g, 0.09, cx + 5.55, fy + 1.68, 3.85, 0xfff3d6, {
      material: new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffd9a0, emissiveIntensity: 1.2, roughness: 0.4 }), cast: false,
    });
    cyl(g, 0.42, 0.42, 0.07, cx + 4.55, fy + 0.62, 3.85, 0x8a6844, { material: lightWoodMat, seg: 26 });
    cyl(g, 0.045, 0.065, 0.58, cx + 4.55, fy + 0.3, 3.85, 0x6b4f30, { material: darkWoodMat });
    cyl(g, 0.24, 0.28, 0.05, cx + 4.55, fy + 0.03, 3.85, 0x6b4f30, { material: darkWoodMat, seg: 22 });
    roundedBox(g, 0.34, 0.05, 0.26, cx + 4.5, fy + 0.69, 3.82, 0x31594c, { ry: 0.35, radius: 0.012 });
    const chair = new THREE.Group();
    chair.position.set(cx + 5.15, fy, 1.65);
    chair.rotation.y = -0.72;
    const chairMat = texMat(fabricTexture('#c98a5a', 'rgba(255,255,255,0.15)', [6, 4]), 0.98);
    roundedBox(chair, 1.05, 0.42, 1.0, 0, 0.42, 0, 0xc98a5a, { material: chairMat, radius: 0.12 });
    roundedBox(chair, 1.05, 0.95, 0.28, 0, 0.92, 0.45, 0xbd7f50, { material: chairMat, radius: 0.13, rx: -0.08 });
    for (const side of [-1, 1]) roundedBox(chair, 0.26, 0.62, 1.0, side * 0.62, 0.66, 0, 0xbd7f50, { material: chairMat, radius: 0.11 });
    roundedBox(chair, 0.48, 0.48, 0.16, 0, 0.82, 0.28, 0x7fb69e, { material: texMat(fabricTexture('#7fb69e'), 0.98), radius: 0.12, rz: 0.08 });
    g.add(chair);

    const plant = (x: number, z: number, scale = 1) => {
      const p = new THREE.Group();
      p.position.set(x, fy, z);
      p.scale.setScalar(scale);
      cyl(p, 0.38, 0.28, 0.58, 0, 0.29, 0, 0xc8553d, { material: texMat(fabricTexture('#b94f36', 'rgba(255,255,255,0.1)', [5, 3]), 0.92), seg: 22 });
      torus(p, 0.38, 0.035, 0, 0.58, 0, 0xa8432e, { rx: Math.PI / 2, rough: 0.92 });
      cyl(p, 0.34, 0.34, 0.035, 0, 0.585, 0, 0x3d2817, { rough: 1, seg: 22 });
      for (let i = 0; i < 13; i++) {
        const a = i * 2.399;
        const lean = 0.28 + (i % 4) * 0.12;
        const top = new THREE.Vector3(Math.cos(a) * lean, 1.05 + (i % 5) * 0.13, Math.sin(a) * lean);
        tubeBetween(p, new THREE.Vector3(0, 0.58, 0), top, 0.018, 0x3f7d4e);
        const leaf = sphere(p, 0.24, top.x, top.y + 0.12, top.z, i % 3 ? 0x4e9a5f : 0x67b878, {
          sx: 0.48, sy: 1.25, sz: 0.18, rz: Math.cos(a) * 0.65, rx: Math.sin(a) * 0.45, rough: 0.92,
        });
        leaf.rotation.y = -a;
      }
      g.add(p);
    };
    plant(cx - 5.65, -4.15, 1.05);
    plant(cx + 5.85, -4.25, 0.82);
    plant(cx - 5.8, 4.25, 0.72);

    // 吊燈與柔和室內光
    const lampLight = new THREE.PointLight(0xffd9a0, 13, 13, 1.6);
    lampLight.position.set(cx, fy + 3.0, 0.4);
    g.add(lampLight);
    this.indoorLights.push({ light: lampLight, base: 13 });
    cyl(g, 0.025, 0.025, 0.58, cx, fy + 3.32, 0.4, 0x3a4356, { material: metalMat(0x3a4356, 0.35) });
    const pendantMat = metalMat(0xd9a441, 0.34);
    pendantMat.emissive = new THREE.Color(0xffc46b);
    pendantMat.emissiveIntensity = 0.22;
    cyl(g, 0.16, 0.46, 0.42, cx, fy + 2.92, 0.4, 0xf2c14e, { material: pendantMat, seg: 28, open: true });
    sphere(g, 0.11, cx, fy + 2.76, 0.4, 0xfff3d6, {
      material: new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffd9a0, emissiveIntensity: 1.15, roughness: 0.4 }), cast: false,
    });
    this.group.add(g);
    return g;
  }


  // ---------- 車庫 ----------
  private buildGarage(): THREE.Mesh {
    const g = new THREE.Group();
    const cx = GARAGE_CENTER.x;
    const fy = JOURNEY_FLOOR_Y;
    const wallMat = texMat(agedBrickTexture(), 0.98);
    const concreteMat = texMat(agedConcreteTexture(), 0.96);
    const darkConcreteMat = texMat(agedConcreteTexture(), 0.97);
    darkConcreteMat.color = new THREE.Color(0xa9adb2);
    const steelMat = texMat(rustTexture('#5b6b7a'), 0.52, 0.55);
    const darkSteelMat = texMat(rustTexture('#394353'), 0.56, 0.5);
    const shelfWoodMat = texMat(woodTexture('#8a5f38', '#54371c', '#b08352', 5), 0.88);
    const trimMat = texMat(woodTexture('#8a6844', '#5f4126', '#b08968'), 0.72);

    // 混凝土地坪、車位線、油漬與排水溝
    box(g, 18.6, 0.18, 16.6, cx, fy - 0.09, 0, 0x9aa0a8, {
      material: [darkConcreteMat, darkConcreteMat, concreteMat, darkConcreteMat, darkConcreteMat, darkConcreteMat],
    });
    box(g, 7.5, 0.035, 13.5, cx, fy + 0.018, 0, 0x7d8590, { material: darkConcreteMat });
    for (const side of [-1, 1]) {
      box(g, 0.16, 0.045, 13.5, cx + side * 3.75, fy + 0.025, 0, 0xf2c14e, { rough: 0.82 });
      for (let i = 0; i < 9; i++) box(g, 0.18, 0.05, 0.5, cx + side * 3.75, fy + 0.03, -5.6 + i * 1.4, 0x8d949e, { cast: false });
    }
    for (const [x, z, r] of [[-2.2, -2.8, 0.72], [2.6, 3.4, 0.55], [-5.8, 4.8, 0.45]] as const) {
      const stain = new THREE.Mesh(new THREE.CircleGeometry(r, 26),
        new THREE.MeshStandardMaterial({ color: 0x2e343a, roughness: 0.55, transparent: true, opacity: 0.28 }));
      stain.rotation.x = -Math.PI / 2;
      stain.position.set(cx + x, fy + 0.045, z);
      stain.scale.y = 0.62;
      g.add(stain);
    }
    box(g, 12, 0.035, 0.28, cx, fy + 0.025, -7.35, 0x596270, { material: darkSteelMat });
    for (let i = 0; i < 24; i++) box(g, 0.08, 0.045, 0.24, cx - 5.75 + i * 0.5, fy + 0.035, -7.35, 0x222831, { cast: false });

    // 牆、天花板、樑、風管與踢腳板
    box(g, 18.6, 4.4, 0.3, cx, fy + 2.2, 8.15, 0xd8cfbc, { material: wallMat });
    box(g, 0.3, 4.4, 16.6, cx - 9.15, fy + 2.2, 0, 0xd8cfbc, { material: wallMat });
    box(g, 0.3, 4.4, 16.6, cx + 9.15, fy + 2.2, 0, 0xd8cfbc, { material: wallMat });
    box(g, 6.2, 4.4, 0.3, cx - 6.2, fy + 2.2, -8.15, 0xd8cfbc, { material: wallMat });
    box(g, 6.2, 4.4, 0.3, cx + 6.2, fy + 2.2, -8.15, 0xd8cfbc, { material: wallMat });
    box(g, 6.4, 1.0, 0.3, cx, fy + 3.9, -8.15, 0xd8cfbc, { material: wallMat });
    const ceilTex = woodTexture('#7c5a38', '#4e3419', '#a37c4e', 9);
    ceilTex.repeat.set(4, 3);
    box(g, 18.6, 0.25, 16.6, cx, fy + 4.5, 0, 0x8a6844, { material: texMat(ceilTex, 0.95) });
    const beamMat = texMat(woodTexture('#5f4126', '#3a2410', '#86603a'), 0.92);
    for (const z of [-6.2, -3.1, 0, 3.1, 6.2]) {
      box(g, 18.2, 0.3, 0.36, cx, fy + 4.26, z, 0x5f4126, { material: beamMat });
      for (const bx of [-7.6, 7.6]) box(g, 0.42, 0.42, 0.44, cx + bx, fy + 4.22, z, 0x4e3419, { material: beamMat });
    }
    cyl(g, 0.34, 0.34, 15.5, cx - 6.8, fy + 4.05, 0, 0x9aa0a8, { rx: Math.PI / 2, material: metalMat(0x9aa0a8, 0.42), seg: 22 });
    for (let i = 0; i < 7; i++) torus(g, 0.35, 0.018, cx - 6.8, fy + 4.05, -6.6 + i * 2.2, 0x596270, { material: steelMat, cast: false });
    box(g, 18.2, 0.22, 0.09, cx, fy + 0.12, 7.96, 0x596270, { material: darkSteelMat });
    for (const side of [-1, 1]) box(g, 0.09, 0.22, 16.2, cx + side * 8.96, fy + 0.12, 0, 0x596270, { material: darkSteelMat });
    // 高窗：磨砂玻璃與金屬框
    for (const side of [-1, 1]) for (const z of [-4.8, 0.2, 5.0]) {
      box(g, 0.08, 0.92, 2.15, cx + side * 8.98, fy + 3.55, z, 0x394353, { material: darkSteelMat });
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.95, 0.74),
        new THREE.MeshStandardMaterial({ map: dustyGlassTexture(), emissive: 0xfff2cf, emissiveMap: dustyGlassTexture(), emissiveIntensity: 0.32, roughness: 0.55, transparent: true, opacity: 0.96 }));
      pane.position.set(cx + side * 8.93, fy + 3.55, z);
      pane.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
      g.add(pane);
      box(g, 0.05, 0.74, 0.06, cx + side * 8.92, fy + 3.55, z, 0x394353, { material: darkSteelMat });
    }

    // 捲門：分段門片、窗格、把手與底部密封條（開啟時往上滑）
    const doorMat = texMat(rustTexture('#7fae97'), 0.58, 0.45);
    const door = box(g, 6.2, 3.4, 0.16, cx, fy + 1.7, -8.1, 0x8fd0b2, { material: doorMat });
    for (let i = 0; i < 6; i++) {
      box(door, 6.02, 0.46, 0.045, 0, -1.42 + i * 0.56, 0.105, i % 2 ? 0x86bd9f : 0x92c8ab, { material: texMat(rustTexture(i % 2 ? '#7fae97' : '#8ab89f'), 0.6, 0.42) });
      box(door, 6.02, 0.035, 0.055, 0, -1.17 + i * 0.56, 0.115, 0x5f9e8f, { material: metalMat(0x5f9e8f, 0.42), cast: false });
    }
    for (let i = 0; i < 4; i++) {
      roundedBox(door, 1.05, 0.42, 0.05, -2.25 + i * 1.5, 1.18, 0.13, 0x394353, { material: darkSteelMat, radius: 0.035 });
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.3),
        new THREE.MeshStandardMaterial({ color: 0xcfeaf2, emissive: 0x9fd8f2, emissiveIntensity: 0.22, roughness: 0.22, transparent: true, opacity: 0.9 }));
      pane.position.set(-2.25 + i * 1.5, 1.18, 0.16);
      door.add(pane);
    }
    tubeBetween(door, new THREE.Vector3(-0.42, -0.72, 0.18), new THREE.Vector3(0.42, -0.72, 0.18), 0.035, 0x394353, { material: darkSteelMat });
    box(door, 6.05, 0.14, 0.2, 0, -1.68, 0.02, 0x222831, { material: plasticMat(0x222831, 0.9) });
    roundedBox(g, 2.35, 0.62, 0.09, cx, fy + 3.95, -7.92, 0x12161c, { material: plasticMat(0x12161c, 0.34), radius: 0.025 });
    const doorPlaque = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.52),
      new THREE.MeshStandardMaterial({ map: labelTexture('MAZYLAB 車庫', 'TECH STATE', '#12161c', '#7fe7ff'), roughness: 0.36 }));
    doorPlaque.position.set(cx, fy + 3.95, -7.87);
    g.add(doorPlaque);

    // 貨架雜物小模型
    const storageBin = (parent: THREE.Group, color: number, label: string) => {
      const binMat = texMat(rustTexture(`#${color.toString(16).padStart(6, '0')}`), 0.62, 0.05);
      const binBody = roundedBox(parent, 0.82, 0.52, 0.62, 0, 0, 0, color, { material: binMat, radius: 0.07 });
      binBody.scale.set(1, 1, 1);
      for (const rx of [-0.28, 0, 0.28]) torus(parent, 0.3, 0.014, rx, 0, 0.315, color, { sx: 0.42, sy: 1, cast: false });
      for (const lx of [-0.26, 0.26]) roundedBox(parent, 0.1, 0.16, 0.035, lx, 0.24, 0.325, 0x394353, { material: darkSteelMat, radius: 0.014 });
      roundedBox(parent, 0.88, 0.11, 0.68, 0, 0.31, 0, 0x394353, { material: plasticMat(0x394353, 0.52), radius: 0.03 });
      for (const side of [-1, 1]) torus(parent, 0.13, 0.018, side * 0.44, 0.12, 0, 0x222831, { ry: Math.PI / 2, arc: Math.PI, rz: side > 0 ? -Math.PI / 2 : Math.PI / 2 });
      const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.2), texMat(labelTexture(label, 'MAZYLAB', '#fff8ea', '#31594c'), 0.75));
      lab.position.set(0, 0.02, 0.318);
      parent.add(lab);
    };
    const cardboard = (parent: THREE.Group, label: string) => {
      const side = texMat(cardboardTexture(label), 0.97);
      const plain = texMat(cardboardTexture(''), 0.97);
      const m = new THREE.Mesh(new RoundedBoxGeometry(0.84, 0.58, 0.64, 2, 0.035), [side, side, plain, plain, side, side]);
      m.castShadow = m.receiveShadow = true;
      parent.add(m);
      // 微翹的紙箱蓋片
      const flap = box(parent, 0.4, 0.016, 0.3, -0.2, 0.31, 0.12, 0xb08254, { material: plain, rx: -0.16, rz: 0.05 });
      flap.castShadow = false;
    };
    const toolbox = (parent: THREE.Group, color: number) => {
      const tbMat = texMat(rustTexture(`#${color.toString(16).padStart(6, '0')}`), 0.5, 0.5);
      roundedBox(parent, 0.78, 0.38, 0.42, 0, 0, 0, color, { material: tbMat, radius: 0.06 });
      const lid = cyl(parent, 0.23, 0.23, 0.82, 0, 0.2, 0, color, { rz: Math.PI / 2, material: tbMat, seg: 20 });
      lid.scale.set(1, 1, 0.62);
      for (const fx of [-0.3, 0.3]) cyl(parent, 0.045, 0.055, 0.05, fx, -0.21, 0.12, 0x222831, { seg: 12 });
      torus(parent, 0.2, 0.022, 0, 0.32, 0, 0x222831, { arc: Math.PI, material: plasticMat(0x222831, 0.5) });
      for (const x of [-0.24, 0.24]) box(parent, 0.09, 0.14, 0.03, x, 0.14, 0.235, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.26) });
    };
    const jerryCan = (parent: THREE.Group, color: number) => {
      roundedBox(parent, 0.52, 0.72, 0.3, 0, 0, 0, color, { material: plasticMat(color, 0.52), radius: 0.055 });
      torus(parent, 0.16, 0.035, 0, 0.42, 0, color, { arc: Math.PI, material: plasticMat(color, 0.52) });
      cyl(parent, 0.075, 0.075, 0.09, 0.18, 0.39, 0, 0x222831, { material: plasticMat(0x222831, 0.45) });
      for (const y of [-0.18, 0.08]) box(parent, 0.42, 0.035, 0.018, 0, y, 0.158, 0xffffff, { cast: false });
      // X 形壓紋與褪色刮痕
      tubeBetween(parent, new THREE.Vector3(-0.18, -0.26, 0.16), new THREE.Vector3(0.18, 0.2, 0.16), 0.016, color, { material: plasticMat(color, 0.6), cast: false });
      tubeBetween(parent, new THREE.Vector3(-0.18, 0.2, 0.16), new THREE.Vector3(0.18, -0.26, 0.16), 0.016, color, { material: plasticMat(color, 0.6), cast: false });
    };
    const rolledMat = (parent: THREE.Group, color: number) => {
      cyl(parent, 0.19, 0.19, 0.95, 0, 0, 0, color, {
        rz: Math.PI / 2, material: texMat(fabricTexture(`#${color.toString(16).padStart(6, '0')}`, 'rgba(255,255,255,0.16)', [6, 3]), 0.97), seg: 22,
      });
      for (const x of [-0.3, 0.3]) torus(parent, 0.198, 0.025, x, 0, 0, 0x394353, { ry: Math.PI / 2 });
      torus(parent, 0.11, 0.018, 0.49, 0, 0, 0xf7ead0, { ry: Math.PI / 2 });
      torus(parent, 0.055, 0.014, 0.5, 0, 0, 0xd9c49a, { ry: Math.PI / 2 });
    };
    const helmet = (parent: THREE.Group, color: number) => {
      sphere(parent, 0.34, 0, 0.02, 0, color, { material: plasticMat(color, 0.34), sy: 0.72, sz: 1.12 });
      for (let i = 0; i < 5; i++) roundedBox(parent, 0.07, 0.035, 0.52, -0.18 + i * 0.09, 0.24 - Math.abs(i - 2) * 0.025, 0, 0x222831, { radius: 0.012 });
      torus(parent, 0.31, 0.018, 0, -0.08, 0, 0x222831, { rx: Math.PI / 2, sx: 1, sy: 1.12 });
    };
    const lantern = (parent: THREE.Group) => {
      cyl(parent, 0.17, 0.2, 0.09, 0, -0.24, 0, 0x394353, { material: metalMat(0x394353, 0.38), seg: 20 });
      cyl(parent, 0.14, 0.16, 0.42, 0, 0.02, 0, 0xffe3a3, {
        material: new THREE.MeshStandardMaterial({ color: 0xffe3a3, emissive: 0xffc46b, emissiveIntensity: 0.55, roughness: 0.25, transparent: true, opacity: 0.9 }), seg: 20,
      });
      cyl(parent, 0.19, 0.14, 0.12, 0, 0.29, 0, 0x2e7d6b, { material: metalMat(0x2e7d6b, 0.4), seg: 20 });
      torus(parent, 0.17, 0.016, 0, 0.36, 0, 0x222831, { arc: Math.PI });
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + 0.4;
        tubeBetween(parent, new THREE.Vector3(Math.cos(a) * 0.17, -0.2, Math.sin(a) * 0.17), new THREE.Vector3(Math.cos(a) * 0.15, 0.26, Math.sin(a) * 0.15), 0.012, 0x394353);
      }
    };

    // ---- 補齊的露營器材：全部圓角曲面，不方方塊塊 ----
    const gasCanister = (parent: THREE.Group) => {
      cyl(parent, 0.17, 0.185, 0.42, 0, 0, 0, 0x4f7de8, { material: texMat(rustTexture('#4f7de8'), 0.44, 0.55), seg: 24 });
      sphere(parent, 0.17, 0, 0.21, 0, 0x4f7de8, { material: texMat(rustTexture('#4f7de8'), 0.44, 0.55), sy: 0.55 });
      cyl(parent, 0.055, 0.07, 0.1, 0, 0.33, 0, 0xb08a57, { material: metalMat(0xb08a57, 0.32), seg: 16 });
      torus(parent, 0.075, 0.016, 0, 0.4, 0, 0xc8553d, { rx: Math.PI / 2, material: plasticMat(0xc8553d, 0.5) });
      const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.15), texMat(labelTexture('瓦斯罐', 'GAS', '#eef3ff', '#36579f'), 0.6));
      lab.position.set(0, 0.02, 0.188); parent.add(lab);
      // 小爐頭收納在旁
      cyl(parent, 0.13, 0.16, 0.07, 0.34, -0.18, 0.05, 0x596270, { material: steelMat, seg: 20 });
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + 0.4;
        tubeBetween(parent, new THREE.Vector3(0.34, -0.14, 0.05), new THREE.Vector3(0.34 + Math.cos(a) * 0.17, -0.05, 0.05 + Math.sin(a) * 0.17), 0.013, 0x394353, { material: darkSteelMat });
      }
    };
    const foldingChair = (parent: THREE.Group, color: number) => {
      const fab = texMat(fabricTexture(`#${color.toString(16).padStart(6, '0')}`, 'rgba(255,255,255,0.16)', [5, 3]), 0.97);
      const seat = roundedBox(parent, 0.56, 0.07, 0.5, 0, -0.02, 0.02, color, { material: fab, radius: 0.03, rx: 0.06 });
      seat.scale.y = 1;
      roundedBox(parent, 0.56, 0.62, 0.07, 0, 0.34, -0.26, color, { material: fab, radius: 0.03, rx: -0.16 });
      roundedBox(parent, 0.4, 0.13, 0.05, 0, 0.58, -0.31, 0xf7ead0, { material: texMat(fabricTexture('#e8dcc0'), 0.97), radius: 0.02, rx: -0.16 });
      for (const sx of [-1, 1]) {
        tubeBetween(parent, new THREE.Vector3(sx * 0.27, -0.34, 0.24), new THREE.Vector3(sx * 0.27, 0.02, -0.2), 0.02, 0x8d99a5, { material: steelMat });
        tubeBetween(parent, new THREE.Vector3(sx * 0.27, -0.34, -0.24), new THREE.Vector3(sx * 0.27, 0.62, -0.32), 0.02, 0x8d99a5, { material: steelMat });
        roundedBox(parent, 0.09, 0.045, 0.42, sx * 0.31, 0.2, 0.0, color, { material: fab, radius: 0.02 });
        cyl(parent, 0.045, 0.045, 0.09, sx * 0.31, 0.14, 0.16, 0x394353, { material: plasticMat(0x394353, 0.6), seg: 14 });
      }
    };
    const campTable = (parent: THREE.Group) => {
      const topMat = texMat(woodTexture('#a97a4e', '#75502f', '#c99a63', 4), 0.8);
      for (let i = 0; i < 5; i++) roundedBox(parent, 0.92, 0.035, 0.115, 0, 0.3, -0.26 + i * 0.13, 0xa97a4e, { material: topMat, radius: 0.014 });
      for (const sx of [-1, 1]) {
        tubeBetween(parent, new THREE.Vector3(sx * 0.4, -0.32, 0.26), new THREE.Vector3(sx * 0.34, 0.28, -0.24), 0.018, 0x596270, { material: steelMat });
        tubeBetween(parent, new THREE.Vector3(sx * 0.4, -0.32, -0.26), new THREE.Vector3(sx * 0.34, 0.28, 0.24), 0.018, 0x596270, { material: steelMat });
      }
      cyl(parent, 0.07, 0.055, 0.11, -0.28, 0.375, 0.08, 0xc8553d, { material: plasticMat(0xc8553d, 0.4), seg: 18 });
      torus(parent, 0.04, 0.01, -0.2, 0.375, 0.08, 0xc8553d, { arc: Math.PI, rz: -Math.PI / 2 });
    };
    const backpack = (parent: THREE.Group, color: number) => {
      const fab = texMat(fabricTexture(`#${color.toString(16).padStart(6, '0')}`, 'rgba(255,255,255,0.15)', [6, 5]), 0.98);
      const body = sphere(parent, 0.34, 0, 0, 0, color, { material: fab, sx: 0.92, sy: 1.22, sz: 0.72 });
      body.scale.y = 1.22;
      roundedBox(parent, 0.42, 0.34, 0.16, 0, -0.14, 0.24, color, { material: fab, radius: 0.06 });
      torus(parent, 0.13, 0.02, 0, 0.46, 0, 0x394353, { arc: Math.PI, material: texMat(fabricTexture('#394353'), 0.98) });
      for (const sx of [-1, 1]) {
        torus(parent, 0.2, 0.032, sx * 0.2, 0.08, -0.2, 0x394353, { ry: 0.5, sx: 0.7, sy: 1.35, material: texMat(fabricTexture('#394353'), 0.98) });
        cyl(parent, 0.075, 0.085, 0.3, sx * 0.34, -0.18, 0.05, 0x7fd4c9, { material: plasticMat(0x7fd4c9, 0.4), seg: 16 });
        cyl(parent, 0.04, 0.04, 0.06, sx * 0.34, 0.0, 0.05, 0x222831, { seg: 12 });
      }
      tubeBetween(parent, new THREE.Vector3(0, 0.34, 0.26), new THREE.Vector3(0, -0.3, 0.3), 0.014, 0x2b333c, { cast: false });
      for (const y of [0.18, -0.05]) {
        box(parent, 0.5, 0.045, 0.02, 0, y, 0.27, 0xf2c14e, { cast: false });
        roundedBox(parent, 0.09, 0.07, 0.035, 0, y, 0.29, 0x222831, { radius: 0.012 });
      }
      // 睡墊捲綁在頂部
      cyl(parent, 0.11, 0.11, 0.62, 0, 0.5, -0.02, 0xe8834f, { rz: Math.PI / 2, material: texMat(fabricTexture('#d97742'), 0.97), seg: 18 });
    };
    const coolerBag = (parent: THREE.Group) => {
      const fab = texMat(fabricTexture('#2e7d6b', 'rgba(255,255,255,0.16)', [6, 4]), 0.97);
      roundedBox(parent, 0.68, 0.48, 0.44, 0, 0, 0, 0x2e7d6b, { material: fab, radius: 0.09 });
      roundedBox(parent, 0.6, 0.1, 0.38, 0, 0.27, 0, 0x3f9e8a, { material: fab, radius: 0.04 });
      torus(parent, 0.2, 0.024, 0, 0.34, 0, 0x222831, { arc: Math.PI, material: texMat(fabricTexture('#222831'), 0.98) });
      roundedBox(parent, 0.4, 0.26, 0.07, 0, -0.04, 0.24, 0x3f9e8a, { material: fab, radius: 0.03 });
      const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.15), texMat(labelTexture('保冷袋', 'COOL BAG', '#eafffb', '#27766d'), 0.8));
      lab.position.set(0, -0.04, 0.285); parent.add(lab);
    };
    const bottlesHeadlamp = (parent: THREE.Group) => {
      for (let i = 0; i < 3; i++) {
        const col = [0xc8553d, 0x7fb69e, 0xf2c14e][i];
        const x = -0.28 + i * 0.24;
        cyl(parent, 0.085, 0.095, 0.42, x, 0, 0, col, { material: texMat(rustTexture(`#${col.toString(16).padStart(6, '0')}`), 0.42, 0.5), seg: 20 });
        sphere(parent, 0.085, x, 0.21, 0, col, { material: metalMat(col, 0.42), sy: 0.6 });
        cyl(parent, 0.045, 0.045, 0.09, x, 0.3, 0, 0x222831, { seg: 14 });
        torus(parent, 0.06, 0.012, x, 0.36, 0, 0x596270, { arc: Math.PI, material: steelMat });
      }
      // 頭燈：彈性頭帶＋燈體
      torus(parent, 0.17, 0.028, 0.42, 0.02, 0.05, 0x222831, { rx: 1.25, material: texMat(fabricTexture('#222831'), 0.98) });
      roundedBox(parent, 0.17, 0.11, 0.09, 0.42, 0.1, 0.2, 0x394353, { material: plasticMat(0x394353, 0.42), radius: 0.03 });
      cyl(parent, 0.038, 0.045, 0.04, 0.42, 0.1, 0.26, 0xffe3a3, { rx: Math.PI / 2, material: new THREE.MeshStandardMaterial({ color: 0xffe3a3, emissive: 0xffc46b, emissiveIntensity: 0.7, roughness: 0.3 }), seg: 16 });
    };
    const extensionReel = (parent: THREE.Group) => {
      for (const sx of [-1, 1]) cyl(parent, 0.3, 0.3, 0.045, sx * 0.16, 0, 0, 0xe8834f, { rz: Math.PI / 2, material: texMat(rustTexture('#e8834f'), 0.55, 0.3), seg: 26 });
      cyl(parent, 0.17, 0.17, 0.3, 0, 0, 0, 0x222831, { rz: Math.PI / 2, material: texMat(fabricTexture('#222831', 'rgba(255,255,255,0.1)', [8, 2]), 0.95), seg: 22 });
      for (let i = 0; i < 5; i++) torus(parent, 0.185, 0.02, -0.11 + i * 0.055, 0, 0, 0xf2c14e, { ry: Math.PI / 2, material: plasticMat(0xf2c14e, 0.6) });
      torus(parent, 0.16, 0.022, 0, 0.32, 0, 0x394353, { arc: Math.PI, material: steelMat });
      tubeBetween(parent, new THREE.Vector3(0.1, -0.16, 0.12), new THREE.Vector3(0.42, -0.3, 0.3), 0.02, 0xf2c14e, { material: plasticMat(0xf2c14e, 0.6) });
      roundedBox(parent, 0.16, 0.09, 0.1, 0.48, -0.3, 0.34, 0x222831, { radius: 0.025, ry: 0.6 });
    };
    const chargerJack = (parent: THREE.Group) => {
      // 電瓶充電器：圓角機身、提把、夾線
      roundedBox(parent, 0.52, 0.4, 0.34, -0.18, 0, 0, 0xc8553d, { material: texMat(rustTexture('#c8553d'), 0.52, 0.4), radius: 0.06 });
      torus(parent, 0.16, 0.022, -0.18, 0.22, 0, 0x222831, { arc: Math.PI });
      cyl(parent, 0.085, 0.085, 0.03, -0.3, 0.05, 0.18, 0xf7ead0, { rx: Math.PI / 2, seg: 20 });
      tubeBetween(parent, new THREE.Vector3(-0.3, 0.05, 0.2), new THREE.Vector3(-0.24, 0.11, 0.2), 0.008, 0xc8553d, { cast: false });
      for (const [x, col] of [[-0.3, 0xe84b3c], [-0.06, 0x222831]] as const) {
        tubeBetween(parent, new THREE.Vector3(x, -0.18, 0.14), new THREE.Vector3(x + 0.14, -0.34, 0.34), 0.016, col, { material: plasticMat(col, 0.65) });
        roundedBox(parent, 0.05, 0.13, 0.035, x + 0.16, -0.36, 0.38, col, { material: metalMat(col, 0.4), radius: 0.012, rz: 0.5 });
      }
      // 千斤頂：菱形機構＋搖桿
      const jx = 0.42;
      tubeBetween(parent, new THREE.Vector3(jx - 0.2, -0.3, 0), new THREE.Vector3(jx, -0.02, 0), 0.028, 0x4f7de8, { material: texMat(rustTexture('#4f7de8'), 0.5, 0.55) });
      tubeBetween(parent, new THREE.Vector3(jx + 0.2, -0.3, 0), new THREE.Vector3(jx, -0.02, 0), 0.028, 0x4f7de8, { material: texMat(rustTexture('#4f7de8'), 0.5, 0.55) });
      tubeBetween(parent, new THREE.Vector3(jx - 0.2, 0.24, 0), new THREE.Vector3(jx, -0.02, 0), 0.028, 0x4f7de8, { material: texMat(rustTexture('#4f7de8'), 0.5, 0.55) });
      tubeBetween(parent, new THREE.Vector3(jx + 0.2, 0.24, 0), new THREE.Vector3(jx, -0.02, 0), 0.028, 0x4f7de8, { material: texMat(rustTexture('#4f7de8'), 0.5, 0.55) });
      roundedBox(parent, 0.3, 0.06, 0.2, jx, 0.28, 0, 0x394353, { material: darkSteelMat, radius: 0.02 });
      roundedBox(parent, 0.42, 0.05, 0.24, jx, -0.33, 0, 0x394353, { material: darkSteelMat, radius: 0.02 });
      tubeBetween(parent, new THREE.Vector3(jx + 0.2, -0.02, 0), new THREE.Vector3(jx + 0.52, 0.1, 0.1), 0.014, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.28) });
    };

    // 金屬貨架：雙排立柱、橫樑、木層板、斜撐；中層留給清單裝備
    const uprightTex = canvasTexture(128, 512, (ctx, w, h) => {
      ctx.fillStyle = '#5b6b7a'; ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 40; i++) { ctx.fillStyle = `rgba(140,80,40,${0.15 + (i % 5) * 0.09})`; ctx.beginPath(); ctx.ellipse((i * 47) % w, (i * 89) % h, 6 + (i % 4) * 5, 10 + (i % 3) * 9, 0, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fillRect(8, 0, 12, h);
      ctx.fillStyle = '#26313a';
      for (let y = 24; y < h; y += 42) { ctx.beginPath(); ctx.ellipse(w / 2, y, 13, 18, 0, 0, Math.PI * 2); ctx.fill(); }
    }, [1, 2]);
    const uprightMat = texMat(uprightTex, 0.42, 0.55);
    const shelf = (side: -1 | 1) => {
      const sx = cx + side * 7.95;
      for (const dx of [-0.76, 0.76]) {
        for (const dz of [-6.9, -4.8, -2.7, -0.6, 1.5, 3.6, 4.3]) {
          box(g, 0.14, 2.62, 0.14, sx + dx, fy + 1.31, dz, 0x5b6b7a, { material: uprightMat });
          box(g, 0.22, 0.07, 0.22, sx + dx, fy + 0.035, dz, 0x394353, { material: darkSteelMat });
        }
      }
      for (let lvl = 0; lvl < 3; lvl++) {
        const y = fy + 0.45 + lvl * 0.85;
        box(g, 1.68, 0.09, 11.6, sx, y, -1.4, 0x8a6844, { material: shelfWoodMat });
        for (const dx of [-0.8, 0.8]) box(g, 0.1, 0.16, 11.6, sx + dx, y - 0.02, -1.4, 0x394353, { material: darkSteelMat });
        for (let i = 0; i < 15; i++) box(g, 1.56, 0.025, 0.07, sx, y + 0.055, -6.85 + i * 0.78, 0x654321, { cast: false });
      }
      for (const z of [-5.85, -1.65, 2.55]) {
        tubeBetween(g, new THREE.Vector3(sx - side * 0.76, fy + 0.55, z - 0.9), new THREE.Vector3(sx - side * 0.76, fy + 2.35, z + 0.9), 0.025, 0x394353, { material: darkSteelMat });
        tubeBetween(g, new THREE.Vector3(sx - side * 0.76, fy + 2.35, z - 0.9), new THREE.Vector3(sx - side * 0.76, fy + 0.55, z + 0.9), 0.025, 0x394353, { material: darkSteelMat });
      }
      const clutter: { z: number; lvl: number; make: (p: THREE.Group) => void }[] = side < 0 ? [
        { z: -6.25, lvl: 0, make: (p) => storageBin(p, 0x2e7d6b, '營地用品') },
        { z: -5.15, lvl: 2, make: (p) => cardboard(p, '睡墊') },
        { z: -3.55, lvl: 0, make: (p) => toolbox(p, 0xc8553d) },
        { z: -1.25, lvl: 2, make: (p) => rolledMat(p, 0x7fb69e) },
        { z: 0.95, lvl: 0, make: (p) => jerryCan(p, 0xe8834f) },
        { z: 3.15, lvl: 2, make: (p) => storageBin(p, 0x4f7de8, '衣物') },
        { z: 3.75, lvl: 0, make: (p) => cardboard(p, '食材') },
        { z: -6.3, lvl: 2, make: (p) => storageBin(p, 0x8a6844, '雜物') },
        { z: -3.55, lvl: 2, make: (p) => helmet(p, 0xf2c14e) },
        { z: 0.95, lvl: 2, make: (p) => bottlesHeadlamp(p) },
        { z: -5.15, lvl: 0, make: (p) => cardboard(p, '餐具') },
        { z: -1.25, lvl: 0, make: (p) => coolerBag(p) },
        { z: 2.05, lvl: 0, make: (p) => extensionReel(p) },
        { z: 3.8, lvl: 1, make: (p) => storageBin(p, 0x31594c, '備品') },
      ] : [
        { z: -6.25, lvl: 2, make: (p) => storageBin(p, 0xf2c14e, '燈具') },
        { z: -5.2, lvl: 0, make: (p) => cardboard(p, '桌椅') },
        { z: -3.5, lvl: 2, make: (p) => helmet(p, 0x8fd0b2) },
        { z: -1.2, lvl: 0, make: (p) => toolbox(p, 0x8a6844) },
        { z: 0.95, lvl: 2, make: (p) => toolbox(p, 0x31594c) },
        { z: 3.2, lvl: 0, make: (p) => rolledMat(p, 0xe8834f) },
        { z: 3.85, lvl: 2, make: (p) => jerryCan(p, 0x4f7de8) },
        { z: -6.3, lvl: 0, make: (p) => cardboard(p, '衣物') },
        { z: -3.55, lvl: 0, make: (p) => chargerJack(p) },
        { z: 0.95, lvl: 0, make: (p) => jerryCan(p, 0x2e7d6b) },
        { z: -5.2, lvl: 2, make: (p) => rolledMat(p, 0x4f7de8) },
        { z: -1.2, lvl: 2, make: (p) => coolerBag(p) },
        { z: 2.05, lvl: 2, make: (p) => bottlesHeadlamp(p) },
        { z: 3.85, lvl: 1, make: (p) => storageBin(p, 0x7fb69e, '工具') },
      ];
      for (const item of clutter) {
        const p = new THREE.Group();
        p.position.set(sx, fy + (item.lvl === 1 ? 1.68 : 0.82 + item.lvl * 0.85), item.z);
        p.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
        item.make(p);
        g.add(p);
      }
    };
    shelf(-1);
    shelf(1);

    // 工具牆：洞洞板、掛鉤與可辨識工具
    const pegTex = canvasTexture(768, 384, (ctx, w, h) => {
      ctx.fillStyle = '#a97a4e'; ctx.fillRect(0, 0, w, h);
      for (let y = 24; y < h; y += 42) for (let x = 24; x < w; x += 42) {
        ctx.fillStyle = '#4e3018'; ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.beginPath(); ctx.arc(x - 2, y - 2, 2, 0, Math.PI * 2); ctx.fill();
      }
    }, [2, 1]);
    roundedBox(g, 4.8, 1.85, 0.12, cx - 5.4, fy + 2.15, 7.94, 0x8a6844, { material: texMat(pegTex, 0.86), radius: 0.025 });
    const toolZ = 7.84;
    // 鎚子、扳手、螺絲起子、鋸子、捲尺、鉗子
    tubeBetween(g, new THREE.Vector3(cx - 7.35, fy + 1.55, toolZ), new THREE.Vector3(cx - 7.2, fy + 2.35, toolZ), 0.035, 0xb98958, { material: trimMat });
    roundedBox(g, 0.42, 0.16, 0.1, cx - 7.18, fy + 2.45, toolZ, 0x596270, { material: steelMat, radius: 0.025, rz: -0.12 });
    tubeBetween(g, new THREE.Vector3(cx - 6.55, fy + 1.55, toolZ), new THREE.Vector3(cx - 6.45, fy + 2.42, toolZ), 0.032, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.26) });
    torus(g, 0.11, 0.032, cx - 6.43, fy + 2.52, toolZ, 0xc8ccd2, { arc: Math.PI * 1.55, rz: 0.7, material: metalMat(0xc8ccd2, 0.26) });
    for (let i = 0; i < 3; i++) {
      const x = cx - 5.85 + i * 0.38;
      cyl(g, 0.045, 0.055, 0.34, x, fy + 2.32, toolZ, [0xc8553d, 0xf2c14e, 0x2e7d6b][i], { material: plasticMat([0xc8553d, 0xf2c14e, 0x2e7d6b][i], 0.45) });
      cyl(g, 0.016, 0.016, 0.62, x, fy + 1.84, toolZ, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.24) });
    }
    const sawShape = new THREE.Shape();
    sawShape.moveTo(-0.55, -0.16); sawShape.lineTo(0.55, -0.05); sawShape.lineTo(0.55, 0.16); sawShape.lineTo(-0.55, 0.2); sawShape.closePath();
    const saw = new THREE.Mesh(new THREE.ExtrudeGeometry(sawShape, { depth: 0.025, bevelEnabled: false }), metalMat(0xc8ccd2, 0.3));
    saw.position.set(cx - 4.15, fy + 2.0, toolZ);
    saw.rotation.z = -0.08;
    g.add(saw);
    for (let i = 0; i < 12; i++) box(g, 0.045, 0.07, 0.028, cx - 4.62 + i * 0.085, fy + 1.82 + i * 0.008, toolZ, 0x9aa0a8, { material: steelMat, cast: false });
    roundedBox(g, 0.28, 0.34, 0.12, cx - 3.55, fy + 2.0, toolZ, 0x6b4423, { material: trimMat, radius: 0.035 });
    cyl(g, 0.19, 0.19, 0.12, cx - 6.9, fy + 1.55, toolZ, 0xf2c14e, { rx: Math.PI / 2, material: plasticMat(0xf2c14e, 0.45), seg: 24 });
    cyl(g, 0.08, 0.08, 0.13, cx - 6.9, fy + 1.55, toolZ, 0x222831, { rx: Math.PI / 2, seg: 20 });
    tubeBetween(g, new THREE.Vector3(cx - 4.15, fy + 1.62, toolZ), new THREE.Vector3(cx - 4.0, fy + 2.25, toolZ), 0.028, 0xc8553d);
    tubeBetween(g, new THREE.Vector3(cx - 3.9, fy + 1.62, toolZ), new THREE.Vector3(cx - 4.0, fy + 2.25, toolZ), 0.028, 0xc8553d);
    sphere(g, 0.055, cx - 4.0, fy + 2.28, toolZ, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.26) });

    // 輪胎堆：胎壁、輪圈與胎紋。放在西側角落，遠離東側登山車停放處，
    // 避免跟單車重疊、車拿走後像留舊輪胎（Mo 2026-12-13 實測）。
    for (let i = 0; i < 3; i++) {
      const tire = new THREE.Group();
      tire.position.set(cx - 7.55, fy + 0.34 + i * 0.36, 6.55);
      torus(tire, 0.42, 0.17, 0, 0, 0, 0x222831, { rx: Math.PI / 2, material: texMat(fabricTexture('#222831', 'rgba(255,255,255,0.08)', [8, 3]), 0.98) });
      cyl(tire, 0.27, 0.27, 0.16, 0, 0, 0, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.3), seg: 24 });
      cyl(tire, 0.09, 0.09, 0.2, 0, 0, 0, 0x596270, { material: steelMat, seg: 18 });
      for (let b = 0; b < 5; b++) {
        const a = b * Math.PI * 2 / 5;
        cyl(tire, 0.032, 0.032, 0.2, Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16, 0x394353, { material: darkSteelMat, seg: 10 });
      }
      for (let b = 0; b < 18; b++) {
        const a = b * Math.PI / 9;
        box(tire, 0.13, 0.3, 0.055, Math.cos(a) * 0.58, 0, Math.sin(a) * 0.58, 0x171d26, { ry: -a, cast: false });
      }
      g.add(tire);
    }

    // 工作桌：抽屜、虎鉗、檯燈、工具箱與噴罐
    roundedBox(g, 3.55, 0.14, 1.15, cx + 5.55, fy + 0.98, 7.3, 0x8a6844, { material: shelfWoodMat, radius: 0.025 });
    for (const dx of [-1.58, 1.58]) for (const dz of [-0.42, 0.42]) {
      box(g, 0.12, 0.95, 0.12, cx + 5.55 + dx, fy + 0.48, 7.3 + dz, 0x394353, { material: darkSteelMat });
    }
    for (let i = 0; i < 3; i++) {
      roundedBox(g, 1.05, 0.24, 0.06, cx + 4.55, fy + 0.72 - i * 0.28, 6.7, 0x596270, { material: steelMat, radius: 0.018 });
      tubeBetween(g, new THREE.Vector3(cx + 4.32, fy + 0.72 - i * 0.28, 6.64), new THREE.Vector3(cx + 4.78, fy + 0.72 - i * 0.28, 6.64), 0.018, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.26) });
    }
    const benchToolbox = new THREE.Group();
    benchToolbox.position.set(cx + 4.75, fy + 1.28, 7.35);
    benchToolbox.rotation.y = -0.18;
    toolbox(benchToolbox, 0xc8553d);
    g.add(benchToolbox);
    for (let i = 0; i < 4; i++) {
      const col = [0x4f7de8, 0xf2c14e, 0x2e7d6b, 0xe8834f][i];
      cyl(g, 0.09, 0.09, 0.42, cx + 6.25 + i * 0.24, fy + 1.27, 7.45, col, { material: metalMat(col, 0.38), seg: 18 });
      cyl(g, 0.075, 0.075, 0.09, cx + 6.25 + i * 0.24, fy + 1.52, 7.45, 0x222831, { material: plasticMat(0x222831, 0.45), seg: 18 });
    }
    box(g, 0.52, 0.18, 0.42, cx + 6.95, fy + 1.14, 7.05, 0x394353, { material: darkSteelMat });
    box(g, 0.12, 0.42, 0.42, cx + 6.78, fy + 1.42, 7.05, 0x596270, { material: steelMat });
    box(g, 0.12, 0.42, 0.42, cx + 7.12, fy + 1.42, 7.05, 0x596270, { material: steelMat });
    tubeBetween(g, new THREE.Vector3(cx + 7.12, fy + 1.28, 7.05), new THREE.Vector3(cx + 7.55, fy + 1.28, 7.05), 0.025, 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.26) });
    tubeBetween(g, new THREE.Vector3(cx + 5.9, fy + 1.05, 7.72), new THREE.Vector3(cx + 6.25, fy + 1.72, 7.55), 0.025, 0x394353, { material: darkSteelMat });
    cyl(g, 0.1, 0.24, 0.28, cx + 6.35, fy + 1.82, 7.5, 0x2e7d6b, { material: metalMat(0x2e7d6b, 0.38), seg: 22, rx: 0.45 });

    // 老吊燈：編織電線、琺瑯燈罩、暖光燈泡與灰塵微粒
    for (const lz of [-4.2, 0.4, 4.6]) {
      tubeBetween(g, new THREE.Vector3(cx, fy + 4.38, lz), new THREE.Vector3(cx + 0.06, fy + 3.62, lz), 0.016, 0x2b2620, { rough: 0.95 });
      cyl(g, 0.09, 0.13, 0.12, cx, fy + 4.36, lz, 0x394353, { material: darkSteelMat, seg: 16 });
      const shade = cyl(g, 0.13, 0.46, 0.34, cx + 0.06, fy + 3.48, lz, 0x2e6b5e, {
        material: texMat(rustTexture('#2e6b5e'), 0.42, 0.5), seg: 26, open: true,
      });
      shade.material = (shade.material as THREE.MeshStandardMaterial).clone();
      (shade.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
      torus(g, 0.46, 0.016, cx + 0.06, fy + 3.31, lz, 0xd8cfbc, { rx: Math.PI / 2, material: metalMat(0xd8cfbc, 0.4) });
      const bulb = sphere(g, 0.085, cx + 0.06, fy + 3.34, lz, 0xffdf9e, {
        material: new THREE.MeshStandardMaterial({ color: 0xffdf9e, emissive: 0xffbe5a, emissiveIntensity: 2.4, roughness: 0.3 }), cast: false,
      });
      bulb.castShadow = false;
      const pl = new THREE.PointLight(0xffd9a0, 16, 18, 1.5);
      pl.position.set(cx + 0.06, fy + 3.25, lz);
      g.add(pl);
      this.indoorLights.push({ light: pl, base: 16 });
      // 光錐裡的灰塵
      const dustGeo = new THREE.BufferGeometry();
      const pts: number[] = [];
      let dseed = Math.floor((lz + 9) * 100);
      const drand = () => { dseed = (dseed * 16807) % 2147483647; return dseed / 2147483647; };
      for (let i = 0; i < 90; i++) {
        const t = drand(), ang = drand() * Math.PI * 2, rr = (0.15 + t * 1.5) * Math.sqrt(drand());
        pts.push(cx + 0.06 + Math.cos(ang) * rr, fy + 3.3 - t * 2.6, lz + Math.sin(ang) * rr);
      }
      dustGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
        color: 0xffe9bf, size: 0.022, transparent: true, opacity: 0.5, depthWrite: false,
      }));
      g.add(dust);
    }

    // 舊海報、露營地圖與老時鐘（後牆與側牆上方）
    const poster = (kind: 'van' | 'map' | 'camp', x: number, y: number, z: number, ry: number, tilt: number, w = 0.95) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 1.36),
        new THREE.MeshStandardMaterial({ map: posterTexture(kind), roughness: 0.94 }));
      m.position.set(x, y, z);
      m.rotation.set(0, ry, tilt);
      m.receiveShadow = true;
      g.add(m);
      // 翹起的下角
      const curl = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.3, w * 0.3),
        new THREE.MeshStandardMaterial({ color: 0xe9dcbc, roughness: 0.95, side: THREE.DoubleSide }));
      curl.position.set(x + Math.cos(ry) * w * 0.36, y - w * 0.62, z - Math.sin(ry) * w * 0.36);
      curl.rotation.set(-0.7, ry, tilt + 0.2);
      g.add(curl);
    };
    poster('van', cx - 1.55, fy + 3.15, 7.97, Math.PI, 0.018, 1.05);
    poster('map', cx + 0.05, fy + 3.2, 7.97, Math.PI, -0.012, 1.1);
    poster('camp', cx + 1.65, fy + 3.12, 7.97, Math.PI, 0.03, 0.95);
    poster('camp', cx - 8.97, fy + 3.45, 5.6, Math.PI / 2, -0.02, 0.85);
    poster('van', cx + 8.97, fy + 3.45, -6.2, -Math.PI / 2, 0.015, 0.85);
    // 老時鐘：木框、泛黃錶面、指針停在出發的清晨
    const clockG = new THREE.Group();
    clockG.position.set(cx + 3.1, fy + 3.35, 7.94);
    clockG.rotation.y = Math.PI;
    torus(clockG, 0.34, 0.045, 0, 0, 0, 0x6b4423, { material: texMat(woodTexture('#6b4423', '#402712', '#96643a'), 0.8) });
    const clockFace = new THREE.Mesh(new THREE.CircleGeometry(0.325, 32),
      new THREE.MeshStandardMaterial({ map: canvasTexture(256, 256, (ctx, w, h) => {
        ctx.fillStyle = '#efe3c2'; ctx.beginPath(); ctx.arc(128, 128, 128, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#4a3a26'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = 'bold 34px Georgia,serif';
        for (let i = 1; i <= 12; i++) {
          const a = i * Math.PI / 6 - Math.PI / 2;
          ctx.fillText(String(i), 128 + Math.cos(a) * 96, 128 + Math.sin(a) * 96);
        }
        ctx.font = '20px Georgia,serif'; ctx.fillStyle = '#8a6a42';
        ctx.fillText('MAZYLAB', 128, 88);
        for (let i = 0; i < 30; i++) {
          ctx.fillStyle = `rgba(150,110,60,${0.05 + (i % 5) * 0.03})`;
          ctx.beginPath(); ctx.ellipse((i * 67) % 256, (i * 113) % 256, 16, 10, i, 0, Math.PI * 2); ctx.fill();
        }
      }), roughness: 0.85 }));
    clockFace.position.z = 0.01;
    clockG.add(clockFace);
    tubeBetween(clockG, new THREE.Vector3(0, 0, 0.03), new THREE.Vector3(-0.13, 0.13, 0.03), 0.016, 0x2b2620);
    tubeBetween(clockG, new THREE.Vector3(0, 0, 0.035), new THREE.Vector3(0.05, 0.24, 0.035), 0.011, 0x2b2620);
    sphere(clockG, 0.028, 0, 0, 0.04, 0xb08a57, { material: metalMat(0xb08a57, 0.35) });
    const clockGlass = new THREE.Mesh(new THREE.CircleGeometry(0.32, 32), glassMat());
    clockGlass.position.z = 0.045;
    clockG.add(clockGlass);
    g.add(clockG);

    // 角落蜘蛛網：放射絲＋弧線
    const cobweb = (corner: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, r: number) => {
      const pos: number[] = [];
      const dirs: THREE.Vector3[] = [];
      for (let i = 0; i <= 6; i++) {
        const a = (i / 6) * Math.PI / 2;
        const d = u.clone().multiplyScalar(Math.cos(a)).add(v.clone().multiplyScalar(Math.sin(a))).normalize();
        dirs.push(d);
        const end = corner.clone().add(d.clone().multiplyScalar(r));
        pos.push(corner.x, corner.y, corner.z, end.x, end.y, end.z);
      }
      for (const f of [0.32, 0.55, 0.78, 0.97]) {
        for (let i = 0; i < 6; i++) {
          const a = corner.clone().add(dirs[i].clone().multiplyScalar(r * f));
          const mid = corner.clone().add(dirs[i].clone().add(dirs[i + 1]).normalize().multiplyScalar(r * f * 0.88));
          const b = corner.clone().add(dirs[i + 1].clone().multiplyScalar(r * f));
          pos.push(a.x, a.y, a.z, mid.x, mid.y, mid.z, mid.x, mid.y, mid.z, b.x, b.y, b.z);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const web = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf2ead8, transparent: true, opacity: 0.42 }));
      g.add(web);
    };
    cobweb(new THREE.Vector3(cx - 8.95, fy + 4.32, 7.95), new THREE.Vector3(1, -0.25, 0), new THREE.Vector3(0, -0.25, -1), 1.25);
    cobweb(new THREE.Vector3(cx + 8.95, fy + 4.32, 7.95), new THREE.Vector3(-1, -0.25, 0), new THREE.Vector3(0, -0.25, -1), 1.05);
    cobweb(new THREE.Vector3(cx - 8.95, fy + 4.32, -7.95), new THREE.Vector3(1, -0.25, 0), new THREE.Vector3(0, -0.25, 1), 0.95);

    // 舊木梯靠西牆
    const ladder = new THREE.Group();
    ladder.position.set(cx - 8.55, fy, 6.1);
    ladder.rotation.z = 0.16;
    const ladderMat = texMat(woodTexture('#8a6844', '#5a3d20', '#b08a5c'), 0.92);
    for (const dx of [-0.26, 0.26]) roundedBox(ladder, 0.09, 3.3, 0.05, dx, 1.65, 0, 0x8a6844, { material: ladderMat, radius: 0.02 });
    for (let i = 0; i < 8; i++) cyl(ladder, 0.032, 0.032, 0.52, 0, 0.35 + i * 0.38, 0, 0x9a7a52, { rz: Math.PI / 2, material: ladderMat, seg: 12 });
    g.add(ladder);

    // 角落紙箱堆：膠帶、手寫字、壓痕，圓角不方塊
    const stackBox = (x: number, y: number, z: number, w: number, h: number, d: number, hand: string, ry: number) => {
      const tex = cardboardTexture(hand);
      const side = texMat(tex, 0.96);
      const plain = texMat(cardboardTexture(''), 0.96);
      const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, 0.03), [side, side, plain, plain, side, side]);
      m.position.set(x, y, z);
      m.rotation.y = ry;
      m.castShadow = m.receiveShadow = true;
      g.add(m);
    };
    stackBox(cx - 8.15, fy + 0.34, -7.15, 1.15, 0.68, 0.9, '帳篷備品', 0.06);
    stackBox(cx - 8.2, fy + 0.95, -7.1, 0.95, 0.55, 0.78, '營燈', -0.09);
    stackBox(cx - 8.25, fy + 1.42, -7.18, 0.72, 0.4, 0.6, '餐具', 0.14);
    stackBox(cx + 8.2, fy + 0.3, -7.2, 1.05, 0.6, 0.85, '冬衣', -0.05);
    stackBox(cx + 8.28, fy + 0.83, -7.14, 0.82, 0.46, 0.68, '舊地圖', 0.1);
    stackBox(cx - 6.9, fy + 0.27, 7.45, 0.92, 0.54, 0.72, '木柴', 0.18);

    // 靠牆器材：槳板、釣魚竿、登山杖、備胎
    const paddle = new THREE.Group();
    paddle.position.set(cx + 8.62, fy + 1.28, -6.35);
    paddle.rotation.set(-0.1, -Math.PI / 2, 0.05);
    const boardShape = new THREE.Shape();
    boardShape.moveTo(0, -1.35);
    boardShape.bezierCurveTo(0.34, -1.3, 0.4, -0.6, 0.38, 0.1);
    boardShape.bezierCurveTo(0.36, 0.8, 0.22, 1.32, 0, 1.42);
    boardShape.bezierCurveTo(-0.22, 1.32, -0.36, 0.8, -0.38, 0.1);
    boardShape.bezierCurveTo(-0.4, -0.6, -0.34, -1.3, 0, -1.35);
    const board = new THREE.Mesh(
      new THREE.ExtrudeGeometry(boardShape, { depth: 0.09, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 20 }),
      texMat(fabricTexture('#7fb69e', 'rgba(255,255,255,0.18)', [3, 6]), 0.62));
    board.castShadow = board.receiveShadow = true;
    paddle.add(board);
    roundedBox(paddle, 0.5, 1.5, 0.03, 0, -0.1, 0.1, 0x31594c, { material: texMat(fabricTexture('#31594c', 'rgba(255,255,255,0.14)', [4, 8]), 0.95), radius: 0.05 });
    torus(paddle, 0.09, 0.018, 0, 0.85, 0.12, 0x222831, { arc: Math.PI });
    tubeBetween(paddle, new THREE.Vector3(0.52, -1.2, 0.06), new THREE.Vector3(0.58, 0.75, 0.06), 0.022, 0x596270, { material: steelMat });
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0, 0); bladeShape.bezierCurveTo(0.16, 0.1, 0.17, 0.42, 0, 0.56);
    bladeShape.bezierCurveTo(-0.17, 0.42, -0.16, 0.1, 0, 0);
    const blade = new THREE.Mesh(new THREE.ExtrudeGeometry(bladeShape, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 1, curveSegments: 14 }),
      plasticMat(0xf2c14e, 0.45));
    blade.position.set(0.58, 0.75, 0.05);
    blade.castShadow = true;
    paddle.add(blade);
    g.add(paddle);

    const rodCorner = new THREE.Group();
    rodCorner.position.set(cx - 8.55, fy, -6.1);
    for (let i = 0; i < 3; i++) {
      const lean = 0.16 + i * 0.05, off = i * 0.22;
      tubeBetween(rodCorner, new THREE.Vector3(off, 0.02, 0), new THREE.Vector3(off + Math.sin(lean) * 2.5, 2.45, -0.12 * i), 0.014 - i * 0.002, [0x2e7d6b, 0x394353, 0x8a6844][i], { material: plasticMat([0x2e7d6b, 0x394353, 0x8a6844][i], 0.4) });
      cyl(rodCorner, 0.035, 0.04, 0.34, off + 0.06, 0.2, 0, 0x6b4423, { rz: -lean, material: trimMat, seg: 12 });
      cyl(rodCorner, 0.055, 0.055, 0.045, off + 0.14, 0.52, 0.07, 0xc8ccd2, { rx: Math.PI / 2, material: metalMat(0xc8ccd2, 0.28), seg: 16 });
      for (let k = 1; k <= 4; k++) {
        torus(rodCorner, 0.035 - k * 0.005, 0.006, off + Math.sin(lean) * k * 0.52, k * 0.52, -0.12 * i * (k / 4), 0xc8ccd2, { material: metalMat(0xc8ccd2, 0.28), cast: false });
      }
    }
    // 登山杖一對
    for (const dx of [0.85, 1.02]) {
      tubeBetween(rodCorner, new THREE.Vector3(dx, 0.02, 0.3), new THREE.Vector3(dx + 0.34, 1.42, 0.12), 0.016, 0xc8553d, { material: texMat(rustTexture('#c8553d'), 0.45, 0.5) });
      tubeBetween(rodCorner, new THREE.Vector3(dx + 0.27, 1.14, 0.15), new THREE.Vector3(dx + 0.36, 1.5, 0.11), 0.026, 0x222831, { material: plasticMat(0x222831, 0.8) });
      torus(rodCorner, 0.09, 0.012, dx + 0.38, 1.38, 0.1, 0x394353, { ry: 0.6 });
      cyl(rodCorner, 0.055, 0.02, 0.07, dx + 0.02, 0.06, 0.29, 0x222831, { seg: 12 });
    }
    g.add(rodCorner);

    // 備胎靠東牆（單顆直立）
    const spare = new THREE.Group();
    spare.position.set(cx + 8.55, fy + 0.58, -5.9);
    spare.rotation.set(0.08, -Math.PI / 2, 0);
    torus(spare, 0.42, 0.17, 0, 0, 0, 0x222831, { material: texMat(fabricTexture('#222831', 'rgba(255,255,255,0.08)', [8, 3]), 0.98) });
    cyl(spare, 0.27, 0.27, 0.16, 0, 0, 0, 0xb08a57, { rx: Math.PI / 2, material: texMat(rustTexture('#b08a57'), 0.5, 0.55), seg: 24 });
    for (let b = 0; b < 5; b++) {
      const a = b * Math.PI * 2 / 5;
      cyl(spare, 0.032, 0.032, 0.2, Math.cos(a) * 0.16, Math.sin(a) * 0.16, 0, 0x394353, { rx: Math.PI / 2, material: darkSteelMat, seg: 10 });
    }
    g.add(spare);

    // 登山車停放架（貨架旁靠牆）：低矮地面輪槽架，兩條平行鋼軌＋短立柱，
    // 一眼是架子。舊版兩個大圓環像舊輪胎、車拿走後像殘留輪胎（Mo 實測），已移除。
    const standMat = texMat(rustTexture('#394353'), 0.52, 0.55);
    for (const dx of [-0.14, 0.14]) {
      box(g, 0.05, 0.05, 1.5, 212.75 + dx, fy + 0.025, 6.05, 0x394353, { material: standMat });
    }
    for (const dz of [-0.68, 0, 0.68]) {
      box(g, 0.38, 0.04, 0.07, 212.75, fy + 0.02, 6.05 + dz, 0x394353, { material: standMat });
    }
    // 前後輪定位短柱（只到輪軸下緣，不圍成圈）
    for (const dz of [-0.475, 0.475]) {
      for (const dx of [-0.14, 0.14]) {
        tubeBetween(g, new THREE.Vector3(212.75 + dx, fy + 0.04, 6.05 + dz),
          new THREE.Vector3(212.75 + dx, fy + 0.3, 6.05 + dz), 0.02, 0x394353, { material: standMat });
      }
      tubeBetween(g, new THREE.Vector3(212.61, fy + 0.3, 6.05 + dz),
        new THREE.Vector3(212.89, fy + 0.3, 6.05 + dz), 0.018, 0x394353, { material: standMat });
    }

    // 入庫器材在貨架上的模型＋標籤：全部由 JOURNEY_ITEMS 產生，
    // 新器材入庫後自動上架，不會跟車庫勾選表脫節。
    for (const item of JOURNEY_ITEMS) {
      if (item.id === 'bike') continue;
      const model = buildItemModel(item.id, item.color);
      model.position.copy(item.shelf);
      model.position.y += item.shelfYOffset;
      model.scale.multiplyScalar(item.shelfScale);
      model.rotation.y = item.shelf.x < cx ? Math.PI / 2 : -Math.PI / 2;
      g.add(model);
      this.shelfModels.set(item.id, model);
      const label = textSprite(`${item.icon} ${item.label}`, 0.36);
      label.position.set(item.shelf.x + (item.shelf.x < cx ? 0.95 : -0.95), item.shelf.y + 0.62, item.shelf.z);
      g.add(label);
      model.userData.label = label;
    }
    const bikeLabel = textSprite('🚲 登山單車', 0.36);
    bikeLabel.position.set(212.75, fy + 1.75, 6.05);
    g.add(bikeLabel);
    this.shelfModels.set('bike', new THREE.Group());
    this.shelfModels.get('bike')!.userData.label = bikeLabel;
    g.add(this.shelfModels.get('bike')!);
    this.group.add(g);
    this.garageGroup = g;
    return door;
  }


  private buildLoadedModels(): void {
    // 車頂架格位框線（固定範圍一眼看懂，器材只能放格內）
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xf2c14e, roughness: 0.6 });
    for (const item of JOURNEY_ITEMS) {
      const slot = LOAD_SLOTS[item.id];
      if (!slot || slot.zone !== 'roof') continue;
      const t = item.loadTransform;
      const c = clampLoadSlot(item.id, t.x, t.z);
      const frame = new THREE.Group();
      const w = (slot.hw + 0.05) * 2;
      const l = (slot.hl + 0.05) * 2;
      const mkBar = (bw: number, bl: number, ox: number, oz: number) => {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.022, bl), frameMat);
        bar.position.set(ox, 0, oz);
        frame.add(bar);
      };
      mkBar(w, 0.035, 0, -l / 2);
      mkBar(w, 0.035, 0, l / 2);
      mkBar(0.035, l, -w / 2, 0);
      mkBar(0.035, l, w / 2, 0);
      frame.position.set(c.x, ROOF_RACK_ZONE.floorY + 0.015, c.z);
      this.vanRoot.add(frame);
      this.roofFrames.push(frame);
    }
    for (const item of JOURNEY_ITEMS) {
      if (item.id === 'bike') continue;
      // 摺疊桌椅上車是收納包（一包一包），到營地置放才展開成桌椅。
      const model = item.id === 'chair'
        ? buildStorageBag('摺疊椅', 'CHAIR · 收納包', item.color, 0.78, 0.15)
        : item.id === 'table'
          ? buildStorageBag('露營桌椅', 'TABLE SET · 收納包', 0x7fb69e, 0.86, 0.17)
          : buildItemModel(item.id, item.color);
      const t = item.loadTransform;
      // 格位校正：超出車頂架/車廂收納範圍自動夾回範圍內，不懸空車外。
      const c = clampLoadSlot(item.id, t.x, t.z);
      model.position.set(c.x, t.y, c.z);
      model.rotation.set(t.rx ?? 0, t.ry, 0);
      model.scale.multiplyScalar(t.scale);
      model.visible = false;
      this.vanRoot.add(model);
      this.loadedModels.set(item.id, model);
      // 車頂器材自動綁繩捆住固定（Mo 2026-12-14）：兩條綁帶跨過
      // 器材兩端、兩腳扣在車頂架面上，行駛不晃不掉。
      const slot = LOAD_SLOTS[item.id];
      if (slot && slot.zone === 'roof') {
        const straps = this.buildRoofStraps(c.x, c.z, slot);
        straps.visible = false;
        this.vanRoot.add(straps);
        this.loadedStraps.set(item.id, straps);
      }
    }
  }

  /** 綁繩組：兩條 ∩ 形綁帶（深棕織帶＋橘色扣具＋腳鉤扣車頂架）。 */
  private buildRoofStraps(cx: number, cz: number, slot: LoadSlot): THREE.Group {
    const g = new THREE.Group();
    const strapMat = new THREE.MeshStandardMaterial({ color: 0x3a2c1c, roughness: 0.92 });
    const buckleMat = new THREE.MeshStandardMaterial({ color: 0xe8641c, roughness: 0.45, metalness: 0.25 });
    const floorY = ROOF_RACK_ZONE.floorY;
    const legX = slot.hw + 0.075;
    const topY = slot.topY + 0.012;
    for (const dz of [-slot.hl * 0.55, slot.hl * 0.55]) {
      // 頂帶：跨過器材上方
      const top = new THREE.Mesh(new THREE.BoxGeometry(legX * 2 + 0.03, 0.02, 0.06), strapMat);
      top.position.set(cx, topY, cz + dz);
      top.castShadow = true;
      g.add(top);
      for (const side of [-1, 1]) {
        // 側帶：從器材頂垂到車頂架面
        const legH = topY - floorY;
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.02, legH, 0.06), strapMat);
        leg.position.set(cx + side * legX, floorY + legH / 2, cz + dz);
        leg.castShadow = true;
        g.add(leg);
        // 腳鉤：扣在車頂架橫桿上（向外小勾＋金屬扣環）
        const hook = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.025, 0.07), buckleMat);
        hook.position.set(cx + side * (legX + 0.045), floorY + 0.02, cz + dz);
        g.add(hook);
      }
      // 扣具：頂帶中央橘色快拆扣
      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.045, 0.085), buckleMat);
      buckle.position.set(cx, topY + 0.018, cz + dz);
      buckle.castShadow = true;
      g.add(buckle);
    }
    return g;
  }

  /** 已上車器材格位資訊（驗證用）：位置、是否在範圍內、綁繩是否顯示。 */
  public loadedGearInfo(): { id: string; zone: string; x: number; y: number; z: number; hw: number; hl: number; inside: boolean; strapVisible: boolean; visible: boolean }[] {
    return JOURNEY_ITEMS.filter((i) => i.id !== 'bike').map((item) => {
      const slot = LOAD_SLOTS[item.id];
      const model = this.loadedModels.get(item.id);
      const pos = model ? model.position : item.loadTransform;
      const zone = slot?.zone ?? 'cabin';
      const zr = zone === 'roof' ? ROOF_RACK_ZONE : CABIN_STORAGE_ZONE;
      const inside = !slot || zone === 'rear' ||
        (pos.x - slot.hw >= zr.minX - 0.001 && pos.x + slot.hw <= zr.maxX + 0.001 &&
         pos.z - slot.hl >= zr.minZ - 0.001 && pos.z + slot.hl <= zr.maxZ + 0.001);
      return {
        id: item.id, zone,
        x: pos.x, y: pos.y, z: pos.z,
        hw: slot?.hw ?? 0, hl: slot?.hl ?? 0,
        inside,
        strapVisible: this.loadedStraps.get(item.id)?.visible ?? false,
        visible: model?.visible ?? false,
      };
    });
  }

  // ---------- 公路 ----------
  private buildHighway(): THREE.Group {
    const g = new THREE.Group();
    const fy = JOURNEY_FLOOR_Y;
    const len = HIGHWAY_START_Z - HIGHWAY_END_Z + 80;
    const midZ = (HIGHWAY_START_Z + HIGHWAY_END_Z) / 2;
    // 路面（canvas 標線重複）＋路肩＋兩側草地與海
    const roadCanvas = document.createElement('canvas');
    roadCanvas.width = 256;
    roadCanvas.height = 256;
    const rctx = roadCanvas.getContext('2d')!;
    rctx.fillStyle = '#4a4f57';
    rctx.fillRect(0, 0, 256, 256);
    rctx.fillStyle = '#f5f0dc';
    rctx.fillRect(8, 0, 7, 256);
    rctx.fillRect(241, 0, 7, 256);
    rctx.fillRect(124, 18, 8, 104);
    const roadTex = new THREE.CanvasTexture(roadCanvas);
    roadTex.wrapS = roadTex.wrapT = THREE.RepeatWrapping;
    // 公路本體從車道匯入點（z=-44）開始，不再直通車庫大門（Mo 2026-12-14）。
    const roadLen = -44 - (HIGHWAY_END_Z - 40);
    roadTex.repeat.set(1, roadLen / 12);
    roadTex.colorSpace = THREE.SRGBColorSpace;
    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(9.4, roadLen),
      new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.92 })
    );
    road.rotation.x = -Math.PI / 2;
    road.position.set(HIGHWAY_X, fy + 0.02, (-44 + HIGHWAY_END_Z - 40) / 2);
    road.receiveShadow = true;
    g.add(road);
    const grass = new THREE.Mesh(new THREE.PlaneGeometry(133, len), mat(0x77a86b, 1));
    grass.rotation.x = -Math.PI / 2;
    grass.position.set(HIGHWAY_X - 60.5, fy - 0.04, midZ); // 東緣 x212，不蓋沙灘浪線
    grass.receiveShadow = true;
    g.add(grass);
    // 東側沙灘＋海面（2026-12-21 Mo：家→全家右側海景不能是平面死水）：
    // 無貼圖 shader 泡沫／波紋——浪線 x≈226 洗岸泡沫帶隨時間推進、
    // 近岸碎浪、遠海細波紋明暗、濕沙帶漸層；光照／霧／夜間仍由
    // MeshStandardMaterial 處理，不加貼圖不增材質負擔。
    const shoreMat = (color: number, rough: number, kind: 'sand' | 'sea') => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: kind === 'sea' ? 0.08 : 0 });
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uShoreTime = this.shoreTime;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vShoreWorld;')
          .replace('#include <begin_vertex>',
            '#include <begin_vertex>\nvShoreWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
            varying vec3 vShoreWorld;
            uniform float uShoreTime;
            float shoreHash(vec2 p) {
              p = fract(p * vec2(123.34, 456.21));
              p += dot(p, p + 45.32);
              return fract(p.x * p.y);
            }
            float shoreNoise(vec2 p) {
              vec2 i = floor(p); vec2 f = fract(p);
              vec2 u = f * f * (3.0 - 2.0 * f);
              return mix(mix(shoreHash(i), shoreHash(i + vec2(1, 0)), u.x),
                         mix(shoreHash(i + vec2(0, 1)), shoreHash(i + vec2(1, 1)), u.x), u.y);
            }`)
          .replace('#include <color_fragment>', `#include <color_fragment>
            {
              float shoreDist = vShoreWorld.x - 226.0; // <0 沙灘、>0 海
              float n1 = shoreNoise(vec2(vShoreWorld.z * 0.34, shoreDist * 0.55 - uShoreTime * 0.16));
              float n2 = shoreNoise(vec2(vShoreWorld.z * 0.09 + 7.0, shoreDist * 0.22 - uShoreTime * 0.07));
              ${kind === 'sea' ? `
              // 近岸淺色帶→遠海深色
              diffuseColor.rgb = mix(vec3(0.16, 0.64, 0.58), diffuseColor.rgb,
                smoothstep(0.0, 26.0, shoreDist));
              // 細波紋明暗（多方向正弦，遠處淡出避免閃爍）
              float ripple =
                sin(vShoreWorld.z * 1.9 + vShoreWorld.x * 0.7 + uShoreTime * 1.5) * 0.5 +
                sin(vShoreWorld.z * 3.7 - vShoreWorld.x * 1.6 - uShoreTime * 1.1) * 0.3 +
                sin((vShoreWorld.z + vShoreWorld.x) * 6.3 + uShoreTime * 2.2) * 0.2;
              diffuseColor.rgb *= 1.0 + ripple * 0.12 * (1.0 - smoothstep(35.0, 95.0, shoreDist));
              // 洗岸泡沫：浪線附近週期推進，noise 打碎成蕾絲邊
              float swash = sin(shoreDist * 0.85 - uShoreTime * 0.85 + sin(vShoreWorld.z * 0.1) * 1.7 + n2 * 2.2);
              float wash = (1.0 - smoothstep(-1.5, 13.0, shoreDist)) * smoothstep(-0.2, 0.7, swash + n1 * 0.55);
              float crestPos = 3.4 + sin(uShoreTime * 0.72 + vShoreWorld.z * 0.07) * 1.4 + (n2 - 0.5) * 1.8;
              float crest = (1.0 - smoothstep(0.25, 1.7, abs(shoreDist - crestPos)))
                * smoothstep(0.38, 0.72, n1 + n2 * 0.35);
              float breakerLine = 1.0 - smoothstep(0.7, 2.6, abs(shoreDist - 9.0 - sin(vShoreWorld.z * 0.05 + uShoreTime * 0.35) * 1.8));
              float breaker = breakerLine * smoothstep(0.55, 0.9, n2 + n1 * 0.28) * 0.75;
              float foam = clamp(wash * 0.75 + crest * 0.9 + breaker, 0.0, 1.0);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.97, 0.96, 0.91), foam * 0.92);
              ` : `
              // 濕沙帶：靠浪線漸深，浪花洗上沙面留泡沫蕾絲
              float wet = smoothstep(-7.5, -0.5, shoreDist);
              diffuseColor.rgb *= 1.0 - wet * 0.3;
              float swash = sin(shoreDist * 0.85 - uShoreTime * 0.85 + sin(vShoreWorld.z * 0.1) * 1.7 + n2 * 2.2);
              float lace = smoothstep(-2.6, -0.2, shoreDist) * smoothstep(0.25, 0.9, swash + n1 * 0.55);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.97, 0.95, 0.9), lace * 0.55);
              // 乾沙細紋明暗，避免整片純色
              diffuseColor.rgb *= 1.0 + (n1 - 0.5) * 0.05;
              `}
            }`);
      };
      m.customProgramCacheKey = () => `highway-shore-${kind}`;
      return m;
    };
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(16, len), shoreMat(0xf6e3b4, 1, 'sand'));
    sand.rotation.x = -Math.PI / 2;
    sand.position.set(HIGHWAY_X + 13.5, fy - 0.02, midZ);
    sand.receiveShadow = true;
    g.add(sand);
    const sea = new THREE.Mesh(
      new THREE.PlaneGeometry(120, len),
      shoreMat(0x0e7d9b, 0.3, 'sea')
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(HIGHWAY_X + 80, fy - 0.35, midZ);
    g.add(sea);
    g.add(this.coastalCamp.group);
    // 護欄（便利商店出入口留缺口，車才開得進停車區；東側另留
    // 家門口車道匯入缺口，護欄從匯入點之後才開始）
    for (const side of [-1, 1]) {
      const gaps = HIGHWAY_STORES.filter((st) => st.side === side)
        .map((st) => [st.z - 17, st.z + 17] as const);
      // 斜對面後方智慧停車場閘門缺口（全家東側、7-Eleven 西側，
      // 閘門在店門後方 28m）：護欄只開入口車道寬，與停車場座標同步。
      for (const lot of PAID_PARKING_LOTS) {
        if (lot.id === 'familymart' && side > 0) gaps.push([lot.gate.z - 11, lot.gate.z + 11]);
        if (lot.id === 'seven' && side < 0) gaps.push([lot.gate.z - 11, lot.gate.z + 11]);
      }
      if (side > 0) gaps.push([COASTAL_CAMP.entrance.z - 10, COASTAL_CAMP.entrance.z + 10]);
      gaps.sort((a, b) => b[0] - a[0]);
      if (side > 0) gaps.unshift([-72, -44]);
      let cursor = -44;
      const railSeg = (zTop: number, zBot: number) => {
        if (zTop - zBot < 1) return;
        box(g, 0.14, 0.34, zTop - zBot, HIGHWAY_X + side * 5.1, fy + 0.62, (zTop + zBot) / 2, 0xc8ccd2, { rough: 0.4 });
      };
      for (const [gBot, gTop] of gaps) { railSeg(cursor, gTop); cursor = gBot; }
      // 南端西側護欄在聯絡小路大彎前結束（車要西彎進小路），東側延到彎道後
      railSeg(cursor, side < 0 ? -1472 : -1502);
    }
    // 細緻樹木（樹幹／分枝／多團樹冠 instanced）西側山坡＋東側零星
    const treeCount = 130;
    const treePts: DetailedTreePoint[] = [];
    let seed = 7;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < treeCount; i++) {
      const west = i % 4 !== 0;
      let tx = HIGHWAY_X + (west ? -9 - rand() * 26 : 8.5 + rand() * 4);
      let tz = HIGHWAY_START_Z - rand() * (len - 40);
      if (!west && tz > -88) tz = -92 - (i % 12) * 4;
      if (getConnectorProgress(tx, tz).dist < 9) tx = HIGHWAY_X - 36;
      if (tx > 176 && tx < 204 && tz > -33 && tz < -6) tx -= 28;
      for (const lot of PAID_PARKING_LOTS) {
        if ((lot.id === 'familymart' || lot.id === 'seven') &&
            tx > lot.bounds.minX - 10 && tx < lot.bounds.maxX + 4 &&
            tz > lot.bounds.minZ - 4 && tz < lot.bounds.maxZ + 4) {
          tx += lot.id === 'familymart' ? 22 : -28;
        }
      }
      for (const st of HIGHWAY_STORES) {
        if (Math.abs(tz - st.z) < 20 && Math.sign(tx - HIGHWAY_X) === st.side && Math.abs(tx - HIGHWAY_X) < 30) {
          tx = HIGHWAY_X + st.side * 34;
        }
      }
      const s = 0.85 + rand() * 0.9;
      treePts.push({ x: tx, y: fy, z: tz, s, rot: rand() * Math.PI });
    }
    g.add(buildDetailedTrees(treePts));
    const dummy = new THREE.Object3D();
    // 路燈（instanced 桿＋燈頭）；停車區內的路燈移出淨空（2026-12-14
    // Mo 截圖：機器人咖啡停車時路燈桿穿過車身）。
    const lampCount = 30;
    const poleIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.09, 4.6, 8), mat(0x5b6b7a), lampCount);
    const headIM = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.85, 0.14, 0.3),
      new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffdf9e, emissiveIntensity: 0.8 }),
      lampCount
    );
    for (let i = 0; i < lampCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      let lz = HIGHWAY_START_Z - 30 - i * 50;
      if (lz < -1440) lz += 70; // 南端大彎淨空
      for (const st of HIGHWAY_STORES) {
        if (st.side === side && Math.abs(lz - st.z) < 21) {
          lz = st.z + (lz < st.z ? -26 : 26);
        }
        // 收費停車場閘門口不立路燈桿擋車
        for (const lot of PAID_PARKING_LOTS) {
          if (lot.id === 'familymart' && side > 0 && Math.abs(lz - lot.gate.z) < 8) lz = lot.gate.z + (lz < lot.gate.z ? -12 : 12);
          if (lot.id === 'seven' && side < 0 && Math.abs(lz - lot.gate.z) < 8) lz = lot.gate.z + (lz < lot.gate.z ? -12 : 12);
        }
      }
      dummy.scale.setScalar(1);
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(HIGHWAY_X + side * 5.6, fy + 2.3, lz);
      dummy.updateMatrix();
      poleIM.setMatrixAt(i, dummy.matrix);
      dummy.position.set(HIGHWAY_X + side * 5.25, fy + 4.62, lz);
      dummy.updateMatrix();
      headIM.setMatrixAt(i, dummy.matrix);
    }
    g.add(poleIM, headIM);
    // 路牌：距離遞減
    const signStops: [string | null, number][] = [
      ['5.0 km', -120], [null, -330], ['3.6 km', -560], [null, -700],
      ['咖啡・充電', -980], ['1.2 km', -1180], ['前方 300 m', -1360],
    ];
    const fixedSigns: Record<number, string> = { [-330]: '海岸隧道', [-700]: '跨海大橋', [-980]: '休息站' };
    const fixedSubs: Record<number, string> = { [-330]: '前方 300 m', [-700]: '前方 200 m' };
    for (const [sub, z] of signStops) {
      if (fixedSigns[z]) {
        const sign = signBoard(fixedSigns[z], fixedSubs[z] ?? sub ?? '');
        sign.position.set(HIGHWAY_X + 7.6, fy + 3.1, z);
        sign.rotation.y = -0.12;
        g.add(sign);
        continue;
      }
      for (const dest of JOURNEY_DESTINATIONS) {
        const sign = signBoard(z === -1360 ? dest.name : dest.shortName, sub ?? '');
        sign.position.set(HIGHWAY_X + 7.6, fy + 3.1, z);
        sign.rotation.y = -0.12;
        sign.visible = dest.id === this.destination;
        const arr = this.destSigns.get(dest.id) ?? [];
        arr.push(sign);
        this.destSigns.set(dest.id, arr);
        g.add(sign);
      }
    }
    // 隧道（z -430..-530）
    const tunnel = new THREE.Group();
    for (let i = 0; i < 6; i++) {
      const tz = -438 - i * 17;
      box(tunnel, 1.1, 6.4, 16.4, HIGHWAY_X - 5.9, fy + 3.2, tz, 0x6b7280);
      box(tunnel, 1.1, 6.4, 16.4, HIGHWAY_X + 5.9, fy + 3.2, tz, 0x6b7280);
      box(tunnel, 13, 1.2, 16.4, HIGHWAY_X, fy + 6.7, tz, 0x596270);
      const strip = box(tunnel, 0.5, 0.1, 13, HIGHWAY_X, fy + 6.05, tz, 0xfff3d6, { emissive: 0xffe9b8 });
      strip.castShadow = false;
    }
    const tSign = signBoard('海岸隧道', '請開大燈', 5.4, 1.7);
    tSign.position.set(HIGHWAY_X, fy + 8.1, -428);
    tunnel.add(tSign);
    const tLight = new THREE.PointLight(0xffe9b8, 20, 42, 1.4);
    tLight.position.set(HIGHWAY_X, fy + 5.6, -480);
    tunnel.add(tLight);
    g.add(tunnel);
    // 橋（z -770..-880）：橋塔、拉索、橋下海水
    const bridge = new THREE.Group();
    for (const bz of [-790, -860]) {
      box(bridge, 0.8, 13, 0.8, HIGHWAY_X - 5.6, fy + 6.5, bz, 0xe8e2d4);
      box(bridge, 0.8, 13, 0.8, HIGHWAY_X + 5.6, fy + 6.5, bz, 0xe8e2d4);
      box(bridge, 12, 0.8, 0.8, HIGHWAY_X, fy + 12.6, bz, 0xe8e2d4);
      for (let i = 0; i < 5; i++) {
        for (const side of [-1, 1]) {
          const cable = cyl(bridge, 0.035, 0.035, 15.5, HIGHWAY_X + side * 5.6, fy + 7.4, bz + (i - 2) * 7.5, 0xf5f0dc, { rx: 0.98 });
          cable.castShadow = false;
        }
      }
    }
    const bSign = signBoard('跨海大橋', '海風徐徐', 5.4, 1.7);
    bSign.position.set(HIGHWAY_X + 7.6, fy + 3.1, -745);
    bridge.add(bSign);
    g.add(bridge);
    // 便利商店（2026-12-13 Mo）：西側全家（z -640）、東側休息站 7-Eleven（z -1080），
    // 都可開進停車區暫停、下車進店買東西。招牌程式繪製色帶＋文字，不用商標圖檔。
    this.buildHomeDriveway(g);
    this.buildHomeParking(g);
    for (const store of HIGHWAY_STORES) this.buildStore(g, store);
    // 休息站充電樁（7-Eleven 南側牆邊）：原本在店門前步道上，
    // 從南側停車格走去店門會被擋住卡住（2026-12-16 Mo），移到南牆外。
    for (let i = 0; i < 3; i++) {
      const px = HIGHWAY_X + 14.5 + i * 2.6;
      box(g, 0.7, 1.5, 0.55, px, fy + 0.75, -1089.1, 0x2e7d6b);
      box(g, 0.5, 0.55, 0.06, px, fy + 1.05, -1089.42, 0x9fd8f2, { emissive: 0x5fb6dd });
      box(g, 0.08, 0.7, 0.08, px + 0.42, fy + 0.8, -1089.1, 0x222831, { cast: false }); // 充電槍
    }
    // 抵達門牌
    for (const dest of JOURNEY_DESTINATIONS) {
      const gate = signBoard(dest.name, dest.gateSub, 7.2, 2.2);
      gate.position.set(HIGHWAY_X, fy + 5.4, HIGHWAY_END_Z + 26);
      gate.visible = dest.id === this.destination;
      const arr = this.destSigns.get(dest.id) ?? [];
      arr.push(gate);
      this.destSigns.set(dest.id, arr);
      g.add(gate);
    }
    box(g, 0.5, 5.6, 0.5, HIGHWAY_X - 5.6, fy + 2.8, HIGHWAY_END_Z + 26, 0x8a6844);
    box(g, 0.5, 5.6, 0.5, HIGHWAY_X + 5.6, fy + 2.8, HIGHWAY_END_Z + 26, 0x8a6844);
    this.group.add(g);
    return g;
  }


  /**
   * 營地聯絡小路（2026-12-14 Mo）：公路南端收窄西彎、x≈140 走廊北上、
   * 西彎匯入原海岸路東端。看得見的連續路面＋邊線＋中心虛線、護欄
   * （南段）/木欄（北段與匯入段）、路標（營地方向距離/回家商店）、
   * 松樹與路燈；地面路堤不懸空，高度與 terrain 高度函數一致。
   * 常駐顯示：從營地回望看得到這條路接進海岸路。
   */
  private buildConnectorRoad(): THREE.Group {
    const g = new THREE.Group();
    const L = CONNECTOR_LENGTH;
    // 取樣弧長：彎道密、直線疏
    const arcs: number[] = [];
    for (let a = 0; a < L;) {
      arcs.push(a);
      a += a < CONNECTOR_SOUTH_ARC[1] + 30 || a > CONNECTOR_MERGE_ARC - 40 ? 5 : 12;
    }
    arcs.push(L);
    const sampleAt = (arc: number) => {
      const p = getConnectorPointAtArc(arc);
      return { ...p, y: connectorHeightAtArc(arc), nx: -p.dz, nz: p.dx };
    };
    type Cross = { off: number; dy: number };
    const ribbon = (
      arcFrom: number, arcTo: number, cross: Cross[], color: number,
      opts: { rough?: number; doubleSide?: boolean; taperEnd?: boolean } = {}
    ): void => {
      const list = arcs.filter((a) => a >= arcFrom - 0.01 && a <= arcTo + 0.01);
      if (list.length < 2) return;
      const pos: number[] = [];
      const idx: number[] = [];
      list.forEach((arc, i) => {
        const c = sampleAt(arc);
        // 匯入海岸路前路堤收窄，不壓沙灘/海岸路
        const taper = opts.taperEnd
          ? 0.38 + 0.62 * Math.min(1, Math.max(0, (L - arc) / 70))
          : 1;
        for (const cr of cross) {
          const off = cr.off * taper;
          pos.push(c.x + c.nx * off, c.y + cr.dy, c.z + c.nz * off);
        }
        if (i > 0) {
          const a0 = (i - 1) * cross.length;
          for (let k = 0; k < cross.length - 1; k++) {
            idx.push(a0 + k, a0 + k + 1, a0 + cross.length + k, a0 + k + 1, a0 + cross.length + k + 1, a0 + cross.length + k);
          }
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const material = mat(color, opts.rough ?? 0.94);
      if (opts.doubleSide) material.side = THREE.DoubleSide;
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      g.add(mesh);
    };
    // 路堤草地（兩側緩坡，地面不懸空）
    ribbon(0, L, [
      { off: -24, dy: -0.62 }, { off: -13, dy: -0.24 }, { off: -5.2, dy: -0.06 },
      { off: 5.2, dy: -0.06 }, { off: 13, dy: -0.24 }, { off: 24, dy: -0.62 },
    ], 0x77a86b, { rough: 1, taperEnd: true });
    // 路肩碎石＋瀝青路面（公路 9.4m 收窄成小路 7.2m）
    ribbon(0, L, [{ off: -4.25, dy: 0.008 }, { off: -3.6, dy: 0.012 }], 0x9a8a72, { rough: 1 });
    ribbon(0, L, [{ off: 3.6, dy: 0.012 }, { off: 4.25, dy: 0.008 }], 0x9a8a72, { rough: 1 });
    ribbon(0, L, [{ off: -3.6, dy: 0.015 }, { off: 3.6, dy: 0.015 }], 0x4d525a, { rough: 0.92 });
    // 白邊線
    ribbon(38, L - 6, [{ off: -3.3, dy: 0.035 }, { off: -3.14, dy: 0.035 }], 0xf5f0dc, { rough: 0.7 });
    ribbon(38, L - 6, [{ off: 3.14, dy: 0.035 }, { off: 3.3, dy: 0.035 }], 0xf5f0dc, { rough: 0.7 });
    // 中央黃虛線
    {
      const pos: number[] = [];
      const idx: number[] = [];
      let vi = 0;
      for (let a = 56; a < L - 16; a += 8) {
        for (const aa of [a, a + 3]) {
          const c = sampleAt(aa);
          pos.push(c.x + c.nx * -0.09, c.y + 0.04, c.z + c.nz * -0.09);
          pos.push(c.x + c.nx * 0.09, c.y + 0.04, c.z + c.nz * 0.09);
        }
        idx.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
        vi += 4;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat(0xf2c14e, 0.7));
      mesh.receiveShadow = true;
      g.add(mesh);
    }
    // 護欄（南段金屬）＋木欄（北段/匯入段）：offset+ 為去程右側
    const railEndPlus = L - 12; // 西/北側：匯入點前結束
    const railEndMinus = L - 48; // 東/南側：提前結束，不切海岸路
    for (const side of [1, -1] as const) {
      const end = side > 0 ? railEndPlus : railEndMinus;
      const off = side * CONNECTOR_RAIL_OFFSET;
      ribbon(40, Math.min(215, end), [{ off, dy: 0.52 }, { off, dy: 0.84 }], 0xc8ccd2, { rough: 0.4, doubleSide: true });
      if (end > 215) {
        ribbon(215, end, [{ off, dy: 0.62 }, { off, dy: 0.78 }], 0x8a6844, { rough: 0.85, doubleSide: true });
        ribbon(215, end, [{ off, dy: 0.3 }, { off, dy: 0.42 }], 0x9a7850, { rough: 0.85, doubleSide: true });
      }
    }
    // 欄柱＋反光片（instanced）
    const postPts: { x: number; y: number; z: number }[] = [];
    for (let a = 46; a < railEndPlus; a += 12) {
      const c = sampleAt(a);
      postPts.push({ x: c.x + c.nx * CONNECTOR_RAIL_OFFSET, y: c.y, z: c.z + c.nz * CONNECTOR_RAIL_OFFSET });
      if (a < railEndMinus) {
        postPts.push({ x: c.x - c.nx * CONNECTOR_RAIL_OFFSET, y: c.y, z: c.z - c.nz * CONNECTOR_RAIL_OFFSET });
      }
    }
    const dummy = new THREE.Object3D();
    const postIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.11, 0.9, 7), mat(0x6b4f30, 0.9), postPts.length);
    const reflIM = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.16, 0.1, 0.05),
      new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xff9500, emissiveIntensity: 0.9 }),
      postPts.length
    );
    postPts.forEach((pt, i) => {
      dummy.position.set(pt.x, pt.y + 0.45, pt.z);
      dummy.scale.setScalar(1);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      postIM.setMatrixAt(i, dummy.matrix);
      dummy.position.y = pt.y + 0.92;
      dummy.updateMatrix();
      reflIM.setMatrixAt(i, dummy.matrix);
    });
    postIM.castShadow = true;
    g.add(postIM, reflIM);
    // 松樹（兩側錯落，不長在路面/海岸路/公路上）
    const treePts: { x: number; z: number; s: number }[] = [];
    let seed = 31;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let a = 90; a < L - 26; a += 30) {
      for (const side of [1, -1] as const) {
        if (rand() < 0.22) continue;
        const c = sampleAt(a + rand() * 14);
        const off = side * (9 + rand() * 8);
        const tx = c.x + c.nx * off;
        const tz = c.z + c.nz * off;
        if (Math.abs(tx - HIGHWAY_X) < 11 && tz < -1380) continue;
        if (tx < 132 && Math.abs(tz - getRoadCenterZ(tx)) < 8.5) continue;
        if (tz > 7) continue; // 不長到沙灘上
        treePts.push({ x: tx, z: tz, s: 0.9 + rand() * 0.9 });
        if (tz > -175) this.connectorTreeObstacles.push({ x: tx, z: tz });
      }
    }
    g.add(buildDetailedTrees(treePts.map((pt) => ({
      x: pt.x, y: getTerrainHeight(pt.x, pt.z), z: pt.z, s: pt.s, rot: rand() * Math.PI,
    }))));
    // 路燈（交錯兩側）
    const lampPts: { x: number; y: number; z: number; nx: number; nz: number }[] = [];
    for (let a = 150, i = 0; a < L - 90; a += 115, i++) {
      const c = sampleAt(a);
      const side = i % 2 === 0 ? 1 : -1;
      lampPts.push({
        x: c.x + c.nx * side * 5.4, y: c.y, z: c.z + c.nz * side * 5.4,
        nx: -c.nx * side, nz: -c.nz * side,
      });
    }
    const poleIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.09, 4.6, 8), mat(0x5b6b7a), lampPts.length);
    const headIM = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.85, 0.14, 0.3),
      new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffdf9e, emissiveIntensity: 0.8 }),
      lampPts.length
    );
    lampPts.forEach((pt, i) => {
      dummy.scale.setScalar(1);
      dummy.rotation.set(0, Math.atan2(pt.nx, pt.nz), 0);
      dummy.position.set(pt.x, pt.y + 2.3, pt.z);
      dummy.updateMatrix();
      poleIM.setMatrixAt(i, dummy.matrix);
      dummy.position.set(pt.x + pt.nx * 0.35, pt.y + 4.62, pt.z + pt.nz * 0.35);
      dummy.updateMatrix();
      headIM.setMatrixAt(i, dummy.matrix);
    });
    g.add(poleIM, headIM);
    // 公路直行到底的緩衝擋牆（小路在此西彎，不要直衝出路外）
    const fy = JOURNEY_FLOOR_Y;
    box(g, 10.4, 0.95, 0.45, HIGHWAY_X, fy + 0.62, -1518, 0xf2c14e, { rough: 0.6 });
    for (let i = 0; i < 5; i++) {
      const stripe = box(g, 0.55, 1.15, 0.5, HIGHWAY_X - 4 + i * 2, fy + 0.62, -1518, 0x222831, { rough: 0.6 });
      stripe.rotation.z = 0.6;
    }
    const endSign = signBoard('營地小路', '前方西彎慢行', 5.2, 1.7);
    endSign.position.set(HIGHWAY_X + 8.2, fy + 3.0, -1456);
    g.add(endSign);
    this.connectorSignPosts.push({ x: HIGHWAY_X + 8.2, z: -1456 });
    // 去程路標：營地方向＋距離（依目的地換字，同公路路牌機制）
    const outboundSign = (arc: number, sub: string, full: boolean) => {
      const c = sampleAt(arc);
      const sx = c.x + c.nx * 6.6;
      const sz = c.z + c.nz * 6.6;
      for (const dest of JOURNEY_DESTINATIONS) {
        const sign = signBoard(full ? dest.name : dest.shortName, sub, 5.0, 1.65);
        sign.position.set(sx, c.y + 2.7, sz);
        sign.rotation.y = Math.atan2(-c.dx, -c.dz);
        sign.visible = dest.id === this.destination;
        const arr = this.destSigns.get(dest.id) ?? [];
        arr.push(sign);
        this.destSigns.set(dest.id, arr);
        g.add(sign);
      }
      this.connectorSignPosts.push({ x: sx, z: sz });
    };
    outboundSign(235, '聯絡小路 1.4 km', true);
    outboundSign(660, '1.0 km', false);
    outboundSign(1160, '0.5 km', false);
    outboundSign(L - 155, '匯入海岸路', false);
    // 回程路標：海岸公路＋商店停靠＋距離
    const returnSign = (arc: number, text: string, sub: string) => {
      const c = sampleAt(arc);
      const sx = c.x - c.nx * 6.6;
      const sz = c.z - c.nz * 6.6;
      const sign = signBoard(text, sub, 5.0, 1.65);
      sign.position.set(sx, c.y + 2.7, sz);
      sign.rotation.y = Math.atan2(c.dx, c.dz);
      g.add(sign);
      this.connectorSignPosts.push({ x: sx, z: sz });
    };
    returnSign(235, '海岸公路', '全家・7-Eleven・咖啡');
    returnSign(900, '海岸公路', '0.8 km');
    returnSign(1420, '海岸公路', '0.3 km');
    // 海岸路東端回家入口牌（營地回望看得到小路從這裡接進來）
    const homeSign = signBoard('回家小路', '海岸公路・商店停靠', 5.2, 1.7);
    homeSign.position.set(93, getTerrainHeight(93, -12.5) + 2.7, -12.5);
    homeSign.rotation.y = -Math.PI / 2;
    g.add(homeSign);
    this.connectorSignPosts.push({ x: 93, z: -12.5 });
    // 海岸路落石與警告牌已移除（2026-12-14 Mo：移除大岩石），海岸路全線暢通。
    const campSign = signBoard('金黃沙灘營地', '沿海岸路西行', 5.2, 1.7);
    campSign.position.set(101, getTerrainHeight(101, 3.5) + 2.7, 3.5);
    campSign.rotation.y = Math.PI / 2;
    g.add(campSign);
    this.connectorSignPosts.push({ x: 101, z: 3.5 });
    return g;
  }

  /** 家門口彎曲車道：瀝青帶＋邊線＋門柱＋植栽，公路不直通大門。 */
  private buildHomeDriveway(parent: THREE.Group): void {
    const fy = JOURNEY_FLOOR_Y;
    const curve = homeDrivewayCurve(7);
    const ribbon = (halfW: number, y: number, color: number, offset = 0) => {
      const pos: number[] = [];
      const idx: number[] = [];
      curve.forEach((pt, i) => {
        const prev = curve[Math.max(0, i - 1)], next = curve[Math.min(curve.length - 1, i + 1)];
        let dx = next.x - prev.x, dz = next.z - prev.z;
        const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
        const nx = -dz, nz = dx;
        pos.push(pt.x + nx * (offset - halfW), y, pt.z + nz * (offset - halfW));
        pos.push(pt.x + nx * (offset + halfW), y, pt.z + nz * (offset + halfW));
        if (i > 0) {
          const a = (i - 1) * 2;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat(color, 0.94));
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    ribbon(3.25, fy + 0.035, 0x565d66);
    ribbon(0.09, fy + 0.055, 0xf5f0dc, -3.0);
    ribbon(0.09, fy + 0.055, 0xf5f0dc, 3.0);
    // 門柱＋小招牌（車庫門外兩側，不擋車道）
    for (const gx of [202.2, 209.8]) {
      box(parent, 0.55, 1.7, 0.55, gx, fy + 0.85, -10.5, 0xd8cfbc);
      sphere(parent, 0.34, gx, fy + 1.95, -10.5, 0x3e7d4e);
    }
    parkingPlaque(parent, '🏠 MAZYLAB', 1.5, 0.34, 210.12, fy + 1.15, -10.5, Math.PI / 2, 'rgba(20,60,44,0.96)');
    // 車道外側植栽（東側彎道外緣）
    for (const [hx, hz] of [[222.5, -18], [223.5, -27], [221.5, -37], [217.5, -47]] as const) {
      cyl(parent, 0.36, 0.3, 0.55, hx, fy + 0.28, hz, 0xc8553d);
      sphere(parent, 0.62, hx, fy + 0.95, hz, 0x3e7d4e);
      sphere(parent, 0.44, hx + 0.3, fy + 1.3, hz + 0.25, 0x4c9455);
    }
  }


  /** 家車庫前停車場（2026-12-17 Mo 擴充）：往後（南）與西擴大，
   *  五格 7.5m 深 × 3.8m 寬，通道寬 14m 有迴轉半徑，閘門開口 5.6m；
   *  車靠近閘門自動抬桿進場，出場繳費後才放行（main 鎖閘門），
   *  點車格自動停車（main 註冊 home-1..5）。 */
  private buildHomeParking(parent: THREE.Group): void {
    const fy = JOURNEY_FLOOR_Y;
    const g = new THREE.Group();
    parent.add(g);
    // 瀝青坪面 x178..202.4、z-30.6..-8.2，與車道齊平，格線只高 1.5cm
    const apron = box(g, 24.8, 0.12, 22.8, 190.2, fy - 0.04, -19.4, 0x565d66, { rough: 0.95 });
    apron.castShadow = false;
    // 通道方向箭頭（進場往西、出場往東）與迴轉區標線
    for (const [ax, az, ry] of [[196, -19.4, Math.PI / 2], [196, -12.5, -Math.PI / 2], [196, -26.5, -Math.PI / 2]] as const) {
      const arrow = box(g, 0.5, 0.03, 2.4, ax, fy + 0.035, az, 0xf5f0dc, { cast: false });
      arrow.rotation.y = ry;
      const head = box(g, 1.3, 0.03, 0.5, ax + (ry > 0 ? -1.3 : 1.3), fy + 0.035, az, 0xf5f0dc, { cast: false });
      head.rotation.y = ry;
    }
    // 五格：格深 x180.7..188.2、格寬 3.8，編號牌在格尾
    HOME_PARK_STALL_Z.forEach((zc, i) => {
      for (const dz of [-1.9, 1.9])
        box(g, 7.5, 0.03, 0.18, HOME_PARK_STALL_X, fy + 0.035, zc + dz, 0xf5f0dc, { cast: false });
      box(g, 0.18, 0.03, 3.8, 180.7, fy + 0.035, zc, 0xf5f0dc, { cast: false });
      box(g, 0.18, 0.03, 3.8, 188.2, fy + 0.035, zc, 0xf5f0dc, { cast: false });
      parkingGroundMark(g, `${i + 1}`, 1.25, 0.62, 186.7, fy + 0.06, zc, Math.PI / 2, 'rgba(20,60,120,0.96)');
      box(g, 0.22, 0.16, 1.9, 181.5, fy + 0.08, zc, 0xf2c14e, { cast: false });
    });
    // 5 號格已有車（真實模型，車頭朝西）
    this.buildParkedCar(g, HOME_PARK_STALL_X, HOME_PARK_STALL_Z[4], 1, 0x7fb69e, false);
    // 圍籬：西／北／南整段，東側留閘門開口 z-22.2..-16.6（5.6m 寬）
    const fence = (x: number, z: number, w: number, d: number) => {
      box(g, w, 0.08, d, x, fy + 1.02, z, 0x8a949e, { rough: 0.4 });
      box(g, w, 0.08, d, x, fy + 0.55, z, 0x8a949e, { rough: 0.4 });
      const n = Math.max(2, Math.round(Math.max(w, d) / 2.2));
      for (let i = 0; i <= n; i++) {
        const t = i / n - 0.5;
        cyl(g, 0.045, 0.045, 1.1, x + (w > d ? t * w : 0), fy + 0.55, z + (d >= w ? t * d : 0), 0x6b7682, { rough: 0.35 });
      }
    };
    fence(178, -19.4, 0.1, 22.4);
    fence(190.2, -8.2, 24.4, 0.1);
    fence(190.2, -30.6, 24.4, 0.1);
    // 東側圍籬北／南兩段完整封閉，只留閘門開口 z-22.2..-16.6
    // （5.6m）。舊版南段整段移除使開口變 15.8m，16 段欄杆只跨
    // 一半（Mo 2026-12-21 再指少一半）；進出路線對正閘門軸線
    // z=-19.4 直行穿口，車身寬約 2.2m，兩側各有 1.7m 淨空。
    fence(202.4, -12.4, 0.1, 8.4);
    fence(202.4, -26.4, 0.1, 8.4);
    // 停車場進出車道（Mo 2026-12-21）：閘門東行後彎向南，
    // 正式連接海岸公路去程車道（x=208.35、公路 z=-44 起），
    // 不再出場就壓草皮。瀝青帶寬 6.5m、雙邊線、中央虛線，
    // 與家門口彎曲車道在東側交會成路口，靠右進出。
    {
      const lanePts: [number, number][] = [
        [200.5, -19.4], [205, -19.4], [208.2, -20.2], [210, -23.5],
        [210.2, -29], [209.6, -36], [208.8, -44], [208.35, -54],
      ];
      const ribbon = (halfW: number, y: number, color: number, offset = 0) => {
        const pos: number[] = []; const idx: number[] = [];
        lanePts.forEach(([px, pz], i) => {
          const [qx, qz] = lanePts[Math.max(0, i - 1)];
          const [rx, rz] = lanePts[Math.min(lanePts.length - 1, i + 1)];
          let dx = rx - qx, dz = rz - qz;
          const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
          const nx = -dz, nz = dx;
          pos.push(px + nx * (offset - halfW), y, pz + nz * (offset - halfW));
          pos.push(px + nx * (offset + halfW), y, pz + nz * (offset + halfW));
          if (i > 0) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setIndex(idx); geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, mat(color, 0.94));
        mesh.receiveShadow = true; g.add(mesh);
      };
      ribbon(3.25, fy + 0.03, 0x565d66);
      ribbon(0.09, fy + 0.05, 0xf5f0dc, -3.0);
      ribbon(0.09, fy + 0.05, 0xf5f0dc, 3.0);
      // 中央虛線（進出分向）與進場／出場地面字
      for (let i = 1; i < lanePts.length - 1; i++) {
        const [px, pz] = lanePts[i]; const [qx, qz] = lanePts[i + 1];
        const dash = box(g, 0.16, 0.03, 1.6, (px + qx) / 2, fy + 0.05, (pz + qz) / 2, 0xf2c14e, { cast: false });
        dash.rotation.y = Math.atan2(qx - px, qz - pz);
      }
      parkingGroundMark(g, '進場 ↓', 2.2, 0.8, 206.5, fy + 0.06, -17.6, Math.PI / 2, 'rgba(20,60,120,0.96)');
      parkingGroundMark(g, '出場 ↑', 2.2, 0.8, 206.5, fy + 0.06, -21.2, Math.PI / 2, 'rgba(20,60,120,0.96)');
    }
    // 收費閘門：機器在開口北側、欄杆完整跨開口往上抬（2026-12-20 Mo：少了一半）
    roundedBox(g, 0.55, 1.15, 0.45, 200.2, fy + 0.58, -14.2, 0xf2c14e, { radius: 0.06 });
    box(g, 0.4, 0.3, 0.05, 200.2, fy + 0.88, -13.96, 0x222831, { cast: false });
    sphere(g, 0.07, 200.2, fy + 1.28, -14.2, 0xff5a4e, { cast: false });
    const arm = new THREE.Group();
    arm.position.set(200.2, fy + 1.02, -14.2);
    g.add(arm);
    // 完整跨過閘門開口（Mo 2026-12-20：欄杆少了一半、再指少一段）：機箱在
    // 開口北側 z=-14.2，舊 7 段只到 z≈-17.9、剛進開口就斷掉；
    // 14 段桿尖 z≈-21.5 仍未抵開口南端 z=-22.2，看起來少一段；
    // 16 段紅白桿到 z≈-22.5，完整橫跨開口 z-22.2..-16.6 全寬，
    // 開啟時整支往上抬（見 update 的 rotation.x）。
    for (let i = 0; i < 16; i++)
      box(arm, 0.09, 0.16, 0.52, 0, 0, -0.3 - i * 0.52, i % 2 ? 0xffffff : 0xe1251b, { cast: false });
    this.homeGateArm = arm;
    // 閘門牌雙立柱立在開口北側圍籬邊並北移（2026-12-19 Mo 卡
    // 起落架旁）：牌面 z-13.1..-9.9，離開出場南轉掃掠路徑，
    // 不浮在車道上也不侵入開口；繳費機同步北移至 z=-12.6。
    parkingPoleSign(g, ['🅿 收費停車場', '出場請先繳費 NT$30／次'], 'rgba(20,60,120,0.97)',
      202.4, fy, -11.5, Math.PI / 2);
    // 收費機：螢幕、票口、按鍵（閘門內側，出場繳費點）
    roundedBox(g, 0.6, 1.35, 0.5, 201.5, fy + 0.68, -12.6, 0x394353, { radius: 0.06 });
    box(g, 0.44, 0.34, 0.04, 201.5, fy + 1.08, -12.33, 0x9fe4ff, { emissive: 0x5fb6dd, cast: false });
    box(g, 0.34, 0.06, 0.04, 201.5, fy + 0.78, -12.33, 0x11161c, { cast: false });
    for (let i = 0; i < 3; i++) sphere(g, 0.035, 201.32 + i * 0.18, fy + 0.6, -12.33, 0xf2c14e, { cast: false });
    for (const px of [-0.2, 0.2]) cyl(g, 0.02, 0.02, 0.24, 201.5 + px, fy + 1.45, -12.6, 0x6b7682, { rough: 0.35 }); // 柱頂齊平牌底不穿插
    parkingPlaque(g, '🎫 繳費機', 0.68, 0.22, 201.5, fy + 1.68, -12.6, 0, 'rgba(20,32,28,0.96)');
    // 自動販賣機：紅機身、玻璃櫥窗飲料排、取物口（北東角不擋通道）
    const vm = new THREE.Group();
    vm.position.set(199.5, fy, -9.7);
    vm.rotation.y = Math.PI;
    g.add(vm);
    roundedBox(vm, 1.15, 1.95, 0.75, 0, 0.98, 0, 0xc0272d, { radius: 0.06 });
    box(vm, 0.78, 1.25, 0.05, -0.12, 1.22, 0.39, 0xbfe3f2, { cast: false });
    const tints = [0x4f7de8, 0xe86a4f, 0x51b06a, 0xf2c14e, 0xe84f8a];
    for (let r = 0; r < 3; r++) {
      box(vm, 0.74, 0.04, 0.04, -0.12, 0.72 + r * 0.42, 0.4, 0xffffff, { cast: false });
      for (let i = 0; i < 5; i++)
        cyl(vm, 0.055, 0.055, 0.24, -0.4 + i * 0.14, 0.86 + r * 0.42, 0.4, tints[(i + r) % tints.length], { seg: 10, cast: false });
    }
    box(vm, 0.78, 0.34, 0.05, -0.12, 0.32, 0.39, 0x222831, { cast: false });
    box(vm, 0.2, 0.3, 0.04, 0.42, 1.45, 0.39, 0x9fe4ff, { emissive: 0x5fb6dd, cast: false });
    for (let i = 0; i < 4; i++) sphere(vm, 0.03, 0.42, 1.2 - i * 0.14, 0.4, 0xffffff, { cast: false });
    parkingPlaque(vm, '🥤 自動販賣機', 1.0, 0.26, 0, 1.76, 0.4, 0, 'rgba(150,24,30,0.97)');
  }

  /**
   * 商店停車區（2026-12-14 Mo 行車規則）：垂直停車格分列店門兩側，
   * 中央出入口步道黃斜紋禁停，不再平行停在大門前堵門；佔用格
   * 停著其他車（車尾朝店倒車入格姿態），自動駕駛選空位倒進去。
   */
  private buildStoreParking(parent: THREE.Group, store: HighwayStoreDef): void {
    const fy = JOURNEY_FLOOR_Y;
    const side = store.side;
    // 水泥停車坪頂面與公路路面齊平（fy+0.02）：坪面高出路面會讓
    // 輪胎陷進水泥地（Mo 2026-12-14 截圖），格線只高出坪面 1.5cm。
    const apron = box(parent, 11.5, 0.12, 34, HIGHWAY_X + side * 9.6, fy - 0.04, store.z, 0x565d66, { rough: 0.95 });
    apron.castShadow = false;
    // 垂直格線：格深 u 6.6..12.8、格寬 4.0，中央 ±5.8 出入口不畫格
    for (const zc of STORE_STALL_Z) {
      for (const dz of [-2.0, 2.0]) {
        box(parent, 6.2, 0.03, 0.18, HIGHWAY_X + side * STORE_STALL_CENTER_U, fy + 0.035, store.z + zc + dz, 0xf5f0dc, { cast: false });
      }
      box(parent, 0.18, 0.03, 4.0, HIGHWAY_X + side * 12.8, fy + 0.035, store.z + zc, 0xf5f0dc, { cast: false });
      box(parent, 0.18, 0.03, 4.0, HIGHWAY_X + side * 6.6, fy + 0.035, store.z + zc, 0xf5f0dc, { cast: false });
    }
    // 中央出入口黃斜紋禁停區＋地面字
    for (let i = 0; i < 5; i++) {
      const stripe = box(parent, 5.6, 0.03, 0.34, HIGHWAY_X + side * STORE_STALL_CENTER_U, fy + 0.03, store.z - 4.4 + i * 2.2, 0xf2c14e, { cast: false });
      stripe.rotation.y = side * 0.42;
    }
    parkingGroundMark(parent, '🚫 出入口請勿停車', 4.8, 1.0,
      HIGHWAY_X + side * 9.7, fy + 0.065, store.z, -side * Math.PI / 2, 'rgba(120,72,10,0.96)');
    // 已停的其他車：佔用格各一台，自動駕駛必須換空位
    const occupied = STORE_STALL_OCCUPIED[store.id] ?? [];
    const colors = STORE_PARKED_CAR_COLORS[store.id] ?? [0x8a949e, 0xd8d3c8];
    occupied.forEach((zc, i) => {
      this.buildParkedCar(parent, HIGHWAY_X + side * STORE_STALL_CENTER_U, store.z + zc, side, colors[i % colors.length], zc > 0);
    });
  }

  /** 停放的其他車輛：真實模型（2026-12-15 Mo：方塊車換更真實的模型），
   *  車尾朝店倒車入格姿態；兩端格一台掀背、一台 SUV 改色區分。 */
  private buildParkedCar(parent: THREE.Group, x: number, z: number, side: -1 | 1, color: number, suv: boolean): void {
    const fy = JOURNEY_FLOOR_Y;
    const g = new THREE.Group();
    g.position.set(x, fy + 0.02, z);
    // 模型車頭朝 +Z；車頭朝公路（side 反方向）、車尾朝店
    g.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    parent.add(g);
    attachParkedCar(g, suv ? 'suv' : 'hatchback', color, suv ? 4.7 : 4.4);
  }

  /** 便利商店建築：招牌、玻璃門窗、停車格、貨架商品、櫃檯、夜間亮燈。 */
  private buildStore(parent: THREE.Group, store: HighwayStoreDef): void {
    if (store.kind === 'cafe') { this.buildRobotCafe(parent, store); return; }
    if (store.id === 'familymart' || store.id === 'seven') { this.buildGLBStore(parent, store); return; }
    const fy = JOURNEY_FLOOR_Y;
    const side = store.side;
    const dir = -side; // 朝向公路
    const g = new THREE.Group();
    g.position.set(HIGHWAY_X + side * 18, fy, store.z);
    parent.add(g);
    // 停車區：垂直格在店門兩側、中央出入口禁停、已有其他車佔位
    this.buildStoreParking(parent, store);
    // 建築本體
    box(g, 10.6, 0.16, 16.6, 0, 0.08, 0, 0xe8e2d4); // 地板
    box(g, 0.35, 4.2, 16, -dir * 5, 2.1, 0, 0xf3ead8); // 後牆
    box(g, 10, 4.2, 0.35, 0, 2.1, -8, 0xf3ead8);
    box(g, 10, 4.2, 0.35, 0, 2.1, 8, 0xf3ead8);
    box(g, 11, 0.45, 17, 0, 4.42, 0, store.accent); // 屋簷
    // 玻璃門面（中間留自動門開口）
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x9fd8f2, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.42,
      emissive: 0xbfd9e8, emissiveIntensity: 0.12,
    });
    for (const gz of [-4.9, 4.9]) {
      const glass = box(g, 0.14, 3.1, 6.2, dir * 5, 1.72, gz, 0x9fd8f2, { material: glassMat, cast: false });
      glass.receiveShadow = false;
      box(g, 0.2, 0.5, 6.2, dir * 5, 0.25, gz, store.accent);
    }
    box(g, 0.3, 1.0, 16, dir * 5, 3.72, 0, 0xf3ead8); // 門面上方牆
    // 玻璃電動門（2026-12-16 Mo）：平常關閉，客人到門口感應才向兩側滑開。
    const doorPanels: THREE.Group[] = [];
    // 開口加寬到 z±1.8（2026-12-16 Mo：搖桿走路門口會卡住），
    // 夥伴跟隨一起進出也不擠門框。
    for (const dz of [-1.24, 1.24]) {
      const panel = new THREE.Group();
      panel.position.set(dir * 5.08, 0, dz);
      panel.userData.closedZ = dz;
      g.add(panel);
      const pane = box(panel, 0.09, 2.92, 2.44, 0, 1.62, 0, 0x9fd8f2, { material: glassMat, cast: false });
      pane.receiveShadow = false;
      // 鋁框：上下橫桿、中央把手邊、店色腰帶與「自動門」貼紙
      box(panel, 0.14, 0.14, 2.5, 0, 3.12, 0, 0x8a949e, { rough: 0.3 });
      box(panel, 0.14, 0.22, 2.5, 0, 0.2, 0, 0x8a949e, { rough: 0.3 });
      box(panel, 0.15, 3.0, 0.1, 0, 1.62, dz < 0 ? 1.2 : -1.2, 0x6b7682, { rough: 0.3 });
      box(panel, 0.12, 0.34, 2.46, 0, 1.28, 0, store.accent, { cast: false });
      const sticker = textSprite('自動門', 0.34, 'rgba(255,255,255,0.92)', '#24506b');
      sticker.position.set(dir * 0.12, 2.25, 0);
      panel.add(sticker);
      doorPanels.push(panel);
    }
    // 門上方感應器＋指示燈（紅=關閉待機、綠=感應開門）
    box(g, 0.28, 0.18, 0.72, dir * 5.22, 3.34, 0, 0x2b2f36, { rough: 0.4 });
    const sensor = sphere(g, 0.075, dir * 5.4, 3.34, 0, 0xff5a4e, { cast: false });
    (sensor.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0xff2d1e);
    (sensor.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.6;
    this.storeDoors.set(store.id, { panels: doorPanels, open01: 0, target: 0, sensor, store });
    // 招牌：canvas 色帶＋文字，夜間 emissive 增強
    const signCanvas = document.createElement('canvas');
    signCanvas.width = 1024; signCanvas.height = 160;
    const sctx = signCanvas.getContext('2d')!;
    sctx.fillStyle = store.signBg; sctx.fillRect(0, 0, 1024, 160);
    store.stripes.forEach((c, i) => {
      sctx.fillStyle = c;
      sctx.fillRect(0, 118 + i * 14, 1024, 14);
    });
    sctx.fillStyle = store.signFg;
    sctx.font = '900 84px "PingFang TC","Microsoft JhengHei",sans-serif';
    sctx.textAlign = 'center'; sctx.textBaseline = 'middle';
    sctx.fillText(store.name, 512, 58);
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex, roughness: 0.4, emissive: 0x9a9a9a, emissiveIntensity: 0.05, // emissive 與貼圖解耦：貼圖失效不整片黑
    });
    this.storeSignMats.push(signMat);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.7, 13), signMat);
    sign.position.set(dir * 5.35, 5.35, 0);
    sign.castShadow = true;
    g.add(sign);
    // 路邊立柱招牌（遠遠看得到）
    cyl(parent, 0.12, 0.12, 6.4, HIGHWAY_X + side * 7.8, fy + 3.2, store.z + 24, 0x8a949e);
    parkingPlaque(parent, `${store.shortName} 便利商店`, 3.4, 0.72, HIGHWAY_X + side * 7.8, fy + 5.95, store.z + 24, side > 0 ? -Math.PI / 2 : Math.PI / 2, store.id === 'familymart' ? 'rgba(0,122,61,0.97)' : 'rgba(230,90,20,0.97)');
    // 室內：天花燈條、貨架＋商品、冰箱、櫃檯
    for (const lz of [-5, 0, 5]) {
      const strip = box(g, 7.5, 0.08, 0.5, 0, 4.05, lz, 0xfff6e0, { emissive: 0xffe9b8, cast: false });
      strip.receiveShadow = false;
    }
    const inLight = new THREE.PointLight(0xfff4e0, 40, 30, 1.25);
    inLight.position.set(0, 3.6, 0);
    g.add(inLight);
    this.indoorLights.push({ light: inLight, base: 40 });
    // 後牆分區（2026-12-16 Mo）：飲料放飲料冰櫃、冰品放紅冰櫃、
    // 咖啡在櫃檯咖啡機，後牆貨架只放飯糰／泡麵／零食。
    // 後牆貨架（z -3.2..2.8）：層板、立柱、價籤與可辨識商品
    box(g, 0.16, 2.45, 6.2, -dir * 4.25, 1.22, -0.2, 0xe8edf2); // 背板
    for (const shelfY of [0.42, 1.14, 1.86]) {
      box(g, 0.85, 0.07, 6.2, -dir * 3.82, shelfY, -0.2, 0xc8d2dc, { rough: 0.45 });
      box(g, 0.06, 0.12, 6.2, -dir * 3.42, shelfY + 0.03, -0.2, store.accent, { cast: false }); // 層板前緣色條
    }
    box(g, 0.9, 0.1, 6.2, -dir * 3.82, 2.52, -0.2, store.accent);
    for (let i = 0; i <= 3; i++) box(g, 0.1, 2.45, 0.1, -dir * 3.45, 1.22, -3.2 + i * 2.0, 0x8a949e, { rough: 0.35 });
    const shelfSlots: [number, number][] = [[1, -2.2], [2, -0.2], [4, 1.8]]; // 飯糰／泡麵／零食
    for (const [prodIdx, pz] of shelfSlots) {
      const prod = STORE_PRODUCTS[prodIdx];
      for (let r = 0; r < 3; r++) {
        const baseY = 0.46 + r * 0.72;
        for (const dz of [-0.72, -0.24, 0.24, 0.72]) {
          buildStoreProduct(g, prod, -dir * 3.78, baseY, pz + dz, dir, 0.92);
        }
        const price = textSprite(`$${prod.price}`, 0.24, 'rgba(255,214,64,0.96)', '#4a3200');
        price.position.set(-dir * 3.28, baseY + 0.02, pz);
        g.add(price);
      }
      const tag = textSprite(`${prod.icon} ${prod.label}`, 0.42, 'rgba(20,32,28,0.85)');
      tag.position.set(-dir * 3.1, 2.82, pz);
      g.add(tag);
    }
    // 中島貨架：雙面層板＋常溫商品（飲料／冰品／咖啡不在中島）
    box(g, 0.14, 1.55, 8, -dir * 0.6, 0.78, -2.5, 0xe8edf2);
    for (const shelfY of [0.35, 0.92, 1.5]) box(g, 1.15, 0.07, 8, -dir * 0.6, shelfY, -2.5, 0xc8d2dc, { rough: 0.45 });
    const dryGoods = [STORE_PRODUCTS[1], STORE_PRODUCTS[2], STORE_PRODUCTS[4]];
    for (let i = 0; i < 10; i++) {
      buildStoreProduct(g, dryGoods[(i + 1) % 3], -dir * 0.28, 1.54, -6 + i * 0.78, dir, 0.82);
      buildStoreProduct(g, dryGoods[i % 3], -dir * 0.92, 0.96, -6 + i * 0.78, -dir, 0.82);
      buildStoreProduct(g, dryGoods[(i + 2) % 3], -dir * 0.28, 0.39, -6 + i * 0.78, dir, 0.82);
    }
    // 飲料冰櫃（後牆南端 z -5.4）：立式雙門玻璃冰櫃，裡面全是飲料瓶
    // 櫃體是背板＋邊框（不是實心盒，否則瓶子被吞掉看不見）
    box(g, 0.14, 2.5, 3.9, -dir * 4.78, 1.25, -5.4, 0xdcecf5); // 背板
    box(g, 1.05, 0.16, 3.9, -dir * 4.32, 2.46, -5.4, 0xe8f2f8); // 頂框
    box(g, 1.05, 0.3, 3.9, -dir * 4.32, 0.15, -5.4, 0xe8f2f8); // 底座
    for (const ez of [-7.28, -3.52]) box(g, 1.05, 2.5, 0.14, -dir * 4.32, 1.25, ez, 0xe8f2f8); // 側框
    box(g, 0.06, 2.0, 3.55, -dir * 4.68, 1.32, -5.4, 0x9fd4ee, { emissive: 0x6fb6dd, cast: false }); // 冷藏背光
    for (const shelfY of [0.42, 1.02, 1.62]) {
      box(g, 0.85, 0.05, 3.5, -dir * 4.22, shelfY, -5.4, 0xffffff, { cast: false });
      for (let i = 0; i < 7; i++) {
        const drink = buildStoreProduct(g, STORE_PRODUCTS[0],
          -dir * 4.18, shelfY + 0.03, -6.95 + i * 0.52, dir, 0.82);
        // 瓶身換色：一排不同口味的飲料
        const tints = [0x4f7de8, 0xe86a4f, 0x51b06a, 0xf2c14e, 0x9a6ae8, 0x4fc4d8, 0xe84f8a];
        drink.traverse((o) => {
          const m = o as THREE.Mesh;
          const mat = m.material as THREE.MeshStandardMaterial | undefined;
          if (mat && mat.color && mat.color.getHex() === 0x4f7de8) {
            m.material = mat.clone();
            (m.material as THREE.MeshStandardMaterial).color.set(tints[i % tints.length]);
          }
        });
      }
    }
    const drinkGlass = box(g, 0.07, 2.15, 3.65, -dir * 3.74, 1.22, -5.4, 0xbfe3f2,
      { material: glassMat, cast: false });
    drinkGlass.receiveShadow = false;
    box(g, 0.1, 2.15, 0.09, -dir * 3.76, 1.22, -5.4, 0x8a949e, { rough: 0.3 }); // 雙門中柱
    for (const hz of [-5.62, -5.18]) cyl(g, 0.028, 0.028, 0.85, -dir * 3.68, 1.25, hz, 0x6b7682, { rough: 0.3 }); // 門把
    box(g, 0.14, 0.34, 3.9, -dir * 3.8, 2.42, -5.4, 0x1e6fd9, { emissive: 0x1e6fd9, cast: false }); // 頂部燈箱
    const drinkTag = textSprite('🥤 冷藏飲料冰櫃', 0.46, 'rgba(16,58,96,0.92)');
    drinkTag.position.set(-dir * 3.5, 2.78, -5.4);
    g.add(drinkTag);
    // 紅冰櫃（後牆北端 z 5.3）：臥式紅色冰品櫃，滑蓋玻璃下看得到冰淇淋
    roundedBox(g, 1.15, 0.8, 3.7, -dir * 4.15, 0.44, 5.3, 0xc0272d, { radius: 0.06, rough: 0.42 }); // 紅櫃體
    box(g, 1.0, 0.06, 3.5, -dir * 4.15, 0.85, 5.3, 0xeaf6fb, { cast: false }); // 冰霜內底
    for (let r = 0; r < 2; r++) {
      for (let i = 0; i < 6; i++) {
        buildStoreProduct(g, STORE_PRODUCTS[5],
          -dir * (4.38 - r * 0.46), 0.86, 3.95 + i * 0.54, dir, 0.5);
      }
    }
    box(g, 1.24, 0.09, 3.8, -dir * 4.15, 1.24, 5.3, 0xf5f2ea); // 白色櫃口框
    const freezerGlass = box(g, 1.04, 0.04, 3.52, -dir * 4.15, 1.27, 5.3, 0xbfe3f2,
      { material: glassMat, cast: false }); // 滑蓋玻璃（冰淇淋在玻璃下看得見）
    freezerGlass.receiveShadow = false;
    box(g, 0.08, 0.06, 3.52, -dir * 4.15, 1.3, 5.3, 0x8a949e, { rough: 0.3 }); // 滑蓋中軌
    box(g, 0.06, 0.34, 3.3, -dir * 3.55, 0.55, 5.3, 0xffffff, { cast: false }); // 櫃身白色腰帶
    const freezerTag = textSprite('🍦 冰品紅冰櫃', 0.46, 'rgba(150,24,30,0.94)');
    freezerTag.position.set(-dir * 3.45, 1.72, 5.3);
    g.add(freezerTag);
    const freezerPrice = textSprite(`$${STORE_PRODUCTS[5].price}`, 0.26, 'rgba(255,214,64,0.96)', '#4a3200');
    freezerPrice.position.set(-dir * 3.45, 1.32, 5.3);
    g.add(freezerPrice);
    // 櫃檯（白點指櫃檯開購物選單）：POS 螢幕、掃描器、刷卡機、咖啡機、保溫櫃
    box(g, 1.1, 1.05, 3.6, dir * 3.4, 0.53, 4.6, store.accent);
    box(g, 1.3, 0.1, 3.8, dir * 3.4, 1.1, 4.6, 0xf3ead8);
    box(g, 0.08, 0.5, 0.72, dir * 3.25, 1.52, 3.55, 0x2b2f36); // POS 螢幕
    box(g, 0.03, 0.4, 0.62, dir * 3.3, 1.52, 3.55, 0x9fe4ff, { emissive: 0x5fb6dd, cast: false });
    box(g, 0.42, 0.08, 0.55, dir * 3.45, 1.19, 3.55, 0x394353); // 鍵盤
    roundedBox(g, 0.3, 0.18, 0.24, dir * 3.55, 1.24, 4.25, 0x222831, { radius: 0.04 }); // 條碼掃描器
    box(g, 0.05, 0.03, 0.16, dir * 3.72, 1.3, 4.25, 0xff5a4e, { emissive: 0xff2d1e, cast: false });
    roundedBox(g, 0.24, 0.3, 0.3, dir * 3.6, 1.3, 5.05, 0x394353, { radius: 0.04 }); // 刷卡機
    box(g, 0.03, 0.14, 0.2, dir * 3.73, 1.38, 5.05, 0xbfe9ff, { emissive: 0x5fb6dd, cast: false });
    // 櫃檯現煮咖啡機（2026-12-16 Mo：咖啡要有咖啡機）：不鏽鋼機身、
    // 透明豆槽＋咖啡豆、沖煮頭＋粉碗手柄、蒸氣棒、滴水盤、杯子與杯疊
    roundedBox(g, 0.78, 0.86, 0.92, dir * 3.18, 1.58, 6.05, 0x394353, { radius: 0.07 });
    box(g, 0.06, 0.62, 0.8, dir * 3.58, 1.62, 6.05, 0xb9c0c9, { rough: 0.22 }); // 不鏽鋼面板
    box(g, 0.04, 0.2, 0.44, dir * 3.62, 1.86, 6.05, 0x222831, { cast: false }); // 操作螢幕
    box(g, 0.045, 0.13, 0.36, dir * 3.63, 1.86, 6.05, 0x9fe4ff, { emissive: 0x5fb6dd, cast: false });
    for (const bz of [5.82, 6.05, 6.28]) sphere(g, 0.032, dir * 3.63, 1.68, bz, 0xf2c14e, { cast: false }); // 按鍵燈
    cyl(g, 0.17, 0.2, 0.26, dir * 3.12, 2.14, 6.05, 0x4a2f22, { seg: 18 }); // 豆槽裡的咖啡豆
    const hopper = cyl(g, 0.19, 0.22, 0.3, dir * 3.12, 2.16, 6.05, 0xcfd8de,
      { material: glassMat, seg: 18, cast: false }); // 透明豆槽
    hopper.receiveShadow = false;
    cyl(g, 0.2, 0.2, 0.045, dir * 3.12, 2.33, 6.05, 0x222831, { seg: 18 }); // 豆槽蓋
    box(g, 0.2, 0.14, 0.3, dir * 3.62, 1.48, 6.05, 0x8a949e, { rough: 0.25 }); // 沖煮頭
    cyl(g, 0.085, 0.07, 0.07, dir * 3.68, 1.38, 6.05, 0x6b7682, { seg: 16 }); // 粉碗
    tubeBetween(g, new THREE.Vector3(dir * 3.68, 1.38, 6.05),
      new THREE.Vector3(dir * 3.86, 1.34, 6.38), 0.032, 0x222831); // 粉碗手柄
    tubeBetween(g, new THREE.Vector3(dir * 3.6, 1.52, 5.68),
      new THREE.Vector3(dir * 3.78, 1.2, 5.58), 0.02, 0xb9c0c9); // 蒸氣棒
    box(g, 0.34, 0.045, 0.72, dir * 3.66, 1.17, 6.05, 0x6b7682, { rough: 0.3 }); // 滴水盤
    buildStoreProduct(g, STORE_PRODUCTS[3], dir * 3.7, 1.19, 6.05, dir, 0.72); // 沖煮頭下接咖啡的杯子
    for (let i = 0; i < 3; i++) cyl(g, 0.085, 0.068, 0.09, dir * 3.62, 1.2 + i * 0.085, 6.52, 0xfffaf0, { seg: 16 }); // 杯疊
    const coffeeTag = textSprite('☕ 現煮咖啡機', 0.44, 'rgba(58,38,20,0.92)');
    coffeeTag.position.set(dir * 3.45, 2.62, 6.05);
    g.add(coffeeTag);
    // 保溫櫃：玻璃罩裡的飯糰與包子
    box(g, 0.72, 0.08, 1.0, dir * 3.35, 1.19, 2.85, 0x8a949e, { rough: 0.3 });
    buildStoreProduct(g, STORE_PRODUCTS[1], dir * 3.35, 1.23, 2.62, dir, 0.72);
    sphere(g, 0.13, dir * 3.35, 1.34, 3.08, 0xfff6e8, { sy: 0.82 });
    const warmerGlass = box(g, 0.78, 0.48, 1.05, dir * 3.35, 1.47, 2.85, 0xbfe3f2,
      { material: glassMat, cast: false });
    warmerGlass.receiveShadow = false;
    // 購物籃堆
    for (let i = 0; i < 3; i++) {
      roundedBox(g, 0.52, 0.3, 0.38, dir * 4.25, 0.18 + i * 0.24, 6.45, store.accent, { radius: 0.05 });
      torus(g, 0.17, 0.018, dir * 4.25, 0.38 + i * 0.24, 6.45, 0x394353, { cast: false });
    }
    const counterTag = textSprite('🧾 櫃檯結帳', 0.5, 'rgba(20,32,28,0.88)');
    counterTag.position.set(dir * 3.4, 2.3, 4.6);
    g.add(counterTag);
    // 機器人店員站在櫃檯後揮手迎客（CC BY 模型，見 loadStoreClerk）
    const clerk = new THREE.Group();
    clerk.position.set(dir * 2.55, 0, 2.35); // 櫃檯端迎客，不被 POS／咖啡機擋住
    clerk.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    g.add(clerk);
    void this.loadStoreClerk(clerk, store);
    const clerkTag = textSprite(`🤖 ${store.shortName}機器人店員`, 0.46,
      store.id === 'familymart' ? 'rgba(0,122,61,0.92)' : 'rgba(190,70,10,0.92)');
    clerkTag.position.set(dir * 2.55, 2.55, 2.35);
    g.add(clerkTag);
    // 門口地墊。店前不放盆栽（擋停車格，2026-12-17 Mo），已移除。
    box(g, 1.7, 0.04, 5.2, dir * 5.9, 0.1, 0, 0x3a4356, { cast: false });
  }


  /** 全家便利商店（2026-12-17 Mo 自製 GLB）：商店建築／玻璃門外牆、
   *  多排貨架商品、飲料冰箱、冷凍櫃、收銀櫃檯 POS、FamiCafe 咖啡區、
   *  微波爐熟食區、桌椅購物籃。原檔 1001 個 mesh 多數未掛進場景節點，
   *  已離線修復並依材質合併為約 17 個 mesh（24k tris，iPad 效能），
   *  自動門玻璃兩片除外，改用遊戲既有滑開電動門（叮咚＋歡迎光臨不變）。
   *  模型座標：x 寬 12、y 深 18（前 y=-9）、z 高 3.6（Z-up）；
   *  以 0.92 比例保留真實比例向西延伸店面，門面仍在 u=13。 */
  private buildGLBStore(parent: THREE.Group, store: HighwayStoreDef): void {
    const fm = store.id === 'familymart';
    const fy = JOURNEY_FLOOR_Y;
    const side = store.side;
    const dir = -side;
    const g = new THREE.Group();
    g.position.set(HIGHWAY_X + side * 18, fy, store.z);
    parent.add(g);
    this.buildStoreParking(parent, store);
    // 屋頂（GLB 無屋頂板）：蓋住店身，招牌立在屋頂前緣
    box(g, 17.2, 0.35, 11.6 * STORE_GLB_WIDE, -dir * 3.28, 3.48, 0, fm ? store.accent : 0xf2f0e8);
    // 玻璃電動門：沿用既有滑開門片＋感應燈，位置與 GLB 門洞對齊
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x9fd8f2, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.42,
      emissive: 0xbfd9e8, emissiveIntensity: 0.12,
    });
    const doorPanels: THREE.Group[] = [];
    for (const dz of [-1.24, 1.24]) { // 加寬店面同步加寬電動門，第三人稱＋夥伴進出不擠
      const panel = new THREE.Group();
      panel.position.set(dir * 5.08, 0, dz);
      panel.userData.closedZ = dz;
      g.add(panel);
      const pane = box(panel, 0.09, 2.92, 2.44, 0, 1.62, 0, 0x9fd8f2, { material: glassMat, cast: false });
      pane.receiveShadow = false;
      box(panel, 0.14, 0.14, 2.5, 0, 3.12, 0, 0x8a949e, { rough: 0.3 });
      box(panel, 0.14, 0.22, 2.5, 0, 0.2, 0, 0x8a949e, { rough: 0.3 });
      box(panel, 0.15, 3.0, 0.1, 0, 1.62, dz < 0 ? 1.2 : -1.2, 0x6b7682, { rough: 0.3 });
      box(panel, 0.12, 0.34, 2.46, 0, 1.28, 0, store.accent, { cast: false });
      const sticker = textSprite('自動門', 0.34, 'rgba(255,255,255,0.92)', '#24506b');
      sticker.position.set(dir * 0.12, 2.25, 0);
      panel.add(sticker);
      doorPanels.push(panel);
    }
    box(g, 0.28, 0.18, 0.72, dir * 5.22, 3.34, 0, 0x2b2f36, { rough: 0.4 });
    const sensor = sphere(g, 0.075, dir * 5.4, 3.34, 0, 0xff5a4e, { cast: false });
    (sensor.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0xff2d1e);
    (sensor.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.6;
    this.storeDoors.set(store.id, { panels: doorPanels, open01: 0, target: 0, sensor, store });
    // 招牌：兩店都用 canvas 色帶＋文字（7-Eleven GLB 自帶招牌在 iPad 上
    // 看不見，2026-12-17 Mo 回報外面招牌店面看不見，改自建大招牌）
    {
    const signCanvas = document.createElement('canvas');
    signCanvas.width = 1024; signCanvas.height = 160;
    const sctx = signCanvas.getContext('2d')!;
    sctx.fillStyle = store.signBg; sctx.fillRect(0, 0, 1024, 160);
    store.stripes.forEach((c, i) => {
      sctx.fillStyle = c;
      sctx.fillRect(0, 118 + i * 14, 1024, 14);
    });
    sctx.fillStyle = store.signFg;
    sctx.font = '900 84px "PingFang TC","Microsoft JhengHei",sans-serif';
    sctx.textAlign = 'center'; sctx.textBaseline = 'middle';
    sctx.fillText(store.name, 512, 58);
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex, roughness: 0.4, emissive: 0x9a9a9a, emissiveIntensity: 0.05, // emissive 與貼圖解耦：貼圖失效不整片黑
    });
    this.storeSignMats.push(signMat);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.7, 11.5 * STORE_GLB_WIDE), signMat);
    sign.position.set(dir * 5.35, 4.5, 0);
    sign.castShadow = true;
    g.add(sign);
    }
    cyl(parent, 0.12, 0.12, 6.4, HIGHWAY_X + side * 7.8, fy + 3.2, store.z + 24, 0x8a949e);
    parkingPlaque(parent, `${store.shortName} 便利商店`, 3.4, 0.72, HIGHWAY_X + side * 7.8, fy + 5.95, store.z + 24, side > 0 ? -Math.PI / 2 : Math.PI / 2, fm ? 'rgba(0,122,61,0.97)' : 'rgba(230,90,20,0.97)');
    // 室內燈（2026-12-17 Mo：進店全黑；2026-12-23 Mo 參考圖：貨架
    // 商品刺眼不真實）：沿店深三盞、位置依 dir 鏡像，改暖色柔光
    // （參考圖深色天花＋暖色線燈／木質櫃檯），強度 20→14.5、衰減
    // 加大讓貨架有明暗層次不再整片死白；夜間補亮登記不變，夜雨
    // 哨兵同輪驗證不黑。天花燈條改暖白低自發光，不再刺眼。
    for (const lx of [2.5, -3, -8.5]) {
      const inLight = new THREE.PointLight(0xffe3ba, 14.5, 30, 1.28);
      inLight.position.set(dir * lx, 3.05, 0);
      g.add(inLight);
      this.indoorLights.push({ light: inLight, base: 14.5 });
      for (const lz of [-4.2, 0, 4.2]) {
        const strip = box(g, 0.5, 0.07, 3.4, dir * lx, 3.32, lz * STORE_GLB_WIDE, 0xf7ead2,
          { emissive: 0xffe9c4, cast: false });
        (strip.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.16;
        strip.receiveShadow = false;
      }
    }
    // 機器人店員站在 GLB 收銀櫃檯後揮手迎客
    const clerk = new THREE.Group();
    clerk.position.set(fm ? dir * 1.9 : dir * 0.31, 0, (fm ? -3.5 : 4.19) * STORE_GLB_WIDE);
    clerk.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    g.add(clerk);
    void this.loadStoreClerk(clerk, store);
    const clerkTag = textSprite(`🤖 ${store.shortName}機器人店員`, 0.46,
      fm ? 'rgba(0,122,61,0.92)' : 'rgba(190,70,10,0.92)');
    clerkTag.position.set(fm ? dir * 1.9 : dir * 0.31, 2.55, (fm ? -3.5 : 4.19) * STORE_GLB_WIDE);
    g.add(clerkTag);
    const counterTag = textSprite('🧾 櫃檯結帳', 0.5, 'rgba(20,32,28,0.88)');
    counterTag.position.set(fm ? dir * 3.07 : dir * 1.78, 2.3, (fm ? -3.5 : 4.19) * STORE_GLB_WIDE);
    g.add(counterTag);
    // 分區標籤（2026-12-17）：GLB 商品為純色塊無標籤，補上分區牌讓
    // 飲料冰箱／冰品冷凍櫃／咖啡機／飯糰泡麵貨架一眼可辨；位置對齊
    // storeProductPos 白點（u 為離公路中心距離，local x = dir*(18-u)）。
    const zoneTags: [string, number, number, string][] = fm
      ? [
          ['🥤 飲料冰箱', 15.0, -4.83, 'rgba(20,80,160,0.92)'],
          ['🍦 冰品紅冰櫃', 15.8, 5.0, 'rgba(180,30,40,0.92)'],
          ['☕ FamiCafe 咖啡', 27.3, 3.04, 'rgba(90,55,25,0.92)'],
          ['🍙 飯糰・泡麵', 21.28, -0.4, 'rgba(0,110,60,0.92)'],
        ]
      : [
          ['🥤 飲料冰箱', 28.32, -0.18, 'rgba(20,80,160,0.92)'],
          ['🍦 冰品紅冰櫃', 15.8, -5.0, 'rgba(180,30,40,0.92)'],
          ['☕ 咖啡機', 16.04, -3.59, 'rgba(90,55,25,0.92)'],
          ['🍙 飯糰・泡麵', 21.28, -0.74, 'rgba(200,90,10,0.92)'],
        ];
    for (const [label, u, dz, bg] of zoneTags) {
      const tag = textSprite(label, 0.44, bg);
      tag.position.set(dir * (18 - u), 2.45, dz * STORE_GLB_WIDE);
      g.add(tag);
    }
    // 門口地墊。店前不放盆栽：z=±7.5 正落在內側停車格內擋車
    // （2026-12-17 Mo：停車格都有花盆無法停車，本來沒有），已移除。
    box(g, 1.7, 0.04, 5.2, dir * 5.9, 0.1, 0, 0x3a4356, { cast: false });
    // 小紅冰櫃（2026-12-18 Mo 移除白色大冰櫃後）：靠北牆前段，
    // 冰淇淋購買白點對齊這裡，體積小不擋入口與走道動線。
    {
      const fz = fm ? 6.9 : -6.9;
      roundedBox(g, 1.0, 0.82, 2.2, dir * 2.2, 0.43, fz, 0xc0272d, { radius: 0.06, rough: 0.42 });
      box(g, 0.88, 0.05, 2.02, dir * 2.2, 0.86, fz, 0xeaf6fb, { cast: false });
      for (let i = 0; i < 5; i++)
        buildStoreProduct(g, STORE_PRODUCTS[5], dir * 2.2, 0.88, fz - 0.75 + i * 0.38, dir, 0.5);
      const fg = box(g, 0.94, 0.04, 2.08, dir * 2.2, 1.18, fz, 0xbfe3f2, { material: glassMat, cast: false });
      fg.receiveShadow = false;
      box(g, 1.02, 0.07, 0.09, dir * 2.2, 1.2, fz - 1.08, 0xf5f2ea);
      box(g, 1.02, 0.07, 0.09, dir * 2.2, 1.2, fz + 1.08, 0xf5f2ea);
      box(g, 0.09, 0.07, 2.24, dir * 1.72, 1.2, fz, 0xf5f2ea);
      box(g, 0.09, 0.07, 2.24, dir * 2.68, 1.2, fz, 0xf5f2ea);
      box(g, 0.05, 0.3, 1.9, dir * 2.72, 0.5, fz, 0xffffff, { cast: false });
    }
    // 店內海報牆（2026-12-17 Mo 提供圖片）：貼側牆前段，不遮商品與門口
    {
      const posterTex = new THREE.TextureLoader().load(
        fm ? 'assets/textures/familymart_poster.jpg' : 'assets/textures/seven_poster.jpg');
      prepareTextureForIPad(posterTex);
      const pw = fm ? 1.9 : 3.2;
      const ph = fm ? 1.9 : 1.92;
      box(g, pw + 0.12, ph + 0.12, 0.06, dir * 3.2, 1.95, (fm ? 5.24 : -5.24) * STORE_GLB_WIDE, 0x2b2f36, { cast: false });
      const poster = new THREE.Mesh(
        new THREE.PlaneGeometry(pw, ph),
        new THREE.MeshStandardMaterial({ map: posterTex, roughness: 0.55, emissive: 0x8a8a8a, emissiveIntensity: 0.05, side: THREE.DoubleSide }),
      );
      poster.name = fm ? 'familymart-poster' : 'seven-poster';
      poster.position.set(dir * 3.2, 1.95, (fm ? 5.18 : -5.18) * STORE_GLB_WIDE); // 退離 GLB 側牆內面，避免被牆厚吞掉
      poster.rotation.y = fm ? Math.PI : 0;
      g.add(poster);
    }
    // GLB 本體分段載入（2026-12-21 Mo 材質反覆消失）：開場不再同時
    // 常駐兩店 65 張貼圖；接近 300m 才載入、離開 430m 卸載釋放。
    // 店殼／招牌／電動門／店員常駐，遠看不缺店，近店材質資源只給一店。
    this.storeGlbLoaders.set(store.id, async () => {
      const generation = (this.storeGlbGeneration.get(store.id) ?? 0) + 1;
      this.storeGlbGeneration.set(store.id, generation);
      try {
        const gltf = await new GLTFLoader().loadAsync(fm ? 'assets/models/familymart_store.glb' : 'assets/models/seven_store.glb');
        if (this.storeGlbGeneration.get(store.id) !== generation) {
          this.disposeStoreGlb(gltf.scene);
          return;
        }
        const outer = new THREE.Group();
        outer.name = fm ? 'familymart-glb' : 'seven-glb';
        outer.position.set(-dir * 3.28, 0.02, 0);
        outer.rotation.y = dir * Math.PI / 2;
        outer.scale.set(0.92 * STORE_GLB_WIDE, 0.92, 0.92);
        const model = gltf.scene;
        model.rotation.x = -Math.PI / 2;
        const info = normalizeImportedModel(model, {
          doubleSide: true, roughness: 0.68, emissiveIntensity: 0.16, maxMetalness: 0,
        });
        this.clearStoreEntranceBoxes(model, fm);
        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats as THREE.MeshStandardMaterial[]) {
            // 2026-12-23 Mo 參考圖：分材質柔和化。貼圖已離線調色
            // （降飽和／暖色／抬黑壓白），runtime 再依類別給粗糙度
            // 與自發光下限：商品保留可讀但不螢光，大面積貨架／地板
            // ／牆面更啞光。黑貼圖 fallback shader 與解耦底色不動，
            // 夜雨哨兵同輪驗證不黑（下限只降到 0.11，不回 0.07）。
            const cat = (m.name ?? '').split('_')[0];
            m.envMapIntensity = 0.22;
            if (cat === 'glass' || m.transparent) {
              m.emissiveIntensity = 0.025;
              m.roughness = 0.32;
            } else if (cat === 'product') {
              m.emissiveIntensity = 0.13;
              m.roughness = 0.82;
            } else if (cat === 'wood') {
              m.emissiveIntensity = 0.11;
              m.roughness = 0.78;
            } else {
              m.emissiveIntensity = 0.11;
              m.roughness = 0.88;
            }
          }
        });
        outer.add(model);
        g.add(outer);
        this.storeGlbLoaded.set(store.id, outer);
        if (fm) this.familyMartModelMeshes = info.meshes; else this.sevenModelMeshes = info.meshes;
      } catch (err) {
        console.error(`[journey] ${store.shortName} GLB 載入失敗`, err);
      }
    });
  }

  /**
   * 門口箱子清除（2026-12-23 Mo：7-Eleven 門口箱子擋門口不知用途，
   * 兩店門口檢查）：GLB 模型座標 x 寬／y 深（前 y=-9）／z 高。
   * 7-Eleven 中島前端堆滿黃色商品箱正對入口直行路線，移除前端
   * （y<-4.35、|x|<2.7、z<1.65）product 三角形，貨架本體保留；
   * 全家入口左側藍色貨箱（metal_0_105_165、x -3..-0.5、
   * y -8.15..-7.25、z<0.65）同樣移除。只刪三角形不動材質／碰撞
   * 註冊，入口淨空、歡迎光臨與購物白點不受影響。
   */
  private clearStoreEntranceBoxes(model: THREE.Object3D, fm: boolean): void {
    let removed = 0;
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const name = mats[0]?.name ?? '';
      const inZone = (x: number, y: number, z: number): boolean => fm
        ? name === 'metal_0_105_165' && x > -3.0 && x < -0.5 && y > -8.15 && y < -7.25 && z < 0.65
        : name.startsWith('product_') && y < -4.35 && Math.abs(x) < 2.7 && z < 1.65;
      const geo = mesh.geometry;
      const pos = geo.getAttribute('position');
      if (!pos) return;
      const centroidInZone = (a: number, b: number, c: number): boolean => inZone(
        (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3,
        (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3,
        (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3,
      );
      const index = geo.getIndex();
      if (index) {
        const keep: number[] = [];
        for (let t = 0; t + 2 < index.count; t += 3) {
          const a = index.getX(t); const b = index.getX(t + 1); const c = index.getX(t + 2);
          if (centroidInZone(a, b, c)) removed++;
          else keep.push(a, b, c);
        }
        if (keep.length !== index.count) geo.setIndex(keep);
      } else {
        const keepVerts: number[] = [];
        for (let t = 0; t + 2 < pos.count; t += 3) {
          if (centroidInZone(t, t + 1, t + 2)) removed++;
          else keepVerts.push(t, t + 1, t + 2);
        }
        if (keepVerts.length !== pos.count) {
          for (const key of Object.keys(geo.attributes)) {
            const attr = geo.getAttribute(key);
            const arr = new Float32Array(keepVerts.length * attr.itemSize);
            keepVerts.forEach((v, i) => {
              for (let k = 0; k < attr.itemSize; k++) arr[i * attr.itemSize + k] = attr.getComponent(v, k);
            });
            geo.setAttribute(key, new THREE.BufferAttribute(arr, attr.itemSize));
          }
        }
      }
    });
    if (removed > 0) console.info(`[journey] ${fm ? '全家' : '7-Eleven'} 門口箱子移除 ${removed} 個三角形`);
  }

  private disposeStoreGlb(root: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      geometries.add(mesh.geometry);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) if (m) materials.add(m);
    });
    for (const geo of geometries) geo.dispose();
    for (const m of materials) {
      const sm = m as THREE.MeshStandardMaterial;
      sm.map?.dispose();
      sm.emissiveMap?.dispose();
      sm.normalMap?.dispose();
      sm.metalnessMap?.dispose();
      sm.roughnessMap?.dispose();
      sm.aoMap?.dispose();
      m.dispose();
    }
  }

  /**
   * 依玩家／車焦點載入近店、卸載遠店（2026-12-22 Mo 材質又不見，
   * 核心處理）：兩店相距 440m，舊門檻 300/430 在中段會讓兩店
   * 同時常駐（各 31–34 張貼圖），正是 iPad 貼圖壓力來源之一。
   * 改為永遠只常駐「最近的一間」：最近店 340m 內載入，另一間
   * 一旦明顯較遠就卸載釋放；最近店超過 460m 也卸載。載入失敗
   * 由 update() 每 2 秒重試（舊版只在移動 2m 時檢查，站在店裡
   * 載入失敗就永遠是空殼，看起來就是材質消失）。
   */
  private updateStoreGlbLifecycle(): void {
    const stores = HIGHWAY_STORES.filter((s) => s.kind === 'store');
    const distOf = (store: HighwayStoreDef): number =>
      Math.hypot(this.focusX - (HIGHWAY_X + store.side * 18), this.focusZ - store.z);
    const nearest = stores.reduce((a, b) => (distOf(a) <= distOf(b) ? a : b));
    const nearestDist = distOf(nearest);
    for (const store of stores) {
      const dist = distOf(store);
      const loaded = this.storeGlbLoaded.get(store.id);
      const shouldLoad = store === nearest && dist < 340;
      const shouldUnload = loaded && (dist > 460 || (store !== nearest && dist > nearestDist + 30));
      if (shouldLoad && !loaded && !this.storeGlbLoading.has(store.id)) {
        const loader = this.storeGlbLoaders.get(store.id);
        if (!loader) continue;
        this.storeGlbLoading.add(store.id);
        void loader().finally(() => this.storeGlbLoading.delete(store.id));
      } else if (shouldUnload && loaded) {
        this.storeGlbGeneration.set(store.id, (this.storeGlbGeneration.get(store.id) ?? 0) + 1);
        loaded.parent?.remove(loaded);
        this.disposeStoreGlb(loaded);
        this.storeGlbLoaded.delete(store.id);
        if (store.id === 'familymart') this.familyMartModelMeshes = 0;
        else this.sevenModelMeshes = 0;
      } else if (!shouldLoad && this.storeGlbLoading.has(store.id) && dist > 460) {
        // 載入中就離開：作廢這次結果，載完立即釋放不掛進場景。
        this.storeGlbGeneration.set(store.id, (this.storeGlbGeneration.get(store.id) ?? 0) + 1);
      }
    }
  }

  /** 機器人咖啡露天吧台：黑色貨櫃、木檯面、白高腳椅、植栽暖燈、MAZY AI 機器人。 */
  private buildRobotCafe(parent: THREE.Group, store: HighwayStoreDef): void {
    const fy = JOURNEY_FLOOR_Y;
    const side = store.side;
    const dir = -side;
    const g = new THREE.Group();
    g.position.set(HIGHWAY_X + side * 18, fy, store.z);
    parent.add(g);
    // 停車區：垂直格在吧台兩側、中央出入口禁停、已有其他車佔位
    this.buildStoreParking(parent, store);
    // 黑色貨櫃屋（波浪板條紋）開口朝公路
    box(g, 9, 0.18, 15, 0, 0.09, 0, 0x3a3f46);
    box(g, 0.35, 3.6, 15, -dir * 4.4, 1.8, 0, 0x1c1f24);
    box(g, 9, 3.6, 0.35, 0, 1.8, -7.5, 0x1c1f24);
    box(g, 9, 3.6, 0.35, 0, 1.8, 7.5, 0x1c1f24);
    box(g, 10, 0.3, 16, 0, 3.75, 0, 0x24282e);
    for (let i = 0; i < 12; i++) {
      box(g, 0.12, 3.6, 0.18, -dir * 4.65, 1.8, -6.6 + i * 1.2, 0x2e333a, { cast: false });
    }
    // 木質吧台檯面＋吧台立面
    box(g, 1.5, 0.14, 12.5, dir * 4.4, 1.18, 0, 0xa97a4e, { rough: 0.6 });
    box(g, 0.9, 1.1, 12.5, dir * 4.15, 0.55, 0, 0x24282e);
    for (let i = 0; i < 6; i++) box(g, 0.06, 1.0, 0.16, dir * 4.65, 0.55, -5.5 + i * 2.2, 0xc89b6d, { cast: false });
    // 白色高腳椅
    for (let i = 0; i < 5; i++) {
      const cz = -4.8 + i * 2.4;
      cyl(g, 0.34, 0.34, 0.09, dir * (18 - CAFE_STOOL_U), 0.82, cz, 0xf5f2ea); // 椅面完整在檯面外
      cyl(g, 0.05, 0.05, 0.78, dir * (18 - CAFE_STOOL_U), 0.4, cz, 0x8a949e);
      cyl(g, 0.26, 0.3, 0.05, dir * (18 - CAFE_STOOL_U), 0.04, cz, 0x8a949e);
    }
    // 檯面咖啡杯（白點點咖啡位置對齊 storeProductPos）＋菜單牌
    CAFE_PRODUCTS.forEach((prod, i) => {
      const cz = -3.6 + i * 2.4;
      cyl(g, 0.16, 0.12, 0.24, dir * 4.4, 1.37, cz, 0xf5f2ea);
      cyl(g, 0.145, 0.145, 0.03, dir * 4.4, 1.5, cz, prod.color, { cast: false });
      const tag = textSprite(`${prod.icon} ${prod.label}`, 0.42, 'rgba(20,24,28,0.88)');
      tag.position.set(dir * 4.4, 1.95, cz);
      g.add(tag);
    });
    // 招牌
    const signCanvas = document.createElement('canvas');
    signCanvas.width = 1024; signCanvas.height = 160;
    const sctx = signCanvas.getContext('2d')!;
    sctx.fillStyle = '#1c1f24'; sctx.fillRect(0, 0, 1024, 160);
    sctx.fillStyle = '#c89b6d'; sctx.fillRect(0, 132, 1024, 10);
    sctx.fillStyle = '#ffd9a0';
    sctx.font = '900 78px "PingFang TC","Microsoft JhengHei",sans-serif';
    sctx.textAlign = 'center'; sctx.textBaseline = 'middle';
    sctx.fillText('🤖 MAZY 機器人咖啡', 512, 62);
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex, roughness: 0.4, emissive: 0x9a9a9a, emissiveIntensity: 0.05, // emissive 與貼圖解耦：貼圖失效不整片黑
    });
    this.storeSignMats.push(signMat);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.6, 12), signMat);
    sign.position.set(dir * 4.9, 4.65, 0);
    sign.castShadow = true;
    g.add(sign);
    cyl(parent, 0.12, 0.12, 6.4, HIGHWAY_X + side * 7.8, fy + 3.2, store.z + 24, 0x8a949e);
    parkingPlaque(parent, '🤖 機器人咖啡', 3.4, 0.72, HIGHWAY_X + side * 7.8, fy + 5.95, store.z + 24, side > 0 ? -Math.PI / 2 : Math.PI / 2, 'rgba(28,31,36,0.97)');
    // 暖燈串＋吊燈
    for (let i = 0; i < 9; i++) {
      const bz = -6.4 + i * 1.6;
      const bulb = sphere(g, 0.09, dir * 5.6, 3.15 - Math.abs(i - 4) * 0.05, bz, 0xffd9a0, { cast: false });
      (bulb.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0xffb85c);
      (bulb.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.6;
    }
    const warm = new THREE.PointLight(0xffc98a, 65, 30, 1.4);
    warm.position.set(dir * 3.4, 3.3, 0);
    g.add(warm);
    // 植栽
    for (const pz of [-5.4, 5.4]) {
      cyl(g, 0.42, 0.34, 0.7, dir * 6.3, 0.35, pz, 0x2e333a);
      sphere(g, 0.62, dir * 6.3, 1.25, pz, 0x3e7d4e);
      sphere(g, 0.45, dir * 6.3, 1.7, pz + 0.3, 0x4c9455);
    }
    // 咖啡機＋銀色機器手臂＋MAZY AI 機器人：現成 GLB 模型（vinish.dev
    // "Humanoid Robot"／"Industrial Robot Arm"，CC BY 4.0，署名在 README
    // 與說明頁；手臂改色為銀色、機器人加 MAZY AI 胸屏與藍眼睛）。
    // Mo 2026-12-13：方塊組合不像照片，改抓 3D 模型進來。
    box(g, 1.2, 1.5, 2.2, -dir * 2.6, 0.95, 3.4, 0x2b2f36);
    box(g, 0.9, 0.5, 1.6, -dir * 2.6, 1.95, 3.4, 0x8a949e, { rough: 0.3 });
    // 內側工作檯（機器手臂底座＋濃縮咖啡杯座，照照片的銀色圓柱＋黑滴水盤）
    box(g, 2.6, 0.12, 2.0, dir * 2.4, 1.12, 2.7, 0xa97a4e, { rough: 0.55 });
    box(g, 2.4, 1.05, 1.8, dir * 2.4, 0.55, 2.7, 0x24282e);
    const brewBase = new THREE.Group();
    brewBase.position.set(dir * 2.15, 1.18, 2.7);
    brewBase.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    g.add(brewBase);
    this.brewArm = brewBase;
    // 濃縮咖啡杯組：黑滴水盤、銀圓柱座、玻璃杯分層咖啡、咖啡流柱
    const cupSet = new THREE.Group();
    cupSet.position.set(dir * 3.45, 1.18, 2.7);
    g.add(cupSet);
    roundedBox(cupSet, 0.85, 0.07, 0.85, 0, 0.04, 0, 0x17191d, { radius: 0.18, rough: 0.4 });
    cyl(cupSet, 0.24, 0.26, 0.34, 0, 0.24, 0, 0xb9c0c9, { rough: 0.22 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xdfeaf2, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.35,
    });
    cyl(cupSet, 0.17, 0.11, 0.22, 0, 0.52, 0, 0xffffff, { material: glassMat, cast: false });
    cyl(cupSet, 0.145, 0.1, 0.1, 0, 0.47, 0, 0x2a160b, { cast: false });
    cyl(cupSet, 0.15, 0.14, 0.045, 0, 0.545, 0, 0xc98d54, { cast: false });
    torus(cupSet, 0.09, 0.018, dir * 0.2, 0.52, 0, 0x3a3f46, { ry: Math.PI / 2 });
    // 旁邊白馬克杯＋銀罐（照片右下角）
    cyl(cupSet, 0.15, 0.12, 0.26, dir * 0.15, 0.2, 0.62, 0xf5f2ea);
    torus(cupSet, 0.09, 0.02, dir * 0.32, 0.2, 0.62, 0xf5f2ea, { ry: Math.PI / 2 });
    cyl(cupSet, 0.09, 0.09, 0.24, -dir * 0.3, 0.19, 0.68, 0xb9c0c9, { rough: 0.25 });
    this.coffeeStream = cyl(cupSet, 0.016, 0.012, 0.42, 0, 0.83, 0, 0x6b3a1e, { cast: false });
    (this.coffeeStream.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0x3a1e0c);
    const armTagA = textSprite('🦾 手臂 A：美式／拿鐵', 0.46, 'rgba(58,38,20,0.92)');
    armTagA.position.set(dir * 2.7, 2.52, 2.7);
    g.add(armTagA);
    // 第二座機器手臂（2026-12-16 Mo）：專調抹茶拿鐵／卡布奇諾，
    // 綠色抹茶流柱＋奶泡杯，與 A 座深色咖啡一眼分得出。
    box(g, 2.6, 0.12, 2.0, dir * 2.4, 1.12, -2.7, 0xa97a4e, { rough: 0.55 });
    box(g, 2.4, 1.05, 1.8, dir * 2.4, 0.55, -2.7, 0x24282e);
    const brewBase2 = new THREE.Group();
    brewBase2.position.set(dir * 2.15, 1.18, -2.7);
    brewBase2.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    g.add(brewBase2);
    const cupSet2 = new THREE.Group();
    cupSet2.position.set(dir * 3.45, 1.18, -2.7);
    g.add(cupSet2);
    roundedBox(cupSet2, 0.85, 0.07, 0.85, 0, 0.04, 0, 0x17191d, { radius: 0.18, rough: 0.4 });
    cyl(cupSet2, 0.24, 0.26, 0.34, 0, 0.24, 0, 0xb9c0c9, { rough: 0.22 });
    cyl(cupSet2, 0.17, 0.11, 0.22, 0, 0.52, 0, 0xffffff, { material: glassMat, cast: false });
    cyl(cupSet2, 0.145, 0.1, 0.1, 0, 0.47, 0, 0x4e7d3a, { cast: false }); // 抹茶層
    cyl(cupSet2, 0.15, 0.14, 0.045, 0, 0.545, 0, 0xfff6e8, { cast: false }); // 奶泡層
    torus(cupSet2, 0.09, 0.018, dir * 0.2, 0.52, 0, 0x3a3f46, { ry: Math.PI / 2 });
    // 抹茶粉罐＋奶壺
    cyl(cupSet2, 0.1, 0.1, 0.22, -dir * 0.28, 0.18, 0.62, 0x4e7d3a, { rough: 0.4 });
    cyl(cupSet2, 0.105, 0.105, 0.04, -dir * 0.28, 0.31, 0.62, 0x2b2f36);
    cyl(cupSet2, 0.11, 0.085, 0.2, dir * 0.18, 0.17, 0.64, 0xc8ccd2, { rough: 0.22 });
    this.coffeeStream2 = cyl(cupSet2, 0.016, 0.012, 0.42, 0, 0.83, 0, 0x6fae6a, { cast: false });
    (this.coffeeStream2.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0x2e4a22);
    const armTagB = textSprite('🦾 手臂 B：抹茶拿鐵／卡布奇諾', 0.46, 'rgba(38,70,36,0.92)');
    armTagB.position.set(dir * 2.7, 2.52, -2.7);
    g.add(armTagB);
    // MAZY AI 機器人服務員錨點（GLB 非同步載入後掛上）
    const robot = new THREE.Group();
    robot.position.set(dir * 2.95, 0, -0.2);
    robot.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    g.add(robot);
    this.robotWaveArm = robot;
    void this.loadRobotModels(robot, brewBase, brewBase2);
    const hello = textSprite('👋 歡迎光臨！來杯咖啡嗎？', 0.62, 'rgba(28,31,36,0.92)');
    hello.position.set(dir * 2.6, 3.05, -0.2);
    g.add(hello);
  }

  /** 載入機器人＋咖啡手臂 GLB，改色並加 MAZY AI 胸屏／藍眼睛／五指。 */
  private async loadRobotModels(robotAnchor: THREE.Group, armAnchor: THREE.Group, armAnchor2: THREE.Group): Promise<void> {
    const loader = new GLTFLoader();
    try {
      const [robot, armGltf] = await Promise.all([
        this.loadMazyRobot(),
        loader.loadAsync('assets/models/coffee_robot_arm.glb'),
      ]);
      // --- MAZY AI 機器人（白色烤漆、藍發光） ---
      robot.scale.set(1.45, 1.08, 1.45);
      robot.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const sm = m as THREE.MeshStandardMaterial;
          // 全域材質保險：拿掉法線圖、金屬度封頂、平面保險色與貼圖解耦
          sm.normalMap = null; sm.metalnessMap = null; sm.roughnessMap = null;
          sm.metalness = Math.min(sm.metalness, 0.12);
          if (sm.map) {
            const robotFallback: Record<string, number> = {
              Paint_White: 0xf2f5f7, Paint_Grey: 0x9aa4ae,
              Plastic_Dark: 0x3a4048, Rubber: 0x2c3036,
            };
            sm.emissive = new THREE.Color(robotFallback[sm.name] ?? 0xd8dde2);
            sm.emissiveMap = null;
            sm.emissiveIntensity = 0.07;
            sm.color.setHex(0xffffff);
          }
          if (sm.name === 'Paint_White') { sm.roughness = 0.32; sm.metalness = 0.02; }
          if (sm.name === 'Light_Blue') {
            sm.emissive = new THREE.Color(0x1e9be0);
            sm.emissiveMap = null;
            sm.emissiveIntensity = 2.4;
          }
          if (sm.name === 'Glass_Dark') { sm.roughness = 0.06; sm.metalness = 0.12; }
          sm.needsUpdate = true;
        }
      });
      robotAnchor.add(robot);
      for (const name of ['Head', 'Torso', 'Upper_Arm_L', 'Forearm_L', 'Hand_L',
        'Upper_Arm_R', 'Forearm_R', 'Hand_R']) {
        const node = robot.getObjectByName(name);
        if (node) this.robotJoints[name] = node;
      }
      // 胸前黑屏 MAZY AI（照照片：黑底、藍白發光字）
      const chestCanvas = document.createElement('canvas');
      chestCanvas.width = 256; chestCanvas.height = 224;
      const cctx = chestCanvas.getContext('2d')!;
      cctx.fillStyle = '#05080f';
      cctx.beginPath();
      cctx.roundRect(4, 4, 248, 216, 26);
      cctx.fill();
      cctx.textAlign = 'center';
      cctx.shadowColor = '#2ea8dd'; cctx.shadowBlur = 18;
      cctx.fillStyle = '#bfe9ff';
      cctx.font = '700 44px sans-serif';
      cctx.fillText('MAZY', 128, 82);
      cctx.font = '900 92px sans-serif';
      cctx.fillStyle = '#eaf7ff';
      cctx.fillText('AI', 128, 178);
      const chestTex = new THREE.CanvasTexture(chestCanvas);
      chestTex.colorSpace = THREE.SRGBColorSpace;
      const chest = new THREE.Mesh(
        new THREE.PlaneGeometry(0.27, 0.235),
        new THREE.MeshStandardMaterial({
          map: chestTex, roughness: 0.25, emissive: 0xffffff,
          emissiveMap: chestTex, emissiveIntensity: 0.85,
        }),
      );
      chest.position.set(0, 0.3, 0.148);
      this.robotJoints.Torso?.add(chest);
      // 面罩上兩顆發光藍圓眼睛（照照片的同心圓光暈）
      const eyeMat = new THREE.MeshStandardMaterial({
        color: 0x9fe4ff, emissive: 0x1e9be0, emissiveIntensity: 5.0, roughness: 0.2,
      });
      for (const ex of [-0.047, 0.047]) {
        const eye = new THREE.Mesh(new THREE.CircleGeometry(0.03, 24), eyeMat);
        eye.position.set(ex, 0.135, 0.119);
        this.robotJoints.Head?.add(eye);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.006, 8, 28), eyeMat);
        ring.position.set(ex, 0.135, 0.118);
        this.robotJoints.Head?.add(ring);
      }
      // 揮手手掌補五指（白指節＋銀關節，照照片）
      const hand = this.robotJoints.Hand_L;
      if (hand) {
        const fingerLens = [0.085, 0.115, 0.125, 0.11, 0.09];
        fingerLens.forEach((len, i) => {
          const fx = -0.036 + i * 0.018;
          const seg1 = cyl(hand, 0.0075, 0.0085, len * 0.55, fx, -0.17 - len * 0.27, 0.01, 0xf5f7fa, { rough: 0.25 });
          seg1.rotation.z = (i - 2) * 0.09;
          sphere(hand, 0.009, fx + (i - 2) * 0.004, -0.17 - len * 0.55, 0.01, 0x9aa4b0, { rough: 0.3 });
          const seg2 = cyl(hand, 0.0065, 0.0075, len * 0.45, fx + (i - 2) * 0.007, -0.17 - len * 0.78, 0.01, 0xf5f7fa, { rough: 0.25 });
          seg2.rotation.z = (i - 2) * 0.13;
          sphere(hand, 0.008, fx + (i - 2) * 0.01, -0.17 - len, 0.01, 0xf5f7fa, { rough: 0.25 });
        });
      }
      // 另一手托盤＋咖啡杯
      const handR = this.robotJoints.Hand_R;
      if (handR) {
        const tray = cyl(handR, 0.11, 0.11, 0.014, 0, -0.2, 0.05, 0xc8ccd2, { rough: 0.25 });
        tray.rotation.x = 0.9;
        cyl(handR, 0.055, 0.042, 0.09, 0, -0.145, 0.05, 0xf5f2ea);
        cyl(handR, 0.048, 0.048, 0.015, 0, -0.105, 0.05, 0x6b3a1e, { cast: false });
      }
      // --- 銀色咖啡機器手臂（原橘色改銀色金屬，照照片） ---
      const arm = armGltf.scene;
      arm.scale.setScalar(1.02);
      arm.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const sm = m as THREE.MeshStandardMaterial;
          if (sm.name === 'Paint_Orange' || sm.name === 'Hazard' || sm.name === 'Decal_Arm') {
            sm.map = null;
            sm.color = new THREE.Color(0xc9ced6);
            sm.metalness = 0.35;
            sm.roughness = 0.3;
            sm.emissive = new THREE.Color(0x1c2026);
            sm.needsUpdate = true;
          }
          if (sm.name === 'Paint_Grey' || sm.name === 'Steel_Dark') { sm.map = null; sm.color = new THREE.Color(sm.name === 'Paint_Grey' ? 0xd4d9e0 : 0x565d66); sm.metalness = 0.35; sm.roughness = 0.3; sm.emissive = new THREE.Color(0x14181e); sm.needsUpdate = true; }
          if (sm.name === 'Plastic_Dark' || sm.name === 'Rubber') {
            sm.map = null; sm.normalMap = null;
            sm.color = new THREE.Color(sm.name === 'Rubber' ? 0x2c3036 : 0x3a4048);
            sm.metalness = 0.05; sm.roughness = 0.6;
            sm.emissive = new THREE.Color(sm.name === 'Rubber' ? 0x14171b : 0x1a1e24);
            sm.emissiveMap = null; sm.needsUpdate = true;
          }
          if (sm.name === 'Light_Blue') {
            sm.emissive = new THREE.Color(0x1e9be0);
            sm.emissiveMap = null;
            sm.emissiveIntensity = 2.0;
          }
        }
      });
      normalizeImportedModel(arm, { preserveColor: true, emissiveIntensity: 0.12, maxMetalness: 0.35 });
      armAnchor.add(arm);
      for (const name of ['Turret', 'Upper_Arm', 'Forearm', 'Wrist', 'Gripper', 'Finger_L', 'Finger_R']) {
        const node = arm.getObjectByName(name);
        if (node) this.brewJoints[name] = node;
      }
      // 夾爪夾住咖啡手柄（黑把手＋銀粉碗，照照片）
      const gripper = this.brewJoints.Gripper;
      if (gripper) {
        cyl(gripper, 0.075, 0.06, 0.07, 0, -0.07, 0.1, 0xb9c0c9, { rough: 0.22 });
        const handle = cyl(gripper, 0.028, 0.038, 0.34, 0, -0.05, 0.32, 0x17191d, { rough: 0.45 });
        handle.rotation.x = Math.PI / 2 - 0.18;
        sphere(gripper, 0.045, 0, -0.02, 0.48, 0x17191d, { rough: 0.4 });
        cyl(gripper, 0.05, 0.035, 0.09, 0, 0.05, 0.1, 0x2b2f36, { rough: 0.4 }); // 壓粉器黑頭
      }
      this.coffeeArmCount = 1;
      // 第二座手臂：同一 CC BY 模型複本，夾奶壺打奶泡／倒抹茶
      const arm2 = arm.clone(true);
      armAnchor2.add(arm2);
      for (const name of ['Turret', 'Upper_Arm', 'Forearm', 'Wrist', 'Gripper', 'Finger_L', 'Finger_R']) {
        const node = arm2.getObjectByName(name);
        if (node) this.brewJoints2[name] = node;
      }
      const gripper2 = this.brewJoints2.Gripper;
      if (gripper2) {
        cyl(gripper2, 0.085, 0.065, 0.16, 0, -0.1, 0.12, 0xc8ccd2, { rough: 0.22 }); // 拉花奶壺
        torus(gripper2, 0.055, 0.012, 0, -0.08, 0.24, 0x8a949e, { ry: Math.PI / 2 });
        cyl(gripper2, 0.04, 0.055, 0.07, 0, -0.2, 0.12, 0xfff6e8, { cast: false }); // 奶泡
      }
      this.coffeeArmCount = 2;
    } catch (err) {
      console.error('[journey] 機器人模型載入失敗', err);
    }
  }

  /** 全家／7-Eleven 機器人店員（2026-12-16 Mo）：CC BY 機器人模型，
   *  胸屏寫店名、店色眼睛，站在櫃檯後揮手。 */
  private async loadStoreClerk(anchor: THREE.Group, store: HighwayStoreDef): Promise<void> {
    try {
      const robot = await this.loadMazyRobot();
      robot.scale.set(1.45, 1.08, 1.45);
      robot.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const fixed = mats.map((m) => {
          const sm = (m as THREE.MeshStandardMaterial).clone();
          normalizeImportedMaterial(sm, { preserveColor: true, emissiveIntensity: 0.07 });
          sm.roughness = Math.max(sm.roughness, 0.32);
          if (sm.map) {
            // 同商店：保險色與貼圖解耦，貼圖失效不黑身
            const robotFallback: Record<string, number> = {
              Paint_White: 0xf2f5f7, Paint_Grey: 0x9aa4ae,
              Plastic_Dark: 0x3a4048, Rubber: 0x2c3036,
            };
            sm.emissive = new THREE.Color(robotFallback[sm.name] ?? 0xd8dde2);
            sm.emissiveMap = null;
            sm.emissiveIntensity = 0.07;
            sm.color.setHex(0xffffff);
          } else if (sm.color.getHex() === 0x000000) sm.color.setHex(0xf2f5f7);
          if (sm.name === 'Paint_White') { sm.roughness = 0.32; sm.metalness = 0.02; }
          if (sm.name === 'Light_Blue') {
            sm.emissive = new THREE.Color(store.accent);
            sm.emissiveMap = null;
            sm.emissiveIntensity = 2.2;
          }
          sm.needsUpdate = true;
          return sm;
        });
        mesh.material = Array.isArray(mesh.material) ? fixed : fixed[0];
      });
      anchor.add(robot);
      const joints: Record<string, THREE.Object3D> = {};
      for (const name of ['Head', 'Torso', 'Upper_Arm_L', 'Forearm_L', 'Hand_L',
        'Upper_Arm_R', 'Forearm_R', 'Hand_R']) {
        const node = robot.getObjectByName(name);
        if (node) joints[name] = node;
      }
      // 胸屏：店色底＋店名＋AI 店員
      const chestCanvas = document.createElement('canvas');
      chestCanvas.width = 256; chestCanvas.height = 224;
      const cctx = chestCanvas.getContext('2d')!;
      cctx.fillStyle = store.id === 'familymart' ? '#063d24' : '#4a2408';
      cctx.beginPath(); cctx.roundRect(4, 4, 248, 216, 26); cctx.fill();
      cctx.textAlign = 'center';
      cctx.fillStyle = '#ffffff';
      cctx.font = '900 52px "PingFang TC","Microsoft JhengHei",sans-serif';
      cctx.fillText(store.shortName, 128, 92);
      cctx.font = '700 44px "PingFang TC","Microsoft JhengHei",sans-serif';
      cctx.fillStyle = '#ffe9b8';
      cctx.fillText('AI 店員', 128, 162);
      const chestTex = new THREE.CanvasTexture(chestCanvas);
      chestTex.colorSpace = THREE.SRGBColorSpace;
      const chest = new THREE.Mesh(
        new THREE.PlaneGeometry(0.27, 0.235),
        new THREE.MeshStandardMaterial({ map: chestTex, roughness: 0.25, emissive: 0xffffff, emissiveMap: chestTex, emissiveIntensity: 0.85 }),
      );
      chest.position.set(0, 0.3, 0.148);
      joints.Torso?.add(chest);
      const eyeMat = new THREE.MeshStandardMaterial({
        color: 0xffffff, emissive: store.accent, emissiveIntensity: 4.0, roughness: 0.2,
      });
      for (const ex of [-0.047, 0.047]) {
        const eye = new THREE.Mesh(new THREE.CircleGeometry(0.03, 24), eyeMat);
        eye.position.set(ex, 0.135, 0.119);
        joints.Head?.add(eye);
      }
      this.clerkJoints.push({ joints, phase: store.id === 'familymart' ? 0 : 2.4 });
      this.robotClerkCount++;
    } catch (err) {
      console.error('[journey] 機器人店員載入失敗', err);
    }
  }

  /** 車是否停在某間便利商店停車區（可下車買東西）。 */
  public storeParkingAt(x: number, z: number): HighwayStoreDef | null {
    for (const store of HIGHWAY_STORES) {
      const off = (x - HIGHWAY_X) * store.side;
      if (off > 3.4 && off < 15 && Math.abs(z - store.z) < 17) return store;
    }
    return null;
  }

  /** 前方／附近的便利商店（駕駛提示用）。 */
  public nearbyStore(z: number, returning = false): { store: HighwayStoreDef; aheadM: number } | null {
    for (const store of HIGHWAY_STORES) {
      const ahead = returning ? store.z - z : z - store.z;
      if (ahead > -20 && ahead < 110) return { store, aheadM: Math.max(0, ahead) };
    }
    return null;
  }

  public buyProduct(productId: string): StoreProductDef | null {
    const prod = ALL_STORE_PRODUCTS.find((p) => p.id === productId);
    if (!prod) return null;
    this.purchased.set(productId, (this.purchased.get(productId) ?? 0) + 1);
    if (this.shopOpenStore) this.renderShop();
    return prod;
  }

  public cartOf(storeId: string): Map<string, number> {
    let c = this.carts.get(storeId);
    if (!c) { c = new Map(); this.carts.set(storeId, c); }
    return c;
  }
  public cartTotals(storeId: string): { count: number; total: number } {
    let count = 0, total = 0;
    for (const [id, n] of this.cartOf(storeId)) {
      const prod = ALL_STORE_PRODUCTS.find((p) => p.id === id);
      if (prod) { count += n; total += prod.price * n; }
    }
    return { count, total };
  }
  /** 加進購物籃（每樣上限 9，避免連點誤買爆量）。 */
  public addToCart(storeId: string, productId: string, delta = 1): StoreProductDef | null {
    const prod = ALL_STORE_PRODUCTS.find((p) => p.id === productId);
    if (!prod) return null;
    const cart = this.cartOf(storeId);
    const next = Math.max(0, Math.min(9, (cart.get(productId) ?? 0) + delta));
    if (next === 0) cart.delete(productId); else cart.set(productId, next);
    if (this.shopOpenStore) this.renderShop();
    return prod;
  }
  /** 櫃檯結帳：籃內商品一次入車上庫存，回傳收據文字；空籃回 null。 */
  public checkout(storeId: string): string | null {
    const { count, total } = this.cartTotals(storeId);
    if (!count) return null;
    const lines: string[] = [];
    for (const [id, n] of this.cartOf(storeId)) {
      const prod = ALL_STORE_PRODUCTS.find((p) => p.id === id)!;
      this.purchased.set(id, (this.purchased.get(id) ?? 0) + n);
      lines.push(`${prod.icon}${prod.label}×${n}`);
    }
    this.cartOf(storeId).clear();
    const store = HIGHWAY_STORES.find((s) => s.id === storeId);
    this.lastReceipt = `🧾 ${store?.shortName ?? ''}結帳完成：${lines.join('、')}，共 ${count} 樣 NT$${total}，已放進車上庫存`;
    this.lastReceiptStore = storeId;
    if (this.shopOpenStore) this.renderShop();
    return this.lastReceipt;
  }

  public purchasedSummary(): string {
    return ALL_STORE_PRODUCTS
      .filter((p) => (this.purchased.get(p.id) ?? 0) > 0)
      .map((p) => `${p.icon}${p.label}×${this.purchased.get(p.id)}`)
      .join('、');
  }

  /** 到營地吃一樣買來的東西。 */
  public eatOne(): StoreProductDef | null {
    for (const prod of ALL_STORE_PRODUCTS) {
      const n = this.purchased.get(prod.id) ?? 0;
      if (n > 0) {
        if (n === 1) this.purchased.delete(prod.id);
        else this.purchased.set(prod.id, n - 1);
        return prod;
      }
    }
    return null;
  }

  public openShop(storeId: string): void {
    this.shopOpenStore = storeId;
    this.renderShop();
    this.shopEl.style.display = 'flex';
  }

  public closeShop(): void {
    this.shopOpenStore = null;
    if (this.shopEl) this.shopEl.style.display = 'none';
  }

  public get shopOpen(): boolean { return this.shopOpenStore !== null; }

  private renderShop(): void {
    const store = HIGHWAY_STORES.find((s) => s.id === this.shopOpenStore);
    if (!store) return;
    const cafe = store.kind === 'cafe';
    const { count, total } = this.cartTotals(store.id);
    const rows = store.products.map((prod) => {
      const owned = this.purchased.get(prod.id) ?? 0;
      const inCart = this.cartOf(store.id).get(prod.id) ?? 0;
      const qty = cafe ? '' :
        `<span style="display:flex;align-items:center;gap:6px;flex:none">` +
        `<button type="button" data-shop-dec="${prod.id}" aria-label="減少${prod.label}" style="width:44px;height:44px;border-radius:50%;border:2px solid rgba(255,240,200,.7);background:transparent;color:#fff6e0;font:800 22px/1 sans-serif;cursor:pointer;touch-action:manipulation">−</button>` +
        `<span style="min-width:26px;text-align:center;font-size:19px">${inCart}</span>` +
        `<button type="button" data-shop-inc="${prod.id}" aria-label="加入${prod.label}" style="width:44px;height:44px;border-radius:50%;border:none;background:#2e9e7b;color:#fff;font:800 22px/1 sans-serif;cursor:pointer;touch-action:manipulation">＋</button></span>`;
      return `<div style="display:flex;align-items:center;gap:12px;width:100%;min-height:56px;padding:10px 14px;border:1px solid rgba(255,240,200,.4);border-radius:14px;background:rgba(255,248,234,.1);color:#fff6e0;font:700 17px sans-serif;text-align:left;box-sizing:border-box">` +
        `<span style="font-size:28px">${prod.icon}</span><span style="flex:1">${prod.label}` +
        (owned ? `<span style="display:block;font-size:13px;color:#a8f0c8">已買 ${owned} 份（在車上庫存）</span>` : '') +
        (inCart ? `<span style="display:block;font-size:13px;color:#ffe1a8">購物籃 ${inCart} 份</span>` : '') +
        `</span><span>NT$${prod.price}</span>${qty}` +
        (cafe ? `<button type="button" data-shop-buy="${prod.id}" style="background:#2e9e7b;border:none;border-radius:999px;padding:12px 18px;color:#fff;font:700 16px sans-serif;cursor:pointer;touch-action:manipulation">點一杯</button>` : '') +
        `</div>`;
    }).join('');
    const footer = cafe ? '' :
      `<div style="flex:none;padding:10px 20px 18px;border-top:1px solid rgba(255,240,200,.35)">` +
      (this.lastReceipt && this.lastReceiptStore === store.id ? `<div style="padding-bottom:8px;color:#a8f0c8;font:700 15px sans-serif">${this.lastReceipt}</div>` : '') +
      `<div style="display:flex;align-items:center;gap:12px">` +
      `<div style="flex:1;font:800 18px sans-serif">🧺 購物籃 ${count} 樣・NT$${total}</div>` +
      `<button id="journey-shop-checkout" type="button" ${count ? '' : 'disabled'} style="min-height:52px;padding:12px 26px;border:none;border-radius:999px;background:${count ? '#2e9e7b' : 'rgba(255,255,255,.25)'};color:#fff;font:800 18px sans-serif;cursor:${count ? 'pointer' : 'default'};touch-action:manipulation">🧾 結帳</button></div></div>`;
    this.shopEl.innerHTML =
      `<div style="flex:none;display:flex;align-items:center;gap:10px;padding:16px 20px 8px">` +
      `<div style="font-size:23px;font-weight:800;flex:1">🏪 ${store.name}</div>` +
      `<button id="journey-shop-close" type="button" aria-label="關閉購物選單" style="width:44px;height:44px;border-radius:50%;border:2px solid rgba(255,240,200,.75);background:rgba(255,246,224,.16);color:#fff6e0;font:700 20px/1 sans-serif;cursor:pointer;touch-action:manipulation">✕</button></div>` +
      `<div style="flex:none;padding:0 20px 10px;color:#ffffff">${cafe ? '點一杯，機器人現做。也可以白點指檯面咖啡杯直接點。' : '用 ＋／− 把商品放進購物籃，在這裡結帳才會進車上庫存；也可以白點指貨架商品加入購物籃，再回櫃檯結帳。'}</div>` +
      `<div style="flex:1;min-height:0;display:grid;gap:10px;padding:4px 20px 18px;overflow-y:auto;align-content:start">${rows}</div>` + footer;
    this.shopEl.querySelector('#journey-shop-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeShop();
    });
    const wire = (sel: string, fn: (id: string) => void) => {
      this.shopEl.querySelectorAll<HTMLButtonElement>(sel).forEach((btn) => {
        btn.addEventListener('pointerdown', (e) => e.stopPropagation());
        btn.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
        btn.addEventListener('click', (e) => { e.stopPropagation(); fn(btn.dataset.shopInc ?? btn.dataset.shopDec ?? btn.dataset.shopBuy!); });
      });
    };
    wire('button[data-shop-inc]', (id) => { this.lastReceipt = ''; this.addToCart(store.id, id, 1); });
    wire('button[data-shop-dec]', (id) => this.addToCart(store.id, id, -1));
    wire('button[data-shop-buy]', (id) => {
      const prod = this.buyProduct(id);
      if (prod) this.showSubtitle(`${prod.icon} 買了${prod.label} NT$${prod.price} — 放進車上庫存`, 3000);
    });
    this.shopEl.querySelector('#journey-shop-checkout')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const receipt = this.checkout(store.id);
      if (receipt) this.showSubtitle(receipt, 4600);
    });
  }

  /** 只顯示當前階段的佈景，避免客廳／車庫／公路全程佔渲染（iPad 效能）。 */
  /** 玩家/車目前位置：公路佈景只在公路與聯絡小路一帶顯示，
   *  開進海岸路後公路草地平面不再蓋住營地東邊地形；聯絡小路
   *  本身常駐，營地回望看得到它接進海岸路。 */
  public setFocus(x: number, z: number): void {
    if (Math.abs(x - this.focusX) < 2 && Math.abs(z - this.focusZ) < 2) return;
    this.focusX = x;
    this.focusZ = z;
    this.applyVisibility();
  }

  /** 建立分段索引：量每個直接子物件的世界包圍盒中心與跨度。 */
  private buildChunks(group: THREE.Group): { obj: THREE.Object3D; cx: number; cz: number; span: number }[] {
    const destSignObjs = new Set<THREE.Object3D>();
    for (const signs of this.destSigns.values()) for (const s of signs) destSignObjs.add(s);
    const chunks: { obj: THREE.Object3D; cx: number; cz: number; span: number }[] = [];
    const box3 = new THREE.Box3();
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    group.updateMatrixWorld(true);
    for (const obj of group.children) {
      if (destSignObjs.has(obj)) continue; // 目的地牌由 setDestination 控制顯示
      if (obj === this.coastalCamp.group) continue; // 濱海營地本體永遠顯示
      box3.setFromObject(obj);
      if (box3.isEmpty()) continue;
      box3.getCenter(center);
      box3.getSize(size);
      chunks.push({ obj, cx: center.x, cz: center.z, span: Math.max(size.x, size.z) });
    }
    return chunks;
  }

  /** 依焦點距離開關分段：跨度大的長條幾何（路面／海面）永遠顯示。 */
  private applyChunks(
    chunks: { obj: THREE.Object3D; cx: number; cz: number; span: number }[],
    radius: number,
  ): number {
    let visible = 0;
    for (const c of chunks) {
      const dist = Math.hypot(c.cx - this.focusX, c.cz - this.focusZ) - c.span / 2;
      const show = c.span > 260 || dist < radius;
      if (c.obj.visible !== show) c.obj.visible = show;
      if (show) visible++;
    }
    return visible;
  }

  /** 效能驗證：公路分段目前顯示／總數。 */
  public highwayVisibleInfo(): { visibleChunks: number; totalChunks: number } {
    return { visibleChunks: this.highwayVisibleChunks, totalChunks: this.highwayTotalChunks };
  }

  private applyVisibility(): void {
    const inLiving = this.isLivingStage();
    if (this.livingGroup) this.livingGroup.visible = inLiving;
    // 客廳電視：進客廳（沙發／站立／回客廳）自動靜音循環播放介紹影片；
    // 離開客廳就暫停。放大面板開著時不干預使用者的播放／聲音選擇。
    if (inLiving) {
      if (!this.tvVideoOpen) this.ensureLivingTvPlayback();
    } else if (this.tvVideoOpen || (this.tvVideoEl && !this.tvVideoEl.paused)) {
      this.suspendTvVideo();
    }
    const nearHighway = this.focusX > 124 || this.focusZ < -170;
    if (this.garageGroup) {
      this.garageGroup.visible = this.stage === 'garage' ||
        ((this.stage === 'highway' || this.stage === 'returning') && nearHighway && this.focusZ > -240);
    }
    if (this.highwayGroup) {
      // 濱海營地在公路段：抵達後人在營地也要看得見營地/公路佈景
      const atCoastal = inCoastalCamp(this.focusX, this.focusZ);
      this.highwayGroup.visible = ((this.stage === 'garage' || this.stage === 'highway' || this.stage === 'returning') && nearHighway) ||
        (this.stage === 'arrived' && atCoastal);
      if (this.highwayGroup.visible) {
        if (!this.highwayChunks) this.highwayChunks = this.buildChunks(this.highwayGroup);
        this.highwayVisibleChunks = this.applyChunks(this.highwayChunks, 280);
        this.highwayTotalChunks = this.highwayChunks.length;
      }
    }
    if (this.connectorGroup) {
      this.connectorGroup.visible = true;
      if (!this.connectorChunks) this.connectorChunks = this.buildChunks(this.connectorGroup);
      this.applyChunks(this.connectorChunks, 300);
    }
    this.updateStoreGlbLifecycle();
    // 濱海營地抵達後 highwayGroup 仍要顯示，父 group 不能整組關掉
    this.group.visible = this.isActive() || !!this.highwayGroup?.visible;
  }

  // ---------- 流程 ----------
  public setDestination(dest: string): void {
    this.destination = destinationDef(dest).id;
    for (const [id, signs] of this.destSigns) {
      for (const sign of signs) sign.visible = id === this.destination;
    }
    this.setPhotoHighlight(null);
  }

  private setPhotoHighlight(dest: string | null): void {
    for (const d of JOURNEY_DESTINATIONS.map((x) => x.id)) {
      const holder = this.photoChoice.get(d);
      const glow = this.photoGlow.get(d);
      const on = d === dest;
      if (holder) holder.scale.setScalar(on ? 1.13 : 1);
      if (glow) (glow.material as THREE.MeshBasicMaterial).opacity = on ? 0.55 : 0;
    }
  }

  public reset(): void {
    this.stage = 'none';
    this.setDestination('beach');
    this.applyVisibility();
    this.carrying = null;
    this.selected = new Set();
    this.outfit = new Set();
    this.onOutfitChange?.([]);
    this.selectionOpen = false;
    this.selectionConfirmed = false;
    this.focusedItemId = null;
    this.gearSelectionEl.style.display = 'none';
    this.outfitOpen = false;
    this.outfitConfirmed = false;
    this.outfitEl.style.display = 'none';
    this.reselectBtnEl.style.display = 'none';
    this.loaded.clear();
    this.purchased.clear();
    this.carts.clear();
    this.lastReceipt = '';
    this.lastReceiptStore = null;
    this.closeShop();
    this.doorOpening = false;
    this.doorOpen01 = 0;
    this.garageDoorCloseWait = 0;
    this.garageDoor.position.y = JOURNEY_FLOOR_Y + 1.7;
    for (const d of this.storeDoors.values()) { d.open01 = 0; d.target = 0; }
    for (const item of JOURNEY_ITEMS) {
      const shelf = this.shelfModels.get(item.id);
      if (shelf) {
        shelf.visible = true;
        const label = shelf.userData.label as THREE.Sprite | undefined;
        if (label) label.visible = true;
      }
      const loadedModel = this.loadedModels.get(item.id);
      if (loadedModel) loadedModel.visible = false;
      const straps = this.loadedStraps.get(item.id);
      if (straps) straps.visible = false;
    }
    this.setCarryVisual(null);
    this.checklistAllowed = false;
    this.checklistCollapsed = false;
    this.applyChecklistVisibility();
    this.hideSubtitle();
  }

  public beginAtSofa(): void {
    this.reset();
    this.stage = 'sofa';
    this.applyVisibility();
    this.showSubtitle('週末的早晨，陽光正好…好想去露營啊 ☀', 5200);
  }

  public standUp(): void {
    this.stage = 'living';
    this.applyVisibility();
    if (this.outfitConfirmed) {
      this.showSubtitle('個人裝備準備好了 — 現在選目的地：海邊或山上，選好去車庫裝露營器材 📷', 5600);
    } else {
      this.showSubtitle('先點左邊選擇男女主角，勾選個人服裝與隨身裝備；確認後再選目的地 👕', 5600);
    }
  }

  public selectedItems(): JourneyItemDef[] {
    return JOURNEY_ITEMS.filter((item) => this.selected.has(item.id));
  }

  public setSelectedItems(ids: Iterable<string>): void {
    const valid = new Set(JOURNEY_ITEMS.map((item) => item.id));
    this.selected = new Set([...ids].filter((id) => valid.has(id)));
    this.renderGearSelection();
    this.renderChecklist();
  }

  private openGearSelection(): void {
    this.selectionOpen = true;
    this.selectionConfirmed = false;
    this.renderGearSelection();
    this.gearSelectionEl.style.display = 'flex';
    this.applyChecklistVisibility();
    this.updateReselectVisibility();
  }

  public confirmGearSelection(): boolean {
    if (!this.outfitConfirmed || this.stage !== 'garage') {
      this.showSubtitle('流程：客廳個人裝備 → 選擇目的地 → 車庫裝露營器材 👕📷🧳', 3600);
      return false;
    }
    if (this.selected.size === 0) {
      this.showSubtitle('至少勾選一樣器材再出發 🧳', 3200);
      return false;
    }
    const removed = [...this.loaded].filter((id) => !this.selected.has(id));
    for (const id of removed) this.restoreLoadedItem(id);
    if (removed.length) this.onLoadedGearRemoved?.(removed);
    this.selectionOpen = false;
    this.selectionConfirmed = true;
    this.gearSelectionEl.style.display = 'none';
    this.renderChecklist();
    this.applyChecklistVisibility();
    this.showSubtitle(`已勾選 ${this.selected.size} 樣器材 — 照清單找器材，白點指到就直接放上車 🧳`, 5200);
    this.updateReselectVisibility();
    return true;
  }

  /** 進車門／車廂時收起器材勾選面板，不讓面板擋住車門點按與畫面。 */
  public hideGearSelectionPanel(): void {
    if (!this.selectionOpen) return;
    this.selectionOpen = false;
    this.gearSelectionEl.style.display = 'none';
    this.applyChecklistVisibility();
    this.updateReselectVisibility();
  }

  private renderGearSelection(): void {
    const rows = JOURNEY_ITEMS.map((item) => {
      const checked = this.selected.has(item.id) ? ' checked' : '';
      return `<label class="gear-choice"><input type="checkbox" data-journey-gear="${item.id}"${checked}>` +
        `<span style="font-size:24px">${item.icon}</span><span style="flex:1">${item.label}` +
        `<span style="display:block;font-size:12px;font-weight:500;color:#ffffff">車庫：${item.storageHint}・上車：${item.loadSpot}</span></span></label>`;
    }).join('');
    this.gearSelectionEl.innerHTML =
      `<div style="flex:none;padding:18px 20px 10px"><div style="font-size:24px;font-weight:800">🧳 車庫：勾選要裝上車的露營器材</div>` +
      `<div style="color:#ffffff;margin-top:4px">目的地已選好；新入庫器材會自動出現在這裡，確認後照清單裝上車。</div>` +
      `<div style="display:flex;gap:8px;margin-top:12px">` +
      `<button id="journey-gear-all" type="button" style="min-height:44px;padding:8px 16px;border-radius:999px;border:1.5px solid #000000;background:transparent;color:#ffffff;font:700 15px sans-serif;cursor:pointer">全部勾選</button>` +
      `<button id="journey-gear-none" type="button" style="min-height:44px;padding:8px 16px;border-radius:999px;border:1.5px solid #000000;background:transparent;color:#ffffff;font:700 15px sans-serif;cursor:pointer">全部取消</button>` +
      `<div id="journey-gear-count" style="margin-left:auto;align-self:center;color:#a8f0c8;font-weight:800">已勾選 ${this.selected.size}/${JOURNEY_ITEMS.length}</div></div></div>` +
      `<div style="flex:1;min-height:0;overflow-y:auto;padding:8px 20px">` +
      `<div style="font-size:18px;font-weight:800;margin:2px 0 8px">⛺ 露營器材</div>` +
      `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;align-content:start">${rows}</div></div>` +
      `<div style="flex:none;padding:14px 56px 18px 20px;text-align:right">` +
      `<button id="journey-gear-confirm" type="button" style="min-height:54px;padding:12px 24px;border-radius:999px;border:1.5px solid #000000;background:#2e9e7b;color:white;font:800 18px sans-serif;cursor:pointer;touch-action:manipulation">確認器材，開始裝車</button></div>`;
    this.gearSelectionEl.querySelectorAll<HTMLInputElement>('input[data-journey-gear]').forEach((input) => {
      input.addEventListener('change', () => {
        if (input.checked) this.selected.add(input.dataset.journeyGear!);
        else this.selected.delete(input.dataset.journeyGear!);
        const count = this.gearSelectionEl.querySelector('#journey-gear-count');
        if (count) count.textContent = `已勾選 ${this.selected.size}/${JOURNEY_ITEMS.length}`;
      });
    });
    this.gearSelectionEl.querySelector('#journey-gear-all')?.addEventListener('click', () => {
      this.selected = new Set(JOURNEY_ITEMS.map((item) => item.id));
      this.renderGearSelection();
    });
    this.gearSelectionEl.querySelector('#journey-gear-none')?.addEventListener('click', () => {
      this.selected.clear();
      this.renderGearSelection();
    });
    this.gearSelectionEl.querySelector('#journey-gear-confirm')?.addEventListener('click', () => {
      this.confirmGearSelection();
    });
  }

  /** 客廳點男女主角：跳出服飾選單勾選（2026-12-15 Mo）。 */
  public openOutfitSelection(heroLabel: string): void {
    this.outfitOpen = true;
    const rowOf = (item: { id: string; label: string; icon: string; hint: string }): string => {
      const checked = this.outfit.has(item.id) ? ' checked' : '';
      return `<label class="gear-choice"><input type="checkbox" data-outfit="${item.id}"${checked}>` +
        `<span style="font-size:24px">${item.icon}</span><span style="flex:1">${item.label}` +
        `<span style="display:block;font-size:12px;font-weight:500;color:#ffffff">${item.hint}</span></span></label>`;
    };
    const outfitRows = OUTFIT_ITEMS.map(rowOf).join('');
    const carryRows = CARRY_ITEMS.map(rowOf).join('');
    this.outfitEl.innerHTML =
      `<div style="flex:none;padding:18px 20px 10px"><div style="font-size:24px;font-weight:800">👕 ${heroLabel}的服飾與隨身物品</div>` +
      `<div style="color:#ffffff;margin-top:4px">勾了就穿上／帶著（主角和夥伴一起），別忘了車鑰匙和手機，穿好再選目的地，去車庫裝露營器材。</div>` +
      `</div>` +
      `<div style="flex:1;min-height:0;overflow-y:auto;padding:8px 20px">` +
      `<div style="font-size:18px;font-weight:800;margin:2px 0 8px">👕 露營服飾</div>` +
      `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px">${outfitRows}</div>` +
      `<div style="font-size:18px;font-weight:800;margin:16px 0 8px">🔑 隨身物品（出門戴在身上）</div>` +
      `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px">${carryRows}</div></div>` +
      `<div style="flex:none;padding:14px 20px 18px;display:flex;gap:10px;justify-content:flex-end">` +
      `<button id="journey-outfit-close" type="button" style="min-height:54px;padding:12px 20px;border-radius:999px;border:1.5px solid #000000;background:transparent;color:#ffffff;font:700 16px sans-serif;cursor:pointer;touch-action:manipulation">先不換</button>` +
      `<button id="journey-outfit-confirm" type="button" style="min-height:54px;padding:12px 24px;border-radius:999px;border:1.5px solid #000000;background:#2e9e7b;color:white;font:800 18px sans-serif;cursor:pointer;touch-action:manipulation">穿好了，下一步：選目的地</button></div>`;
    this.outfitEl.querySelectorAll<HTMLInputElement>('input[data-outfit]').forEach((input) => {
      input.addEventListener('change', () => {
        const id = input.dataset.outfit!;
        if (input.checked) {
          this.outfit.add(id);
          if (id === 'cap') this.outfit.delete('sunhat');
          if (id === 'sunhat') this.outfit.delete('cap');
          // 鞋子三選一：登山鞋／球鞋／拖鞋同時只能穿一雙
          for (const shoe of ['boots', 'sneakers', 'slippers']) {
            if (id === shoe) for (const other of ['boots', 'sneakers', 'slippers']) {
              if (other !== shoe) this.outfit.delete(other);
            }
          }
          if (['cap', 'sunhat', 'boots', 'sneakers', 'slippers'].includes(id)) this.openOutfitSelection(heroLabel);
        } else {
          this.outfit.delete(id);
        }
        this.onOutfitChange?.([...this.outfit]);
      });
    });
    this.outfitEl.querySelector('#journey-outfit-close')?.addEventListener('click', () => this.closeOutfitSelection());
    this.outfitEl.querySelector('#journey-outfit-confirm')?.addEventListener('click', () => this.confirmOutfitSelection());
    this.outfitEl.style.display = 'flex';
  }

  public closeOutfitSelection(): void {
    this.outfitOpen = false;
    this.outfitEl.style.display = 'none';
  }

  /** 個人裝備確認後選目的地；露營器材一律到車庫才勾選與裝車。 */
  public confirmOutfitSelection(): void {
    this.outfitConfirmed = true;
    this.closeOutfitSelection();
    if (this.stage === 'sofa') {
      this.showSubtitle('個人裝備準備好了 — 從沙發跳起來，接著選目的地 📷', 5200);
    } else if (this.stage === 'living') {
      this.showSubtitle('個人裝備準備好了 — 現在選目的地：海邊或山上，選好去車庫裝露營器材 📷', 5200);
    }
  }


  private updateReselectVisibility(): void {
    const show = this.outfitConfirmed && !this.outfitOpen && !this.selectionOpen &&
      (this.stage === 'living' || (this.stage === 'garage' && this.selectionConfirmed));
    this.reselectBtnEl.style.display = show ? 'flex' : 'none';
    // 所有階段都固定最右上角、右欄上方，不再進左側麥力寶訊息框範圍。
    this.reselectBtnEl.style.top = 'max(8px,env(safe-area-inset-top))';
    this.reselectBtnEl.style.left = 'auto';
    this.reselectBtnEl.style.right = 'max(10px,env(safe-area-inset-right))';
  }

  /** 上方返回鈕直接回前一步，不再跑出重選選單（2026-12-16 Mo）。 */
  private returnToPreviousStep(): void {
    if (this.stage === 'garage' && this.selectionConfirmed) this.reselectGear();
    else if (this.stage === 'living' && this.outfitConfirmed) this.reselectPersonal();
  }

  private restoreLoadedItem(id: string): void {
    this.loaded.delete(id);
    const shelf = this.shelfModels.get(id);
    if (shelf) {
      shelf.visible = true;
      const label = shelf.userData.label as THREE.Sprite | undefined;
      if (label) label.visible = true;
    }
    const loadedModel = this.loadedModels.get(id);
    if (loadedModel) loadedModel.visible = false;
    const straps = this.loadedStraps.get(id);
    if (straps) straps.visible = false;
  }

  private clearLoadedGear(): void {
    const removed = [...this.loaded];
    for (const id of removed) this.restoreLoadedItem(id);
    if (removed.length) this.onLoadedGearRemoved?.(removed);
  }

  private returnToLiving(reason: 'personal' | 'destination'): void {
    const wasGarage = this.stage === 'garage';
    this.clearLoadedGear();
    this.selectionOpen = false;
    this.selectionConfirmed = false;
    this.gearSelectionEl.style.display = 'none';
    this.checklistAllowed = false;
    this.stage = 'living';
    this.applyVisibility();
    this.applyChecklistVisibility();
    this.updateReselectVisibility();
    if (wasGarage) this.onReturnToLiving?.(reason);
  }

  public reselectPersonal(): void {
    this.outfitConfirmed = false;
    this.returnToLiving('personal');
    this.showSubtitle('重選主角與個人裝備 — 點左邊男女主角，確認後再選目的地 👕', 5600);
    this.updateReselectVisibility();
  }

  public reselectDestination(): void {
    this.returnToLiving('destination');
    this.showSubtitle('重選目的地 — 海邊或山上，選好去車庫裝露營器材 📷', 5600);
    this.updateReselectVisibility();
  }

  public reselectGear(): void {
    if (this.stage !== 'garage') return;
    this.openGearSelection();
    this.showSubtitle('重選露營器材 — 已裝上車但取消勾選的器材會放回貨架 🧳', 5200);
  }

  public enterGarage(): void {
    this.stage = 'garage';
    this.applyVisibility();
    this.checklistCollapsed = false;
    this.checklistAllowed = true;
    this.renderChecklist();
    this.applyChecklistVisibility();
    this.openGearSelection();
    this.showSubtitle(`目的地：${destinationDef(this.destination).name} — 在車庫勾選露營器材，確認後裝上車 🧳`, 5600);
  }

  public setChecklistVisible(v: boolean): void {
    // v=false 是坐上車／進車廂暫時全隱藏；回到車庫徒步 v=true 時
    // 尊重使用者先前按 ✕ 收起的狀態，只顯示重開小標籤。
    this.checklistAllowed = v;
    if (v) this.renderChecklist();
    this.applyChecklistVisibility();
  }

  private applyChecklistVisibility(): void {
    const showPanel = this.checklistAllowed && !this.checklistCollapsed && !this.selectionOpen;
    this.checklistEl.style.display = showPanel ? 'block' : 'none';
    this.checklistReopenEl.style.display =
      this.checklistAllowed && this.checklistCollapsed && !this.selectionOpen ? 'block' : 'none';
  }

  public startHighway(): void {
    this.stage = 'highway';
    this.applyVisibility();
    // 出庫後由 update 依車位自動關門（2026-12-16 Mo），不再一直開著。
    this.doorOpening = false;
    this.checklistAllowed = false;
    this.applyChecklistVisibility();
    this.showSubtitle(`出發！沿海岸公路往${destinationDef(this.destination).name}狂奔 ${destinationDef(this.destination).icon}`, 5200);
  }

  /** 車庫選家前停車格自動停車出庫（器材未裝完也先停車，不算出發）。 */
  public exitGarageToParking(): void {
    this.stage = 'highway';
    this.applyVisibility();
    this.doorOpening = false;
    this.checklistAllowed = false;
    this.applyChecklistVisibility();
    this.showSubtitle('🅿 前往家前停車場自動停車', 3600);
  }

  public arrive(): void {
    this.stage = 'arrived';
    this.applyVisibility();
    this.checklistAllowed = false;
    this.applyChecklistVisibility();
    this.showSubtitle(`抵達${destinationDef(this.destination).name}！開始露營吧 ${destinationDef(this.destination).icon}`, 5600);
  }

  public isActive(): boolean {
    return this.stage === 'sofa' || this.stage === 'living' || this.stage === 'garage' || this.stage === 'highway' || this.stage === 'returning' || this.stage === 'returned';
  }

  /** 回程：沿海岸路東行進聯絡小路，再上海岸公路反向回家（連續開、不轉場）。 */
  public startReturning(): void {
    this.stage = 'returning';
    this.applyVisibility();
    // 回到車庫門口附近才由 update 自動開門，不在半路就開。
    this.doorOpening = false;
    this.checklistAllowed = false;
    this.applyChecklistVisibility();
    this.showSubtitle('🏠 回家囉 — 沿聯絡小路上海岸公路，經過機器人咖啡、7-Eleven、全家，回車庫進客廳', 5600);
  }

  /** 回程途中又開回海岸路營地一帶：回到抵達狀態，不卡在回程階段。 */
  public backToCampsite(): void {
    this.stage = 'arrived';
    this.applyVisibility();
    this.checklistAllowed = false;
    this.applyChecklistVisibility();
  }

  /** 抵達車庫停好後進客廳，旅程結束；之後站起來可開始下一趟。 */
  public arriveHome(): void {
    this.stage = 'returned';
    this.applyVisibility();
    this.checklistAllowed = false;
    this.applyChecklistVisibility();
    this.showSubtitle('🏠 回到家了！旅程結束 — 休息一下，點「🔄 重新出發」可以再去露營', 6400);
  }

  public allLoaded(): boolean {
    return this.selected.size > 0 && this.selectedItems().every((item) => this.loaded.has(item.id));
  }

  /**
   * 取用勾選器材並直接放到露營車指定位置（Mo：不用再多一個放置動作）。
   * 單車的真模型由 main 接到車尾架；這裡同步清單與貨架狀態。
   */
  public loadItem(id: string): string | null {
    if (this.stage !== 'garage' || !this.selectionConfirmed || this.selectionOpen) return null;
    if (!this.selected.has(id) || this.loaded.has(id)) return null;
    this.carrying = null;
    this.loaded.add(id);
    if (this.focusedItemId === id) this.focusedItemId = null;
    const shelf = this.shelfModels.get(id);
    if (shelf) {
      shelf.visible = false;
      const label = shelf.userData.label as THREE.Sprite | undefined;
      if (label) label.visible = false;
    }
    const loadedModel = this.loadedModels.get(id);
    // 小器材收進收納櫃不顯示模型，只在清單／營地選單知道已帶進車。
    if (loadedModel) loadedModel.visible = journeyItemDef(id)?.loadVisible !== false;
    const straps = this.loadedStraps.get(id);
    if (straps) straps.visible = true;
    this.renderChecklist();
    return id;
  }

  /** 相容舊呼叫：拿起即直放車上。 */
  public takeItem(id: string): void {
    this.loadItem(id);
  }

  /** 相容舊呼叫：新流程沒有搬運中狀態。 */
  public loadCarried(): string | null {
    return null;
  }

  private setCarryVisual(_id: string | null): void {
    for (const item of JOURNEY_ITEMS) {
      const label = this.shelfModels.get(item.id)?.userData.label as THREE.Sprite | undefined;
      if (!label || !label.visible) continue;
      const focused = this.focusedItemId === item.id;
      const scale = focused ? 0.5 + Math.sin(this.elapsed * 6) * 0.045 : 0.36;
      label.scale.set(2.2 * scale, 0.55 * scale, 1);
    }
    if (this.carryModel) {
      this.camera.remove(this.carryModel);
      this.carryModel = null;
    }
  }

  private renderChecklist(): void {
    const items = this.selectedItems();
    const rows = items.map((item) => {
      const done = this.loaded.has(item.id);
      const focused = this.focusedItemId === item.id && !done;
      const mark = done ? '✅' : focused ? '👉' : '⬜';
      const style = done ? 'opacity:0.62' : focused ? 'color:#ffe9a8;background:rgba(255,233,168,0.14)' : '';
      return `<button type="button" data-checklist-item="${item.id}" aria-label="找${item.label}：${item.storageHint}" ` +
        `style="display:flex;align-items:center;gap:6px;width:100%;min-height:40px;padding:4px 8px;margin:1px 0;` +
        `border:0;border-radius:10px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;touch-action:manipulation;${style}">` +
        `<span>${mark}</span><span>${item.icon}</span><span style="flex:1">${item.label}</span>` +
        `<span style="font-size:11px;color:#ffffff">${done ? item.loadSpot : '點我找位置'}</span></button>`;
    }).join('');
    this.checklistEl.style.pointerEvents = 'auto';
    this.checklistEl.innerHTML =
      `<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">` +
      `<div style="font-size:17px;flex:1">🧳 出門清單 ${this.loaded.size}/${items.length}</div>` +
      `<button id="journey-checklist-close" type="button" aria-label="關閉出門清單" ` +
      `style="pointer-events:auto;flex:none;width:44px;height:44px;margin:-6px -6px -6px 0;` +
      `border-radius:50%;border:2px solid rgba(255,240,200,0.75);background:rgba(255,246,224,0.16);` +
      `color:#fff6e0;font:700 20px/1 sans-serif;cursor:pointer;touch-action:manipulation">✕</button></div>` +
      `<div style="color:#a8e6ff;margin-bottom:2px">📍 目的地：${destinationDef(this.destination).name}</div>` +
      `<div style="color:#ffffff;font-size:12px;margin-bottom:4px">點清單看位置；白點指到器材，點指令直接放上車。</div>${rows}` +
      (this.allLoaded() ? '<div style="color:#a8f0c8;margin-top:4px">勾選器材全部裝好了，上車出發！</div>' : '');
    const closeBtn = this.checklistEl.querySelector<HTMLButtonElement>('#journey-checklist-close');
    if (closeBtn) {
      closeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      closeBtn.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.checklistCollapsed = true;
        this.applyChecklistVisibility();
      });
    }
    this.checklistEl.querySelectorAll<HTMLButtonElement>('button[data-checklist-item]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const def = journeyItemDef(btn.dataset.checklistItem!);
        if (!def) return;
        this.focusedItemId = this.loaded.has(def.id) ? null : def.id;
        this.showSubtitle(
          this.loaded.has(def.id)
            ? `${def.icon} ${def.label}已放到${def.loadSpot}`
            : `${def.icon} ${def.label}在${def.storageHint} — 白點指到它就可取用`,
          4600
        );
        this.renderChecklist();
      });
    });
    this.checklistReopenEl.textContent = this.allLoaded()
      ? `✅ 清單 ${this.loaded.size}/${items.length} 全部裝好`
      : `📋 清單 ${this.loaded.size}/${items.length}`;
    this.checklistReopenEl.style.borderColor = this.allLoaded()
      ? 'rgba(168,240,200,0.9)'
      : 'rgba(255,240,200,0.65)';
  }

  public showSubtitle(text: string, ms = 4200): void {
    this.subtitleEl.textContent = text;
    this.subtitleEl.style.display = 'block';
    if (this.subtitleTimer !== null) window.clearTimeout(this.subtitleTimer);
    this.subtitleTimer = window.setTimeout(() => this.hideSubtitle(), ms);
  }

  public hideSubtitle(): void {
    this.subtitleEl.style.display = 'none';
  }

  /** 淡出 → 執行轉場 → 淡入。 */
  public fadeTransition(mid: () => void): void {
    this.fadeEl.style.opacity = '1';
    window.setTimeout(() => {
      mid();
      this.fadeEl.style.opacity = '0';
    }, 400);
  }

  /** 距目的地營地（顯示用 km，全程公路＋聯絡小路＋海岸路約 5.0 km）。 */
  public distanceKm(x: number, z: number): number {
    if (this.destination === 'coastal') {
      // 濱海營地在公路段東側：距離以入口 z=-1158 計，不走聯絡小路全程換算
      if (x > 170) return Math.max(0, z - COASTAL_CAMP.entrance.z + 30) / 1000;
      return Math.hypot(x - COASTAL_CAMP.park.x, z - COASTAL_CAMP.park.z) / 1000;
    }
    const conn = getConnectorProgress(x, z);
    let remain: number;
    if (conn.dist < 10) remain = CONNECTOR_LENGTH - conn.arc + 92;
    else if (x > 170) remain = Math.max(0, z - (HIGHWAY_END_Z + 12)) + CONNECTOR_LENGTH - 40 + 92;
    else remain = Math.hypot(x - 2, z - 21.5);
    const total = 1480 + CONNECTOR_LENGTH + 92;
    return (remain / total) * 5.0;
  }

  /** 回家剩餘距離（m）：海岸路 → 聯絡小路 → 公路 → 車庫，沿路計算。 */
  public homeDistanceM(x: number, z: number): number {
    const conn = getConnectorProgress(x, z);
    if (conn.dist < 10) return conn.arc + 1500;
    if (x > 170) return Math.max(0, GARAGE_VAN.z - z) + 30;
    return Math.hypot(x - 88, z - getRoadCenterZ(88)) + CONNECTOR_LENGTH + 1500;
  }

  /**
   * 白點瞄準目標：回傳目前可互動的旅程動作 id 與提示文字。
   * sofa 階段永遠可站起來；living 瞄照片牆；garage 瞄貨架拿裝備／
   * 勾選器材取用直放／未勾選提示／全裝完靠近駕駛門上車。
   */
  public aimTarget(
    camera: THREE.PerspectiveCamera,
    px: number, pz: number,
    vanX: number, vanZ: number,
    doors?: {
      driver: THREE.Vector3;
      passenger: THREE.Vector3;
      cabin: THREE.Vector3;
      playerSideX: number;
    }
  ): { id: string; label: string } | null {
    camera.updateMatrixWorld();
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    const origin = camera.position;
    // 白點優先判定（2026-12-13 Mo：反應遲鈍、距離太遠）：射線—球判定，
    // 白點離目標中心越近（以目標大小為單位）越優先，指到哪個就是哪個；
    // 距離放寬到站在貨架前正常位置就能拿，不用貼上去。
    type Cand = { id: string; label: string; pos: THREE.Vector3; radius: number; maxDist: number };
    const pick = (cands: Cand[]): { id: string; label: string } | null => {
      let best: Cand | null = null;
      let bestScore = Infinity;
      for (const c of cands) {
        const to = c.pos.clone().sub(origin);
        const t = to.dot(dir);
        if (t < 0.25 || t > c.maxDist) continue;
        const perp = to.sub(dir.clone().multiplyScalar(t)).length();
        // 容忍約為物件大小＋一點距離餘裕：靈敏但不亂跳
        if (perp > c.radius + t * 0.11) continue;
        const score = perp / Math.max(c.radius, 0.001) + (perp / Math.max(t, 0.5)) * 0.3;
        if (score < bestScore) { bestScore = score; best = c; }
      }
      return best ? { id: best.id, label: best.label } : null;
    };
    const tvCand: Cand = {
      id: 'tv:intro',
      label: '📺 點電視放大看麥力寶介紹影片（可自己開聲音）',
      pos: new THREE.Vector3(HOME_CENTER.x - 3.6, JOURNEY_FLOOR_Y + 1.58, -4.845),
      radius: 1.25,
      maxDist: 12,
    };
    if (this.stage === 'sofa') {
      if (!this.tvVideoOpen && pick([tvCand])) return { id: tvCand.id, label: tvCand.label };
      return { id: 'stand', label: '按 E 從沙發跳起來 — 我要去旅行露營了！' };
    }
    if (this.stage === 'returned') {
      // 回家後重新出發（2026-12-23 Mo：回到家沒有重新出發選項）：
      // 白點指電視看影片，其餘位置常駐重新出發，不卡在客廳。
      if (!this.tvVideoOpen && pick([tvCand])) return { id: tvCand.id, label: tvCand.label };
      return { id: 'restart', label: '🔄 重新出發 — 從沙發跳起來，再去露營！' };
    }
    if (this.stage === 'living') {
      if (this.selectionOpen || this.tvVideoOpen) return null;
      const cands: Cand[] = [tvCand];
      if (this.outfitConfirmed) {
        for (const d of JOURNEY_DESTINATIONS) cands.push({
          id: `dest:${d.id}`,
          label: `按 E — ${d.tag.replace(/^[^ ]+ /, '')}！去車庫準備裝備`,
          pos: new THREE.Vector3(HOME_CENTER.x + d.photo.dx, JOURNEY_FLOOR_Y + d.photo.dy, -4.84),
          radius: Math.max(d.photo.w, d.photo.h) * 0.85,
          maxDist: 12,
        });
      }
      const hit = pick(cands);
      this.setPhotoHighlight(hit?.id.startsWith('dest:') ? hit.id.slice(5) : null);
      return hit;
    }
    if (this.stage === 'garage') {
      // 三扇車門任何時候都能開（2026-12-26 Mo：車庫白點正駕駛門點不開）：
      // 器材清單開啟／未確認時舊版整段 return null，白點指著駕駛門
      // 也沒有指令、點按被清單面板吃掉。器材候選仍只在確認後給，
      // 車門候選不受清單狀態限制。
      const cands: Cand[] = [];
      for (const item of this.selectionConfirmed && !this.selectionOpen ? JOURNEY_ITEMS : []) {
        if (this.loaded.has(item.id)) continue;
        const selected = this.selected.has(item.id);
        cands.push({
          id: selected ? `take:${item.id}` : `unselected:${item.id}`,
          label: selected
            ? `取用${item.label}，直接放到${item.loadSpot}`
            : `${item.label}這次沒有勾選，不帶出門`,
          pos: item.shelf.clone(),
          radius: item.aimRadius,
          maxDist: 11,
        });
      }
      // 車庫隨時可開門進去操作（2026-12-13 Mo）：駕駛門／副駕門／側滑門
      // 不受清單限制，白點指到車門立即出指令；只給玩家所在側的門。
      if (doors) {
        if (doors.playerSideX < 0.6 && doors.playerSideX > -3.4) {
          cands.push({
            id: 'door:driver',
            label: this.allLoaded()
              ? '按 E 開門坐上駕駛座 — 出發！'
              : '按 E 開門坐上駕駛座操作',
            pos: doors.driver, radius: 0.95, maxDist: 7,
          });
        }
        if (doors.playerSideX > 0.6 && doors.playerSideX < 3.4) {
          cands.push({
            id: 'door:passenger',
            label: '按 E 開門坐上副駕駛座',
            pos: doors.passenger, radius: 0.95, maxDist: 7,
          });
          cands.push({
            id: 'door:cabin',
            label: '按 E 打開側滑門進入車廂',
            pos: doors.cabin, radius: 1.05, maxDist: 7,
          });
        }
      }
      // 站在車門旁，車門指令絕對優先（2026-12-25 Mo 全面檢修）：
      // 以前白點穿過車窗指到後方貨架器材，滑門前只出「取用木柴」，
      // 車門像壞掉一樣點不開。人已在門邊 2.8m 內就先給最近的門，
      // 貨架器材要離開車門、走到貨架前才出指令，互不搶。
      let nearDoor: Cand | null = null;
      let nearDoorDist = Infinity;
      for (const c of cands) {
        if (!c.id.startsWith('door:')) continue;
        const d = Math.hypot(px - c.pos.x, pz - c.pos.z);
        if (d < 2.8 && d < nearDoorDist) { nearDoorDist = d; nearDoor = c; }
      }
      if (nearDoor) return { id: nearDoor.id, label: nearDoor.label };
      const hit = pick(cands);
      if (hit) return hit;
      // 靠近保底：人已站在器材／車門旁邊時不用精確瞄準也出指令（觸控友善）。
      // 勾選器材優先於未勾選提示，避免站在貨架前被旁邊未勾選器材搶指令。
      let near: Cand | null = null;
      let nearScore = Infinity;
      for (const c of cands) {
        const d = Math.hypot(px - c.pos.x, pz - c.pos.z);
        const limit = c.id.startsWith('door:') ? 2.8 : 3.1;
        if (d >= limit) continue;
        const score = d + (c.id.startsWith('unselected:') ? 10 : 0) + (c.id.startsWith('door:') ? -5 : 0);
        if (score < nearScore) { nearScore = score; near = c; }
      }
      return near ? { id: near.id, label: near.label } : null;
    }
    if (this.stage === 'highway' || this.stage === 'returning') {
      const cands: Cand[] = [];
      for (const store of HIGHWAY_STORES) {
        if (Math.abs(pz - store.z) > 26) continue;
        store.products.forEach((prod, i) => {
          cands.push({
            id: `buy:${store.id}:${prod.id}`,
            label: store.kind === 'cafe' ? `點${prod.icon}${prod.label} NT$${prod.price}（${store.shortName}）` : `加入購物籃 ${prod.icon}${prod.label} NT$${prod.price}（${store.shortName}）`,
            pos: storeProductPos(store, i), radius: 1.15, maxDist: 9,
          });
        });
        if (store.kind === 'cafe') {
          cands.push({
            id: 'cafe:sit', label: '坐在吧台高腳椅，看機器人沖咖啡',
            pos: new THREE.Vector3(HIGHWAY_X + store.side * CAFE_STOOL_U, JOURNEY_FLOOR_Y + 0.9, store.z),
            radius: 1.2, maxDist: 8,
          });
        }
        cands.push({
          id: `shop:${store.id}`,
          label: store.kind === 'cafe' ? `跟 MAZY 機器人點咖啡` : (() => { const t = this.cartTotals(store.id); return t.count ? `在${store.name}櫃檯結帳（籃內 ${t.count} 樣 NT$${t.total}）` : `在${store.name}櫃檯購物結帳`; })(),
          pos: store.kind === 'cafe'
            ? new THREE.Vector3(HIGHWAY_X + store.side * 15.2, JOURNEY_FLOOR_Y + 1.5, store.z + 4.8)
            : store.id === 'familymart'
              ? new THREE.Vector3(HIGHWAY_X + store.side * 14.93, JOURNEY_FLOOR_Y + 1.3, store.z - 3.5 * STORE_GLB_WIDE)
              : new THREE.Vector3(HIGHWAY_X + store.side * 16.22, JOURNEY_FLOOR_Y + 1.3, store.z + 4.19),
          radius: 1.1, maxDist: 8,
        });
      }
      // 公路／商店／回程三扇門都要能開（2026-12-25 Mo 全面檢修）：
      // 以前這段只有駕駛門，副駕門與側滑門走到門前完全沒指令，
      // 看起來像車門壞掉。與車庫同一規則：只給玩家所在側的門，
      // 站在門邊 3.0m 內車門優先，店內商品／櫃檯不能隔著車身搶指令。
      if (doors) {
        if (doors.playerSideX < 0.6 && doors.playerSideX > -3.4) {
          cands.push({
            id: 'door:driver', label: this.stage === 'returning' ? '按 E 開門坐上駕駛座，繼續回家' : '按 E 開門坐上駕駛座，繼續往營地',
            pos: doors.driver, radius: 1.0, maxDist: 8,
          });
        }
        if (doors.playerSideX > 0.6 && doors.playerSideX < 3.4) {
          cands.push({
            id: 'door:passenger', label: '按 E 開門坐上副駕駛座',
            pos: doors.passenger, radius: 1.0, maxDist: 8,
          });
          cands.push({
            id: 'door:cabin', label: '按 E 打開側滑門進入車廂',
            pos: doors.cabin, radius: 1.1, maxDist: 8,
          });
        }
      }
      let nearDoor: Cand | null = null;
      let nearDoorDist = Infinity;
      for (const c of cands) {
        if (!c.id.startsWith('door:')) continue;
        const d = Math.hypot(px - c.pos.x, pz - c.pos.z);
        if (d < 3.0 && d < nearDoorDist) { nearDoorDist = d; nearDoor = c; }
      }
      if (nearDoor) return { id: nearDoor.id, label: nearDoor.label };
      const hit = pick(cands);
      if (hit) return hit;
      let near: Cand | null = null;
      let nearScore = Infinity;
      for (const c of cands) {
        const d = Math.hypot(px - c.pos.x, pz - c.pos.z);
        if (d >= 3.4) continue;
        // 商品優先於櫃檯：站在商品旁先出購買指令，不被櫃檯搶走；
        // 車門再優先於商品（人站在門邊就是要上車）。
        const score = d + (c.id.startsWith('shop:') ? 0.8 : 0) + (c.id.startsWith('door:') ? -5 : 0);
        if (score < nearScore) { nearScore = score; near = c; }
      }
      return near ? { id: near.id, label: near.label } : null;
    }
    return null;
  }

  /** 直接點車庫器材：手指／滑鼠點到器材附近就回傳該器材，不必先把白點移準。 */
  public pickItemAtPointer(camera: THREE.PerspectiveCamera, ndcX: number, ndcY: number): string | null {
    if (this.stage !== 'garage') return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    let best: JourneyItemDef | null = null;
    let bestScore = Infinity;
    for (const item of JOURNEY_ITEMS) {
      if (this.loaded.has(item.id)) continue;
      const to = item.shelf.clone().sub(ray.ray.origin);
      const t = to.dot(ray.ray.direction);
      if (t < 0.25 || t > 11) continue;
      const perp = ray.ray.distanceToPoint(item.shelf);
      if (perp > item.aimRadius + t * 0.11) continue;
      const score = perp / item.aimRadius + (this.selected.has(item.id) ? 0 : 10);
      if (score < bestScore) { bestScore = score; best = item; }
    }
    return best ? (this.selected.has(best.id) ? `take:${best.id}` : `unselected:${best.id}`) : null;
  }

  /** 直接點照片選目的地：螢幕點位射線打到照片牆平面，落在照片範圍內就回傳 id。 */
  public pickDestinationAtPointer(camera: THREE.PerspectiveCamera, ndcX: number, ndcY: number): string | null {
    if (this.stage !== 'living') return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const planeZ = -4.84;
    const o = ray.ray.origin; const d = ray.ray.direction;
    if (Math.abs(d.z) < 1e-5) return null;
    const t = (planeZ - o.z) / d.z;
    if (t < 0.2 || t > 14) return null;
    const hx = o.x + d.x * t; const hy = o.y + d.y * t;
    for (const dest of JOURNEY_DESTINATIONS) {
      const cxp = HOME_CENTER.x + dest.photo.dx;
      const cyp = JOURNEY_FLOOR_Y + dest.photo.dy;
      if (Math.abs(hx - cxp) <= dest.photo.w / 2 + 0.22 && hy >= cyp - dest.photo.h / 2 - 0.25 && hy <= cyp + dest.photo.h / 2 + 0.62) {
        this.setPhotoHighlight(dest.id);
        return dest.id;
      }
    }
    return null;
  }

  /**
   * 全域碰撞障礙清單（2026-12-14）：客廳家具、車庫牆/貨架、公路
   * 護欄/路燈桿/路牌桿/隧道牆/橋塔/充電樁、商店與咖啡吧台建築。
   * 車、單車、步行玩家共用同一份（main 合併），不能穿透融合；
   * 商店自動門與車庫捲門留開口，正常進出不受影響。
   */
  public getObstacles(): Obstacle[] {
    const obs: Obstacle[] = [];
    const box = (x: number, z: number, hw: number, hl: number, label: string) =>
      obs.push({ x, z, radius: 0, hw, hl, label });
    const circ = (x: number, z: number, radius: number, label: string) =>
      obs.push({ x, z, radius, label });

    // 客廳家具（牆面由 clampWalker 擋，家具用 OBB）
    box(HOME_CENTER.x, 3.58, 2.15, 0.6, '沙發'); // 對齊淺座深幾何（前緣 z≈2.98）
    box(HOME_CENTER.x, 1.55, 1.1, 0.56, '茶几');
    box(HOME_CENTER.x - 3.6, -4.62, 1.35, 0.3, '電視櫃');
    box(HOME_CENTER.x - 6.22, 1.75, 0.3, 1.4, '書架');
    circ(HOME_CENTER.x + 5.55, 3.85, 0.3, '落地燈');
    circ(HOME_CENTER.x + 4.55, 3.85, 0.42, '邊桌');
    // 單人椅（旋轉 -0.72）與三盆盆栽（2026-12-15 人物全域碰撞補齊）
    obs.push({ x: HOME_CENTER.x + 5.15, z: 1.65, radius: 0, hw: 0.78, hl: 0.58, yaw: -0.72, label: '單人椅' });
    circ(HOME_CENTER.x - 5.65, -4.15, 0.44, '盆栽');
    circ(HOME_CENTER.x + 5.85, -4.25, 0.36, '盆栽');
    circ(HOME_CENTER.x - 5.8, 4.25, 0.32, '盆栽');

    // 車庫牆（捲門開口在中央 6.2m）＋兩側貨架
    box(GARAGE_CENTER.x - 9.15, 0, 0.18, 8.3, '車庫牆');
    box(GARAGE_CENTER.x + 9.15, 0, 0.18, 8.3, '車庫牆');
    box(GARAGE_CENTER.x, 8.15, 9.3, 0.18, '車庫牆');
    box(GARAGE_CENTER.x - 6.2, -8.15, 3.1, 0.18, '車庫牆');
    box(GARAGE_CENTER.x + 6.2, -8.15, 3.1, 0.18, '車庫牆');
    // 貨架實體：層板中心 cx±7.95、寬 1.68、長 11.6（舊障礙內縮 0.26m，
    // 人會半身插進貨架；2026-12-15 對齊幾何）
    box(198.05, -1.4, 0.84, 5.8, '器材貨架');
    box(213.95, -1.4, 0.84, 5.8, '器材貨架');
    circ(212.75, 6.05, 0.55, '單車停放架');
    // 工作桌／輪胎堆／木梯／角落紙箱／槳板／釣竿角／備胎
    // （2026-12-15 Mo 截圖：人物穿工作桌與牆——全部補障礙）
    box(GARAGE_CENTER.x + 5.55, 7.3, 1.78, 0.58, '工作桌');
    circ(GARAGE_CENTER.x - 7.55, 6.55, 0.6, '輪胎堆');
    box(GARAGE_CENTER.x - 8.55, 6.1, 0.35, 0.3, '木梯');
    box(GARAGE_CENTER.x - 8.15, -7.15, 0.58, 0.45, '紙箱堆');
    box(GARAGE_CENTER.x + 8.2, -7.2, 0.53, 0.43, '紙箱堆');
    box(GARAGE_CENTER.x - 6.9, 7.45, 0.46, 0.36, '紙箱堆');
    box(GARAGE_CENTER.x + 8.62, -6.35, 0.25, 0.45, '槳板');
    circ(GARAGE_CENTER.x - 8.55, -6.1, 0.45, '釣竿角');
    circ(GARAGE_CENTER.x + 8.55, -5.9, 0.45, '備胎');

    // 公路護欄（商店出入口缺口與建模一致；東側車道匯入缺口）
    for (const side of [-1, 1]) {
      const gaps: (readonly [number, number])[] = HIGHWAY_STORES.filter((st) => st.side === side)
        .map((st) => [st.z - 17, st.z + 17] as const);
      for (const lot of PAID_PARKING_LOTS) {
        if (lot.id === 'familymart' && side > 0) gaps.push([lot.gate.z - 11, lot.gate.z + 11]);
        if (lot.id === 'seven' && side < 0) gaps.push([lot.gate.z - 11, lot.gate.z + 11]);
      }
      if (side > 0) gaps.push([COASTAL_CAMP.entrance.z - 10, COASTAL_CAMP.entrance.z + 10]);
      gaps.sort((a, b) => b[0] - a[0]);
      if (side > 0) gaps.unshift([-72, -44]);
      let cursor = -44;
      const seg = (zTop: number, zBot: number) => {
        if (zTop - zBot < 1) return;
        box(HIGHWAY_X + side * 5.1, (zTop + zBot) / 2, 0.14, (zTop - zBot) / 2, '公路護欄');
      };
      for (const [gBot, gTop] of gaps) { seg(cursor, gTop); cursor = gBot; }
      seg(cursor, side < 0 ? -1472 : -1502);
    }
    // 路燈桿（與建模同一移位邏輯：停車區淨空）
    for (let i = 0; i < 30; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      let lz = HIGHWAY_START_Z - 30 - i * 50;
      for (const st of HIGHWAY_STORES) {
        if (st.side === side && Math.abs(lz - st.z) < 21) {
          lz = st.z + (lz < st.z ? -26 : 26);
        }
        // 收費停車場閘門口不立路燈桿擋車
        for (const lot of PAID_PARKING_LOTS) {
          if (lot.id === 'familymart' && side > 0 && Math.abs(lz - lot.gate.z) < 8) lz = lot.gate.z + (lz < lot.gate.z ? -12 : 12);
          if (lot.id === 'seven' && side < 0 && Math.abs(lz - lot.gate.z) < 8) lz = lot.gate.z + (lz < lot.gate.z ? -12 : 12);
        }
      }
      circ(HIGHWAY_X + side * 5.6, lz, 0.16, '路燈桿');
    }
    // 路牌桿、隧道牆、橋塔、充電樁、抵達門柱
    for (const z of [-120, -330, -560, -700, -980, -1180, -1360]) {
      circ(HIGHWAY_X + 7.6, z, 0.2, '路牌');
    }
    box(HIGHWAY_X - 5.9, -480, 0.58, 51, '隧道牆');
    box(HIGHWAY_X + 5.9, -480, 0.58, 51, '隧道牆');
    for (const bz of [-790, -860]) {
      box(HIGHWAY_X - 5.6, bz, 0.45, 0.45, '橋塔');
      box(HIGHWAY_X + 5.6, bz, 0.45, 0.45, '橋塔');
    }
    for (let i = 0; i < 3; i++) {
      box(HIGHWAY_X + 14.5 + i * 2.6, -1089.1, 0.4, 0.32, '充電樁');
    }
    circ(HIGHWAY_X - 5.6, HIGHWAY_END_Z + 26, 0.35, '門柱');
    circ(HIGHWAY_X + 5.6, HIGHWAY_END_Z + 26, 0.35, '門柱');

    // 家門口車道門柱／植栽（車道中心線淨空）
    circ(202.2, -10.5, 0.42, '門柱');
    circ(209.8, -10.5, 0.42, '門柱');
    for (const [hx, hz] of [[222.5, -18], [223.5, -27], [221.5, -37], [217.5, -47]] as const) {
      circ(hx, hz, 0.55, '植栽');
    }
    // 商店停車格已停的其他車（倒車入格不能撞、佔位要換格）
    for (const store of HIGHWAY_STORES) {
      for (const zc of STORE_STALL_OCCUPIED[store.id] ?? []) {
        obs.push({
          x: HIGHWAY_X + store.side * STORE_STALL_CENTER_U,
          z: store.z + zc,
          radius: 0, hw: 0.92, hl: 2.18, yaw: store.side * Math.PI / 2,
          label: '停放車輛',
        });
      }
    }
    // 商店／機器人咖啡建築
    for (const store of HIGHWAY_STORES) {
      const side = store.side;
      const dir = -side;
      const gx = HIGHWAY_X + side * 18;
      const gz = store.z;
      circ(HIGHWAY_X + side * 7.8, gz + 24, 0.16, '招牌桿');
      if (store.kind === 'cafe') {
        box(gx - dir * 4.4, gz, 0.2, 7.5, '咖啡貨櫃牆');
        box(gx, gz - 7.5, 4.5, 0.2, '咖啡貨櫃牆');
        box(gx, gz + 7.5, 4.5, 0.2, '咖啡貨櫃牆');
        box(gx + dir * 4.25, gz, 0.62, 6.25, '咖啡吧台');
        for (let i = 0; i < 5; i++) circ(gx + dir * (18 - CAFE_STOOL_U), gz - 4.8 + i * 2.4, 0.36, '高腳椅');
        for (const pz of [-5.4, 5.4]) circ(gx + dir * 6.3, gz + pz, 0.48, '植栽');
        box(gx - dir * 2.6, gz + 3.4, 0.62, 1.12, '咖啡機');
        box(gx + dir * 2.4, gz + 2.7, 1.25, 1.0, '工作檯');
        box(gx + dir * 2.4, gz - 2.7, 1.25, 1.0, '工作檯');
        circ(gx + dir * 2.95, gz - 0.2, 0.42, '機器人');
      } else if (store.id === 'familymart') {
        // 全家 GLB 加寬：深店面（門面 u13、後牆 u29.6）、寬 z±7.62，
        // 貨架間走道約 1.4m，第三人稱＋夥伴可並行不卡（Mo 2026-12-17）
        box(gx - dir * 11.56, gz, 0.2, 5.52 * STORE_GLB_WIDE, '商店牆');
        box(gx - dir * 3.28, gz - 5.52 * STORE_GLB_WIDE, 8.28, 0.2, '商店牆');
        box(gx - dir * 3.28, gz + 5.52 * STORE_GLB_WIDE, 8.28, 0.2, '商店牆');
        box(gx + dir * 5, gz - 3.96 * STORE_GLB_WIDE, 0.14, 1.56 * STORE_GLB_WIDE, '商店玻璃');
        box(gx + dir * 5, gz + 3.96 * STORE_GLB_WIDE, 0.14, 1.56 * STORE_GLB_WIDE, '商店玻璃');
        // 貨架障礙對齊 GLB 幾何實測（2026-12-17 Mo 截圖人物穿貨架：
        // 舊障礙 rz 誤放在走道中央 dz=0/±3.33，真貨架 dz=±1.72/4.97/-4.35
        // 完全沒擋）。雙面貨架成對合併，u 向延伸到後牆前 17.3..27.7。
        for (const [rz, hl] of [[4.97, 0.95], [1.72, 0.95], [-1.72, 0.95], [-4.35, 0.45]] as const)
          box(gx - dir * 4.5, gz + rz, 5.2, hl, '商品貨架');
        // 2026-12-18 Mo：高堆端架／白大冰櫃／木桌藍椅／灰背板已移除，
        // 對應碰撞一併拿掉，入口與走道端、座位區動線全開。
        box(gx - dir * 2.96, gz - 5.9, 5.93, 0.85, '飲料冰櫃');
        box(gx + dir * 2.2, gz + 6.9, 0.55, 1.15, '紅冰櫃');
        box(gx + dir * 2.8, gz - 3.5 * STORE_GLB_WIDE, 1.6, 1.47 * STORE_GLB_WIDE, '櫃檯');
        box(gx - dir * 9.5, gz + 1.9 * STORE_GLB_WIDE, 0.58, 3.6 * STORE_GLB_WIDE, '咖啡熟食櫃檯');
        circ(gx + dir * 1.9, gz - 3.5 * STORE_GLB_WIDE, 0.42, '機器人店員');
        // 店前盆栽已移除（擋停車格，2026-12-17 Mo），不留碰撞
      } else if (store.id === 'seven') {
        // 7-Eleven GLB 加寬：深店面（門面 u13、後牆 u29.6）、寬 z±7.62
        box(gx - dir * 11.56, gz, 0.2, 5.52 * STORE_GLB_WIDE, '商店牆');
        box(gx - dir * 3.28, gz - 5.52 * STORE_GLB_WIDE, 8.28, 0.2, '商店牆');
        box(gx - dir * 3.28, gz + 5.52 * STORE_GLB_WIDE, 8.28, 0.2, '商店牆');
        box(gx + dir * 5, gz - 3.96 * STORE_GLB_WIDE, 0.14, 1.56 * STORE_GLB_WIDE, '商店玻璃');
        box(gx + dir * 5, gz + 3.96 * STORE_GLB_WIDE, 0.14, 1.56 * STORE_GLB_WIDE, '商店玻璃');
        for (const rz of [-3.22, -0.74, 1.75])
          box(gx - dir * 3.37, gz + rz * STORE_GLB_WIDE, 4.05, 0.44 * STORE_GLB_WIDE, '商品貨架');
        box(gx - dir * 10.32, gz - 0.18 * STORE_GLB_WIDE, 0.62, 3.4 * STORE_GLB_WIDE, '飲料冰櫃');
        box(gx + dir * 2.2, gz - 6.9, 0.55, 1.15, '紅冰櫃'); // 白大冰櫃/端堆/桌椅已移除，碰撞同步拿掉
        box(gx + dir * 1.78, gz + 4.19 * STORE_GLB_WIDE, 0.92, 0.97 * STORE_GLB_WIDE, '櫃檯');
        box(gx - dir * 2.6, gz + 4.05 * STORE_GLB_WIDE, 1.2, 1.1 * STORE_GLB_WIDE, '熟食櫃檯');
        box(gx + dir * 1.96, gz - 3.91 * STORE_GLB_WIDE, 0.58, 1.01 * STORE_GLB_WIDE, '咖啡櫃檯');
        // 幾何實測補漏：門邊南側機台堆、後牆冰箱前堆貨
        box(gx + dir * 2.0, gz - 5.5, 1.0, 0.9, '店內機台');
        box(gx - dir * 8.3, gz - 3.0, 0.7, 0.9, '冰箱前堆貨');
        circ(gx + dir * 0.31, gz + 4.19 * STORE_GLB_WIDE, 0.42, '機器人店員');
        // 店前盆栽已移除（擋停車格，2026-12-17 Mo），不留碰撞
      } else {
        box(gx - dir * 5, gz, 0.2, 8, '商店牆');
        box(gx, gz - 8, 5, 0.2, '商店牆');
        box(gx, gz + 8, 5, 0.2, '商店牆');
        // 玻璃門面兩段（視覺開口 z±1.8；碰撞內緣退到 z±2.4 做導引，
        // 搖桿斜推進出擦門框角會滑進開口，不沿玻璃滑走卡住）
        box(gx + dir * 5, gz - 5.2, 0.14, 2.8, '商店玻璃');
        box(gx + dir * 5, gz + 5.2, 0.14, 2.8, '商店玻璃');
        box(gx - dir * 3.9, gz - 0.2, 0.42, 3.1, '商品貨架');
        box(gx - dir * 0.6, gz - 2.5, 0.58, 4.0, '中島貨架');
        box(gx - dir * 4.25, gz - 5.4, 0.55, 1.95, '飲料冰櫃');
        box(gx - dir * 4.15, gz + 5.3, 0.6, 1.85, '紅冰櫃');
        box(gx + dir * 3.4, gz + 4.6, 0.62, 1.85, '櫃檯');
        circ(gx + dir * 2.55, gz + 2.35, 0.42, '機器人店員');
        // 店前盆栽已移除（擋停車格，2026-12-17 Mo），不留碰撞
      }
    }
    // 家前停車場圍籬（擴充後東側閘門開口 z-22.2..-16.6）／繳費機／販賣機／已停車
    // 車身子圓碰撞擋圍籬，自動停車與手動都不能穿過（Mo 2026-12-17）
    box(178, -19.4, 0.12, 11.2, '停車場圍籬');
    box(190.2, -8.2, 12.2, 0.12, '停車場圍籬');
    box(190.2, -30.6, 12.2, 0.12, '停車場圍籬');
    // 東側圍籬北／南段碰撞與視覺同步，只留閘門開口 z-22.2..-16.6
    box(202.4, -12.4, 0.12, 4.2, '停車場圍籬');
    box(202.4, -26.4, 0.12, 4.2, '停車場圍籬');
    circ(200.2, -14.2, 0.42, '收費閘門');
    circ(202.4, -12.7, 0.22, '停車場標示牌柱');
    circ(202.4, -10.3, 0.22, '停車場標示牌柱');
    circ(201.5, -12.6, 0.42, '繳費機');
    box(199.5, -9.7, 0.62, 0.45, '自動販賣機');
    obs.push({ x: HOME_PARK_STALL_X, z: HOME_PARK_STALL_Z[4], radius: 0, hw: 2.18, hl: 0.92, yaw: Math.PI / 2, label: '停放車輛' });
    // 聯絡小路護欄/木欄（連續 OBB 段，車擋在路外滑開不穿模）＋
    // 路標桿、匯入段松樹、公路直行緩衝擋牆
    {
      const L = CONNECTOR_LENGTH;
      const railSegObs = (arcFrom: number, arcTo: number, side: number) => {
        let a = arcFrom;
        while (a < arcTo) {
          const step = a < CONNECTOR_SOUTH_ARC[1] + 20 ? 6 : a > CONNECTOR_MERGE_ARC - 40 ? 8 : 24;
          const b = Math.min(arcTo, a + step);
          const pa = getConnectorPointAtArc(a);
          const pb = getConnectorPointAtArc(b);
          const mid = getConnectorPointAtArc((a + b) / 2);
          const nx = -mid.dz, nz = mid.dx;
          obs.push({
            x: mid.x + nx * side * CONNECTOR_RAIL_OFFSET,
            z: mid.z + nz * side * CONNECTOR_RAIL_OFFSET,
            radius: 0, hw: 0.14, hl: Math.hypot(pb.x - pa.x, pb.z - pa.z) / 2 + 0.3,
            yaw: Math.atan2(-mid.dx, -mid.dz),
            label: '小路護欄',
          });
          a = b;
        }
      };
      railSegObs(40, L - 12, 1);
      railSegObs(40, L - 48, -1);
      for (const pt of this.connectorSignPosts) circ(pt.x, pt.z, 0.22, '路牌');
      for (const pt of this.connectorTreeObstacles) circ(pt.x, pt.z, 0.34, '松樹');
      box(HIGHWAY_X, -1518, 5.2, 0.3, '緩衝擋牆');
    }
    // 家前停車場閘桿本體（動態參照，update 依開合切換位置）
    obs.push(this.homeGateArmObstacle);
    obs.push(...this.coastalCamp.getObstacles());
    return obs;
  }

  /** 步行邊界：客廳／車庫不穿牆。 */
  public clampWalker(x: number, z: number): { x: number; z: number } {
    if (this.stage === 'living' || this.stage === 'sofa') {
      return {
        x: THREE.MathUtils.clamp(x, HOME_CENTER.x - 5.9, HOME_CENTER.x + 5.9),
        z: THREE.MathUtils.clamp(z, -4.35, 4.35),
      };
    }
    if (this.stage === 'garage') {
      return {
        x: THREE.MathUtils.clamp(x, GARAGE_CENTER.x - 8.4, GARAGE_CENTER.x + 8.4),
        z: THREE.MathUtils.clamp(z, -7.4, 7.4),
      };
    }
    if (this.stage === 'highway' || this.stage === 'returning') {
      if (x < 130 && z > -70) return { x, z }; // 已匯入海岸路/營地，自由步行
      const conn = getConnectorProgress(x, z);
      if (conn.dist < 10 && conn.arc > 40) {
        // 聯絡小路上步行（例如停車查看）：夾在欄杆內
        if (conn.dist > 5.6) {
          const pull = (conn.dist - 5.6) / conn.dist;
          return { x: x + (conn.px - x) * pull, z: z + (conn.pz - z) * pull };
        }
        return { x, z };
      }
      let minWalkX = HIGHWAY_X - 27;
      let maxWalkX = HIGHWAY_X + 27;
      if (inCoastalCamp(x, z)) maxWalkX = 278; // 濱海營地草地＋沙灘步行範圍
      if (Math.abs(z + 640) < 20) minWalkX = HIGHWAY_X - 38;
      if (Math.abs(z + 1080) < 20) maxWalkX = HIGHWAY_X + 38;
      for (const lot of PAID_PARKING_LOTS) {
        if ((lot.id === 'familymart' || lot.id === 'seven') && z >= lot.bounds.minZ - 2 && z <= lot.bounds.maxZ + 2) {
          minWalkX = Math.min(minWalkX, lot.bounds.minX - 1);
          maxWalkX = Math.max(maxWalkX, lot.bounds.maxX + 1);
        }
      }
      let cx = THREE.MathUtils.clamp(x, minWalkX, maxWalkX);
      const cz = THREE.MathUtils.clamp(z, HIGHWAY_END_Z + 4, -4);
      // 便利商店牆面碰撞：只能從自動門進出，不要穿玻璃／後牆。
      for (const store of HIGHWAY_STORES) {
        if (store.kind !== 'store') continue;
        const off = (cx - HIGHWAY_X) * store.side; // 往店內方向的距離
        const dz = cz - store.z;
        const fm = store.id === 'familymart' || store.id === 'seven'; // GLB 店面較深較窄
        const depthOff = fm ? 30.4 : 23.4;
        const rearClamp = fm ? 29.0 : 22.6;
        const halfW = fm ? 5.9 * STORE_GLB_WIDE : 8.4;
        const sideInner = fm ? 5.1 * STORE_GLB_WIDE : 7.6;
        if (off > 12.6 && off < depthOff && Math.abs(dz) < halfW) {
          // 門面玻璃由障礙碰撞擋（開口 z±1.8）；這裡不再把人吸回門外，
          // 否則與碰撞解算在門框角落互相推擠，搖桿斜推會卡住。
          if (off > rearClamp) cx = HIGHWAY_X + store.side * rearClamp;
        }
        if (off > 13 && off < depthOff - 0.4 && Math.abs(dz) >= sideInner && Math.abs(dz) < halfW) {
          // 側牆：人在店內時擋住，人在店外不吸進去
          if (Math.abs(z - store.z) < sideInner) {
            return { x: cx, z: store.z + Math.sign(dz || 1) * sideInner };
          }
        }
      }
      return { x: cx, z: cz };
    }
    return { x, z };
  }

  /** 天暗／下雨時室內燈自動補亮，室內不跟著全暗（Mo 2026-12-13）。 */
  public setIndoorLighting(nightFactor: number, rainIntensity: number): void {
    const boost = 1 + nightFactor * 0.55 + rainIntensity * 0.25;
    for (const e of this.indoorLights) e.light.intensity = e.base * boost;
    for (const m of this.storeSignMats) m.emissiveIntensity = 0.35 + nightFactor * 0.75;
  }

  /** main 每幀告知步行玩家位置，供商店電動門感應。 */
  public setDoorSensor(x: number, z: number, active: boolean): void {
    this.doorSensorPos = { x, z, active };
  }
  public garageDoorOpen01(): number { return this.doorOpen01; }
  /** 濱海木門感應：汽車／單車／行人任一接近門口就往裡開。 */
  public setCoastalSensor(pts: { x: number; z: number }[]): void {
    this.coastalCamp.setSensorPoints(pts);
  }
  public coastalGateOpen01(): number { return this.coastalCamp.gateOpen01; }
  public storeDoorOpen01(id: string): number { return this.storeDoors.get(id)?.open01 ?? 0; }

  public update(dt: number): void {
    this.elapsed += dt;
    // 商店 GLB 載入失敗／被作廢時定期重試，不依賴玩家移動觸發；
    // 已載入或載入中時 updateStoreGlbLifecycle 本身是 no-op。
    if (this.elapsed >= this.storeGlbRetryAt) {
      this.storeGlbRetryAt = this.elapsed + 2;
      this.updateStoreGlbLifecycle();
    }
    this.shoreTime.value = this.elapsed; // 公路海面泡沫／波紋推進
    this.coastalCamp.update(dt);
    // 客廳電視靜音循環：約 6fps 把影片畫格畫到電視貼圖（面板開著時不用）；
    // 電視本體在畫面中不大，6fps/256x144 足夠且大幅降低貼圖上傳量。
    // 鏡頭沒看向電視（背對／畫面外）或頁面在背景時完全不畫、不上傳，
    // 避免白白佔用 iPad 的解碼後處理與 GPU 上傳（2026-12-21 Mo 仍卡）。
    if (this.isLivingStage() && !this.tvVideoOpen && this.tvVideoEl && !this.tvVideoEl.paused &&
        !document.hidden) {
      this.tvFrameTimer += dt;
      if (this.tvFrameTimer >= 1 / 6) {
        this.tvFrameTimer = 0;
        if (this.tvScreenInView()) {
          this.attachTvVideoTexture();
          this.drawTvFrame();
        }
      }
    }
    this.updateReselectVisibility();
    // 車庫捲門自動開關（2026-12-16 Mo）：裝完器材在庫內開門出發；
    // 車完全開出（車尾離門）後自動關上；回程到門口附近自動打開；
    // 停回庫內後關上。vanRoot 即露營車位置。
    {
      const vx = this.vanRoot.position.x;
      const vz = this.vanRoot.position.z;
      const nearDoorX = Math.abs(vx - GARAGE_CENTER.x) < 7;
      let target = 0;
      if (this.doorOpening && Math.abs(vx - GARAGE_CENTER.x) < 10 && vz > -26 && vz < 7) target = 1; // 自駕回家提早開門
      else if (this.stage === 'highway' && nearDoorX && vz > -13 && vz < -5) target = 1; // 剛出門還沒完全離開
      else if (this.stage === 'returning' && Math.hypot(vx - GARAGE_CENTER.x, vz + 8.15) < 20) target = 1;
      // 車開出後晚 3 秒才開始關（Mo 2026-12-20 更正）：車尾完全
      // 離開門口（target 轉 0）後先保持全開 3 秒，之後才以原速度
      // 關上；只套用出發（highway）方向，回程進庫停好照舊即時關。
      // 車若在等待期間又回到門口，target 回 1 並重新計時，不夾車。
      if (target === 1) this.garageDoorCloseWait = 3;
      else if (this.stage === 'highway' && this.doorOpen01 > 0 && this.garageDoorCloseWait > 0) {
        this.garageDoorCloseWait -= dt;
        target = 1;
      }
      const step = dt / 2.2; // 開／關速度維持原樣，不放慢
      this.doorOpen01 = THREE.MathUtils.clamp(
        this.doorOpen01 + Math.sign(target - this.doorOpen01) * Math.min(step, Math.abs(target - this.doorOpen01)), 0, 1);
      const e = this.doorOpen01 * this.doorOpen01 * (3 - 2 * this.doorOpen01);
      this.garageDoor.position.y = JOURNEY_FLOOR_Y + 1.7 + e * 3.3;
    }
    // 商店玻璃電動門：客人步行到門口 5.0m 內先滑開（搖桿走近不用
    // 在門前等門，2026-12-16 Mo），離開 6.4m 後關上
    for (const d of this.storeDoors.values()) {
      const doorX = HIGHWAY_X + d.store.side * 13;
      const dist = this.doorSensorPos.active
        ? Math.hypot(this.doorSensorPos.x - doorX, this.doorSensorPos.z - d.store.z)
        : 999;
      if (dist <= 5.0) d.target = 1;
      else if (dist > 6.4) d.target = 0;
      const step = dt / 0.9;
      d.open01 = THREE.MathUtils.clamp(
        d.open01 + Math.sign(d.target - d.open01) * Math.min(step, Math.abs(d.target - d.open01)), 0, 1);
      const e = d.open01 * d.open01 * (3 - 2 * d.open01);
      for (const panel of d.panels) {
        const closedZ = panel.userData.closedZ as number;
        panel.position.z = closedZ + Math.sign(closedZ) * e * 2.42;
      }
      const sm = d.sensor.material as THREE.MeshStandardMaterial;
      const sensed = d.target > 0;
      sm.color.set(sensed ? 0x51e07a : 0xff5a4e);
      sm.emissive.set(sensed ? 0x1fae4e : 0xff2d1e);
    }
    // 家前停車場閘門：車／步行／騎單車靠近 8m 內欄杆自動往上抬；
    // 出場未繳費 main 鎖住。感應含玩家本人（2026-12-26 Mo：繳費後
    // 騎單車到閘門桿也要抬起，不能只認露營車讓人穿桿或卡桿前）。
    {
      let dist = Math.hypot(this.vanRoot.position.x - HOME_PARK_GATE.x,
        this.vanRoot.position.z - HOME_PARK_GATE.z);
      if (this.doorSensorPos.active) {
        dist = Math.min(dist, Math.hypot(this.doorSensorPos.x - HOME_PARK_GATE.x,
          this.doorSensorPos.z - HOME_PARK_GATE.z));
      }
      const target = dist < 8 && !this.homeGateHold ? 1 : 0;
      const step = dt / 1.4;
      this.homeGateOpen01 = THREE.MathUtils.clamp(
        this.homeGateOpen01 + Math.sign(target - this.homeGateOpen01) *
        Math.min(step, Math.abs(target - this.homeGateOpen01)), 0, 1);
      const e = this.homeGateOpen01 * this.homeGateOpen01 * (3 - 2 * this.homeGateOpen01);
      // 欄杆沿 -z 完整跨開口，開啟時整支往上抬起（Mo 2026-12-19/20 確認）
      if (this.homeGateArm) this.homeGateArm.rotation.x = e * 1.45;
      // 桿未抬到位就是實體障礙擋人車；抬起後移開不擋通道。
      if (this.homeGateOpen01 < 0.72) {
        this.homeGateArmObstacle.x = 200.2;
        this.homeGateArmObstacle.z = -18.35;
      } else {
        this.homeGateArmObstacle.x = 9999;
        this.homeGateArmObstacle.z = 9999;
      }
    }
    // 機器人店員揮手迎客（兩店相位錯開）
    for (const clerk of this.clerkJoints) {
      const j = clerk.joints;
      const t = this.elapsed + clerk.phase;
      if (j.Upper_Arm_L) { j.Upper_Arm_L.rotation.z = 2.55 + Math.sin(t * 2.1) * 0.08; j.Upper_Arm_L.rotation.x = -0.15; }
      if (j.Forearm_L) j.Forearm_L.rotation.z = 0.25 + Math.sin(t * 4.6) * 0.5;
      if (j.Hand_L) j.Hand_L.rotation.z = Math.sin(t * 4.6 + 0.6) * 0.35;
      if (j.Upper_Arm_R) { j.Upper_Arm_R.rotation.x = -0.55; j.Upper_Arm_R.rotation.z = -0.2; }
      if (j.Forearm_R) j.Forearm_R.rotation.x = -0.4;
      if (j.Head) { j.Head.rotation.z = Math.sin(t * 1.4) * 0.06; j.Head.rotation.y = Math.sin(t * 0.7) * 0.18; }
      if (j.Torso) j.Torso.rotation.y = Math.sin(t * 0.7) * 0.05;
    }
    // MAZY AI 機器人揮手（GLB 關節：左臂舉起、前臂擺動、頭微歪）
    const rj = this.robotJoints;
    if (rj.Upper_Arm_L) {
      rj.Upper_Arm_L.rotation.z = 2.55 + Math.sin(this.elapsed * 2.1) * 0.08;
      rj.Upper_Arm_L.rotation.x = -0.15;
    }
    if (rj.Forearm_L) rj.Forearm_L.rotation.z = 0.25 + Math.sin(this.elapsed * 4.6) * 0.5;
    if (rj.Hand_L) rj.Hand_L.rotation.z = Math.sin(this.elapsed * 4.6 + 0.6) * 0.35;
    if (rj.Upper_Arm_R) { rj.Upper_Arm_R.rotation.x = -0.85; rj.Upper_Arm_R.rotation.z = -0.25; }
    if (rj.Forearm_R) rj.Forearm_R.rotation.x = -0.55;
    if (rj.Head) {
      rj.Head.rotation.z = Math.sin(this.elapsed * 1.4) * 0.06;
      rj.Head.rotation.y = Math.sin(this.elapsed * 0.7) * 0.18;
    }
    if (rj.Torso) rj.Torso.rotation.y = Math.sin(this.elapsed * 0.7) * 0.05;
    // 銀色機器手臂沖咖啡（轉台＋大臂＋小臂＋腕部流暢循環，咖啡流柱脈動）
    const bj = this.brewJoints;
    if (bj.Turret) bj.Turret.rotation.y = Math.sin(this.elapsed * 0.55) * 0.28;
    if (bj.Upper_Arm) bj.Upper_Arm.rotation.x = 0.22 + Math.sin(this.elapsed * 0.9) * 0.13;
    if (bj.Forearm) bj.Forearm.rotation.x = -0.12 + Math.sin(this.elapsed * 0.9 + 1.2) * 0.18;
    if (bj.Wrist) bj.Wrist.rotation.x = 0.25 + Math.sin(this.elapsed * 1.7) * 0.18;
    if (bj.Finger_L) bj.Finger_L.rotation.y = 0.12 + Math.sin(this.elapsed * 2.2) * 0.06;
    if (bj.Finger_R) bj.Finger_R.rotation.y = -0.12 - Math.sin(this.elapsed * 2.2) * 0.06;
    if (this.coffeeStream) {
      const flow = 0.55 + 0.45 * Math.sin(this.elapsed * 2.6);
      this.coffeeStream.scale.set(flow, 0.85 + flow * 0.3, flow);
      this.coffeeStream.visible = flow > 0.25;
    }
    // 第二座手臂：相位錯開打奶泡／倒抹茶，綠色流柱與 A 座交替
    const bj2 = this.brewJoints2;
    if (bj2.Turret) bj2.Turret.rotation.y = Math.sin(this.elapsed * 0.55 + 2.6) * 0.3;
    if (bj2.Upper_Arm) bj2.Upper_Arm.rotation.x = 0.22 + Math.sin(this.elapsed * 0.9 + 2.8) * 0.13;
    if (bj2.Forearm) bj2.Forearm.rotation.x = -0.12 + Math.sin(this.elapsed * 0.9 + 4.0) * 0.18;
    if (bj2.Wrist) bj2.Wrist.rotation.x = 0.25 + Math.sin(this.elapsed * 1.7 + 1.9) * 0.2;
    if (bj2.Finger_L) bj2.Finger_L.rotation.y = 0.12 + Math.sin(this.elapsed * 2.2 + 1.4) * 0.06;
    if (bj2.Finger_R) bj2.Finger_R.rotation.y = -0.12 - Math.sin(this.elapsed * 2.2 + 1.4) * 0.06;
    if (this.coffeeStream2) {
      const flow2 = 0.55 + 0.45 * Math.sin(this.elapsed * 2.6 + Math.PI);
      this.coffeeStream2.scale.set(flow2, 0.85 + flow2 * 0.3, flow2);
      this.coffeeStream2.visible = flow2 > 0.25;
    }
    // 客廳咖啡熱氣：上升、輕擺、放大漸淡，循環不息
    for (const s of this.livingCoffeeSteams) {
      const t = (this.elapsed * 0.32 + s.phase) % 1;
      s.sprite.position.set(
        s.x + Math.sin(this.elapsed * 1.6 + s.phase * 12.6) * 0.028 * t,
        s.y + t * 0.42,
        s.z + Math.cos(this.elapsed * 1.3 + s.phase * 9.4) * 0.014 * t,
      );
      const sc = 0.07 + t * 0.15;
      s.sprite.scale.set(sc, sc * 1.45, 1);
      (s.sprite.material as THREE.SpriteMaterial).opacity = Math.sin(t * Math.PI) * 0.62;
    }
    if (this.tvScreen) {
      const m = this.tvScreen.material as THREE.MeshStandardMaterial;
      m.emissiveIntensity = 0.5 + Math.sin(this.elapsed * 2.2) * 0.12;
    }
    if (this.carryModel) {
      this.carryModel.position.y = (this.carrying === 'pano' ? -0.22 : -0.42) + Math.sin(this.elapsed * 7) * 0.012;
    }
  }
}
