import * as THREE from 'three';
import type { CabinPowerState, WeatherType } from './types';
import { CABIN_PACKAGE, computeCabinPower, type CabinPowerReading } from './cabinPackage';

export interface CabinInteractionTarget {
  kind: 'power_panel' | 'light_touch_panel' | 'av_system' | 'faucet' | 'bunk_bed' | 'driver_seat' | 'passenger_seat' | 'exit_door' | 'dinette_seat' | 'dinette_table';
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

/** 程序化木紋（Mo 2026-12-24）：近白底＋深色年輪紋，乘上色票色不洗白。 */
function woodGrainTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e8dcc8'; ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 46; i++) {
    const y = (i / 46) * 256 + Math.sin(i * 12.9898) * 3;
    ctx.strokeStyle = i % 5 === 0 ? 'rgba(110,76,42,0.30)' : 'rgba(140,102,60,0.16)';
    ctx.lineWidth = i % 5 === 0 ? 2.2 : 1.1;
    ctx.beginPath();
    for (let x = 0; x <= 256; x += 16) {
      const yy = y + Math.sin(x * 0.045 + i * 1.7) * 2.4;
      if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  for (let i = 0; i < 5; i++) {
    const x = 30 + i * 52, y = 40 + (i * 67) % 180;
    ctx.strokeStyle = 'rgba(100,66,34,0.6)';
    for (let r = 3; r < 12; r += 3) {
      ctx.beginPath(); ctx.ellipse(x, y, r * 1.7, r, 0.2, 0, Math.PI * 2); ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}
function stoneTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d9dde0'; ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const x = (Math.sin(i * 127.1) * 43758.5 % 1 + 1) % 1 * 256;
    const y = (Math.sin(i * 311.7) * 12543.8 % 1 + 1) % 1 * 256;
    ctx.fillStyle = i % 3 ? 'rgba(90,100,110,0.35)' : 'rgba(255,255,255,0.5)';
    ctx.fillRect(x, y, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}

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
  /** 躺在雙層床下鋪小憩（Mo 2026-12-24：點擊小憩人要躺下去）。 */
  public lyingOnBunk = false;
  /** 副駕旋轉座椅面向餐桌（Mo 2026-12-24）。 */
  public passengerSeatFacingDinette = false;
  /** 電力分析面板常顯（Mo 2026-12-25 恢復）：太陽能／淨功率／電池／
   *  清水／負載與右側燈光觸控盤同一面板一直亮著，不再待機黑屏，
   *  點面板才彈出燈光調節窗，關窗面板仍常顯。 */
  public panelDisplayOn = true;
  /** 摺疊餐桌（Mo 2026-12-25）：預設翻收在長椅尾端直立，不擋人、
   *  不穿大腿；碰桌子攤開成餐桌，再碰翻收回去。 */
  public tableFolded = true;
  private tableFoldAlpha = 1; // 1=收起 0=攤開
  private tableGroup = new THREE.Group();
  private tableLegMesh: THREE.Object3D | null = null;
  private tableTopItems: THREE.Object3D[] = [];
  private passengerSeatGroup = new THREE.Group();
  private driverSeatGroup = new THREE.Group();
  private tvScreenPlane: THREE.Mesh | null = null;
  private cabinHitBoxes: { kind: CabinInteractionTarget['kind']; mesh: THREE.Mesh }[] = [];
  private passengerSeatYaw = 0;
  public powerReading: CabinPowerReading | null = null;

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
      'SeatPedestal_Driver',
      'SeatHeadrest_Passenger',
      'SeatBack_Passenger',
      'SeatBase_Passenger',
      'SeatPedestal_Passenger',
      'SeatHeadrest_Driver',
      'SeatBack_Driver',
      'SeatBase_Driver',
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
      'PowerPanelHousing', 'PowerPanelBezel', 'PowerPanelScreen',
      'PowerSwitch_0', 'PowerSwitch_1', 'PowerSwitch_2',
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


    // 餐桌區佈局合理間距（Mo 2026-12-25 人穿物品）：原長椅只有
    // 0.48m 長，夥伴被放在椅外 z=0.64 貼著雙層床梯子，梯子又在
    // 餐桌旁走道，畫面上梯桿穿過人。長椅／靠背／椅座加長到
    // 0.94m（z -0.32~0.62）兩人各有座位；桌面加長到 0.84m；
    // 扶手移到長椅兩端、椅腳跟著外移；梯子移到床尾段
    // （z 1.86~2.12）遠離餐桌與坐著的人，護欄在梯子處留開口。
    {
      const layout: Record<string, (o: THREE.Object3D) => void> = {
        DinetteSeatCushion: (o) => { o.scale.z = 1.95; o.position.z = 0.15; },
        DinetteBackCushion: (o) => { o.scale.z = 1.95; o.position.z = 0.15; },
        LoungeChairBase: (o) => { o.scale.z = 1.9; o.position.z = 0.15; },
        LoungeArmF: (o) => { o.position.z = -0.34; },
        LoungeArmB: (o) => { o.position.z = 0.64; },
        DinetteTableTop: (o) => { o.scale.z = 1.45; o.position.z = 0.15; },
        DinetteLeg: (o) => { o.position.z = 0.15; this.tableLegMesh = o; },
        DinetteBasePlate: (o) => { o.position.z = 0.15; },
        DinetteMug1: (o) => { o.position.set(-0.30, 1.165, -0.08); },
        DinetteMug2: (o) => { o.position.set(-0.30, 1.165, 0.38); },
        LadderStileL: (o) => { o.position.z = 1.86; },
        LadderStileR: (o) => { o.position.z = 2.12; },
        BunkGuardRailTop: (o) => { o.scale.z = 0.62; o.position.z = 1.34; },
        'BunkGuardPost_1.78': (o) => { o.visible = false; },
        'BunkGuardPost_2.08': (o) => { o.visible = false; },
      };
      upgradesModel.traverse((o) => {
        const fn = layout[o.name];
        if (fn) fn(o);
        if (o.name.startsWith('LadderRung_')) o.position.z = 1.99;
        if (o.name.startsWith('LoungeLeg_')) {
          o.position.z = o.position.z < 0.12 ? -0.24 : 0.54;
        }
      });
    }

    // 內裝材質優化（Mo 2026-12-24：整個車內白濛濛）：包裹色票深一階、
    // 自發光降到 0.04 只作保險下限，不再洗白；玻璃與車身烤漆不動。
    {
      const seen = new Set<THREE.Material>();
      for (const root of [vanBaseModel, upgradesModel]) {
        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (!m || seen.has(m)) continue;
            seen.add(m);
            // 流理台金屬：水槽不鏽鋼＋水龍頭鍍鉻，真金屬反射不白濛濛
            if (m.name === 'StainlessSteel' || m.name === 'UpgChrome') {
              const sm = m as THREE.MeshStandardMaterial;
              sm.color.set(m.name === 'UpgChrome' ? '#d4d9de' : '#b9c1c8');
              sm.metalness = 0.92;
              sm.roughness = m.name === 'UpgChrome' ? 0.16 : 0.30;
              sm.emissive.set('#3a424a');
              sm.emissiveMap = null;
              sm.emissiveIntensity = 0.03;
              sm.envMapIntensity = 0.95;
              sm.needsUpdate = true;
              continue;
            }
            const hex = CABIN_PACKAGE.materials[m.name];
            if (!hex) continue;
            const sm = m as THREE.MeshStandardMaterial;
            sm.color.set(hex);
            sm.emissive.set(hex);
            sm.emissiveMap = null;
            sm.emissiveIntensity = 0.04;
            sm.roughness = Math.max(sm.roughness, 0.72);
            sm.metalness = Math.min(sm.metalness, 0.05);
            sm.envMapIntensity = 0.12;
            sm.needsUpdate = true;
            // 木紋裝飾：地板／天花／櫃體／餐桌／床架走同一張程序化木紋
            if (['FloorPlankOak', 'CeilingBirch', 'CabinetBirchWood', 'VanDashWood'].includes(m.name)) {
              sm.map = woodGrainTexture();
              sm.roughness = 0.68;
            }
            if (m.name === 'CounterStone') {
              sm.map = stoneTexture();
              sm.roughness = 0.42;
              sm.envMapIntensity = 0.35;
            }
          }
        });
      }
    }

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
    leftDecal.name = 'MintLogoDecalL';
    leftDecal.position.set(-1.001, 0.90, 0.22);
    leftDecal.rotation.y = -Math.PI / 2;
    vanRoot.add(leftDecal);

    // Right side body decal (parented to SlidingDoor so it moves seamlessly when the door opens)
    const rightDecal = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.325), logoMat);
    rightDecal.name = 'MintLogoDecalR';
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
    rearDecal.name = 'MintLogoDecalRear';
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

    // 整合電源＋燈光觸控面板（Mo 2026-12-24：燈光顏色觸控整合進電源顯示，
    // 不再兩個分離小面板）：單一深色邊框、單一螢幕，左半電力即時資訊、
    // 右半燈光色盤與亮度；點面板開燈光調節彈窗。
    const panel = CABIN_PACKAGE.panel;
    this.lightTouchPanelGroup.name = 'IntegratedPowerLightPanel';
    this.lightTouchPanelGroup.position.set(panel.x + 0.012, panel.y, panel.z);
    const bezelMat = new THREE.MeshStandardMaterial({ color: '#18222c', roughness: 0.35, metalness: 0.45 });
    const bezelMesh = new THREE.Mesh(new THREE.BoxGeometry(0.03, panel.height + 0.035, panel.width + 0.035), bezelMat);
    bezelMesh.name = 'IntegratedPanelBezel';
    this.lightTouchPanelGroup.add(bezelMesh);
    this.touchPanelRimMat = new THREE.MeshStandardMaterial({
      color: '#2e3a46', emissive: new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR),
      emissiveIntensity: 0.5, roughness: 0.3, metalness: 0.3,
    });
    const rimMesh = new THREE.Mesh(new THREE.BoxGeometry(0.008, panel.height + 0.012, panel.width + 0.012), this.touchPanelRimMat);
    rimMesh.position.set(-0.013, 0, 0);
    rimMesh.name = 'IntegratedPanelRim';
    this.lightTouchPanelGroup.add(rimMesh);
    this.powerCanvas = document.createElement('canvas');
    this.powerCanvas.width = 768;
    this.powerCanvas.height = 512;
    this.powerCtx = this.powerCanvas.getContext('2d');
    this.powerTex = new THREE.CanvasTexture(this.powerCanvas);
    this.powerTex.colorSpace = THREE.SRGBColorSpace;
    const powerScreenPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(panel.width, panel.height),
      new THREE.MeshBasicMaterial({ map: this.powerTex })
    );
    powerScreenPlane.position.set(-0.018, 0, 0);
    powerScreenPlane.rotation.y = -Math.PI / 2;
    powerScreenPlane.name = 'IntegratedPanelScreen';
    this.lightTouchPanelGroup.add(powerScreenPlane);
    vanRoot.add(this.lightTouchPanelGroup);
    // 舊分離觸控盤畫布保留欄位相容，內容併入整合面板繪製。
    this.touchPanelCanvas = this.powerCanvas;
    this.touchPanelCtx = this.powerCtx;
    this.touchPanelTex = this.powerTex;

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
    tvScreenPlane.name = 'CabinTvScreen';
    this.tvScreenPlane = tvScreenPlane;
    vanRoot.add(tvScreenPlane);

    this.buildLivingSleepingDecor();
    this.buildCaptainSeats();
    this.buildFoldingTable();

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

    const cream = '#cdbb96';
    const linen = '#dfd0ae';
    const sage = '#63916f';
    const sageDeep = '#4c7358';
    const terra = '#b45a38';
    const woodDark = '#6e4c2a';

    // --- 編織地毯：走道中央，暖陶土＋鼠尾草條紋，薄薄一片不絆腳 ---
    const rugCanvas = document.createElement('canvas');
    rugCanvas.width = 256;
    rugCanvas.height = 320;
    const rctx = rugCanvas.getContext('2d');
    if (rctx) {
      rctx.fillStyle = '#a86a42';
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
    const pillowSage = this.box(0.22, 0.26, 0.09, this.stdMat(sage, 0.95), -0.70, 1.04, -0.26, 0.15, 0.12);
    const pillowTerra = this.box(0.22, 0.26, 0.09, this.stdMat(terra, 0.95), -0.70, 1.04, 0.56, -0.12, 0.1);
    g.add(pillowSage, pillowTerra);
    // 折疊毯：扶手上方一塊＋垂下的一片
    g.add(this.box(0.18, 0.025, 0.32, this.stdMat(linen, 0.95), -0.62, 1.045, -0.34));
    const drape = this.box(0.025, 0.22, 0.30, this.stdMat(linen, 0.95), -0.70, 0.93, -0.34);
    g.add(drape);

    // --- 餐桌小物件：攤開的書＋小盆栽（放在桌角，不擋兩個馬克杯）---
    const bookL = this.box(0.15, 0.012, 0.11, this.stdMat('#f4efe2', 0.9), -0.18, 1.128, -0.20, 0.25); bookL.name='DinetteBookL';
    const bookR = this.box(0.15, 0.012, 0.11, this.stdMat('#f4efe2', 0.9), -0.14, 1.128, -0.20, -0.25); bookR.name='DinetteBookR';
    bookL.rotation.z = 0.06;
    bookR.rotation.z = -0.06;
    g.add(bookL, bookR);
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.028, 0.06, 12), this.stdMat(terra, 0.8));
    pot.position.set(-0.16, 1.15, 0.50); pot.name='DinettePot';
    g.add(pot);
    const leafMat = this.stdMat('#5d8a52', 0.8);
    for (const [dx, dz, s] of [
      [0, 0, 0.035],
      [0.025, 0.015, 0.028],
      [-0.022, 0.012, 0.028],
    ] as const) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(s, 8, 6), leafMat);
      leaf.scale.y = 1.5;
      leaf.position.set(-0.16 + dx, 1.20, 0.50 + dz); leaf.name='DinettePotLeaf';
      g.add(leaf);
    }

    // --- 雙層床：下鋪枕頭在車頭端、腳邊折疊毯在車尾端（躺向頭朝車頭）---
    g.add(this.box(0.56, 0.09, 0.34, this.stdMat('#efe6d0', 0.95), -0.51, 1.005, 0.88));
    g.add(this.box(0.60, 0.045, 0.28, this.stdMat(linen, 0.95), -0.51, 0.995, 1.86));
    g.add(this.box(0.20, 0.015, 0.14, this.stdMat(sageDeep, 0.9), -0.51, 0.985, 1.55, 0.4));
    g.add(this.box(0.20, 0.11, 0.22, this.stdMat(terra, 0.95), -0.51, 1.68, 1.95, 0.2, 0.08));

    // --- 雙層床護欄收納袋：睡前放手機、書的小口袋（護欄走道側）---
    g.add(this.box(0.03, 0.30, 0.55, this.stdMat(sage, 0.95), -0.13, 1.52, 1.45));
    g.add(this.box(0.025, 0.11, 0.22, this.stdMat(sageDeep, 0.95), -0.11, 1.44, 1.32));
    g.add(this.box(0.025, 0.11, 0.22, this.stdMat(sageDeep, 0.95), -0.11, 1.44, 1.58));

    // --- 餐桌吊燈：木色吊線＋奶油燈罩＋暖光燈泡（光源在 update 裡跟電源面板連動）---
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.32, 8), this.stdMat(woodDark, 0.6));
    cord.position.set(-0.28, 1.96, 0.15);
    g.add(cord);
    this.pendantShadeMat = new THREE.MeshStandardMaterial({
      color: linen,
      roughness: 0.85,
      emissive: new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR),
      emissiveIntensity: 0.4,
      side: THREE.DoubleSide,
    });
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.11, 0.09, 20, 1, true), this.pendantShadeMat);
    shade.position.set(-0.28, 1.76, 0.15);
    g.add(shade);
    const bulbMat = new THREE.MeshStandardMaterial({
      color: '#fff6dd',
      emissive: new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR),
      emissiveIntensity: 1.6,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 8), bulbMat);
    bulb.position.set(-0.28, 1.72, 0.15);
    g.add(bulb);
    this.pendantLight = new THREE.PointLight(DEFAULT_CABIN_LIGHT_COLOR, 0, 2.4, 1.7);
    this.pendantLight.position.set(-0.28, 1.68, 0.15);
    g.add(this.pendantLight);

    // --- 雙層床床頭閱讀燈：左牆小燈臂＋燈罩＋暖光（下鋪枕頭上方）---
    g.add(this.box(0.12, 0.02, 0.02, this.stdMat(woodDark, 0.5, 0.3), -0.83, 1.36, 0.82));
    this.readingShadeMat = new THREE.MeshStandardMaterial({
      color: linen,
      roughness: 0.85,
      emissive: new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR),
      emissiveIntensity: 0.4,
      side: THREE.DoubleSide,
    });
    const rShade = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.065, 0.07, 16, 1, true), this.readingShadeMat);
    rShade.position.set(-0.76, 1.31, 0.82);
    g.add(rShade);
    const rBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 10, 8),
      new THREE.MeshStandardMaterial({
        color: '#fff6dd',
        emissive: new THREE.Color(DEFAULT_CABIN_LIGHT_COLOR),
        emissiveIntensity: 1.6,
      })
    );
    rBulb.position.set(-0.76, 1.27, 0.82);
    g.add(rBulb);
    this.readingLight = new THREE.PointLight(DEFAULT_CABIN_LIGHT_COLOR, 0, 1.7, 1.7);
    this.readingLight.position.set(-0.70, 1.28, 0.84);
    g.add(this.readingLight);



    // 木紋由地板／天花／櫃體／餐桌邊框承擔；浴廁隔牆不加格柵，避免條紋搶眼。

    // --- 器材歸位座（包裹定義）：床尾吉他立架＋滑門旁背包落地墊 ---
    const gs = CABIN_PACKAGE.gearSlots.guitar;
    const standMat = this.stdMat(woodDark, 0.55, 0.25);
    g.add(this.box(0.46, 0.035, 0.24, standMat, gs.x, 0.545, gs.z));
    for (const dx of [-0.16, 0.16]) {
      g.add(this.box(0.035, 0.30, 0.035, standMat, gs.x + dx, 0.70, gs.z + 0.075));
      g.add(this.box(0.035, 0.10, 0.035, standMat, gs.x + dx, 0.60, gs.z - 0.085));
    }
    g.add(this.box(0.38, 0.03, 0.03, standMat, gs.x, 0.84, gs.z + 0.075));
    const bp = CABIN_PACKAGE.gearSlots.backpack;
    g.add(this.box(0.52, 0.018, 0.42, this.stdMat(sageDeep, 0.95), bp.x, 0.535, bp.z));
    g.add(this.box(0.46, 0.006, 0.36, this.stdMat(terra, 0.95), bp.x, 0.547, bp.z));

    this.vanRoot.add(g);
  }


  /** 正副駕駛椅優化：包覆座墊／腰靠／頭枕／扶手，副駕可旋轉面向餐桌。 */
  private buildCaptainSeats(): void {
    const fabric = new THREE.MeshStandardMaterial({ color: '#7fa38a', roughness: 0.92 });
    const fabricDeep = new THREE.MeshStandardMaterial({ color: '#55755f', roughness: 0.92 });
    const cream = new THREE.MeshStandardMaterial({ color: '#d8c8a6', roughness: 0.9 });
    const metal = new THREE.MeshStandardMaterial({ color: '#aab3ba', roughness: 0.28, metalness: 0.85, envMapIntensity: 0.8 });
    const dark = new THREE.MeshStandardMaterial({ color: '#333a40', roughness: 0.55, metalness: 0.4 });
    const makeSeat = (swivel: boolean): THREE.Group => {
      const g = new THREE.Group();
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, rz = 0) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z); m.rotation.x = rx; m.rotation.z = rz;
        m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
      };
      // 底座＋旋轉盤
      add(new THREE.CylinderGeometry(0.20, 0.24, 0.07, 20), dark, 0, 0.53, 0);
      add(new THREE.CylinderGeometry(0.13, 0.16, 0.16, 16), metal, 0, 0.63, 0);
      if (swivel) add(new THREE.CylinderGeometry(0.19, 0.19, 0.035, 24), metal, 0, 0.70, 0);
      // 座墊＋兩側包覆＋縫線
      const cushion = add(new THREE.SphereGeometry(0.5, 20, 14), fabric, 0, 0.74, -0.02);
      cushion.scale.set(0.56, 0.17, 0.58);
      for (const sx of [-1, 1]) {
        const bolster = add(new THREE.SphereGeometry(0.5, 16, 12), fabricDeep, sx * 0.25, 0.80, -0.02);
        bolster.scale.set(0.16, 0.20, 0.55);
        const arm = add(new THREE.SphereGeometry(0.5, 14, 10), cream, sx * 0.33, 0.98, 0.02);
        arm.scale.set(0.11, 0.09, 0.52);
        add(new THREE.BoxGeometry(0.035, 0.20, 0.035), metal, sx * 0.33, 0.86, 0.18);
      }
      for (const dz of [-0.16, 0.02, 0.18]) {
        add(new THREE.BoxGeometry(0.42, 0.008, 0.014), cream, 0, 0.825, dz);
      }
      // 椅背＋腰靠＋頭枕（後傾一點，面朝 -Z）
      const back = add(new THREE.SphereGeometry(0.5, 20, 16), fabric, 0, 1.14, 0.27, 0.14);
      back.scale.set(0.56, 0.78, 0.20);
      const lumbar = add(new THREE.SphereGeometry(0.5, 16, 12), fabricDeep, 0, 0.98, 0.16, 0.14);
      lumbar.scale.set(0.44, 0.30, 0.16);
      for (const sx of [-1, 1]) add(new THREE.CylinderGeometry(0.014, 0.014, 0.16, 8), metal, sx * 0.09, 1.52, 0.34, 0.14);
      const head = add(new THREE.SphereGeometry(0.5, 18, 12), cream, 0, 1.64, 0.36, 0.14);
      head.scale.set(0.34, 0.24, 0.16);
      if (swivel) {
        // 旋轉釋放拉桿（座墊右側，紅色端頭一眼看懂可轉）
        add(new THREE.BoxGeometry(0.16, 0.025, 0.035), metal, 0.34, 0.68, -0.18, 0, -0.15);
        add(new THREE.SphereGeometry(0.032, 12, 8),
          new THREE.MeshStandardMaterial({ color: '#c9553e', roughness: 0.5 }), 0.43, 0.66, -0.18);
      }
      return g;
    };
    const driver = makeSeat(false);
    driver.position.set(-0.46, 0, -0.74);
    driver.name = 'DriverCaptainSeat';
    this.driverSeatGroup = driver;
    this.vanRoot.add(driver);
    this.passengerSeatGroup = makeSeat(true);
    this.passengerSeatGroup.position.set(0.46, 0, -0.74);
    this.passengerSeatGroup.name = 'PassengerSwivelSeat';
    this.vanRoot.add(this.passengerSeatGroup);
    // 餐桌椅優化：座墊滾邊＋靠背鈕扣＋桌邊木飾條
    const trim = new THREE.MeshStandardMaterial({ color: '#8a5f36', roughness: 0.65, map: woodGrainTexture() });
    const pipe = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.016, 8, 28),
      new THREE.MeshStandardMaterial({ color: '#55755f', roughness: 0.9 }));
    pipe.rotation.x = Math.PI / 2;
    pipe.scale.set(0.62, 0.72, 1);
    pipe.position.set(-0.63, 0.92, 0.12);
    this.vanRoot.add(pipe);
    for (const dz of [-0.02, 0.12, 0.26]) {
      const btn = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8),
        new THREE.MeshStandardMaterial({ color: '#55755f', roughness: 0.85 }));
      btn.position.set(-0.74, 1.15, dz);
      this.vanRoot.add(btn);
    }
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.035, 0.035), trim);
    edge.position.set(-0.28, 1.085, 0.56); edge.name='DinetteEdgeB';
    this.vanRoot.add(edge);
    const edge2 = edge.clone();
    edge2.position.z = -0.26; edge2.name='DinetteEdgeF';
    this.vanRoot.add(edge2);
  }

  /**
   * 車廂物件直接觸控命中盒（Mo 2026-12-24：電視觸控無法彈出、
   * 副駕椅無法觸控轉後）：手指直接點在電視／副駕椅／床／餐桌等
   * 物件上就要有反應，不能只靠白點瞄準＋情境鍵。命中盒比實體
   * 略大，iPad 手指點得到；不可見、不擋畫面。
   */
  private buildCabinHitBoxes(): void {
    if (this.cabinHitBoxes.length) return;
    const defs: [CabinInteractionTarget['kind'], number, number, number, number, number, number][] = [
      // kind, x, y, z, w, h, d
      ['av_system', 0.81, 1.72, 1.32, 0.22, 0.56, 0.78],
      ['passenger_seat', 0.46, 1.05, -0.74, 0.80, 1.35, 0.85],
      ['driver_seat', -0.46, 1.05, -0.74, 0.80, 1.35, 0.85],
      ['bunk_bed', -0.51, 1.05, 1.45, 0.90, 1.15, 1.55],
      ['dinette_seat', -0.62, 0.95, 0.15, 0.55, 1.0, 1.05],
      ['dinette_table', -0.28, 1.10, 0.15, 0.55, 0.30, 0.95],
      ['dinette_table', -0.28, 1.07, 0.68, 0.55, 0.95, 0.22],
      ['faucet', 0.68, 1.12, 1.13, 0.42, 0.55, 0.50],
      ['exit_door', 0.95, 1.25, 0.25, 0.25, 1.6, 0.85],
    ];
    for (const [kind, x, y, z, w, h, d] of defs) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      mesh.position.set(x, y, z);
      mesh.name = `CabinHit_${kind}`;
      this.vanRoot.add(mesh);
      this.cabinHitBoxes.push({ kind, mesh });
    }
  }

  /** 直接點按車廂物件：回傳命中的互動種類（最近者優先），沒命中回 null。 */
  public hitTestCabinObject(raycaster: THREE.Raycaster): CabinInteractionTarget['kind'] | null {
    this.buildCabinHitBoxes();
    this.vanRoot.updateMatrixWorld(true);
    const targets: { kind: CabinInteractionTarget['kind']; obj: THREE.Object3D }[] = [
      { kind: 'power_panel', obj: this.lightTouchPanelGroup },
      // 摺疊餐桌只留目前狀態的命中盒：收起時點直立桌板攤開，
      // 攤開時點桌面收起；另一狀態的盒子不擋長椅坐下。
      ...this.cabinHitBoxes
        .filter((b) => b.kind !== 'dinette_table' ||
          (this.tableFolded ? b.mesh.position.z > 0.5 : b.mesh.position.z < 0.5))
        .map((b) => ({ kind: b.kind, obj: b.mesh as THREE.Object3D })),
    ];
    let best: { kind: CabinInteractionTarget['kind']; dist: number } | null = null;
    for (const t of targets) {
      const hits = raycaster.intersectObject(t.obj, true);
      if (hits.length && hits[0].distance <= 3.4 && (!best || hits[0].distance < best.dist)) {
        best = { kind: t.kind, dist: hits[0].distance };
      }
    }
    return best?.kind ?? null;
  }

  /** 電力面板常顯（Mo 2026-12-25）：不再有關閉待機，任何呼叫都保持
   *  分析表亮著並重繪，避免舊路徑把面板打回黑屏。 */
  public setPanelDisplayOn(_on: boolean): void {
    this.panelDisplayOn = true;
    this.drawPowerPanel();
  }

  /** 摺疊餐桌組裝：桌面＋桌邊飾條進同一組，馬克杯／書／盆栽
   *  是桌面小物（收桌時先拿開隱藏，不跟著翻進人身上）。 */
  private buildFoldingTable(): void {
    this.tableGroup.name = 'FoldingDinetteTable';
    // 樞紐在桌面中心，翻轉繞桌面自身中心，不繞車廂原點甩出去
    this.tableGroup.position.set(-0.28, 1.10, 0.15);
    this.vanRoot.add(this.tableGroup);
    this.vanRoot.updateMatrixWorld(true);
    const topNames = new Set(['DinetteTableTop', 'DinetteEdgeF', 'DinetteEdgeB']);
    const itemNames = new Set(['DinetteMug1', 'DinetteMug2', 'DinetteBookL', 'DinetteBookR', 'DinettePot', 'DinettePotLeaf']);
    const tops: THREE.Object3D[] = [];
    this.vanRoot.traverse((o) => {
      if (topNames.has(o.name)) tops.push(o);
      if (itemNames.has(o.name)) this.tableTopItems.push(o);
    });
    for (const o of tops) this.tableGroup.attach(o);
    this.applyTableFold(1);
  }

  /** 碰餐桌開合：收起↔攤開，回傳是否已收起。 */
  public toggleDinetteTable(): boolean {
    this.tableFolded = !this.tableFolded;
    return this.tableFolded;
  }

  private applyTableFold(a: number): void {
    // a=0 攤開（桌面水平、中心 z=0.15）；a=1 翻收（桌板直立在
    // 長椅尾端 z=0.68、面朝走道，離坐著的人肩膀還有間距）。
    const e = a * a * (3 - 2 * a);
    this.tableGroup.position.set(-0.28, 1.10 - e * 0.03 + Math.sin(e * Math.PI) * 0.16, 0.15 + e * 0.53);
    this.tableGroup.rotation.x = -e * Math.PI / 2;
    // 桌腳伸縮：收桌時縮回底座，不留在走道絆人
    if (this.tableLegMesh) {
      this.tableLegMesh.scale.y = 1 - e * 0.88;
      this.tableLegMesh.position.y = 0.81 - e * 0.24;
    }
    const showItems = a < 0.05;
    for (const o of this.tableTopItems) o.visible = showItems;
  }

  public togglePassengerSeat(): boolean {
    this.passengerSeatFacingDinette = !this.passengerSeatFacingDinette;
    return this.passengerSeatFacingDinette;
  }

  /** 坐到餐桌旁／起身。坐下時看向餐桌，眼睛高度降到 1.28 m。 */
  public toggleDinetteSeat(): boolean {
    this.seatedAtDinette = !this.seatedAtDinette;
    if (this.seatedAtDinette) {
      this.localX = -0.42;
      this.localZ = -0.10;
      this.localYaw = -Math.PI / 2;
      this.localPitch = -0.08;
    }
    return this.seatedAtDinette;
  }

  public standUp(): void {
    this.seatedAtDinette = false;
  }

  /** 躺下／起身（下鋪）。躺下時鏡頭移到枕頭位置，第三人稱看得到人躺著。 */
  public toggleBunkLie(): boolean {
    this.lyingOnBunk = !this.lyingOnBunk;
    this.seatedAtDinette = false;
    if (this.lyingOnBunk) {
      this.localX = CABIN_PACKAGE.bunk.eye.x;
      this.localZ = CABIN_PACKAGE.bunk.eye.z;
      this.localYaw = Math.PI; // 頭朝車頭躺，視線朝腳的方向（車尾）
      this.localPitch = 0.14;
    } else {
      this.localX = 0.05;
      this.localZ = 1.35;
      this.localYaw = Math.PI * 0.75;
      this.localPitch = -0.06;
    }
    return this.lyingOnBunk;
  }

  /** 側滑門開度 0（關）～1（全開），main 用來等門開到位再進出車廂。 */
  public get slidingDoorAlpha(): number {
    return this.doorOpenAlpha;
  }

  public enterCabin(): void {
    this.seatedAtDinette = false;
    this.lyingOnBunk = false;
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
    // 1+2. 電力包裹模型：太陽能即時發電／負載明細／淨功率／預估（單一來源）
    const reading = computeCabinPower({
      solarFactor, weather, nightFactor, elapsed,
      interiorLightOn: this.power.interiorLightOn,
      interiorLightBrightness: this.power.interiorLightBrightness,
      avPowerOn: this.power.avPowerOn, faucetOn: this.power.faucetOn,
      vehicleLoadWatts: this.vehicleLoadWatts,
      shorePowerOn: this.power.shorePowerOn,
      batteryPercent: this.power.batteryPercent,
    });
    this.powerReading = reading;
    this.power.solarWatts = reading.solarWatts;
    this.power.solarStatus = reading.solarStatus;
    this.power.loadWatts = reading.loadWatts;
    const deltaPct = (reading.netWatts / 240) * dt * 0.65;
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
      const nightBoost = 1.0 + nightFactor * 0.30;
      this.cabinLight.intensity = (0.30 + b * 2.5) * nightBoost;
      this.cabinFillLight.intensity = (0.14 + b * 0.95) * nightBoost;
    } else {
      this.cabinLight.intensity = 0.22;
      this.cabinFillLight.intensity = 0.08;
    }

    // 客廳／睡覺區暖光：吊燈＋床頭閱讀燈跟著電源面板的車內照明
    // （開關、顏色、亮度）一起連動；晚上自動再亮一點，白天柔和不刺眼。
    if (this.power.interiorLightOn) {
      const nightBoost = 1.0 + nightFactor * 0.30;
      this.pendantLight.color.copy(this.tmpLightColor);
      this.readingLight.color.copy(this.tmpLightColor);
      this.pendantLight.intensity = (0.12 + b * 0.55) * nightBoost;
      this.readingLight.intensity = (0.09 + b * 0.42) * nightBoost;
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
        this.cabinLampMat.emissiveIntensity = 0.18 + b * 1.15;
      } else {
        this.cabinLampMat.emissive.set('#2a241d');
        this.cabinLampMat.emissiveIntensity = 0.1;
      }
    }

    // Subtle breathing glow on the 3D light touch panel rim
    const rimPulse = 0.72 + Math.sin(elapsed * 2.4) * 0.18;
    this.touchPanelRimMat.emissive.copy(this.tmpLightColor);
    // 面板常顯，邊框呼吸光提示右側燈光盤可觸控（Mo 2026-12-25）
    this.touchPanelRimMat.emissiveIntensity = this.power.interiorLightOn
      ? (0.45 + b * 0.85) * rimPulse
      : 0.30;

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

    // 摺疊餐桌開合動畫（碰桌子攤開／翻收，平滑翻轉不瞬移穿人）
    {
      const target = this.tableFolded ? 1 : 0;
      if (Math.abs(this.tableFoldAlpha - target) > 0.001) {
        this.tableFoldAlpha = THREE.MathUtils.clamp(
          this.tableFoldAlpha + Math.sign(target - this.tableFoldAlpha) * dt * 1.6, 0, 1);
        this.applyTableFold(this.tableFoldAlpha);
      }
    }

    // 副駕旋轉座椅平滑轉向餐桌／轉回前方
    {
      const targetYaw = this.passengerSeatFacingDinette ? 2.45 : 0;
      this.passengerSeatYaw = THREE.MathUtils.lerp(this.passengerSeatYaw, targetYaw, Math.min(1, dt * 3.2));
      this.passengerSeatGroup.rotation.y = this.passengerSeatYaw;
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

  public updateCabinWalk(dt: number, input: CabinWalkInput, camera: THREE.PerspectiveCamera, third = false): void {
    if (this.lyingOnBunk) {
      this.vanRoot.updateMatrixWorld(true);
      const eye = CABIN_PACKAGE.bunk.eye;
      const camLocal = third ? CABIN_PACKAGE.bunk.thirdCamera : eye;
      this.tmpWorldPos.set(camLocal.x, camLocal.y, camLocal.z).applyMatrix4(this.vanRoot.matrixWorld);
      camera.position.copy(this.tmpWorldPos);
      if (third) {
        this.tmpTargetPos.set(CABIN_PACKAGE.bunk.centerX, CABIN_PACKAGE.bunk.mattressY + 0.15, 1.35)
          .applyMatrix4(this.vanRoot.matrixWorld);
        camera.lookAt(this.tmpTargetPos);
      } else {
        this.tmpLookDir.set(
          -Math.sin(this.localYaw) * Math.cos(this.localPitch),
          Math.sin(this.localPitch),
          -Math.cos(this.localYaw) * Math.cos(this.localPitch)
        );
        this.tmpLookDir.applyQuaternion(this.vanRoot.quaternion);
        this.tmpTargetPos.copy(this.tmpWorldPos).addScaledVector(this.tmpLookDir, 6);
        camera.lookAt(this.tmpTargetPos);
      }
      return;
    }
    // 第三人稱（Mo 2026-12-24：視角切換很多時候沒有作用）：車廂也要
    // 真的拉到人物身後看得到人，不能跟第一人稱同一畫面。躺床第三人稱
    // 在上方分支；坐餐桌／站立走動在這裡處理，鏡頭夾在車廂內不穿牆。
    if (third && !this.lyingOnBunk) {
      const px = this.seatedAtDinette ? -0.42 : this.localX;
      const pz = this.seatedAtDinette ? -0.10 : this.localZ;
      const back = 1.55;
      // 坐餐桌第三人稱：鏡頭固定在走道側斜看兩人＋餐桌，不能
      // 用 localYaw 推到長椅背後牆裡貼著人背（Mo 截圖角度）。
      const camX = this.seatedAtDinette ? 0.62
        : THREE.MathUtils.clamp(px + Math.sin(this.localYaw) * back, -0.72, 0.72);
      const camZ = this.seatedAtDinette ? 1.18
        : THREE.MathUtils.clamp(pz + Math.cos(this.localYaw) * back, -1.18, 2.18);
      this.vanRoot.updateMatrixWorld(true);
      this.tmpWorldPos.set(camX, this.seatedAtDinette ? 1.86 : 1.98, camZ).applyMatrix4(this.vanRoot.matrixWorld);
      camera.position.copy(this.tmpWorldPos);
      this.tmpTargetPos.set(px, this.seatedAtDinette ? 1.0 : 1.25, this.seatedAtDinette ? 0.16 : pz)
        .applyMatrix4(this.vanRoot.matrixWorld);
      camera.lookAt(this.tmpTargetPos);
      // 第三人稱仍可走動（坐著推搖桿起身的規則在下方第一人稱分支，
      // 這裡先處理移動再回來畫面，避免切視角就不能走）
      if (this.seatedAtDinette) {
        if (Math.abs(input.forward) > 0.12 || Math.abs(input.right) > 0.12) this.seatedAtDinette = false;
        return;
      }
      const ws = 1.65;
      const fx = -Math.sin(this.localYaw), fz = -Math.cos(this.localYaw);
      const rx = Math.cos(this.localYaw), rz = -Math.sin(this.localYaw);
      let mx2 = fx * input.forward + rx * input.right;
      let mz2 = fz * input.forward + rz * input.right;
      const len2 = Math.hypot(mx2, mz2);
      if (len2 > 1) { mx2 /= len2; mz2 /= len2; }
      this.localX = THREE.MathUtils.clamp(this.localX + mx2 * ws * dt, -0.14, 0.36);
      this.localZ = THREE.MathUtils.clamp(this.localZ + mz2 * ws * dt, -0.22, 1.54);
      return;
    }
    // 坐到餐桌旁時：推搖桿／按方向鍵就起身；不動時留在座位，眼睛高度 1.28 m。
    if (this.seatedAtDinette) {
      if (Math.abs(input.forward) > 0.12 || Math.abs(input.right) > 0.12) {
        this.seatedAtDinette = false;
      } else {
        this.localX = -0.42;
        this.localZ = -0.10;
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
   * 觸控電視／電源面板時（Mo 2026-12-24）：站到螢幕正前方走道，
   * 第一人稱視角正對螢幕中間操作，不用自己轉頭找螢幕。
   * 躺床／坐餐桌時不搬人，只把視線轉向螢幕中間。
   */
  public focusScreen(kind: 'panel' | 'tv'): void {
    const target = kind === 'panel'
      ? { x: CABIN_PACKAGE.panel.x, y: CABIN_PACKAGE.panel.y, z: CABIN_PACKAGE.panel.z }
      : { x: 0.81, y: 1.72, z: 1.32 };
    if (!this.lyingOnBunk && !this.seatedAtDinette) {
      this.localX = 0.16;
      this.localZ = THREE.MathUtils.clamp(target.z, -0.22, 1.54);
    }
    const eyeY = this.lyingOnBunk ? CABIN_PACKAGE.bunk.eye.y : this.seatedAtDinette ? 1.28 : 1.66;
    const dx = target.x - this.localX;
    const dz = target.z - this.localZ;
    this.localYaw = Math.atan2(-dx, -dz);
    this.localPitch = Math.atan2(target.y - eyeY, Math.max(0.2, Math.hypot(dx, dz)));
  }

  /**
   * Determines which interior appliance or door the player is looking at / standing near inside the cabin.
   */
  public findCabinTarget(): CabinInteractionTarget | null {
    // 坐到餐桌旁時，白點永遠先對著「起身」，按 E 就能站起來。
    if (this.seatedAtDinette) {
      return { kind: 'dinette_seat', label: '按 E 從餐桌旁起身' };
    }
    if (this.lyingOnBunk) {
      return { kind: 'bunk_bed', label: '按 E 從雙層床起身' };
    }

    const lookX = -Math.sin(this.localYaw);
    const lookZ = -Math.cos(this.localYaw);

    const scoreSpot = (tx: number, tz: number, maxDist: number, minDot = 0.86): number => {
      const dx = tx - this.localX;
      const dz = tz - this.localZ;
      const d = Math.hypot(dx, dz);
      if (d > maxDist) return -1;
      const dot = d > 0.01 ? (dx * lookX + dz * lookZ) / d : 1;
      // 白點要真的指到設備才顯示指令（2026-12-11 Mo 回報判定太鬆）：
      // 一般設備 dot 0.86（約 31°）；但電視／電力板／副駕椅在走道
      // 側邊，站走道正看前方時 dot 只有約 0.7，0.86 永遠指不到
      // （Mo 2026-12-24 電視觸控無法彈出、副駕椅無法轉），這三個
      // 放寬到 0.5 並靠分數競爭，不被旁邊設備搶走。
      if (dot < minDot) return -1;
      return dot * 2.0 - d * 0.45;
    };

    const candidates: { score: number; target: CabinInteractionTarget }[] = [];

    // 1. 整合電源＋燈光面板（包裹定義位置）
    const sPower = scoreSpot(CABIN_PACKAGE.panel.x, CABIN_PACKAGE.panel.z, 1.9, 0.5);
    if (sPower > 0) {
      candidates.push({
        score: sPower + 0.15,
        target: {
          kind: 'power_panel',
          label: `電力分析面板（太陽能 ${this.power.solarWatts}W・淨功率 ${this.powerReading?.netWatts ?? 0}W・電池 ${Math.round(this.power.batteryPercent)}%・清水 ${Math.round(this.power.waterPercent)}%）• 按 E 點右側燈光盤調顏色亮度`,
        },
      });
    }

    // 3. AV Entertainment System (X = 0.81, Z = 1.32)
    const sAV = scoreSpot(0.81, 1.32, 2.1, 0.5);
    if (sAV > 0) {
      candidates.push({
        score: sAV + 0.2, // 電視在水龍頭上方，白點指電視不能被水龍頭搶走
        target: {
          kind: 'av_system',
          label: this.power.avPowerOn ? '按 E 開車內電視（CarPlay 音樂／收音機／導航・YouTube）' : '按 E 開啟車內電視（CarPlay・YouTube）',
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
          label: '按 E 躺上雙層床小憩（人躺下・切換至下一個天色）',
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

    // 6b. Passenger Swivel Seat (X = 0.46, Z = -0.74)：點擊轉向餐桌
    const sPass = scoreSpot(0.46, -0.74, 2.3, 0.5);
    if (sPass > 0) {
      candidates.push({
        score: sPass + 0.3,
        target: {
          kind: 'passenger_seat',
          label: this.passengerSeatFacingDinette
            ? '按 E 把副駕駛椅轉回前方'
            : '按 E 旋轉副駕駛椅，轉向面向餐桌',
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

    // 8a. 摺疊餐桌：收起時桌板直立在長椅尾端（z=0.68），碰它
    // 攤開；攤開時桌面在長椅前（z=0.15），碰它翻收。白點與
    // 手指直接點共用同一動作。
    const sTable = scoreSpot(-0.28, this.tableFolded ? 0.68 : 0.15, 1.6, 0.55);
    if (sTable > 0) {
      candidates.push({
        score: sTable + 0.22,
        target: {
          kind: 'dinette_table',
          label: this.tableFolded ? '按 E 攤開摺疊餐桌' : '按 E 翻收摺疊餐桌（收起不擋人）',
        },
      });
    }

    // 8. Dinette Seat：加長長椅（z -0.32~0.62），看過去就能坐下
    const sDinette = scoreSpot(-0.55, 0.15, 1.5);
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

  /** 整合面板繪製：左電力即時資訊、右燈光色盤（單一螢幕）。 */
  private drawPowerPanel(): void {
    const ctx = this.powerCtx;
    if (!ctx) return;
    const w = this.powerCanvas.width;
    const h = this.powerCanvas.height;
    // 常顯電力分析（Mo 2026-12-25 恢復）：左太陽能／淨功率／負載明細／
    // 電池清水／設備開關，右燈光觸控調整盤，同一面板一直亮著，
    // 不再待機黑屏、不用點了才看得到充電資訊。
    const r = this.powerReading;
    const net = r?.netWatts ?? (this.power.solarWatts - this.power.loadWatts);
    ctx.fillStyle = '#0d1620';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#3c5a6e';
    ctx.lineWidth = 5;
    ctx.strokeRect(7, 7, w - 14, h - 14);
    ctx.strokeStyle = 'rgba(120,160,190,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(492, 18); ctx.lineTo(492, h - 18); ctx.stroke();

    // 左：電力
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f4c26b';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText('☀ 太陽能電力', 28, 52);
    const charging = this.power.solarWatts > 0;
    ctx.fillStyle = charging ? '#6ef2a8' : '#8ea4ba';
    ctx.font = 'bold 52px sans-serif';
    ctx.fillText(`+${this.power.solarWatts} W`, 28, 118);
    ctx.fillStyle = charging ? '#c8f5db' : '#9eb0c4';
    ctx.font = '24px sans-serif';
    ctx.fillText(this.power.solarStatus, 252, 112);
    ctx.fillStyle = net >= 0 ? '#6ef2a8' : '#f2b880';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText(`淨功率 ${net >= 0 ? '+' : ''}${net} W`, 28, 162);
    ctx.fillStyle = '#dce8f2';
    ctx.font = '23px sans-serif';
    ctx.fillText(r?.etaLabel ?? '', 252, 160);
    // 負載明細
    ctx.font = '22px sans-serif';
    const parts = (r?.breakdown ?? []).map((b) => `${b.label} ${b.watts}W`).join('・');
    ctx.fillStyle = '#f2b880';
    ctx.fillText(`負載 -${this.power.loadWatts} W`, 28, 200);
    ctx.fillStyle = '#aebfd2';
    ctx.font = '20px sans-serif';
    ctx.fillText(parts, 28, 230);
    // 電池＋清水
    const pct = Math.round(this.power.batteryPercent);
    const waterPct = Math.round(this.power.waterPercent);
    ctx.fillStyle = '#dce8f2';
    ctx.font = 'bold 27px sans-serif';
    ctx.fillText(`電池 ${pct}%（${CABIN_PACKAGE.power.batteryKwh} kWh）・清水 ${waterPct}%`, 28, 278);
    const barX = 28, barY = 292, barW = 436, barH = 34;
    ctx.fillStyle = '#1b2b38'; ctx.fillRect(barX, barY, barW, barH);
    ctx.strokeStyle = '#5a7d96'; ctx.lineWidth = 2; ctx.strokeRect(barX, barY, barW, barH);
    ctx.fillStyle = pct > 45 ? '#52e092' : pct > 20 ? '#f4b860' : '#ef5b4c';
    ctx.fillRect(barX + 3, barY + 3, Math.max(0, (barW - 6) * pct / 100), barH - 6);
    // 清水水位條（與電池條一起常顯，Mo 2026-12-25）
    ctx.fillStyle = '#1b2b38'; ctx.fillRect(barX, 332, barW, 12);
    ctx.strokeStyle = '#5a7d96'; ctx.lineWidth = 1.5; ctx.strokeRect(barX, 332, barW, 12);
    ctx.fillStyle = '#4db8e8';
    ctx.fillRect(barX + 2, 334, Math.max(0, (barW - 4) * waterPct / 100), 8);
    // 設備開關
    const pills: [string, boolean][] = [
      ['車內燈', this.power.interiorLightOn],
      ['視聽', this.power.avPowerOn],
      ['水泵', this.power.faucetOn],
      ['市電', this.power.shorePowerOn],
    ];
    pills.forEach(([label, on], i) => {
      const px = 28 + i * 112, py = 352;
      ctx.fillStyle = on ? 'rgba(82,224,146,0.24)' : 'rgba(130,145,160,0.16)';
      ctx.fillRect(px, py, 102, 44);
      ctx.strokeStyle = on ? '#52e092' : '#506070'; ctx.lineWidth = 2;
      ctx.strokeRect(px, py, 102, 44);
      ctx.fillStyle = on ? '#b8ffd6' : '#96a8b8';
      ctx.font = 'bold 21px sans-serif';
      ctx.fillText(`${label}${on ? '開' : '關'}`, px + 12, py + 30);
    });
    ctx.fillStyle = '#8ea4ba';
    ctx.font = '20px sans-serif';
    ctx.fillText('👆 點右側燈光觸控盤調顏色與亮度', 28, 448);

    // 右：燈光觸控調整盤（與電力分析同一面板常顯，Mo 2026-12-25）
    const cx = 630, cy = 205, outerR = 92, innerR = 54;
    ctx.fillStyle = '#f4e6cf';
    ctx.font = 'bold 27px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('💡 燈光觸控盤', cx, 52);
    for (let i = 0; i < 36; i++) {
      const a0 = i / 36 * Math.PI * 2;
      const a1 = (i + 1.08) / 36 * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, a0, a1);
      ctx.arc(cx, cy, innerR, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = `hsl(${i / 36 * 360}, 88%, ${this.power.interiorLightOn ? 58 : 30}%)`;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, innerR - 8, 0, Math.PI * 2);
    ctx.fillStyle = this.power.interiorLightOn ? this.power.interiorLightColor : '#25303b';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = this.power.interiorLightOn ? 'rgba(24,18,12,0.78)' : '#8fa2b5';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText(this.power.interiorLightOn ? '☀' : '⏻', cx, cy + 11);
    const bpct = Math.round(this.power.interiorLightBrightness * 100);
    const bx = 540, by = 352, bw = 180, bh = 20;
    ctx.fillStyle = '#1b2835'; ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#536c82'; ctx.lineWidth = 2; ctx.strokeRect(bx, by, bw, bh);
    if (this.power.interiorLightOn) {
      ctx.fillStyle = this.power.interiorLightColor;
      ctx.fillRect(bx + 2, by + 2, Math.max(4, (bw - 4) * this.power.interiorLightBrightness), bh - 4);
    }
    ctx.fillStyle = this.power.interiorLightOn ? '#dce8f4' : '#7f92a6';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(this.power.interiorLightOn ? `亮度 ${bpct}%` : '燈光已關', cx, 416);
    // 觸控圖示與燈光盤放一起：一眼知道這裡可以點（Mo 2026-12-25）
    ctx.fillStyle = '#f4c26b';
    ctx.font = 'bold 23px sans-serif';
    ctx.fillText('👆 點我調燈光', cx, 452);
    ctx.textAlign = 'left';
    this.powerTex.needsUpdate = true;
  }

  private drawLightTouchPanel(): void {
    this.drawPowerPanel();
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
    ctx.fillText('📺 車內電視 • YouTube／CarPlay 娛樂', 30, 42);

    this.tvTex.needsUpdate = true;
  }
}
