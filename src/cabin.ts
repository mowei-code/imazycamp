import * as THREE from 'three';
import type { CabinPowerState, WeatherType } from './types';

export interface CabinInteractionTarget {
  kind: 'power_panel' | 'light_touch_panel' | 'av_system' | 'faucet' | 'bunk_bed' | 'driver_seat' | 'exit_door' | 'dinette_seat';
  label: string;
}

export interface CabinWalkInput {
  forward: number;
  right: number;
}

export const DEFAULT_CABIN_LIGHT_COLOR = '#ffdca0';
export const DEFAULT_CABIN_LIGHT_BRIGHTNESS = 0.85;

/**
 * Manages the upgraded campervan interior (bunk bed, kitchenette, wet bath, dinette,
 * AV entertainment unit, live power control panel, RGB light touch panel, ceiling lighting, sliding door),
 * roof solar power generation, and walk-in cabin exploration.
 */
export class CamperCabinSystem {
  public power: CabinPowerState = {
    batteryPercent: 78,
    solarWatts: 180,
    loadWatts: 24,
    solarStatus: '黃昏斜陽充電中',
    interiorLightOn: true,
    interiorLightColor: DEFAULT_CABIN_LIGHT_COLOR,
    interiorLightBrightness: DEFAULT_CABIN_LIGHT_BRIGHTNESS,
    avPowerOn: false,
    faucetOn: false,
    doorOpen: false,
    waterPercent: 55,
    shorePowerOn: false,
  };

  // Player position inside the campervan in van-local coordinates
  /** 車輛電器負載（大燈/方向燈/煞車燈/CarPlay），由 main 每幀同步進來。 */
  public vehicleLoadWatts = 0;

  public localX = 0.22;
  public localZ = 0.28;
  public localYaw = Math.PI * 0.42; // Looking into the cozy cabin interior on entry
  public localPitch = -0.06;

  // 坐到餐桌旁（客廳區）：坐下時眼睛高度降到 1.28 m，看向餐桌與對面牆面
  public seatedAtDinette = false;

  // 客廳／睡覺區的暖光燈具（跟著電源面板的車內照明開關、顏色與亮度連動）
  private pendantLight: THREE.PointLight;
  private readingLight: THREE.PointLight;
  private pendantShadeMat: THREE.MeshStandardMaterial;
  private readingShadeMat: THREE.MeshStandardMaterial;

  // Interactive 3D touch panel group right next to the power control panel (for raycasting clicks/taps)
  public lightTouchPanelGroup = new THREE.Group();

  private vanRoot: THREE.Group;
  private slidingDoor: THREE.Object3D | null = null;
  /** 側滑門玻璃材質（main 註冊進車窗變色隱蔽系統）。 */
  public slidingDoorGlassMat: THREE.MeshStandardMaterial | null = null;
  private doorBasePos = new THREE.Vector3();
  private doorOpenAlpha = 0;

  private cabinLight: THREE.PointLight;
  private cabinFillLight: THREE.PointLight;
  private tvLight: THREE.PointLight;
  private cabinLampMat: THREE.MeshStandardMaterial | null = null;
  private avLedMat: THREE.MeshStandardMaterial | null = null;
  private touchPanelRimMat: THREE.MeshStandardMaterial;
  private waterStreamMesh: THREE.Mesh;

  // Dynamic 3D CanvasTexture displays
  private powerCanvas: HTMLCanvasElement;
  private powerCtx: CanvasRenderingContext2D | null;
  private powerTex: THREE.CanvasTexture;
  private lastPowerDrawTime = -1;

  private touchPanelCanvas: HTMLCanvasElement;
  private touchPanelCtx: CanvasRenderingContext2D | null;
  private touchPanelTex: THREE.CanvasTexture;

  private tvCanvas: HTMLCanvasElement;
  private tvCtx: CanvasRenderingContext2D | null;
  private tvTex: THREE.CanvasTexture;
  private lastTvDrawTime = -1;

