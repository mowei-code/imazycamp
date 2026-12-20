import * as THREE from 'three';
import type { BikeState, CampItemType, GearType, Obstacle, TentStyle } from './types';
import type { FirewoodPickup, LoadedModels } from './world';
import { getShoreZ, getSurfaceHeight, getTerrainNormal, WORLD_HALF } from './terrain';
import { TentInterior, tentDoorLocalZSign } from './tent';
import { isBlocked, moveWithCollision, resolveObstacles, vanObstacle, PERSON_RADIUS } from './collision';

export const TENT_STYLE_ORDER: TentStyle[] = ['aframe', 'dome', 'bell'];

export const TENT_STYLE_LABELS: Record<TentStyle, string> = {
  aframe: '經典三角帳篷',
  dome: '圓頂露營帳篷',
  bell: '印第安鐘型帳篷',
};

export const CAMP_ITEM_LABELS: Record<CampItemType, string> = {
  tent: '帳篷',
  lantern: '營燈',
  chair: '摺疊椅',
  table_set: '露營桌椅組',
  cooking: '戶外炊具',
  coffee: '手沖咖啡器具',
  campfire: '營火',
  sleeping: '睡袋',
  cooler: '食材冰桶',
  backpack: '登山背包',
};

export interface PlacedCampfire {
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  lit: boolean;
  light: THREE.PointLight;
  flames: THREE.Mesh[];
  embers: { mesh: THREE.Mesh; phase: number; speed: number; radius: number }[];
  smokes: { sprite: THREE.Sprite; phase: number; speed: number }[];
}

export interface PlacedChair {
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface PlacedLantern {
  group: THREE.Group;
  light: THREE.PointLight;
  x: number;
  y: number;
  z: number;
}

export interface PlacedTent {
  group: THREE.Group;
  style: TentStyle;
  light: THREE.PointLight;
  glowMaterials: THREE.MeshStandardMaterial[];
  /** 帳篷內部（睡墊、睡袋、充氣椅、營燈＋燈串），掛在 group 底下跟著帳篷走。 */
  interior: TentInterior;
  x: number;
  y: number;
  z: number;
}

export interface PlacedCookingStation {
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  cooking: boolean;
  burnerLight: THREE.PointLight;
  flames: THREE.Mesh[];
  steams: { sprite: THREE.Sprite; phase: number; speed: number; baseX: number; baseZ: number }[];
}

export interface PlacedCoffeeStation {
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  brewTimer: number; // > 0 when freshly brewed & steaming warmly
  warmLight: THREE.PointLight;
  steams: { sprite: THREE.Sprite; phase: number; speed: number; baseX: number; baseZ: number }[];
}

export interface PlacedCampItem {
  id: string;
  kind: CampItemType;
  label: string;
  tentStyle?: TentStyle;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  yaw: number;
  yOffset: number;
  hitRadius: number;
  hitHeight: number;
  ringRadius: number;
  tent?: PlacedTent;
  lantern?: PlacedLantern;
  chair?: PlacedChair;
  tableSet?: THREE.Group;
  linkedChairs?: PlacedChair[];
  cooking?: PlacedCookingStation;
  coffee?: PlacedCoffeeStation;
  campfire?: PlacedCampfire;
}

export interface DeleteItemResult {
  deleted: boolean;
  kind?: CampItemType;
  label?: string;
  woodRefund: number;
  wasSeated: boolean;
}

export interface WalkInput {
  forward: number; // -1..1
  right: number;   // -1..1
  sprint: boolean;
  power?: number; // 0.2..1.0 搖桿下方半圓拉條的走路馬力上限，預設 1.0（不限）
}

export interface InteractionTarget {
  kind:
    | 'enter_van'
    | 'enter_driver_door'
    | 'enter_passenger_door'
    | 'enter_cabin'
    | 'enter_tent'
    | 'toggle_awning'
    | 'bike_rack_detach'
    | 'bike_rack_attach'
    | 'mount_bike'
    | 'firewood'
    | 'campfire'
    | 'cooking'
    | 'coffee'
    | 'chair'
    | 'stand_up';
  label: string;
  tent?: PlacedTent;
  firewood?: FirewoodPickup;
  campfire?: PlacedCampfire;
  chair?: PlacedChair;
  cooking?: PlacedCookingStation;
  coffee?: PlacedCoffeeStation;
}

interface FloatingNote {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class CampingController {
  public x = -11;
  public y = 2;
  public z = 0;
  public yaw = 0;
  public pitch = -0.05;
  public isMoving = false;
  public seatedChair: PlacedChair | null = null;
  public tentStyle: TentStyle = 'aframe';

  public campfires: PlacedCampfire[] = [];
  public chairs: PlacedChair[] = [];
  public lanterns: PlacedLantern[] = [];
  public tents: PlacedTent[] = [];
  public tableSets: THREE.Group[] = [];
  public cookingStations: PlacedCookingStation[] = [];
  public coffeeStations: PlacedCoffeeStation[] = [];
  public placedItems: PlacedCampItem[] = [];

  // Selection, hover & post-placement editing state
  public hoveredItem: PlacedCampItem | null = null;
  public selectedItem: PlacedCampItem | null = null;
  public isMovingItem = false;
  public placementYawOffset = 0;

  private nextItemSeq = 1;
  private moveOrigin: { x: number; y: number; z: number; yaw: number } | null = null;
  private moveYaw = 0;

  private scene: THREE.Scene;
  private models: LoadedModels;
  private campGroup = new THREE.Group();

  // Holographic placement preview
  private previewGroup = new THREE.Group();
  private previewMat: THREE.MeshBasicMaterial;
  private previewModels: Partial<Record<GearType, THREE.Group>> = {};
  private tentPreviewModels: Record<TentStyle, THREE.Group>;
  private previewValid = false;
  private previewPos = new THREE.Vector3();
  private previewYaw = 0;
  // 放不下的原因（擺放失敗時顯示，也即時顯示在編輯列標題上）
  private previewInvalidReason: string | null = null;

  /** 目前預覽位置是否可以擺放（只在擺放／移動預覽顯示時有意義） */
  public get placementValid(): boolean {
    return this.previewValid;
  }

  /** 目前預覽放不下的原因；可以擺放時為 null */
  public get placementInvalidReason(): string | null {
    return this.previewInvalidReason;
  }

  /**
   * 白點準心瞄準落點：沿著相機中央射線找地形交點。
   * 2026-12-11 置放優化：以前預覽永遠固定在玩家前方 placeDist 公尺，
   * 要走路、轉身才能移到想要的位置，很難精準對位。現在白點指到哪、
   * 預覽就跟到哪，站著不動、拖動畫面就能瞄準；看向天空、射線碰不到
   * 地面時才退回舊的固定距離。落點離玩家的水平距離夾在
   * [1.2, placeDist + 1.5] 公尺內，不會一下跑太遠。
   */
  private resolveAimGroundPoint(
    aimOrigin: THREE.Vector3,
    aimDir: THREE.Vector3,
    placeDist: number
  ): { x: number; z: number } | null {
    const minDist = 1.2;
    const maxDist = placeDist + 1.5;
    const step = 0.25;
    const maxT = 9;
    let prevT = 0;
    let prevX = aimOrigin.x;
    let prevZ = aimOrigin.z;
    let prevGap = aimOrigin.y - getSurfaceHeight(prevX, prevZ, aimOrigin.y);
    for (let t = step; t <= maxT; t += step) {
      const x = aimOrigin.x + aimDir.x * t;
      const z = aimOrigin.z + aimDir.z * t;
      const gap = aimOrigin.y + aimDir.y * t - getSurfaceHeight(x, z, aimOrigin.y);
      if (gap <= 0) {
        // 線性內插出射線穿過地面的點
        const f = prevGap / Math.max(prevGap - gap, 1e-6);
        const ix = prevX + (x - prevX) * f;
        const iz = prevZ + (z - prevZ) * f;
        let dx = ix - this.x;
        let dz = iz - this.z;
        const d = Math.hypot(dx, dz);
        if (d < 1e-6) return { x: this.x, z: this.z };
        if (d < minDist) {
          dx = (dx / d) * minDist;
          dz = (dz / d) * minDist;
          return { x: this.x + dx, z: this.z + dz };
        }
        if (d > maxDist) {
          dx = (dx / d) * maxDist;
          dz = (dz / d) * maxDist;
          return { x: this.x + dx, z: this.z + dz };
        }
        return { x: ix, z: iz };
      }
      prevT = t;
      prevX = x;
      prevZ = z;
      prevGap = gap;
    }
    void prevT;
    return null;
  }

  /** 預覽落點：有準心射線就用瞄準點，沒有（看向天空）就退回舊的固定距離。 */
  private resolvePlacementPoint(
    placeDist: number,
    aimRay: { origin: THREE.Vector3; dir: THREE.Vector3 } | null | undefined
  ): { x: number; z: number } {
    if (aimRay) {
      const hit = this.resolveAimGroundPoint(aimRay.origin, aimRay.dir, placeDist);
      if (hit) return hit;
    }
    return {
      x: this.x - Math.sin(this.yaw) * placeDist,
      z: this.z - Math.cos(this.yaw) * placeDist,
    };
  }

