import * as THREE from 'three';
import type { Obstacle, TurnSignalMode } from './types';
import { resolveObstacles } from './collision';
import { MailibaoDoll } from './mailibao';
import { getConnectorProgress, CONNECTOR_LENGTH, getMountainRoadDistance, getShoreZ, getSurfaceHeight, getTerrainNormal, WORLD_HALF } from './terrain';

export interface VehicleInput {
  throttle: number; // -1..1
  steer: number;    // -1..1 (+1 = left, -1 = right)
  handbrake: boolean;
  power?: number; // 0.2..1.0 搖桿下方半圓拉條的開車馬力上限，預設 0.7（汽車也太快，要能調慢）
  speedScale?: number; // 公路狂奔路段的極速倍率（第一階段），一般路段不傳 = 1
}

/** 駕駛座儀表板 3D 點擊回傳的動作（白點瞄準／點一下都走同一組）。 */
export type DashboardAction =
  | 'cluster'
  | 'carplay'
  | 'headlight'
  | 'signal_left'
  | 'signal_right'
  | 'signal_hazard'
  | 'handbrake'
  | 'autopilot'
  | 'mailibao';

export type CarPlayPage = 'home' | 'nav' | 'music' | 'control' | 'autopilot';

/** 前門側別：driver 駕駛座側（車身左，local -X）／ passenger 副駕側（local +X）。 */
export type FrontDoorSide = 'driver' | 'passenger';

/** 數位儀表板每幀要顯示的即時資訊（由 main.ts 餵進來，車子本身不知道時間與電量）。 */
export interface ClusterInfo {
  speedKmh: number;
  batteryPct: number;
  timeText: string;
  nightFactor: number;
  navDest: string;
  navKm: number;
  solarWatts?: number;
  loadWatts?: number;
  musicTitle?: string;
  musicPlaying?: boolean;
  /** 自動駕駛狀態文字（儀表中央＋CarPlay 小螢幕），空字串=未啟用。 */
  autopilotText?: string;
  /** 接近自動停車場閃爍提示（CarPlay 小螢幕，電源待機也顯示）。 */
  parkingAlertText?: string;
}

export class CampervanController {
  public root: THREE.Group;
  public x = -14;
  public y = 0;
  public z = -2.0;
  // Yaw = 0 faces -Z; positive yaw turns left (+X -> -Z).
  // Let's orient van facing toward the scenic golden beach & sunset (+Z / +X)!
  public yaw = -Math.PI * 0.72;
  public speed = 0; // m/s
  /** 最近一次碰撞的障礙標籤（提示用，沒撞到為 null，每幀由 update 更新）。 */
  public lastCollisionLabel: string | null = null;
  /** 累計碰撞幀數（驗證自動駕駛全程零碰撞用，測試讀差值）。 */
  public collisionFrames = 0;
  /** 公路邊界夾擠次數（main 寫入；提早斜切護欄時會累計）。 */
  public boundaryHits = 0;
  public lastCollisionAt: { x: number; z: number; label: string | null } | null = null;
  /** 車窗自動變色隱蔽（Mo）：玻璃材質清單與原始顏色/不透明度。 */
  private tintMats: { mat: THREE.MeshStandardMaterial; baseColor: THREE.Color; baseOpacity: number; maxOpacity: number }[] = [];
  public windowTintLevel = 0;
  public steerAngle = 0;
  public headLookYaw = 0;
  public headLookPitch = -0.04;
  // 第三人稱環繞視角：拖曳可 360 度繞著車子轉（yaw 不設限），pitch 控制高低。
  // 與第一人稱的 headLook 分開記，兩個視角切換時各自保留上次轉到的角度。
  public orbitYaw = 0;
  public orbitPitch = 0;
  public headlightsOn = false;
  public engineOn = false;
  /** 前擋兩個雨刷（2026-12-15 Mo）：CarPlay 車控開關，雨天刷動。 */
  public wipersOn = false;
  private wiperPivots: THREE.Group[] = [];
  private wiperPhase = 0;
  public headlightSwitchGroup = new THREE.Group();

  // --- 現代高科技儀表＋CarPlay＋方向燈／雙閃／煞車燈（2026-12-11）---
  public turnSignal: TurnSignalMode = 'off';
  public brakeTestOn = false;
  public braking = false; // 踩煞車中（煞車燈亮的即時狀態）
  public blinkOn = false; // 方向燈目前這一刻亮或暗（約 0.7 秒一個閃爍週期）
  public gear: 'P' | 'N' | 'D' | 'R' = 'N';
  public odometerKm = 12840.0; // 累計里程（從交車里程開始累加）
  public carplayPage: CarPlayPage = 'home';
  /** CarPlay 螢幕電源（2026-12-15 Mo）：平時關閉只顯示電源圖示，
   *  點電源才開啟主畫面；主畫面右上角電源圖示可關回待機。 */
  public carplayPowerOn = false;
  public carplayMusicPlaying = true;
  private blinkPhase = 0;
  private clusterMode: 'speed' | 'trip' = 'speed';
  private turnSignalLMats: THREE.MeshStandardMaterial[] = [];
  private turnSignalRMats: THREE.MeshStandardMaterial[] = [];
  private tailTurnLMats: THREE.MeshStandardMaterial[] = [];
  private tailTurnRMats: THREE.MeshStandardMaterial[] = [];
  private clusterCanvas: HTMLCanvasElement;
  private clusterCtx: CanvasRenderingContext2D | null;
  private clusterTex: THREE.CanvasTexture;
  private carplayCanvas: HTMLCanvasElement;
  private carplayCtx: CanvasRenderingContext2D | null;
  private carplayTex: THREE.CanvasTexture;
  private clusterGroup = new THREE.Group();
  private carplayGroup = new THREE.Group();
  private handbrakeGroup = new THREE.Group();
  public mailibao = new MailibaoDoll();
  public autopilotOn = false;
  private handbrakeLever = new THREE.Group();
  private handbrakeLampMat: THREE.MeshStandardMaterial | null = null;
  private lastBlinkOn = false;
  private clusterInfo: ClusterInfo = {
    speedKmh: 0,
    batteryPct: 78,
    timeText: '--:--',
    nightFactor: 0,
    navDest: '山頂露營場',
    navKm: 0,
  };
  private lastClusterDrawAt = 0;

  // --- 車頭弧線＋兩邊前門（2026-12-11 Mo 截圖紅圈）---
  // GLB 車頭原本是白色厚 A 柱斜板＋黑擋風玻璃飾條＋車頂前緣三件互不接合，
  // 看起來像損壞斷掉；前座兩側只有大玻璃、沒有門。buildFrontEnd 用程式
  // 幾何補眉板／雨刷槽弧面把車頂→擋風玻璃→車頭接成一條圓弧，A/B 柱改
  // 車身薄荷綠，兩側各加一扇鉸鏈前門（門框／窗框／把手／玻璃）。
  private frontDoorPivots: Record<FrontDoorSide, THREE.Group | null> = { driver: null, passenger: null };
  private frontDoorAlpha: Record<FrontDoorSide, number> = { driver: 0, passenger: 0 };
  private frontDoorTarget: Record<FrontDoorSide, number> = { driver: 0, passenger: 0 };

  private steeringWheel: THREE.Object3D | null = null;
  private wheels: THREE.Object3D[] = [];
  private frontWheels: THREE.Object3D[] = [];
  private headlightMats: THREE.MeshStandardMaterial[] = [];
  private taillightMats: THREE.MeshStandardMaterial[] = [];
  private wheelSpin = 0;

  private headlightL: THREE.SpotLight;
  private headlightR: THREE.SpotLight;
  private headlightFill: THREE.PointLight;
  private dashGlow: THREE.PointLight;
  private interiorDashIntensity = 0.4;

  // Dashboard 3D headlight switch components
  private switchRimMat: THREE.MeshStandardMaterial;
  private switchCapMesh: THREE.Mesh;
  private switchCanvas: HTMLCanvasElement;
  private switchCtx: CanvasRenderingContext2D | null;
  private switchTex: THREE.CanvasTexture;

  private tmpNormal = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpUp = new THREE.Vector3(0, 1, 0);
  private tmpYawQuat = new THREE.Quaternion();
  private tmpSlopeQuat = new THREE.Quaternion();