  private tmpWorldPos = new THREE.Vector3();
  private tmpLookDir = new THREE.Vector3();
  private tmpTargetPos = new THREE.Vector3();
  private tmpLightColor = new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR);

  constructor(vanRoot: THREE.Group, vanBaseModel: THREE.Group, upgradesModel: THREE.Group) {
    this.vanRoot = vanRoot;

    // Hide legacy placeholder interior blocks, old roof trunk, spare tire, and solid right-side panel
    const hideNames = new Set([
      'CamperBed',
      'CamperCabinet',
      'RoofTrunk',
      'SpareTire',
      'SpareRim',
      'SideLowerR',
      'GlassSideR',
    ]);
    vanBaseModel.traverse((obj) => {
      if (hideNames.has(obj.name)) {
        obj.visible = false;
      }
    });

    vanRoot.add(upgradesModel);

    // Locate articulated / emissive parts from camper_upgrades.glb
    // Hide legacy boxy right-side corner panels so the sculpted rounded campervan body shows cleanly
    const hideUpgradeNames = new Set([
      'SideLowerR_Front',
      'BeltTrimR_Front',
      'SideLowerR_Rear',
      'BeltTrimR_Rear',
      'GlassSideR_Front',
      'GlassSideR_Rear',
    ]);
    // 滑門與車身同薄荷綠（2026-12-22 Mo 截圖：滑門漏改成淡色）。
    // upgrades GLB 的 UpgSagePaint 與車身 VanSagePaint 原本同色，
    // 車身加深後這裡必須同步，否則整扇門像換過的異色門。
    {
      const seen = new Set<THREE.Material>();
      upgradesModel.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m || seen.has(m) || m.name !== 'UpgSagePaint') continue;
          seen.add(m);
          const sm = m as THREE.MeshStandardMaterial;
          sm.color.set('#7cc4a2');
          sm.emissive.set('#7cc4a2');
          sm.emissiveMap = null;
          sm.emissiveIntensity = 0.035;
          sm.roughness = Math.min(sm.roughness, 0.34);
          sm.metalness = Math.min(sm.metalness, 0.08);
          sm.needsUpdate = true;
        }
      });
    }
    upgradesModel.traverse((obj) => {
      if (hideUpgradeNames.has(obj.name)) {
        obj.visible = false;
      } else if (obj.name === 'SlidingDoor') {
        this.slidingDoor = obj;
        this.doorBasePos.copy(obj.position);
      } else if (obj.name === 'SlidingDoor_Glass' && (obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        this.slidingDoorGlassMat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mesh.material = this.slidingDoorGlassMat;
      } else if (obj.name === 'CabinLampMesh' && (obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        this.cabinLampMat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mesh.material = this.cabinLampMat;
      } else if (obj.name === 'AVStatusLed' && (obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        this.avLedMat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mesh.material = this.avLedMat;
      }
    });

    // Apply creator's body logo decal (assets/textures/van_logo.png) cleanly onto the sage-green body panels
    const logoTex = new THREE.TextureLoader().load('assets/textures/van_logo.png');
    logoTex.colorSpace = THREE.SRGBColorSpace;
    logoTex.anisotropy = 2;
    const logoMat = new THREE.MeshStandardMaterial({
      map: logoTex,
      transparent: true,
      alphaTest: 0.04,
      roughness: 0.36,
      metalness: 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    // Left side body decal (facing -X, centered on lower sage-green body panel)
    const leftDecal = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.40), logoMat);
    leftDecal.position.set(-1.001, 0.90, 0.22);
    leftDecal.rotation.y = -Math.PI / 2;
    vanRoot.add(leftDecal);

    // Right side body decal (parented to SlidingDoor so it moves seamlessly when the door opens)
    const rightDecal = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.325), logoMat);
    if (this.slidingDoor) {
      rightDecal.position.set(0.043, 0.90, 0.0);
      rightDecal.rotation.y = Math.PI / 2;
      this.slidingDoor.add(rightDecal);
    } else {
      rightDecal.position.set(1.001, 0.90, 0.23);
      rightDecal.rotation.y = Math.PI / 2;
      vanRoot.add(rightDecal);
    }

    // Rear panel decal (facing +Z, centered on upper-middle rear lower panel above the bike tray)
    const rearDecal = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.258), logoMat);
    rearDecal.position.set(0.0, 1.12, 2.416);
    vanRoot.add(rearDecal);

    // Warm interior cabin ceiling light (controlled by Power Control Panel & Light Touch Panel)
    this.cabinLight = new THREE.PointLight(DEFAULT_CABIN_LIGHT_COLOR, 5.2, 5.4, 1.35);
    this.cabinLight.position.set(0.0, 2.0, 0.92);
    vanRoot.add(this.cabinLight);

    // Secondary front-mid interior fill light so custom color & brightness illuminate the whole cabin warmly
    this.cabinFillLight = new THREE.PointLight(DEFAULT_CABIN_LIGHT_COLOR, 2.0, 4.2, 1.5);
    this.cabinFillLight.position.set(0.0, 1.94, 0.16);
    vanRoot.add(this.cabinFillLight);

    // Subtle TV screen bounce glow when AV is turned ON
    this.tvLight = new THREE.PointLight('#78b8ff', 0, 2.8, 1.6);
    this.tvLight.position.set(0.62, 1.72, 1.32);
    vanRoot.add(this.tvLight);

    // Kitchenette faucet water stream (visible when faucetOn = true)
    const waterGeo = new THREE.CylinderGeometry(0.008, 0.011, 0.34, 8);
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#a8e6ff',
      transparent: true,
      opacity: 0.72,
      roughness: 0.1,
      metalness: 0.1,
    });
    this.waterStreamMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterStreamMesh.position.set(0.67, 1.19, 1.135);
    this.waterStreamMesh.visible = false;
    vanRoot.add(this.waterStreamMesh);

    // Live 3D Power Control Panel LCD overlay (mounted flush on -X face of PowerPanelScreen)
    this.powerCanvas = document.createElement('canvas');
    this.powerCanvas.width = 512;
    this.powerCanvas.height = 304;
    this.powerCtx = this.powerCanvas.getContext('2d');
    this.powerTex = new THREE.CanvasTexture(this.powerCanvas);
    this.powerTex.colorSpace = THREE.SRGBColorSpace;
    const powerScreenPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.265, 0.158),
      new THREE.MeshBasicMaterial({ map: this.powerTex })
    );
    // Facing -X into the cabin aisle
    powerScreenPlane.position.set(0.825, 1.59, 0.88);
    powerScreenPlane.rotation.y = -Math.PI / 2;
    vanRoot.add(powerScreenPlane);

    // Small glowing 3D Light Touch Panel mounted right beside the Power Control Panel (at Z = 0.682)
    this.lightTouchPanelGroup.name = 'LightTouchPanel';
    this.lightTouchPanelGroup.position.set(0.830, 1.59, 0.682);

    const bezelMat = new THREE.MeshStandardMaterial({
      color: '#1b232c',
      roughness: 0.32,
      metalness: 0.65,
    });
    const bezelMesh = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.126, 0.104), bezelMat);
    bezelMesh.name = 'LightTouchPanelBezel';
    this.lightTouchPanelGroup.add(bezelMesh);

    this.touchPanelRimMat = new THREE.MeshStandardMaterial({
      color: '#2e3a46',
      emissive: new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR),
      emissiveIntensity: 0.85,
      roughness: 0.25,
      metalness: 0.4,
    });
    const rimMesh = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.114, 0.092), this.touchPanelRimMat);
    rimMesh.position.set(-0.009, 0, 0);
    rimMesh.name = 'LightTouchPanelRim';
    this.lightTouchPanelGroup.add(rimMesh);

    this.touchPanelCanvas = document.createElement('canvas');
    this.touchPanelCanvas.width = 256;
    this.touchPanelCanvas.height = 312;
    this.touchPanelCtx = this.touchPanelCanvas.getContext('2d');
    this.touchPanelTex = new THREE.CanvasTexture(this.touchPanelCanvas);
    this.touchPanelTex.colorSpace = THREE.SRGBColorSpace;
    const touchScreenPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.084, 0.104),
      new THREE.MeshBasicMaterial({ map: this.touchPanelTex })
    );
    touchScreenPlane.position.set(-0.014, 0, 0);
    touchScreenPlane.rotation.y = -Math.PI / 2;
    touchScreenPlane.name = 'LightTouchPanelScreen';
    this.lightTouchPanelGroup.add(touchScreenPlane);

    vanRoot.add(this.lightTouchPanelGroup);

    // Live 3D TV/AV Screen overlay (mounted flush on -X face of TVScreen)
    this.tvCanvas = document.createElement('canvas');
    this.tvCanvas.width = 512;
    this.tvCanvas.height = 290;
    this.tvCtx = this.tvCanvas.getContext('2d');
    this.tvTex = new THREE.CanvasTexture(this.tvCanvas);
    this.tvTex.colorSpace = THREE.SRGBColorSpace;
    const tvScreenPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.505, 0.286),
      new THREE.MeshBasicMaterial({ map: this.tvTex })
    );
    tvScreenPlane.position.set(0.81, 1.72, 1.32);
    tvScreenPlane.rotation.y = -Math.PI / 2;
    vanRoot.add(tvScreenPlane);

    this.buildLivingSleepingDecor();

    this.drawPowerPanel();
    this.drawLightTouchPanel();
    this.drawTVScreen(0);
  }

  // ---------------------------------------------------------------------------
  // 客廳＋睡覺區裝潢（2026-12-11）：餐桌椅靠枕／書／小盆栽、雙層床收納袋與
  // 床頭閱讀燈、餐桌吊燈、編織地毯。全部用原畫風的暖木、奶油、
  // 鼠尾草綠與陶土色，只擺在不擋走道、不擋車門、不擋既有互動的位置。
  // ---------------------------------------------------------------------------
  private stdMat(color: string, roughness = 0.85, metalness = 0): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness });
  }

  private box(
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    ry = 0,
    rz = 0
  ): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.rotation.z = rz;
    return m;
  }

  private buildLivingSleepingDecor(): void {
    const g = new THREE.Group();
    g.name = 'LivingSleepingDecor';

    const cream = '#e9dfc6';
    const linen = '#efe6d0';
    const sage = '#8fae94';
    const sageDeep = '#6f8f74';
    const terra = '#c96f4a';
    const woodDark = '#8a6a42';

    // --- 編織地毯：走道中央，暖陶土＋鼠尾草條紋，薄薄一片不絆腳 ---
    const rugCanvas = document.createElement('canvas');
    rugCanvas.width = 256;
    rugCanvas.height = 320;
    const rctx = rugCanvas.getContext('2d');
    if (rctx) {
      rctx.fillStyle = '#c98a5e';
      rctx.fillRect(0, 0, 256, 320);
      const stripes: [string, number, number][] = [
        ['#7fa07f', 24, 18],
        ['#efe6d0', 58, 10],
        ['#a85f3c', 96, 14],
        ['#efe6d0', 150, 10],
        ['#7fa07f', 186, 18],
        ['#a85f3c', 236, 14],
        ['#efe6d0', 272, 10],
      ];
      for (const [c, y, h] of stripes) {
        rctx.fillStyle = c;
        rctx.fillRect(0, y, 256, h);
      }
      rctx.strokeStyle = '#efe6d0';
      rctx.lineWidth = 8;
      rctx.strokeRect(10, 10, 236, 300);
    }
    const rugTex = new THREE.CanvasTexture(rugCanvas);
    rugTex.colorSpace = THREE.SRGBColorSpace;
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(1.05, 1.35),
      new THREE.MeshStandardMaterial({ map: rugTex, roughness: 0.95 })
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.528, 0.85);
    g.add(rug);

    // --- 餐桌椅：兩個靠枕＋搭在扶手上的折疊毯 ---
    const pillowSage = this.box(0.22, 0.26, 0.09, this.stdMat(sage, 0.95), -0.72, 1.04, -0.03, 0.15, 0.12);
    const pillowTerra = this.box(0.22, 0.26, 0.09, this.stdMat(terra, 0.95), -0.72, 1.04, 0.27, -0.12, 0.1);
    g.add(pillowSage, pillowTerra);
    // 折疊毯：扶手上方一塊＋垂下的一片
    g.add(this.box(0.18, 0.025, 0.32, this.stdMat(linen, 0.95), -0.62, 1.045, -0.11));
    const drape = this.box(0.025, 0.22, 0.30, this.stdMat(linen, 0.95), -0.70, 0.93, -0.11);
    g.add(drape);

    // --- 餐桌小物件：攤開的書＋小盆栽（放在桌角，不擋兩個馬克杯）---
    const bookL = this.box(0.15, 0.012, 0.11, this.stdMat('#f4efe2', 0.9), -0.20, 1.128, 0.06, 0.25);
    const bookR = this.box(0.15, 0.012, 0.11, this.stdMat('#f4efe2', 0.9), -0.16, 1.128, 0.06, -0.25);
    bookL.rotation.z = 0.06;
    bookR.rotation.z = -0.06;
    g.add(bookL, bookR);
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.028, 0.06, 12), this.stdMat(terra, 0.8));
    pot.position.set(-0.42, 1.15, 0.38);
    g.add(pot);
    const leafMat = this.stdMat('#5d8a52', 0.8);
    for (const [dx, dz, s] of [
      [0, 0, 0.035],
      [0.025, 0.015, 0.028],
      [-0.022, 0.012, 0.028],
    ] as const) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(s, 8, 6), leafMat);
      leaf.scale.y = 1.5;
      leaf.position.set(-0.42 + dx, 1.20, 0.38 + dz);
      g.add(leaf);
    }

    // --- 雙層床：下鋪腳邊的折疊毯＋一本書，上鋪小靠枕 ---
    g.add(this.box(0.60, 0.045, 0.28, this.stdMat(linen, 0.95), -0.51, 0.995, 0.95));
    g.add(this.box(0.20, 0.015, 0.14, this.stdMat(sageDeep, 0.9), -0.51, 0.985, 1.72, 0.4));
    g.add(this.box(0.20, 0.11, 0.22, this.stdMat(terra, 0.95), -0.51, 1.68, 1.95, 0.2, 0.08));

    // --- 雙層床護欄收納袋：睡前放手機、書的小口袋（護欄走道側）---
    g.add(this.box(0.03, 0.30, 0.55, this.stdMat(sage, 0.95), -0.13, 1.52, 1.45));
    g.add(this.box(0.025, 0.11, 0.22, this.stdMat(sageDeep, 0.95), -0.11, 1.44, 1.32));
    g.add(this.box(0.025, 0.11, 0.22, this.stdMat(sageDeep, 0.95), -0.11, 1.44, 1.58));

    // --- 餐桌吊燈：木色吊線＋奶油燈罩＋暖光燈泡（光源在 update 裡跟電源面板連動）---
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.32, 8), this.stdMat(woodDark, 0.6));
    cord.position.set(-0.28, 1.96, 0.16);
    g.add(cord);
    this.pendantShadeMat = new THREE.MeshStandardMaterial({
      color: linen,
      roughness: 0.85,
      emissive: new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR),
      emissiveIntensity: 0.4,
      side: THREE.DoubleSide,
    });
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.11, 0.09, 20, 1, true), this.pendantShadeMat);
    shade.position.set(-0.28, 1.76, 0.16);
    g.add(shade);
    const bulbMat = new THREE.MeshStandardMaterial({
      color: '#fff6dd',
      emissive: new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR),
      emissiveIntensity: 1.6,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 8), bulbMat);
    bulb.position.set(-0.28, 1.72, 0.16);
    g.add(bulb);
    this.pendantLight = new THREE.PointLight(DEFAULT_CABIN_LIGHT_COLOR, 0, 2.4, 1.7);
    this.pendantLight.position.set(-0.28, 1.68, 0.16);
    g.add(this.pendantLight);

    // --- 雙層床床頭閱讀燈：左牆小燈臂＋燈罩＋暖光（下鋪枕頭上方）---
    g.add(this.box(0.12, 0.02, 0.02, this.stdMat(woodDark, 0.5, 0.3), -0.83, 1.36, 2.02));
    this.readingShadeMat = new THREE.MeshStandardMaterial({
      color: linen,
      roughness: 0.85,
      emissive: new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR),
      emissiveIntensity: 0.4,
      side: THREE.DoubleSide,
    });
    const rShade = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.065, 0.07, 16, 1, true), this.readingShadeMat);
    rShade.position.set(-0.76, 1.31, 2.02);
    g.add(rShade);
    const rBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 10, 8),
      new THREE.MeshStandardMaterial({
        color: '#fff6dd',
        emissive: new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR),
        emissiveIntensity: 1.6,
      })
    );
    rBulb.position.set(-0.76, 1.27, 2.02);
    g.add(rBulb);
    this.readingLight = new THREE.PointLight(DEFAULT_CABIN_LIGHT_COLOR, 0, 1.7, 1.7);
    this.readingLight.position.set(-0.70, 1.28, 2.0);
    g.add(this.readingLight);

    this.vanRoot.add(g);
  }

  /** 坐到餐桌旁／起身。坐下時看向餐桌，眼睛高度降到 1.28 m。 */
  public toggleDinetteSeat(): boolean {
    this.seatedAtDinette = !this.seatedAtDinette;
    if (this.seatedAtDinette) {
      this.localX = -0.42;
      this.localZ = 0.18;
      this.localYaw = -Math.PI / 2;
      this.localPitch = -0.08;
    }
    return this.seatedAtDinette;
  }

  public standUp(): void {
    this.seatedAtDinette = false;
  }

  /** 側滑門開度 0（關）～1（全開），main 用來等門開到位再進出車廂。 */
  public get slidingDoorAlpha(): number {
    return this.doorOpenAlpha;
  }

  public enterCabin(): void {
    this.seatedAtDinette = false;
    this.localX = 0.08;
    this.localZ = 0.02;
    // Look straight down the cozy cabin aisle (+Z) so bunk bed (left), power panel, kitchenette, TV & wet bath (right) all frame cleanly!
    this.localYaw = Math.PI;
    this.localPitch = -0.06;
  }

  public addLookDelta(dx: number, dy: number): void {
    this.localYaw -= dx * 0.0024;
    this.localPitch = THREE.MathUtils.clamp(this.localPitch - dy * 0.0022, -0.95, 0.95);
  }

  public toggleInteriorLight(): boolean {
    if (!this.power.interiorLightOn && this.power.batteryPercent <= 1) {
      return false;
    }
    this.power.interiorLightOn = !this.power.interiorLightOn;
    this.drawPowerPanel();
    this.drawLightTouchPanel();
    return this.power.interiorLightOn;
  }

  public setInteriorLightOn(on: boolean): boolean {
    if (on && this.power.batteryPercent <= 1) {
      return false;
    }
    this.power.interiorLightOn = on;
    this.drawPowerPanel();
    this.drawLightTouchPanel();
    return this.power.interiorLightOn;
  }

  public setInteriorLightColor(hexColor: string): void {
    this.power.interiorLightColor = hexColor;
    if (!this.power.interiorLightOn && this.power.batteryPercent > 1) {
      this.power.interiorLightOn = true;
    }
    this.drawPowerPanel();
    this.drawLightTouchPanel();
  }

  public setInteriorLightBrightness(brightness: number): void {
    this.power.interiorLightBrightness = THREE.MathUtils.clamp(brightness, 0.05, 1.0);
    if (!this.power.interiorLightOn && this.power.batteryPercent > 1) {
      this.power.interiorLightOn = true;
    }
    this.drawPowerPanel();
    this.drawLightTouchPanel();
  }

  public resetInteriorLight(): void {
    this.power.interiorLightColor = DEFAULT_CABIN_LIGHT_COLOR;
    this.power.interiorLightBrightness = DEFAULT_CABIN_LIGHT_BRIGHTNESS;
    if (this.power.batteryPercent > 1) {
      this.power.interiorLightOn = true;
    }
    this.drawPowerPanel();
    this.drawLightTouchPanel();
  }

  public hitTestLightTouchPanel(raycaster: THREE.Raycaster): boolean {
    this.lightTouchPanelGroup.updateMatrixWorld(true);
    const hits = raycaster.intersectObject(this.lightTouchPanelGroup, true);
    return hits.length > 0 && hits[0].distance <= 2.6;
  }

  public toggleAV(): boolean {
    if (!this.power.avPowerOn && this.power.batteryPercent <= 1) {
      return false;
    }
    this.power.avPowerOn = !this.power.avPowerOn;
    this.drawPowerPanel();
    this.drawTVScreen(0);
    return this.power.avPowerOn;
  }

  public toggleFaucet(): boolean {
    if (!this.power.faucetOn && this.power.waterPercent <= 0) {
      return false; // 清水箱已空，到山上取水龍頭或營地補水後再開
    }
    this.power.faucetOn = !this.power.faucetOn;
    this.drawPowerPanel();
    return this.power.faucetOn;
  }

  /** 山上取水龍頭補滿車內清水箱（真的影響水量狀態）。 */
  public refillWater(): void {
    this.power.waterPercent = 100;
    this.drawPowerPanel();
  }

  /** 山上電源樁：接上後電池改由營地市電充電。 */
  public setShorePower(on: boolean): boolean {
    this.power.shorePowerOn = on;
    this.drawPowerPanel();
    return this.power.shorePowerOn;
  }

  public update(
    dt: number,
    elapsed: number,
    solarFactor: number,
    weather: WeatherType,
    nightFactor: number,
    shouldOpenDoor: boolean
  ): void {
    // 1. Roof Solar Power Generation driven by real-time sun elevation & weather transmittance
    if (solarFactor < 0.025 || nightFactor > 0.88) {
      this.power.solarWatts = 0;
      this.power.solarStatus = '夜間停止發電';
    } else {
      const microRipple = 1.0 + Math.sin(elapsed * 0.65) * 0.03;
      const watts = Math.max(0, Math.round(solarFactor * 320 * microRipple));
      this.power.solarWatts = watts;

      if (watts === 0) {
        this.power.solarStatus = '夜間停止發電';
      } else if (weather === 'rain') {
        this.power.solarStatus = '細雨微弱充電';
      } else if (weather === 'cloudy') {
        this.power.solarStatus = '多雲降載充電';
      } else if (weather === 'mist') {
        this.power.solarStatus = '薄霧微光充電';
      } else if (watts >= 240) {
        this.power.solarStatus = '正午高效充電中';
      } else if (watts >= 120) {
        this.power.solarStatus = '晴朗穩定充電中';
      } else {
        this.power.solarStatus = '斜陽微光充電中';
      }
    }

    // 2. Electrical load & battery charge/drain simulation
    let load = 4; // Standby inverter / BMS draw
    if (this.power.interiorLightOn) {
      load += Math.round(8 + 20 * this.power.interiorLightBrightness);
    }
    if (this.power.avPowerOn) load += 58;
    if (this.power.faucetOn) load += 18;
    load += Math.max(0, Math.round(this.vehicleLoadWatts));
    this.power.loadWatts = load;

    const netWatts = this.power.solarWatts - this.power.loadWatts + (this.power.shorePowerOn ? 240 : 0);
    if (this.power.shorePowerOn) {
      this.power.solarStatus = '營地電源樁供電中';
    }
    // Scaled time rate so players can see the battery percentage respond meaningfully while playing
    const deltaPct = (netWatts / 240) * dt * 0.65;
    this.power.batteryPercent = THREE.MathUtils.clamp(this.power.batteryPercent + deltaPct, 0, 100);

    // Faucet running slowly drains the fresh-water tank; empty tank shuts the pump off
    if (this.power.faucetOn) {
      this.power.waterPercent = Math.max(0, this.power.waterPercent - dt * 0.5);
      if (this.power.waterPercent <= 0) {
        this.power.faucetOn = false;
        this.drawPowerPanel();
      }
    }

    // Auto-shutoff appliances if battery completely depleted
    if (this.power.batteryPercent <= 0.2) {
      if (this.power.avPowerOn) this.power.avPowerOn = false;
      if (this.power.interiorLightOn) {
        this.power.interiorLightOn = false;
        this.drawLightTouchPanel();
      }
    }

    // 3. Interior Lights (color + brightness from circular color wheel), TV Glow, AV LED & Faucet Water
    const b = this.power.interiorLightBrightness;
    this.tmpLightColor.set(this.power.interiorLightColor);
    this.cabinLight.color.copy(this.tmpLightColor);
    this.cabinFillLight.color.copy(this.tmpLightColor);

    if (this.power.interiorLightOn) {
      const nightBoost = 1.0 + nightFactor * 0.52;
      this.cabinLight.intensity = (0.75 + b * 6.4) * nightBoost;
      this.cabinFillLight.intensity = (0.35 + b * 2.55) * nightBoost;
    } else {
      this.cabinLight.intensity = 0.22;
      this.cabinFillLight.intensity = 0.08;
    }

    // 客廳／睡覺區暖光：吊燈＋床頭閱讀燈跟著電源面板的車內照明
    // （開關、顏色、亮度）一起連動；晚上自動再亮一點，白天柔和不刺眼。
    if (this.power.interiorLightOn) {
      const nightBoost = 1.0 + nightFactor * 0.55;
      this.pendantLight.color.copy(this.tmpLightColor);
      this.readingLight.color.copy(this.tmpLightColor);
      this.pendantLight.intensity = (0.25 + b * 1.15) * nightBoost;
      this.readingLight.intensity = (0.18 + b * 0.85) * nightBoost;
      this.pendantShadeMat.emissive.copy(this.tmpLightColor);
      this.pendantShadeMat.emissiveIntensity = 0.25 + b * 1.1;
      this.readingShadeMat.emissive.copy(this.tmpLightColor);
      this.readingShadeMat.emissiveIntensity = 0.25 + b * 1.1;
    } else {
      this.pendantLight.intensity = 0.02;
      this.readingLight.intensity = 0.02;
      this.pendantShadeMat.emissive.set('#2a241d');
      this.pendantShadeMat.emissiveIntensity = 0.08;
      this.readingShadeMat.emissive.set('#2a241d');
      this.readingShadeMat.emissiveIntensity = 0.08;
    }

    if (this.cabinLampMat) {
      if (this.power.interiorLightOn) {
        this.cabinLampMat.emissive.copy(this.tmpLightColor);
        this.cabinLampMat.emissiveIntensity = 0.35 + b * 2.65;
      } else {
        this.cabinLampMat.emissive.set('#2a241d');
        this.cabinLampMat.emissiveIntensity = 0.1;
      }
    }

    // Subtle breathing glow on the 3D light touch panel rim
    const rimPulse = 0.72 + Math.sin(elapsed * 2.4) * 0.18;
    this.touchPanelRimMat.emissive.copy(this.tmpLightColor);
    this.touchPanelRimMat.emissiveIntensity = this.power.interiorLightOn
      ? (0.45 + b * 0.85) * rimPulse
      : 0.22;

    if (this.avLedMat) {
      this.avLedMat.emissive.set(this.power.avPowerOn ? '#56f09e' : '#cc3a2b');
      this.avLedMat.emissiveIntensity = this.power.avPowerOn ? 2.0 : 0.6;
    }
    this.tvLight.intensity = this.power.avPowerOn ? 1.8 + Math.sin(elapsed * 3.2) * 0.25 : 0;

    this.waterStreamMesh.visible = this.power.faucetOn;
    if (this.power.faucetOn) {
      const pulse = 0.88 + Math.sin(elapsed * 24) * 0.14;
      this.waterStreamMesh.scale.set(pulse, 1, pulse);
    }

    // 4. Sliding Door smooth animation
    this.power.doorOpen = shouldOpenDoor;
    const targetOpen = shouldOpenDoor ? 1 : 0;
    this.doorOpenAlpha = THREE.MathUtils.lerp(this.doorOpenAlpha, targetOpen, Math.min(1, dt * 5.2));
    if (this.slidingDoor) {
      // Slide outward slightly (+X) and rearward (+Z) along the campervan body, clearing the rear wheel arch cleanly
      this.slidingDoor.position.set(
        this.doorBasePos.x + Math.sin(Math.min(1, this.doorOpenAlpha * 3) * Math.PI * 0.5) * 0.115,
        this.doorBasePos.y,
        this.doorBasePos.z + this.doorOpenAlpha * 1.02
      );
    }

    // 5. Refresh dynamic 3D screens periodically
    if (elapsed - this.lastPowerDrawTime > 0.35) {
      this.lastPowerDrawTime = elapsed;
      this.drawPowerPanel();
    }
    if (this.power.avPowerOn && elapsed - this.lastTvDrawTime > 0.08) {
      this.lastTvDrawTime = elapsed;
      this.drawTVScreen(elapsed);
    }
  }

  public updateCabinWalk(dt: number, input: CabinWalkInput, camera: THREE.PerspectiveCamera): void {
    // 坐到餐桌旁時：推搖桿／按方向鍵就起身；不動時留在座位，眼睛高度 1.28 m。
    if (this.seatedAtDinette) {
      if (Math.abs(input.forward) > 0.12 || Math.abs(input.right) > 0.12) {
        this.seatedAtDinette = false;
      } else {
        this.localX = -0.42;
        this.localZ = 0.18;
        this.vanRoot.updateMatrixWorld(true);
        this.tmpWorldPos.set(this.localX, 1.28, this.localZ).applyMatrix4(this.vanRoot.matrixWorld);
        camera.position.copy(this.tmpWorldPos);
        this.tmpLookDir.set(
          -Math.sin(this.localYaw) * Math.cos(this.localPitch),
          Math.sin(this.localPitch),
          -Math.cos(this.localYaw) * Math.cos(this.localPitch)
        );
        this.tmpLookDir.applyQuaternion(this.vanRoot.quaternion);
        this.tmpTargetPos.copy(this.tmpWorldPos).addScaledVector(this.tmpLookDir, 6);
        camera.lookAt(this.tmpTargetPos);
        return;
      }
    }

    const walkSpeed = 1.65;
    const fwdX = -Math.sin(this.localYaw);
    const fwdZ = -Math.cos(this.localYaw);
    const rightX = Math.cos(this.localYaw);
    const rightZ = -Math.sin(this.localYaw);

    let mx = fwdX * input.forward + rightX * input.right;
    let mz = fwdZ * input.forward + rightZ * input.right;
    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }

    // Constrain to the walkable central aisle inside the campervan cabin
    this.localX = THREE.MathUtils.clamp(this.localX + mx * walkSpeed * dt, -0.14, 0.36);
    this.localZ = THREE.MathUtils.clamp(this.localZ + mz * walkSpeed * dt, -0.22, 1.54);

    // Transform local eye position & look direction into world space through vanRoot
    this.vanRoot.updateMatrixWorld(true);
    this.tmpWorldPos.set(this.localX, 1.66, this.localZ).applyMatrix4(this.vanRoot.matrixWorld);
    camera.position.copy(this.tmpWorldPos);

    this.tmpLookDir.set(
      -Math.sin(this.localYaw) * Math.cos(this.localPitch),
      Math.sin(this.localPitch),
      -Math.cos(this.localYaw) * Math.cos(this.localPitch)
    );
    this.tmpLookDir.applyQuaternion(this.vanRoot.quaternion);
    this.tmpTargetPos.copy(this.tmpWorldPos).addScaledVector(this.tmpLookDir, 6);
    camera.lookAt(this.tmpTargetPos);
  }

  /**
   * Determines which interior appliance or door the player is looking at / standing near inside the cabin.
   */
  public findCabinTarget(): CabinInteractionTarget | null {
    // 坐到餐桌旁時，白點永遠先對著「起身」，按 E 就能站起來。
    if (this.seatedAtDinette) {
      return { kind: 'dinette_seat', label: '按 E 從餐桌旁起身' };
    }

    const lookX = -Math.sin(this.localYaw);
    const lookZ = -Math.cos(this.localYaw);

    const scoreSpot = (tx: number, tz: number, maxDist: number): number => {
      const dx = tx - this.localX;
      const dz = tz - this.localZ;
      const d = Math.hypot(dx, dz);
      if (d > maxDist) return -1;
      const dot = d > 0.01 ? (dx * lookX + dz * lookZ) / d : 1;
      // 白點要真的指到設備才顯示指令（2026-12-11 Mo 回報判定太鬆）：
      // 以前 dot 0.35（約 70° 錐角）指在附近就跳指令，現在收緊到
      // dot 0.86（約 31°），指到設備方向才出現，不被旁邊設備搶走。
      if (dot < 0.86) return -1;
      return dot * 2.0 - d * 0.45;
    };

    const candidates: { score: number; target: CabinInteractionTarget }[] = [];

    // 1. Small RGB Light Touch Panel right beside the Power Control Panel (X = 0.83, Z = 0.665)
    const sTouch = scoreSpot(0.83, 0.665, 1.45);
    if (sTouch > 0) {
      candidates.push({
        score: sTouch + 0.19,
        target: {
          kind: 'light_touch_panel',
          label: '車內燈光觸控盤 • 點擊或按 E 開啟圓形色盤，調節車內燈光亮度與顏色',
        },
      });
    }

    // 2. Power Control Panel (X = 0.83, Z = 0.88)
    const sPower = scoreSpot(0.83, 0.88, 1.45);
    if (sPower > 0) {
      candidates.push({
        score: sPower + 0.15,
        target: {
          kind: 'power_panel',
          label: `電力控制面板（太陽能 ${this.power.solarWatts}W / ${Math.round(this.power.batteryPercent)}%）• 按 E 切換照明 • 按 F 切換視聽`,
        },
      });
    }

    // 3. AV Entertainment System (X = 0.81, Z = 1.32)
    const sAV = scoreSpot(0.81, 1.32, 1.5);
    if (sAV > 0) {
      candidates.push({
        score: sAV,
        target: {
          kind: 'av_system',
          label: this.power.avPowerOn ? '按 E 關閉車內視聽設備（電視與音響）' : '按 E 開啟車內視聽設備（電視與音響）',
        },
      });
    }

    // 4. Kitchenette Sink / Faucet (X = 0.68, Z = 1.13)
    const sFaucet = scoreSpot(0.68, 1.13, 1.35);
    if (sFaucet > 0 && this.localPitch < 0.05) {
      candidates.push({
        score: sFaucet + 0.05,
        target: {
          kind: 'faucet',
          label: this.power.faucetOn ? '按 E 關閉流理台水龍頭' : '按 E 開啟流理台水龍頭',
        },
      });
    }

    // 5. Bunk Bed (X = -0.51, Z = 1.45)
    const sBed = scoreSpot(-0.51, 1.45, 1.65);
    if (sBed > 0) {
      candidates.push({
        score: sBed,
        target: {
          kind: 'bunk_bed',
          label: '按 E 在雙層床小憩片刻（切換至下一個天色）',
        },
      });
    }

    // 6. Driver's Seat (X = -0.35, Z = -0.72)
    const sDrive = scoreSpot(-0.2, -0.72, 1.35);
    if (sDrive > 0) {
      candidates.push({
        score: sDrive + 0.1,
        target: {
          kind: 'driver_seat',
          label: '按 E 坐上露營車駕駛座',
        },
      });
    }

    // 7. Sliding Door Exit (X = 0.95, Z = 0.25)
    const sExit = scoreSpot(0.95, 0.25, 1.35);
    if (sExit > 0) {
      candidates.push({
        score: sExit + 0.15,
        target: {
          kind: 'exit_door',
          label: '按 E 走出露營車車廂',
        },
      });
    }

    // 8. Dinette Seat (X = -0.45, Z = 0.16)：餐桌旁的長椅，看過去就能坐下
    const sDinette = scoreSpot(-0.45, 0.16, 1.5);
    if (sDinette > 0) {
      candidates.push({
        score: sDinette + 0.08,
        target: {
          kind: 'dinette_seat',
          label: '按 E 坐到餐桌旁，在餐桌前歇一會',
        },
      });
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].target;
  }

  private drawPowerPanel(): void {
    const ctx = this.powerCtx;
    if (!ctx) return;
    const w = this.powerCanvas.width;
    const h = this.powerCanvas.height;

    // Dark backlit marine/RV control panel background
    ctx.fillStyle = '#0e1720';
    ctx.fillRect(0, 0, w, h);

    // Subtle border
    ctx.strokeStyle = '#3c5a6e';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    // Header
    ctx.fillStyle = '#f4c26b';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('☀ 太陽能電力控制面板', 26, 48);

    // Solar generation status
    const charging = this.power.solarWatts > 0;
    ctx.fillStyle = charging ? '#6ef2a8' : '#8ea4ba';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(`+${this.power.solarWatts} W`, 26, 102);

    ctx.fillStyle = charging ? '#c8f5db' : '#9eb0c4';
    ctx.font = '21px sans-serif';
    ctx.fillText(this.power.solarStatus, 185, 98);

    // Load readout
    ctx.fillStyle = '#f2b880';
    ctx.font = '20px sans-serif';
    ctx.fillText(`耗電負載：-${this.power.loadWatts} W`, 26, 138);

    // Battery Bar (+ fresh-water tank level, same panel style)
    const pct = Math.round(this.power.batteryPercent);
    const waterPct = Math.round(this.power.waterPercent);
    ctx.fillStyle = '#dce8f2';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(`電池電量：${pct}%  •  清水：${waterPct}%`, 26, 182);

    const barX = 26;
    const barY = 196;
    const barW = w - 52;
    const barH = 30;
    ctx.fillStyle = '#1b2b38';
    ctx.fillRect(barX, barY, barW, barH);
    ctx.strokeStyle = '#5a7d96';
    ctx.lineWidth = 2;
    ctx.strokeRect(barX, barY, barW, barH);

    const fillW = Math.max(0, ((barW - 6) * pct) / 100);
    ctx.fillStyle = pct > 45 ? '#52e092' : pct > 20 ? '#f4b860' : '#ef5b4c';
    ctx.fillRect(barX + 3, barY + 3, fillW, barH - 6);

    // Appliance switch status pills at bottom
    const pills: [string, boolean][] = [
      ['車內照明', this.power.interiorLightOn],
      ['視聽設備', this.power.avPowerOn],
      ['流理水泵', this.power.faucetOn],
    ];
    pills.forEach(([label, on], i) => {
      const px = 26 + i * 158;
      const py = 244;
      ctx.fillStyle = on ? 'rgba(82, 224, 146, 0.24)' : 'rgba(130, 145, 160, 0.16)';
      ctx.fillRect(px, py, 146, 38);
      ctx.strokeStyle = on ? '#52e092' : '#506070';
      ctx.lineWidth = 2;
      ctx.strokeRect(px, py, 146, 38);
      ctx.fillStyle = on ? '#b8ffd6' : '#96a8b8';
      ctx.font = 'bold 19px sans-serif';
      ctx.fillText(`${label}: ${on ? '開' : '關'}`, px + 14, py + 26);
    });

    this.powerTex.needsUpdate = true;
  }

  private drawLightTouchPanel(): void {
    const ctx = this.touchPanelCtx;
    if (!ctx) return;
    const w = this.touchPanelCanvas.width;
    const h = this.touchPanelCanvas.height;

    // Dark glass touch panel background
    ctx.fillStyle = '#0d141c';
    ctx.fillRect(0, 0, w, h);

    // Subtle glowing border matching current light color
    const activeColor = this.power.interiorLightOn ? this.power.interiorLightColor : '#4c5c6c';
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    // Header label
    ctx.fillStyle = '#f4e6cf';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('車內燈光', w / 2, 46);

    // Mini rainbow color-wheel ring
    const cx = w / 2;
    const cy = 148;
    const outerR = 72;
    const innerR = 42;
    const segs = 36;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1.08) / segs) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, a0, a1);
      ctx.arc(cx, cy, innerR, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = `hsl(${(i / segs) * 360}, 92%, ${this.power.interiorLightOn ? 62 : 34}%)`;
      ctx.fill();
    }

    // Center active color preview orb
    ctx.beginPath();
    ctx.arc(cx, cy, innerR - 7, 0, Math.PI * 2);
    ctx.fillStyle = this.power.interiorLightOn ? this.power.interiorLightColor : '#25303b';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Subtle bulb glyph in center
    ctx.fillStyle = this.power.interiorLightOn ? 'rgba(24, 18, 12, 0.78)' : '#8fa2b5';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(this.power.interiorLightOn ? '☀' : '⏻', cx, cy + 9);

    // Brightness bar at bottom
    const pct = Math.round(this.power.interiorLightBrightness * 100);
    const barX = 28;
    const barY = 244;
    const barW = w - 56;
    const barH = 18;
    ctx.fillStyle = '#1b2835';
    ctx.fillRect(barX, barY, barW, barH);
    ctx.strokeStyle = '#536c82';
    ctx.lineWidth = 2;
    ctx.strokeRect(barX, barY, barW, barH);

    if (this.power.interiorLightOn) {
      ctx.fillStyle = this.power.interiorLightColor;
      ctx.fillRect(barX + 2, barY + 2, Math.max(4, (barW - 4) * this.power.interiorLightBrightness), barH - 4);
    }

    ctx.fillStyle = this.power.interiorLightOn ? '#dce8f4' : '#7f92a6';
    ctx.font = 'bold 21px sans-serif';
    ctx.fillText(this.power.interiorLightOn ? `亮度 ${pct}%` : '燈光已關', cx, 292);
    ctx.textAlign = 'left';

    this.touchPanelTex.needsUpdate = true;
  }

  private drawTVScreen(elapsed: number): void {
    const ctx = this.tvCtx;
    if (!ctx) return;
    const w = this.tvCanvas.width;
    const h = this.tvCanvas.height;

    if (!this.power.avPowerOn) {
      ctx.fillStyle = '#090c10';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#1d2733';
      ctx.font = '20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('視聽系統待機中', w / 2, h / 2 + 6);
      ctx.textAlign = 'left';
      this.tvTex.needsUpdate = true;
      return;
    }

    // Cozy animated coastal sunset & audio visualizer screen
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#1e355e');
    grad.addColorStop(0.55, '#d97b54');
    grad.addColorStop(0.72, '#f5ba6c');
    grad.addColorStop(1, '#17384c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Glowing setting sun over ocean horizon
    const sunY = 148 + Math.sin(elapsed * 0.6) * 6;
    ctx.fillStyle = '#ffe5a8';
    ctx.beginPath();
    ctx.arc(w * 0.5, sunY, 38, 0, Math.PI * 2);
    ctx.fill();

    // Horizon ocean shimmer
    ctx.fillStyle = '#143347';
    ctx.fillRect(0, 174, w, h - 174);
    for (let i = 0; i < 6; i++) {
      const y = 186 + i * 15;
      const sw = 120 - i * 14 + Math.sin(elapsed * 2.4 + i) * 14;
      ctx.fillStyle = 'rgba(255, 224, 150, 0.45)';
      ctx.fillRect(w * 0.5 - sw / 2, y, sw, 5);
    }

    // Animated chill music equalizer bars along bottom
    const bars = 16;
    for (let i = 0; i < bars; i++) {
      const amp = 14 + Math.abs(Math.sin(elapsed * 3.6 + i * 0.7)) * 34;
      ctx.fillStyle = 'rgba(255, 240, 200, 0.82)';
      ctx.fillRect(36 + i * 28, h - 14 - amp, 16, amp);
    }

    // Channel header badge
    ctx.fillStyle = 'rgba(15, 22, 32, 0.68)';
    ctx.fillRect(18, 16, 300, 38);
    ctx.fillStyle = '#ffe4a8';
    ctx.font = 'bold 21px sans-serif';
    ctx.fillText('♪ 自由海岸電台 • 露營輕音樂', 30, 42);

    this.tvTex.needsUpdate = true;
  }
}