  /** 檢查落點能不能放：陸地／邊界、木柴、太靠近露營車、跟已放的器具重疊。 */
  private checkPlacementValid(
    px: number,
    pz: number,
    metrics: { ringRadius: number; hitRadius: number },
    hasWood: boolean,
    vanPos: { x: number; z: number } | null | undefined
  ): void {
    const onLand = pz < getShoreZ(px) - 1.2 && Math.abs(px) < WORLD_HALF - 8;
    let vanTooClose = false;
    if (vanPos) {
      // 露營車半長約 2.4m：2.7m 內都算壓到車身，不能放
      vanTooClose = Math.hypot(px - vanPos.x, pz - vanPos.z) < 2.7;
    }
    let itemOverlap = false;
    for (const it of this.placedItems) {
      // 正在移動的那件本身不算（它已經隱藏起來了）
      if (this.isMovingItem && this.selectedItem === it) continue;
      const d = Math.hypot(px - it.x, pz - it.z);
      if (d < (metrics.hitRadius + it.hitRadius) * 0.55) {
        itemOverlap = true;
        break;
      }
    }
    this.previewValid = onLand && hasWood && !vanTooClose && !itemOverlap;
    this.previewInvalidReason = !onLand
      ? '無法在水中或邊界外擺放裝備'
      : !hasWood
        ? '木柴不足！搭建營火需要 3 根木柴'
        : vanTooClose
          ? '太靠近露營車了，換個空曠一點的位置'
          : itemOverlap
            ? '這裡已經有東西了，換個位置'
            : null;
  }

  // Invisible generous raycast collider material
  private hitColliderMat: THREE.MeshBasicMaterial;

  // Glowing ground selection & hover rings + facing arrow
  private hoverRingGroup = new THREE.Group();
  private hoverRingMat: THREE.MeshBasicMaterial;
  private selectRingGroup = new THREE.Group();
  private selectRingMat: THREE.MeshBasicMaterial;
  private selectArrowMat: THREE.MeshBasicMaterial;
  private savedEmissives = new WeakMap<
    THREE.MeshStandardMaterial,
    { color: THREE.Color; intensity: number }
  >();
  private highlightedItem: PlacedCampItem | null = null;

  // Reusable scratch math objects
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpSlopeQuat = new THREE.Quaternion();
  private readonly tmpYawQuat = new THREE.Quaternion();
  private readonly tmpCenter = new THREE.Vector3();
  private readonly tmpToCenter = new THREE.Vector3();
  private readonly tmpDoor = new THREE.Vector3();

  /** 某一頂帳篷的門口在世界上的位置（進出、瞄準都用它）。 */
  public getTentDoorPosition(tent: PlacedTent, out: THREE.Vector3): THREE.Vector3 {
    return tent.interior.getDoorWorldPosition(out);
  }

  /** 離玩家最近的帳篷門口（3.2m 內才回傳，否則 null）。 */
  public getNearestTentDoor(
    px: number,
    pz: number
  ): { tent: PlacedTent; dist: number } | null {
    let best: PlacedTent | null = null;
    let bestD = 3.2;
    for (const t of this.tents) {
      t.interior.getDoorWorldPosition(this.tmpDoor);
      const d = Math.hypot(px - this.tmpDoor.x, pz - this.tmpDoor.z);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    return best ? { tent: best, dist: bestD } : null;
  }

  // First-person Acoustic Guitar viewmodel attached to camera
  private guitarPivot = new THREE.Group();
  private guitarStrumAnim = 0;
  private noteTex: THREE.CanvasTexture;
  private smokeTex: THREE.CanvasTexture;
  private steamTex: THREE.CanvasTexture;
  private floatingNotes: FloatingNote[] = [];

  private bobPhase = 0;

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, models: LoadedModels) {
    this.scene = scene;
    this.models = models;
    scene.add(this.campGroup);

    // Invisible raycastable collider material (colorWrite=false keeps it 100% invisible while raycaster hits it)
    this.hitColliderMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
      side: THREE.DoubleSide,
    });