  constructor(scene: THREE.Scene, vanModel: THREE.Group) {
    this.root = new THREE.Group();
    this.root.add(vanModel);

    // Mo 2026-12-22：白霧／曝光把薄荷綠洗成白色。GLB 原色 #8fc7ae
    // 本身偏淡，車身改飽和薄荷綠、深色飾條同步加深，車頂同色不留白帽；
    // 保險色同色低強度，夜間可讀但不再形成白膜。
    {
      const paint: Record<string, string> = {
        VanSagePaint: '#7cc4a2',
        VanSageDark: '#579b7c',
        VanRoofCapWhite: '#7cc4a2',
      };
      const seen = new Set<THREE.Material>();
      vanModel.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m || seen.has(m) || !(m.name in paint)) continue;
          seen.add(m);
          const sm = m as THREE.MeshStandardMaterial;
          sm.color.set(paint[m.name]);
          sm.emissive.set(paint[m.name]);
          sm.emissiveMap = null;
          sm.emissiveIntensity = 0.035;
          sm.roughness = Math.min(sm.roughness, 0.34);
          sm.metalness = Math.min(sm.metalness, 0.08);
          sm.needsUpdate = true;
        }
      });
    }

    // 車頭弧線＋前門要用的 GLB 原材質（直接沿用，顏色跟車身完全一致）
    let sageMat: THREE.Material | null = null;
    let glassMat: THREE.Material | null = null;
    let chromeMat: THREE.Material | null = null;
    const pillarMeshes: THREE.Mesh[] = [];
    const sillMeshes: THREE.Mesh[] = [];
    let frontNoseMesh: THREE.Mesh | null = null;
    let beltlineMesh: THREE.Mesh | null = null;

    // Find articulated SteeringWheel, Wheels, Headlights & Taillights exported from Blender
    vanModel.traverse((obj) => {
      if (obj.name === 'FrontNose' && (obj as THREE.Mesh).isMesh) {
        sageMat = (obj as THREE.Mesh).material as THREE.Material;
        frontNoseMesh = obj as THREE.Mesh;
      } else if (obj.name === 'FrontChromeBeltline' && (obj as THREE.Mesh).isMesh) {
        beltlineMesh = obj as THREE.Mesh;
      } else if (obj.name === 'GlassWindshield' && (obj as THREE.Mesh).isMesh) {
        glassMat = (obj as THREE.Mesh).material as THREE.Material;
      } else if (obj.name === 'DoorHandleL' && (obj as THREE.Mesh).isMesh) {
        chromeMat = (obj as THREE.Mesh).material as THREE.Material;
        obj.visible = false; // 舊的單邊把手由兩扇前門自己的把手取代
      } else if (
        (obj.name === 'PillarAL' || obj.name === 'PillarAR' || obj.name === 'PillarBL' || obj.name === 'PillarBR' ||
          obj.name === 'PillarCL' || obj.name === 'PillarCR' ||
          obj.name === 'RearUpperL' || obj.name === 'RearUpperR' || obj.name === 'RoofMain') &&
        (obj as THREE.Mesh).isMesh
      ) {
        pillarMeshes.push(obj as THREE.Mesh);
      } else if (
        obj.name === 'Dashboard' ||
        obj.name === 'DashTrim' ||
        obj.name === 'GaugePod' ||
        obj.name === 'SpeedoDial' ||
        obj.name === 'FuelDial' ||
        obj.name === 'RearGlassTrim' ||
        obj.name === 'GlassRear'
      ) {
        // GLB 原儀表台整片凸向駕駛、飾條橫切 CarPlay 螢幕，原錶盤又穿出
        // 數位儀表成兩塊白（Mo 2026-12-18 截圖）；後窗黑框也非車體一體。
        // 全部拿掉，改由 buildDashboard 的嵌入式儀表台與 buildFrontEnd 的
        // 整合式後窗玻璃重建。
        obj.visible = false;
      } else if (obj.name === 'GlassSideL' || obj.name === 'GlassSideR_FrontFit' || obj.name === 'GlassSideR_RearFit') {
        // 整片側玻璃拿掉，改由 buildFrontEnd 分段重建（前門玻璃／後側窗），
        // 前門打開時窗洞才是真的空的，不會留一片玻璃擋著。
        obj.visible = false;
      } else if (
        obj.name === 'MirrorArmL' ||
        obj.name === 'MirrorArmR' ||
        obj.name === 'MirrorHeadL' ||
        obj.name === 'MirrorHeadR' ||
        obj.name === 'VentDivL' ||
        obj.name === 'VentDivR' ||
        obj.name === 'SideTrimLT' ||
        obj.name === 'SideTrimLB'
      ) {
        // 後視鏡改裝在前門上跟著門開（buildFrontEnd 重建）；三角窗隔條與
        // 左側玻璃飾條會橫跨新門洞，拿掉，右側本來就沒有這兩條飾條。
        obj.visible = false;
      } else if (obj.name === 'SteeringWheel') {
        this.steeringWheel = obj;
        // GLB 方向盤傾角符號跟轉向柱相反：盤面 rotation.x=+28°（上緣朝
        // 駕駛倒、盤面朝下平躺，Mo 2026-12-12 紅圈），轉向柱軸卻是
        // -30°（朝駕駛臉部抬起），差了約 58°。改成立起來的汽車方向盤：
        // rotation.x=-0.46（-26°，上緣朝儀表板、下緣朝駕駛，盤面法線
        // 朝上後方對著駕駛臉／胸口），第一人稱看過去是完整圓盤面對自己。
        // 中心由 GLB 的 (-0.44,1.28,-1.21) 降到 y=1.14、z=-1.19。
        // 上一版 y=1.22 時盤圈上緣正好壓在時速數字下半（截圖實測
        // y=1.18 仍遮住）；降到 1.14 後上緣 y≈1.33，時速數字完整
        // 露在盤圈上方。右緣 x=-0.23 只碰開關列最左緣，不擋車燈格
        // 文字；下緣 y≈0.95 在座椅前方，不穿駕駛座，整盤在擋風
        // 玻璃內側。
        obj.position.set(-0.44, 1.14, -1.19);
        // 回正基準角歸零；輻條式樣在下方逐支重排，不再整盤轉 30°。
        obj.rotation.set(-0.46, 0, 0);
        // GLB 三支輻條本身也有錯：SteeringSpoke_120／_240 的旋轉符號
        // 跟它們的位置相反，輻條變成不經過輪轂的弦（Mo 2026-12-12
        // 黃圈：一支左上、一支右下斜、一支下方水平，歪扭不對稱），
        // 而且長度 0.17 只到半徑 0.18，離盤圈內緣 0.191 還懸空一截。
        // 逐支重排成一般汽車三輻式樣：左右水平對稱＋一支朝下，上方
        // 完全敞開露出儀表中央。每支中心放在半徑 0.096、長度拉到
        // 約 0.20，內端埋進輪轂中心、外端埋進盤圈內緣，不懸空、
        // 不穿出盤圈外緣（0.208），三支粗細一致。
        const spokeAngles: Record<string, number> = {
          SteeringSpoke_0: Math.PI, // 左
          SteeringSpoke_120: 0, // 右
          SteeringSpoke_240: -Math.PI / 2, // 下
        };
        for (const child of obj.children) {
          if (child.name === 'SteeringHub') {
            // 輪轂在盤面正中心，縮到八成（半徑約 0.044），不遮時速。
            child.position.set(0, 0, 0);
            child.scale.set(0.8, 0.8, 1);
          } else if (child.name in spokeAngles) {
            const angle = spokeAngles[child.name];
            child.position.set(Math.cos(angle) * 0.096, Math.sin(angle) * 0.096, 0);
            // 輻條幾何長軸是 local Y，轉到指向 angle 方向。
            child.rotation.set(0, 0, angle - Math.PI / 2);
            child.scale.set(1, 1.18, 1);
          }
        }
      } else if (obj.name === 'SteeringColumn') {
        // 轉向柱軸線對準新盤面法線（同為 rotation.x=-0.46），柱心放在
        // 輪轂中心沿軸線往儀表板退 0.23（柱長 0.48，近端埋進輪轂、
        // 遠端進儀表板盒體），柱子不歪斜穿出盤面。
        obj.position.set(-0.44, 1.038, -1.396);
        obj.rotation.set(-0.46, 0, 0);
      } else if (obj.name === 'WheelFL' || obj.name === 'WheelFR') {
        // 前輪同時有轉向（rotation.y）與滾動（rotation.x）。Euler 順序
        // 必須是 YXZ：先繞垂直軸轉向，再繞轉向後的輪軸滾動。
        // 預設 XYZ 會先轉向再繞車身 X 軸滾，輪軸隨滾動角進動傾倒，
        // 轉向時輪子歪七八扭（Mo 2026-12-12 回報）。
        obj.rotation.order = 'YXZ';
        this.wheels.push(obj);
        this.frontWheels.push(obj);
      } else if (obj.name === 'WheelRL' || obj.name === 'WheelRR') {
        this.wheels.push(obj);
      } else if ((obj.name === 'RockerSillL' || obj.name === 'RockerSillR') && (obj as THREE.Mesh).isMesh) {
        // GLB 門檻橫桿整條穿過前後輪後方：行駛轉向時輪胎讓開，
        // 露出的橫桿段看起來會跟著前進後退變長（Mo 2026-12-12 紅圈）。
        // 藏起整條，改在下方重建分段門檻，只留在輪拱之間的車身段，
        // 不穿過輪子、長度固定。
        sillMeshes.push(obj as THREE.Mesh);
        obj.visible = false;
      } else if ((obj.name === 'HeadlightL' || obj.name === 'HeadlightR') && (obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mesh.material = mat;
        this.headlightMats.push(mat);
      } else if ((obj.name === 'TaillightL' || obj.name === 'TaillightR') && (obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mesh.material = mat;
        this.taillightMats.push(mat);
      } else if ((obj.name === 'TurnSignalL' || obj.name === 'TurnSignalR') && (obj as THREE.Mesh).isMesh) {
        // 車頭方向燈（GLB 本來就有）：複製材質才能單獨控制閃爍發光
        const mesh = obj as THREE.Mesh;
        const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mesh.material = mat;
        if (obj.name === 'TurnSignalL') this.turnSignalLMats.push(mat);
        else this.turnSignalRMats.push(mat);
      } else if ((obj.name === 'TailTurnL' || obj.name === 'TailTurnR') && (obj as THREE.Mesh).isMesh) {
        // 車尾方向燈（GLB 本來就有）：複製材質才能單獨控制閃爍發光
        const mesh = obj as THREE.Mesh;
        const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mesh.material = mat;
        if (obj.name === 'TailTurnL') this.tailTurnLMats.push(mat);
        else this.tailTurnRMats.push(mat);
      }
    });

    // 輪子是獨立 3D 物件（WheelFL/FR/RL/RR 節點，樞軸在輪軸中心），
    // 滾動（rotation.x）與前輪轉向（rotation.y）只作用在輪子自己身上。
    // 但 GLB 的胎／圈／蓋全是旋轉對稱的平滑圓盤，轉了也看不出來，
    // Mo 以為輪子沒在轉（2026-12-12）。在每個輪子物件上加跟著轉的
    // 可見零件：五顆輪圈螺栓、氣嘴、胎壁標記點，前進往前滾、
    // 後退往後滾都看得出來。橫桿（門檻）不掛在輪子上、不跟著轉。
    {
      const boltMat = new THREE.MeshStandardMaterial({ color: '#2b2f33', roughness: 0.38, metalness: 0.65 });
      const valveMat = new THREE.MeshStandardMaterial({ color: '#1c1e20', roughness: 0.6, metalness: 0.3 });
      const markMat = new THREE.MeshStandardMaterial({ color: '#f3e9d2', roughness: 0.55, metalness: 0.05 });
      const boltGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.022, 6);
      boltGeo.rotateZ(Math.PI / 2); // 軸向改沿 X（輪軸方向）
      const valveGeo = new THREE.CylinderGeometry(0.010, 0.012, 0.04, 8);
      valveGeo.rotateZ(Math.PI / 2);
      const markGeo = new THREE.SphereGeometry(0.021, 10, 8);
      for (const wheel of this.wheels) {
        const s = wheel.name.endsWith('L') ? -1 : 1;
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + Math.PI / 2;
          const bolt = new THREE.Mesh(boltGeo, boltMat);
          bolt.name = 'WheelLugBolt';
          bolt.position.set(s * 0.166, Math.cos(a) * 0.088, Math.sin(a) * 0.088);
          wheel.add(bolt);
        }
        const valve = new THREE.Mesh(valveGeo, valveMat);
        valve.name = 'WheelValveStem';
        valve.position.set(s * 0.118, 0.198, 0);
        wheel.add(valve);
        const mark = new THREE.Mesh(markGeo, markMat);
        mark.name = 'WheelTireMark';
        mark.scale.x = 0.45;
        mark.position.set(s * 0.118, -0.30, 0);
        wheel.add(mark);
      }
    }

    // 分段門檻橫桿（固定在車身，不穿過輪子）：只留輪拱前／兩輪之間／
    // 後輪後三段，沿用 GLB 門檻材質與尺寸（x ±0.95、y 0.46、高 0.09），
    // 長度固定，不隨行駛或轉向露出變長。
    for (const sill of sillMeshes) {
      const s = sill.name.endsWith('L') ? -1 : 1;
      const segments: Array<[number, number]> = [
        [-2.03, -1.97],
        [-0.99, 0.89],
        [1.87, 2.07],
      ];
      for (const [z0, z1] of segments) {
        const seg = new THREE.Mesh(
          new THREE.BoxGeometry(0.1, 0.09, z1 - z0),
          sill.material as THREE.Material
        );
        seg.name = s < 0 ? 'RockerSillSegL' : 'RockerSillSegR';
        seg.position.set(s * 0.95, 0.46, (z0 + z1) / 2);
        this.root.add(seg);
      }
    }

    // Headlights (mounted at front of van, pointing along local -Z to illuminate road & beach ahead)
    this.headlightL = new THREE.SpotLight('#fff1cc', 0, 56, Math.PI * 0.27, 0.52, 1.3);
    this.headlightL.position.set(-0.68, 0.96, -2.46);
    this.headlightL.target.position.set(-0.85, 0.15, -18);
    this.root.add(this.headlightL, this.headlightL.target);

    this.headlightR = new THREE.SpotLight('#fff1cc', 0, 56, Math.PI * 0.27, 0.52, 1.3);
    this.headlightR.position.set(0.68, 0.96, -2.46);
    this.headlightR.target.position.set(0.85, 0.15, -18);
    this.root.add(this.headlightR, this.headlightR.target);

    // Near-field front bumper fill so sand/road directly ahead of the windshield glows warmly
    this.headlightFill = new THREE.PointLight('#fff0c8', 0, 15, 1.5);
    this.headlightFill.position.set(0, 0.85, -3.5);
    this.root.add(this.headlightFill);

    // Subtle warm interior cockpit lamp so dashboard & steering wheel read nicely at night
    this.dashGlow = new THREE.PointLight('#ffbe78', 0.4, 3.2, 1.8);
    this.dashGlow.position.set(0, 1.75, -0.65);
    this.root.add(this.dashGlow);

    // Tactile 3D Dashboard Headlight Switch Pod right next to the driver's GaugePod
    this.headlightSwitchGroup.name = 'DashboardHeadlightSwitch';
    this.headlightSwitchGroup.position.set(-0.08, 1.385, -1.42);
    this.headlightSwitchGroup.rotation.set(-0.22, -0.26, 0);

    const podHousingMat = new THREE.MeshStandardMaterial({
      color: '#1b2026',
      roughness: 0.42,
      metalness: 0.55,
    });
    const podHousing = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.088, 0.036), podHousingMat);
    podHousing.name = 'HeadlightSwitchHousing';
    this.headlightSwitchGroup.add(podHousing);

    this.switchRimMat = new THREE.MeshStandardMaterial({
      color: '#2c3640',
      emissive: new THREE.Color('#3c4e60'),
      emissiveIntensity: 0.35,
      roughness: 0.28,
      metalness: 0.45,
    });
    const podRim = new THREE.Mesh(new THREE.BoxGeometry(0.106, 0.076, 0.008), this.switchRimMat);
    podRim.position.set(0, 0, 0.017);
    podRim.name = 'HeadlightSwitchRim';
    this.headlightSwitchGroup.add(podRim);

    const capMat = new THREE.MeshStandardMaterial({
      color: '#252c34',
      roughness: 0.34,
      metalness: 0.4,
    });
    this.switchCapMesh = new THREE.Mesh(new THREE.BoxGeometry(0.094, 0.066, 0.012), capMat);
    this.switchCapMesh.position.set(0, 0, 0.022);
    this.switchCapMesh.name = 'HeadlightSwitchCap';
    this.headlightSwitchGroup.add(this.switchCapMesh);

    this.switchCanvas = document.createElement('canvas');
    this.switchCanvas.width = 256;
    this.switchCanvas.height = 180;
    this.switchCtx = this.switchCanvas.getContext('2d');
    this.switchTex = new THREE.CanvasTexture(this.switchCanvas);
    this.switchTex.colorSpace = THREE.SRGBColorSpace;

    const facePlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.09, 0.062),
      new THREE.MeshBasicMaterial({ map: this.switchTex })
    );
    facePlane.position.set(0, 0, 0.0066);
    facePlane.name = 'HeadlightSwitchFace';
    this.switchCapMesh.add(facePlane);

    // 舊的小車燈開關不再上車：車燈已整合到駕駛座面板觸控開關列，避免兩排重複。
    this.drawHeadlightSwitch();
    this.applyHeadlightVisuals(0);

    // 現代高科技儀表板、CarPlay 中控螢幕、方向燈／雙閃／煞車測試按鈕列
    this.buildDashboard();

    // 車頭弧線流線化＋兩邊前門（A/B 柱改車身色，眉板／雨刷槽弧面接合）
    if (sageMat && glassMat && chromeMat) {
      for (const p of pillarMeshes) p.material = sageMat;
      this.buildFrontEnd(sageMat, glassMat, chromeMat, frontNoseMesh, beltlineMesh);
    }

    this.y = getSurfaceHeight(this.x, this.z);
    this.syncTransform(1.0);
    scene.add(this.root);
  }

  public setHeadlightsOn(on: boolean): boolean {
    this.headlightsOn = on;
    this.switchCapMesh.position.z = on ? 0.020 : 0.023;
    this.drawHeadlightSwitch();
    return this.headlightsOn;
  }

  public toggleHeadlights(): boolean {
    return this.setHeadlightsOn(!this.headlightsOn);
  }

  public setWipersOn(on: boolean): boolean {
    this.wipersOn = on;
    if (!on) this.wiperPhase = 0;
    return this.wipersOn;
  }

  public toggleWipers(): boolean {
    return this.setWipersOn(!this.wipersOn);
  }

  public hitTestHeadlightSwitch(_raycaster: THREE.Raycaster): boolean {
    // 車燈開關已整合到面板觸控列（hitTestDashboard 的 headlight），舊小開關不再命中。
    return false;
  }

  private drawHeadlightSwitch(): void {
    const ctx = this.switchCtx;
    if (!ctx) return;
    const w = this.switchCanvas.width;
    const h = this.switchCanvas.height;
    const on = this.headlightsOn;

    // Dark automotive switch face
    ctx.fillStyle = on ? '#10241d' : '#141a21';
    ctx.fillRect(0, 0, w, h);

    // Border glow
    ctx.strokeStyle = on ? '#5ef2a8' : '#4a5c6e';
    ctx.lineWidth = 6;
    ctx.strokeRect(7, 7, w - 14, h - 14);

    // Top-right indicator LED dot
    ctx.beginPath();
    ctx.arc(w - 28, 28, 9, 0, Math.PI * 2);
    ctx.fillStyle = on ? '#68ffb4' : '#3a4654';
    ctx.fill();
    if (on) {
      ctx.strokeStyle = '#d8ffec';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Classic automotive headlight beam icon (left side)
    const ix = 92;
    const iy = 66;
    const iconColor = on ? '#7effbe' : '#8ea0b2';
    ctx.strokeStyle = iconColor;
    ctx.fillStyle = iconColor;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';

    // D-shaped lamp housing
    ctx.beginPath();
    ctx.arc(ix + 10, iy, 24, -Math.PI * 0.5, Math.PI * 0.5, false);
    ctx.closePath();
    if (on) {
      ctx.fillStyle = 'rgba(126, 255, 190, 0.28)';
      ctx.fill();
    }
    ctx.stroke();

    // 3 slanted low-beam rays pointing left
    for (let r = -1; r <= 1; r++) {
      const ry = iy + r * 14;
      ctx.beginPath();
      ctx.moveTo(ix - 2, ry);
      ctx.lineTo(ix - 30, ry + 7);
      ctx.stroke();
    }

    // Key hint on right of icon
    ctx.fillStyle = on ? '#b8f7d6' : '#7b8fa3';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('[ L ]', 186, 74);

    // Bottom label: 車燈 + status
    ctx.fillStyle = on ? '#f5fff8' : '#c8d4e0';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('車燈', 26, 146);

    // Status pill
    const pillX = 118;
    const pillY = 114;
    const pillW = 112;
    const pillH = 44;
    ctx.fillStyle = on ? '#22a367' : '#28333f';
    ctx.fillRect(pillX, pillY, pillW, pillH);
    ctx.strokeStyle = on ? '#8cffc8' : '#55677a';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(pillX, pillY, pillW, pillH);

    ctx.fillStyle = on ? '#ffffff' : '#9fb0c2';
    ctx.font = 'bold 25px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(on ? '開啟' : '關閉', pillX + pillW * 0.5, pillY + 31);
    ctx.textAlign = 'left';

    this.switchTex.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // 車頭弧線＋兩邊前門（2026-12-11 Mo 截圖紅圈）
  // 斷開原因（GLB 實測座標）：A 柱是白色厚斜板（x ±0.79..0.99、y 1.31..2.17、
  // z -2.01..-1.54），擋風玻璃上下有黑飾條，車頂前緣 z=-1.74 跟玻璃上緣
  // z=-1.66..-1.73 對不齊，車頭面板頂 y=1.355 跟玻璃下緣之間也沒有接合面，
  // 三件東西顏色又不同（白／黑／薄荷綠），看起來像損壞斷掉。
  // 修法：A/B 柱改車身薄荷綠（constructor 已換材質），再用程式弧面補兩條
  // 接合帶——眉板（玻璃上緣→車頂前緣）與雨刷槽（車頭面板→玻璃下緣），
  // A 柱外緣加圓角管，車頂→擋風玻璃→車頭連成一條圓弧。車頂整體顏色不動。
  // 前門：鉸鏈在 z=-1.34（三角窗後緣／VentDiv 位置），門寬 0.84 到 z=-0.50
  // （B 柱前），下緣繞前輪拱弧線；門板貼在車身外 2.4cm，開門露出深色門洞
  // 與座椅邊（車身下殼是整片的，門洞用深色面板＋奶油座椅邊表現）。
  // ---------------------------------------------------------------------------
  /** 車窗變色隱蔽：level 0=透明原樣，1=深色隱蔽（外面看不進、裡面看得出）。 */
  public registerTintMaterial(mat: THREE.MeshStandardMaterial, maxOpacity = 0.94): void {
    mat.transparent = true;
    mat.side = THREE.DoubleSide;
    this.tintMats.push({ mat, baseColor: mat.color.clone(), baseOpacity: mat.opacity, maxOpacity });
  }

  public setWindowTint(level: number): void {
    this.windowTintLevel = Math.max(0, Math.min(1, level));
    const dark = new THREE.Color('#0d1620');
    for (const t of this.tintMats) {
      t.mat.transparent = true;
      t.mat.opacity = t.baseOpacity + (t.maxOpacity - t.baseOpacity) * this.windowTintLevel;
      t.mat.color.copy(t.baseColor).lerp(dark, this.windowTintLevel * 0.92);
      t.mat.needsUpdate = true;
    }
  }

  private buildFrontEnd(sageMat: THREE.Material, glassMat: THREE.Material, chromeMat: THREE.Material, frontNoseMesh: THREE.Mesh | null, beltlineMesh: THREE.Mesh | null): void {
    const sageDouble = (sageMat as THREE.MeshStandardMaterial).clone();
    sageDouble.side = THREE.DoubleSide;
    const glassDouble = (glassMat as THREE.MeshStandardMaterial).clone();
    glassDouble.side = THREE.DoubleSide;
    // 變色隱蔽：擋風玻璃與右後窗共用原材質（上限較透，駕駛看得出去），
    // 前門玻璃＋左後窗用雙面複製品（可深色隱蔽，外面看不進來）。
    const gm = glassMat as THREE.MeshStandardMaterial;
    this.tintMats = [
      { mat: gm, baseColor: gm.color.clone(), baseOpacity: gm.opacity, maxOpacity: 0.58 },
      { mat: glassDouble, baseColor: glassDouble.color.clone(), baseOpacity: glassDouble.opacity, maxOpacity: 0.94 },
    ];

    // --- 整合式後窗（2026-12-18 Mo 截圖）---
    // GLB 後窗是黑框＋平板玻璃，跟車體不一體，已拿掉。重建車身色一體
    // 窗框（外緣接後柱／車頂／下車身）＋圓角玻璃，玻璃專用材質註冊進
    // 自動變色隱蔽系統，跟側窗一起深色隱蔽。
    {
      const rearGlassMat = (glassMat as THREE.MeshStandardMaterial).clone();
      rearGlassMat.side = THREE.DoubleSide;
      rearGlassMat.transparent = true;
      rearGlassMat.roughness = 0.08;
      rearGlassMat.metalness = 0.1;
      this.tintMats.push({
        mat: rearGlassMat,
        baseColor: rearGlassMat.color.clone(),
        baseOpacity: rearGlassMat.opacity,
        maxOpacity: 0.94,
      });
      const roundedPath = (w: number, h: number, r: number): THREE.Path => {
        const p = new THREE.Path();
        const x = -w / 2, y = -h / 2;
        p.moveTo(x + r, y);
        p.lineTo(x + w - r, y);
        p.quadraticCurveTo(x + w, y, x + w, y + r);
        p.lineTo(x + w, y + h - r);
        p.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        p.lineTo(x + r, y + h);
        p.quadraticCurveTo(x, y + h, x, y + h - r);
        p.lineTo(x, y + r);
        p.quadraticCurveTo(x, y, x + r, y);
        return p;
      };
      // 窗框外緣填滿兩後柱之間、與車尾面齊平（z=2.41），玻璃內嵌在
      // 窗框後方，不再懸空內縮留一圈空洞（Mo 2026-12-18 截圖）。
      const surroundShape = new THREE.Shape(roundedPath(1.76, 0.88, 0.18).getPoints(24));
      surroundShape.holes.push(roundedPath(1.44, 0.68, 0.14));
      const surround = new THREE.Mesh(
        new THREE.ExtrudeGeometry(surroundShape, {
          depth: 0.05, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 24,
        }),
        sageDouble
      );
      surround.name = 'RearWindowSurround';
      surround.position.set(0, 1.72, 2.355);
      this.root.add(surround);
      const glassShape = new THREE.Shape(roundedPath(1.46, 0.70, 0.15).getPoints(24));
      const rearGlass = new THREE.Mesh(
        new THREE.ExtrudeGeometry(glassShape, {
          depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 24,
        }),
        rearGlassMat
      );
      rearGlass.name = 'RearWindowGlass';
      rearGlass.position.set(0, 1.72, 2.372);
      this.root.add(rearGlass);
      // 後轉角柱：把側窗後緣、後窗框與車頂／下車身包成一體圓角，
      // 不留白柱與空縫（Mo 截圖紅圈的厚白柱）。
      for (const s of [-1, 1]) {
        const corner = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.92, 14), sageDouble);
        corner.name = s < 0 ? 'RearCornerPostL' : 'RearCornerPostR';
        corner.position.set(s * 0.925, 1.72, 2.315);
        corner.scale.z = 1.25;
        this.root.add(corner);
        const cornerCap = new THREE.Mesh(new THREE.SphereGeometry(0.088, 14, 10), sageDouble);
        cornerCap.name = s < 0 ? 'RearCornerCapL' : 'RearCornerCapR';
        cornerCap.position.set(s * 0.925, 2.165, 2.315);
        cornerCap.scale.set(1, 0.55, 1.25);
        this.root.add(cornerCap);
      }
    }
    const darkMat = new THREE.MeshStandardMaterial({ color: '#241c14', roughness: 0.9, metalness: 0.05 });
    const creamMat = new THREE.MeshStandardMaterial({ color: '#c9b89c', roughness: 0.8, metalness: 0.02 });

    // 弧面帶：profile 是 (z,y) 剖面點列，沿車寬 x 拉出，中央微隆（crown）、
    // 兩端微降（edgeDrop）包向 A 柱，法線自動計算，雙面材質。
    const ribbon = (
      name: string,
      profile: [number, number][],
      halfWidth: number,
      crown: number,
      edgeDrop: number,
      mat: THREE.Material
    ): THREE.Mesh => {
      const segX = 28;
      const pos: number[] = [];
      const idx: number[] = [];
      for (let j = 0; j < profile.length; j++) {
        const [pz, py] = profile[j];
        for (let i = 0; i <= segX; i++) {
          const x = -halfWidth + (2 * halfWidth * i) / segX;
          const t = x / halfWidth;
          const y = py + crown * (1 - t * t) - edgeDrop * Math.pow(Math.abs(t), 4);
          pos.push(x, y, pz);
        }
      }
      for (let j = 0; j < profile.length - 1; j++) {
        for (let i = 0; i < segX; i++) {
          const a = j * (segX + 1) + i;
          const b = a + 1;
          const c = a + segX + 1;
          const d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = name;
      return mesh;
    };

    // 眉板：擋風玻璃上緣弧到車頂前緣，蓋住黑上飾條與車頂前緣的落差
    this.root.add(
      ribbon(
        'FrontBrowArc',
        [
          [-1.83, 1.92],
          [-1.79, 2.03],
          [-1.725, 2.115],
          [-1.63, 2.185],
          [-1.50, 2.255],
          [-1.32, 2.305],
        ],
        0.99,
        0.035,
        0.075,
        sageDouble
      )
    );
    // 雨刷槽：車頭面板頂弧到擋風玻璃下緣，蓋住黑下飾條
    this.root.add(
      ribbon(
        'FrontCowlArc',
        [
          [-2.36, 1.225],
          [-2.24, 1.295],
          [-2.12, 1.34],
          [-2.03, 1.375],
          [-1.975, 1.44],
          [-1.95, 1.53],
        ],
        0.985,
        0.02,
        0.05,
        sageDouble
      )
    );

    // 前擋兩個雨刷（2026-12-15 Mo：記得給車子加上兩個雨刷；
    // 同日晚間影片修正：太長且方向不對）。真車同向式（tandem）：
    // 兩支停放時都平貼玻璃下緣、刷臂同朝副駕側（+X），開啟後
    // 同方向一起往駕駛側掃弧再回來，不是左右鏡像對刷。
    // 長度縮到掃弧全程都留在擋風玻璃內（玻璃半寬約 0.95、
    // 下緣 y≈1.44、上緣 y≈1.95）：刷尖距軸心 0.55，停放時
    // 右刷尖 x=0.73，掃到頂 y≈1.96，不超出玻璃。
    {
      const armMat = new THREE.MeshStandardMaterial({ color: '#20262c', roughness: 0.55, metalness: 0.45 });
      const bladeMat = new THREE.MeshStandardMaterial({ color: '#14181d', roughness: 0.9, metalness: 0.05 });
      for (const px of [-0.55, 0.18]) {
        const pivot = new THREE.Group();
        pivot.name = px < 0 ? 'WiperL' : 'WiperR';
        pivot.position.set(px, 1.47, -2.0);
        pivot.rotation.x = -0.32; // 貼合擋風玻璃斜度
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.05, 12), armMat);
        hub.rotation.x = Math.PI / 2;
        pivot.add(hub);
        // 刷臂＋刷片：停放時同朝 +X 水平平放，刷片沿刷臂方向
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.022, 0.018), armMat);
        arm.position.set(0.17, 0.01, -0.035);
        pivot.add(arm);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.045, 0.028), bladeMat);
        blade.position.set(0.34, 0.03, -0.045);
        pivot.add(blade);
        pivot.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
        this.root.add(pivot);
        this.wiperPivots.push(pivot);
      }
    }

    // A 柱外緣圓角管：把 A 柱跟眉板／雨刷槽的轉角收圓
    for (const s of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.955, 1.32, -2.0),
        new THREE.Vector3(s * 0.97, 1.62, -1.87),
        new THREE.Vector3(s * 0.97, 1.94, -1.73),
        new THREE.Vector3(s * 0.95, 2.15, -1.62),
      ]);
      const fillet = new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.048, 10), sageDouble);
      fillet.name = s < 0 ? 'PillarAFilletL' : 'PillarAFilletR';
      this.root.add(fillet);
    }

    // --- 側窗鑲嵌車體（2026-12-18 Mo 截圖：玻璃沒鑲在車體、車體破碎空洞）---
    // 左右後側窗重建為車身色窗框＋內嵌玻璃：上框接車頂邊梁、下框接腰線、
    // 前後框接 B/C 柱與後轉角柱，玻璃退在框後 3cm，整圈鑲嵌不懸空。
    const sideWindow = (s: number, z0: number, z1: number, name: string): void => {
      const g = new THREE.Group();
      g.name = name;
      const frameX = s * 0.982;
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.70, z1 - z0), glassDouble);
      glass.name = `${name}Glass`;
      glass.position.set(s * 0.958, 1.73, (z0 + z1) / 2);
      g.add(glass);
      const rail = (y: number, h: number, n: string): void => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.055, h, z1 - z0 + 0.10), sageDouble);
        m.name = n;
        m.position.set(frameX, y, (z0 + z1) / 2);
        g.add(m);
      };
      rail(2.115, 0.09, `${name}FrameTop`); // 上框：玻璃上緣→車頂
      rail(1.345, 0.09, `${name}FrameBottom`); // 下框：玻璃下緣→腰線車身
      for (const [z, n] of [[z0, 'Front'], [z1, 'Rear']] as const) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.86, 0.085), sageDouble);
        post.name = `${name}Frame${n}`;
        post.position.set(frameX, 1.73, z);
        g.add(post);
      }
      // 窗框內圈橡膠封條（深薄荷細邊，玻璃鑲嵌感）
      const sealMat = new THREE.MeshStandardMaterial({ color: '#33544a', roughness: 0.85, metalness: 0.02 });
      for (const y of [2.075, 1.385]) {
        const seal = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.022, z1 - z0), sealMat);
        seal.name = `${name}Seal`;
        seal.position.set(s * 0.972, y, (z0 + z1) / 2);
        g.add(seal);
      }
      this.root.add(g);
    };
    // 左側：B 柱後到後轉角柱，C 柱位置分兩扇
    sideWindow(-1, -0.40, 0.80, 'RearSideWindowL1');
    sideWindow(-1, 0.92, 2.16, 'RearSideWindowL2');
    // 右側：側滑門後方一扇（滑門本身已有窗框）
    sideWindow(1, 0.92, 2.16, 'RearSideWindowR');
    // 車頂邊梁：左右縱梁把 A/B/C 柱頂、側窗上框與車頂接成一體，
    // 玻璃上方不再透空（右側滑門上方同樣有邊梁，滑門在梁下開啟）。
    for (const s of [-1, 1]) {
      const roofRail = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.10, 3.95), sageDouble);
      roofRail.name = s < 0 ? 'RoofSideRailL' : 'RoofSideRailR';
      roofRail.position.set(s * 0.968, 2.145, 0.32);
      this.root.add(roofRail);
    }

    // --- 兩扇前門（2026-12-12 重新造型）---
    // Mo 標註黃線輪廓：前緣沿 A 柱斜度、上緣貼車頂弧線、下緣繞前輪拱、
    // 後緣垂直，整扇門跟車頭弧線一體。鉸鏈軸在 z=-1.94（A 柱下端前方），
    // u = 距鉸鏈軸的後向距離（z = u - 1.94），v = 高度。門皮是貼合車身
    // 弧面的薄皮（外凸約 1.4cm、上緣收向車頂、下緣收向裙邊），關門時
    // 只看得到一圈細門縫，不再是貼上去的方盒子。窗框細、玻璃前緣斜的
    // 梯形窗，後視鏡裝在門上跟著門開。
    type Pt = [number, number];
    const quadPts = (p0: Pt, pc: Pt, p1: Pt, n: number): Pt[] => {
      const pts: Pt[] = [];
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const a = (1 - t) * (1 - t);
        const b = 2 * (1 - t) * t;
        const c = t * t;
        pts.push([a * p0[0] + b * pc[0] + c * p1[0], a * p0[1] + b * pc[1] + c * p1[1]]);
      }
      return pts;
    };
    // 門外輪廓（順時針：上緣→後緣→下緣繞輪拱→前緣沿 A 柱斜上）
    const outline: Pt[] = [[0.34, 2.065]];
    outline.push(...quadPts([0.34, 2.065], [0.88, 2.088], [1.395, 2.065], 14)); // 上緣貼車頂弧
    outline.push(...quadPts([1.395, 2.065], [1.44, 2.06], [1.44, 1.97], 4)); // 後上圓角
    outline.push([1.44, 0.66]); // 後緣垂直（B 柱前）
    outline.push(...quadPts([1.44, 0.66], [1.44, 0.56], [1.34, 0.56], 4)); // 後下圓角
    outline.push([1.03, 0.56]); // 下緣
    for (let i = 1; i <= 16; i++) {
      // 下緣繞前輪拱：圓心 (0.46, 0.40) r=0.52， arch trim 外側留門縫
      const ang = THREE.MathUtils.degToRad(16 + (144 - 16) * (i / 16));
      outline.push([0.46 + 0.52 * Math.cos(ang), 0.4 + 0.52 * Math.sin(ang)]);
    }
    outline.push(...quadPts([0.039, 0.706], [0.015, 1.02], [0.045, 1.34], 8)); // 前緣下段
    outline.push(...quadPts([0.045, 1.34], [0.155, 1.72], [0.34, 2.065], 12)); // 前緣沿 A 柱斜上
    // 窗洞輪廓（細窗框，玻璃前緣跟著斜）
    const windowHole: Pt[] = [[0.425, 2.018]];
    windowHole.push(...quadPts([0.425, 2.018], [0.9, 2.032], [1.345, 2.018], 12));
    windowHole.push(...quadPts([1.345, 2.018], [1.392, 2.012], [1.392, 1.95], 3));
    windowHole.push([1.392, 1.405]);
    windowHole.push([0.175, 1.405]);
    windowHole.push(...quadPts([0.175, 1.405], [0.265, 1.72], [0.425, 2.018], 10));

    const inPoly = (poly: Pt[], u: number, v: number): boolean => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    };
    const sstep = (a: number, b: number, x: number): number => {
      const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
      return t * t * (3 - 2 * t);
    };
    // 門皮外表面 x（pivot local，向外為正；pivot 在車身表面 x=±1.0）
    const skinX = (u: number, v: number): number =>
      0.0145 -
      0.026 * sstep(1.72, 2.07, v) - // 上緣收向車頂（tumblehome）
      0.016 * sstep(0.78, 0.56, v) - // 下緣收向裙邊
      0.02 * sstep(0.24, 0.02, u) * (1 - sstep(1.34, 1.72, v)) + // 前下角包向車頭
      0.004 * Math.sin(Math.PI * THREE.MathUtils.clamp(u / 1.44, 0, 1)); // 微隆弧面

    // 車身殼開真門洞（2026-12-12 Mo 指定拿掉黑片）：FrontNose 是整片殼，
    // 以前門後用深色面板假裝門洞，開門像一片黑擋住。現在直接把門輪廓
    // 內的殼三角面切掉（兩側、窗下段），開門真的通透看得到座椅與車內；
    // 腰線鍍鉻條同樣切掉門段，不會橫跨門口。切口內縮一點留門框邊，
    // 邊緣由細門縫管線蓋住。殼材質改雙面，從門洞看進去內壁是車身色。
    // 注意：殼的三角面很大（腰線條一條長 4.28m），直接用中心點判定會把
    // 門後緣到側滑門之間的車身整片切出破洞（Mo 2026-12-12 截圖）。
    // 所以切之前先把門區附近的三角面沿最長邊遞迴細分到邊長 <3.5cm，
    // 切口才貼合門輪廓，門外車身完整保留。
    const cutDoorOpening = (mesh: THREE.Mesh | null): void => {
      if (!mesh) return;
      const geo = mesh.geometry as THREE.BufferGeometry;
      const posAttr = geo.getAttribute('position');
      const index = geo.getIndex();
      if (!posAttr || !index) return;
      const attrNames = Object.keys(geo.attributes);
      type Vert = number[][];
      const readVert = (vi: number): Vert =>
        attrNames.map((name) => {
          const attr = geo.getAttribute(name);
          const vals: number[] = [];
          for (let k = 0; k < attr.itemSize; k++) vals.push(attr.getComponent(vi, k));
          return vals;
        });
      const midVert = (a: Vert, b: Vert): Vert =>
        a.map((vals, ai) => vals.map((v, k) => (v + b[ai][k]) / 2));
      const posOf = (v: Vert): number[] => v[attrNames.indexOf('position')];
      const inCutZone = (tri: Vert[]): boolean => {
        const ps = tri.map(posOf);
        const xs = ps.map((p) => p[0]);
        const ys = ps.map((p) => p[1]);
        const zs = ps.map((p) => p[2]);
        return (
          Math.max(...xs.map(Math.abs)) > 0.7 &&
          Math.min(...ys) < 1.45 &&
          Math.max(...zs) > -2.15 &&
          Math.min(...zs) < -0.28
        );
      };
      const edgeLen = (a: Vert, b: Vert): number => {
        const pa = posOf(a);
        const pb = posOf(b);
        return Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
      };
      const outTris: Vert[][] = [];
      const subdivide = (tri: Vert[], depth: number): void => {
        const lens = [edgeLen(tri[0], tri[1]), edgeLen(tri[1], tri[2]), edgeLen(tri[2], tri[0])];
        const longest = Math.max(...lens);
        if (depth >= 10 || longest < 0.035 || !inCutZone(tri)) {
          outTris.push(tri);
          return;
        }
        const e = lens.indexOf(longest);
        const a = tri[e];
        const b = tri[(e + 1) % 3];
        const c = tri[(e + 2) % 3];
        const m = midVert(a, b);
        subdivide([a, m, c], depth + 1);
        subdivide([m, b, c], depth + 1);
      };
      for (let i = 0; i < index.count; i += 3) {
        subdivide(
          [readVert(index.getX(i)), readVert(index.getX(i + 1)), readVert(index.getX(i + 2))],
          0
        );
      }
      const outAttrs: Record<string, number[]> = {};
      for (const name of attrNames) outAttrs[name] = [];
      const keep: number[] = [];
      let vertCount = 0;
      for (const tri of outTris) {
        const ps = tri.map(posOf);
        const cx = (ps[0][0] + ps[1][0] + ps[2][0]) / 3;
        const cy = (ps[0][1] + ps[1][1] + ps[2][1]) / 3;
        const cz = (ps[0][2] + ps[1][2] + ps[2][2]) / 3;
        const u = cz + 1.94;
        // 往門中心內縮 2cm 再判定，切口比門輪廓小一圈留門框邊
        const iu = u + Math.sign(0.72 - u) * Math.min(0.02, Math.abs(0.72 - u));
        const iv = cy + Math.sign(1.0 - cy) * Math.min(0.02, Math.abs(1.0 - cy));
        const inDoor = Math.abs(cx) > 0.8 && cy < 1.42 && inPoly(outline, iu, iv);
        if (inDoor) continue;
        for (const vert of tri) {
          vert.forEach((vals, ai) => outAttrs[attrNames[ai]].push(...vals));
          keep.push(vertCount++);
        }
      }
      for (const name of attrNames) {
        const itemSize = geo.getAttribute(name).itemSize;
        geo.setAttribute(name, new THREE.Float32BufferAttribute(outAttrs[name], itemSize));
      }
      geo.setIndex(keep);
    };
    cutDoorOpening(frontNoseMesh);
    cutDoorOpening(beltlineMesh);
    if (frontNoseMesh) {
      const noseMat = (frontNoseMesh.material as THREE.MeshStandardMaterial).clone();
      noseMat.side = THREE.DoubleSide;
      frontNoseMesh.material = noseMat;
    }

    // 門皮網格：細格裁切出輪廓與窗洞，x 依弧面函數，法線平滑
    const buildSkin = (xOff: number, vMax: number, vMin: number): THREE.BufferGeometry => {
      const step = 0.01;
      const u0 = 0;
      const u1 = 1.45;
      const vv0 = 0.54;
      const vv1 = 2.09;
      const nu = Math.round((u1 - u0) / step);
      const nv = Math.round((vv1 - vv0) / step);
      const vertIndex = new Map<string, number>();
      const pos: number[] = [];
      const idx: number[] = [];
      const vert = (i: number, j: number): number => {
        const key = `${i},${j}`;
        let id = vertIndex.get(key);
        if (id === undefined) {
          const u = u0 + i * step;
          const v = vv0 + j * step;
          id = pos.length / 3;
          pos.push(skinX(u, v) + xOff, v, u);
          vertIndex.set(key, id);
        }
        return id;
      };
      for (let i = 0; i < nu; i++) {
        for (let j = 0; j < nv; j++) {
          const uc = u0 + (i + 0.5) * step;
          const vc = vv0 + (j + 0.5) * step;
          if (vc < vMin || vc > vMax) continue;
          if (!inPoly(outline, uc, vc) || inPoly(windowHole, uc, vc)) continue;
          const a = vert(i, j);
          const b = vert(i + 1, j);
          const c = vert(i + 1, j + 1);
          const d = vert(i, j + 1);
          idx.push(a, b, c, a, c, d);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      return geo;
    };

    // 門縫用深薄荷影色（不是黑色）：關門時只是細細一圈陰影線，
    // 整扇門跟車身一體，不留黑條（2026-12-12 Mo 指定一體成型）。
    const seamMat = new THREE.MeshStandardMaterial({ color: '#33544a', roughness: 0.85, metalness: 0.02 });
    const mirrorMat = new THREE.MeshStandardMaterial({ color: '#1c1c1e', roughness: 0.45, metalness: 0.3 });
    const creamDouble = creamMat.clone();
    creamDouble.side = THREE.DoubleSide;
    const mirrorGlassMat = new THREE.MeshStandardMaterial({
      color: '#b8ccd4',
      roughness: 0.08,
      metalness: 0.9,
    });

    const buildDoor = (side: FrontDoorSide): void => {
      const s = side === 'driver' ? -1 : 1;
      // 門洞是車身殼切出的真開口（見 cutDoorOpening），不再放深色面板擋住；
      // 只留踏板，開門通透看得到座椅與車內。踏板在門下後段、輪拱後方，
      // 不延伸到前輪上方（Mo 2026-12-12 截圖：舊踏板跟輪子重疊）。
      const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.44), darkMat);
      stepMesh.name = 'FrontDoorStep';
      stepMesh.position.set(s * 1.01, 0.5, -0.72);
      this.root.add(stepMesh);
      // B 柱面板（固定）：門後緣（z=-0.50）到側滑門／後側窗之間補回
      // 薄荷綠車身面，跟車身一體弧面。原本這段上半只有 B 柱柱體、
      // 下半殼被切門洞誤切，兩邊都留一道破洞縫隙看進車內
      // （Mo 2026-12-12 截圖黃圈）。面板外表面貼車身側面、上緣收向
      // 車頂，關門時是完整 B 柱，開門時是門洞後框，不留黑條。
      {
        const z0 = -0.508;
        const z1 = -0.385;
        const y0 = 0.47;
        const y1 = 2.115;
        const nz = 6;
        const ny = 24;
        const pos: number[] = [];
        const idx: number[] = [];
        for (let j = 0; j <= ny; j++) {
          const y = y0 + ((y1 - y0) * j) / ny;
          for (let i = 0; i <= nz; i++) {
            const z = z0 + ((z1 - z0) * i) / nz;
            const x =
              0.997 -
              0.028 * sstep(1.34, 2.08, y) + // 上段收向車頂，跟 B 柱／玻璃面齊
              0.004 * Math.sin(Math.PI * (i / nz)); // 微隆弧面，跟車身一體
            pos.push(s * x, y, z);
          }
        }
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < nz; i++) {
            const a = j * (nz + 1) + i;
            const b = a + 1;
            const c = a + nz + 1;
            const d = c + 1;
            if (s > 0) idx.push(a, b, c, b, d, c);
            else idx.push(a, c, b, b, c, d);
          }
        }
        const panelGeo = new THREE.BufferGeometry();
        panelGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        panelGeo.setIndex(idx);
        panelGeo.computeVertexNormals();
        const panel = new THREE.Mesh(panelGeo, sageDouble);
        panel.name = side === 'driver' ? 'FrontDoorBPillarL' : 'FrontDoorBPillarR';
        this.root.add(panel);
      }
      // 門上方車頂邊梁（固定）：補門上緣到車頂之間的縫，開門時不透空
      const header = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.085, 1.22), sageDouble);
      header.name = side === 'driver' ? 'FrontDoorHeaderL' : 'FrontDoorHeaderR';
      header.position.set(s * 0.982, 2.095, -1.06);
      this.root.add(header);
      // 細門縫（固定在車身）：沿門輪廓一圈深色細線，關門時是門縫、
      // 開門時是門洞邊框
      const seamPts = outline.map(
        ([u, v]) => new THREE.Vector3(s * (1.0 + skinX(u, v) - 0.005), v, u - 1.94)
      );
      const seam = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seamPts, true), 220, 0.0038, 6),
        seamMat
      );
      seam.name = side === 'driver' ? 'FrontDoorSeamL' : 'FrontDoorSeamR';
      this.root.add(seam);

      // 鉸鏈群組：軸在門前緣（z=-1.94，車身表面），子件以副駕慣例建
      // （x 向外為正、u 向後），駕駛側 scale.x=-1 鏡射。注意鏡射會翻轉
      // 旋轉方向，開門角度必須依側別反號（見 updateFrontDoors），
      // 否則駕駛門會往車廂裡面開（Mo 2026-12-12 回報）。
      const pivot = new THREE.Group();
      pivot.name = side === 'driver' ? 'FrontDoorDriver' : 'FrontDoorPassenger';
      pivot.position.set(s * 1.0, 0, -1.94);
      pivot.scale.x = s;

      const skin = new THREE.Mesh(buildSkin(0, 2.09, 0.54), sageDouble);
      skin.name = 'FrontDoorSkin';
      pivot.add(skin);
      // 門內側：下半奶油飾板、上半窗框內面薄荷綠
      const innerTrim = new THREE.Mesh(buildSkin(-0.038, 1.405, 0.54), creamDouble);
      innerTrim.name = 'FrontDoorInnerTrim';
      pivot.add(innerTrim);
      const innerFrame = new THREE.Mesh(buildSkin(-0.038, 2.09, 1.4), sageDouble);
      innerFrame.name = 'FrontDoorInnerFrame';
      pivot.add(innerFrame);
      // 門緣厚度：沿輪廓把外皮收到內皮，開門時門邊有實體感
      const rimPos: number[] = [];
      const rimIdx: number[] = [];
      outline.forEach(([u, v], i) => {
        rimPos.push(skinX(u, v), v, u, skinX(u, v) - 0.038, v, u);
        const a = i * 2;
        const b = ((i + 1) % outline.length) * 2;
        rimIdx.push(a, b, b + 1, a, b + 1, a + 1);
      });
      const rimGeo = new THREE.BufferGeometry();
      rimGeo.setAttribute('position', new THREE.Float32BufferAttribute(rimPos, 3));
      rimGeo.setIndex(rimIdx);
      rimGeo.computeVertexNormals();
      const rim = new THREE.Mesh(rimGeo, sageDouble);
      rim.name = 'FrontDoorRim';
      pivot.add(rim);
      // 窗洞橡膠邊條
      const winPts = windowHole.map(([u, v]) => new THREE.Vector3(skinX(u, v) - 0.012, v, u));
      const winSeal = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(winPts, true), 160, 0.0055, 6),
        seamMat
      );
      winSeal.name = 'FrontDoorWindowSeal';
      pivot.add(winSeal);
      // 門玻璃（前緣斜的梯形，內縮在窗框後）
      const glassShape = new THREE.Shape(
        windowHole.map(([u, v]) => new THREE.Vector2(u + (u < 0.8 ? -0.02 : 0.02), v + (v > 1.7 ? 0.02 : -0.02)))
      );
      const glassGeo = new THREE.ShapeGeometry(glassShape, 4);
      glassGeo.rotateY(-Math.PI / 2);
      const doorGlass = new THREE.Mesh(glassGeo, glassDouble);
      doorGlass.name = 'FrontDoorGlass';
      doorGlass.position.set(-0.016, 0, 0);
      pivot.add(doorGlass);
      // 三角窗隔條（跟著門走，復古 vent wing 分隔）
      const divider = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.6, 0.016), sageDouble);
      divider.name = 'FrontDoorVentDivider';
      divider.position.set(-0.006, 1.71, 0.62);
      pivot.add(divider);

      // 腰線鍍鉻條（跟車身腰線同高接續）＋門把手
      const beltPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 20; i++) {
        const u = 0.09 + (1.42 - 0.09) * (i / 20);
        beltPts.push(new THREE.Vector3(skinX(u, 1.295) + 0.002, 1.295, u));
      }
      const belt = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(beltPts), 40, 0.0085, 8),
        chromeMat
      );
      belt.name = 'FrontDoorBeltChrome';
      pivot.add(belt);
      const handleBase = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.045, 0.19), chromeMat);
      handleBase.name = 'FrontDoorHandleBase';
      handleBase.position.set(skinX(1.24, 1.17) + 0.004, 1.17, 1.24);
      pivot.add(handleBase);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.034, 0.155), chromeMat);
      handle.name = 'FrontDoorHandle';
      handle.position.set(skinX(1.24, 1.17) + 0.016, 1.175, 1.24);
      pivot.add(handle);
      // 鉸鏈小件（開門時看得到門是鉸鏈打開，不是滑動）
      for (const hy of [0.88, 1.26]) {
        const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.07, 0.05), chromeMat);
        hinge.name = 'FrontDoorHinge';
        hinge.position.set(-0.01, hy, 0.035);
        pivot.add(hinge);
      }
      // 後視鏡裝在門前上角，跟著門開
      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.0, 1.4, 0.3),
        new THREE.Vector3(0.085, 1.45, 0.325),
        new THREE.Vector3(0.15, 1.53, 0.345),
      ]);
      const arm = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 12, 0.016, 8), mirrorMat);
      arm.name = 'FrontDoorMirrorArm';
      pivot.add(arm);
      const mirrorHead = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.17, 0.108), mirrorMat);
      mirrorHead.name = 'FrontDoorMirrorHead';
      mirrorHead.position.set(0.168, 1.59, 0.35);
      pivot.add(mirrorHead);
      const mirrorFace = new THREE.Mesh(new THREE.PlaneGeometry(0.042, 0.15), mirrorGlassMat);
      mirrorFace.name = 'FrontDoorMirrorFace';
      mirrorFace.rotation.y = Math.PI / 2;
      mirrorFace.position.set(0.168, 1.59, 0.405);
      pivot.add(mirrorFace);

      this.root.add(pivot);
      this.frontDoorPivots[side] = pivot;
    };
    buildDoor('driver');
    buildDoor('passenger');
  }

  /** 開／關前門（動畫在 update 裡平滑跑，alpha 0 關、1 全開）。 */
  public setFrontDoorOpen(side: FrontDoorSide, open: boolean): void {
    this.frontDoorTarget[side] = open ? 1 : 0;
  }

  public frontDoorOpenAlpha(side: FrontDoorSide): number {
    return this.frontDoorAlpha[side];
  }

  /** 立刻關上兩扇前門（回主選單等重置時用，不留半開的門）。 */
  public closeFrontDoorsInstant(): void {
    for (const side of ['driver', 'passenger'] as FrontDoorSide[]) {
      this.frontDoorAlpha[side] = 0;
      this.frontDoorTarget[side] = 0;
      const pivot = this.frontDoorPivots[side];
      if (pivot) pivot.rotation.y = 0;
    }
  }

  private updateFrontDoors(dt: number): void {
    for (const side of ['driver', 'passenger'] as FrontDoorSide[]) {
      const target = this.frontDoorTarget[side];
      const alpha = this.frontDoorAlpha[side];
      if (alpha === target) continue;
      const next = THREE.MathUtils.clamp(alpha + Math.sign(target - alpha) * dt * 1.45, 0, 1);
      this.frontDoorAlpha[side] = next;
      const pivot = this.frontDoorPivots[side];
      if (pivot) {
        const eased = next * next * (3 - 2 * next); // smoothstep，開門有緩入緩出
        // 約 72 度鉸鏈向外打開。駕駛側 pivot 有 scale.x=-1 鏡射，
        // 鏡射下同號 rotation.y 會讓門後緣往 +x（車廂內）轉，
        // 所以駕駛門角度反號，兩邊才都是向外開。
        pivot.rotation.y = (side === 'driver' ? -1 : 1) * eased * 1.26;
      }
    }
  }

  /** 前門外站立點（下車後站的位置／靠近判定用）。 */
  public getFrontDoorExitPosition(side: FrontDoorSide): THREE.Vector3 {
    const s = side === 'driver' ? -1 : 1;
    const local = new THREE.Vector3(s * 1.8, 0, -0.92); // 自車前門外，不站到停放車旁（Mo 2026-12-25）
    this.root.updateMatrixWorld(true);
    local.applyMatrix4(this.root.matrixWorld);
    local.y = getSurfaceHeight(local.x, local.z, this.y);
    return local;
  }

  /** 前門白點瞄準點（門板中央）。 */
  public getFrontDoorAimPosition(side: FrontDoorSide): THREE.Vector3 {
    const s = side === 'driver' ? -1 : 1;
    const local = new THREE.Vector3(s * 1.05, 1.25, -1.15);
    this.root.updateMatrixWorld(true);
    return local.applyMatrix4(this.root.matrixWorld);
  }

  public distanceToFrontDoor(side: FrontDoorSide, px: number, pz: number): number {
    const door = this.getFrontDoorExitPosition(side);
    return Math.hypot(px - door.x, pz - door.z);
  }

  /** 玩家在車身哪一側（van-local x）：負值駕駛側、正值副駕側，瞄準前門時
   *  只給同一側的門，避免白點隔著車身瞄到對側門。 */
  public localSideX(px: number, pz: number): number {
    this.root.updateMatrixWorld(true);
    const local = this.root.worldToLocal(new THREE.Vector3(px, this.y, pz));
    return local.x;
  }

  // ---------------------------------------------------------------------------
  // 現代高科技儀表＋CarPlay 中控（2026-12-11，2026-12-18 嵌入式重建）
  // 位置都以駕駛座第一人稱為準：駕駛眼睛在 (-0.44, 1.69, -0.72) 朝 -Z 看，
  // 儀表與 CarPlay 同平面嵌入儀表台正面面板，不擋擋風玻璃視線、
  // 不擋方向盤、不擋走道與車門。
  // ---------------------------------------------------------------------------
  private buildDashboard(): void {
    const bezelMat = new THREE.MeshStandardMaterial({ color: '#0d1117', roughness: 0.3, metalness: 0.6 });

    // --- 0. 嵌入式流線儀表台（2026-12-18 Mo 截圖）---
    // GLB 原儀表台整片凸向駕駛、飾條橫切螢幕、原錶盤穿出成白塊，已在
    // constructor 全部拿掉。重建一整座與車體接合的儀表台：上蓋板由擋風
    // 玻璃下緣平順接到正面面板，數位儀表與 CarPlay 同平面嵌入面板
    // （由下而上傾斜迎向眼睛），下護板退入腳部空間，兩側頰板接 A 柱，
    // 中央扶手台連到手煞車。沒有任何一塊凸出來切過螢幕。
    const panelMat = new THREE.MeshStandardMaterial({ color: '#26333f', roughness: 0.3, metalness: 0.45 });
    const topPadMat = new THREE.MeshStandardMaterial({ color: '#8f7f63', roughness: 0.62, metalness: 0.05 });
    const creamMat = new THREE.MeshStandardMaterial({ color: '#c9b48f', roughness: 0.7, metalness: 0.03 });
    const sageTrimMat = new THREE.MeshStandardMaterial({ color: '#8fc7b4', roughness: 0.38, metalness: 0.2 });
    const ventMat = new THREE.MeshStandardMaterial({ color: '#0d1117', roughness: 0.5, metalness: 0.3 });
    const roundedRect = (w: number, h: number, r: number): THREE.Shape => {
      const s = new THREE.Shape();
      const x = -w / 2, y = -h / 2;
      s.moveTo(x + r, y);
      s.lineTo(x + w - r, y);
      s.quadraticCurveTo(x + w, y, x + w, y + r);
      s.lineTo(x + w, y + h - r);
      s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      s.lineTo(x + r, y + h);
      s.quadraticCurveTo(x, y + h, x, y + h - r);
      s.lineTo(x, y + r);
      s.quadraticCurveTo(x, y, x + r, y);
      return s;
    };
    const slab = (
      name: string, w: number, h: number, r: number, depth: number, mat: THREE.Material
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(
        new THREE.ExtrudeGeometry(roundedRect(w, h, r), {
          depth, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 10,
        }),
        mat
      );
      mesh.name = name;
      return mesh;
    };

    // 正面面板：儀表與 CarPlay 都掛在這個傾斜平面上嵌入
    const dashGroup = new THREE.Group();
    dashGroup.name = 'IntegratedDashboard';
    dashGroup.position.set(0, 1.235, -1.465);
    dashGroup.rotation.x = -0.28;
    const fascia = slab('DashboardFasciaPanel', 1.74, 0.46, 0.07, 0.055, panelMat);
    fascia.position.z = -0.061;
    dashGroup.add(fascia);
    // 下緣奶油色飾帶＋薄荷氛圍光條（在螢幕下方，不切過螢幕）
    const lowerBand = slab('DashboardLowerBand', 1.66, 0.11, 0.045, 0.014, creamMat);
    lowerBand.position.set(0, -0.178, -0.004);
    dashGroup.add(lowerBand);
    const ambientStrip = new THREE.Mesh(
      new THREE.BoxGeometry(1.58, 0.008, 0.005),
      new THREE.MeshStandardMaterial({ color: '#0b2e2a', emissive: new THREE.Color('#2ee6c8'), emissiveIntensity: 1.5, roughness: 0.3 })
    );
    ambientStrip.position.set(0, -0.118, 0.006);
    ambientStrip.name = 'DashboardAmbientStrip';
    dashGroup.add(ambientStrip);
    // 冷氣出風口（左右各一，細長流線型，不是實體按鈕）
    for (const [vx, vw, vname] of [[-0.74, 0.15, 'DashVentL'], [0.69, 0.30, 'DashVentR']] as const) {
      const vent = slab(vname, vw, 0.042, 0.02, 0.01, ventMat);
      vent.position.set(vx, 0.085, 0.0);
      dashGroup.add(vent);
      for (let i = -1; i <= 1; i++) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(vw - 0.03, 0.005, 0.004), sageTrimMat);
        fin.position.set(vx, 0.085 + i * 0.014, 0.014);
        fin.name = `${vname}Fin`;
        dashGroup.add(fin);
      }
    }
    // 副駕安全氣囊蓋縫（面板一體，只留細縫輪廓）
    const airbag = slab('PassengerAirbagCover', 0.32, 0.13, 0.035, 0.006, new THREE.MeshStandardMaterial({ color: '#2d3d4b', roughness: 0.34, metalness: 0.42 }));
    airbag.position.set(0.69, -0.035, -0.002);
    dashGroup.add(airbag);
    // 手套箱（下飾帶右段，細把手槽）
    const glove = slab('GloveBox', 0.52, 0.095, 0.03, 0.01, new THREE.MeshStandardMaterial({ color: '#cdbb9c', roughness: 0.66, metalness: 0.03 }));
    glove.position.set(0.52, -0.178, 0.008);
    dashGroup.add(glove);
    const gloveSlot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.006), ventMat);
    gloveSlot.position.set(0.52, -0.145, 0.022);
    gloveSlot.name = 'GloveBoxSlot';
    dashGroup.add(gloveSlot);
    this.root.add(dashGroup);

    // 上蓋板：擋風玻璃下緣平順接到面板上緣，頂面微斜、無凸出唇邊
    {
      const profile = new THREE.Shape();
      profile.moveTo(0.23, -0.03);
      profile.quadraticCurveTo(0.24, 0.0, 0.19, 0.002);
      profile.lineTo(-0.17, 0.028);
      profile.quadraticCurveTo(-0.215, 0.03, -0.21, -0.01);
      profile.lineTo(-0.17, -0.055);
      profile.lineTo(0.18, -0.06);
      profile.quadraticCurveTo(0.23, -0.06, 0.23, -0.03);
      const topPad = new THREE.Mesh(
        new THREE.ExtrudeGeometry(profile, { depth: 1.72, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 10 }),
        topPadMat
      );
      topPad.name = 'DashboardTopPad';
      topPad.rotation.y = Math.PI / 2;
      topPad.position.set(-0.86, 1.442, -1.72);
      this.root.add(topPad);
      // 除霧出風口（貼在上蓋板靠擋風玻璃處）
      for (const sx of [-0.45, 0.45]) {
        const slot = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.006, 0.04), ventMat);
        slot.position.set(sx, 1.426, -1.875);
        slot.rotation.x = -0.08;
        slot.name = 'DefrosterSlot';
        this.root.add(slot);
      }
    }
    // 兩側頰板：面板兩端接回 A 柱／車門，不留懸空邊
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.5, 0.5), sageTrimMat);
      cheek.position.set(side * 0.885, 1.22, -1.66);
      cheek.rotation.x = -0.1;
      cheek.name = side < 0 ? 'DashboardCheekL' : 'DashboardCheekR';
      this.root.add(cheek);
    }
    // 下護板：退入腳部空間，上緣接面板下緣
    const kneePanel = slab('DashboardKneePanel', 1.68, 0.36, 0.06, 0.04, creamMat);
    kneePanel.position.set(0, 0.85, -1.51);
    kneePanel.rotation.x = 0.24;
    this.root.add(kneePanel);
    // 中央扶手台與方向機柱護罩已拿掉（Mo 2026-12-18 截圖紅圈兩塊：
    // 方向盤後方凸出方塊、扶手棕色塊；原方向盤本身是好的，恢復原樣，
    // 只留 GLB 細轉向柱連到儀表台）。

    // --- 1. 數位儀表：嵌入面板左段，與面板同平面 ---
    this.clusterGroup.name = 'DigitalCluster';
    this.clusterGroup.position.set(-0.42, 0.08, 0.004);
    const clusterRecess = new THREE.Mesh(new THREE.BoxGeometry(0.405, 0.215, 0.008), ventMat);
    clusterRecess.position.z = -0.004;
    clusterRecess.name = 'ClusterRecess';
    this.clusterGroup.add(clusterRecess);
    const clusterBezel = new THREE.Mesh(new THREE.BoxGeometry(0.385, 0.195, 0.02), bezelMat);
    clusterBezel.name = 'ClusterBezel';
    this.clusterGroup.add(clusterBezel);
    this.clusterCanvas = document.createElement('canvas');
    this.clusterCanvas.width = 512;
    this.clusterCanvas.height = 256;
    this.clusterCtx = this.clusterCanvas.getContext('2d');
    this.clusterTex = new THREE.CanvasTexture(this.clusterCanvas);
    this.clusterTex.colorSpace = THREE.SRGBColorSpace;
    const clusterScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.36, 0.18),
      new THREE.MeshBasicMaterial({ map: this.clusterTex })
    );
    clusterScreen.position.set(0, 0, 0.011);
    clusterScreen.name = 'ClusterScreen';
    this.clusterGroup.add(clusterScreen);
    dashGroup.add(this.clusterGroup);

    // --- 2. CarPlay 中控顯示幕：嵌入面板中央，同平面由下而上傾斜 ---
    this.carplayGroup.name = 'CarPlayScreen';
    this.carplayGroup.position.set(0.2, 0.06, 0.004);
    const carplayRecess = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.32, 0.008), ventMat);
    carplayRecess.position.z = -0.004;
    carplayRecess.name = 'CarPlayRecess';
    this.carplayGroup.add(carplayRecess);
    const carplayBezel = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.3, 0.02), bezelMat);
    carplayBezel.name = 'CarPlayBezel';
    this.carplayGroup.add(carplayBezel);
    this.carplayCanvas = document.createElement('canvas');
    this.carplayCanvas.width = 640;
    this.carplayCanvas.height = 400;
    this.carplayCtx = this.carplayCanvas.getContext('2d');
    this.carplayTex = new THREE.CanvasTexture(this.carplayCanvas);
    this.carplayTex.colorSpace = THREE.SRGBColorSpace;
    const carplayScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.49, 0.275),
      new THREE.MeshBasicMaterial({ map: this.carplayTex })
    );
    carplayScreen.position.set(0, 0, 0.011);
    carplayScreen.name = 'CarPlayDisplay';
    this.carplayGroup.add(carplayScreen);
    const screenGlow = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.008, 0.005),
      new THREE.MeshStandardMaterial({ color: '#0b2e2a', emissive: new THREE.Color('#2ee6c8'), emissiveIntensity: 1.7, roughness: 0.3 })
    );
    screenGlow.position.set(0, -0.162, 0.008);
    screenGlow.name = 'CarPlayGlowStrip';
    this.carplayGroup.add(screenGlow);
    dashGroup.add(this.carplayGroup);

    // --- 3. 手煞車拉把（實體按鈕列已移除，車燈／方向燈／雙閃／自動駕駛都在 CarPlay）---
    // --- 4. 手煞車拉把：面板下方中央，像真的手煞車拉桿 ---
    // 標籤牌貼在 Dashboard 前表面（z=-1.41 外側）開關列左下方，上一版標籤
    // 在 z=-1.50 埋進面板盒體裡看不到。拉把底座在面板下方，握把朝駕駛抬起，
    // 坐下第一眼在畫面下緣看得到。
    this.handbrakeGroup.name = 'HandbrakeLever';
    this.handbrakeGroup.position.set(-0.04, 1.06, -1.34);
    const bootMat = new THREE.MeshStandardMaterial({ color: '#2a2118', roughness: 0.85, metalness: 0.05 });
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.045, 0.24), bootMat);
    boot.position.set(0, -0.055, 0.02);
    boot.name = 'HandbrakeBoot';
    this.handbrakeGroup.add(boot);
    // 細支架連回儀表台下護板（扶手台拿掉後拉把不懸空）
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.04, 0.34), bootMat);
    bracket.name = 'HandbrakeBracket';
    bracket.position.set(0, -0.09, -0.12);
    bracket.rotation.x = 0.18;
    this.handbrakeGroup.add(bracket);
    // 拉把支點在前方，拉起時把手往上往駕駛方向抬，放下時斜躺。
    this.handbrakeLever.name = 'HandbrakeLeverArm';
    this.handbrakeLever.position.set(0, 0.02, -0.10);
    const armMat = new THREE.MeshStandardMaterial({ color: '#3a3f46', roughness: 0.35, metalness: 0.7 });
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.30, 12), armMat);
    arm.rotation.x = Math.PI / 2;
    arm.position.set(0, 0, 0.15);
    arm.name = 'HandbrakeArm';
    this.handbrakeLever.add(arm);
    const gripMat = new THREE.MeshStandardMaterial({ color: '#7a4a2b', roughness: 0.6, metalness: 0.1 });
    const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.11, 6, 12), gripMat);
    grip.rotation.x = Math.PI / 2;
    grip.position.set(0, 0.005, 0.31);
    grip.name = 'HandbrakeGrip';
    this.handbrakeLever.add(grip);
    const buttonMat = new THREE.MeshStandardMaterial({ color: '#c8ccd2', roughness: 0.3, metalness: 0.8 });
    const releaseBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.02, 12), buttonMat);
    releaseBtn.rotation.x = Math.PI / 2;
    releaseBtn.position.set(0, 0.005, 0.385);
    releaseBtn.name = 'HandbrakeReleaseButton';
    this.handbrakeLever.add(releaseBtn);
    this.handbrakeGroup.add(this.handbrakeLever);
    this.root.add(this.handbrakeGroup);
    this.syncHandbrakeLever();

    this.root.add(this.mailibao.group);
    this.drawCluster();
    this.drawCarPlay();
  }

  // --- 方向燈／雙閃／煞車燈狀態操作 ---
  public setTurnSignal(mode: TurnSignalMode): void {
    this.turnSignal = mode;
    this.drawCluster();
  }

  /** 按一下左／右方向燈：同邊再按就關掉；雙閃中按單邊就改成單邊閃。 */
  public pressSignal(side: 'left' | 'right'): void {
    if (this.turnSignal === 'hazard') {
      this.turnSignal = side;
    } else if (this.turnSignal === side) {
      this.turnSignal = 'off';
    } else {
      this.turnSignal = side;
    }
    this.drawCluster();
  }

  public pressHazard(): void {
    this.turnSignal = this.turnSignal === 'hazard' ? 'off' : 'hazard';
    this.drawCluster();
  }

  public toggleBrakeTest(): boolean {
    this.brakeTestOn = !this.brakeTestOn;
    this.syncHandbrakeLever();
    this.drawCluster();
    return this.brakeTestOn;
  }

  /** 手煞車拉把角度與指示燈跟著拉起／放下狀態（行為同原底部煞車鍵與 B 鍵）。 */
  private syncHandbrakeLever(): void {
    // 拉起：把手抬高朝駕駛；放下：斜躺。支點在前方，rotation.x 負值把 +Z 端抬起。
    // 放下也保留 -0.38 斜角，握把才進得了坐下第一眼的畫面下緣。
    this.handbrakeLever.rotation.x = this.brakeTestOn ? -0.85 : -0.38;
    if (this.handbrakeLampMat) {
      this.handbrakeLampMat.emissiveIntensity = this.brakeTestOn ? 2.6 : 0.1;
    }
  }

  public cycleClusterMode(): void {
    this.clusterMode = this.clusterMode === 'speed' ? 'trip' : 'speed';
    this.drawCluster();
  }

  /** 直接指定 CarPlay 畫面（E 鍵／情境鍵依序切頁時用）。 */
  public setCarPlayPage(page: CarPlayPage): void {
    this.carplayPage = page;
    this.drawCarPlay();
  }

  public setCarPlayPower(on: boolean): boolean {
    this.carplayPowerOn = on;
    this.drawCarPlay();
    return this.carplayPowerOn;
  }

  /** 每幀餵即時資訊給儀表板與 CarPlay（速度、電量、時間、導航目的地）。 */
  public setClusterInfo(info: ClusterInfo): void {
    this.clusterInfo = info;
    const now = performance.now();
    if (now - this.lastClusterDrawAt > 150) {
      this.lastClusterDrawAt = now;
      this.drawCluster();
      this.drawCarPlay();
    }
  }

  /** 自動駕駛開關狀態：按鈕光環亮綠燈，儀表與 CarPlay 同步顯示。 */
  public setAutopilotOn(on: boolean): void {
    if (this.autopilotOn === on) return;
    this.autopilotOn = on;
    this.drawCluster();
    this.drawCarPlay();
  }

  /** 白點（畫面中央射線）指到駕駛座儀表／CarPlay／按鈕列時，回傳該處的功能。 */
  public getDashboardAim(camera: THREE.PerspectiveCamera): { kind: DashboardAction; label: string } | null {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    const hit = this.hitTestDashboard(raycaster);
    if (!hit) return null;
    const labels: Record<DashboardAction, string> = {
      cluster: '實體儀表組 • 點一下切換里程／時間顯示',
      carplay: this.carplayPowerOn
        ? 'CarPlay 顯示幕 • 點一下開啟音樂、導航與車控大面板'
        : '⏻ CarPlay 電源 • 點電源開啟主畫面，旁邊「遙控器」可開啟圖碼操控',
      headlight: '車燈開關 • 點一下開關露營車頭燈（L 鍵也可以）',
      signal_left: '左方向燈 • 點一下開關（Q 鍵也可以）',
      signal_right: '右方向燈 • 點一下開關（R 鍵也可以）',
      signal_hazard: '雙閃燈 • 點一下開關（Z 鍵也可以）',
      handbrake: this.brakeTestOn
        ? '手煞車拉把 • 點一下放下手煞車（B 鍵也可以）'
        : '手煞車拉把 • 點一下拉起手煞車（B 鍵也可以）',
      mailibao: '🧸 麥力寶 • 點一下叫醒她，問路線／停車／購物／營地／CarPlay',
      autopilot: this.autopilotOn
        ? '🤖 自動駕駛中 • 點一下開 CarPlay 路線地圖，可繼續／取消（P 鍵也可以）'
        : '🤖 自動駕駛按鈕 • 點一下開 CarPlay 地圖設定路線（P 鍵也可以）',
    };
    return { kind: hit.kind, label: labels[hit.kind] };
  }

  /** 用射線打駕駛座儀表區，回傳打到的功能（點按／白點瞄準共用）。 */
  public hitTestDashboard(
    raycaster: THREE.Raycaster
  ): { kind: DashboardAction; uv?: { x: number; y: number } } | null {
    if (this.mailibao.hitTest(raycaster)) return { kind: 'mailibao' };
    for (const group of [this.clusterGroup, this.carplayGroup, this.handbrakeGroup]) {
      group.updateMatrixWorld(true);
      const hits = raycaster.intersectObject(group, true);
      const hit = hits.find((h) => h.distance <= 2.4);
      if (!hit) continue;
      // 從打到的物件往上找它屬於哪一塊面板
      let obj: THREE.Object3D | null = hit.object;
      while (
        obj &&
        obj.name !== 'ClusterScreen' &&
        obj.name !== 'CarPlayDisplay' &&
        obj.name !== 'CarPlayBezel' &&
        obj.name !== 'HandbrakeLever'
      ) {
        obj = obj.parent;
      }
      if (!obj) continue;
      if (obj.name === 'ClusterScreen') return { kind: 'cluster' };
      if (obj.name === 'CarPlayDisplay') {
        return { kind: 'carplay', uv: hit.uv ? { x: hit.uv.x, y: hit.uv.y } : undefined };
      }
      // 點到螢幕邊框也算點螢幕本體，開大面板（預設音樂頁）。
      if (obj.name === 'CarPlayBezel') return { kind: 'carplay' };
      if (obj.name === 'HandbrakeLever') return { kind: 'handbrake' };
    }
    return null;
  }

  /** 在 CarPlay 小螢幕上點一下：回傳要開啟的大面板頁面（main 負責開 overlay）。 */
  public carplayTapAt(uv: { x: number; y: number } | undefined): 'music' | 'nav' | 'autopilot' | 'control' | 'power-on' | 'power-off' | 'remote' {
    if (!this.carplayPowerOn) {
      // 待機畫面電源圖示旁邊的「遙控器」按鈕（右半邊）：跳出 QR 選單。
      if (uv && uv.x > 0.56 && uv.y > 0.36 && uv.y < 0.72) return 'remote';
      return 'power-on';
    }
    if (!uv) return 'music';
    // 主畫面右上角電源圖示：點了關回待機（只剩電源圖示）
    if (uv.x > 0.9 && uv.y > 0.86) return 'power-off';
    // uv.y 由下往上；小螢幕下方四顆按鈕（音樂／導航／自動駕駛／車控）在畫面底部。
    if (uv.y < 0.24) {
      if (uv.x < 0.27) return 'music';
      if (uv.x < 0.52) return 'nav';
      if (uv.x < 0.77) return 'autopilot';
      return 'control';
    }
    return 'music';
  }

  private drawCluster(): void {
    const ctx = this.clusterCtx;
    if (!ctx) return;
    const w = this.clusterCanvas.width;
    const h = this.clusterCanvas.height;
    const info = this.clusterInfo;
    const backlit = Math.max(info.nightFactor, this.headlightsOn ? 0.75 : 0.18);

    // 實體儀表艙：深色錶殼＋夜間背光，左速度表、右電池表（照 Mo 影片）。
    const shell = ctx.createLinearGradient(0, 0, 0, h);
    shell.addColorStop(0, '#20262e');
    shell.addColorStop(1, '#0c1016');
    ctx.fillStyle = shell;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(201,168,106,0.65)';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    const dial = (
      cx: number,
      cy: number,
      r: number,
      value: number,
      max: number,
      label: string,
      centerText: string,
      subText: string,
      arcColor: string,
      step: number
    ) => {
      const startA = Math.PI * 0.75;
      const sweep = Math.PI * 1.5;
      const frac = Math.max(0, Math.min(1, value / max));
      // 錶圈與錶面
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = '#05080d';
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = backlit > 0.45 ? '#d8c9ae' : '#8a929c';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r - 9, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(125,211,252,${0.12 + backlit * 0.35})`;
      ctx.lineWidth = 3;
      ctx.stroke();
      // 已走過的弧形（電池表最明顯，速度表同步）
      ctx.beginPath();
      ctx.arc(cx, cy, r - 17, startA, startA + sweep * frac);
      ctx.strokeStyle = arcColor;
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.shadowColor = arcColor;
      ctx.shadowBlur = backlit * 14;
      ctx.stroke();
      ctx.shadowBlur = 0;
      // 刻度與數字
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let v = 0; v <= max; v += step) {
        const a = startA + sweep * (v / max);
        const x1 = cx + Math.cos(a) * (r - 25);
        const y1 = cy + Math.sin(a) * (r - 25);
        const x2 = cx + Math.cos(a) * (r - 36);
        const y2 = cy + Math.sin(a) * (r - 36);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = '#e8eef6';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fillStyle = backlit > 0.4 ? '#ffffff' : '#cbd5e1';
        ctx.font = 'bold 19px sans-serif';
        ctx.fillText(String(v), cx + Math.cos(a) * (r - 52), cy + Math.sin(a) * (r - 52));
      }
      // 指針
      const na = startA + sweep * frac;
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(na) * 16, cy - Math.sin(na) * 16);
      ctx.lineTo(cx + Math.cos(na) * (r - 30), cy + Math.sin(na) * (r - 30));
      ctx.strokeStyle = '#ff5a3c';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.shadowColor = '#ff5a3c';
      ctx.shadowBlur = backlit * 10;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(cx, cy, 11, 0, Math.PI * 2);
      ctx.fillStyle = '#1f2937';
      ctx.fill();
      ctx.strokeStyle = '#d8c9ae';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#9db8cc';
      ctx.font = 'bold 19px sans-serif';
      ctx.fillText(label, cx, cy + 38);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(centerText, cx, cy + 66);
      ctx.fillStyle = '#8fa2b5';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(subText, cx, cy + 88);
      ctx.textBaseline = 'alphabetic';
    };

    dial(126, 122, 106, info.speedKmh, 60, 'km/h', String(Math.round(info.speedKmh)), this.gear, '#38bdf8', 10);
    const batt = Math.round(info.batteryPct);
    dial(
      386,
      122,
      106,
      info.batteryPct,
      100,
      '電池',
      `${batt}%`,
      (info.solarWatts ?? 0) > 0 ? `☀ +${info.solarWatts}W` : `負載 ${info.loadWatts ?? 0}W`,
      batt > 20 ? '#34d399' : '#ef4444',
      20
    );

    // 中央指示燈柱：方向燈箭頭、大燈、雙閃、煞車/手煞車、檔位與里程/時間。
    const arrow = (cx: number, cy: number, dir: 1 | -1, on: boolean) => {
      ctx.beginPath();
      ctx.moveTo(cx + dir * 17, cy);
      ctx.lineTo(cx - dir * 9, cy - 11);
      ctx.lineTo(cx - dir * 9, cy + 11);
      ctx.closePath();
      if (on) {
        ctx.fillStyle = '#3dff8e';
        ctx.shadowColor = '#3dff8e';
        ctx.shadowBlur = 16;
        ctx.fill();
        ctx.shadowBlur = 0;
      } else {
        ctx.strokeStyle = 'rgba(120,150,175,0.5)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
    };
    arrow(240, 34, -1, this.blinkOn && (this.turnSignal === 'left' || this.turnSignal === 'hazard'));
    arrow(272, 34, 1, this.blinkOn && (this.turnSignal === 'right' || this.turnSignal === 'hazard'));
    ctx.textAlign = 'center';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillStyle = this.headlightsOn ? '#ffe9a8' : 'rgba(150,165,180,0.45)';
    if (this.headlightsOn) {
      ctx.shadowColor = '#ffd76a';
      ctx.shadowBlur = 14;
    }
    ctx.fillText('💡', 256, 82);
    ctx.shadowBlur = 0;
    ctx.fillStyle =
      this.turnSignal === 'hazard' && this.blinkOn ? '#ffb020' : 'rgba(150,165,180,0.45)';
    if (this.turnSignal === 'hazard' && this.blinkOn) {
      ctx.shadowColor = '#ffb020';
      ctx.shadowBlur = 14;
    }
    ctx.fillText('⚠', 256, 118);
    ctx.shadowBlur = 0;
    ctx.fillStyle = this.braking || this.brakeTestOn ? '#ff5a4e' : 'rgba(150,165,180,0.45)';
    if (this.braking || this.brakeTestOn) {
      ctx.shadowColor = '#ff2b1e';
      ctx.shadowBlur = 14;
    }
    ctx.font = 'bold 21px sans-serif';
    ctx.fillText(this.brakeTestOn ? '🅿' : '🛑', 256, 152);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(this.gear, 256, 196);
    ctx.fillStyle = '#9db8cc';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(
      this.clusterMode === 'speed' ? info.timeText : `${this.odometerKm.toFixed(1)} km`,
      256,
      224
    );
    // 自動駕駛狀態列：儀表最下方綠字（🤖自動駕駛中＋剩餘距離），行駛中一眼看到。
    if (info.autopilotText) {
      ctx.fillStyle = 'rgba(20,83,45,0.9)';
      ctx.beginPath();
      ctx.roundRect(96, 232, 320, 22, 11);
      ctx.fill();
      ctx.fillStyle = '#4ade80';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(info.autopilotText, 256, 248);
    }
    this.clusterTex.needsUpdate = true;
  }

  /** CarPlay 小螢幕上方閃爍的附近自動停車場提示（待機／主畫面共用）。 */
  private drawParkingAlert(ctx: CanvasRenderingContext2D, w: number, y: number): void {
    const text = this.clusterInfo.parkingAlertText;
    if (!text) return;
    const bright = Math.floor(performance.now() / 450) % 2 === 0;
    ctx.save();
    ctx.fillStyle = bright ? 'rgba(146,84,8,0.97)' : 'rgba(2,105,161,0.97)';
    ctx.beginPath();
    ctx.roundRect(12, y, w - 24, 48, 14);
    ctx.fill();
    ctx.strokeStyle = bright ? '#fbbf24' : '#7dd3fc';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#fff7d6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let fontSize = 25;
    ctx.font = `bold ${fontSize}px sans-serif`;
    while (ctx.measureText(text).width > w - 44 && fontSize > 17) {
      fontSize -= 1;
      ctx.font = `bold ${fontSize}px sans-serif`;
    }
    ctx.fillText(text, w / 2, y + 25);
    ctx.restore();
  }

  private drawCarPlay(): void {
    const ctx = this.carplayCtx;
    if (!ctx) return;
    const w = this.carplayCanvas.width;
    const h = this.carplayCanvas.height;
    const info = this.clusterInfo;

    if (!this.carplayPowerOn) {
      // 待機：電源觸控圖示＋旁邊「遙控器」按鈕（2026-12-15 Mo：
      // 一開始電源開關旁邊加遙控器，點了跳 QR Code 用手機操控）。
      ctx.fillStyle = '#05070a';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(125,211,252,0.25)';
      ctx.lineWidth = 3;
      ctx.strokeRect(3, 3, w - 6, h - 6);
      const cy = h / 2 - 18;
      const px = w / 2 - 128;
      ctx.strokeStyle = '#7dd3fc';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(px, cy, 52, -Math.PI * 0.35, Math.PI * 1.35);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px, cy - 68);
      ctx.lineTo(px, cy - 8);
      ctx.stroke();
      ctx.fillStyle = '#9aa5b1';
      ctx.font = 'bold 25px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('電源', px, cy + 96);
      // 遙控器按鈕（電源右邊）
      const rx = w / 2 + 28, ry = cy - 62, rw = 196, rh = 124;
      ctx.fillStyle = '#0c2a42';
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, rh, 20);
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.fillStyle = '#e0f2fe';
      ctx.font = 'bold 40px sans-serif';
      ctx.fillText('📱 遙控器', rx + rw / 2, cy + 4);
      ctx.fillStyle = '#7dd3fc';
      ctx.font = 'bold 21px sans-serif';
      ctx.fillText('圖碼遙控', rx + rw / 2, cy + 40);
      ctx.fillStyle = '#9aa5b1';
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText('點電源開啟 CarPlay・點遙控器開啟圖碼操控', w / 2, cy + 142);
      ctx.textAlign = 'left';
      this.drawParkingAlert(ctx, w, 10);
      this.carplayTex.needsUpdate = true;
      return;
    }
    // 車上小螢幕主畫面（照 Mo 影片）；點一下開大面板。
    ctx.fillStyle = '#0d1420';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(125,211,252,0.45)';
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(info.timeText, 22, 48);
    ctx.fillStyle = '#123d2a';
    ctx.beginPath();
    ctx.roundRect(20, 62, 104, 34, 17);
    ctx.fill();
    ctx.fillStyle = '#65f0a4';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(`🔋 ${Math.round(info.batteryPct)}%`, 32, 87);
    ctx.fillStyle = '#9aa5b1';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('CarPlay 露營音樂', 150, 48);
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '20px sans-serif';
    ctx.fillText(info.autopilotText ? `🤖 ${info.autopilotText}` : `前往 ${info.navDest} • ${Math.round(info.navKm * 1000)}m`, 150, 80);

    // 曲目卡
    ctx.fillStyle = '#1b2636';
    ctx.beginPath();
    ctx.roundRect(20, 112, w - 40, 132, 18);
    ctx.fill();
    const grad = ctx.createLinearGradient(36, 128, 132, 228);
    grad.addColorStop(0, '#f6c453');
    grad.addColorStop(1, '#e11d48');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(36, 128, 96, 96, 14);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 52px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('♪', 84, 196);
    ctx.textAlign = 'left';
    ctx.font = 'bold 31px sans-serif';
    ctx.fillText(info.musicTitle || '露營輕音樂・金黃公路', 152, 164);
    ctx.fillStyle = '#9aa5b1';
    ctx.font = '23px sans-serif';
    ctx.fillText(info.musicPlaying === false ? '已暫停 • 點螢幕開啟大面板' : '播放中 • 點螢幕開啟大面板', 152, 202);
    ctx.font = 'bold 30px sans-serif';
    ctx.fillStyle = '#e8eef6';
    ctx.fillText('⏮   ' + (info.musicPlaying === false ? '▶' : '⏸') + '   ⏭', 152, 240);

    // 狀態小牌：大燈/雙閃/手煞車跟車控同步
    const chips: [string, boolean, string][] = [
      ['💡 大燈', this.headlightsOn, '#ffd76a'],
      ['⚠ 雙閃', this.turnSignal === 'hazard', '#ffb020'],
      ['🅿 手煞車', this.brakeTestOn, '#ff7a6e'],
      ['🔑 引擎', this.engineOn, '#4ade80'],
    ];
    chips.forEach(([label, on, color], i) => {
      const x = 14 + i * 116;
      ctx.fillStyle = on ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)';
      ctx.beginPath();
      ctx.roundRect(x, 256, 108, 38, 12);
      ctx.fill();
      ctx.fillStyle = on ? color : '#7f8b99';
      ctx.font = 'bold 21px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, x + 54, 282);
      ctx.textAlign = 'left';
    });

    // 下方四顆入口：音樂／導航／自動駕駛／車控
    const buttons: [string, string][] = [
      ['♫ 音樂', '#e11d48'],
      ['🧭 導航', '#22a367'],
      ['🤖 自動駕駛', this.autopilotOn ? '#16a34a' : '#0f766e'],
      ['🚐 車控', '#1f7ae0'],
    ];
    buttons.forEach(([label, bg], i) => {
      const x = 16 + i * 154;
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(x, 308, 144, 68, 16);
      ctx.fill();
      if (i === 2 && this.autopilotOn) {
        ctx.strokeStyle = '#4ade80';
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${label.length > 5 ? 23 : 27}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(label, x + 72, 352);
      ctx.textAlign = 'left';
    });
    // 右上角電源圖示：點了關回待機
    ctx.strokeStyle = '#fca5a5';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(w - 38, 40, 17, -Math.PI * 0.35, Math.PI * 1.35);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(w - 38, 16);
    ctx.lineTo(w - 38, 38);
    ctx.stroke();
    this.drawParkingAlert(ctx, w, 58);
    this.carplayTex.needsUpdate = true;
  }

  private applyHeadlightVisuals(nightFactor: number): void {
    const on = this.headlightsOn;
    const headIntensity = on ? 56 + nightFactor * 84 : 0;
    this.headlightL.intensity = headIntensity;
    this.headlightR.intensity = headIntensity;
    this.headlightFill.intensity = on ? 5.5 + nightFactor * 10.5 : 0;

    for (const mat of this.headlightMats) {
      if (on) {
        mat.emissive.set('#fff3cc');
        mat.emissiveIntensity = 2.8 + nightFactor * 1.2;
      } else {
        mat.emissive.set('#2c2820');
        mat.emissiveIntensity = 0.08;
      }
    }
    for (const mat of this.taillightMats) {
      if (this.braking) {
        // 踩煞車：尾燈最亮的紅色，白天晚上都看得清楚
        mat.emissive.set('#ff2b1e');
        mat.emissiveIntensity = 4.6;
      } else if (on) {
        mat.emissive.set('#ff2b1e');
        mat.emissiveIntensity = 1.4 + nightFactor * 0.8;
      } else {
        mat.emissive.set('#3c110e');
        mat.emissiveIntensity = 0.12;
      }
    }

    // 方向燈：閃爍亮起時琥珀色高亮，暗的那半拍回到暗色；夜晚更亮一點。
    // 前燈 TurnSignalL/R 與車尾 TailTurnL/R 各自一顆，左右分開控制。
    const leftBlink = this.blinkOn && (this.turnSignal === 'left' || this.turnSignal === 'hazard');
    const rightBlink = this.blinkOn && (this.turnSignal === 'right' || this.turnSignal === 'hazard');
    const setBlinkMats = (mats: THREE.MeshStandardMaterial[], on: boolean) => {
      for (const mat of mats) {
        if (on) {
          mat.emissive.set('#ffb020');
          mat.emissiveIntensity = 3.2 + nightFactor * 1.2;
        } else {
          mat.emissive.set('#3a2a10');
          mat.emissiveIntensity = 0.1;
        }
      }
    };
    setBlinkMats([...this.turnSignalLMats, ...this.tailTurnLMats], leftBlink);
    setBlinkMats([...this.turnSignalRMats, ...this.tailTurnRMats], rightBlink);

    if (on) {
      this.switchRimMat.emissive.set('#56f2a6');
      this.switchRimMat.emissiveIntensity = 1.15 + nightFactor * 0.75;
    } else {
      this.switchRimMat.emissive.set('#3c4e60');
      this.switchRimMat.emissiveIntensity = 0.28 + nightFactor * 0.25;
    }
  }

  public setInteriorDashLight(hexColor: string, brightness: number, on: boolean): void {
    this.dashGlow.color.set(hexColor);
    this.interiorDashIntensity = on ? 0.18 + brightness * 0.75 : 0.08;
    this.dashGlow.intensity = this.interiorDashIntensity;
  }

  public addLookDelta(dx: number, dy: number): void {
    // 第一人稱轉頭：yaw 不設限，可以 360 度轉頭看車後；pitch 仍限制上下範圍。
    this.headLookYaw -= dx * 0.0022;
    // 低頭下限放寬到 -0.65：白點要能指到駕駛座面板開關與手煞車拉把。
    this.headLookPitch = THREE.MathUtils.clamp(this.headLookPitch - dy * 0.002, -0.65, 0.65); // 上下對稱（Mo：下滑沒反應）
    // 第三人稱環繞：同一筆拖曳也轉環繞視角，兩個視角各自記住角度。
    this.orbitYaw -= dx * 0.0022;
    this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch - dy * 0.002, -0.85, 0.85); // 上下對稱行程
  }

  public recenterLook(dt: number): void {
    this.headLookYaw = THREE.MathUtils.lerp(this.headLookYaw, 0, Math.min(1, dt * 2.5));
    this.headLookPitch = THREE.MathUtils.lerp(this.headLookPitch, -0.04, Math.min(1, dt * 2.5));
    this.orbitYaw = THREE.MathUtils.lerp(this.orbitYaw, 0, Math.min(1, dt * 2.5));
    this.orbitPitch = THREE.MathUtils.lerp(this.orbitPitch, 0, Math.min(1, dt * 2.5));
  }

  public teleport(x: number, z: number, yaw: number): void {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.speed = 0;
    this.steerAngle = 0;
    // 明確傳送到下層環山公路時不可沿用傳送前的橋面高度；
    // 平台核心（遠離下層中心線）才直接落在橋面。
    this.y = getSurfaceHeight(x, z);
    this.syncTransform(1.0);
  }

  public update(dt: number, input: VehicleInput, obstacles: Obstacle[], nightFactor: number): void {
    const power = THREE.MathUtils.clamp(input.power ?? 1, 0.2, 1);
    const maxForward = 7.25 * power * (input.speedScale ?? 1); // 半圓馬力拉條：最高速 = 7.25 m/s × 馬力比例（2026-12-11 再減半：Mo 在 iPad 上試了還是太快，馬力拉到最低也還是太快；70% 時約 5.1 m/s、100% 時 7.25 m/s、20% 時 1.45 m/s）
    const maxReverse = -5.5;
    const accel = 9.5;
    const brakeDecel = 15.0;
    const drag = 2.6;

    const effectiveHandbrake = input.handbrake || this.brakeTestOn;
    if (effectiveHandbrake) {
      if (Math.abs(this.speed) < 0.35) {
        this.speed = 0;
      } else {
        this.speed -= Math.sign(this.speed) * brakeDecel * 1.4 * dt;
      }
    } else if (Math.abs(input.throttle) > 0.01) {
      const opposing =
      input.throttle !== 0 && Math.sign(input.throttle) !== Math.sign(this.speed) && Math.abs(this.speed) > 0.4;
      const rate = opposing ? brakeDecel : accel;
      // 已達／超過最高速時不再加速，否則油門加速 9.5/s 大於超速衰減 7.8/s，
      // 長時間按住油門車速會無限爬升（公路狂奔段實測飆到 162 km/h）。
      if (!(input.throttle > 0 && this.speed >= maxForward)) {
        this.speed += input.throttle * rate * dt;
        if (input.throttle > 0) this.speed = Math.min(this.speed, maxForward);
      }
    } else {
      // Natural rolling resistance
      if (Math.abs(this.speed) < 0.15) {
        this.speed = 0;
      } else {
        this.speed -= Math.sign(this.speed) * drag * dt;
      }
    }

    // 馬力調小後若車速已超過新的最高速，用滑行減速慢慢降下來，不要瞬間頓住；
    // 倒退上限維持原本，手煞車邏輯也不受馬力影響。
    if (this.speed > maxForward) {
      this.speed = Math.max(maxForward, this.speed - drag * 3 * dt);
    } else if (this.speed < maxReverse) {
      this.speed = maxReverse;
    }

    // --- 方向燈閃爍、煞車燈、檔位、里程 ---
    // 閃爍節奏：約 0.7 秒一個週期，亮 0.35 秒、暗 0.35 秒（一般車輛方向燈節奏）。
    if (this.turnSignal === 'off') {
      this.blinkPhase = 0;
      this.blinkOn = false;
    } else {
      this.blinkPhase += dt;
      this.blinkOn = this.blinkPhase % 0.7 < 0.35;
    }
    if (this.blinkOn !== this.lastBlinkOn) {
      this.lastBlinkOn = this.blinkOn;
        this.drawCluster();
    }
    // 雨刷掃動：開啟時約 1.1 秒一個來回，兩支同向一起往駕駛側
    // 掃弧（停放朝 +X 水平，rotation.z 正轉往上），關閉回停放。
    if (this.wipersOn) this.wiperPhase += dt * (Math.PI * 2 / 1.1);
    const sweep = this.wipersOn ? (0.5 - 0.5 * Math.cos(this.wiperPhase)) * 1.12 : 0;
    for (const pivot of this.wiperPivots) pivot.rotation.z = sweep;
    // 煞車燈：手煞車、踩煞車（油門反向減速）或手動煞車測試時亮起。
    const brakingOpposing =
      input.throttle !== 0 && Math.sign(input.throttle) !== Math.sign(this.speed) && Math.abs(this.speed) > 0.4;
    this.braking = effectiveHandbrake || brakingOpposing;
    // 檔位：停住＋手煞車是 P，倒車是 R，前進是 D，停住不踩煞車是 N。
    this.gear =
      Math.abs(this.speed) > 0.15
        ? this.speed > 0
          ? 'D'
          : 'R'
        : effectiveHandbrake
          ? 'P'
          : 'N';
    this.odometerKm += (Math.abs(this.speed) * dt) / 1000;

    // Smooth steering angle
    const targetSteer = input.steer * 0.62;
    this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, targetSteer, Math.min(1, dt * 8.0));

    // Bicycle-model turning proportional to speed
    if (Math.abs(this.speed) > 0.08) {
      const speedFactor = Math.min(1.0, Math.abs(this.speed) / 3.5);
      const dir = this.speed >= 0 ? 1 : -1;
      this.yaw += this.steerAngle * 1.95 * speedFactor * dir * dt;
    }

    // Forward vector for local -Z rotated by yaw around Y: (-sin(yaw), 0, -cos(yaw))
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    // 禁止穿透（2026-12-21 Mo）：公路高速一幀可走 0.8m，移動切成
    // ≤0.18m 子步逐步碰撞，薄護欄／交通車／路標都不會被跳過去。
    this.lastCollisionLabel = null;
    let hitThisFrame = false;
    const moveSteps = Math.min(12, Math.max(1, Math.ceil((Math.abs(this.speed) * dt) / 0.18)));
    const h = dt / moveSteps;
    for (let step = 0; step < moveSteps; step++) {
        let nextX = this.x + fwdX * this.speed * h;
        let nextZ = this.z + fwdZ * this.speed * h;

      // World bounds & shallow shoreline limit (can park right on the golden sand, not deep ocean!)
      // 營地聯絡小路走廊（2026-12-14 Mo）：公路南端西彎、x≈140 北上、
      // 匯入海岸路全程可開；走廊外由護欄/木欄碰撞擋住滑開，這裡再加
      // 一道橫向夾制當最後防線，車不能開進走廊外的虛空或穿模。
      const connNext = getConnectorProgress(nextX, nextZ);
      const connNow = getConnectorProgress(this.x, this.z);
      if (connNext.dist < 9 || connNow.dist < 9) {
        if (
          connNext.arc > 40 && connNext.arc < CONNECTOR_LENGTH - 14 &&
          connNext.dist > 6.4 && connNext.dist < 12
        ) {
          const pull = (connNext.dist - 6.4) / connNext.dist;
          nextX += (connNext.px - nextX) * pull;
          nextZ += (connNext.pz - nextZ) * pull;
          this.boundaryHits++;
          this.speed *= 0.92;
        }
        // 匯入段（arc 接近終點）放行西行海岸路，不能用走廊下限夾死
        if (connNext.arc > 40 && connNext.arc < CONNECTOR_LENGTH - 20) {
          nextX = THREE.MathUtils.clamp(nextX, 82, 218);
          nextZ = THREE.MathUtils.clamp(nextZ, -1524, 16);
        } else {
          nextX = THREE.MathUtils.clamp(nextX, 20, 218);
          nextZ = THREE.MathUtils.clamp(nextZ, -1524, 28);
        }
      } else if (this.x > 150) {
        // 第一階段旅程區域（車庫／公路）：邊界由 main 的流程邏輯再收緊
        nextX = THREE.MathUtils.clamp(nextX, 160, 240);
        nextZ = THREE.MathUtils.clamp(nextZ, -1560, 30);
      } else {
        nextX = THREE.MathUtils.clamp(nextX, -WORLD_HALF + 8, WORLD_HALF - 8);
        nextZ = THREE.MathUtils.clamp(nextZ, -WORLD_HALF + 10, getShoreZ(nextX) - 2.6);
      }

      // 全域碰撞（2026-12-14）：車身用前/中/後三個子圓（半寬 1.02m）
      // 對全部障礙（樹、路燈桿、建築、吧台、護欄、路標…）解析，
      // 車頭車尾車角都不能穿進物件；撞到減速停住、可沿牆滑開。
      {
        const fwdOff = [-1.78, 0, 1.78];
        let hitAny = false;
        for (let pass = 0; pass < 2; pass++) {
          for (const off of fwdOff) {
            const cx = nextX + fwdX * -off;
            const cz = nextZ + fwdZ * -off;
            const res = resolveObstacles(cx, cz, 1.02, obstacles, getSurfaceHeight(nextX, nextZ, this.y));
            if (res.hit) {
              hitAny = true;
              this.lastCollisionAt = { x: nextX, z: nextZ, label: res.label };
              nextX += res.x - cx;
              nextZ += res.z - cz;
            }
          }
        }
        if (hitAny) {
          this.collisionFrames++;
          this.lastCollisionLabel = this.lastCollisionAt?.label ?? '障礙物';
          this.speed *= 0.32;
          if (Math.abs(this.speed) < 0.22) this.speed = 0;
        }
      }

      this.x = nextX;
      this.z = nextZ;
      if (this.speed === 0) break;
    }
    if (hitThisFrame) this.collisionFrames++;

    this.y = getSurfaceHeight(this.x, this.z, this.y);

    // Animate steering wheel & wheels
    if (this.steeringWheel) {
      // 盤面傾角 rotation.x=-0.46 在建構時定好（見 SteeringWheel 分支）；
      // Euler XYZ 先繞盤面法線（local Z）轉、再套傾角，所以只改
      // rotation.z 就是繞轉向柱軸左右轉：steerAngle 正值是左轉，
      // rotation.z 正值從駕駛視角看是逆時針，方向正確，回正歸零。
      // 輻條已在建構時重排成左右水平＋朝下的對稱三輻（上方敞開
      // 露出時速數字），回正時 rotation.z 歸零，不再加基準角。
      this.steeringWheel.rotation.z = this.steerAngle * 2.6;
    }
    this.wheelSpin -= (this.speed * dt) / 0.38;
    for (const w of this.wheels) {
      w.rotation.x = this.wheelSpin;
    }
    for (const fw of this.frontWheels) {
      fw.rotation.y = this.steerAngle * 0.72;
    }

    this.mailibao.update(dt);
    // 前門開關動畫（停車／開車／任何模式都跑，門不會卡在半開）
    this.updateFrontDoors(dt);

    // Update headlights, taillights, dashboard switch indicator & cockpit illumination
    this.applyHeadlightVisuals(nightFactor);
    this.dashGlow.intensity = Math.max(this.interiorDashIntensity, 0.25 + nightFactor * 0.65);

    this.syncTransform(Math.min(1, dt * 8.5));
  }

  private syncTransform(lerpAlpha: number): void {
    this.root.position.set(this.x, this.y, this.z);
    getTerrainNormal(this.x, this.z, this.tmpNormal);
    // 環山公路坡度平緩感（Mo 影片：車身傾斜爬土坡）：山路上把地形
    // 法線往正上方收斂一半，車身只跟一半坡度，不誇張傾斜。
    if (this.x < 150 && getMountainRoadDistance(this.x, this.z) < 6) {
      this.tmpNormal.lerp(this.tmpUp, 0.5).normalize();
    }
    this.tmpSlopeQuat.setFromUnitVectors(this.tmpUp, this.tmpNormal);
    this.tmpYawQuat.setFromAxisAngle(this.tmpUp, this.yaw);
    this.tmpQuat.multiplyQuaternions(this.tmpSlopeQuat, this.tmpYawQuat);
    if (lerpAlpha >= 0.99) {
      this.root.quaternion.copy(this.tmpQuat);
    } else {
      this.root.quaternion.slerp(this.tmpQuat, lerpAlpha);
    }
  }

  public getSpeedKmh(): number {
    return Math.round(Math.abs(this.speed) * 3.6);
  }

  /**
   * Returns world position right outside the sliding campervan door (local +X side).
   */
  /** 滑門外站立點（van-local）：滑門外走道中段，看得見自車門。 */
  public doorExitLocal = { x: 1.85, z: 0.25 };

  public getDoorExitPosition(): THREE.Vector3 {
    const localDoor = new THREE.Vector3(this.doorExitLocal.x, 0, this.doorExitLocal.z);
    this.root.updateMatrixWorld(true);
    localDoor.applyMatrix4(this.root.matrixWorld);
    localDoor.y = getSurfaceHeight(localDoor.x, localDoor.z, this.y);
    return localDoor;
  }

  /** 滑門白點瞄準點：門板表面（不是門外站立點）。 */
  public getDoorAimPosition(): THREE.Vector3 {
    const local = new THREE.Vector3(1.04, 1.3, this.doorExitLocal.z);
    this.root.updateMatrixWorld(true);
    return local.applyMatrix4(this.root.matrixWorld);
  }

  public distanceToDoor(px: number, pz: number): number {
    const door = this.getDoorExitPosition();
    return Math.hypot(px - door.x, pz - door.z);
  }

  /**
   * Returns world position right behind the rear mountain bike rack (local +Z rear).
   */
  public getRearRackPosition(): THREE.Vector3 {
    const localRear = new THREE.Vector3(0, 0, 3.35);
    this.root.updateMatrixWorld(true);
    localRear.applyMatrix4(this.root.matrixWorld);
    localRear.y = getSurfaceHeight(localRear.x, localRear.z, this.y);
    return localRear;
  }

  public distanceToRearRack(px: number, pz: number): number {
    const rear = this.getRearRackPosition();
    return Math.hypot(px - rear.x, pz - rear.z);
  }

  /**
   * Returns a clean ground position behind the rear rack to set down the detached mountain bike.
   */
  public getBikeDropPosition(): THREE.Vector3 {
    const localDrop = new THREE.Vector3(-2.15, 0, 2.7); // 車尾左後側空地（商店停車時右側貼店牆，左側是停車格空地）
    this.root.updateMatrixWorld(true);
    localDrop.applyMatrix4(this.root.matrixWorld);
    localDrop.y = getSurfaceHeight(localDrop.x, localDrop.z, this.y);
    return localDrop;
  }

  /**
   * Positions the Three.js camera inside the cozy campervan driver's seat (1st-person)
   * or smoothly trailing behind the campervan (3rd-person).
   */
  public applyCamera(
    camera: THREE.PerspectiveCamera,
    view: 'first' | 'third',
    dt: number,
    seatX = -0.44
  ): void {
    this.root.updateMatrixWorld(true);
    if (view === 'first') {
      // Seat eye position inside cockpit (driver X = -0.44 / passenger X = +0.44, eye height Y = 1.69, Z = -0.72)
      const eyeLocal = new THREE.Vector3(seatX, 1.69, -0.72);
      const eyeWorld = eyeLocal.applyMatrix4(this.root.matrixWorld);
      camera.position.copy(eyeWorld);

      // Look out through windshield along local -Z with headLook offset
      const lookDir = new THREE.Vector3(
        -Math.sin(this.headLookYaw) * Math.cos(this.headLookPitch),
        Math.sin(this.headLookPitch),
        -Math.cos(this.headLookYaw) * Math.cos(this.headLookPitch)
      );
      lookDir.applyQuaternion(this.root.quaternion);
      camera.lookAt(eyeWorld.clone().add(lookDir.multiplyScalar(12)));
    } else {
      // 第三人稱跟隨：相機位置由環繞角決定，拖曳可 360 度繞車看，
      // 上下拖曳調整高低；不拖曳時保持原本正後方跟隨。
      const behind = new THREE.Vector3(0, 3.4, 7.6);
      behind.applyAxisAngle(this.tmpUp, this.orbitYaw);
      behind.y += this.orbitPitch * 3.0;
      behind.applyMatrix4(this.root.matrixWorld);
      const minH = getSurfaceHeight(behind.x, behind.z, this.y) + 1.0;
      if (behind.y < minH) behind.y = minH;
      camera.position.lerp(behind, Math.min(1, dt * 6.5));
      const target = new THREE.Vector3(0, 1.5, -2.5).applyMatrix4(this.root.matrixWorld);
      camera.lookAt(target);
    }
  }
}