    // Hover ground ring (soft warm gold)
    this.hoverRingMat = new THREE.MeshBasicMaterial({
      color: '#ffd58a',
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const hoverRingMesh = new THREE.Mesh(new THREE.RingGeometry(0.86, 1.0, 40), this.hoverRingMat);
    hoverRingMesh.rotation.x = -Math.PI * 0.5;
    hoverRingMesh.position.y = 0.045;
    this.hoverRingGroup.add(hoverRingMesh);
    this.hoverRingGroup.visible = false;
    scene.add(this.hoverRingGroup);

    // Selection / placement ground ring + forward direction chevron
    this.selectRingMat = new THREE.MeshBasicMaterial({
      color: '#7ef5b4',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.selectArrowMat = new THREE.MeshBasicMaterial({
      color: '#fff4cf',
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const selRingOuter = new THREE.Mesh(new THREE.RingGeometry(0.84, 1.0, 48), this.selectRingMat);
    selRingOuter.rotation.x = -Math.PI * 0.5;
    selRingOuter.position.y = 0.05;
    const selRingFill = new THREE.Mesh(
      new THREE.CircleGeometry(0.84, 36),
      new THREE.MeshBasicMaterial({
        color: '#7ef5b4',
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    selRingFill.rotation.x = -Math.PI * 0.5;
    selRingFill.position.y = 0.042;
    selRingFill.name = 'ringFill';

    // Facing direction triangle arrow pointing along local +Z (front of placed item)
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 0.28);
    arrowShape.lineTo(-0.18, -0.06);
    arrowShape.lineTo(0.18, -0.06);
    arrowShape.closePath();
    const arrowMesh = new THREE.Mesh(new THREE.ShapeGeometry(arrowShape), this.selectArrowMat);
    arrowMesh.rotation.x = Math.PI * 0.5;
    arrowMesh.position.set(0, 0.058, 1.08);

    this.selectRingGroup.add(selRingOuter, selRingFill, arrowMesh);
    this.selectRingGroup.visible = false;
    scene.add(this.selectRingGroup);

    // Placement ghost material
    this.previewMat = new THREE.MeshBasicMaterial({
      color: '#ffd58a',
      transparent: true,
      opacity: 0.42,
      wireframe: false,
      depthWrite: false,
    });

    const makePreview = (src: THREE.Group, scale = 1): THREE.Group => {
      const clone = src.clone();
      clone.scale.setScalar(scale);
      clone.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          (o as THREE.Mesh).material = this.previewMat;
          o.castShadow = false;
          o.receiveShadow = false;
        }
      });
      clone.visible = false;
      this.previewGroup.add(clone);
      return clone;
    };

    this.tentPreviewModels = {
      aframe: makePreview(models.tent, 1.0),
      dome: makePreview(models.tentDome, 1.0),
      bell: makePreview(models.tentBell, 1.0),
    };
    this.previewModels.lantern = makePreview(models.lantern, 1.0);
    this.previewModels.chair = makePreview(models.chair, 1.0);
    this.previewModels.table_set = makePreview(models.campTableSet, 1.0);
    this.previewModels.cooking = makePreview(models.cookingGear, 1.0);
    this.previewModels.coffee = makePreview(models.coffeeGear, 1.0);
    this.previewModels.campfire = makePreview(models.campfire, 1.0);
    this.previewModels.sleeping = makePreview(this.buildSimpleGearModel('sleeping'), 1.0);
    this.previewModels.cooler = makePreview(this.buildSimpleGearModel('cooler'), 1.0);
    this.previewModels.backpack = makePreview(this.buildSimpleGearModel('backpack'), 1.0);
    scene.add(this.previewGroup);

    // Setup 1st-person acoustic guitar viewmodel attached to camera
    const guitarClone = models.guitar.clone();
    guitarClone.scale.setScalar(0.58);
    guitarClone.position.set(0.36, -0.32, -0.68);
    guitarClone.rotation.set(0.16, Math.PI - 0.52, -0.22);
    guitarClone.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
    const guitarFill = new THREE.PointLight('#ffdca8', 1.15, 2.4, 1.4);
    guitarFill.position.set(0.25, 0.05, -0.25);
    this.guitarPivot.add(guitarClone, guitarFill);
    this.guitarPivot.visible = false;
    camera.add(this.guitarPivot);

    this.noteTex = this.createMusicNoteTexture();
    this.smokeTex = this.createSmokeTexture();
    this.steamTex = this.createSteamTexture();
  }

  private createSmokeTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
      g.addColorStop(0, 'rgba(215, 205, 195, 0.72)');
      g.addColorStop(0.5, 'rgba(180, 172, 165, 0.34)');
      g.addColorStop(1, 'rgba(160, 155, 150, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createSteamTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 28);
      g.addColorStop(0, 'rgba(255, 250, 240, 0.75)');
      g.addColorStop(0.55, 'rgba(245, 238, 228, 0.32)');
      g.addColorStop(1, 'rgba(240, 234, 226, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createMusicNoteTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 64, 64);
      ctx.font = 'bold 46px serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffe09c';
      ctx.shadowColor = '#ff8c32';
      ctx.shadowBlur = 10;
      ctx.fillText('♪', 32, 34);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public setTentStyle(style: TentStyle): void {
    this.tentStyle = style;
  }

  public cycleTentStyle(): TentStyle {
    const idx = TENT_STYLE_ORDER.indexOf(this.tentStyle);
    this.tentStyle = TENT_STYLE_ORDER[(idx + 1) % TENT_STYLE_ORDER.length];
    return this.tentStyle;
  }

  public spawnAt(pos: THREE.Vector3, yaw: number): void {
    this.x = pos.x;
    this.z = pos.z;
    this.y = getSurfaceHeight(this.x, this.z, pos.y > 0 ? pos.y : undefined);
    this.yaw = yaw;
    this.pitch = -0.04;
    this.seatedChair = null;
  }

  public addLookDelta(dx: number, dy: number): void {
    this.yaw -= dx * 0.0024;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0022, -1.15, 1.15);
  }

  public setGuitarVisible(visible: boolean): void {
    this.guitarPivot.visible = visible;
  }

  public triggerGuitarStrum(camera: THREE.PerspectiveCamera): void {
    this.guitarStrumAnim = 1.0;

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    for (let i = 0; i < 2; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.noteTex,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.scale.setScalar(0.24 + Math.random() * 0.1);
      sp.position
        .copy(camera.position)
        .addScaledVector(forward, 0.95 + i * 0.18)
        .addScaledVector(right, (Math.random() - 0.3) * 0.35);
      sp.position.y -= 0.16;
      this.scene.add(sp);
      this.floatingNotes.push({
        sprite: sp,
        vel: new THREE.Vector3((Math.random() - 0.5) * 0.35, 0.55 + Math.random() * 0.25, (Math.random() - 0.5) * 0.35),
        life: 0,
        maxLife: 1.55 + Math.random() * 0.4,
      });
    }
  }

  public updateWalk(
    dt: number,
    input: WalkInput,
    obstacles: Obstacle[],
    vanPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    isSitting: boolean,
    vanYaw = 0
  ): void {
    if (isSitting && this.seatedChair) {
      this.isMoving = false;
      this.x = this.seatedChair.x;
      this.z = this.seatedChair.z;
      this.y = this.seatedChair.y;
      camera.position.set(this.x, this.y + 1.12, this.z);
      camera.rotation.order = 'YXZ';
      camera.rotation.y = this.yaw;
      camera.rotation.x = this.pitch;
      camera.rotation.z = 0;
      return;
    }

    // 半圓馬力拉條：走路速度 = 4.2 m/s × 馬力，跑步速度 = 7.0 m/s × 馬力
    // （2026-12-11：走路沒有拉條會比開車還快，馬力 70% 時走路約 2.94、跑步約 4.9；
    // 100% 時走路 4.2、跑步 7.0，就是原本的速度）
    const power = THREE.MathUtils.clamp(input.power ?? 1, 0.2, 1);
    const speed = (input.sprint ? 7.0 : 4.2) * power;
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let mx = fwdX * input.forward + rightX * input.right;
    let mz = fwdZ * input.forward + rightZ * input.right;
    const len = Math.hypot(mx, mz);
    this.isMoving = len > 0.05;
    if (len > 1) {
      mx /= len;
      mz /= len;
    }

    let nextX = this.x + mx * speed * dt;
    let nextZ = this.z + mz * speed * dt;

    if (this.x > 150) {
      // 旅程區域：客廳／車庫在 z≈0，海岸公路往 -z 延伸到營地，
      // 便利商店／機器人咖啡停車下車也要能走（2026-12-13）。
      nextX = THREE.MathUtils.clamp(nextX, 160, 240);
      nextZ = THREE.MathUtils.clamp(nextZ, -1500, 30);
    } else {
      nextX = THREE.MathUtils.clamp(nextX, -WORLD_HALF + 6, WORLD_HALF - 6);
      nextZ = THREE.MathUtils.clamp(nextZ, -WORLD_HALF + 6, getShoreZ(nextX) - 0.4);
    }

    // 全域碰撞（2026-12-14 Mo：人可以直接走進車子）：玩家圓對全部
    // 障礙（樹、建築牆、吧台、貨架、路燈桿…）＋露營車身 OBB
    // （整台車實體擋住，只能開門進入）＋已置放營地器材。
    // 帳篷（可進入）與椅子（可坐）不擋；桌椅組擋桌心、椅子可坐。
    // 人物半徑 0.40：肩寬＋背包都不插進桌椅牆壁（2026-12-15 全域碰撞）
    const playerRadius = PERSON_RADIUS;
    const gearObs: Obstacle[] = [];
    for (const item of this.placedItems) {
      if (item.kind === 'tent' || item.kind === 'chair' || item.kind === 'sleeping') continue;
      const r = item.kind === 'table_set' ? 0.85
        : item.kind === 'campfire' ? 0.8
        : item.kind === 'cooking' || item.kind === 'coffee' ? 0.55
        : 0.42;
      gearObs.push({ x: item.x, z: item.z, radius: r, label: item.label });
    }
    const allObs = [
      ...obstacles,
      vanObstacle(vanPos.x, vanPos.z, vanYaw),
      ...gearObs,
    ];
    // 傳送／下車落點若落在障礙內（桌邊、牆角），一移動先推出來，
    // 不讓人物卡在物體裡（坐沙發／坐椅子不移動，不受影響）
    if (this.isMoving && isBlocked(this.x, this.z, playerRadius, allObs, getSurfaceHeight(this.x, this.z, this.y))) {
      const out = resolveObstacles(this.x, this.z, playerRadius, allObs, getSurfaceHeight(this.x, this.z, this.y));
      nextX += out.x - this.x;
      nextZ += out.z - this.z;
      this.x = out.x;
      this.z = out.z;
    }
    // 子步進移動：跑步一幀位移大也不穿薄牆／桌邊
    const res = moveWithCollision(this.x, this.z, nextX - this.x, nextZ - this.z, playerRadius, allObs, getSurfaceHeight(this.x, this.z, this.y));
    nextX = res.x;
    nextZ = res.z;
    if (this.x > 150) {
      nextX = THREE.MathUtils.clamp(nextX, 160, 240);
      nextZ = THREE.MathUtils.clamp(nextZ, -1500, 30);
    } else {
      nextX = THREE.MathUtils.clamp(nextX, -WORLD_HALF + 6, WORLD_HALF - 6);
      nextZ = THREE.MathUtils.clamp(nextZ, -WORLD_HALF + 6, getShoreZ(nextX) - 0.4);
    }

    this.x = nextX;
    this.z = nextZ;
    this.y = getSurfaceHeight(this.x, this.z, this.y);

    if (this.isMoving) {
      this.bobPhase += dt * (input.sprint ? 11.5 : 8.0);
    }
    const bobOffset = this.isMoving ? Math.sin(this.bobPhase) * 0.045 : 0;

    camera.position.set(this.x, this.y + 1.66 + bobOffset, this.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = this.yaw;
    camera.rotation.x = this.pitch;
    camera.rotation.z = 0;
  }

  private getItemMetrics(
    kind: CampItemType,
    tentStyle?: TentStyle
  ): { hitRadius: number; hitHeight: number; ringRadius: number; placeDist: number; yOffset: number } {
    if (kind === 'tent') {
      const isBell = tentStyle === 'bell';
      return {
        hitRadius: isBell ? 2.65 : 2.25,
        hitHeight: isBell ? 2.6 : 2.15,
        ringRadius: isBell ? 2.55 : 2.1,
        placeDist: isBell ? 5.0 : 4.4,
        yOffset: -0.03,
      };
    }
    if (kind === 'table_set') {
      return { hitRadius: 1.75, hitHeight: 1.35, ringRadius: 1.65, placeDist: 3.4, yOffset: -0.02 };
    }
    if (kind === 'campfire') {
      return { hitRadius: 1.25, hitHeight: 1.15, ringRadius: 1.12, placeDist: 3.2, yOffset: 0 };
    }
    if (kind === 'cooking') {
      return { hitRadius: 1.15, hitHeight: 1.35, ringRadius: 1.0, placeDist: 2.6, yOffset: 0 };
    }
    if (kind === 'coffee') {
      return { hitRadius: 1.05, hitHeight: 1.3, ringRadius: 0.9, placeDist: 2.5, yOffset: 0 };
    }
    if (kind === 'chair') {
      return { hitRadius: 0.95, hitHeight: 1.3, ringRadius: 0.86, placeDist: 2.5, yOffset: 0 };
    }
    if (kind === 'sleeping') {
      return { hitRadius: 1.05, hitHeight: 0.75, ringRadius: 0.95, placeDist: 2.6, yOffset: 0.02 };
    }
    if (kind === 'cooler') {
      return { hitRadius: 0.85, hitHeight: 0.95, ringRadius: 0.78, placeDist: 2.5, yOffset: 0.02 };
    }
    if (kind === 'backpack') {
      return { hitRadius: 0.8, hitHeight: 1.05, ringRadius: 0.72, placeDist: 2.5, yOffset: 0.02 };
    }
    // lantern
    return { hitRadius: 0.72, hitHeight: 1.1, ringRadius: 0.65, placeDist: 2.4, yOffset: 0 };
  }

  private applyTerrainTransform(
    obj: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    yaw: number,
    yOffset = 0,
    slopeBlend = 0.72
  ): void {
    getTerrainNormal(x, z, this.tmpNormal);
    this.tmpNormal.lerp(this.tmpUp, 1 - slopeBlend).normalize();
    this.tmpSlopeQuat.setFromUnitVectors(this.tmpUp, this.tmpNormal);
    this.tmpYawQuat.setFromAxisAngle(this.tmpUp, yaw);
    obj.position.set(x, y + yOffset, z);
    obj.quaternion.copy(this.tmpSlopeQuat).multiply(this.tmpYawQuat);
  }

  private createHitMesh(id: string, radius: number, height: number): THREE.Mesh {
    const geo = new THREE.CylinderGeometry(radius, radius * 1.06, height, 10);
    const mesh = new THREE.Mesh(geo, this.hitColliderMat);
    mesh.position.y = height * 0.5;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.campItemId = id;
    mesh.name = '__campHitCollider';
    return mesh;
  }

  private syncTableSetChairs(item: PlacedCampItem): void {
    if (!item.linkedChairs || item.linkedChairs.length < 2) return;
    const cos = Math.cos(item.yaw);
    const sin = Math.sin(item.yaw);
    const chairOffsets: [number, number, number][] = [
      [-0.18, 0.78, item.yaw + Math.PI],
      [0.18, -0.78, item.yaw],
    ];
    for (let i = 0; i < 2; i++) {
      const [lx, lz, cyaw] = chairOffsets[i];
      const wx = item.x + lx * cos + lz * sin;
      const wz = item.z - lx * sin + lz * cos;
      const wy = getSurfaceHeight(wx, wz, item.y);
      const ch = item.linkedChairs[i];
      ch.x = wx;
      ch.y = wy;
      ch.z = wz;
      ch.yaw = cyaw;
    }
  }

  private applyItemHighlight(item: PlacedCampItem | null): void {
    if (this.highlightedItem === item) return;

    // Restore previous item's emissive materials
    if (this.highlightedItem) {
      const prev = this.highlightedItem;
      const skipMats = new Set<THREE.Material>(prev.tent?.glowMaterials ?? []);
      prev.group.traverse((o) => {
        if (o.name === '__campHitCollider') return;
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (skipMats.has(m)) continue;
          const std = m as THREE.MeshStandardMaterial;
          if (std && std.isMeshStandardMaterial) {
            const saved = this.savedEmissives.get(std);
            if (saved) {
              std.emissive.copy(saved.color);
              std.emissiveIntensity = saved.intensity;
            }
          }
        }
      });
    }

    this.highlightedItem = item;
    if (!item) return;

    const skipMats = new Set<THREE.Material>(item.tent?.glowMaterials ?? []);
    item.group.traverse((o) => {
      if (o.name === '__campHitCollider') return;
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      let replaced = false;
      const nextMats = mats.map((m) => {
        if (skipMats.has(m)) return m;
        const std = m as THREE.MeshStandardMaterial;
        if (!std || !std.isMeshStandardMaterial) return m;
        // Clone once per mesh material if not already unique to this placed item so we don't tint all identical items
        let targetMat = std;
        if (!std.userData.__campItemUnique) {
          targetMat = std.clone();
          targetMat.userData.__campItemUnique = true;
          replaced = true;
        }
        if (!this.savedEmissives.has(targetMat)) {
          this.savedEmissives.set(targetMat, {
            color: targetMat.emissive.clone(),
            intensity: targetMat.emissiveIntensity,
          });
        }
        targetMat.emissive.set('#e8a848');
        targetMat.emissiveIntensity = Math.max(0.14, (this.savedEmissives.get(targetMat)?.intensity ?? 0) + 0.14);
        return targetMat;
      });
      if (replaced) {
        mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
      }
    });
  }

  public hitTestPlacedItem(raycaster: THREE.Raycaster, maxDistance = 18): PlacedCampItem | null {
    if (this.placedItems.length === 0) return null;

    const candidates = this.placedItems.filter(
      (item) => !(this.isMovingItem && this.selectedItem === item)
    );
    if (candidates.length === 0) return null;

    // 1. Direct raycast against generous invisible cylinder colliders
    const hitMeshes = candidates.map((c) => c.hitMesh);
    const hits = raycaster.intersectObjects(hitMeshes, false);
    if (hits.length > 0 && hits[0].distance <= maxDistance) {
      const id = hits[0].object.userData.campItemId as string | undefined;
      if (id) {
        const found = candidates.find((c) => c.id === id);
        if (found) return found;
      }
    }

    // 2. Forgiving ray-proximity fallback so small gear (lantern/chair/coffee) is effortless to tap/click
    const ray = raycaster.ray;
    let bestItem: PlacedCampItem | null = null;
    let bestScore = Infinity;

    for (const item of candidates) {
      this.tmpCenter.set(item.x, item.y + item.hitHeight * 0.48, item.z);
      this.tmpToCenter.subVectors(this.tmpCenter, ray.origin);
      const along = this.tmpToCenter.dot(ray.direction);
      if (along < 0.35 || along > maxDistance) continue;

      const perpDist = ray.distanceToPoint(this.tmpCenter);
      const allowance = item.hitRadius + 0.38;
      if (perpDist <= allowance) {
        // Favor items closer to ray centerline, with slight tie-break toward closer distance
        const score = perpDist / allowance + along * 0.015;
        if (score < bestScore) {
          bestScore = score;
          bestItem = item;
        }
      }
    }

    return bestItem;
  }

  public selectItem(item: PlacedCampItem | null): void {
    if (this.isMovingItem && this.selectedItem && this.selectedItem !== item) {
      this.cancelMoveSelectedItem();
    }
    this.selectedItem = item;
    this.isMovingItem = false;
    this.moveOrigin = null;
    this.applyItemHighlight(item);
  }

  public deselectItem(): void {
    if (this.isMovingItem) {
      this.cancelMoveSelectedItem();
    }
    this.selectedItem = null;
    this.applyItemHighlight(null);
  }

  public startMovingSelectedItem(): boolean {
    const item = this.selectedItem;
    if (!item) return false;
    if (this.isMovingItem) return true;
    this.moveOrigin = { x: item.x, y: item.y, z: item.z, yaw: item.yaw };
    this.moveYaw = item.yaw;
    this.isMovingItem = true;
    this.applyItemHighlight(null);
    item.group.visible = false;
    return true;
  }

  public confirmMoveSelectedItem(): { moved: boolean; reason?: string } {
    const item = this.selectedItem;
    if (!item || !this.isMovingItem) return { moved: false };
    if (!this.previewValid) {
      return { moved: false, reason: this.previewInvalidReason ?? '無法移動至水中或邊界外' };
    }

    const { x, y, z } = this.previewPos;
    const yaw = this.previewYaw;

    item.x = x;
    item.y = y;
    item.z = z;
    item.yaw = yaw;
    this.applyTerrainTransform(item.group, x, y, z, yaw, item.yOffset);
    item.group.visible = true;

    // Keep typed sub-records in sync
    if (item.tent) {
      item.tent.x = x;
      item.tent.y = y;
      item.tent.z = z;
    } else if (item.lantern) {
      item.lantern.x = x;
      item.lantern.y = y;
      item.lantern.z = z;
    } else if (item.chair) {
      item.chair.x = x;
      item.chair.y = y;
      item.chair.z = z;
      item.chair.yaw = yaw;
    } else if (item.tableSet) {
      this.syncTableSetChairs(item);
    } else if (item.cooking) {
      item.cooking.x = x;
      item.cooking.y = y;
      item.cooking.z = z;
    } else if (item.coffee) {
      item.coffee.x = x;
      item.coffee.y = y;
      item.coffee.z = z;
    } else if (item.campfire) {
      item.campfire.x = x;
      item.campfire.y = y;
      item.campfire.z = z;
    }

    this.isMovingItem = false;
    this.moveOrigin = null;
    this.applyItemHighlight(item);
    return { moved: true };
  }

  public cancelMoveSelectedItem(): void {
    const item = this.selectedItem;
    if (!item || !this.isMovingItem) return;
    if (this.moveOrigin) {
      item.x = this.moveOrigin.x;
      item.y = this.moveOrigin.y;
      item.z = this.moveOrigin.z;
      item.yaw = this.moveOrigin.yaw;
      this.applyTerrainTransform(item.group, item.x, item.y, item.z, item.yaw, item.yOffset);
    }
    item.group.visible = true;
    this.isMovingItem = false;
    this.moveOrigin = null;
    this.applyItemHighlight(item);
  }

  public rotateSelectedItem(deltaRad: number): boolean {
    const item = this.selectedItem;
    if (!item) return false;
    if (this.isMovingItem) {
      this.moveYaw += deltaRad;
      return true;
    }
    item.yaw += deltaRad;
    this.applyTerrainTransform(item.group, item.x, item.y, item.z, item.yaw, item.yOffset);
    if (item.chair) {
      item.chair.yaw = item.yaw;
    } else if (item.tableSet) {
      this.syncTableSetChairs(item);
    }
    return true;
  }

  public rotatePlacement(deltaRad: number): void {
    if (this.isMovingItem) {
      this.moveYaw += deltaRad;
    } else {
      this.placementYawOffset += deltaRad;
    }
  }

  public deleteSelectedItem(): DeleteItemResult {
    const item = this.selectedItem;
    if (!item) return { deleted: false, woodRefund: 0, wasSeated: false };

    this.applyItemHighlight(null);
    this.campGroup.remove(item.group);

    let wasSeated = false;
    const idx = this.placedItems.indexOf(item);
    if (idx !== -1) this.placedItems.splice(idx, 1);
    if (this.hoveredItem === item) this.hoveredItem = null;

    if (item.tent) {
      const i = this.tents.indexOf(item.tent);
      if (i !== -1) this.tents.splice(i, 1);
    } else if (item.lantern) {
      const i = this.lanterns.indexOf(item.lantern);
      if (i !== -1) this.lanterns.splice(i, 1);
    } else if (item.chair) {
      if (this.seatedChair === item.chair) {
        this.seatedChair = null;
        wasSeated = true;
      }
      const i = this.chairs.indexOf(item.chair);
      if (i !== -1) this.chairs.splice(i, 1);
    } else if (item.tableSet) {
      const i = this.tableSets.indexOf(item.tableSet);
      if (i !== -1) this.tableSets.splice(i, 1);
      if (item.linkedChairs) {
        for (const ch of item.linkedChairs) {
          if (this.seatedChair === ch) {
            this.seatedChair = null;
            wasSeated = true;
          }
          const ci = this.chairs.indexOf(ch);
          if (ci !== -1) this.chairs.splice(ci, 1);
        }
      }
    } else if (item.cooking) {
      const i = this.cookingStations.indexOf(item.cooking);
      if (i !== -1) this.cookingStations.splice(i, 1);
    } else if (item.coffee) {
      const i = this.coffeeStations.indexOf(item.coffee);
      if (i !== -1) this.coffeeStations.splice(i, 1);
    } else if (item.campfire) {
      const i = this.campfires.indexOf(item.campfire);
      if (i !== -1) this.campfires.splice(i, 1);
    }

    const woodRefund = item.kind === 'campfire' ? 3 : 0;
    const deletedKind = item.kind;
    const deletedLabel = item.label;
    this.selectedItem = null;
    this.isMovingItem = false;
    this.moveOrigin = null;

    return {
      deleted: true,
      kind: deletedKind,
      label: deletedLabel,
      woodRefund,
      wasSeated,
    };
  }

  public getItemInteractLabel(item: PlacedCampItem): string | null {
    if (item.campfire) {
      return item.campfire.lit ? null : '🔥 點燃營火';
    }
    if (item.cooking) {
      return item.cooking.cooking ? '🍳 關閉爐火' : '🍳 點燃爐火';
    }
    if (item.coffee) {
      return '☕ 手沖咖啡';
    }
    if (item.kind === 'sleeping') return '🛌 躺下休息';
    if (item.kind === 'cooler') return '🧊 打開冰桶取食材';
    if (item.kind === 'backpack') return '🎒 打開背包整理用品';
    if (item.chair || (item.linkedChairs && item.linkedChairs.length > 0)) {
      return '🪑 坐下歇息';
    }
    return null;
  }

  public updatePlacementPreview(
    selectedGear: GearType,
    isWalking: boolean,
    firewoodCount: number,
    aimRay?: { origin: THREE.Vector3; dir: THREE.Vector3 } | null,
    vanPos?: { x: number; z: number } | null
  ): void {
    // Hide all previews first
    for (const key of Object.keys(this.previewModels) as GearType[]) {
      const m = this.previewModels[key];
      if (m) m.visible = false;
    }
    for (const style of TENT_STYLE_ORDER) {
      this.tentPreviewModels[style].visible = false;
    }
    this.previewValid = false;
    this.previewInvalidReason = null;

    if (!isWalking) return;

    // Case 1: Moving an already-placed camping item
    if (this.isMovingItem && this.selectedItem) {
      const item = this.selectedItem;
      const preview =
        item.kind === 'tent'
          ? this.tentPreviewModels[item.tentStyle ?? 'aframe']
          : this.previewModels[item.kind];
      if (!preview) return;

      const metrics = this.getItemMetrics(item.kind, item.tentStyle);
      const pt = this.resolvePlacementPoint(metrics.placeDist, aimRay);
      const px = pt.x;
      const pz = pt.z;
      const py = getSurfaceHeight(px, pz, this.y);

      this.checkPlacementValid(px, pz, metrics, true, vanPos);
      this.previewPos.set(px, py, pz);
      this.previewYaw = this.moveYaw;

      this.applyTerrainTransform(preview, px, py, pz, this.previewYaw, metrics.yOffset);
      preview.visible = true;
      this.previewMat.color.set(this.previewValid ? '#9ef0b8' : '#ff7b6b');
      return;
    }

    // Case 2: Placing a new camping gear from hotbar
    if (selectedGear === 'none' || selectedGear === 'guitar') return;

    const preview =
      selectedGear === 'tent' ? this.tentPreviewModels[this.tentStyle] : this.previewModels[selectedGear];
    if (!preview) return;

    const metrics = this.getItemMetrics(selectedGear as CampItemType, this.tentStyle);
    const pt = this.resolvePlacementPoint(metrics.placeDist, aimRay);
    const px = pt.x;
    const pz = pt.z;
    const py = getSurfaceHeight(px, pz, this.y);

    const hasWood = selectedGear !== 'campfire' || firewoodCount >= 3;
    this.checkPlacementValid(px, pz, metrics, hasWood, vanPos);

    this.previewPos.set(px, py, pz);
    // 帳篷的門要朝著玩家：門在本地 +Z 的款式（圓頂、鐘型）用玩家朝向，
    // 門在本地 -Z 的款式（三角帳）用反方向；不然門會朝外、離玩家超過 3.2m，
    // 放好以後站在原地按 E 也進不去。
    const baseYaw =
      selectedGear === 'chair'
        ? this.yaw
        : selectedGear === 'tent' && tentDoorLocalZSign(this.tentStyle) > 0
          ? this.yaw
          : this.yaw + Math.PI;
    this.previewYaw = baseYaw + this.placementYawOffset;

    this.applyTerrainTransform(preview, px, py, pz, this.previewYaw, metrics.yOffset);
    preview.visible = true;

    this.previewMat.color.set(this.previewValid ? '#9ef0b8' : '#ff7b6b');
  }

  public updateSelectionVisuals(elapsed: number, selectedGear: GearType, isWalking: boolean): void {
    // 1. Update hover ground ring (only when walking freely and hovering an unselected item)
    if (
      isWalking &&
      !this.isMovingItem &&
      (selectedGear === 'none' || selectedGear === 'guitar') &&
      this.hoveredItem &&
      this.hoveredItem !== this.selectedItem
    ) {
      const h = this.hoveredItem;
      this.applyTerrainTransform(this.hoverRingGroup, h.x, h.y, h.z, h.yaw, 0.01, 0.92);
      const pulse = 1 + Math.sin(elapsed * 5.0) * 0.035;
      this.hoverRingGroup.scale.setScalar(h.ringRadius * pulse);
      this.hoverRingMat.opacity = 0.5 + Math.sin(elapsed * 5.0) * 0.14;
      this.hoverRingGroup.visible = true;
    } else {
      this.hoverRingGroup.visible = false;
    }

    // 2. Update primary selection / placement ground ring + facing arrow
    const isPlacingNew = isWalking && selectedGear !== 'none' && selectedGear !== 'guitar';
    if (isWalking && this.isMovingItem && this.selectedItem) {
      const metrics = this.getItemMetrics(this.selectedItem.kind, this.selectedItem.tentStyle);
      this.applyTerrainTransform(
        this.selectRingGroup,
        this.previewPos.x,
        this.previewPos.y,
        this.previewPos.z,
        this.previewYaw,
        0.01,
        0.92
      );
      const pulse = 1 + Math.sin(elapsed * 6.0) * 0.03;
      this.selectRingGroup.scale.setScalar(metrics.ringRadius * pulse);
      const col = this.previewValid ? '#7ef5b4' : '#ff7b6b';
      this.selectRingMat.color.set(col);
      this.selectRingMat.opacity = 0.82;
      const fill = this.selectRingGroup.getObjectByName('ringFill') as THREE.Mesh | undefined;
      if (fill) (fill.material as THREE.MeshBasicMaterial).color.set(col);
      this.selectRingGroup.visible = true;
    } else if (isPlacingNew) {
      const metrics = this.getItemMetrics(selectedGear as CampItemType, this.tentStyle);
      this.applyTerrainTransform(
        this.selectRingGroup,
        this.previewPos.x,
        this.previewPos.y,
        this.previewPos.z,
        this.previewYaw,
        0.01,
        0.92
      );
      const pulse = 1 + Math.sin(elapsed * 5.2) * 0.025;
      this.selectRingGroup.scale.setScalar(metrics.ringRadius * pulse);
      const col = this.previewValid ? '#9ef0b8' : '#ff7b6b';
      this.selectRingMat.color.set(col);
      this.selectRingMat.opacity = 0.72;
      const fill = this.selectRingGroup.getObjectByName('ringFill') as THREE.Mesh | undefined;
      if (fill) (fill.material as THREE.MeshBasicMaterial).color.set(col);
      this.selectRingGroup.visible = true;
    } else if (isWalking && this.selectedItem) {
      const s = this.selectedItem;
      this.applyTerrainTransform(this.selectRingGroup, s.x, s.y, s.z, s.yaw, 0.01, 0.92);
      const pulse = 1 + Math.sin(elapsed * 5.6) * 0.035;
      this.selectRingGroup.scale.setScalar(s.ringRadius * pulse);
      this.selectRingMat.color.set('#ffd57a');
      this.selectRingMat.opacity = 0.78 + Math.sin(elapsed * 5.6) * 0.14;
      const fill = this.selectRingGroup.getObjectByName('ringFill') as THREE.Mesh | undefined;
      if (fill) (fill.material as THREE.MeshBasicMaterial).color.set('#ffd57a');
      this.selectRingGroup.visible = true;
    } else {
      this.selectRingGroup.visible = false;
    }
  }

  public placeGear(selectedGear: GearType, firewoodCount: number): {
    placed: boolean;
    woodUsed: number;
    reason?: string;
    placedId?: string;
  } {
    if (selectedGear === 'none' || selectedGear === 'guitar') {
      return { placed: false, woodUsed: 0 };
    }
    if (selectedGear === 'campfire' && firewoodCount < 3) {
      return { placed: false, woodUsed: 0, reason: '木柴不足！搭建營火需要 3 根木柴' };
    }
    if (!this.previewValid) {
      return {
        placed: false,
        woodUsed: 0,
        reason: this.previewInvalidReason ?? '無法在水中或邊界外擺放裝備',
      };
    }

    const { x, y, z } = this.previewPos;
    const yaw = this.previewYaw;
    const kind = selectedGear as CampItemType;
    const id = `camp_${kind}_${this.nextItemSeq++}`;
    const metrics = this.getItemMetrics(kind, this.tentStyle);
    const hitMesh = this.createHitMesh(id, metrics.hitRadius, metrics.hitHeight);

    if (selectedGear === 'tent') {
      const tentObj = this.createTentObject(this.tentStyle, x, y, z, yaw);
      tentObj.group.add(hitMesh);
      this.applyTerrainTransform(tentObj.group, x, y, z, yaw, metrics.yOffset);
      this.campGroup.add(tentObj.group);
      this.tents.push(tentObj);
      this.placedItems.push({
        id,
        kind: 'tent',
        label: TENT_STYLE_LABELS[this.tentStyle],
        tentStyle: this.tentStyle,
        group: tentObj.group,
        hitMesh,
        x,
        y,
        z,
        yaw,
        yOffset: metrics.yOffset,
        hitRadius: metrics.hitRadius,
        hitHeight: metrics.hitHeight,
        ringRadius: metrics.ringRadius,
        tent: tentObj,
      });
      this.placementYawOffset = 0;
      return { placed: true, woodUsed: 0, placedId: id };
    }

    if (selectedGear === 'lantern') {
      const group = new THREE.Group();
      const mesh = this.models.lantern.clone();
      group.add(mesh);
      const light = new THREE.PointLight('#ffbe66', 14, 15, 1.7);
      light.position.set(0, 0.34, 0);
      group.add(light);
      group.add(hitMesh);
      this.applyTerrainTransform(group, x, y, z, yaw, metrics.yOffset);
      this.campGroup.add(group);
      const lanternObj: PlacedLantern = { group, light, x, y, z };
      this.lanterns.push(lanternObj);
      this.placedItems.push({
        id,
        kind: 'lantern',
        label: CAMP_ITEM_LABELS.lantern,
        group,
        hitMesh,
        x,
        y,
        z,
        yaw,
        yOffset: metrics.yOffset,
        hitRadius: metrics.hitRadius,
        hitHeight: metrics.hitHeight,
        ringRadius: metrics.ringRadius,
        lantern: lanternObj,
      });
      this.placementYawOffset = 0;
      return { placed: true, woodUsed: 0, placedId: id };
    }

    if (selectedGear === 'chair') {
      const chair = this.models.chair.clone();
      chair.add(hitMesh);
      this.applyTerrainTransform(chair, x, y, z, yaw, metrics.yOffset);
      this.campGroup.add(chair);
      const chairObj: PlacedChair = { group: chair, x, y, z, yaw };
      this.chairs.push(chairObj);
      this.placedItems.push({
        id,
        kind: 'chair',
        label: CAMP_ITEM_LABELS.chair,
        group: chair,
        hitMesh,
        x,
        y,
        z,
        yaw,
        yOffset: metrics.yOffset,
        hitRadius: metrics.hitRadius,
        hitHeight: metrics.hitHeight,
        ringRadius: metrics.ringRadius,
        chair: chairObj,
      });
      this.placementYawOffset = 0;
      return { placed: true, woodUsed: 0, placedId: id };
    }

    if (selectedGear === 'table_set') {
      const tableSet = this.models.campTableSet.clone();
      tableSet.add(hitMesh);
      this.applyTerrainTransform(tableSet, x, y, z, yaw, metrics.yOffset);
      this.campGroup.add(tableSet);
      this.tableSets.push(tableSet);

      // Register the two folding chairs in the table set as sittable spots!
      const linkedChairs: PlacedChair[] = [
        { group: tableSet, x, y, z, yaw: yaw + Math.PI },
        { group: tableSet, x, y, z, yaw },
      ];
      const item: PlacedCampItem = {
        id,
        kind: 'table_set',
        label: CAMP_ITEM_LABELS.table_set,
        group: tableSet,
        hitMesh,
        x,
        y,
        z,
        yaw,
        yOffset: metrics.yOffset,
        hitRadius: metrics.hitRadius,
        hitHeight: metrics.hitHeight,
        ringRadius: metrics.ringRadius,
        tableSet,
        linkedChairs,
      };
      this.syncTableSetChairs(item);
      this.chairs.push(...linkedChairs);
      this.placedItems.push(item);
      this.placementYawOffset = 0;
      return { placed: true, woodUsed: 0, placedId: id };
    }

    if (selectedGear === 'cooking') {
      const st = this.createCookingStation(x, y, z, yaw);
      st.group.add(hitMesh);
      this.applyTerrainTransform(st.group, x, y, z, yaw, metrics.yOffset);
      this.campGroup.add(st.group);
      this.cookingStations.push(st);
      this.placedItems.push({
        id,
        kind: 'cooking',
        label: CAMP_ITEM_LABELS.cooking,
        group: st.group,
        hitMesh,
        x,
        y,
        z,
        yaw,
        yOffset: metrics.yOffset,
        hitRadius: metrics.hitRadius,
        hitHeight: metrics.hitHeight,
        ringRadius: metrics.ringRadius,
        cooking: st,
      });
      this.placementYawOffset = 0;
      return { placed: true, woodUsed: 0, placedId: id };
    }

    if (selectedGear === 'coffee') {
      const cf = this.createCoffeeStation(x, y, z, yaw);
      cf.group.add(hitMesh);
      this.applyTerrainTransform(cf.group, x, y, z, yaw, metrics.yOffset);
      this.campGroup.add(cf.group);
      this.coffeeStations.push(cf);
      this.placedItems.push({
        id,
        kind: 'coffee',
        label: CAMP_ITEM_LABELS.coffee,
        group: cf.group,
        hitMesh,
        x,
        y,
        z,
        yaw,
        yOffset: metrics.yOffset,
        hitRadius: metrics.hitRadius,
        hitHeight: metrics.hitHeight,
        ringRadius: metrics.ringRadius,
        coffee: cf,
      });
      this.placementYawOffset = 0;
      return { placed: true, woodUsed: 0, placedId: id };
    }

    if (selectedGear === 'campfire') {
      const cf = this.createCampfireObject(x, y, z);
      cf.group.add(hitMesh);
      this.applyTerrainTransform(cf.group, x, y, z, yaw, metrics.yOffset);
      this.campGroup.add(cf.group);
      this.campfires.push(cf);
      this.placedItems.push({
        id,
        kind: 'campfire',
        label: CAMP_ITEM_LABELS.campfire,
        group: cf.group,
        hitMesh,
        x,
        y,
        z,
        yaw,
        yOffset: metrics.yOffset,
        hitRadius: metrics.hitRadius,
        hitHeight: metrics.hitHeight,
        ringRadius: metrics.ringRadius,
        campfire: cf,
      });
      this.placementYawOffset = 0;
      return { placed: true, woodUsed: 3, placedId: id };
    }

    if (selectedGear === 'sleeping' || selectedGear === 'cooler' || selectedGear === 'backpack') {
      const group = this.buildSimpleGearModel(selectedGear);
      group.add(hitMesh);
      this.applyTerrainTransform(group, x, y, z, yaw, metrics.yOffset);
      this.campGroup.add(group);
      this.placedItems.push({
        id,
        kind: selectedGear,
        label: CAMP_ITEM_LABELS[selectedGear],
        group,
        hitMesh,
        x,
        y,
        z,
        yaw,
        yOffset: metrics.yOffset,
        hitRadius: metrics.hitRadius,
        hitHeight: metrics.hitHeight,
        ringRadius: metrics.ringRadius,
      });
      this.placementYawOffset = 0;
      return { placed: true, woodUsed: 0, placedId: id };
    }

    return { placed: false, woodUsed: 0 };
  }

  /** 睡袋／冰桶／背包的營地模型（與車庫器材同造型語言）。 */
  private buildSimpleGearModel(kind: 'sleeping' | 'cooler' | 'backpack'): THREE.Group {
    const g = new THREE.Group();
    const mat = (color: number, rough = 0.85) => new THREE.MeshStandardMaterial({ color, roughness: rough });
    const add = (mesh: THREE.Mesh, x: number, y: number, z: number) => {
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    if (kind === 'sleeping') {
      const body = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 1.25, 6, 18), mat(0x4f7de8, 0.96)), 0, 0.3, 0);
      body.rotation.z = Math.PI / 2;
      body.scale.z = 1.25;
      const pillow = add(new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 12), mat(0xf7ead0, 0.96)), -0.82, 0.34, 0);
      pillow.scale.set(1.15, 0.55, 1.25);
      for (const x of [-0.35, 0.35]) {
        const strap = add(new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.035, 8, 24), mat(0xf2c14e, 0.95)), x, 0.3, 0);
        strap.rotation.y = Math.PI / 2;
        strap.scale.z = 1.2;
      }
    } else if (kind === 'cooler') {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.52, 0.54), mat(0xf2f5f2, 0.45)), 0, 0.28, 0);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.16, 0.58), mat(0x63b8ad, 0.48)), 0, 0.6, 0);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.06, 0.38), mat(0x7fd4c9, 0.5)), 0, 0.7, 0);
      for (const x of [-0.25, 0.25]) add(new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.17, 0.04), mat(0x2b333c, 0.42)), x, 0.48, 0.29);
      const handle = add(new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.025, 8, 24, Math.PI), mat(0x2b333c, 0.55)), 0, 0.74, 0);
      handle.rotation.z = 0;
    } else {
      const body = add(new THREE.Mesh(new THREE.SphereGeometry(0.36, 20, 14), mat(0x2e7d6b, 0.97)), 0, 0.46, 0);
      body.scale.set(0.95, 1.25, 0.74);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.36, 0.17), mat(0x3f9e8a, 0.97)), 0, 0.32, 0.26);
      const roll = add(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.66, 18), mat(0xe8834f, 0.97)), 0, 0.98, -0.02);
      roll.rotation.z = Math.PI / 2;
      for (const sx of [-1, 1]) {
        const bottle = add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.32, 16), mat(0x7fd4c9, 0.42)), sx * 0.37, 0.3, 0.05);
        bottle.castShadow = true;
      }
      add(new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.05, 0.03), mat(0xf2c14e, 0.9)), 0, 0.58, 0.3);
      for (const sx of [-1, 1]) {
        const strap = add(new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.035, 8, 24), mat(0x394353, 0.97)), sx * 0.19, 0.52, -0.27);
        strap.scale.set(0.72, 1.35, 1);
      }
      const handle = add(new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.025, 8, 20, Math.PI), mat(0x394353, 0.97)), 0, 0.9, -0.05);
      handle.rotation.z = 0;
    }
    return g;
  }

  private createTentObject(style: TentStyle, x: number, y: number, z: number, yaw: number): PlacedTent {
    const group = new THREE.Group();
    const src =
      style === 'dome' ? this.models.tentDome : style === 'bell' ? this.models.tentBell : this.models.tent;
    const mesh = src.clone();
    group.add(mesh);

    const glowMaterials: THREE.MeshStandardMaterial[] = [];
    mesh.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (o.name.includes('Glow') || o.name.includes('Win')) {
          const mat = (m.material as THREE.MeshStandardMaterial).clone();
          m.material = mat;
          glowMaterials.push(mat);
        }
      }
    });

    // Warm interior lantern glow that illuminates the tent softly at twilight & night
    const lightY = style === 'bell' ? 1.15 : 0.82;
    const light = new THREE.PointLight('#ffbd68', 0, style === 'bell' ? 11 : 9, 1.6);
    light.position.set(0, lightY, 0.25);
    group.add(light);

    group.position.set(x, y - 0.03, z);
    group.rotation.y = yaw;
    // 帳篷內部裝潢（睡墊、睡袋、充氣椅、營燈＋燈串）：掛在 group 底下，
    // 帳篷移動、旋轉、刪除時自動跟著走；每頂帳篷各自記住裡面的東西。
    const interior = new TentInterior(group, style);
    return { group, style, light, glowMaterials, interior, x, y, z };
  }

  private createCookingStation(x: number, y: number, z: number, yaw: number): PlacedCookingStation {
    const group = new THREE.Group();
    const mesh = this.models.cookingGear.clone();
    group.add(mesh);

    // Subtle burner flame rings under the skillet & stew pot
    const burnerLight = new THREE.PointLight('#ff9844', 0, 5.5, 1.8);
    burnerLight.position.set(-0.1, 0.88, 0.0);
    group.add(burnerLight);

    const flames: THREE.Mesh[] = [];
    const flameGeo = new THREE.CylinderGeometry(0.068, 0.082, 0.032, 12, 1, true);
    const flameMat = new THREE.MeshBasicMaterial({
      color: '#5ec8ff',
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
    });
    for (const bx of [-0.23, 0.03]) {
      const f = new THREE.Mesh(flameGeo, flameMat);
      f.position.set(bx, 0.84, -0.02);
      f.visible = false;
      group.add(f);
      flames.push(f);
    }

    // Gentle rising cooking steam puffs above skillet and stew pot
    const steams: PlacedCookingStation['steams'] = [];
    const steamSpots: [number, number][] = [
      [-0.23, -0.02],
      [-0.20, 0.02],
      [0.03, -0.02],
      [0.05, 0.01],
    ];
    for (let i = 0; i < steamSpots.length; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.steamTex,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      group.add(sp);
      steams.push({
        sprite: sp,
        phase: (i / steamSpots.length) * 2.0,
        speed: 0.55 + Math.random() * 0.2,
        baseX: steamSpots[i][0],
        baseZ: steamSpots[i][1],
      });
    }

    group.position.set(x, y, z);
    group.rotation.y = yaw;
    return { group, x, y, z, cooking: false, burnerLight, flames, steams };
  }

  private createCoffeeStation(x: number, y: number, z: number, yaw: number): PlacedCoffeeStation {
    const group = new THREE.Group();
    const mesh = this.models.coffeeGear.clone();
    group.add(mesh);

    const warmLight = new THREE.PointLight('#ffd296', 0, 3.8, 1.8);
    warmLight.position.set(0.05, 0.92, 0.05);
    group.add(warmLight);

    // Subtle aromatic coffee steam wisps rising from the carafe and two mugs
    const steams: PlacedCoffeeStation['steams'] = [];
    const steamSpots: [number, number][] = [
      [0.04, -0.04],
      [0.06, 0.13],
      [0.21, 0.11],
    ];
    for (let i = 0; i < steamSpots.length; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.steamTex,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.visible = true;
      group.add(sp);
      steams.push({
        sprite: sp,
        phase: i * 0.72,
        speed: 0.42 + Math.random() * 0.14,
        baseX: steamSpots[i][0],
        baseZ: steamSpots[i][1],
      });
    }

    group.position.set(x, y, z);
    group.rotation.y = yaw;
    // Start freshly warm & gently steaming for 12s upon placement
    return { group, x, y, z, brewTimer: 12, warmLight, steams };
  }

  public toggleCookingStation(st: PlacedCookingStation): boolean {
    st.cooking = !st.cooking;
    for (const f of st.flames) f.visible = st.cooking;
    for (const s of st.steams) s.sprite.visible = st.cooking;
    if (!st.cooking) st.burnerLight.intensity = 0;
    return st.cooking;
  }

  public brewCoffee(cf: PlacedCoffeeStation): void {
    cf.brewTimer = 30;
    for (const s of cf.steams) s.sprite.visible = true;
  }

  private createCampfireObject(x: number, y: number, z: number): PlacedCampfire {
    const group = new THREE.Group();
    const base = this.models.campfire.clone();
    group.add(base);

    const light = new THREE.PointLight('#ff842e', 0, 24, 1.6);
    light.position.set(0, 0.85, 0);
    group.add(light);

    const flameColors = ['#ff5a1f', '#ff9e2c', '#ffe278'];
    const flameScales = [
      [0.34, 0.78, 0.34],
      [0.24, 0.62, 0.24],
      [0.15, 0.44, 0.15],
    ];
    const flames: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const geo = new THREE.ConeGeometry(1, 1, 7);
      geo.translate(0, 0.5, 0);
      const mat = new THREE.MeshBasicMaterial({
        color: flameColors[i],
        transparent: true,
        opacity: 0.88 - i * 0.08,
      });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(0, 0.16, 0);
      m.scale.set(flameScales[i][0], flameScales[i][1], flameScales[i][2]);
      m.visible = false;
      group.add(m);
      flames.push(m);
    }

    const embers: PlacedCampfire['embers'] = [];
    const emberGeo = new THREE.SphereGeometry(0.025, 6, 6);
    const emberMat = new THREE.MeshBasicMaterial({ color: '#ffcb6b' });
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(emberGeo, emberMat);
      m.visible = false;
      group.add(m);
      embers.push({
        mesh: m,
        phase: Math.random() * 10,
        speed: 0.65 + Math.random() * 0.75,
        radius: 0.08 + Math.random() * 0.28,
      });
    }

    const smokes: PlacedCampfire['smokes'] = [];
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.smokeTex,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      group.add(sp);
      smokes.push({
        sprite: sp,
        phase: (i / 6) * 3.0,
        speed: 0.45 + Math.random() * 0.16,
      });
    }

    group.position.set(x, y, z);
    return { group, x, y, z, lit: false, light, flames, embers, smokes };
  }

  public igniteCampfire(cf: PlacedCampfire): void {
    if (cf.lit) return;
    cf.lit = true;
    cf.light.intensity = 28;
    for (const f of cf.flames) f.visible = true;
    for (const e of cf.embers) e.mesh.visible = true;
    for (const s of cf.smokes) s.sprite.visible = true;
  }

  public findInteractionTarget(
    isSitting: boolean,
    distToVanDoor: number,
    firewoodPickups: FirewoodPickup[],
    distToRearRack = 999,
    bikeState: BikeState = 'racked',
    distToBike = 999,
    distToAwningSide = 999,
    awningExtended = false
  ): InteractionTarget | null {
    if (isSitting) {
      return { kind: 'stand_up', label: '按 E 起身離開座位' };
    }

    // 1. Nearby uncollected firewood (within 3.1m)
    let bestWood: FirewoodPickup | null = null;
    let bestWoodD = 3.1;
    for (const fw of firewoodPickups) {
      if (fw.collected) continue;
      const d = Math.hypot(this.x - fw.x, this.z - fw.z);
      if (d < bestWoodD) {
        bestWoodD = d;
        bestWood = fw;
      }
    }
    if (bestWood) {
      return { kind: 'firewood', label: '按 E 撿拾木柴', firewood: bestWood };
    }

    // 2. Nearby unlit campfire (within 3.4m)
    for (const cf of this.campfires) {
      if (!cf.lit && Math.hypot(this.x - cf.x, this.z - cf.z) < 3.4) {
        return { kind: 'campfire', label: '按 E 點燃營火', campfire: cf };
      }
    }

    // 3. Nearby outdoor cooking gear (within 2.6m)
    for (const st of this.cookingStations) {
      if (Math.hypot(this.x - st.x, this.z - st.z) < 2.6) {
        return {
          kind: 'cooking',
          label: st.cooking ? '按 E 關閉戶外炊具爐火' : '按 E 點燃戶外炊具烹煮料理',
          cooking: st,
        };
      }
    }

    // 4. Nearby pour-over coffee gear (within 2.5m)
    for (const cf of this.coffeeStations) {
      if (Math.hypot(this.x - cf.x, this.z - cf.z) < 2.5) {
        return {
          kind: 'coffee',
          label: cf.brewTimer > 2 ? '按 E 品嚐溫熱手沖咖啡（或續沖一杯）' : '按 E 手沖一杯海岸咖啡',
          coffee: cf,
        };
      }
    }

    // 5. Nearby folding chair or table-set chair (within 2.2m)
    let bestChair: PlacedChair | null = null;
    let bestChairD = 2.2;
    for (const ch of this.chairs) {
      const d = Math.hypot(this.x - ch.x, this.z - ch.z);
      if (d < bestChairD) {
        bestChairD = d;
        bestChair = ch;
      }
    }
    if (bestChair) {
      return { kind: 'chair', label: '按 E 坐下歇息賞海', chair: bestChair };
    }

    // 6. Nearby rear bike rack (within 3.6m)
    if (distToRearRack < 3.6) {
      if (bikeState === 'racked') {
        return {
          kind: 'bike_rack_detach',
          label: '按 F 取下登山自行車（或按 E 直接騎乘）',
        };
      }
      if ((bikeState === 'parked' || bikeState === 'walking') && distToBike < 6.5) {
        return {
          kind: 'bike_rack_attach',
          label: '按 F 將登山自行車掛回車尾車架 • 按 E 騎乘單車',
        };
      }
    }

    // 7. Nearby parked mountain bike (within 2.9m) — 牽著車走時也在身旁，可直接上車
    if ((bikeState === 'parked' || bikeState === 'walking') && distToBike < 2.9) {
      return { kind: 'mount_bike', label: '按 E 騎乘登山自行車' };
    }

    // 8. Nearby campervan sliding door (within 2.8m) -> E enters cabin, F toggles awning, R drives
    const awningAction = awningExtended ? '收起車邊帳' : '展開車邊帳';
    if (distToVanDoor < 2.8) {
      return {
        kind: 'enter_cabin',
        label: `按 E 打開車門進入車廂 • 按 F ${awningAction} • 按 R 回到駕駛座`,
      };
    }

    // 8b. Nearby tent entrance (within 3.2m of the door) -> E walks in first-person
    const nearTent = this.getNearestTentDoor(this.x, this.z);
    if (nearTent) {
      return {
        kind: 'enter_tent',
        label: '按 E 進入帳篷',
        tent: nearTent.tent,
      };
    }

    // 9. Standing alongside the campervan awning patio (within 4.0m) -> E or F toggles awning cleanly!
    if (distToAwningSide < 4.0) {
      return {
        kind: 'toggle_awning',
        label: `按 E / F ${awningAction} • 靠近車門可進入車廂`,
      };
    }

    return null;
  }

  public getNearestLitFireDistance(px: number, pz: number): number {
    let best = 999;
    for (const cf of this.campfires) {
      if (!cf.lit) continue;
      const d = Math.hypot(px - cf.x, pz - cf.z);
      if (d < best) best = d;
    }
    return best;
  }

  public updateEffects(dt: number, elapsed: number, nightFactor = 0): void {
    // Animate lit campfires
    for (const cf of this.campfires) {
      if (!cf.lit) continue;
      const flicker =
        26 +
        Math.sin(elapsed * 11.3) * 4.5 +
        Math.sin(elapsed * 23.7) * 2.5 +
        Math.cos(elapsed * 7.1) * 2.0;
      cf.light.intensity = flicker;

      cf.flames.forEach((f, idx) => {
        const sY = (0.78 - idx * 0.16) * (0.86 + Math.sin(elapsed * (10 + idx * 3.5) + idx) * 0.18);
        const sXZ = (0.34 - idx * 0.09) * (0.9 + Math.cos(elapsed * (8.5 + idx * 2.2)) * 0.12);
        f.scale.set(sXZ, sY, sXZ);
        f.rotation.y = elapsed * (1.8 + idx);
      });

      for (const e of cf.embers) {
        const t = ((elapsed * e.speed + e.phase) % 2.2) / 2.2;
        const angle = elapsed * 1.6 + e.phase;
        e.mesh.position.set(
          Math.cos(angle) * e.radius * (1 + t * 1.4),
          0.25 + t * 2.4,
          Math.sin(angle) * e.radius * (1 + t * 1.4)
        );
        const sc = 1.0 - t * 0.85;
        e.mesh.scale.setScalar(Math.max(0.05, sc));
      }

      for (const s of cf.smokes) {
        const t = ((elapsed * s.speed + s.phase) % 3.0) / 3.0;
        s.sprite.position.set(
          Math.sin(elapsed * 0.6 + s.phase) * 0.28 * t,
          0.95 + t * 2.9,
          Math.cos(elapsed * 0.5 + s.phase) * 0.22 * t
        );
        s.sprite.scale.setScalar(0.55 + t * 1.45);
        s.sprite.material.opacity = (1 - t) * 0.30;
      }
    }

    // Warm tent interior lantern glow at twilight / night
    const tentGlow = Math.max(0, (nightFactor - 0.15) / 0.85);
    for (let i = 0; i < this.tents.length; i++) {
      const tent = this.tents[i];
      const pulse = 1.0 + Math.sin(elapsed * 2.6 + i * 1.3) * 0.06;
      tent.light.intensity = tentGlow * (tent.style === 'bell' ? 11.5 : 8.5) * pulse;
      for (const mat of tent.glowMaterials) {
        mat.emissiveIntensity = 0.12 + tentGlow * 1.65 * pulse;
      }
      // 帳篷內部營燈開著時微微閃爍（像真的火焰燈芯）
      tent.interior.update(dt, elapsed, nightFactor);
    }

    // Outdoor cooking stations (burner flame flicker + rising steam)
    for (let i = 0; i < this.cookingStations.length; i++) {
      const st = this.cookingStations[i];
      if (!st.cooking) continue;
      st.burnerLight.intensity = 4.2 + Math.sin(elapsed * 18 + i) * 0.6;
      st.flames.forEach((f, idx) => {
        const s = 0.92 + Math.sin(elapsed * 22 + idx * 2.1) * 0.12;
        f.scale.set(s, 0.85 + Math.cos(elapsed * 19 + idx) * 0.2, s);
      });
      for (const s of st.steams) {
        const t = ((elapsed * s.speed + s.phase) % 1.8) / 1.8;
        s.sprite.position.set(
          s.baseX + Math.sin(elapsed * 1.8 + s.phase) * 0.05 * t,
          0.98 + t * 0.72,
          s.baseZ + Math.cos(elapsed * 1.5 + s.phase) * 0.04 * t
        );
        s.sprite.scale.setScalar(0.14 + t * 0.32);
        s.sprite.material.opacity = Math.sin(t * Math.PI) * 0.42;
      }
    }

    // Pour-over coffee stations (delicate aromatic coffee steam)
    for (let i = 0; i < this.coffeeStations.length; i++) {
      const cf = this.coffeeStations[i];
      if (cf.brewTimer > 0) {
        cf.brewTimer = Math.max(0, cf.brewTimer - dt);
      }
      const activeSteam = cf.brewTimer > 0;
      const strength = activeSteam ? Math.min(1, cf.brewTimer / 4.0) : 0.35; // Always subtle warm wisp, richer when brewed
      cf.warmLight.intensity = activeSteam ? (1.8 + Math.sin(elapsed * 3.5 + i) * 0.2) * strength : 0;
      for (const s of cf.steams) {
        s.sprite.visible = true;
        const t = ((elapsed * s.speed + s.phase) % 2.1) / 2.1;
        s.sprite.position.set(
          s.baseX + Math.sin(elapsed * 1.4 + s.phase) * 0.03 * t,
          0.79 + t * 0.44,
          s.baseZ + Math.cos(elapsed * 1.2 + s.phase) * 0.025 * t
        );
        s.sprite.scale.setScalar(0.08 + t * 0.18);
        s.sprite.material.opacity = Math.sin(t * Math.PI) * 0.38 * strength;
      }
    }

    // Subtle lantern warmth pulse
    for (let i = 0; i < this.lanterns.length; i++) {
      this.lanterns[i].light.intensity = 13.5 + Math.sin(elapsed * 4.5 + i) * 1.2;
    }

    // Acoustic guitar breathing & strum recoil
    if (this.guitarPivot.visible) {
      this.guitarStrumAnim = Math.max(0, this.guitarStrumAnim - dt * 3.4);
      const strumKick = Math.sin(this.guitarStrumAnim * Math.PI) * 0.08;
      this.guitarPivot.position.y = Math.sin(elapsed * 1.8) * 0.008 - strumKick * 0.35;
      this.guitarPivot.rotation.z = Math.sin(elapsed * 1.2) * 0.015 + strumKick;
    }

    // Update floating music note sprites
    for (let i = this.floatingNotes.length - 1; i >= 0; i--) {
      const n = this.floatingNotes[i];
      n.life += dt;
      if (n.life >= n.maxLife) {
        this.scene.remove(n.sprite);
        n.sprite.material.dispose();
        this.floatingNotes.splice(i, 1);
        continue;
      }
      n.sprite.position.addScaledVector(n.vel, dt);
      n.sprite.position.x += Math.sin(elapsed * 5 + i) * 0.004;
      const t = n.life / n.maxLife;
      n.sprite.material.opacity = 1.0 - t;
    }
  }
}
