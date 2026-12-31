import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CampAudio } from './audio';
import { AtmosphereSystem } from './atmosphere';
import { SideAwningSystem } from './awning';
import { MountainBikeController } from './bike';
import { CamperCabinSystem } from './cabin';
import { CampingController, TENT_STYLE_LABELS, type InteractionTarget, type PlacedCampfire, type PlacedChair, type PlacedCoffeeStation, type PlacedCookingStation, type PlacedTent } from './camping';
import { CampHUD } from './hud';
import { CabinLightPanelUI } from './lightPanel';
import { CabinTvUI } from './cabinTv';
import { CarPlayOverlayUI, CARPLAY_TRACKS, initCarPlayRemoteMode, nearbyParkingText, type CarPlayOverlayPage, type CarPlayOverlayState, type AutopilotOverlayState } from './carplay';
import { AUTOPILOT_SPEEDS, autopilotStep, pointAtArc, routeArcLengths, trimRouteToVehicle, type AutopilotRoute, type AutopilotSpeedMode, type RoutePoint, type RouteStop } from './autopilot';
import { setTouchGamepadForMode } from './platform';
import { createTerrain, getLocationName, getRoadCenterZ, getShoreZ, getSurfaceHeight, getSurfaceType, getTerrainHeight, getMountainRoadDistanceAndT, getMountainRoadProgress, getMountainLanePoint, getMountainRoadHeightAtArc, getMountainRoadPointAtArc, getConnectorProgress, getConnectorLanePoint, connectorSpeedCapAtArc, CONNECTOR_LENGTH, MOUNTAIN_ROAD_LENGTH, MOUNTAIN_ROAD_POINTS, MOUNTAIN_CAMP, MOUNTAIN_DECK_AREA, MOUNTAIN_DIRT_ROAD, MOUNTAIN_OVERLOOK, MOUNTAIN_PARK, MOUNTAIN_PARKING_STALLS } from './terrain';
import { MountainSystem, MOUNTAIN_SIGN_BEACH, MOUNTAIN_SIGN, MOUNTAIN_WASHROOM, MOUNTAIN_WATER_TAP, MOUNTAIN_POWER_POST, type MountainTargetKind } from './mountain';
import { ScenerySystem } from './scenery';
import { CoastalLifeSystem } from './coastalLife';
import { updateVegetationWind } from './vegetation';
import { RoadsideEcologySystem } from './roadsideEcology';
import { TouchControls, type TouchActionDef } from './touch';
import { InputModeManager } from './inputMode';
import { HardwareGamepad, EMPTY_GAMEPAD_STATE, type GamepadButtonName, type HardwareGamepadState } from './gamepad';
import type { GameState, GearType, TentStyle, TimePreset, TurnSignalMode, WeatherType } from './types';
import { CampervanController, type DashboardAction, type FrontDoorSide } from './vehicle';
import { buildWorldProps, type FirewoodPickup } from './world';
import { DroneController, DroneRemoteUI } from './drone';
import { HeroFigure, type HeroGender, type HeroPose } from './heroFigure';
import { findFreeSpot, isBlocked, moveWithCollision, PERSON_RADIUS, resolveObstacles, segmentBlocked, vanObstacle } from './collision';
import { capturePanorama, compassLabel, PanoPreviewUI } from './pano';
import { AlbumUI, PhotoAlbum, type AlbumPhotoKind } from './album';
import { PostcardUI } from './postcard';
import { sleepFadeToBlack } from './tent';
import { Phase2Scenery, DeparturePackUI, VIEWPOINT_PARK, VIEWPOINT_SIGN } from './phase2';
import { PaidParkingSystem, PAID_PARKING_LOTS, paidLotById, inPaidLot, paidLotAttractionDist, type PaidParkingLot, type PaidParkingStall } from './parkingLots';
import { JourneySystem, JOURNEY_ITEMS, JOURNEY_DESTINATIONS, HIGHWAY_STORES, GARAGE_VAN, HIGHWAY_X, HIGHWAY_END_Z, SOFA_POS, JOURNEY_INDOOR_ZONES, destinationDef, journeyItemDef, highwayLaneX, homeDrivewayCurve, chooseStoreStall, STORE_STALL_Z, HOME_PARK_STALL_X, HOME_PARK_STALL_Z, HOME_PARK_GATE, STORE_STALL_CENTER_U, STORE_STALL_OCCUPIED, CAFE_STOOL_U, type HighwayStoreDef } from './journey';
import { COASTAL_CAMP, inCoastalCamp } from './coastalCamp';
import { COPYRIGHT_NOTICE, GAME_VERSION } from './version';
import { AdminMenu, type AdminJumpOptions } from './admin';

/**
 * 把互動提示裡的鍵盤按鍵寫法換成觸控版說法（只去按鍵，不改動作本身）。
 * 例如「按 E 撿拾木柴」→「撿拾木柴」、
 * 「按 E 進入露營車內裝 • 按 R 回到駕駛座」→「進入露營車內裝 • 回到駕駛座」、
 * 「按 E / F 展開車邊帳」→「展開車邊帳」。
 * 電腦版不經過這個函式，提示維持原樣。
 * 注意：車門與車邊帳是兩個不同的瞄準點（見 findAimTarget），提示不會再一次列出三個功能。
 */
function toTouchLabel(label: string): string {
  return label
    .replace(/按 [A-Z] \/ [A-Z] /g, '')
    .replace(/按 [A-Z] /g, '')
    .replace(/（或按 [A-Z] /g, '（或')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function bootstrap(): Promise<void> {
  // 版權宣告（Mo 2026-12-23）：首頁「開始旅程」下方白色小字。
  // 文字唯一來源 src/version.ts，每次更新版本遞增 GAME_VERSION，
  // 這裡覆寫 index.html 的靜態備援字串，兩邊不會出現不同版本。
  const copyrightEl = document.getElementById('title-copyright');
  if (copyrightEl) copyrightEl.textContent = COPYRIGHT_NOTICE;
  document.documentElement.dataset.gameVersion = GAME_VERSION;

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

  const coarsePointerEarly = window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  // iPad 關 MSAA（2026-12-22 Mo 商店／人物材質又不見，核心處理）：
  // MSAA framebuffer＋1.5 倍像素比＋全場貼圖同時佔 tile GPU 記憶體，
  // 是貼圖被驅逐／上傳失敗的壓力來源；關 MSAA、像素比封頂 1.25
  // 把記憶體還給貼圖，DOM 介面不受影響，3D 畫面只略少一點邊緣平滑。
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: !coarsePointerEarly, powerPreference: 'high-performance',
  });
  // 動態解析度（2026-12-16 效能優化）：Windows 顯示縮放 150–200% 或
  // 高解析螢幕時 pixelRatio=2 等於渲染 4 倍像素，本機 dev 未壓縮更吃力，
  // 掉幀會連選單點擊都遲鈍。起始維持 min(dpr,2) 畫質，animate 監測
  // 實際幀率：持續低於 45fps 就逐級降解析度（2→1.5→1.25→1，只降
  // canvas、DOM 選單不受影響），回到 57fps 以上一段時間再逐級升回。
  const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  // iPad/iPhone 起始就封頂 1.5：DPR2 的 framebuffer＋MSAA 與全場貼圖
  // 同時佔 GPU 記憶體，是材質被驅逐/變色塊的壓力來源；DOM 不受影響。
  const pixelRatioCap = Math.min(window.devicePixelRatio || 1, coarsePointer ? 1.25 : 2);
  let pixelRatio = pixelRatioCap;
  let perfFps = 0;
  const lightBudgetStats = { points: 0, spots: 0 };
  renderer.setPixelRatio(pixelRatio);
  // 畫面比例（2026-12-22 Mo：整個遊戲變形拉長）：一律以 canvas 實際
  // CSS 盒子量測，不用 innerWidth/innerHeight 猜。iPad 分割畫面、側欄
  // 開合、旋轉或瀏覽器工具列伸縮時，inner 尺寸與 canvas 顯示盒可能
  // 不一致；drawing buffer 與 CSS 盒比例不同就會把整個 3D 場景拉伸。
  // setSize(..., false) 不改 CSS，buffer 永遠跟顯示盒同比例。
  let camera!: THREE.PerspectiveCamera;
  let cameraZoom = 1;
  let viewportWidth = 0;
  let viewportHeight = 0;
  const applyCameraFov = (): void => {
    if (!camera || viewportWidth <= 0 || viewportHeight <= 0) return;
    const aspect = viewportWidth / viewportHeight;
    // 以 4:3 的水平視角（垂直 62°）為設計基準：更寬的畫面降低垂直
    // FOV 封頂水平視角，避免邊緣物件被透視拉長；更窄的畫面提高垂直
    // FOV 補水平視野。縮放（捏合/滾輪）仍在基準上調整。
    const referenceTan = Math.tan(THREE.MathUtils.degToRad(62 / 2)) * (4 / 3);
    const baseVerticalFov = THREE.MathUtils.clamp(
      THREE.MathUtils.radToDeg(2 * Math.atan(referenceTan / aspect)),
      42,
      78,
    );
    camera.aspect = aspect;
    camera.fov = THREE.MathUtils.clamp(baseVerticalFov / cameraZoom, 38, 88);
    camera.updateProjectionMatrix();
  };
  const syncViewport = (force = false): void => {
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || canvas.clientWidth || window.visualViewport?.width || window.innerWidth));
    const height = Math.max(1, Math.round(rect.height || canvas.clientHeight || window.visualViewport?.height || window.innerHeight));
    if (!force && width === viewportWidth && height === viewportHeight) return;
    viewportWidth = width;
    viewportHeight = height;
    renderer.setSize(width, height, false);
    applyCameraFov();
  };
  const applyPixelRatio = (next: number): void => {
    pixelRatio = next;
    renderer.setPixelRatio(next);
    syncViewport(true);
  };
  syncViewport(true);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  // 全域環境反射（pre-revert 找回）：GLB 金屬材質無反射來源在 iPad 上整片變黑，
  // 低強度 RoomEnvironment 只作反射保險，不改變日夜氛圍。
  {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.18;
    pmrem.dispose();
  }
  camera = new THREE.PerspectiveCamera(62, Math.max(viewportWidth, 1) / Math.max(viewportHeight, 1), 0.1, 420);
  applyCameraFov();
  scene.add(camera);

  // Build world systems
  const atmosphere = new AtmosphereSystem(scene);
  if (coarsePointer) atmosphere.sunLight.shadow.mapSize.set(1024, 1024);
  const terrain = createTerrain(scene);
  const world = await buildWorldProps(scene);
  const mountain = new MountainSystem(scene, { pineTree: world.models.pineTree, rock: world.models.rock });
  const phase2Scenery = new Phase2Scenery(scene);
  // New drone scenery: lake + waterfall, cliffs + lighthouse, meadow + forest
  const scenery = new ScenerySystem(scene, { pineTree: world.models.pineTree, rock: world.models.rock });
  world.obstacles.push(...scenery.getObstacles());
  // 海岸活動：遠岸輪船／近岸風帆衝浪／沙灘遊客（2026-12-21 Mo）
  const coastalLife = new CoastalLifeSystem(scene);
  world.obstacles.push(...coastalLife.getObstacles());
  const roadsideEcology = new RoadsideEcologySystem(scene);
  world.obstacles.push(...roadsideEcology.getObstacles());
  // 單車制（Mo 2026-12-25 放棄第二台車）：只留薄荷綠 MAZYLAB，
  // Sprinter 外殼／雙車選擇／停放車全部刪除；清掉舊版留下的選車紀錄，
  // 避免曾選過新車的裝置還帶著失效狀態。
  try { localStorage.removeItem('mazy-vehicle'); } catch { /* ignore */ }
  const van = new CampervanController(scene, world.models.campervan);
  const cabin = new CamperCabinSystem(van.root, world.models.campervan, world.models.camperUpgrades);
  if (cabin.slidingDoorGlassMat) van.registerTintMaterial(cabin.slidingDoorGlassMat);
  const awning = new SideAwningSystem(van.root, world.models.campervan);
  const bike = new MountainBikeController(scene, van.root, world.models.mountainBike);
  const camping = new CampingController(scene, camera, world.models);
  // 第一階段旅程開頭：客廳 → 車庫裝備上車 → 公路狂奔 → 抵達海濱營地
  const journey = new JourneySystem(scene, van.root, camera);
  // 四座收費充電停車場（全家／7-Eleven／山頂／黃金海岸，2026-12-18 Mo）
  const paidParking = new PaidParkingSystem(scene);
  // 全域碰撞（2026-12-14 Mo）：同一份障礙清單餵給車、單車、步行玩家。
  // world 已含 scenery；再併 journey（客廳/車庫/公路/商店）、mountain
  // （山頂設施）、phase2（里程路標/觀景點）。車身 OBB 在 camping/bike
  // 內另加，玩家不能走進車子。
  const allObstacles = [
    ...world.obstacles,
    ...journey.getObstacles(),
    ...mountain.getObstacles(),
    ...phase2Scenery.getObstacles(),
    ...paidParking.getObstacles(),
    // 交通車動態 OBB（2026-12-21 Mo 禁止穿車）：物件參照常駐，
    // coastalLife 每幀更新位置，玩家車／單車／人物共用同一碰撞清單。
    ...coastalLife.getTrafficObstacles(),
  ];

  /**
   * 安全出生點（2026-12-15 Mo：第三人稱人物一進來穿在牆裡）：
   * 所有下車／出門／進場景的生成位置先檢查障礙，落在牆／家具／
   * 車身裡就移到最近的空位，人物永遠不出生在物體裡面。
   * 沙發坐姿與咖啡吧台座位是刻意貼著家具，不走這裡。
   */
  const safeSpawn = (pos: THREE.Vector3, yaw: number): void => {
    const obs = [...allObstacles, vanObstacle(van.x, van.z, van.yaw)];
    const spawnY = getSurfaceHeight(pos.x, pos.z, pos.y > 0 ? pos.y : undefined);
    if (isBlocked(pos.x, pos.z, PERSON_RADIUS, obs, spawnY)) {
      const spot = findFreeSpot(pos.x, pos.z, PERSON_RADIUS, obs, 2.4, spawnY);
      pos = new THREE.Vector3(spot.x, pos.y, spot.z);
    }
    camping.spawnAt(pos, yaw);
  };
  // 移動實體雙向碰撞（Mo）：停放中的單車＋站立騎士是動態障礙，
  // 玩家與露營車都不能穿過；騎乘／牽車／上架時停用（那時玩家就是騎士）。
  const bikeDynObstacle = { x: 9999, z: 9999, radius: 0, label: '單車與騎士' };
  allObstacles.push(bikeDynObstacle);
  atmosphere.setIndoorZones(JOURNEY_INDOOR_ZONES);
  const audio = new CampAudio();

  // 大疆空拍機／360 度環景相機／相簿（2026-12-11 新增器材）
  const drone = new DroneController(scene);
  // 男女主角（2026-12-15 Mo）：主角＝玩家選的性別，夥伴＝另一位。
  // 第三人稱所有場景都看得到人：駕駛座握方向盤、副駕、走路跑步、商店
  // 購物、咖啡吧台、營地互動、空拍機遙控、環景自拍棒；第一人稱藏主角
  // 本人（不擋鏡頭）、夥伴照常出現（副駕／沙發／餐桌旁）。
  let heroGender: HeroGender = (() => {
    try { return localStorage.getItem('mazy-hero-gender') === 'woman' ? 'woman' : 'man'; }
    catch { return 'man'; }
  })();
  const hero = new HeroFigure(scene, heroGender);
  const companion = new HeroFigure(scene, heroGender === 'man' ? 'woman' : 'man');
  let heroActionPose: HeroPose | null = null;
  let heroActionUntil = 0;
  const setHeroGender = (g: HeroGender): void => {
    heroGender = g;
    try { localStorage.setItem('mazy-hero-gender', g); } catch { /* ignore */ }
    void hero.setGender(g);
    void companion.setGender(g === 'man' ? 'woman' : 'man');
    bike.setRiderGender(g);
    for (const [id, gg] of [['btn-hero-man', 'man'], ['btn-hero-woman', 'woman']] as const) {
      const el = document.getElementById(id);
      if (el) {
        el.classList.toggle('selected', gg === g);
        el.setAttribute('aria-pressed', gg === g ? 'true' : 'false');
      }
    }
  };
  // 客廳服飾勾選 → 主角夥伴即時穿戴
  journey.onOutfitChange = (ids) => { hero.setOutfit(ids); companion.setOutfit(ids); bike.setOutfit(ids); };
  hero.setOutfit([...journey.outfit]);
  companion.setOutfit([...journey.outfit]);
  bike.setOutfit([...journey.outfit]);
  // 客廳橢圓選角：個人服裝／隨身裝備確認後選目的地，露營器材到車庫才裝
  document.getElementById('btn-hero-man')?.addEventListener('click', () => { setHeroGender('man'); journey.openOutfitSelection('👨 男主角'); });
  document.getElementById('btn-hero-woman')?.addEventListener('click', () => { setHeroGender('woman'); journey.openOutfitSelection('👩 女主角'); });
  setHeroGender(heroGender);
  const album = new PhotoAlbum();
  const droneRemote = new DroneRemoteUI({
    onPhoto: () => takeDronePhoto(),
    onLand: () => exitDroneMode(false),
    onExit: () => exitDroneMode(true),
    onToggleView: () => toggleDroneView(),
  });
  const albumUI = new AlbumUI(album, {
    onClose: () => {
      paused = false;
    },
  });
  // 打卡明信片：拍照完立刻跳出來的存檔步驟（2026-12-11 Mo 要求）。
  // onClose 只恢復暫停狀態、清掉待處理的照片；真正把照片收進相簿
  // 是 closePostcard() 在關掉之前先做的事（關閉也不會丟掉照片）。
  const postcardUI = new PostcardUI({
    onSaveToAlbum: () => savePostcardToAlbum(),
    onClose: () => {
      // ✕ 直接關閉也要先把照片收進相簿（關閉不丟照片）
      savePostcardToAlbum();
      paused = postcardWasPaused;
      pendingPostcard = null;
    },
  });
  const panoPreview = new PanoPreviewUI({
    onCapture: () => takePanoramaPhoto(),
    onClose: () => closePanoPreview(),
    onToggleView: () => togglePanoView(),
  });

  // Game state
  const state: GameState = {
    screen: 'title',
    score: 0,
    lives: 1,
    mode: 'driving',
    site: 'beach',
    journeyStage: 'none',
    journeySelected: [],
    journeySelectionOpen: false,
    journeyOutfitConfirmed: false,
    journeyLoaded: [],
    journeyCarrying: null,
    journeyDistanceKm: 5,
    journeyPurchased: [],
    selectedGear: 'none',
    tentStyle: camping.tentStyle,
    awningExtended: awning.extended,
    headlightsOn: van.headlightsOn,
    turnSignal: 'off',
    brakeLightsOn: false,
    firewood: 0,
    timePreset: atmosphere.getPreset(),
    timeOfDay: atmosphere.timeOfDay,
    timeText: atmosphere.getFormattedTime(),
    weather: atmosphere.weather,
    weatherLabel: atmosphere.getWeatherLabel(),
    // 遊戲起始固定第一人稱（2026-12-18 Mo：起始感覺最重要）；
    // 功能圖示裡的切換視角照樣能切到第三人稱。
    cameraView: 'first',
    speedKmh: 0,
    locationName: '海岸景觀林道',
    placedCounts: { tent: 0, lantern: 0, chair: 0, table_set: 0, cooking: 0, coffee: 0, campfire: 0, sleeping: 0, cooler: 0, backpack: 0 },
    editingItem: null,
    hoveredItemLabel: null,
    // 擺放／移動預覽即時狀態：HUD 編輯列標題顯示能不能放、為什麼不能放；
    // 只有擺放／移動中才有意義，其他時候一律 valid=true、hint=null。
    placementValid: true,
    placementHint: null,
    litCampfires: 0,
    activeStoves: 0,
    brewedCoffees: 0,
    guitarStrums: 0,
    tasks: { beach: false, tent: false, fire: false, guitar: false, bike: false },
    cabinPower: cabin.power,
    bikeState: bike.state,
    tentLightOn: false,
    tentPadPlaced: true,
    bike: { x: bike.x, y: bike.y, z: bike.z, yaw: bike.yaw },
    player: { x: van.x, y: van.y, z: van.z, yaw: van.yaw },
    van: { x: van.x, y: van.y, z: van.z, yaw: van.yaw },
  };
  let lastNotifiedWeather: WeatherType = atmosphere.weather;

  let paused = false;
  // 管理員選單（Mo 2026-12-25）：主頁淡淡白齒輪，登入後可跳段測試；
  // 本體在下方 adminJump 定義後建立，這裡先宣告供 startGame／
  // returnToTitle 同步齒輪顯示（主頁右上／登入後遊戲中小齒輪）。
  let adminMenu: AdminMenu | null = null;
  let elapsed = 0;
  let overlookMode = false;
  // 現在進的是哪一頂帳篷（tent 模式時才有值；帳篷收起／換位置時裡面的東西跟著帳篷走）。
  let currentTent: PlacedTent | null = null;
  // 正在帳篷裡睡覺（黑場淡入淡出中）：睡覺時不接受移動／互動輸入。
  let sleeping = false;
  // 空拍機拍照：按了拍照鍵後等下一幀渲染完再抓畫面（同一幀內同步 toDataURL
  // 才抓得到剛渲染好的畫面，之後再抓緩衝區已經被清掉了）。
  let pendingDronePhoto = false;
  let pendingViewpointPhoto = false;
  // 打卡明信片待處理的照片：拍完照先不直接進相簿，等玩家在明信片上
  // 點「收入相簿」，或是關掉明信片時自動收進相簿（關閉不會丟掉照片）。
  let pendingPostcard: { kind: AlbumPhotoKind; dataUrl: string; yaw?: number; saved: boolean } | null = null;
  // 明信片跳出來之前遊戲有沒有暫停（正常是沒有）：關掉明信片時恢復成這個狀態。
  let postcardWasPaused = false;
  // 環景相機即時預覽開著時：玩家站著不動、拖動看四面八方，底部器具欄藏起來。
  let panoPreviewOpen = false;
  // 空拍機／環景相機的第三人稱視角：'first' 是設備鏡頭的第一人稱，
  // 'third' 是拉開的第三人稱（看得到設備和玩家在運作）；orbitYaw/Pitch 是
  // 第三人稱時使用者拖曳環繞的角度，離開時重設回 0。
  let droneView: 'first' | 'third' = 'first';
  let droneOrbitYaw = 0;
  let droneOrbitPitch = 0;
  let panoView: 'first' | 'third' = 'first';
  let panoOrbitYaw = 0;
  let panoOrbitPitch = 0;
  // 鳥瞰自訂視角：yaw 不設限可 360 度轉，pitch 控制上下；使用者一拖曳就接手，
  // 不再被每幀的固定鏡頭覆寫，自動掃視也隨之停止。
  let overlookYaw = 0;
  let overlookPitch = 0;
  let overlookUserMoved = false;
  // 主頁環繞視角：yaw 不設限可 360 度轉，pitch 控制高低；使用者一拖曳就接手，
  // 自動緩慢環繞隨之停止，之後停在拖到的角度，回到主選單時才重設回原始取景。
  let titleYaw = 0;
  let titlePitch = 0;
  let titleUserMoved = false;
  // 上次有效轉視角輸入的時間：回正只在放開 2.5 秒後才開始，避免一放開就被拉回前方。
  let lastLookInputAt = 0;
  let isDraggingLook = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  const keys = new Set<string>();
  const focusVec = new THREE.Vector3();
  const vanPosVec = new THREE.Vector3();
  const overlookDirVec = new THREE.Vector3();
  const overlookTargetVec = new THREE.Vector3();
  const tmpRightVec = new THREE.Vector3();
  const UP_VEC = new THREE.Vector3(0, 1, 0);

  const handleLookDelta = (dx: number, dy: number) => {
    if (state.screen !== 'playing' || paused) return;
    lastLookInputAt = performance.now();
    if (overlookMode) {
      overlookYaw -= dx * 0.0024;
      overlookPitch = THREE.MathUtils.clamp(overlookPitch - dy * 0.0022, -0.6, 0.6);
      overlookUserMoved = true;
      return;
    }
    if (panoPreviewOpen && panoView === 'third') {
      // 環景相機第三人稱：拖動是環繞鏡頭，看玩家單手舉起自拍棒的樣子；
      // 拍攝方向（玩家朝向）不動，拍照位置也不變。
      panoOrbitYaw -= dx * 0.003;
      panoOrbitPitch = THREE.MathUtils.clamp(panoOrbitPitch - dy * 0.002, -0.5, 0.7);
      return;
    }
    if (state.mode === 'drone') {
      if (droneView === 'third') {
        // 第三人稱：拖動是環繞鏡頭，看空拍機和玩家；雲台角度不動。
        droneOrbitYaw -= dx * 0.003;
        droneOrbitPitch = THREE.MathUtils.clamp(droneOrbitPitch - dy * 0.002, -0.5, 0.7);
        return;
      }
      // 空拍機飛行中：拖動 FPV 畫面是調整雲台角度（像 DJI App 一樣），
      // 機身方向不動，左右轉向用左搖桿。
      drone.addLookDelta(dx, dy);
      return;
    }
    if (state.mode === 'driving' || state.mode === 'passenger') {
      van.addLookDelta(dx, dy);
    } else if (state.mode === 'biking') {
      bike.addLookDelta(dx, dy);
    } else if (state.mode === 'cabin') {
      cabin.addLookDelta(dx, dy);
    } else if (state.mode === 'tent') {
      currentTent?.interior.addLookDelta(dx, dy);
    } else {
      camping.addLookDelta(dx, dy);
    }
  };

  const syncEditingState = () => {
    const sel = camping.selectedItem;
    state.editingItem = sel
      ? {
          id: sel.id,
          kind: sel.kind,
          label: sel.label,
          moving: camping.isMovingItem,
          interactLabel: camping.getItemInteractLabel(sel),
        }
      : null;
    state.hoveredItemLabel = camping.hoveredItem ? camping.hoveredItem.label : null;
  };

  const setTentStyle = (style: TentStyle) => {
    camping.setTentStyle(style);
    state.tentStyle = style;
    hud.showToast(`已切換帳篷款式：${TENT_STYLE_LABELS[style]}`, 1500);
  };

  const cycleTentStyle = (): TentStyle => {
    const next = camping.cycleTentStyle();
    state.tentStyle = next;
    hud.showToast(`已切換帳篷款式：${TENT_STYLE_LABELS[next]}`, 1500);
    return next;
  };

  const toggleAwning = (): boolean => {
    const ext = awning.toggle();
    state.awningExtended = ext;
    audio.playAwningSound(ext);
    if (ext) {
      state.score += 20;
      hud.showToast('車邊帳緩緩展開，營造車側專屬遮陽休憩空間！');
    } else {
      hud.showToast('車邊帳已平順收起');
    }
    return ext;
  };

  const setAwningExtended = (extended: boolean): void => {
    if (awning.extended === extended) return;
    awning.setExtended(extended);
    state.awningExtended = extended;
    audio.playAwningSound(extended);
  };

  const selectGear = (gear: GearType) => {
    if (state.mode === 'cabin' || state.mode === 'tent') {
      // 車廂底部帶上車設備清單點了要有反應（Mo 2026-12-24）
      hud.showToast('這是帶上車的設備清單 — 走出車廂到露營地，點底部設備就能擺放使用', 2400);
      return;
    }
    if (state.mode !== 'walking' && state.mode !== 'sitting') return;
    // 出門準備中裝備還在貨架上／車上，抵達營地後裝備欄才照舊可用
    if (journey.isActive() && gear !== 'none') {
      hud.showToast('裝備還在準備中 — 照勾選清單取用上車，抵達營地就能用了', 2200);
      return;
    }
    if (journey.stage === 'arrived' && journey.loaded.size > 0 && gear !== 'none') {
      const brought = JOURNEY_ITEMS.some((item) => item.gear === gear && journey.loaded.has(item.id));
      if (!brought) {
        const def = JOURNEY_ITEMS.find((item) => item.gear === gear);
        hud.showToast(`這次沒有帶${def?.label ?? '這樣器材'} — 下次到車庫勾選後再出發`, 2400);
        return;
      }
    }
    // 空拍機／環景相機不是「放地上」的器具，是「拿起來用」的：
    // 不走置放流程，點了直接開遙控器／即時預覽畫面。
    if (gear === 'drone' || gear === 'pano360') {
      if (state.mode !== 'walking') {
        hud.showToast('請先站起來再使用這個器材', 1800);
        return;
      }
      if (gear === 'drone') enterDroneMode();
      else openPanoPreview();
      return;
    }
    if (gear !== 'none') {
      camping.deselectItem();
      syncEditingState();
    }
    camping.placementYawOffset = 0;
    state.selectedGear = gear;
    camping.setGuitarVisible(gear === 'guitar');
    if (gear === 'guitar') {
      const distFire = camping.getNearestLitFireDistance(camera.position.x, camera.position.z);
      const cozyCampNight = atmosphere.nightFactor >= 0.35 || distFire < 14;
      hud.showToast(
        pickText(
          cozyCampNight
            ? '已拿起木吉他 — 溫暖吉他伴奏與輕鬆哼唱緩緩響起 ♪（空白鍵 / 1~6 彈奏）'
            : '已拿起木吉他 — 按空白鍵、點擊或 1~6 彈奏和弦（夜晚或營火旁可享伴奏與哼唱）',
          '已拿起木吉他 — 點畫面或下方和弦彈奏（夜晚或營火旁可享伴奏與哼唱）'
        ),
        3200
      );
    } else if (gear === 'tent') {
      hud.showToast(
        pickText(
          `目前選擇：${TENT_STYLE_LABELS[state.tentStyle]} — 白點指到哪就放哪，拖動畫面瞄準，按 F 或點底部「✓ 擺放」放下 • Q/R 或滾輪旋轉 • Tab 切換帳篷款式`,
          `目前選擇：${TENT_STYLE_LABELS[state.tentStyle]} — 白點指到哪就放哪，拖動畫面瞄準，點底部「✓ 擺放」放下 • 點底部按鈕旋轉，點帳篷款式切換`
        )
      );
    } else if (gear === 'campfire' && state.firewood < 3) {
      hud.showToast('搭建營火需要 3 根木柴，請在海岸與林間撿拾木柴');
    } else {
      // 2026-12-11 置放優化：第一次選器具就講清楚新玩法——白點指哪放哪，
      // 拖動畫面瞄準，點底部大按鈕放下，不用再走路轉身硬喬位置。
      hud.showToast(
        pickText(
          '白點指到哪就放哪 — 拖動畫面瞄準位置，按 F 或點底部「✓ 擺放」放下',
          '白點指到哪就放哪 — 拖動畫面瞄準位置，點底部「✓ 擺放」放下'
        ),
        2800
      );
    }
  };

  // --- 大疆空拍機／360 度環景相機／相簿 ---
  const enterDroneMode = (): void => {
    if (state.screen !== 'playing' || paused || overlookMode) return;
    if (state.mode !== 'walking') return;
    if (albumUI.isOpen()) return;
    // 收起手邊的器具／編輯狀態，空拍機不走置放流程；玩家本人站在原地不動。
    state.selectedGear = 'none';
    camping.deselectItem();
    camping.setGuitarVisible(false);
    syncEditingState();
    drone.takeoff(new THREE.Vector3(camping.x, camping.y, camping.z), camping.yaw);
    state.mode = 'drone';
    // 進來一定是第一人稱 FPV；卡通玩家站在原地拿著遙控器，第三人稱才看得到他。
    droneView = 'first';
    droneOrbitYaw = 0;
    droneOrbitPitch = 0;
    drone.resetThirdPersonCamera();
    droneRemote.setViewMode('first');
    droneRemote.show();
    touchControls.setVisible(false);
    audio.playSwitchClick();
    hud.showToast('🛸 空拍機起飛中 — 左搖桿升降／轉向，右搖桿前後左右，點 📷 拍照', 3400);
  };

  const exitDroneMode = (returnHome = true): void => {
    if (state.mode !== 'drone') return;
    hud.showToast(returnHome ? '🛸 空拍機飛回來降落中…' : '🛸 空拍機降落中…', 2200);
    const done = () => {
      state.mode = 'walking';
      droneRemote.hide();
      touchControls.setVisible(true);
      // 回到走路視角：第三人稱重設回第一人稱，玩家人物藏起來
      droneView = 'first';
      droneOrbitYaw = 0;
      droneOrbitPitch = 0;
      droneRemote.setViewMode('first');
      hud.showToast('空拍機已收回', 1800);
    };
    if (returnHome) drone.returnHome(done);
    else drone.landInPlace(done);
  };

  /** 空拍機第一人稱（FPV）／第三人稱（看得到空拍機和玩家操作遙控器）切換。 */
  const toggleDroneView = (): void => {
    if (state.mode !== 'drone') return;
    droneView = droneView === 'first' ? 'third' : 'first';
    droneOrbitYaw = 0;
    droneOrbitPitch = 0;
    drone.resetThirdPersonCamera();
    droneRemote.setViewMode(droneView);
    hud.showToast(
      droneView === 'third'
        ? '🎥 第三人稱 — 看得到空拍機在空中飛、你在地上操作遙控器'
        : '🎥 第一人稱 — 空拍機鏡頭即時畫面',
      2200
    );
  };

  /** 觀景點拍照：下一幀渲染完抓畫面，跳打卡明信片存相簿（同空拍機流程）。 */
  const takeViewpointPhoto = (): void => {
    if (postcardUI.isOpen() || postcardUI.isBusy()) return;
    pendingViewpointPhoto = true;
    audio.playSwitchClick();
  };

  const takeDronePhoto = (): void => {
    if (state.mode !== 'drone' || !drone.isFlying()) return;
    if (postcardUI.isOpen() || postcardUI.isBusy()) return;
    pendingDronePhoto = true;
    audio.playSwitchClick();
  };

  const openPanoPreview = (): void => {
    if (state.screen !== 'playing' || paused || overlookMode || panoPreviewOpen) return;
    if (state.mode !== 'walking') return;
    if (albumUI.isOpen()) return;
    state.selectedGear = 'none';
    camping.deselectItem();
    camping.setGuitarVisible(false);
    syncEditingState();
    panoPreviewOpen = true;
    document.body.classList.add('pano-preview-open');
    touchControls.setVisible(false);
    // 進來一定是第一人稱即時預覽；第三人稱才看得到玩家單手舉起自拍棒。
    panoView = 'first';
    panoOrbitYaw = 0;
    panoOrbitPitch = 0;
    panoPreview.setViewMode('first');
    panoPreview.show();
    panoPreview.setDirection(compassLabel(camping.yaw));
    audio.playSwitchClick();
    hud.showToast('🌐 環景相機 — 拖動看四面八方，確認好景色再點 📷 拍照', 3400);
  };

  /** 環景相機第一人稱（即時 360° 預覽）／第三人稱（看得到玩家單手舉起自拍棒）切換。 */
  const togglePanoView = (): void => {
    if (!panoPreviewOpen) return;
    panoView = panoView === 'first' ? 'third' : 'first';
    panoOrbitYaw = 0;
    panoOrbitPitch = 0;
    panoPreview.setViewMode(panoView);
    if (panoView === 'third') {
      hud.showToast('🎥 第三人稱 — 看得到你單手舉起自拍棒上的環景相機在拍全景', 2200);
    } else {
      hud.showToast('🎥 第一人稱 — 360° 即時預覽', 2200);
    }
  };

  const closePanoPreview = (): void => {
    if (!panoPreviewOpen) return;
    panoPreviewOpen = false;
    document.body.classList.remove('pano-preview-open');
    touchControls.setVisible(true);
    // 回到走路視角：第三人稱重設回第一人稱，玩家人物藏起來
    panoView = 'first';
    panoOrbitYaw = 0;
    panoOrbitPitch = 0;
    panoPreview.setViewMode('first');
    panoPreview.hide();
  };

  const takePanoramaPhoto = (): void => {
    if (!panoPreviewOpen || state.mode !== 'walking') return;
    if (postcardUI.isOpen() || postcardUI.isBusy()) return;
    // 從玩家眼睛位置拍：空拍機正在天上時先藏起來，不要入鏡；
    // 第三人稱的玩家人物也要藏起來，照片裡不會出現他自己。
    const eye = new THREE.Vector3(camping.x, camping.y + 1.66, camping.z);
    const dataUrl = capturePanorama(renderer, scene, eye, [drone.root, hero.root, companion.root]);
    void showPostcard('pano', dataUrl, camping.yaw);
  };

  // --- 打卡明信片：拍照完立刻跳出來的存檔步驟（2026-12-11 Mo 要求） ---
  // 拍完照不要靜悄悄進相簿：馬上跳一張明信片，遊戲先暫停，
  // 玩家明確點「下載存檔」或「收入相簿」。關掉明信片也不會丟掉照片，
  // 照片會自動收進相簿；關掉後回到原本的狀態（空拍機還在飛就繼續飛，
  // 環景相機還在預覽就繼續預覽）。
  const showPostcard = async (kind: AlbumPhotoKind, dataUrl: string, yaw?: number): Promise<void> => {
    if (postcardUI.isOpen() || postcardUI.isBusy()) return;
    postcardWasPaused = paused;
    paused = true;
    const location = kind === 'viewpoint' ? '📸 山路觀景點' : getLocationName(camping.x, camping.z);
    pendingPostcard = { kind, dataUrl, yaw, saved: false };
    audio.playPlaceGear();
    try {
      await postcardUI.show({ kind, dataUrl, location, takenAt: new Date() });
    } catch {
      // 明信片合成失敗也不要卡住：照片直接收進相簿，遊戲恢復原狀。
      savePostcardToAlbum();
      paused = postcardWasPaused;
      pendingPostcard = null;
      hud.showToast('📷 照片已存進相簿（按鈕選單右邊固定的「相簿」可以看）', 2600);
    }
  };

  /** 明信片上點「收入相簿」：把照片收進相簿，按鈕變成「✓ 已收入相簿」。 */
  /** 渲染完抓待拍照片（空拍/觀景點）：animate 與測試 sim 共用。 */
  const capturePendingPhotos = (): void => {
    if (pendingDronePhoto) {
      pendingDronePhoto = false;
      void showPostcard('drone', renderer.domElement.toDataURL('image/jpeg', 0.88));
    }
    if (pendingViewpointPhoto) {
      pendingViewpointPhoto = false;
      void showPostcard('viewpoint', renderer.domElement.toDataURL('image/jpeg', 0.88));
    }
  };

  const savePostcardToAlbum = (): void => {
    if (!pendingPostcard || pendingPostcard.saved) return;
    album.addPhoto(pendingPostcard.kind, pendingPostcard.dataUrl, pendingPostcard.yaw);
    pendingPostcard.saved = true;
    postcardUI.markSaved();
  };

  /** 關掉明信片：還沒收的照片先自動收進相簿（關閉不會丟掉），再關卡片恢復遊戲。 */
  const closePostcard = (): void => {
    if (!postcardUI.isOpen()) return;
    savePostcardToAlbum();
    postcardUI.close();
  };

  const openAlbum = (): void => {
    if (state.screen !== 'playing' || albumUI.isOpen()) return;
    if (postcardUI.isOpen()) return; // 明信片開著時不要再開相簿
    if (state.mode === 'drone') return; // 飛行中不要開相簿
    if (panoPreviewOpen) closePanoPreview();
    paused = true;
    albumUI.open();
  };

  const closeAlbum = (): void => {
    if (!albumUI.isOpen()) return;
    albumUI.close();
  };

  const selectCampItemByRef = (item: (typeof camping.placedItems)[number] | null): boolean => {
    if (state.mode !== 'walking') return false;
    if (!item) {
      camping.deselectItem();
      syncEditingState();
      return false;
    }
    state.selectedGear = 'none';
    camping.setGuitarVisible(false);
    camping.selectItem(item);
    syncEditingState();
    audio.playSwitchClick();
    hud.showToast(`已選取「${item.label}」— 可移動、旋轉或收回`, 1800);
    return true;
  };

  const selectCampItem = (idOrIndex?: string | number): boolean => {
    if (state.mode !== 'walking' || camping.placedItems.length === 0) return false;
    let item = camping.placedItems[camping.placedItems.length - 1];
    if (typeof idOrIndex === 'string') {
      const found = camping.placedItems.find((i) => i.id === idOrIndex);
      if (!found) return false;
      item = found;
    } else if (typeof idOrIndex === 'number') {
      if (idOrIndex < 0 || idOrIndex >= camping.placedItems.length) return false;
      item = camping.placedItems[idOrIndex];
    }
    return selectCampItemByRef(item);
  };

  const deselectCampItem = (): void => {
    if (!camping.selectedItem) return;
    camping.deselectItem();
    syncEditingState();
    audio.playSwitchClick();
  };

  const startMovingSelectedItem = (): boolean => {
    if (state.mode !== 'walking' || !camping.selectedItem) return false;
    const ok = camping.startMovingSelectedItem();
    if (ok) {
      syncEditingState();
      audio.playSwitchClick();
      hud.showToast(`移動「${camping.selectedItem.label}」— 走動調整位置，${pickText('點擊或按 F 確認', '點「確認位置」')}`, 2200);
    }
    return ok;
  };

  const confirmMoveSelectedItem = (): boolean => {
    if (state.mode !== 'walking' || !camping.isMovingItem || !camping.selectedItem) return false;
    // 確認前用跟畫面上一模一樣的瞄準位置重算一次，避免放下的位置跟預覽不一樣
    camping.updatePlacementPreview('none', true, state.firewood, getPlacementAimRay(), {
      x: van.x,
      z: van.z,
    });
    const label = camping.selectedItem.label;
    const res = camping.confirmMoveSelectedItem();
    if (!res.moved) {
      if (res.reason) hud.showToast(res.reason, 1800);
      return false;
    }
    syncEditingState();
    audio.playPlaceGear();
    hud.showToast(`已將「${label}」移至新位置`, 1600);
    return true;
  };

  const cancelMoveSelectedItem = (): void => {
    if (!camping.isMovingItem) return;
    camping.cancelMoveSelectedItem();
    syncEditingState();
    audio.playSwitchClick();
    hud.showToast('已取消移動，恢復原位', 1400);
  };

  const rotatePlacementOrSelected = (deltaDeg = 30): boolean => {
    if (state.mode !== 'walking') return false;
    const deltaRad = THREE.MathUtils.degToRad(deltaDeg);
    if (camping.selectedItem) {
      camping.rotateSelectedItem(deltaRad);
      audio.playSwitchClick();
      return true;
    }
    if (state.selectedGear !== 'none' && state.selectedGear !== 'guitar') {
      camping.rotatePlacement(deltaRad);
      audio.playSwitchClick();
      return true;
    }
    return false;
  };

  const deleteSelectedCampItem = (): boolean => {
    if (state.mode !== 'walking' || !camping.selectedItem) return false;
    const res = camping.deleteSelectedItem();
    if (!res.deleted || !res.kind) return false;
    state.placedCounts[res.kind] = Math.max(0, state.placedCounts[res.kind] - 1);
    state.litCampfires = camping.campfires.filter((c) => c.lit).length;
    state.activeStoves = camping.cookingStations.filter((s) => s.cooking).length;
    if (res.woodRefund > 0) {
      state.firewood += res.woodRefund;
    }
    if (res.wasSeated) {
      state.mode = 'walking';
    }
    syncEditingState();
    audio.playPickup();
    hud.showToast(
      res.woodRefund > 0
        ? `已收回「${res.label}」到庫存（退還 ${res.woodRefund} 根木柴），可從底部選單再置放`
        : `已收回「${res.label}」到庫存，可從底部選單再置放`,
      1800
    );
    return true;
  };

  const interactWithSelectedItem = (): boolean => {
    const item = camping.selectedItem;
    if (!item || camping.isMovingItem) return false;

    if (item.campfire && !item.campfire.lit) {
      camping.igniteCampfire(item.campfire);
      state.litCampfires = camping.campfires.filter((c) => c.lit).length;
      if (!state.tasks.fire) {
        state.tasks.fire = true;
        state.score += 80;
      }
      audio.playIgniteFire();
      syncEditingState();
      hud.showToast(pickText('營火熊熊燃起！按 G 拿出木吉他享受營火之夜', '營火熊熊燃起！點底部「木吉他」拿出吉他享受營火之夜'));
      return true;
    }
    if (item.cooking) {
      const on = camping.toggleCookingStation(item.cooking);
      state.activeStoves = camping.cookingStations.filter((s) => s.cooking).length;
      audio.playStoveToggle(on);
      syncEditingState();
      if (on) {
        state.score += 15;
        hud.showToast('爐火點燃！鐵鍋香腸與燉鍋正冒著熱氣慢燉中 🍳');
      } else {
        hud.showToast('已關閉戶外炊具爐火');
      }
      return true;
    }
    if (item.coffee) {
      camping.brewCoffee(item.coffee);
      state.brewedCoffees++;
      state.score += 15;
      audio.playCoffeeBrew();
      syncEditingState();
      hud.showToast('手沖咖啡香氣四溢 ☕ 伴著海風細細品嚐！');
      return true;
    }
    const targetChair = item.chair ?? item.linkedChairs?.[0];
    if (targetChair) {
      camping.deselectItem();
      syncEditingState();
      camping.seatedChair = targetChair;
      camping.yaw = targetChair.yaw;
      state.mode = 'sitting';
      hud.showToast(pickText('坐在露營椅上聽著海浪聲 — 按 G 可彈奏木吉他', '坐在露營椅上聽著海浪聲 — 點底部「木吉他」可彈奏'));
      return true;
    }
    return false;
  };

  const strumGuitar = (chordIdx?: number) => {
    if (state.mode !== 'walking' && state.mode !== 'sitting') return;
    if (state.selectedGear !== 'guitar') {
      selectGear('guitar');
      if ((state.selectedGear as GearType) !== 'guitar') return;
    }
    audio.unlock();
    const chord = audio.strumGuitar(chordIdx);
    camping.triggerGuitarStrum(camera);
    state.guitarStrums++;
    state.score += 5;
    if (!state.tasks.guitar) {
      state.tasks.guitar = true;
      state.score += 50;
    }
    hud.showToast(`♪ 彈奏 ${chord.label} (${chord.name})`, 1400);
  };

  const placeCurrentGear = (): boolean => {
    if (state.mode !== 'walking') return false;
    if (state.selectedGear === 'guitar') {
      strumGuitar();
      return true;
    }
    if (state.selectedGear === 'none') return false;

    camping.updatePlacementPreview(
      state.selectedGear,
      true,
      state.firewood,
      getPlacementAimRay(),
      { x: van.x, z: van.z }
    );
    const res = camping.placeGear(state.selectedGear, state.firewood);
    if (!res.placed) {
      if (res.reason) hud.showToast(res.reason);
      return false;
    }

    audio.playPlaceGear();
    state.firewood -= res.woodUsed;
    if (state.selectedGear === 'tent') {
      state.placedCounts.tent++;
      if (!state.tasks.tent) {
        state.tasks.tent = true;
        state.score += 60;
      }
      hud.showToast(`已搭起「${TENT_STYLE_LABELS[state.tentStyle]}」！已幫你選取，點下方按鈕可移動、旋轉或收回`);
    } else if (state.selectedGear === 'lantern') {
      state.placedCounts.lantern++;
      state.score += 25;
      hud.showToast('已擺放營燈 — 已幫你選取，點下方按鈕可移動、旋轉或收回');
    } else if (state.selectedGear === 'chair') {
      state.placedCounts.chair++;
      state.score += 25;
      hud.showToast(pickText('已擺放摺疊椅 — 靠近按 E 入座；已幫你選取，點下方按鈕可移動或旋轉', '已擺放摺疊椅 — 靠近點「坐下歇息」入座；已幫你選取，點下方按鈕可移動或旋轉'));
    } else if (state.selectedGear === 'table_set') {
      state.placedCounts.table_set++;
      state.score += 35;
      hud.showToast(pickText('已擺放露營桌椅組 — 靠近椅子按 E 可入座；已幫你選取，點下方按鈕可編輯', '已擺放露營桌椅組 — 靠近椅子點「坐下歇息」可入座；已幫你選取，點下方按鈕可編輯'));
    } else if (state.selectedGear === 'cooking') {
      state.placedCounts.cooking++;
      state.score += 35;
      hud.showToast(pickText('已架設戶外炊具 — 靠近按 E 點燃爐火；已幫你選取，點下方按鈕可編輯', '已架設戶外炊具 — 靠近點「點燃爐火」；已幫你選取，點下方按鈕可編輯'));
    } else if (state.selectedGear === 'coffee') {
      state.placedCounts.coffee++;
      state.score += 35;
      hud.showToast(pickText('已擺放手沖咖啡器具 — 靠近按 E 手沖咖啡；已幫你選取，點下方按鈕可編輯', '已擺放手沖咖啡器具 — 靠近點「手沖咖啡」；已幫你選取，點下方按鈕可編輯'));
    } else if (state.selectedGear === 'campfire') {
      state.placedCounts.campfire++;
      state.score += 40;
      hud.showToast(pickText('已架好營火木堆！靠近按 E 點燃營火；已幫你選取，點下方按鈕可編輯', '已架好營火木堆！靠近點「點燃營火」；已幫你選取，點下方按鈕可編輯'));
    } else if (state.selectedGear === 'sleeping') {
      state.placedCounts.sleeping++;
      state.score += 25;
      hud.showToast('已鋪好睡袋 — 點下方「躺下休息」啟用；也可移動或旋轉位置');
    } else if (state.selectedGear === 'cooler') {
      state.placedCounts.cooler++;
      state.score += 25;
      hud.showToast('已放好食材冰桶 — 點下方「打開冰桶取食材」啟用');
    } else if (state.selectedGear === 'backpack') {
      state.placedCounts.backpack++;
      state.score += 25;
      hud.showToast('已放好登山背包 — 點下方「打開背包整理用品」啟用');
    }
    // 放下後直接選取剛放好的器具：編輯列留在畫面上，位置不對立刻點「移動」微調，
    // 不用再辛苦點一次小物件；想擺下一個器具時，點底部器具欄就會自動取消選取。
    if (res.placedId) {
      const placedItem = camping.placedItems.find((i) => i.id === res.placedId);
      if (placedItem) {
        camping.selectItem(placedItem);
        syncEditingState();
      }
    }
    state.selectedGear = 'none';
    return true;
  };

  // --- 兩邊前門進出（2026-12-11 Mo 指定：開門直接坐上駕駛座／副駕）---
  // 流程：點門 → 門鉸鏈向外開（動畫）→ 坐下／下車 → 門自動關上。
  // pendingFrontDoor 記住進行中的進出，stepSimulation 每幀檢查門開到位沒；
  // 進行中重複點按不理，進車廂／坐駕駛座等其他流程會取消它並把門關好。
  let pendingFrontDoor: { side: FrontDoorSide; stage: 'enter' | 'exit'; since: number } | null = null;

  const cancelPendingFrontDoor = () => {
    pendingFrontDoor = null;
    van.setFrontDoorOpen('driver', false);
    van.setFrontDoorOpen('passenger', false);
  };

  const spawnOutsideFrontDoor = (side: FrontDoorSide) => {
    // 離開露營車就熄火（2026-12-25 Mo 實測抓到）：上車自動發動，
    // 下車若不熄火，引擎在車外一直運轉，走到車尾取單車被
    // 「熄火停妥才能取下」擋死、車外又沒有鑰匙可關，單車永遠拿不下來。
    van.speed = 0;
    setEngineOn(false);
    const pos = van.getFrontDoorExitPosition(side);
    // 面對露營車（看得到剛下來的門）：駕駛側在左、副駕側在右，朝向相反。
    safeSpawn(pos, van.yaw + (side === 'driver' ? -Math.PI * 0.5 : Math.PI * 0.5));
    camping.deselectItem();
    syncEditingState();
    state.mode = 'walking';
    state.selectedGear = 'none';
    camping.setGuitarVisible(false);
    setTouchGamepadForMode('walking', handleLookDelta);
  };

  const exitVan = () => {
    if (state.mode !== 'driving' || pendingFrontDoor) return;
    // 駕駛隨時下車（2026-12-26 Mo）：停妥熄火就能下車，不設地點
    // 限制——舊版公路段只准商店／海岸／家前／智慧場下車，停車場
    // 裡甚至沒有下車鍵，駕駛座怎麼按都出不來。按了就停穩熄火開門；
    // 自動駕駛中按先取消自動駕駛，人下車車不會自己跑掉。
    if (autopilot.status !== 'off') cancelAutopilot();
    van.speed = 0;
    if (journey.stage === 'garage') journey.setChecklistVisible(true);
    // 開駕駛座側前門下車：門先打開，人再站到門外，門自動關上。
    van.setFrontDoorOpen('driver', true);
    pendingFrontDoor = { side: 'driver', stage: 'exit', since: performance.now() };
    audio.playDoor();
  };

  // 車鑰匙引擎開關（2026-12-21 Mo）：上車／自動駕駛／自動停車
  // 自動發動，停妥後可由 CarPlay 車控或白點提示熄火；行駛中
  // 不准熄火，自動駕駛與停車流程不被打斷。
  let engineOn = false;
  const setEngineOn = (on: boolean, announce = true): boolean => {
    if (!on && (Math.abs(van.speed) > 0.3 || autopilot.status === 'driving')) {
      if (announce) hud.showToast('🔑 行駛中不能熄火 — 先停妥再關引擎', 2600);
      return false;
    }
    if (engineOn === on) return true;
    engineOn = on;
    van.engineOn = on;
    audio.playSwitchClick();
    if (announce) hud.showToast(on ? '🔑 車鑰匙轉動 — 引擎發動，儀表亮起' : '🔑 車鑰匙關閉 — 引擎熄火', 2800);
    return true;
  };
  const toggleEngine = (): void => { setEngineOn(!engineOn); };
  const enterVan = () => {
    if (state.mode === 'driving') return;
    // 車庫隨時可坐上駕駛座操作（2026-12-13 Mo）；清單未裝完只擋開車出發，
    // 在駕駛更新迴圈把車擋在捲門前並提示，不擋進去坐。
    cancelPendingFrontDoor();
    closeLightPanel();
    if (journey.stage === 'garage') journey.setChecklistVisible(false);
    if (state.mode === 'biking') {
      bike.dismount();
    }
    camping.deselectItem();
    syncEditingState();
    camping.seatedChair = null;
    state.mode = 'driving';
    setEngineOn(true); // 開門上車轉鑰匙發動
    // 坐上駕駛座就切第一人稱：車燈／方向燈／雙閃開關和手煞車拉把都在
    // 駕駛座面板上，底部面板已拿掉，留在第三人稱會看不到也按不到，
    // 就像坐不進去一樣（2026-12-11 Mo 實測回報）。初始進遊戲仍是
    // 第三人稱看整台車（startGame 自己設定），切換視角按鈕照樣能切回去。
    state.cameraView = 'first';
    // 坐下先微低頭看向面板：開關列在儀表右下方、手煞車拉把在面板下方，
    // 第一眼就看得到；開動後 recenterLook 會慢慢回正看路。
    // headLookYaw 負值是看向右邊（lookDir.x = -sin(yaw)）。
    van.headLookYaw = -0.18;
    van.headLookPitch = -0.28;
    state.selectedGear = 'none';
    camping.setGuitarVisible(false);
    audio.playDoor();
    setTouchGamepadForMode('driving', handleLookDelta);
    const reminder = departureReminder();
    const packShown = journey.stage !== 'garage' && maybeShowDeparturePack();
    hud.showToast(
      journey.stage === 'garage' && !journey.allLoaded()
        ? '坐在駕駛座 — 儀表、CarPlay、車控都能操作，裝完清單才能出發'
        : packShown
          ? '🧺 營地還有裝備沒收 — 看清單決定一鍵收回或堅持出發'
          : reminder
            ? reminder
            : pickText('回到駕駛座 — WASD 自由駕駛探索海岸，換營地就開山路，CarPlay 導航中', '回到駕駛座 — 左下搖桿自由駕駛探索海岸，換營地就開山路，CarPlay 導航中'),
      reminder ? 4200 : 2600
    );
  };

  const enterPassenger = () => {
    if (state.mode === 'passenger') return;
    if (journey.stage === 'garage') journey.setChecklistVisible(false);
    cancelPendingFrontDoor();
    closeLightPanel();
    if (state.mode === 'biking') {
      bike.dismount();
    }
    camping.deselectItem();
    syncEditingState();
    camping.seatedChair = null;
    state.mode = 'passenger';
    state.cameraView = 'first';
    // 副駕坐下看向前方風景，微微偏向駕駛座那邊看得到儀表和 CarPlay。
    van.headLookYaw = 0.14;
    van.headLookPitch = -0.05;
    state.selectedGear = 'none';
    camping.setGuitarVisible(false);
    audio.playDoor();
    setTouchGamepadForMode('passenger', handleLookDelta);
    hud.showToast('坐上副駕駛座 — 點 CarPlay 螢幕就能操作音樂／導航／車控，也能看風景');
  };

  const exitPassenger = () => {
    if (state.mode !== 'passenger' || pendingFrontDoor) return;
    if (journey.stage === 'garage') journey.setChecklistVisible(true);
    van.setFrontDoorOpen('passenger', true);
    pendingFrontDoor = { side: 'passenger', stage: 'exit', since: performance.now() };
    audio.playDoor();
  };

  /** 靠近前門點按：門打開後直接坐上駕駛座／副駕，坐下門自動關上。 */
  const enterFrontDoor = (side: FrontDoorSide) => {
    if (state.mode !== 'walking' || pendingFrontDoor) return;
    // 未結帳購物籃提醒（不擋上車，籃子保留回店可續結）
    for (const st of HIGHWAY_STORES) {
      const t = journey.cartTotals(st.id);
      if (t.count) hud.showToast(`🧺 ${st.shortName}購物籃還有 ${t.count} 樣 NT$${t.total} 未結帳 — 回櫃檯結帳才會進庫存`, 4200);
    }
    cancelPendingSlidingDoor();
    journey.hideGearSelectionPanel();
    van.setFrontDoorOpen(side, true);
    pendingFrontDoor = { side, stage: 'enter', since: performance.now() };
    audio.playDoor();
  };

  /** 每幀檢查前門進出流程：門開到位就坐下／下車，然後把門關上。 */
  const processPendingFrontDoor = () => {
    if (!pendingFrontDoor) return;
    const { side, stage, since } = pendingFrontDoor;
    // 保底（2026-12-25 全面檢修）：iPad 忙碌時門動畫可能遲遲不到位，
    // pending 卡住會擋掉之後所有車門（點什麼都打不開）。超過 1.8 秒
    // 直接完成進出，不讓一次卡住變成整台車不能用。
    if (van.frontDoorOpenAlpha(side) < 0.92 && performance.now() - since < 1800) return;
    pendingFrontDoor = null;
    if (stage === 'enter') {
      if (side === 'driver') enterVan();
      else enterPassenger();
    } else {
      spawnOutsideFrontDoor(side);
      hud.showToast(
        side === 'driver'
          ? pickText('已停妥露營車 — 1~7 擺放營地裝備，點擊已擺放物件可移動／旋轉／收回', '已停妥露營車 — 點底部裝備列擺放營地裝備，點已擺放物件可移動／旋轉／收回')
          : '已從副駕下車'
      );
    }
    van.setFrontDoorOpen(side, false);
    audio.playDoor();
  };

  const enterCabinNow = () => {
    if (state.mode === 'cabin') return;
    cancelPendingFrontDoor();
    if (state.mode === 'driving' || state.mode === 'passenger') {
      van.speed = 0;
    } else if (state.mode === 'biking') {
      bike.dismount();
    }
    camping.deselectItem();
    syncEditingState();
    camping.seatedChair = null;
    state.selectedGear = 'none';
    camping.setGuitarVisible(false);
    if (journey.stage === 'garage') journey.setChecklistVisible(false);
    cabin.enterCabin();
    state.mode = 'cabin';
    audio.playDoor();
    setTouchGamepadForMode('cabin', handleLookDelta);
    hud.showToast('進入露營車車廂 — 探索電力控制面板、車內燈光觸控盤、雙層床、流理台與視聽設備');
  };

  const exitCabinNow = () => {
    if (state.mode !== 'cabin') return;
    // 走出車廂離開露營車同樣熄火（同 spawnOutsideFrontDoor），
    // 車外取單車才不會被引擎運轉擋住。
    van.speed = 0;
    setEngineOn(false);
    closeLightPanel();
    cabin.standUp();
    const doorPos = van.getDoorExitPosition();
    // 出車廂回望剛出來的滑門（與副駕下車同朝向）；舊朝向背對車門，
    // 在車庫正好面對停放的另一台車，像從舊車出來（2026-12-24 Mo）。
    safeSpawn(doorPos, van.yaw + Math.PI * 0.5 - 0.2); // 斜向回望自車滑門＋車側，不正對黑玻璃也不面對停放車
    camping.deselectItem();
    syncEditingState();
    state.mode = 'walking';
    if (journey.stage === 'garage') journey.setChecklistVisible(true);
    audio.playDoor();
    setTouchGamepadForMode('walking', handleLookDelta);
    hud.showToast('已走出露營車車廂');
  };

  // --- 後車廂側滑門（2026-12-12 Mo 指定：不要靠近自動打開）---
  // 跟前門一樣：白點指到滑門或靠近滑門才產生打開指令，點按才開門；
  // 門開到位才進／出車廂，進出後門自動關上。車內互通（副駕進車廂、
  // 車廂坐駕駛座）不經過滑門，直接切換。
  let slidingDoorOpen = false;
  let pendingSlidingDoor: { stage: 'enter' | 'exit'; since: number } | null = null;

  const cancelPendingSlidingDoor = () => {
    pendingSlidingDoor = null;
    slidingDoorOpen = false;
  };

  const enterCabin = () => {
    if (state.mode === 'cabin' || pendingSlidingDoor) return;
    if (state.mode === 'walking' || state.mode === 'biking') {
      cancelPendingFrontDoor();
      slidingDoorOpen = true;
      pendingSlidingDoor = { stage: 'enter', since: performance.now() };
      audio.playDoor();
      return;
    }
    enterCabinNow();
  };

  const exitCabin = () => {
    if (state.mode !== 'cabin' || pendingSlidingDoor) return;
    slidingDoorOpen = true;
    pendingSlidingDoor = { stage: 'exit', since: performance.now() };
    audio.playDoor();
  };

  // 駕駛座往回看後座／後艙（2026-12-22 Mo）：白點真的朝向車尾時，
  // 停妥且引擎熄火才顯示「走到後艙活動」；引擎運轉或車還在動就
  // 明確禁止，不能一邊啟動一邊離開駕駛座。headLookYaw 可 360°，
  // 用 cos 判斷朝向：cos < -0.55 代表視線已明確轉向後半部車廂。
  const driverLookingRear = (): boolean =>
    state.mode === 'driving' && state.cameraView === 'first' &&
    Math.cos(van.headLookYaw) < -0.55;
  const driverCanWalkToCabin = (): boolean =>
    driverLookingRear() && !engineOn && Math.abs(van.speed) < 0.3 &&
    !pendingFrontDoor && !pendingSlidingDoor;
  const walkDriverToCabin = (): boolean => {
    if (!driverLookingRear()) return false;
    if (!driverCanWalkToCabin()) {
      hud.showToast(
        engineOn
          ? '🔑 引擎運轉中不能離開駕駛座走去後艙 — 先停妥熄火'
          : '🚐 車還沒停穩，不能走去後艙 — 先停妥再熄火',
        2800,
      );
      return false;
    }
    enterCabin();
    hud.showToast('🏠 已從駕駛座走到後艙 — 可在車內活動，搖桿走動、白點操作設備', 3200);
    return true;
  };

  /** 每幀檢查滑門進出流程：門開到位就進／出車廂，然後把門關上。 */
  const processPendingSlidingDoor = () => {
    if (!pendingSlidingDoor) return;
    if (cabin.slidingDoorAlpha < 0.92 && performance.now() - pendingSlidingDoor.since < 1800) return;
    const stage = pendingSlidingDoor.stage;
    pendingSlidingDoor = null;
    if (stage === 'enter') enterCabinNow();
    else exitCabinNow();
    slidingDoorOpen = false;
    audio.playDoor();
  };

  // --- 帳篷內部第一人稱（2026-12-11 新增）---
  const enterTent = (tent?: PlacedTent) => {
    if (state.mode !== 'walking' || sleeping) return;
    const target = tent ?? camping.getNearestTentDoor(camping.x, camping.z)?.tent;
    if (!target) return;
    camping.deselectItem();
    syncEditingState();
    camping.seatedChair = null;
    state.selectedGear = 'none';
    camping.setGuitarVisible(false);
    currentTent = target;
    target.interior.enter();
    state.mode = 'tent';
    state.tentLightOn = target.interior.lightOn;
    state.tentPadPlaced = target.interior.padPlaced;
    audio.playDoor();
    setTouchGamepadForMode('tent', handleLookDelta);
    hud.showToast('進入帳篷 — 睡墊、睡袋、充氣椅與營燈都在裡面，白點指到什麼就能用什麼');
  };

  const exitTent = () => {
    if (state.mode !== 'tent' || !currentTent) return;
    const interior = currentTent.interior;
    interior.standUp();
    // 走出到門口外面 1.0m，面對帳篷（看得到剛剛出來的帳篷）。
    const doorPos = interior.getDoorWorldPosition(new THREE.Vector3());
    const doorOut = interior.getDoorOutDirection(new THREE.Vector3());
    const exitPos = new THREE.Vector3(
      doorPos.x + doorOut.x * 1.0,
      doorPos.y,
      doorPos.z + doorOut.z * 1.0
    );
    const faceYaw = Math.atan2(doorOut.x, doorOut.z);
    safeSpawn(exitPos, faceYaw);
    camping.deselectItem();
    syncEditingState();
    currentTent = null;
    state.mode = 'walking';
    state.tentLightOn = false;
    audio.playDoor();
    setTouchGamepadForMode('walking', handleLookDelta);
    hud.showToast('已走出帳篷');
  };

  /** 帳篷裡的睡墊鋪好／收起：收起來時睡袋也跟著收（睡袋要鋪在睡墊上）。 */
  const toggleTentPad = (): boolean => {
    if (state.mode !== 'tent' || !currentTent) return false;
    const placed = currentTent.interior.togglePad();
    state.tentPadPlaced = placed;
    audio.playSwitchClick();
    hud.showToast(placed ? '睡墊已鋪好 — 睡袋也鋪上去了' : '睡墊已收起來', 1800);
    return placed;
  };

  /** 帳篷裡的營燈＋燈串開關：沒電（電池 ≤1%）就開不起來，跟車內照明同一顆電池。 */
  const toggleTentLight = (): boolean => {
    if (state.mode !== 'tent' || !currentTent) return false;
    const interior = currentTent.interior;
    if (!interior.lightOn && cabin.power.batteryPercent <= 1) {
      hud.showToast('電池快沒電了，先讓太陽能充一下電再開營燈', 2200);
      return false;
    }
    const on = interior.toggleLight();
    state.tentLightOn = on;
    audio.playSwitchClick();
    hud.showToast(on ? '帳篷營燈和燈串已開啟 — 暖暖的光灑滿帳篷' : '帳篷營燈和燈串已關閉', 1500);
    return on;
  };

  /** 鑽進睡袋睡一覺：黑場淡出 → 時間跳到隔天清晨 → 淡入，醒來還在帳篷裡。 */
  const sleepInTent = async () => {
    if (state.mode !== 'tent' || !currentTent || sleeping) return;
    if (!currentTent.interior.padPlaced) {
      hud.showToast('睡墊還沒鋪好，先鋪好睡墊再睡', 2000);
      return;
    }
    sleeping = true;
    keys.clear();
    touchControls.resetInputs();
    await sleepFadeToBlack(true, 900);
    atmosphere.setPreset('dawn', true);
    state.timeOfDay = Number(atmosphere.timeOfDay.toFixed(4));
    state.timePreset = atmosphere.getPreset();
    state.timeText = atmosphere.getFormattedTime();
    state.weather = atmosphere.weather;
    state.weatherLabel = atmosphere.getWeatherLabel();
    lastNotifiedWeather = atmosphere.weather;
    sleeping = false;
    await sleepFadeToBlack(false, 1200);
    hud.showToast('一覺醒來，天亮了！帳篷外的鳥鳴和陽光正好', 2800);
  };

  // --- Phase 2: campsite-to-campsite by driving the mountain road ---
  // Mo chose B (2026-12-13): jump/teleport between sites is fully removed —
  // no context key, no sign action, no J key, no menu shortcut. The only
  // way between the beach and the summit is the winding mountain road.
  const BEACH_PARK = { x: 2.0, z: 21.5 };
  /** Navigation to the other campsite, distance measured along the route:
   *  to the mountain-road junction, then arc length along the switchbacks
   *  (and the mirror image downhill), so the number decreases steadily
   *  instead of straight-line distance bouncing around the hairpins. */
  const navRoute = (): { destName: string; distanceM: number; onMountainRoad: boolean; arc: number } => {
    const toMountain = state.site === 'beach';
    const prog = getMountainRoadProgress(van.x, van.z);
    const [jx, jz] = MOUNTAIN_ROAD_POINTS[0];
    const [ex, ez] = MOUNTAIN_ROAD_POINTS[MOUNTAIN_ROAD_POINTS.length - 1];
    const endToPark = Math.hypot(ex - MOUNTAIN_PARK.x, ez - MOUNTAIN_PARK.z);
    const junctionToBeach = Math.hypot(jx - BEACH_PARK.x, jz - BEACH_PARK.z);
    let distanceM: number;
    if (toMountain) {
      distanceM = prog.dist < 9
        ? MOUNTAIN_ROAD_LENGTH - prog.arc + endToPark
        : Math.hypot(van.x - jx, van.z - jz) + MOUNTAIN_ROAD_LENGTH + endToPark;
    } else {
      // In the mountain area (or on the road) count arc back to the
      // junction, then the coastal leg; once back on the coast the
      // straight leg to the beach park is the same number at the junction.
      distanceM = prog.dist < 14 || van.z < -20
        ? prog.arc + junctionToBeach
        : Math.hypot(van.x - BEACH_PARK.x, van.z - BEACH_PARK.z);
    }
    return {
      destName: toMountain ? '山頂露營場' : '金黃海岸沙灘',
      distanceM: Math.max(0, distanceM),
      onMountainRoad: prog.dist < 6,
      arc: prog.arc,
    };
  };

  /** Reminder shown when sitting in the driver seat with gear still out:
   *  placed gear stays at the current campsite (never lost or duplicated),
   *  so the player can pack it first or come back for it. */
  /** 未收清單（逐件列名）：已置放裝備＋車邊帳＋未掛架單車。 */
  /** 單車只認本趟清單：沒勾選沒帶就 absent，舊代碼不能在營地把車變出來。 */
  const syncBikePresence = (): void => {
    if (journey.loaded.has('bike')) {
      if (bike.state === 'absent') bike.attachToRack();
      else if (bike.state === 'parked' && Math.hypot(bike.x - van.x, bike.z - van.z) > 30) bike.attachToRack();
    } else if (journey.stage !== 'none' && journey.stage !== 'garage' && journey.stage !== 'sofa' && journey.stage !== 'living') {
      if (state.mode !== 'biking') bike.setAbsent();
    }
  };

  const departureItems = (): string[] => {
    syncBikePresence();
    if (journey.isActive()) return [];
    const items = camping.placedItems.map((i) => `${i.label}（還擺在營地）`);
    if (awning.extended) items.push('車邊帳（還沒收）');
    if (journey.loaded.has('bike') && bike.state !== 'racked') items.push('登山車（還沒掛回車尾架）');
    return items;
  };
  const departureReminder = (): string | null => {
    const items = departureItems();
    if (items.length === 0) return null;
    const nav = navRoute();
    return `出發換營地提醒：${items.join('、')} — 裝備會留在原營地不會遺失，下車收好再開山路；CarPlay 已導航往${nav.destName}，沿路約 ${Math.round(nav.distanceM)} 公尺`;
  };
  /** 一鍵全部收回庫存：逐件走既有 deleteSelectedItem（帳篷/桌椅/營火退木柴
   *  等清理邏輯全沿用），車邊帳收起、單車掛回車尾架。 */
  let departurePackDismissedFor = '';
  const collectAllGear = (): number => {
    let count = 0;
    while (camping.placedItems.length > 0) {
      camping.selectItem(camping.placedItems[0]);
      const res = camping.deleteSelectedItem();
      if (!res.deleted || !res.kind) break;
      state.placedCounts[res.kind] = Math.max(0, state.placedCounts[res.kind] - 1);
      if (res.woodRefund > 0) state.firewood += res.woodRefund;
      count++;
    }
    state.litCampfires = camping.campfires.filter((c) => c.lit).length;
    state.activeStoves = camping.cookingStations.filter((c) => c.cooking).length;
    syncEditingState();
    if (awning.extended) {
      awning.setExtended(false);
      state.awningExtended = false;
      count++;
    }
    if (journey.loaded.has('bike') && bike.state !== 'racked') {
      bike.attachToRack();
      state.bikeState = bike.state;
      count++;
    }
    departurePackDismissedFor = '';
    return count;
  };
  const departurePackUI = new DeparturePackUI({
    onCollectAll: () => {
      const n = collectAllGear();
      departurePackUI.hide();
      audio.playPickup();
      const nav = navRoute();
      hud.showToast(`🧺 已一鍵收好 ${n} 樣裝備回庫存 — 開山路去${nav.destName}，沿路約 ${Math.round(nav.distanceM)} 公尺，到營地從底部選單再擺出來`, 4200);
    },
    onInsist: () => {
      departurePackUI.hide();
      departurePackDismissedFor = state.site;
      const nav = navRoute();
      hud.showToast(`🚐 好，裝備留在${state.site === 'beach' ? '海邊' : '山頂'}營地（不會遺失，回來還在）— 往${nav.destName}沿路約 ${Math.round(nav.distanceM)} 公尺`, 4200);
    },
    onClose: () => {
      departurePackUI.hide();
      departurePackDismissedFor = state.site;
      hud.showToast('🧺 先下車自己慢慢收，收好再上車出發', 2600);
    },
  });
  /** 坐上駕駛座時若有未收裝備，跳收拾清單（同營地堅持/關閉過就不再吵，
   *  換到另一營地或裝備全收後重置）。回傳是否有跳清單。 */
  const maybeShowDeparturePack = (): boolean => {
    const items = departureItems();
    if (items.length === 0) {
      departurePackDismissedFor = '';
      return false;
    }
    if (departurePackDismissedFor === state.site) return false;
    const nav = navRoute();
    departurePackUI.show(items, nav.destName, nav.distanceM);
    return true;
  };

  // --- 自動駕駛（2026-12-13 Mo）：儀表板🤖按鈕 → CarPlay 路線地圖設定
  // 目的地／停靠點／速度 → 沿公路（全家／7-Eleven／機器人咖啡停靠）或
  // 山路（海邊⇄山頂）自動行駛。控制器在 autopilot.ts，輸出油門／方向
  // 給既有 van.update，碰撞護欄全沿用；手動操作立即接管取消。 ---
  type AutopilotDest = 'beach' | 'mountain' | 'coastal' | 'home';
  const autopilot = {
    status: 'off' as 'off' | 'driving' | 'paused',
    dest: 'beach' as AutopilotDest,
    stops: new Set<string>(),
    speedMode: 'normal' as AutopilotSpeedMode,
    route: null as AutopilotRoute | null,
    arcs: [] as number[],
    nextStopIdx: 0,
    remainingM: 0,
    nextStopName: null as string | null,
    pausedStopName: null as string | null,
    pausedInStall: false, // 暫停停靠是否已停入停車格（格內不用雙閃）
    context: 'none' as AutopilotOverlayState['context'],
    progressArc: 0,
    reversing: false,
  };
  // 車庫內選家前停車格自動停車：即使器材還沒裝完，也要先開捲門
  // 出庫停入格子（2026-12-18 Mo：自動駕駛可出、自動停車格門沒開卡住）。
  let garageAutoParkExit = false;


  // --- 家前收費停車場（2026-12-17 Mo）：進場計次 NT$30，出場未繳費
  // 閘門不抬桿。停在格內（車頭朝西）再自動停其他格／自動駕駛離場時，
  // 必須先倒車出格到通道再轉向，不能在格內掉頭硬擠（Mo 實測卡住）。
  const HOME_PARK_FEE = 30;
  let homeParkSession: { enteredAt: number; paid: boolean } | null = null;
  let homeParkFeeNoticeAt = -99;
  const inHomeParking = (x: number, z: number): boolean =>
    x > 177.5 && x < 202.4 && z > -31 && z < -7.8;
  const homeParkFeeDue = (): boolean => !!homeParkSession && !homeParkSession.paid;
  /** 車目前停在家前哪一格（車頭朝西、格內）；不在格內回 -1。 */
  const homeStallIndexAt = (): number => {
    if (van.x > 189.6 || van.x < 179) return -1;
    const fwdX = -Math.sin(van.yaw);
    if (fwdX > -0.72) return -1; // 車頭要朝西才是停入格的姿態
    let best = -1; let bestD = 1.95;
    HOME_PARK_STALL_Z.forEach((zc, i) => {
      const d = Math.abs(van.z - zc);
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  };
  /** 圓弧路徑點（不含起點、含終點），角度以 x=cx+r·cos、z=cz+r·sin 計。 */
  const homeArcPts = (cx: number, cz: number, r: number, a0: number, a1: number,
    opts: Partial<RoutePoint> = {}): RoutePoint[] => {
    const pts: RoutePoint[] = [];
    const n = Math.max(4, Math.round(Math.abs(a1 - a0) / (Math.PI / 12)));
    for (let i = 1; i <= n; i++) {
      const a = a0 + (a1 - a0) * (i / n);
      pts.push({ x: cx + r * Math.cos(a), z: cz + r * Math.sin(a), maxSpeed: 1.0, ...opts });
    }
    return pts;
  };
  /** 倒車出格到通道，再前進弧線轉到西側通道車道（x=190.5）朝 t 方向行駛。
   *  t=+1 朝 z+（1 號格側）、t=-1 朝 z-（5 號格側）。 */
  const homeExitStallPts = (curZ: number, t: number): RoutePoint[] => [
    { x: 194.3, z: curZ, reverse: true, halt: true, maxSpeed: 0.9 },
    ...homeArcPts(194.3, curZ + t * 3.8, 3.8, -t * Math.PI / 2, -t * Math.PI),
  ];
  /** 格與格互轉：倒車出格 → 通道轉向 → 弧線入目標格停正置中。
   *  相鄰格用 S 形車道變換（倒出後前進斜入鄰格），間隔兩格以上
   *  走西側通道車道直行再弧線入格，全程不穿圍籬／鄰車。 */
  const homeStallToStallPts = (curZ: number, targetZ: number): RoutePoint[] => {
    const t = Math.sign(targetZ - curZ) || 1;
    const diff = Math.abs(targetZ - curZ);
    if (diff < 5) {
      // 相鄰格：倒車出格停穩，前進 S 形先對正目標格軸線（格口外
      // 4.3m 處車身已朝西），再直線拉正入格。舊版 S 形一路斜入
      // 格中心，停妥還斜 4–6°（2026-12-20 稽核 B）。
      const pts: RoutePoint[] = [{ x: 194.3, z: curZ, reverse: true, halt: true, maxSpeed: 0.9 }];
      const p0 = { x: 194.3, z: curZ }, p1 = { x: 189.0, z: curZ };
      const p2 = { x: 189.5, z: targetZ };
      const p3 = { x: HOME_PARK_STALL_X + 4.3, z: targetZ };
      for (let i = 1; i <= 14; i++) {
        const u = i / 14, v = 1 - u;
        pts.push({
          x: v * v * v * p0.x + 3 * v * v * u * p1.x + 3 * v * u * u * p2.x + u * u * u * p3.x,
          z: v * v * v * p0.z + 3 * v * v * u * p1.z + 3 * v * u * u * p2.z + u * u * u * p3.z,
          maxSpeed: 0.85,
        });
      }
      // 直線拉正段：停靠點略深於格中心 0.3m，末點越過承接拉正蠕行
      pts.push({ x: HOME_PARK_STALL_X + 2.0, z: targetZ, maxSpeed: 0.7 });
      pts.push({ x: HOME_PARK_STALL_X - 0.3, z: targetZ, maxSpeed: 0.6 });
      pts.push({ x: HOME_PARK_STALL_X - 1.6, z: targetZ, maxSpeed: 0.55 });
      return pts;
    }
    // 入格弧半徑 4.2m＋末段直行拉正（弧末端在格中心，停妥斜約 5°；
    // 停靠點改在格中心西 0.3m、末點越過，車身在直線段拉正再停）
    return [
      ...homeExitStallPts(curZ, t),
      { x: HOME_PARK_STALL_X + 4.2, z: targetZ - t * 4.2, maxSpeed: 1.1 },
      ...homeArcPts(HOME_PARK_STALL_X, targetZ - t * 4.2, 4.2, 0, t * Math.PI / 2),
      { x: HOME_PARK_STALL_X - 0.3, z: targetZ, maxSpeed: 0.6 },
      { x: HOME_PARK_STALL_X - 1.6, z: targetZ, maxSpeed: 0.55 },
    ];
  };
  /** 從格內離場到閘門外（x=208、車頭朝東）：倒車出格 → 西側通道 →
   *  場內迴轉到東側通道 → 閘門前繳費停靠點 → 穿閘門出場。
   *  回傳路徑點與繳費停靠點索引（未繳費時自動駕駛在此停穩等繳費）。 */
  const homeExitLotPts = (curZ: number): { pts: RoutePoint[]; payIdx: number } => {
    const t = curZ > -19.4 ? -1 : 1; // 先朝閘門所在的場中央轉向
    const cornerZ = t < 0 ? -23.8 : -15.0;
    const pts: RoutePoint[] = [
      ...homeExitStallPts(curZ, t),
      { x: 190.5, z: cornerZ, maxSpeed: 0.95 },
      // 場內迴轉（半徑 3.6m、慢速）到東側通道，避開北東角販賣機
      ...homeArcPts(194.1, cornerZ, 3.6, Math.PI, t < 0 ? Math.PI * 2 : 0),
      { x: 197.7, z: -19.4 + t * 3.8, maxSpeed: 0.85 },
    ];
    const payIdx = pts.length - 1;
    pts.push(
      ...homeArcPts(201.5, -19.4 + t * 3.8, 3.8, Math.PI, Math.PI + t * Math.PI / 2, { maxSpeed: 0.8 }), // 弧末端對正閘門 z=-19.4
      { x: 201.35, z: -19.4, maxSpeed: 1.1 }, // 路口轉彎起點，呼叫端再轉入正確車道／車庫
    );
    return { pts, payIdx };
  };


  // --- 合格駕駛路線幾何（2026-12-19 Mo）：到路口／閘口旁邊才轉彎，
  // 不斜切馬路；轉彎用二次貝茲弧，起訖切線分別沿車道與出入口。 ---
  const bezierTurnPts = (
    p0: { x: number; z: number }, corner: { x: number; z: number },
    p2: { x: number; z: number }, opts: Partial<RoutePoint> = {}, n = 8,
  ): RoutePoint[] => {
    const pts: RoutePoint[] = [];
    for (let i = 1; i <= n; i++) {
      const u = i / n, v = 1 - u;
      pts.push({
        x: v * v * p0.x + 2 * v * u * corner.x + u * u * p2.x,
        z: v * v * p0.z + 2 * v * u * corner.z + u * u * p2.z,
        maxSpeed: 1.1, ...opts,
      });
    }
    return pts;
  };
  /** 對面商店接近（2026-12-20 稽核 B 全家／咖啡撞牆角）：沿正確
   *  車道開到店前出入口旁邊才左轉橫越到走道外側，再右轉沿走道
   *  行駛到倒車定位點（staging，車身沿路方向）。舊版橫越點設在
   *  走道靠店一側（staging.x + side*3），第二段貝茲必須回頭往
   *  公路方向鉤回定位點，車衝到店牆邊貼牆挪移、累計轉向 565°。
   *  新版橫越點在走道靠路一側（staging.x - side*3.5），兩段弧
   *  S 形順向銜接，全程不越過走道中心、不貼店牆；全家／咖啡
   *  去程與 7-Eleven 回程（對面接近）共用同一條幾何。 */
  const oppositeStoreApproachPts = (
    staging: { x: number; z: number }, laneX: number, side: number, dirZ: number,
    fromZ: number,
  ): RoutePoint[] => {
    const entranceZ = staging.z - dirZ * 7; // 出入口橫越線在定位點前 7m
    const midX = staging.x - side * 3.5; // 走道靠路一側，不越走道中心
    const r1 = Math.abs(laneX - midX);
    const pts: RoutePoint[] = [];
    if (dirZ * (entranceZ - dirZ * (r1 + 10) - fromZ) > 2) {
      pts.push({ x: laneX, z: entranceZ - dirZ * (r1 + 10), maxSpeed: 3.2 });
    }
    if (dirZ * (entranceZ - dirZ * r1 - fromZ) > 0.5) {
      pts.push({ x: laneX, z: entranceZ - dirZ * r1, maxSpeed: 1.6 });
    }
    pts.push(...bezierTurnPts(
      { x: laneX, z: entranceZ - dirZ * r1 },
      { x: laneX, z: entranceZ },
      { x: midX, z: entranceZ },
      { maxSpeed: 1.05 }));
    pts.push(...bezierTurnPts(
      { x: midX, z: entranceZ },
      { x: staging.x, z: entranceZ },
      { x: staging.x, z: staging.z },
      { maxSpeed: 0.95 }, 10));
    return pts;
  };
  /** 沿正確車道開到出入口旁邊（轉彎半徑 7m）才轉入側邊出入口。 */
  const laneTurnIntoSidePts = (laneX: number, gateZ: number, side: number, travelDirZ: number): RoutePoint[] => [
    { x: laneX, z: gateZ - travelDirZ * 18, maxSpeed: 3.2 },
    { x: laneX, z: gateZ - travelDirZ * 7, maxSpeed: 1.5 },
    ...bezierTurnPts(
      { x: laneX, z: gateZ - travelDirZ * 7 },
      { x: laneX, z: gateZ },
      { x: laneX + side * 7, z: gateZ },
      { maxSpeed: 1.05 }),
  ];

  /** 家前停車場進場正規化（2026-12-19 Mo 出門選格卡閘門機）：
   *  不論車在車庫外車道、閘口旁、公路或場內通道，一律先對正
   *  閘門軸線 z=-19.4 再西行進場；舊版在車道／閘口旁選格會組出
   *  回頭的車道點，車被送往標示牌／繳費機方向卡在起落架旁。 */
  const homeEntryPts = (pose: { x: number; z: number; yaw: number }): RoutePoint[] => {
    const fwdX = -Math.sin(pose.yaw), fwdZ = -Math.cos(pose.yaw);
    const inside = pose.x > 177.5 && pose.x < 202.4 && pose.z > -31 && pose.z < -7.8;
    if (inside) {
      // 已在場內通道：朝東靠近閘門機先倒車退回通道中央停穩，
      // 再前進到進格弧線起點；其他朝向沿東側通道對正軸線。
      if (fwdX > 0.3 && pose.x > 192) {
        return [
          { x: 191, z: -22, reverse: true, halt: true, maxSpeed: 0.75 },
          { x: 196.5, z: -19.4, maxSpeed: 0.9 },
        ];
      }
      return [
        { x: 196.5, z: Math.max(-27, Math.min(-12, pose.z)), maxSpeed: 1.0 },
        { x: 196.5, z: -19.4, maxSpeed: 1.0 },
      ];
    }
    // 已對正閘門軸線朝西（閘口旁／入口車道）：直行進場，不繞車道。
    if (fwdX < -0.3 && Math.abs(pose.z + 19.4) < 4.5 && pose.x > 190) {
      return [
        { x: 204, z: -19.4, maxSpeed: 1.1 },
        { x: 197.5, z: -19.4, maxSpeed: 1.15 },
      ];
    }
    // 車庫外車道（出門後、還沒上公路）：弧線轉到閘門軸線再西行，
    // 不組回頭的公路車道點把車送回車庫／標示牌。
    if (pose.x >= 198 && pose.x <= 216 && pose.z >= -23 && pose.z <= 2) {
      if (pose.z > -8 && fwdZ < -0.3) {
        // 車庫內／門口朝北出庫選格：直行出庫後大弧左轉對正
        // 閘門軸線西行，不在閘門口急轉掃到圍籬／機箱。
        return [
          { x: pose.x, z: -10.5, maxSpeed: 1.15 },
          ...bezierTurnPts({ x: pose.x, z: -10.5 }, { x: pose.x, z: -19.4 }, { x: 199, z: -19.4 }, { maxSpeed: 1.0 }),
          { x: 197.5, z: -19.4, maxSpeed: 1.1 },
        ];
      }
      if (fwdZ > 0.3 && pose.z > -19.4) {
        // 朝南回車庫方向：直線倒車退到閘門軸線停穩，再西行進場。
        return [
          { x: pose.x, z: -19.4, reverse: true, halt: true, maxSpeed: 0.75 },
          { x: 204, z: -19.4, maxSpeed: 1.0 },
          { x: 197.5, z: -19.4, maxSpeed: 1.15 },
        ];
      }
      const cornerX = fwdX > 0.3 ? Math.max(212, pose.x + 2) : 208;
      return [
        ...bezierTurnPts(pose, { x: cornerX, z: pose.z }, { x: cornerX, z: -19.4 }, { maxSpeed: 1.05 }),
        { x: 204, z: -19.4, maxSpeed: 1.1 },
        { x: 197.5, z: -19.4, maxSpeed: 1.15 },
      ];
    }
    // 公路接近：沿正確車道到閘門旁邊才轉西行；已過閘門朝外開
    // 則先在前方迴轉到對向車道再回來右轉進場，不組回頭點卡住。
    const headingNorth = fwdZ < -0.3;
    const headingSouth = fwdZ > 0.3;
    const passedGate = (headingNorth && pose.z < -31) || (headingSouth && pose.z > -8);
    if (passedGate && pose.x > 190 && pose.x < 222) {
      const travelDirZ = headingNorth ? -1 : 1;
      const laneX = highwayLaneX(travelDirZ < 0);
      const otherLaneX = highwayLaneX(travelDirZ > 0) + (travelDirZ > 0 ? -1.2 : 1.2);
      const turnZ = pose.z + travelDirZ * 16;
      return [
        { x: laneX, z: turnZ, maxSpeed: 2.4 },
        ...bezierTurnPts(
          { x: laneX, z: turnZ },
          { x: laneX, z: turnZ + travelDirZ * 16 },
          { x: otherLaneX, z: turnZ + travelDirZ * 6 },
          { maxSpeed: 0.75 }, 20),
        { x: otherLaneX, z: turnZ - travelDirZ * 12, maxSpeed: 2.2 },
        ...bezierTurnPts(
          { x: otherLaneX, z: -19.4 + travelDirZ * 11 },
          { x: otherLaneX, z: -19.4 },
          { x: 204, z: -19.4 },
          { maxSpeed: 1.05 }),
        { x: 197.5, z: -19.4, maxSpeed: 1.1 },
      ];
    }
    const travelDirZ = headingNorth ? -1 : headingSouth ? 1 : pose.z > -19.4 ? -1 : 1;
    const laneX = highwayLaneX(travelDirZ < 0);
    const pts: RoutePoint[] = [];
    if (Math.abs(pose.x - laneX) > 0.45) {
      pts.push({ x: laneX, z: pose.z + travelDirZ * 14, maxSpeed: 2.6 });
    }
    // 只組車前方的車道點（閘門前 18m 點在車後時不回頭）
    const curZ = pts.length ? pts[pts.length - 1].z : pose.z;
    if (travelDirZ * (-19.4 - travelDirZ * 18 - curZ) > 1) {
      pts.push({ x: laneX, z: -19.4 - travelDirZ * 18, maxSpeed: 3.2 });
    }
    if (travelDirZ * (-19.4 - travelDirZ * 11 - (pts.length ? pts[pts.length - 1].z : pose.z)) > 0.5) {
      pts.push({ x: laneX, z: -19.4 - travelDirZ * 11, maxSpeed: 1.5 });
      pts.push(...bezierTurnPts(
        { x: laneX, z: -19.4 - travelDirZ * 11 },
        { x: laneX, z: -19.4 },
        { x: 204, z: -19.4 },
        { maxSpeed: 1.05 }));
      pts.push({ x: 197.5, z: -19.4, maxSpeed: 1.1 });
    } else {
      pts.push({ x: laneX, z: -19.4, halt: true, maxSpeed: 1.2 });
      pts.push({ x: 196.5, z: -19.4, maxSpeed: 1.0 });
    }
    return pts;
  };
  /** 家前場內通道（不在格內）出場：對正閘門繳費再穿閘門，
   *  不從通道斜切圍籬／機箱去場外目標。 */
  const homeAisleExitPts = (): { pts: RoutePoint[]; payIdx: number } => {
    const fwdX = -Math.sin(van.yaw);
    if (fwdX > 0.3 && van.x > 192 && Math.abs(van.z + 19.4) < 4) {
      return {
        pts: [
          { x: 198.5, z: -19.4, maxSpeed: 0.9 },
          { x: 201.35, z: -19.4, maxSpeed: 1.1 },
        ],
        payIdx: 0,
      };
    }
    const curZ = HOME_PARK_STALL_Z.reduce((best, zc) =>
      Math.abs(van.z - zc) < Math.abs(van.z - best) ? zc : best, HOME_PARK_STALL_Z[0]);
    const t = curZ > -19.4 ? -1 : 1;
    const cornerZ = t < 0 ? -23.8 : -15.0;
    const pts: RoutePoint[] = [
      { x: 190.5, z: cornerZ, maxSpeed: 0.95 },
      ...homeArcPts(194.1, cornerZ, 3.6, Math.PI, t < 0 ? Math.PI * 2 : 0),
      { x: 197.7, z: -19.4 + t * 3.8, maxSpeed: 0.85 },
    ];
    const payIdx = pts.length - 1;
    pts.push(
      ...homeArcPts(201.5, -19.4 + t * 3.8, 3.8, Math.PI, Math.PI + t * Math.PI / 2, { maxSpeed: 0.8 }),
      { x: 201.35, z: -19.4, maxSpeed: 1.1 },
    );
    return { pts, payIdx };
  };
  /** 從側邊出入口直行到路口，再轉入正確方向車道（不斜切對向車道）。 */
  const sideTurnIntoLanePts = (startX: number, gateZ: number, travelDirZ: number): RoutePoint[] => {
    const laneX = highwayLaneX(travelDirZ < 0);
    const r = Math.max(4.2, Math.abs(startX - laneX));
    return [
      ...bezierTurnPts(
        { x: startX, z: gateZ },
        { x: laneX, z: gateZ },
        { x: laneX, z: gateZ + travelDirZ * r },
        { maxSpeed: 1.05 }),
      { x: laneX, z: gateZ + travelDirZ * (r + 11), maxSpeed: 2.6 },
    ];
  };
  /** 直接前進進車庫（2026-12-23 Mo 更正：自駕回家不用倒車入庫，
   *  那是外面停車格才倒車，回家直接開進去就好）：沿車道西行到
   *  車庫門北側拉直，左轉南下對正車庫門，前進直線進庫停好。
   *  起點須已西行對正（東側來車走 garageEastStagingPts 拉直），
   *  斜著進段會斜衝車庫東牆。進庫後 arriveHome 會把車重置為
   *  車庫出發姿勢，下次出發方向不受影響。 */
  // 對正段放寬＋停穩點（2026-12-23 Mo v.001 撞牆）：舊 S 彎
  // 半徑小、純追蹤過衝約 2m，車貼車庫南牆／販賣機、切過家前
  // 場東圍籬。改西行段 z=-14.8、轉北弧半徑 3m，轉彎前在
  // (209,-14.8) 停穩再轉，末段對正捲門中心 x=206 直線進庫。
  const garageForwardPts = (): RoutePoint[] => [
    { x: 210, z: -15.0, maxSpeed: 0.85 },
    { x: 209, z: -14.8, halt: true, maxSpeed: 0.7 },
    ...bezierTurnPts({ x: 209, z: -14.8 }, { x: 206, z: -14.8 }, { x: 206, z: -11.8 }, { maxSpeed: 0.65 }),
    { x: 206, z: -9, maxSpeed: 0.7 },
    { x: 206, z: -4, maxSpeed: 0.7 },
    { x: GARAGE_VAN.x, z: GARAGE_VAN.z, maxSpeed: 0.6, precise: true },
  ];
  // 東側／家前場出場來車對正：穿閘門東行到 x=214，大弧左轉
  // 北上再西行拉直，不斜切圍籬／車庫牆。
  const garageEastStagingPts = (): RoutePoint[] => [
    { x: 214, z: -19.4, maxSpeed: 1.1 },
    ...bezierTurnPts({ x: 214, z: -19.4 }, { x: 214, z: -15.0 }, { x: 210, z: -15.0 }, { maxSpeed: 0.8 }),
  ];

  const autopilotContext = (): AutopilotOverlayState['context'] => {
    // 車已在公路停車場／商店格：依實際位置判定，不被車庫階段擋下出場。
    const paidNow = PAID_PARKING_LOTS.find((lot) => inPaidLot(lot, van.x, van.z, van.y));
    if (paidNow) return paidNow.id === 'beach' || paidNow.id === 'summit' ? 'campsite' : 'highway';
    if (journey.storeParkingAt(van.x, van.z)) return 'highway';
    if (journey.stage === 'garage') return 'garage';
    if (journey.stage === 'highway') return 'highway';
    if (journey.stage === 'returning') return 'returning';
    if (journey.stage === 'arrived' || journey.stage === 'none') return 'campsite';
    return 'none';
  };
  /** 停靠點還來得及停嗎：公路／車庫路段、且在車前方 30m 以外。 */
  const autopilotStopAvailable = (storeId: string): boolean => {
    const ctx = autopilotContext();
    if (storeId === 'viewpoint') {
      // 山路觀景點：只在營地換營地路段、且觀景點還在車前方（弧長判定）。
      if (ctx !== 'campsite') return false;
      const prog = getMountainRoadProgress(van.x, van.z);
      const vpArc = getMountainRoadProgress(VIEWPOINT_PARK.x, VIEWPOINT_PARK.z).arc;
      const headingUp = autopilot.dest === 'mountain' && state.site === 'beach';
      const headingDown = autopilot.dest === 'beach' && state.site === 'mountain';
      if (headingUp) return prog.arc < vpArc - 6;
      if (headingDown) return prog.arc > vpArc + 6;
      return false;
    }
    if (ctx === 'campsite') return autopilot.dest === 'home';
    if (ctx !== 'highway' && ctx !== 'garage' && ctx !== 'returning') return false;
    const store = HIGHWAY_STORES.find((st) => st.id === storeId);
    if (!store) return false;
    // 聯絡小路上：去程商店已在身後、回程商店全在前方（z 與公路鏡像，不能用 z 比）
    const conn = getConnectorProgress(van.x, van.z);
    if (conn.dist < 9 && conn.arc > 36 && van.x < 198) return autopilot.dest === 'home';
    return autopilot.dest === 'home' ? van.z < store.z - 30 : van.z > store.z + 30;
  };
  const autopilotDestName = (): string =>
    autopilot.dest === 'home' ? '家（車庫→客廳）' : autopilot.dest === 'mountain' ? '山頂露營場' : autopilot.dest === 'coastal' ? '濱海露營場' : '金黃沙灘營地';

  /** 依目前路段組路線：公路靠右車道＋商店倒車入格；營地海岸路靠右＋環山公路靠右。 */
  const buildAutopilotRoute = (): AutopilotRoute | null => {
    const ctx = autopilotContext();
    const speeds = AUTOPILOT_SPEEDS[autopilot.speedMode];

    // --- 公路（去程／回程共用）：靠右車道、商店倒車入格、家門口彎曲車道 ---
    const buildHighwayRoute = (outbound: boolean, startAtConnector = false): AutopilotRoute => {
      const dirZ = outbound ? -1 : 1; // 行進方向 z 符號
      const laneX = highwayLaneX(outbound); // 靠右車道中心
      const points: RoutePoint[] = [];
      const stops: RouteStop[] = [];
      // 回傳實際加入（或被合併到）的點索引：停靠點索引必須以此為準，
      // 舊版用未合併前的序號，繳費點被推到閘門外，車停閘口永遠
      // 不轉 paused 等繳費（全家／7-Eleven 智慧場實測）。
      const pushPt = (x: number, z: number, opts: Partial<RoutePoint> = {}): number => {
        const last = points[points.length - 1];
        if (last && Math.hypot(x - last.x, z - last.z) < 0.55 && !opts.halt) {
          if (opts.reverse) last.reverse = true;
          return points.length - 1;
        }
        points.push({ x, z, ...opts });
        return points.length - 1;
      };
      // 沿 z 平滑橫移（smoothstep 兩端切線沿路，不斜切護欄）
      const lateralTo = (zFrom: number, zTo: number, xFrom: number, xTo: number, maxSpeed?: number) => {
        const steps = Math.max(2, Math.round(Math.abs(zTo - zFrom) / 2));
        for (let i = 1; i <= steps; i++) {
          const u = i / steps;
          const sm = u * u * (3 - 2 * u);
          pushPt(xFrom + (xTo - xFrom) * sm, zFrom + (zTo - zFrom) * u, maxSpeed ? { maxSpeed } : {});
        }
      };
      // 倒車入格路徑（Mo 2026-12-14：停正、格子正中間、稍微靠後）：
      // 大半徑弧（曲率小、方向盤跟得上不斜停）轉到垂直後，再直線
      // 倒一小段把車身完全拉正，最後停在格中心再靠店 0.35m。
      const R = 4.2; // 倒車入格弧半徑（放寬，7-Eleven 入格不擦玻璃）
      const ARC_END_U = STORE_STALL_CENTER_U - 0.9; // 弧末端（已垂直、未到定位）
      const PARK_U = STORE_STALL_CENTER_U - 0.25; // 置中略靠後但不貼玻璃（2026-12-17 擦撞修正）
      const stallArcPt = (store: HighwayStoreDef, zc: number, t: number) => {
        // t=0 定位點（格前走道、車身沿路）、t=1 弧末端（車身垂直）
        const u = (ARC_END_U - R) + R * (1 - Math.cos(t * Math.PI / 2));
        const w = dirZ * zc + R * (1 - Math.sin(t * Math.PI / 2)); // 行進座標
        return { x: HIGHWAY_X + store.side * u, z: store.z + dirZ * w };
      };
      // 完整入格路徑點：弧段 12 點＋直線拉正段 3 點（同 z、朝店倒）
      const stallPathPts = (store: HighwayStoreDef, zc: number) => {
        const pts: { x: number; z: number }[] = [];
        for (let i = 1; i <= 12; i++) pts.push(stallArcPt(store, zc, i / 12));
        for (let i = 1; i <= 3; i++) {
          const u = ARC_END_U + (PARK_U - ARC_END_U) * (i / 3);
          pts.push({ x: HIGHWAY_X + store.side * u, z: store.z + zc });
        }
        return pts;
      };
      const stagingOf = (store: HighwayStoreDef, zc: number) => stallArcPt(store, zc, 0);
      // 從格子前進駛出：沿入格路徑反向開出到走道，再併回靠右車道
      const exitStall = (store: HighwayStoreDef, zc: number) => {
        // 直線出格到走道停穩；同側商店平順併入車道，對面商店直行
        // 到路口再轉入正確車道，不斜切對向車道（2026-12-19 Mo）。
        const fwdTowardStore = -Math.sin(van.yaw) * store.side > 0.3;
        const aisleX = HIGHWAY_X + store.side * 4.6;
        const stallZ = store.z + zc;
        pushPt(aisleX, stallZ, { maxSpeed: 0.9, reverse: fwdTowardStore, halt: fwdTowardStore });
        const sameSide = store.side === (outbound ? 1 : -1);
        if (sameSide) {
          lateralTo(stallZ, stallZ + dirZ * 24, aisleX, laneX, 3.0);
        } else {
          for (const pt of sideTurnIntoLanePts(aisleX, stallZ, dirZ)) pushPt(pt.x, pt.z, pt);
        }
      };
      const nearestStallZ = (store: HighwayStoreDef): number =>
        STORE_STALL_Z.reduce((best, zc) =>
          Math.abs(van.z - (store.z + zc)) < Math.abs(van.z - (store.z + best)) ? zc : best, STORE_STALL_Z[0]);

      // 起點段
      const parkedStore = journey.storeParkingAt(van.x, van.z);
      const homeStallIdx = !startAtConnector ? homeStallIndexAt() : -1;
      // 家前場通道內（不在格內）自駕回家／出發：先對正閘門出場，
      // 不能直接朝公路車道斜切圍籬（2026-12-23 Mo 回家卡牆）。
      const homeAisleNow = !startAtConnector && homeStallIdx < 0 && inHomeParking(van.x, van.z);
      const paidLotNow = !startAtConnector ? currentPaidLot() : null;
      if (paidLotNow && (paidLotNow.id === 'familymart' || paidLotNow.id === 'seven')) {
        // 停在收費充電停車場：倒車出格 → 閘門前繳費 → 出場併回車道。
        points.push({ x: van.x, z: van.z });
        const exit = paidExitPts(paidLotNow);
        let payPointIndex = -1;
        exit.pts.forEach((pt, i) => {
          const idx = pushPt(pt.x, pt.z, pt);
          if (i === exit.payIdx) payPointIndex = idx;
        });
        if (paidFeeDue(paidLotNow)) {
          stops.push({ pointIndex: payPointIndex, id: 'paid-gate-pay', name: '停車場閘門繳費', inStall: false });
        }
        for (const pt of sideTurnIntoLanePts(points[points.length - 1].x, paidLotNow.gate.z, dirZ)) pushPt(pt.x, pt.z, pt);
      } else if (startAtConnector) {
        // 回程全路線組裝用：聯絡小路匯出後接回程靠右車道北上
        points.push({ x: laneX, z: -1442, maxSpeed: 12 });
      } else if (parkedStore) {
        points.push({ x: van.x, z: van.z });
        const zc = nearestStallZ(parkedStore);
        const off = (van.x - HIGHWAY_X) * parkedStore.side;
        if (Math.abs(van.z - (parkedStore.z + zc)) > 3 || off < 7 || off > 12.5) {
          // 手動停在店門口／走道：先退到走道外側再併回車道，不在門口掉頭。
          const fwdTowardStore = -Math.sin(van.yaw) * parkedStore.side > 0.3;
          const aisleX = HIGHWAY_X + parkedStore.side * 4.6;
          pushPt(aisleX, van.z,
            { maxSpeed: 0.9, reverse: fwdTowardStore, halt: fwdTowardStore });
          if (parkedStore.side === (outbound ? 1 : -1)) {
            lateralTo(van.z, van.z + dirZ * 24, aisleX, laneX, 3.0);
          } else {
            for (const pt of sideTurnIntoLanePts(aisleX, van.z, dirZ)) pushPt(pt.x, pt.z, pt);
          }
        } else {
          exitStall(parkedStore, zc);
        }
      } else if (homeStallIdx >= 0) {
        // 停在家前停車場格內（車頭朝西）：倒車出格 → 通道迴轉 →
        // 閘門前停穩繳費（未繳費）→ 穿閘門出場，再接車道／回家路線。
        // 不能直接朝車道曲線開，否則在格內掉頭撞圍籬卡住（Mo 實測）。
        points.push({ x: van.x, z: van.z });
        const exit = homeExitLotPts(HOME_PARK_STALL_Z[homeStallIdx]);
        let payPointIndex = -1;
        exit.pts.forEach((pt, i) => {
          const idx = pushPt(pt.x, pt.z, pt);
          if (i === exit.payIdx) payPointIndex = idx;
        });
        if (homeParkFeeDue()) {
          // pushPt 可能合併相近點，繳費停靠點以實際加入位置為準。
          stops.push({
            pointIndex: payPointIndex, id: 'home-gate-pay',
            name: '停車場閘門繳費', inStall: false,
          });
        }
        if (outbound) {
          for (const pt of sideTurnIntoLanePts(points[points.length - 1].x, -19.4, dirZ)) pushPt(pt.x, pt.z, pt);
          pushPt(laneX, -84);
        }
      } else if (homeAisleNow) {
        points.push({ x: van.x, z: van.z });
        const exit = homeAisleExitPts();
        let payPointIndex = -1;
        exit.pts.forEach((pt, i) => {
          const idx = pushPt(pt.x, pt.z, pt);
          if (i === exit.payIdx) payPointIndex = idx;
        });
        if (homeParkFeeDue()) {
          stops.push({ pointIndex: payPointIndex, id: 'home-gate-pay', name: '停車場閘門繳費', inStall: false });
        }
        if (outbound) {
          for (const pt of sideTurnIntoLanePts(points[points.length - 1].x, -19.4, dirZ)) pushPt(pt.x, pt.z, pt);
          pushPt(laneX, -84);
        }
      } else if (outbound && van.z > -72) {
        // 車庫／家門口車道：沿彎曲車道東行一小段、左轉北上併入右側車道
        const curve = homeDrivewayCurve(5);
        let nearestI = 0;
        let nearestD = Infinity;
        curve.forEach((pt, i) => {
          const d = Math.hypot(van.x - pt.x, van.z - pt.z);
          if (d < nearestD) { nearestD = d; nearestI = i; }
        });
        points.push({ x: van.x, z: van.z });
        for (let i = nearestI; i < curve.length; i++) pushPt(curve[i].x, curve[i].z, { maxSpeed: i > curve.length - 4 ? 6 : 3.8 });
        pushPt(laneX, -84);
      } else if (!outbound && van.z > -58 && van.x > 190) {
        // 已過回家轉彎口（近家／車道／車庫前）才啟動自駕回家：
        // 不再組回頭的 -78 車道點讓車在車庫前橫衝直撞，終點段
        // 直接低速對正車庫門前進進庫（2026-12-23 Mo）。
        points.push({ x: van.x, z: van.z });
      } else {
        // 公路上：先併入靠右車道
        points.push({ x: van.x, z: van.z });
        // 濱海入口在前方不遠時，併入車道段不能 overshoot 過轉彎點再回頭
        const mergeZ = outbound && autopilot.dest === 'coastal'
          ? Math.max(van.z + dirZ * 18, -1138) : van.z + dirZ * 18;
        lateralTo(van.z, mergeZ, van.x, laneX);
      }

      // 商店停靠：靠右行駛 → 過格定位停穩 → 倒車弧入空位 → 前進駛出
      const ordered = outbound ? HIGHWAY_STORES : [...HIGHWAY_STORES].reverse();
      for (const store of ordered) {
        if (!autopilot.stops.has(store.id) || !autopilotStopAvailable(store.id)) continue;
        if (paidLotNow && paidLotNow.id === store.id) continue;
        if (parkedStore && parkedStore.id === store.id) continue;
        const zc = chooseStoreStall(store, outbound); // 首選被佔自動換空位
        const staging = stagingOf(store, zc);
        const approachZ = staging.z - dirZ * 44;
        const lastZ = points[points.length - 1].z;
        if (dirZ * (approachZ - lastZ) > 1) pushPt(laneX, approachZ, { maxSpeed: 5 });
        // 合格接近（2026-12-19 Mo）：沿正確車道開到商店出入口旁邊
        // 才轉彎，不提前斜切對向車道。同側商店最後 14m 平順併入
        // 停車走道；對面商店在路口左轉進走道，再弧線轉正沿走道
        // 到倒車定位點。
        const sameSide = store.side === (outbound ? 1 : -1);
        if (sameSide) {
          const preZ = staging.z - dirZ * 14;
          const fromZ = points[points.length - 1].z;
          const fromX = points[points.length - 1].x;
          if (dirZ * (preZ - fromZ) > 2) pushPt(laneX, preZ, { maxSpeed: 3.4 });
          const midZ = points[points.length - 1].z;
          const midX = points[points.length - 1].x;
          if (dirZ * (staging.z - midZ) > 2) lateralTo(midZ, staging.z, midX, staging.x, 2.2);
        } else {
          // 對面商店：S 形順向接近，不鉤回貼牆（見 oppositeStoreApproachPts）
          const fromZ = points[points.length - 1].z;
          for (const pt of oppositeStoreApproachPts(staging, laneX, store.side, dirZ, fromZ)) {
            pushPt(pt.x, pt.z, pt);
          }
        }
        // 定位點停穩換檔，再倒車入格（不停大門、不堵出入口）
        pushPt(staging.x, staging.z, { halt: true, maxSpeed: 2.2 });
        for (const pt of stallPathPts(store, zc)) {
          pushPt(pt.x, pt.z, { reverse: true, maxSpeed: 1.0 });
        }
        stops.push({ pointIndex: points.length - 1, id: store.id, name: store.name, yaw: store.side * Math.PI / 2, inStall: true });
        exitStall(store, zc);
      }

      // 終點段
      if (outbound && autopilot.dest === 'coastal') {
        // 濱海露營場：過 7-Eleven 智慧停車場約 50m，路邊木柵門
        // 左轉東行進場（感應開門），柏油路南轉車泊分區停入格。
        if (points[points.length - 1].z > -1140) pushPt(laneX, -1140, { maxSpeed: 3.2 });
        for (const pt of bezierTurnPts(
          { x: laneX, z: -1140 }, { x: laneX, z: COASTAL_CAMP.entrance.z },
          { x: 222, z: COASTAL_CAMP.entrance.z }, { maxSpeed: 1.3 })) pushPt(pt.x, pt.z, pt);
        pushPt(234, COASTAL_CAMP.entrance.z, { maxSpeed: 1.6 });
        for (const pt of bezierTurnPts(
          { x: 234, z: COASTAL_CAMP.entrance.z }, { x: 233, z: COASTAL_CAMP.entrance.z },
          { x: 233, z: -1166 }, { maxSpeed: 1.2 })) pushPt(pt.x, pt.z, pt);
        pushPt(233, -1184, { maxSpeed: 1.6 });
        for (const pt of bezierTurnPts(
          { x: 233, z: -1184 }, { x: 233, z: -1190 },
          { x: 232, z: -1190 }, { maxSpeed: 1.1 })) pushPt(pt.x, pt.z, pt);
        pushPt(COASTAL_CAMP.park.x, -1190, { maxSpeed: 1.0 });
        pushPt(COASTAL_CAMP.park.x, COASTAL_CAMP.park.z, { maxSpeed: 0.7, precise: true });
      } else if (outbound) {
        // 公路南端收窄、減速，接到聯絡小路去程車道（不再轉場）
        pushPt(laneX, -1448, { maxSpeed: 12 });
        pushPt(207.65, -1462, { maxSpeed: 10 });
      } else if (homeStallIdx >= 0 || homeAisleNow) {
        // 從家前停車場回家：出場東行到車道，再西行對正車庫門直接前進進庫。
        pushPt(208, -19.4, { maxSpeed: 1.4 });
        for (const pt of garageEastStagingPts()) pushPt(pt.x, pt.z, pt);
        for (const pt of garageForwardPts()) pushPt(pt.x, pt.z, pt);
      } else if (points[points.length - 1].z > -58 && van.x > 190 && !startAtConnector) {
        // 近家啟動：低速經車道東側對正點進前進入庫段，不回頭、
        // 不斜切家前場圍籬／車庫牆。
        if (van.x < 212 || van.z < -22) pushPt(214, -24, { maxSpeed: 1.2 });
        pushPt(214, -19.4, { maxSpeed: 1.2 });
        for (const pt of garageEastStagingPts()) pushPt(pt.x, pt.z, pt);
        for (const pt of garageForwardPts()) pushPt(pt.x, pt.z, pt);
      } else {
        // 回家：靠右車道南下到車道口旁邊才左轉進彎曲車道，
        // 沿車道西行對正車庫門，左轉南下直接前進進庫，不倒車、不繞圈子。
        // 已在 -78 以南才組 -78 點，近了只組前方 -62，不回頭。
        if (points[points.length - 1].z < -84) pushPt(laneX, -78, { maxSpeed: 6 });
        pushPt(laneX, -62, { maxSpeed: 2.6 });
        for (const pt of bezierTurnPts(
          { x: laneX, z: -62 }, { x: laneX, z: -55 }, { x: 210.65, z: -55 },
          { maxSpeed: 1.4 })) pushPt(pt.x, pt.z, pt);
        const curve = homeDrivewayCurve(5).reverse();
        for (const pt of curve) {
          if (pt.z <= -16.5 && pt.z > -55) pushPt(pt.x, pt.z, { maxSpeed: 2.4 });
        }
        for (const pt of garageForwardPts()) pushPt(pt.x, pt.z, pt);
      }
      return { points, stops, destName: autopilotDestName(), cruiseSpeed: speeds.highway };
    };

    // --- 聯絡小路＋海岸路路段（2026-12-14 Mo：一條路線開到底，
    // 公路 → 小路 → 海岸路 → 停車位/山頂；回程反向經三站回家，
    // 中途不停、不轉場、靠右、彎道減速）---
    const coastalLanePoint = (x: number, eastbound: boolean): RoutePoint => {
      const dz = (getRoadCenterZ(x + 1) - getRoadCenterZ(x - 1)) / 2;
      const dirx = eastbound ? 1 : -1;
      const dirz = eastbound ? dz : -dz;
      const dl = Math.hypot(dirx, dirz) || 1;
      return {
        x: x + (-dirz / dl) * 1.65,
        z: getRoadCenterZ(x) + (dirx / dl) * 1.65,
        maxSpeed: speeds.road,
      };
    };
    const coastalLanePts = (eastbound: boolean, fromX: number, toX: number): RoutePoint[] => {
      const pts: RoutePoint[] = [];
      const step = eastbound ? 9 : -9;
      for (let x = fromX; eastbound ? x < toX : x > toX; x += step) pts.push(coastalLanePoint(x, eastbound));
      pts.push(coastalLanePoint(toX, eastbound));
      return pts;
    };
    const connectorLanePts = (outbound: boolean): RoutePoint[] => {
      const arcs: number[] = [];
      for (let a = 48; a < CONNECTOR_LENGTH;) {
        arcs.push(a);
        a += a < 195 || a > CONNECTOR_LENGTH - 175 ? 6 : 18;
      }
      arcs.push(CONNECTOR_LENGTH);
      const ordered = outbound ? arcs : [...arcs].reverse();
      return ordered.map((a) => {
        const pt = getConnectorLanePoint(a, outbound);
        const cap = connectorSpeedCapAtArc(a);
        return cap < speeds.highway - 0.05 ? { ...pt, maxSpeed: cap } : pt;
      });
    };
    const mountainLanePts = (up: boolean): RoutePoint[] => {
      const pts: RoutePoint[] = [];
      for (let arc = 6; arc < MOUNTAIN_ROAD_LENGTH - 4; arc += 3) {
        pts.push({ ...getMountainLanePoint(arc, up), maxSpeed: speeds.road });
      }
      return up ? pts : pts.reverse();
    };
    const junctionPt: RoutePoint = { x: MOUNTAIN_ROAD_POINTS[0][0], z: MOUNTAIN_ROAD_POINTS[0][1], maxSpeed: speeds.road };
    const destSegmentPts = (): RoutePoint[] =>
      autopilot.dest === 'mountain'
        ? [
            ...coastalLanePts(false, 84, -48),
            junctionPt,
            ...mountainLanePts(true),
            ...MOUNTAIN_DIRT_ROAD.map(([x, z]) => ({ x, z, maxSpeed: speeds.road * 0.75 })),
          ]
        : [
            ...coastalLanePts(false, 84, 12),
            { x: 5, z: 12, maxSpeed: speeds.road * 0.8 },
            { x: BEACH_PARK.x, z: BEACH_PARK.z, maxSpeed: speeds.road * 0.7 },
          ];
    const connNow = getConnectorProgress(van.x, van.z);
    const onConnector = connNow.dist < 9 && connNow.arc > 36 && van.x < 198;
    const onCoastal = van.x < 112 && van.z > -58 && van.z < 30 && !onConnector;
    const parkedStoreNow = journey.storeParkingAt(van.x, van.z);

    // 黃金海岸／山頂收費場出場：前進出格、閘門前繳費、到路口轉彎再接後續路線。
    const paidNow = currentPaidLot();
    if (paidNow && (paidNow.id === 'beach' || paidNow.id === 'summit')) {
      const exit = paidExitPts(paidNow);
      const pre: RoutePoint[] = [{ x: van.x, z: van.z }, ...exit.pts];
      const payStops: RouteStop[] = paidFeeDue(paidNow)
        ? [{ pointIndex: 1 + exit.payIdx, id: 'paid-gate-pay', name: '停車場閘門繳費', inStall: false }]
        : [];
      if (autopilot.dest === 'home') {
        const rest: RoutePoint[] = paidNow.id === 'beach'
          ? [
              ...bezierTurnPts({ x: 30, z: 7.4 }, { x: 37, z: 7.4 }, coastalLanePoint(37, true), { maxSpeed: 1.2 }),
              ...coastalLanePts(true, 46, 84),
            ]
          : [
              ...MOUNTAIN_DIRT_ROAD.filter(([, z]) => z <= -79).map(([x, z]) => ({ x, z, maxSpeed: speeds.road * 0.75 })),
              ...mountainLanePts(false),
              junctionPt,
              ...coastalLanePts(true, -48, 84),
            ];
        const connPts = connectorLanePts(false);
        const hw = buildHighwayRoute(false, true);
        const points = [...pre, ...rest, ...connPts, ...hw.points];
        const stops = [
          ...payStops,
          ...hw.stops.map((st) => ({ ...st, pointIndex: st.pointIndex + pre.length + rest.length + connPts.length })),
        ];
        return { points, stops, destName: autopilotDestName(), cruiseSpeed: speeds.highway };
      }
      const rest: RoutePoint[] = paidNow.id === 'beach'
        ? autopilot.dest === 'mountain'
          ? [
              ...bezierTurnPts({ x: 30, z: 7.4 }, { x: 23, z: 7.4 }, coastalLanePoint(23, false), { maxSpeed: 1.2 }),
              ...coastalLanePts(false, 14, -48),
              junctionPt,
              ...mountainLanePts(true),
              ...MOUNTAIN_DIRT_ROAD.map(([x, z]) => ({ x, z, maxSpeed: speeds.road * 0.75 })),
            ]
          : [
              ...bezierTurnPts({ x: 30, z: 7.4 }, { x: 23, z: 7.4 }, coastalLanePoint(23, false), { maxSpeed: 1.2 }),
              ...coastalLanePts(false, 14, 12),
              { x: 5, z: 12, maxSpeed: speeds.road * 0.8 },
              { x: BEACH_PARK.x, z: BEACH_PARK.z, maxSpeed: speeds.road * 0.7 },
            ]
        : autopilot.dest === 'beach'
          ? [
              ...MOUNTAIN_DIRT_ROAD.filter(([, z]) => z <= -79).map(([x, z]) => ({ x, z, maxSpeed: speeds.road * 0.75 })),
              ...mountainLanePts(false),
              junctionPt,
              ...coastalLanePts(true, -48, 12),
              { x: 5, z: 12, maxSpeed: speeds.road * 0.8 },
              { x: BEACH_PARK.x, z: BEACH_PARK.z, maxSpeed: speeds.road * 0.7 },
            ]
          : [
              { x: -45.2, z: -76.2, maxSpeed: 1.0 },
              { x: -47.4, z: -74.6, maxSpeed: 0.85 },
              { x: MOUNTAIN_PARK.x, z: MOUNTAIN_PARK.z, maxSpeed: 0.75 },
            ];
      return { points: [...pre, ...rest], stops: payStops, destName: autopilotDestName(), cruiseSpeed: speeds.road };
    }
    if (autopilot.dest === 'home') {
      if (parkedStoreNow || homeStallIndexAt() >= 0 || paidNow || (van.x > 190 && !onConnector)) {
        return buildHighwayRoute(false);
      }
      // 營地/海岸路/小路上啟動回家：一條路線海岸路東行 → 小路 →
      // 公路三站停靠 → 車庫，裁到車目前位置之後
      const pre: RoutePoint[] =
        state.site === 'mountain' && (van.z < -18 || getMountainRoadProgress(van.x, van.z).dist < 10)
          ? [
              ...MOUNTAIN_DIRT_ROAD.filter(([, z]) => z <= -79).map(([x, z]) => ({ x, z, maxSpeed: speeds.road * 0.75 })),
              ...mountainLanePts(false),
              junctionPt,
              ...coastalLanePts(true, -48, 84),
            ]
          : [
              { x: BEACH_PARK.x, z: BEACH_PARK.z },
              { x: 5, z: 12, maxSpeed: speeds.road * 0.8 },
              ...coastalLanePts(true, 12, 84),
            ];
      const connPts = connectorLanePts(false);
      const hw = buildHighwayRoute(false, true);
      const points = [...pre, ...connPts, ...hw.points];
      const stops = hw.stops.map((st) => ({ ...st, pointIndex: st.pointIndex + pre.length + connPts.length }));
      return trimRouteToVehicle(
        { points, stops, destName: autopilotDestName(), cruiseSpeed: speeds.highway },
        van.x, van.z
      );
    }
    if (inCoastalCamp(van.x, van.z) && van.x > 214) {
      // 已在濱海營地：去濱海＝停入車泊格；回家/去其他營地＝
      // 車泊坪北上、柏油路西行出木門、右轉北上靠右車道接公路路線。
      const exitPts: RoutePoint[] = [
        { x: van.x, z: van.z },
        { x: 232, z: -1190, maxSpeed: 1.0 },
        { x: 233, z: -1184, maxSpeed: 1.2 },
        { x: 233, z: -1166, maxSpeed: 1.6 },
        { x: 234, z: COASTAL_CAMP.entrance.z, maxSpeed: 1.4 },
        { x: 218, z: COASTAL_CAMP.entrance.z, maxSpeed: 1.2 },
        ...bezierTurnPts({ x: 218, z: COASTAL_CAMP.entrance.z },
          { x: 203.65, z: COASTAL_CAMP.entrance.z }, { x: 203.65, z: -1140 }, { maxSpeed: 1.3 }),
      ];
      if (autopilot.dest === 'coastal') {
        return { points: [...exitPts.slice(0, 1),
          { x: 232, z: -1190, maxSpeed: 1.0 },
          { x: COASTAL_CAMP.park.x, z: -1190, maxSpeed: 0.9 },
          { x: COASTAL_CAMP.park.x, z: COASTAL_CAMP.park.z, maxSpeed: 0.7, precise: true }],
          stops: [], destName: autopilotDestName(), cruiseSpeed: speeds.road };
      }
      if (autopilot.dest === 'home') {
        const hw = buildHighwayRoute(false);
        return { points: [...exitPts, ...hw.points.slice(1)],
          stops: hw.stops, destName: autopilotDestName(), cruiseSpeed: speeds.highway };
      }
      // 去金黃沙灘/山頂：出營地南下公路接聯絡小路
      const hw = buildHighwayRoute(true);
      return { points: [...exitPts.slice(0, -3),
        ...bezierTurnPts({ x: 218, z: COASTAL_CAMP.entrance.z },
          { x: 208.35, z: COASTAL_CAMP.entrance.z }, { x: 208.35, z: -1176 }, { maxSpeed: 1.3 }),
        ...hw.points.slice(1), ...connectorLanePts(true), ...destSegmentPts()],
        stops: hw.stops, destName: autopilotDestName(), cruiseSpeed: speeds.highway };
    }
    if (parkedStoreNow || paidNow || van.x > 190 || homeStallIndexAt() >= 0) {
      // 車庫/公路出發去營地：公路三站 → 小路 → 海岸路 → 停車位/山頂
      const hw = buildHighwayRoute(true);
      if (autopilot.dest === 'coastal') {
        return { points: hw.points, stops: hw.stops, destName: autopilotDestName(), cruiseSpeed: speeds.highway };
      }
      return {
        points: [...hw.points, ...connectorLanePts(true), ...destSegmentPts()],
        stops: hw.stops,
        destName: autopilotDestName(),
        cruiseSpeed: speeds.highway,
      };
    }
    if (onConnector) {
      return trimRouteToVehicle(
        { points: [...connectorLanePts(true), ...destSegmentPts()], stops: [], destName: autopilotDestName(), cruiseSpeed: speeds.highway },
        van.x, van.z
      );
    }
    if (onCoastal && (ctx !== 'campsite' || van.x > 30)) {
      const seg: RoutePoint[] =
        van.z > 8 && autopilot.dest === 'mountain'
          ? [
              { x: van.x, z: van.z },
              { x: 5, z: 12, maxSpeed: speeds.road * 0.8 },
              ...coastalLanePts(false, 4, -48),
              junctionPt,
              ...mountainLanePts(true),
              ...MOUNTAIN_DIRT_ROAD.map(([x, z]) => ({ x, z, maxSpeed: speeds.road * 0.75 })),
            ]
          : destSegmentPts();
      return trimRouteToVehicle(
        { points: seg, stops: [], destName: autopilotDestName(), cruiseSpeed: speeds.highway },
        van.x, van.z
      );
    }
    if (ctx === 'campsite') {
      const junction = MOUNTAIN_ROAD_POINTS[0];
      // 海岸公路靠右：行進方向右側車道中心（偏移 1.65m），不壓中線
      const coastalLanePt = (x: number, eastbound: boolean): RoutePoint => {
        const dz = (getRoadCenterZ(x + 1) - getRoadCenterZ(x - 1)) / 2;
        const dirx = eastbound ? 1 : -1;
        const dirz = eastbound ? dz : -dz;
        const dl = Math.hypot(dirx, dirz) || 1;
        // 右側法線 (-dz, dx)
        return { x: x + (-dirz / dl) * 1.65, z: getRoadCenterZ(x) + (dirx / dl) * 1.65 };
      };
      const coastalEast: RoutePoint[] = [4, 22, 40, 58].map((x) => coastalLanePt(x, true));
      const coastalWest: RoutePoint[] = [-48, -32, -14].map((x) => coastalLanePt(x, false));
      const coastalWestEastbound: RoutePoint[] = [-48, -32, -14].map((x) => coastalLanePt(x, true));
      const coastalEastWestbound: RoutePoint[] = [4].map((x) => coastalLanePt(x, false));
      // 雙線道靠右行駛：山路段走自己方向的右側車道中心，不逆向不壓雙黃線。
      const lanePts = (up: boolean): RoutePoint[] => {
        const pts: RoutePoint[] = [];
        for (let arc = 6; arc < MOUNTAIN_ROAD_LENGTH - 4; arc += 3) {
          pts.push(getMountainLanePoint(arc, up));
        }
        return up ? pts : pts.reverse();
      };
      let points: RoutePoint[];
      if (autopilot.dest === 'mountain' && state.site === 'beach') {
        points = [
          { x: BEACH_PARK.x, z: BEACH_PARK.z },
          { x: 5, z: 12 },
          ...coastalEastWestbound,
          ...coastalWest.slice().reverse(),
          { x: junction[0], z: junction[1] },
          ...lanePts(true),
          ...MOUNTAIN_DIRT_ROAD.map(([x, z]) => ({ x, z })), // 出口後泥土路進營地
        ];
      } else if (autopilot.dest === 'beach' && state.site === 'mountain') {
        points = [
          ...MOUNTAIN_DIRT_ROAD.slice().reverse().map(([x, z]) => ({ x, z })),
          ...lanePts(false),
          { x: junction[0], z: junction[1] },
          ...coastalWestEastbound,
          coastalEast[0],
          { x: 5, z: 12 },
          { x: BEACH_PARK.x, z: BEACH_PARK.z },
        ];
      } else {
        // 目的地就是目前營地：自動開到該營地停車位。
        const park = autopilot.dest === 'mountain' ? MOUNTAIN_PARK : BEACH_PARK;
        points = [{ x: van.x, z: van.z }, { x: park.x, z: park.z }];
      }
      const stops: RouteStop[] = [];
      if (autopilot.stops.has('viewpoint') && autopilotStopAvailable('viewpoint')) {
        // 觀景停靠平滑進出（同商店停靠邏輯）：沿弧長橫向偏移
        // smoothstep 從車道滑到螺旋外側停車格再滑回，不斜切護欄端。
        const up = autopilot.dest === 'mountain';
        const vpArc = getMountainRoadProgress(VIEWPOINT_PARK.x, VIEWPOINT_PARK.z).arc;
        const center = getMountainRoadPointAtArc(vpArc);
        const nx = -center.dz;
        const nz = center.dx; // 右側法線（指向螺旋內側）
        const parkOff = (VIEWPOINT_PARK.x - center.x) * nx + (VIEWPOINT_PARK.z - center.z) * nz;
        const laneOff = (up ? 1 : -1) * 1.65;
        const profilePt = (arc: number, off: number): RoutePoint => {
          const c = getMountainRoadPointAtArc(arc);
          return { x: c.x - c.dz * off, z: c.z + c.dx * off };
        };
        const prof: RoutePoint[] = [];
        const dir = up ? 1 : -1;
        for (let d = -18; d <= 0; d += 3) {
          const u = (d + 18) / 18;
          const sm = u * u * (3 - 2 * u);
          prof.push(profilePt(vpArc + dir * d, laneOff + (parkOff - laneOff) * sm));
        }
        prof.push({ x: VIEWPOINT_PARK.x, z: VIEWPOINT_PARK.z });
        const stopIdxInProf = prof.length - 1;
        for (let d = 3; d <= 18; d += 3) {
          const u = d / 18;
          const sm = u * u * (3 - 2 * u);
          prof.push(profilePt(vpArc + dir * d, parkOff + (laneOff - parkOff) * sm));
        }
        // 移除原車道點中落在觀景弧長窗內的，換成平滑剖面
        const kept: RoutePoint[] = [];
        let insertAt = -1;
        for (const pt of points) {
          const pr = getMountainRoadProgress(pt.x, pt.z);
          const inWindow = pr.dist < 3 && Math.abs(pr.arc - vpArc) < 19;
          if (inWindow) {
            if (insertAt < 0) insertAt = kept.length;
            continue;
          }
          kept.push(pt);
        }
        if (insertAt < 0) insertAt = kept.length;
        kept.splice(insertAt, 0, ...prof);
        points = kept;
        stops.push({ pointIndex: insertAt + stopIdxInProf, id: 'viewpoint', name: '📸 山路觀景點', inStall: true });
      }
      const route: AutopilotRoute = { points, stops, destName: autopilotDestName(), cruiseSpeed: speeds.road };
      return trimRouteToVehicle(route, van.x, van.z);
    }
    return null;
  };

  const autopilotCanStart = (): { ok: boolean; reason: string } => {
    if (state.mode !== 'driving') return { ok: false, reason: '先坐上駕駛座，再設定自動駕駛路線' };
    const ctx = autopilotContext();
    if (ctx === 'garage' && autopilot.dest === 'home') {
      return { ok: false, reason: '已經在家了 — 選海邊或山頂營地再出發' };
    }
    if (ctx === 'garage' && !journey.allLoaded()) {
      return { ok: false, reason: `清單還沒裝完（${journey.loaded.size}/${journey.selected.size}）— 裝完裝備才能自動駕駛出發` };
    }
    if (ctx === 'none') return { ok: false, reason: '這個路段不能自動駕駛' };
    return { ok: true, reason: '' };
  };

  const autopilotOverlayState = (): AutopilotOverlayState => {
    const ctx = autopilotContext();
    const can = autopilotCanStart();
    const stopNames = [
      ...(autopilot.dest === 'home' ? [...HIGHWAY_STORES].reverse() : HIGHWAY_STORES).filter((st) => autopilot.stops.has(st.id) && autopilotStopAvailable(st.id)).map((st) => st.shortName),
      ...(autopilot.stops.has('viewpoint') && autopilotStopAvailable('viewpoint') ? ['📸 山路觀景點'] : []),
    ];
    const reason = autopilot.status === 'driving'
      ? `🤖 自動駕駛中 → ${autopilotDestName()}，剩餘 ${Math.round(autopilot.remainingM)} m${autopilot.nextStopName ? `，下一站 ${autopilot.nextStopName}` : ''}。碰方向／油門／煞車立即手動接管。`
      : autopilot.status === 'paused'
        ? `🛑 已停靠${autopilot.pausedStopName ?? ''} — 下車逛逛拍照，回車上點上方「路線設定」繼續自動駕駛。`
        : !can.ok
          ? can.reason
          : autopilot.dest === 'home'
            ? `路線：營地 → 海岸路東行 → 聯絡小路 → 海岸公路${stopNames.length ? ` → 停靠 ${stopNames.join('、')}` : '（不停靠）'} → 車庫 → 客廳，旅程結束。`
            : ctx === 'campsite'
              ? `路線：${state.site === 'beach' ? '海邊營地' : '山頂營地'} → ${autopilotDestName()}（海岸路＋蛇形山路，彎道自動放慢）${stopNames.length ? `，停靠 ${stopNames.join('、')}` : '，可勾選半山觀景點停靠拍照'}。`
              : `路線：車庫 → 公路${stopNames.length ? ` → 停靠 ${stopNames.join('、')}` : '（不停靠）'} → 聯絡小路 → 海岸路 → ${autopilotDestName()}。`;
    // 地圖小車進度：公路用 z 進度，營地用導航剩餘比例粗估。
    let progress01 = 0.14;
    if (ctx === 'returning') {
      progress01 = THREE.MathUtils.clamp(1 - journey.homeDistanceM(van.x, van.z) / 3300, 0.05, 0.97);
    } else if (ctx === 'highway' || ctx === 'garage') {
      progress01 = THREE.MathUtils.clamp(1 - journey.distanceKm(van.x, van.z) / 5, 0.05, 0.97);
    } else if (autopilot.status !== 'off' && autopilot.arcs.length) {
      const total = autopilot.arcs[autopilot.arcs.length - 1];
      progress01 = total > 0 ? THREE.MathUtils.clamp(1 - autopilot.remainingM / total, 0.05, 0.97) : 0.5;
    } else {
      // 營地段小車位置依真實導航進度：海邊停車位≈0.2、山頂≈0.9，
      // 山路上依弧長比例連續移動（不再固定 0.2/0.9）。
      const nav = navRoute();
      const totalRoute = MOUNTAIN_ROAD_LENGTH + 72;
      const frac = THREE.MathUtils.clamp(1 - nav.distanceM / totalRoute, 0, 1);
      progress01 = state.site === 'beach'
        ? 0.2 + frac * 0.7
        : 0.9 - frac * 0.7;
    }
    // 自動停車獨立卡（頁面最上方）：格子清單永遠列出（自動駕駛中也看得到，
    // 只是停用），不能停時大按鈕副標直接講原因，不再讓 Mo 找不到功能。
    const autoParkList = state.mode === 'driving'
      ? nearbyAutoParkStalls().slice(0, 10).map(({ stall, distM }) => ({
          id: stall.id, label: stall.label, distM: Math.round(distM), occupied: stall.occupied,
        }))
      : [];
    const autoParkNote = state.mode !== 'driving'
      ? '先坐上駕駛座，就能自動停入附近空格'
      : autopilot.status !== 'off'
        ? '自動駕駛行駛中 — 先取消自動駕駛，再選格自動停車'
        : autoParkList.some((s) => !s.occupied)
          ? '點一下停入最近的空格，停正置中'
          : autoParkList.length
            ? '附近停車格都有車 — 開到其他停車場／商店再選'
            : '附近 70m 內沒有停車格 — 開近停車場／商店／觀景點，這裡就會列出空格';
    return {
      status: autopilot.status,
      context: ctx,
      dest: autopilot.dest,
      stops: [...autopilot.stops],
      stopAvailable: {
        ...Object.fromEntries(HIGHWAY_STORES.map((st) => [st.id, autopilotStopAvailable(st.id)])),
        viewpoint: autopilotStopAvailable('viewpoint'),
      },
      speedMode: autopilot.speedMode,
      canStart: can.ok,
      reason,
      remainingM: autopilot.remainingM,
      nextStopName: autopilot.nextStopName,
      pausedStopName: autopilot.pausedStopName,
      routeProgress01: progress01,
      autoPark: autoParkList,
      autoParkNote,
    };
  };

  // 下方自動駕駛信息欄已移除（2026-12-15 Mo：上方提示已有訊息，欄位多餘；
  // 取消接管改碰左下操縱桿，路線設定／繼續在上方按鈕與 CarPlay）。
  const syncAutopilotVisuals = (): void => {
    van.setAutopilotOn(autopilot.status !== 'off');
  };

  // 自駕跟車／超車狀態（2026-12-30 Mo：前車慢要打方向燈超車，
  // 不能一直碰撞）。phase: follow=安全跟車等待機會、signal-left=
  // 左燈預告、passing=對向車道超越、signal-right=右燈預告回車道、
  // returning=回靠右車道、abort=對向逼近退回前車後方。
  const overtake = {
    phase: 'off' as 'off' | 'follow' | 'signal-left' | 'passing' | 'signal-right' | 'returning' | 'abort',
    leaderId: -1,
    dir: -1 as 1 | -1,
    phaseT: 0,
    cooldownT: 0,
    leaderGapM: Infinity,
    leaderSpeed: 0,
    oncomingGapM: Infinity,
    signal: 'off' as 'off' | 'left' | 'right',
    passes: 0,
  };
  const resetOvertake = (keepPasses = false): void => {
    overtake.phase = 'off';
    overtake.leaderId = -1;
    overtake.phaseT = 0;
    overtake.leaderGapM = Infinity;
    overtake.leaderSpeed = 0;
    overtake.oncomingGapM = Infinity;
    overtake.signal = 'off';
    if (!keepPasses) overtake.passes = 0;
  };

  const startAutopilot = (): void => {
    const can = autopilotCanStart();
    if (!can.ok) {
      hud.showToast(can.reason, 2800);
      return;
    }
    if (van.brakeTestOn) toggleBrakeTest();
    setEngineOn(true, false);
    const ctx = autopilotContext();
    if ((ctx === 'garage' || ctx === 'highway' || ctx === 'returning') && autopilot.dest !== 'home') {
      // 公路/小路段目的地同步旅程目的地，沿小路開到對的營地。
      journey.setDestination(autopilot.dest);
      syncJourneyState();
    }
    const route = buildAutopilotRoute();
    if (!route) return;
    // 自駕回家提早開捲門（不依 stage=returning，公路／停車場
    // 啟動回家也要開門，不能頂著關閉捲門進車庫）。
    if (autopilot.dest === 'home') journey.doorOpening = true;
    autopilot.route = route;
    autopilot.arcs = routeArcLengths(route.points);
    autopilot.nextStopIdx = 0;
    autopilot.progressArc = 0;
    autopilot.reversing = false;
    resetOvertake();
    autopilot.status = 'driving';
    autopilot.context = ctx;
    autopilot.pausedStopName = null;
    autopilot.pausedInStall = false;
    autopilot.remainingM = autopilot.arcs[autopilot.arcs.length - 1];
    autopilot.nextStopName = route.stops[0]?.name ?? null;
    carplayUI.close();
    audio.playSwitchClick();
    syncAutopilotVisuals();
    const stopText = route.stops.length ? `，停靠 ${route.stops.map((st) => st.name).join('、')}` : '';
    hud.showToast(`🤖 自動駕駛啟動 → ${autopilotDestName()}${stopText}。碰方向／油門／煞車立即接管`, 3600);
  };

  // --- 自動駕駛燈號（2026-12-15 Mo）：轉彎／換車道／進停靠點前
  // 自動打方向燈，路邊暫停與倒車入格過程自動雙閃；已停入停車格
  // 後不用雙閃，自動關閉。手動方向燈在非自動駕駛時照舊；自動
  // 燈號只清自己打的那個，不蓋掉玩家手動打的。
  let autoSignal: 'off' | 'left' | 'right' | 'hazard' = 'off';
  let autoSignalHoldT = 0;
  const setAutoSignal = (mode: 'off' | 'left' | 'right' | 'hazard'): void => {
    if (mode !== 'off') autoSignalHoldT = 1.4;
    if (autoSignal === mode) return;
    // 玩家手動改過燈號就不再搶（自動駕駛中按方向燈以玩家為準，
    // 直到下一個自動燈號事件）。
    if (van.turnSignal !== autoSignal && mode !== 'hazard') { autoSignal = mode; return; }
    autoSignal = mode;
    van.setTurnSignal(mode);
    state.turnSignal = van.turnSignal;
  };
  const clearAutoSignal = (): void => {
    if (van.turnSignal === autoSignal && autoSignal !== 'off') {
      van.setTurnSignal('off');
      state.turnSignal = van.turnSignal;
    }
    autoSignal = 'off';
    autoSignalHoldT = 0;
  };
  /** 依路線前方彎折／停靠點位置決定自動方向燈（每幀呼叫）。 */
  const updateAutoSignal = (dt: number): void => {
    if (autopilot.status === 'paused') {
      // 已停入停車格：不用雙閃；路邊暫停才雙閃警示。
      if (autopilot.pausedInStall) clearAutoSignal();
      else setAutoSignal('hazard');
      return;
    }
    if (autopilot.status !== 'driving' || !autopilot.route) return;
    // 倒車入格／換檔停頓：雙閃警示後方來車。
    if (autopilot.reversing) { setAutoSignal('hazard'); return; }
    const pts = autopilot.route.points;
    const arcs = autopilot.arcs;
    const arc = autopilot.progressArc;
    const p0 = pointAtArc(pts, arcs, arc + 3);
    const p1 = pointAtArc(pts, arcs, arc + 10);
    const p2 = pointAtArc(pts, arcs, arc + 22);
    const dir1 = Math.atan2(-(p1.x - p0.x), -(p1.z - p0.z));
    const dir2 = Math.atan2(-(p2.x - p1.x), -(p2.z - p1.z));
    let bend = dir2 - dir1;
    while (bend > Math.PI) bend -= Math.PI * 2;
    while (bend < -Math.PI) bend += Math.PI * 2;
    // 換車道：前方路線橫向偏移（直線路段左右移一個車道）。
    const fwdX = -Math.sin(dir1), fwdZ = -Math.cos(dir1);
    const latShift = (p2.x - p0.x) * -fwdZ + (p2.z - p0.z) * fwdX;
    // 下一個停靠點在 45m 內：提前打燈示意靠邊／轉入。
    let stopSide = 0;
    const stop = autopilot.route.stops[autopilot.nextStopIdx];
    if (stop) {
      const stopArc = arcs[stop.pointIndex];
      const distToStop = stopArc - arc;
      if (distToStop > 2 && distToStop < 45) {
        const sp = pts[stop.pointIndex];
        const before = pointAtArc(pts, arcs, Math.max(0, stopArc - 18));
        const toDir = Math.atan2(-(sp.x - before.x), -(sp.z - before.z));
        let a = toDir - dir1;
        while (a > Math.PI) a -= Math.PI * 2;
        while (a < -Math.PI) a += Math.PI * 2;
        stopSide = Math.abs(a) > 0.08 ? Math.sign(a) : Math.sign(bend);
      }
    }
    // 山路連續彎道不逐彎打燈（真車也不會），只在停靠／急彎打；
    // 公路路段轉彎與換車道都打。
    const onMountain = autopilot.context === 'campsite';
    let side = 0;
    if (stopSide !== 0) side = stopSide;
    else if (Math.abs(bend) > (onMountain ? 0.55 : 0.16)) side = Math.sign(bend);
    else if (!onMountain && Math.abs(latShift) > 1.6 && Math.abs(bend) > 0.05) side = Math.sign(bend);
    if (side !== 0) {
      setAutoSignal(side > 0 ? 'left' : 'right');
    } else if (autoSignal === 'left' || autoSignal === 'right') {
      autoSignalHoldT -= dt;
      if (autoSignalHoldT <= 0) setAutoSignal('off');
    } else if (autoSignal === 'hazard') {
      setAutoSignal('off');
    }
  };

  /**
   * 自駕交通感知（2026-12-30 Mo）：路線控制器只跟折線、不看車，
   * 前車慢／排隊／煞停時露營車會一路頂上去碰撞。這裡在公路直線段
   * 先安全跟車煞停；確認對向車道淨空距離足夠完成超越＋回車道，
   * 才左燈預告→換到對向車道超車→右燈預告→回靠右車道。對向有車、
   * 隧道／商店／停車場閘門／營地入口／即將轉彎一律不超，只跟車。
   * 手動接管在 autopilotDriveInput 更前面處理，碰搖桿立即取消。
   */
  const applyTrafficControl = (
    step: { throttle: number; steer: number; targetSpeed: number; remainingM: number; reversing: boolean; haltGate: boolean },
    dt: number,
  ): { throttle: number; steer: number; targetSpeed: number } | null => {
    if (autopilot.status !== 'driving' || !autopilot.route || step.reversing || step.haltGate) {
      if (overtake.phase !== 'off') resetOvertake();
      return null;
    }
    overtake.cooldownT = Math.max(0, overtake.cooldownT - dt);
    overtake.phaseT += dt;
    const pts = autopilot.route.points;
    const arcs = autopilot.arcs;
    const arc = autopilot.progressArc;
    const pAhead = pointAtArc(pts, arcs, arc + 70);
    const pNow = pointAtArc(pts, arcs, arc + 2);
    const routeDz = pAhead.z - pNow.z;
    // 只在南北向公路段感知交通車；聯絡小路／海岸路／山路不介入。
    if (van.x < 198.5 || van.x > 213.5 || van.z > -95 || van.z < -1410 || Math.abs(routeDz) < 52) {
      if (overtake.phase === 'passing' || overtake.phase === 'signal-right' || overtake.phase === 'returning') {
        // 已在超車中卻接近路線轉彎：先回靠右車道，不留在對向車道。
        overtake.phase = 'returning';
      } else if (overtake.phase !== 'off') resetOvertake();
      if (overtake.phase !== 'returning') return null;
    }
    const dir = (routeDz < 0 ? -1 : 1) as 1 | -1;
    overtake.dir = dir;
    const normalLaneX = dir < 0 ? 208.35 : 203.65;
    const passLaneX = dir < 0 ? 203.65 : 208.35;
    const cruise = autopilot.route.cruiseSpeed;
    const traffic = coastalLife.getTrafficState();
    const gapOf = (c: { z: number; length: number }): number =>
      dir * (c.z - van.z) - (c.length / 2 + 2.85);
    const sameDir = traffic
      .filter((c) => c.dir === dir && Math.abs(c.laneX - normalLaneX) < 0.35)
      .map((c) => ({ ...c, gap: gapOf(c) }))
      .filter((c) => c.gap > -14)
      .sort((a, b) => a.gap - b.gap);
    const leader = (overtake.leaderId >= 0
      ? sameDir.find((c) => c.id === overtake.leaderId)
      : undefined) ?? sameDir[0] ?? null;
    const oncoming = traffic
      .filter((c) => c.dir !== dir && Math.abs(c.laneX - passLaneX) < 0.35)
      .map((c) => ({ ...c, ahead: dir * (c.z - van.z) }))
      .filter((c) => c.ahead > -12)
      .sort((a, b) => a.ahead - b.ahead)[0] ?? null;
    overtake.oncomingGapM = oncoming ? oncoming.ahead : Infinity;

    const steerToLane = (laneX: number): number => {
      const look = 13 + Math.abs(van.speed) * 0.75;
      const desiredYaw = Math.atan2(-(laneX - van.x), -(dir * look));
      let err = desiredYaw - van.yaw;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      return THREE.MathUtils.clamp(err * 2.4, -0.72, 0.72);
    };
    const throttleFor = (targetSpeed: number): number => {
      const err = targetSpeed - van.speed;
      if (err < -1.6) return -0.95;
      return THREE.MathUtils.clamp(err * 0.55, -0.9, 0.8);
    };
    const setOvertakeSignal = (signal: 'off' | 'left' | 'right'): void => {
      overtake.signal = signal;
      setAutoSignal(signal);
    };

    if (!leader) {
      overtake.leaderGapM = Infinity;
      overtake.leaderSpeed = 0;
      if (overtake.phase === 'passing' || overtake.phase === 'signal-left') {
        overtake.phase = 'signal-right';
        overtake.phaseT = 0;
      }
      if (overtake.phase === 'signal-right' || overtake.phase === 'returning' || overtake.phase === 'abort') {
        if (overtake.phase === 'signal-right' && overtake.phaseT < 0.75) {
          setOvertakeSignal('right');
          return { throttle: throttleFor(Math.max(cruise, 6)), steer: steerToLane(passLaneX), targetSpeed: Math.max(cruise, 6) };
        }
        overtake.phase = 'returning';
        setOvertakeSignal('right');
        if (Math.abs(van.x - normalLaneX) < 0.45) {
          overtake.passes++;
          overtake.cooldownT = 4;
          resetOvertake(true);
          clearAutoSignal();
          return null;
        }
        return { throttle: throttleFor(Math.max(cruise, 6)), steer: steerToLane(normalLaneX), targetSpeed: Math.max(cruise, 6) };
      }
      if (overtake.phase !== 'off') resetOvertake();
      return null;
    }

    overtake.leaderId = leader.id;
    overtake.leaderGapM = leader.gap;
    overtake.leaderSpeed = leader.speed;
    // 車隊最前方：間距 <28m 的同向車視為一串，必須整串超完才回車道，
    // 不能切回兩輛車中間。
    let platoonFront = leader;
    for (const c of sameDir) {
      if (c.gap - platoonFront.gap < 28 && c.gap >= platoonFront.gap) platoonFront = c;
    }
    const clearOfPlatoon = dir * (van.z - platoonFront.z) - (2.85 + platoonFront.length / 2);
    const passSpeed = THREE.MathUtils.clamp(Math.max(cruise + 2, leader.speed + 3.4, 9), 6, 17);
    const clearDist = Math.max(0, -clearOfPlatoon) + 11;
    const relSpeed = passSpeed - platoonFront.speed;
    const passTime = relSpeed > 1.2 ? clearDist / relSpeed + 3.6 : Infinity;
    const oncomingNeed = oncoming ? (passSpeed + oncoming.speed) * passTime + 65 : 0;
    const oncomingSafe = !oncoming || oncoming.ahead > oncomingNeed;

    // 禁止超車區：隧道、商店出入口、智慧停車場閘門、濱海入口、
    // 家門口匯入與南端聯絡小路大彎。跟車煞停在這些區照常運作。
    const noPassZones: [number, number][] = [
      [-545, -415],
      ...HIGHWAY_STORES.map((st) => [st.z - 58, st.z + 58] as [number, number]),
      ...PAID_PARKING_LOTS
        .filter((lot) => lot.id === 'familymart' || lot.id === 'seven')
        .map((lot) => [lot.gate.z - 58, lot.gate.z + 58] as [number, number]),
      [COASTAL_CAMP.entrance.z - 72, COASTAL_CAMP.entrance.z + 72],
      [-150, -80],
      [-1460, -1395],
    ];
    const distToNoPass = Math.min(...noPassZones.map(([zMin, zMax]) => {
      if (van.z >= zMin && van.z <= zMax) return 0;
      if (dir < 0) return van.z > zMax ? van.z - zMax : Infinity;
      return van.z < zMin ? zMin - van.z : Infinity;
    }));
    // 路線前方 95m 內有停靠／倒車／換檔／低速機動點，或路線離開
    // 靠右車道（轉入商店／營地），都不開始超車。
    let routeClear = step.remainingM > 110;
    const stop = autopilot.route.stops[autopilot.nextStopIdx];
    if (stop && arcs[stop.pointIndex] - arc < 100) routeClear = false;
    for (let i = 0; i < pts.length; i++) {
      if (arcs[i] < arc || arcs[i] > arc + 100) continue;
      const p = pts[i];
      if (p.reverse || p.halt || (p.maxSpeed !== undefined && p.maxSpeed < 6)) routeClear = false;
    }
    for (const aheadM of [15, 40, 75]) {
      const p = pointAtArc(pts, arcs, arc + aheadM);
      if (Math.abs(p.x - normalLaneX) > 1.35) routeClear = false;
    }
    const overtakeAllowed = routeClear && distToNoPass > clearDist + 42 && relSpeed > 1.8;
    const needPass = leader.gap < 44 &&
      (leader.speed < cruise - 0.8 || leader.speed < 5.5);

    // 安全跟車上限：依前車速度與間距提早煞車，永遠不用碰撞當煞車。
    const desiredGap = 8 + Math.max(Math.abs(van.speed), leader.speed) * 0.55;
    let followCap = leader.speed + THREE.MathUtils.clamp((leader.gap - desiredGap) * 0.5, -3.2, 4);
    if (leader.gap < 5) followCap = Math.min(followCap, leader.speed * 0.7);
    if (leader.gap < 3.2) followCap = Math.min(followCap, leader.speed < 0.5 ? 0 : leader.speed * 0.45);
    followCap = Math.max(0, followCap);

    switch (overtake.phase) {
      case 'signal-left': {
        setOvertakeSignal('left');
        if (!needPass || !overtakeAllowed || !oncomingSafe) {
          overtake.phase = 'follow';
          overtake.phaseT = 0;
          break;
        }
        if (overtake.phaseT >= 0.9 && leader.gap > 10) {
          overtake.phase = 'passing';
          overtake.phaseT = 0;
        }
        // 間距太近先拉開跟車距離再換車道，不帶著逼近速度切出去。
        const cap = leader.gap <= 10
          ? followCap
          : Math.min(Math.max(followCap, leader.speed + 0.6), passSpeed);
        return { throttle: throttleFor(cap), steer: steerToLane(normalLaneX), targetSpeed: cap };
      }
      case 'passing': {
        setOvertakeSignal(Math.abs(van.x - passLaneX) < 0.55 ? 'off' : 'left');
        // 已超完被追蹤的前車後，下一輛同向車若還在 44m 外，
        // 代表車隊已整串超完，立刻打右燈回車道，不留在對向車道追遠車。
        if (clearOfPlatoon > 7 || leader.gap > 44) {
          overtake.phase = 'signal-right';
          overtake.phaseT = 0;
          setOvertakeSignal('right');
          return { throttle: throttleFor(Math.max(cruise, leader.speed + 1)), steer: steerToLane(passLaneX), targetSpeed: Math.max(cruise, leader.speed + 1) };
        }
        const oncomingThreat = oncoming &&
          oncoming.ahead < (Math.abs(van.speed) + oncoming.speed) * 3 + 25;
        if (oncomingThreat && clearDist > 14 && leader.speed > 2.5) {
          overtake.phase = 'abort';
          overtake.phaseT = 0;
          hud.showToast('🚐 對向有車接近 — 放慢退回前車後方，不硬超', 2800);
        } else {
          const target = oncomingThreat ? Math.min(17.5, passSpeed + 1.5) : passSpeed;
          return { throttle: throttleFor(target), steer: steerToLane(passLaneX), targetSpeed: target };
        }
        break;
      }
      case 'signal-right': {
        setOvertakeSignal('right');
        if (overtake.phaseT >= 0.75) {
          overtake.phase = 'returning';
          overtake.phaseT = 0;
        }
        return { throttle: throttleFor(Math.max(cruise, leader.speed + 1)), steer: steerToLane(passLaneX), targetSpeed: Math.max(cruise, leader.speed + 1) };
      }
      case 'returning': {
        setOvertakeSignal('right');
        if (Math.abs(van.x - normalLaneX) < 0.45) {
          overtake.passes++;
          overtake.cooldownT = 4;
          resetOvertake(true);
          clearAutoSignal();
          return null;
        }
        return { throttle: throttleFor(Math.max(cruise, leader.speed + 0.8)), steer: steerToLane(normalLaneX), targetSpeed: Math.max(cruise, leader.speed + 0.8) };
      }
      case 'abort': {
        setOvertakeSignal('right');
        const behindGap = leader.gap > 7;
        // 已退到前車後方（或前車已遠離）就用巡航速度回車道，
        // 不能停在對向車道不動。
        const cap = behindGap ? Math.max(cruise, 6) : Math.max(0, leader.speed - 1.4);
        if (behindGap && Math.abs(van.x - normalLaneX) < 0.5) {
          overtake.phase = 'follow';
          overtake.cooldownT = 6;
          overtake.phaseT = 0;
          break;
        }
        return {
          throttle: throttleFor(cap),
          steer: steerToLane(behindGap ? normalLaneX : passLaneX),
          targetSpeed: cap,
        };
      }
      default:
        break;
    }

    // off / follow：先跟車；機會安全才打左燈預告超車。
    if (needPass) {
      overtake.phase = 'follow';
      if (overtakeAllowed && oncomingSafe && overtake.cooldownT <= 0 &&
          leader.gap > 10.5 && leader.gap < 36 && Math.abs(van.x - normalLaneX) < 1.1) {
        overtake.phase = 'signal-left';
        overtake.phaseT = 0;
        setOvertakeSignal('left');
        hud.showToast('🚐 前車較慢 — 打左方向燈，確認對向淨空後超車', 3000);
      }
      const cap = Math.min(followCap, Math.max(cruise, leader.speed + 1.2));
      return { throttle: throttleFor(cap), steer: steerToLane(normalLaneX), targetSpeed: cap };
    }
    if (overtake.phase === 'follow') {
      overtake.phase = 'off';
      overtake.leaderId = -1;
    }
    // 前車不慢但間距被壓縮（前車煞車）：仍以跟車上限煞停防撞。
    if (leader.gap < desiredGap + 6 && followCap < step.targetSpeed) {
      return { throttle: throttleFor(followCap), steer: steerToLane(normalLaneX), targetSpeed: followCap };
    }
    return null;
  };

  const continueAutopilot = (): void => {
    if (autopilot.status !== 'paused') return;
    if (state.mode !== 'driving') {
      hud.showToast('先上車坐回駕駛座，再繼續自動駕駛', 2400);
      return;
    }
    if (van.brakeTestOn) toggleBrakeTest();
    // 進度推進到停靠點之後：出格段是前進段，不能被誤判回倒車段。
    // 但車還沒真的到停靠點附近（例如繳費點提早暫停）絕不跳進度，
    // 否則會跳過迴轉／對正閘門路段斜切圍籬（2026-12-23 Mo v.001）。
    if (autopilot.route) {
      const pts = autopilot.route.points;
      let arc = 0;
      for (let i = 1; i < pts.length; i++) {
        arc += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
        const stop = autopilot.route.stops.find((st) => st.pointIndex === i);
        if (stop && arc > autopilot.progressArc - 2) {
          const nearStop = Math.hypot(van.x - pts[i].x, van.z - pts[i].z) < 3.0;
          if (nearStop) autopilot.progressArc = Math.max(autopilot.progressArc, arc + 0.15);
          break;
        }
      }
    }
    resetOvertake();
    autopilot.status = 'driving';
    autopilot.pausedStopName = null;
    autopilot.pausedInStall = false;
    carplayUI.close();
    audio.playSwitchClick();
    syncAutopilotVisuals();
    hud.showToast(`🤖 繼續自動駕駛 → ${autopilotDestName()}`, 2400);
  };

  const cancelAutopilot = (toast?: string): void => {
    garageAutoParkExit = false;
    if (autopilot.status === 'off') return;
    resetOvertake();
    clearAutoSignal();
    autopilot.status = 'off';
    autopilot.route = null;
    autopilot.pausedStopName = null;
    autopilot.pausedInStall = false;
    autopilot.nextStopName = null;
    syncAutopilotVisuals();
    if (toast) hud.showToast(toast, 2600);
  };

  // --- 全域停車格自動停車（2026-12-15 Mo）：白點瞄準或點選停車格，
  // 自動感應停入該格，停正置中。涵蓋山頂五格、營地停車位、觀景點、
  // 商店垂直格（倒車入格）；已有車的格子不給停。外面不加新按鈕，
  // 沿用上方提示橫條＋右邊情境鍵（點選即觸發）。
  interface AutoParkStall {
    id: string; label: string; x: number; z: number; yaw: number;
    occupied: boolean; store?: HighwayStoreDef; stallZ?: number;
    paidLot?: PaidParkingLot; paidStall?: PaidParkingStall;
  }
  const autoParkStalls = (): AutoParkStall[] => {
    const stalls: AutoParkStall[] = [];
    // 四座收費充電停車場五格（山頂沿用既有東側五格座標，不重複註冊）
    for (const lot of PAID_PARKING_LOTS) {
      for (const st of lot.stalls) {
        stalls.push({
          id: st.id, label: `${lot.shortName} ${st.index + 1} 號充電格`,
          x: st.x, z: st.z, yaw: st.yaw, occupied: st.occupied,
          paidLot: lot, paidStall: st,
        });
      }
    }
    stalls.push({ id: 'mountain-park', label: '山頂營地停車位', x: MOUNTAIN_PARK.x, z: MOUNTAIN_PARK.z, yaw: Math.PI / 2, occupied: false }); // 入口西側停車灣，車頭朝西
    stalls.push({ id: 'beach-park', label: '金黃沙灘停車位', x: BEACH_PARK.x, z: BEACH_PARK.z, yaw: 0.5 + Math.PI, occupied: false }); // 車頭朝海（東南），由北側順向進格不繞三角錐
    {
      const vpArc = getMountainRoadProgress(VIEWPOINT_PARK.x, VIEWPOINT_PARK.z).arc;
      const c = getMountainRoadPointAtArc(vpArc);
      stalls.push({
        id: 'viewpoint-park', label: '山路觀景點停車格',
        x: VIEWPOINT_PARK.x, z: VIEWPOINT_PARK.z,
        yaw: Math.atan2(-c.dx, -c.dz), occupied: false,
      });
    }
    HOME_PARK_STALL_Z.forEach((zc, i) => {
      stalls.push({
        id: `home-${i + 1}`, label: `家前停車場 ${i + 1} 號格`,
        x: HOME_PARK_STALL_X, z: zc, yaw: Math.PI / 2, occupied: i === 4,
      });
    });
    for (const store of HIGHWAY_STORES) {
      const occupied = new Set(STORE_STALL_OCCUPIED[store.id] ?? []);
      STORE_STALL_Z.forEach((zc, i) => {
        stalls.push({
          id: `store-${store.id}-${i + 1}`,
          label: `${store.name}店門口 ${i + 1} 號停車格`,
          x: HIGHWAY_X + store.side * (STORE_STALL_CENTER_U + 0.05),
          z: store.z + zc,
          yaw: store.side * Math.PI / 2,
          occupied: occupied.has(zc),
          store, stallZ: zc,
        });
      });
    }
    return stalls;
  };
  /** 附近可自動停車的格子（CarPlay 自動駕駛頁選格＋白點感應共用）：
   *  70m 內、與車同高差（下層公路不誤認山頂格）、近到遠排序。 */
  const nearbyAutoParkStalls = (): { stall: AutoParkStall; distM: number }[] => {
    const vanH = van.y; // 分層高度：下層山路不誤認上層架橋營地格
    // 感應分區（2026-12-19 Mo）：智慧場已往後移 28m 與店門口格
    // 分開；在店門口仍要辨識得到斜對面後方智慧場（舊版分區把
    // 它排除，Mo 實測完全選不到），所以店門口區同時列出該店
    // 店門口格與對應智慧場充電格，標籤明寫區分；已進智慧場
    // 只感應該場，避免場內誤選場外格。
    const paidZone = PAID_PARKING_LOTS.find((lot) => inPaidLot(lot, van.x, van.z, van.y));
    const storeZone = journey.storeParkingAt(van.x, van.z);
    return autoParkStalls()
      .filter((stall) => paidZone ? stall.paidLot?.id === paidZone.id
        : storeZone ? stall.store?.id === storeZone.id || stall.paidLot?.id === storeZone.id : true)
      .map((stall) => ({ stall, distM: Math.hypot(van.x - stall.x, van.z - stall.z) }))
      .filter(({ stall, distM }) => distM < 70 && Math.abs((stall.paidLot?.groundY ?? getSurfaceHeight(stall.x, stall.z)) - vanH) < 3)
      .sort((a, b) => a.distM - b.distM);
  };
  /** 白點（畫面中央）目前指到的停車格：駕駛中、格子在前方；
   *  白點沒精準指到時，低速靠近空格也會感應提示（Mo：辨識不到）。 */
  const aimedAutoParkStall = (): AutoParkStall | null => {
    if (state.mode !== 'driving' || state.screen !== 'playing' || paused) return null;
    if (autopilot.status !== 'off' || Math.abs(van.speed) > 8) return null;
    camera.updateMatrixWorld();
    const aimOrigin = new THREE.Vector3();
    const aimDir = new THREE.Vector3();
    const aimToSpot = new THREE.Vector3();
    camera.getWorldPosition(aimOrigin);
    camera.getWorldDirection(aimDir);
    let best: AutoParkStall | null = null;
    let bestScore = Infinity;
    const vanH = van.y;
    for (const { stall: st } of nearbyAutoParkStalls()) {
      const vanDist = Math.hypot(van.x - st.x, van.z - st.z);
      if (vanDist > 55 || vanDist < 3.2) continue;
      const stallH = st.paidLot?.groundY ?? getSurfaceHeight(st.x, st.z);
      if (Math.abs(stallH - vanH) > 3) continue; // 不同高度層不誤認
      const gy = stallH + 0.4;
      aimToSpot.set(st.x - aimOrigin.x, gy - aimOrigin.y, st.z - aimOrigin.z);
      const t = aimToSpot.dot(aimDir);
      if (t < 2 || t > 60) continue;
      const perp = Math.hypot(
        aimToSpot.x - aimDir.x * t,
        aimToSpot.y - aimDir.y * t,
        aimToSpot.z - aimDir.z * t
      );
      if (perp > 2.8 + t * 0.07) continue;
      const fwdX = -Math.sin(van.yaw), fwdZ = -Math.cos(van.yaw);
      const toX = (st.x - van.x) / vanDist, toZ = (st.z - van.z) / vanDist;
      const headingAngle = Math.acos(Math.max(-1, Math.min(1, fwdX * toX + fwdZ * toZ)));
      const score = perp / Math.max(t, 1) + headingAngle * 0.6;
      if (score < bestScore) { bestScore = score; best = st; }
    }
    if (best) return best;
    // 手動駕駛看到停車格就提示（2026-12-15 Mo 澄清）：不必白點精準瞄準，
    // 低速（≤6 m/s）開到空格 30m 內、格子在車前／側邊看得到就跳出
    // 「自動停入」大按鈕，點了自動停正置中；第三人稱也感應得到。
    if (Math.abs(van.speed) <= 6) {
      // 依車頭指向選格：在店門口朝對面智慧場就提示智慧場，朝商店
      // 就提示店門口格，不再永遠被最近的店門口格搶走（Mo 實測）。
      const fwdX = -Math.sin(van.yaw), fwdZ = -Math.cos(van.yaw);
      let fallback: AutoParkStall | null = null;
      let fallbackScore = -Infinity;
      for (const { stall, distM } of nearbyAutoParkStalls()) {
        if (distM > 55 || distM < 3.2 || stall.occupied) continue;
        const dot = fwdX * (stall.x - van.x) / distM + fwdZ * (stall.z - van.z) / distM;
        if (dot < 0.25) continue;
        const score = dot - distM / 220;
        if (score > fallbackScore) { fallbackScore = score; fallback = stall; }
      }
      if (fallback) return fallback;
    }
    return null;
  };
  // 商店門口「歡迎光臨」（2026-12-15 Mo）：下車步行靠近任一商店
  // （全家／7-Eleven／機器人咖啡）門口，出現文字＋門鈴＋語音；
  // 進店後不再重複，離開門口範圍才重新武裝，不轟炸。
  const storeWelcomeArmed = new Set<string>(HIGHWAY_STORES.map((s) => s.id));
  let lastStoreWelcome = '';
  const checkStoreWelcome = (): void => {
    if (state.mode !== 'walking') return;
    for (const store of HIGHWAY_STORES) {
      const doorX = HIGHWAY_X + store.side * 13; // 與玻璃電動門同位置
      const dist = Math.hypot(camping.x - doorX, camping.z - store.z);
      if (dist > 11) { storeWelcomeArmed.add(store.id); continue; }
      // 與電動門感應同範圍（5m）就觸發；下車點常已在門前，若只等
      // 4.2m 很容易在提示被其他訊息蓋掉後才走到，Mo 會覺得沒歡迎。
      if (dist <= 5.2 && storeWelcomeArmed.has(store.id)) {
        // 順序（2026-12-16 Mo 更正）：電動門先滑開 → 叮咚聲 → 再喊歡迎光臨。
        storeWelcomeArmed.delete(store.id);
        lastStoreWelcome = store.id;
        audio.unlock();
        window.setTimeout(() => audio.playWelcomeChime(), 380); // 門滑開後叮咚
        window.setTimeout(() => {
          journey.showSubtitle(`🔔 歡迎光臨 — ${store.name}`, 5200);
          hud.showToast(`🔔 歡迎光臨！${store.name}`, 4800);
          // 歡迎語音是商店事件，不是背景環境聲：背景關也不能吞掉。
          if ('speechSynthesis' in window) {
            try {
              window.speechSynthesis.resume();
              const utter = new SpeechSynthesisUtterance('歡迎光臨');
              utter.lang = 'zh-TW';
              utter.rate = 0.95;
              utter.volume = 1;
              const voice = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith('zh'));
              if (voice) utter.voice = voice;
              window.speechSynthesis.speak(utter);
            } catch { /* 語音不可用時只留文字＋門鈴 */ }
          }
        }, 1350); // 叮咚兩聲播完後才喊
      }
    }
  };
  // 家前停車場繳費動作（session 與路線幾何定義在自動駕駛段上方）。
  const payHomeParkingFee = (): boolean => {
    if (!homeParkFeeDue()) return false;
    homeParkSession!.paid = true;
    journey.homeGateHold = false;
    // 自動駕駛停在閘門前等繳費：繳完自動續行出場，不用再按繼續。
    if (autopilot.status === 'paused' && autopilot.pausedStopName === '停車場閘門繳費') {
      window.setTimeout(() => continueAutopilot(), 1600); // 等閘桿往上抬起再出場
    }
    audio.playSwitchClick();
    hud.showToast(`🎫 已繳停車費 NT$${HOME_PARK_FEE} — 閘門開啟，謝謝光臨`, 3600);
    journey.showSubtitle(`🎫 停車費 NT$${HOME_PARK_FEE} 已繳，閘門開啟`, 3600);
    return true;
  };
  let prevHomeVanX = van.x;
  let prevHomeVanZ = van.z;
  const checkHomeParking = (): void => {
    const inside = inHomeParking(van.x, van.z);
    // 未繳費硬闖出場：擋回場內（同四座收費場，閘桿不抬不能穿）。
    // 不只閘口 ±3m：從圍籬／牆邊任何一側切出場外一樣擋回，
    // 必須付費感應從閘門出（2026-12-23 Mo v.001 撞牆）。
    // 步距 >2m 是傳送／測試跳位，不擋。
    if (homeParkFeeDue() && state.mode === 'driving' && !inside &&
        inHomeParking(prevHomeVanX, prevHomeVanZ) &&
        Math.hypot(van.x - prevHomeVanX, van.z - prevHomeVanZ) < 2) {
      van.x = prevHomeVanX; van.z = prevHomeVanZ; van.speed = 0;
      van.root.position.set(van.x, van.y, van.z);
      hud.showToast(`🎫 尚未繳停車費 NT$${HOME_PARK_FEE} — 繳費後從閘門出場`, 3400);
    }
    if (inside && !homeParkSession && state.mode === 'driving') {
      homeParkSession = { enteredAt: elapsed, paid: false };
      hud.showToast(`🅿 進入收費停車場 — 出場前請繳費 NT$${HOME_PARK_FEE}／次`, 3400);
    }
    if (!inside && van.x > 204 && homeParkSession?.paid) homeParkSession = null;
    // 鎖桿只認「人在場內＋未繳費＋朝出場方向」：場外接近進場
    // 一律解除 hold 抬桿，即使還有未繳 session（進場後出場仍要
    // 繳費）；舊版未繳 session 在場外接近時閘桿不抬（稽核 B）。
    // 進場方向（朝西）不鎖，閘門照常自動抬桿。
    const gateDist = Math.hypot(van.x - 202.4, van.z + 19.4);
    const headingEast = -Math.sin(van.yaw) > 0.3;
    // 自動駕駛離場路線含繳費停靠點時，場內接近閘門全程鎖桿，繳費後才抬。
    const autopilotPayExit = inside &&
      (autopilot.route?.stops.some((st) => st.id === 'home-gate-pay') ?? false);
    // 步行／騎單車在場內接近閘門同樣鎖桿（2026-12-26 Mo 穿桿截圖）：
    // 未繳費桿不抬、欄杆碰撞擋人車；繳費後感應才抬桿放行。
    const playerPos = state.mode === 'biking' ? { x: bike.x, z: bike.z }
      : state.mode === 'walking' || state.mode === 'sitting' ? { x: camping.x, z: camping.z } : null;
    const playerHold = !!playerPos && homeParkFeeDue() &&
      inHomeParking(playerPos.x, playerPos.z) &&
      Math.hypot(playerPos.x - 202.4, playerPos.z + 19.4) < 9.5;
    const hold = (inside && homeParkFeeDue() && gateDist < 9.5 &&
      (headingEast || autopilotPayExit)) || playerHold;
    journey.homeGateHold = hold;
    if (hold && elapsed - homeParkFeeNoticeAt > 8) {
      homeParkFeeNoticeAt = elapsed;
      hud.showToast(`🎫 出場請先繳停車費 NT$${HOME_PARK_FEE} — 點「繳停車費」或到繳費機付款`, 3800);
    }
    prevHomeVanX = van.x;
    prevHomeVanZ = van.z;
  };
  // --- 四座收費充電停車場計費／充電（2026-12-18 Mo）---
  // 進場計次 NT$30＋充電 NT$12/度（60kWh 電池，1%=0.6 度）；
  // 車上點情境鍵繳費，不用下車；未繳費出場閘桿不抬、車擋在閘口。
  interface PaidSession {
    enteredAt: number; paid: boolean; chargeKwh: number;
    chargingStallId: string | null; noticeAt: number;
    /** 是否已成立收費：停入格位或充電才成立。
     *  只是擦過場地邊界／跨閘線延伸段（山頂單格進出、路過）不成立，
     *  未繳費硬擋不得誤傷路過車輛（2026-12-20 入口缺陷）。 */
    chargeable: boolean;
  }
  const paidSessions = new Map<string, PaidSession>();
  const CHARGE_FEE_PER_KWH = 12;
  const paidTotal = (lot: PaidParkingLot): number => {
    const ses = paidSessions.get(lot.id);
    return lot.fee + Math.round((ses?.chargeKwh ?? 0) * CHARGE_FEE_PER_KWH);
  };
  const paidFeeDue = (lot: PaidParkingLot): boolean => {
    const ses = paidSessions.get(lot.id);
    return !!ses && ses.chargeable && !ses.paid;
  };
  /** 露營車目前停在哪個充電格（格心 2.4m 內、近乎停穩）。 */
  const vanPaidStall = (): { lot: PaidParkingLot; stall: PaidParkingStall } | null => {
    for (const lot of PAID_PARKING_LOTS) {
      for (const stall of lot.stalls) {
        if (Math.hypot(van.x - stall.x, van.z - stall.z) < 2.4) return { lot, stall };
      }
    }
    return null;
  };
  const ensurePaidSession = (lot: PaidParkingLot): PaidSession => {
    let ses = paidSessions.get(lot.id);
    if (!ses) {
      ses = { enteredAt: elapsed, paid: false, chargeKwh: 0, chargingStallId: null, noticeAt: 0, chargeable: false };
      paidSessions.set(lot.id, ses);
    }
    return ses;
  };
  const stopCharging = (lot: PaidParkingLot, reason: string): void => {
    const ses = paidSessions.get(lot.id);
    if (!ses?.chargingStallId) return;
    ses.chargingStallId = null;
    paidParking.setCharging(null);
    hud.showToast(`🔌 ${reason} — 已充 ${ses.chargeKwh.toFixed(1)} 度，充電費 NT$${Math.round(ses.chargeKwh * CHARGE_FEE_PER_KWH)}，出場一併繳`, 3800);
  };
  /** 插槍／拔槍：停在充電格內點情境鍵（Type 2／CCS2 國際標準接頭）。 */
  const toggleCharging = (): boolean => {
    const here = vanPaidStall();
    if (!here) return false;
    const { lot, stall } = here;
    const ses = ensurePaidSession(lot);
    ses.chargeable = true; // 已停入充電格，收費成立
    if (ses.chargingStallId) { stopCharging(lot, '已拔下充電槍'); audio.playSwitchClick(); return true; }
    if (stall.occupied) return false;
    if (cabin.power.batteryPercent >= 99.5) {
      hud.showToast('🔋 電池已充滿，不用再插槍充電', 2600);
      return true;
    }
    ses.chargingStallId = stall.id;
    paidParking.setCharging(stall.id);
    audio.playSwitchClick();
    hud.showToast(`⚡ 已插上 ${stall.index + 1} 號充電座（Type 2／CCS2）— 充電中，電池 ${Math.round(cabin.power.batteryPercent)}%，NT$${CHARGE_FEE_PER_KWH}／度`, 4200);
    journey.showSubtitle(`⚡ ${lot.shortName} ${stall.index + 1} 號格充電中`, 3600);
    return true;
  };
  const payPaidParking = (lot: PaidParkingLot): boolean => {
    if (!paidFeeDue(lot)) return false;
    const ses = paidSessions.get(lot.id)!;
    if (ses.chargingStallId) stopCharging(lot, '繳費前自動拔槍');
    const total = paidTotal(lot);
    const kwh = ses.chargeKwh;
    ses.paid = true;
    paidParking.setGateHold(lot.id, false);
    if (autopilot.status === 'paused' && autopilot.pausedStopName === '停車場閘門繳費') {
      window.setTimeout(() => continueAutopilot(), 1600);
    }
    audio.playSwitchClick();
    hud.showToast(kwh > 0.05
      ? `🎫 已繳 NT$${total}（停車 NT$${lot.fee}＋充電 ${kwh.toFixed(1)} 度 NT$${Math.round(kwh * CHARGE_FEE_PER_KWH)}）— 閘門開啟，謝謝光臨`
      : `🎫 已繳停車費 NT$${total} — 閘門開啟，謝謝光臨`, 4400);
    journey.showSubtitle(`🎫 ${lot.shortName} 已繳 NT$${total}，閘門開啟`, 3600);
    return true;
  };

  // --- 收費充電停車場合格進出（2026-12-19 Mo）---
  // 車格一律倒車入格、車頭朝通道；出場前進到閘門前繳費，再直行
  // 到路口轉入正確車道。舊版前進停入＋倒車斜切出場，前後都會卡。
  const paidSide = (lot: PaidParkingLot): number =>
    lot.id === 'familymart' ? 1 : lot.id === 'seven' ? -1 : 0;
  const paidAislePt = (lot: PaidParkingLot, stall: PaidParkingStall): { x: number; z: number } => {
    const fx = -Math.sin(stall.yaw), fz = -Math.cos(stall.yaw);
    const dist = lot.id === 'beach' ? Math.abs(stall.z - lot.aisle.z) : Math.abs(stall.x - lot.aisle.x);
    return { x: stall.x + fx * dist, z: stall.z + fz * dist };
  };
  /** 通道定位點停穩 → 倒車弧 → 直線倒車拉正停入格中心。 */
  const paidReverseStallPts = (
    lot: PaidParkingLot, stall: PaidParkingStall, aisleDir: { x: number; z: number },
  ): RoutePoint[] => {
    const aislePt = paidAislePt(lot, stall);
    // 山頂邊格定位點收在南端迴轉坪內（3.0m），車頭不懸出平台；
    // 西移 2m 拉長倒車弧。其他場維持 4.2m 標準定位。
    const r = lot.id === 'summit' ? 3.0 : 4.2;
    const staging = { x: aislePt.x + aisleDir.x * r, z: aislePt.z + aisleDir.z * r };
    if (lot.id === 'summit') staging.x -= 1.2; // 與通道行車線只差 0.4m，停穩對正不甩尾
    const fx = -Math.sin(stall.yaw), fz = -Math.cos(stall.yaw);
    const mouthDist = lot.id === 'summit' ? 3.8 : 3.75;
    const mouth = { x: stall.x + fx * mouthDist, z: stall.z + fz * mouthDist };
    const pts: RoutePoint[] = [
      { x: staging.x, z: staging.z, halt: true, maxSpeed: 1.0 },
      ...bezierTurnPts(staging, aislePt, mouth,
        { reverse: true, maxSpeed: lot.id === 'summit' ? 0.65 : 0.75 },
        lot.id === 'summit' ? 12 : 8),
    ];
    if (lot.id === 'summit') {
      // 格口後直線倒車拉正段：先到格前 2.2m 再進定位點，
      // 車身在格內拉直置中，不斜停在格口。
      pts.push({ x: stall.x + fx * 2.2, z: stall.z + fz * 2.2, reverse: true, maxSpeed: 0.6 });
    }
    pts.push({
      x: stall.x + fx * (lot.id === 'summit' ? 0.2 : 0.3),
      z: stall.z + fz * (lot.id === 'summit' ? 0.2 : 0.3),
      reverse: true, maxSpeed: 0.7,
    });
    return pts;
  };
  /** 已進閘門後：沿通道到格旁定位點，再倒車入格。 */
  const paidEntryInsidePts = (lot: PaidParkingLot, stall: PaidParkingStall): RoutePoint[] => {
    const pts: RoutePoint[] = [];
    if (lot.id === 'familymart' || lot.id === 'seven') {
      const side = paidSide(lot);
      const aisleDirZ = stall.z < lot.gate.z - 0.5 ? -1 : 1;
      const stagingZ = stall.z + aisleDirZ * 4.2;
      // 入口直行後弧線轉入通道（不斜切格位／圍籬角）
      pts.push(...bezierTurnPts(
        { x: lot.aisle.x - side * 4.2, z: lot.gate.z },
        { x: lot.aisle.x, z: lot.gate.z },
        { x: lot.aisle.x, z: lot.gate.z + aisleDirZ * 4.2 },
        { maxSpeed: 1.0 }));
      if (Math.abs(stagingZ - (lot.gate.z + aisleDirZ * 4.2)) > 0.6) {
        pts.push({ x: lot.aisle.x, z: stagingZ, maxSpeed: 1.2 });
      }
      pts.push(...paidReverseStallPts(lot, stall, { x: 0, z: aisleDirZ }));
    } else if (lot.id === 'beach') {
      const aisleDirX = stall.x < lot.gate.x - 0.5 ? -1 : 1;
      const stagingX = stall.x + aisleDirX * 4.2;
      pts.push(...bezierTurnPts(
        { x: lot.gate.x, z: lot.aisle.z - 4.2 },
        { x: lot.gate.x, z: lot.aisle.z },
        { x: lot.gate.x + aisleDirX * 4.2, z: lot.aisle.z },
        { maxSpeed: 1.0 }));
      if (Math.abs(stagingX - (lot.gate.x + aisleDirX * 4.2)) > 0.6) {
        pts.push({ x: stagingX, z: lot.aisle.z, maxSpeed: 1.2 });
      }
      pts.push(...paidReverseStallPts(lot, stall, { x: aisleDirX, z: 0 }));
    } else {
      // 山頂：閘門進場沿通道開過格子，減速對正後到定位點倒車入格
      pts.push({ x: lot.aisle.x - 0.8, z: stall.z + 0.5, maxSpeed: 0.8 });
      pts.push({ x: lot.aisle.x - 0.8, z: stall.z + 3.0, maxSpeed: 0.55 });
      pts.push(...paidReverseStallPts(lot, stall, { x: 0, z: 1 }));
    }
    return pts;
  };
  /** 同場格間互轉／通道內選格：先出格到格口，再弧線轉入通道方向，
   *  沿通道到定位點倒車入格。舊版直衝通道中心才急轉，車頭會往閘門側
   *  大幅外拋穿機器／圍籬（2026-12-19 Mo 7-Eleven 換格卡住）。 */
  const paidInsideToStallPts = (lot: PaidParkingLot, stall: PaidParkingStall): RoutePoint[] => {
    const cur = vanPaidStall();
    const pts: RoutePoint[] = [];
    let fromAisle = { x: van.x, z: van.z };
    const inCurStall = !!(cur && cur.lot.id === lot.id && cur.stall.id !== stall.id);
    if (lot.id === 'familymart' || lot.id === 'seven') {
      const aisleDirZ = stall.z >= (inCurStall ? cur!.stall.z : fromAisle.z) ? 1 : -1;
      const stagingZ = stall.z + aisleDirZ * 4.2;
      if (inCurStall) {
        const aislePt = paidAislePt(lot, cur!.stall);
        const fx = -Math.sin(cur!.stall.yaw), fz = -Math.cos(cur!.stall.yaw);
        const fwdX = -Math.sin(van.yaw), fwdZ = -Math.cos(van.yaw);
        const noseToAisle = fwdX * fx + fwdZ * fz > 0.3;
        const mouth = { x: cur!.stall.x + fx * 3.75, z: cur!.stall.z + fz * 3.75 };
        pts.push({ x: mouth.x, z: mouth.z, reverse: !noseToAisle, halt: !noseToAisle, maxSpeed: 0.8 });
        // 格口弧線轉入通道：轉彎半徑收在通道內，不外拋到閘門機
        pts.push(...bezierTurnPts(mouth, aislePt,
          { x: lot.aisle.x, z: aislePt.z + aisleDirZ * 4.2 }, { maxSpeed: 0.9 }));
        fromAisle = { x: lot.aisle.x, z: aislePt.z + aisleDirZ * 4.2 };
      }
      if (Math.abs(fromAisle.x - lot.aisle.x) > 0.5 || Math.abs(fromAisle.z - stagingZ) > 0.6) {
        pts.push({ x: lot.aisle.x, z: fromAisle.z, maxSpeed: 1.0 });
        pts.push({ x: lot.aisle.x, z: stagingZ, maxSpeed: 1.1 });
      }
      pts.push(...paidReverseStallPts(lot, stall, { x: 0, z: aisleDirZ }));
    } else if (lot.id === 'beach') {
      const aisleDirX = stall.x >= (inCurStall ? cur!.stall.x : fromAisle.x) ? 1 : -1;
      const stagingX = stall.x + aisleDirX * 4.2;
      if (inCurStall) {
        const aislePt = paidAislePt(lot, cur!.stall);
        const fx = -Math.sin(cur!.stall.yaw), fz = -Math.cos(cur!.stall.yaw);
        const fwdX = -Math.sin(van.yaw), fwdZ = -Math.cos(van.yaw);
        const noseToAisle = fwdX * fx + fwdZ * fz > 0.3;
        const mouth = { x: cur!.stall.x + fx * 3.75, z: cur!.stall.z + fz * 3.75 };
        pts.push({ x: mouth.x, z: mouth.z, reverse: !noseToAisle, halt: !noseToAisle, maxSpeed: 0.8 });
        pts.push(...bezierTurnPts(mouth, aislePt,
          { x: aislePt.x + aisleDirX * 4.2, z: lot.aisle.z }, { maxSpeed: 0.9 }));
        fromAisle = { x: aislePt.x + aisleDirX * 4.2, z: lot.aisle.z };
      }
      if (Math.abs(fromAisle.z - lot.aisle.z) > 0.5 || Math.abs(fromAisle.x - stagingX) > 0.6) {
        pts.push({ x: fromAisle.x, z: lot.aisle.z, maxSpeed: 1.0 });
        pts.push({ x: stagingX, z: lot.aisle.z, maxSpeed: 1.1 });
      }
      pts.push(...paidReverseStallPts(lot, stall, { x: aisleDirX, z: 0 }));
    } else {
      // 山頂：定位點放在接近方向的格子另一側，車頭方向與倒車弧一致；
      // 由北往南換格改用南側定位點，不再到北側定位點硬掉頭。
      const aisleDirZ = stall.z >= (inCurStall ? cur!.stall.z : fromAisle.z) ? 1 : -1;
      const stagingZ = stall.z + aisleDirZ * 3.0;
      // 通道西側行車線 x=-43.6：出格弧半徑放大，車尾不掃南緣
      // 護欄；此線東避觀景台欄杆、西避杉木與長椅。
      const laneX = lot.aisle.x - 0.8;
      if (inCurStall) {
        const aislePt = paidAislePt(lot, cur!.stall);
        const fx = -Math.sin(cur!.stall.yaw), fz = -Math.cos(cur!.stall.yaw);
        const fwdX = -Math.sin(van.yaw), fwdZ = -Math.cos(van.yaw);
        const noseToAisle = fwdX * fx + fwdZ * fz > 0.3;
        const mouth = { x: cur!.stall.x + fx * 3.8, z: cur!.stall.z + fz * 3.8 };
        pts.push({ x: mouth.x, z: mouth.z, reverse: !noseToAisle, halt: !noseToAisle, maxSpeed: 0.7 });
        pts.push(...bezierTurnPts(mouth,
          { x: laneX, z: aislePt.z },
          { x: laneX, z: aislePt.z + aisleDirZ * 4.2 }, { maxSpeed: 0.75 }, 12));
        fromAisle = { x: laneX, z: aislePt.z + aisleDirZ * 4.2 };
      }
      pts.push({ x: laneX, z: fromAisle.z, maxSpeed: 0.95 });
      // 定位點前先減速對正通道方向，停穩才倒車，不帶斜角換檔
      pts.push({ x: laneX, z: stagingZ - aisleDirZ * 2.5, maxSpeed: 0.65 });
      pts.push({ x: laneX, z: stagingZ, maxSpeed: 0.55 });
      pts.push(...paidReverseStallPts(lot, stall, { x: 0, z: aisleDirZ }));
    }
    return pts;
  };
  /** 自動出場：出格到通道 → 沿通道對正閘門 → 閘門前繳費點 →
   *  直行穿閘門到路口轉彎起點。回傳點與繳費點索引。 */
  const paidExitPts = (lot: PaidParkingLot): { pts: RoutePoint[]; payIdx: number } => {
    const cur = vanPaidStall();
    const inStall = cur && cur.lot.id === lot.id ? cur.stall : null;
    const fwdX = -Math.sin(van.yaw), fwdZ = -Math.cos(van.yaw);
    const pts: RoutePoint[] = [];
    let payIdx = 0;
    if (lot.id === 'familymart' || lot.id === 'seven') {
      const side = paidSide(lot);
      const payPt = { x: lot.aisle.x - side * 4.2, z: lot.gate.z };
      if (inStall) {
        const aislePt = paidAislePt(lot, inStall);
        const fx = -Math.sin(inStall.yaw), fz = -Math.cos(inStall.yaw);
        const noseToAisle = fwdX * fx + fwdZ * fz > 0.3;
        pts.push({ x: aislePt.x, z: aislePt.z, reverse: !noseToAisle, halt: !noseToAisle, maxSpeed: 0.85 });
        if (Math.abs(inStall.z - lot.gate.z) > 0.6) {
          const aisleDirZ = lot.gate.z > inStall.z ? 1 : -1;
          // 出場車道靠通道外側，弧線半徑夠大轉正朝閘門；繳費點在
          // 轉正弧中段（車已朝閘門、還在場內），不衝過閘門硬擋。
          const exitLaneX = lot.aisle.x - side * 2.2;
          pts.push(...bezierTurnPts(
            aislePt,
            { x: exitLaneX, z: inStall.z },
            { x: exitLaneX, z: inStall.z + aisleDirZ * 2.2 },
            { maxSpeed: 0.85 }));
          // 近閘格（2／4 號，距閘門軸線 3.8m）：轉正弧末端已越過
          // 「閘門前 4m」直線點，舊版路線回頭倒退一段再轉向；
          // 改由轉正弧末端直接接繳費弧，繳費點在弧末段、閘門內側。
          const turnEndZ = inStall.z + aisleDirZ * 2.2;
          const straightZ = lot.gate.z - aisleDirZ * 4.0;
          const arcStartZ = aisleDirZ * (straightZ - turnEndZ) > 0.6 ? straightZ : turnEndZ;
          if (arcStartZ === straightZ) pts.push({ x: exitLaneX, z: straightZ, maxSpeed: 0.9 });
          const arcStart = pts.length;
          pts.push(...bezierTurnPts(
            { x: exitLaneX, z: arcStartZ },
            { x: exitLaneX, z: lot.gate.z },
            { x: lot.gate.x + side * 1.3, z: lot.gate.z },
            { maxSpeed: 0.8 }, 12));
          payIdx = arcStart + (arcStartZ === straightZ ? 7 : 9);
        } else {
          pts.push({ x: payPt.x, z: payPt.z, halt: true, maxSpeed: 0.95 });
          payIdx = pts.length - 1;
        }
      } else {
        // 通道／入口車道內：先到通道中心線，再對正閘門繳費點
        const reverseToPay = fwdX * -side < -0.3;
        pts.push({ x: lot.aisle.x, z: van.z, maxSpeed: 1.0 });
        pts.push({ x: payPt.x, z: payPt.z, reverse: reverseToPay, halt: true, maxSpeed: 0.95 });
        payIdx = pts.length - 1;
      }
      pts.push({ x: HIGHWAY_X + side * 8.35, z: lot.gate.z, maxSpeed: 1.15 });
    } else if (lot.id === 'beach') {
      // 繳費點在閘門內側對正出口；先沿場內通道直行，再大弧轉北，
      // 不再切到北側圍籬／閘門機旁（2026-12-20 實測 1 號格出場卡住）。
      const payPt = { x: lot.gate.x, z: 14.4 };
      if (inStall) {
        const aislePt = paidAislePt(lot, inStall);
        const noseNorth = fwdZ < -0.3;
        pts.push({ x: aislePt.x, z: aislePt.z, reverse: !noseNorth, halt: !noseNorth, maxSpeed: 0.85 });
        if (Math.abs(inStall.x - lot.gate.x) > 0.6) {
          const aisleDirX = lot.gate.x > inStall.x ? 1 : -1;
          const turnStart = { x: lot.gate.x - aisleDirX * 4.6, z: lot.aisle.z };
          // 格口先弧線轉入通道方向，避免車頭直衝北側圍籬。
          pts.push(...bezierTurnPts(
            aislePt,
            { x: aislePt.x, z: lot.aisle.z - 1.2 },
            { x: aislePt.x + aisleDirX * 3.4, z: lot.aisle.z },
            { maxSpeed: 0.85 }, 12));
          if (Math.abs(turnStart.x - (aislePt.x + aisleDirX * 3.4)) > 0.6) {
            pts.push({ ...turnStart, maxSpeed: 1.0 });
          }
          pts.push(...bezierTurnPts(
            turnStart,
            { x: lot.gate.x, z: lot.aisle.z },
            payPt,
            { maxSpeed: 0.85 }, 14));
          payIdx = pts.length - 1;
        } else {
          pts.push({ ...payPt, halt: true, maxSpeed: 0.95 });
          payIdx = pts.length - 1;
        }
      } else {
        pts.push({ x: van.x, z: lot.aisle.z, maxSpeed: 1.0 });
        pts.push({ x: lot.gate.x, z: lot.aisle.z, maxSpeed: 0.95 });
        pts.push({ ...payPt, reverse: fwdZ > 0.3, halt: true, maxSpeed: 0.9 });
        payIdx = pts.length - 1;
      }
      pts.push({ x: lot.gate.x, z: 10.2, maxSpeed: 1.0 });
      pts.push({ x: lot.gate.x, z: 7.4, maxSpeed: 1.1 }); // 前庭北緣路口，再轉入正確車道
    } else {
      const payPt = { x: -43.6, z: -71.3 };
      if (inStall) {
        const fx = -Math.sin(inStall.yaw), fz = -Math.cos(inStall.yaw);
        const noseWest = fwdX < -0.3;
        const mouth = { x: inStall.x + fx * 3.8, z: inStall.z + fz * 3.8 };
        pts.push({ x: mouth.x, z: mouth.z, reverse: !noseWest, halt: !noseWest, maxSpeed: 0.7 });
        // 1／2 號格距閘門近：轉正弧末端不得越過繳費點再回頭
        // （舊版 1 號格弧末 z=-75.2 已到閘線、繳費點 z=-71.3 在
        // 車後，自動駕駛掉頭西繞掃步道燈、東回撞閘門機卡死）。
        // 弧末 clamp 在 z=-73.6，繳費點取弧末與原繳費點較北者，
        // 全程單調往北，不掃步道燈（x=-47.2）／閘門機（x=-39.4）。
        const turnEndZ = Math.max(inStall.z - 4.2, -73.6);
        pts.push(...bezierTurnPts(
          mouth,
          { x: -43.6, z: inStall.z },
          { x: -43.6, z: turnEndZ },
          { maxSpeed: 0.75 }, 12));
        pts.push({ x: payPt.x, z: Math.min(payPt.z, turnEndZ), maxSpeed: 0.9 });
        payIdx = pts.length - 1;
      } else {
        pts.push({ x: payPt.x, z: payPt.z, reverse: fwdZ < -0.3, halt: true, maxSpeed: 0.9 });
        payIdx = pts.length - 1;
      }
      pts.push({ x: -42.8, z: -76, maxSpeed: 1.0 });
      pts.push({ x: -43, z: -79, maxSpeed: 1.15 });
    }
    return { pts, payIdx };
  };
  /** 店門口出場到正確車道：直行到路口再轉彎，不斜切馬路。
   *  回傳路徑點與出場後姿態（車道上、朝 travelDirZ）。 */
  const exitStorefrontToLanePts = (
    store: HighwayStoreDef, travelDirZ: number,
    pose: { x: number; z: number; yaw: number },
  ): { pts: RoutePoint[]; end: { x: number; z: number; yaw: number } } => {
    const aisleX = HIGHWAY_X + store.side * 4.6;
    const fwdX = -Math.sin(pose.yaw), fwdZ = -Math.cos(pose.yaw);
    const pts: RoutePoint[] = [];
    const facingStore = fwdX * store.side > 0.3;
    const facingRoad = fwdX * store.side < -0.3;
    if (facingStore || facingRoad) {
      pts.push({ x: aisleX, z: pose.z, reverse: facingStore, halt: true, maxSpeed: 0.8 });
    } else {
      const reverse = fwdZ * travelDirZ < -0.3;
      pts.push({ x: aisleX, z: pose.z + travelDirZ * 6, reverse, halt: reverse, maxSpeed: 0.95 });
    }
    const turnZ = pts[pts.length - 1].z;
    pts.push(...sideTurnIntoLanePts(aisleX, turnZ, travelDirZ));
    const laneX = highwayLaneX(travelDirZ < 0);
    const end = pts[pts.length - 1];
    return { pts, end: { x: laneX, z: end.z, yaw: travelDirZ < 0 ? 0 : Math.PI } };
  };
  /** 公路接近智慧場：沿正確車道開到閘口旁邊才轉入凹入入口車道，
   *  再沿通道倒車入格。pose 為目前／出場後姿態。 */
  const paidRoadApproachPts = (
    lot: PaidParkingLot, stall: PaidParkingStall,
    pose: { x: number; z: number; yaw: number },
  ): RoutePoint[] => {
    const side = paidSide(lot);
    const fwdX = -Math.sin(pose.yaw);
    const fwdZ = -Math.cos(pose.yaw);
    // 已在閘口旁對正入口車道朝場內：直行進場，不繞回對向車道
    if (fwdX * side > 0.3 && Math.abs(pose.z - lot.gate.z) < 4.5) {
      return [
        { x: lot.aisle.x - side * 4.2, z: lot.gate.z, maxSpeed: 1.0 },
        ...paidEntryInsidePts(lot, stall),
      ];
    }
    // 在入口車道朝外（出場中又選同場格）：直線倒車退回場內通道
    // 停穩再進格，不在閘口旁組回頭車道點卡機箱／標示。
    const inEntranceApron = Math.abs(pose.z - lot.gate.z) < 6 &&
      (pose.x - lot.gate.x) * side < 2 && (pose.x - HIGHWAY_X) * side > -2;
    if (inEntranceApron && fwdX * side < -0.3) {
      return [
        { x: lot.aisle.x - side * 4.2, z: lot.gate.z, reverse: true, halt: true, maxSpeed: 0.75 },
        ...paidEntryInsidePts(lot, stall),
      ];
    }
    // 已過閘門朝外開：前方迴轉到對向車道再回來轉入，不組回頭點。
    const passedGate = (fwdZ < -0.3 && pose.z < lot.gate.z - 12) ||
      (fwdZ > 0.3 && pose.z > lot.gate.z + 12);
    if (passedGate && Math.abs(pose.x - HIGHWAY_X) < 16) {
      const travelDirZ = fwdZ < 0 ? -1 : 1;
      const laneX = highwayLaneX(travelDirZ < 0);
      const otherLaneX = highwayLaneX(travelDirZ > 0) + (travelDirZ > 0 ? -1.2 : 1.2);
      const turnZ = pose.z + travelDirZ * 16;
      const pts: RoutePoint[] = [
        { x: laneX, z: turnZ, maxSpeed: 2.4 },
        ...bezierTurnPts(
          { x: laneX, z: turnZ },
          { x: laneX, z: turnZ + travelDirZ * 16 },
          { x: otherLaneX, z: turnZ + travelDirZ * 6 },
          { maxSpeed: 0.75 }, 20),
        { x: otherLaneX, z: turnZ - travelDirZ * 12, maxSpeed: 2.2 },
      ];
      // 回程姿態在對向車道朝閘門，遞迴組正常接近（不再過閘門）
      pts.push(...paidRoadApproachPts(lot, stall, {
        x: otherLaneX, z: turnZ - travelDirZ * 12,
        yaw: travelDirZ < 0 ? Math.PI : 0,
      }));
      return pts;
    }
    const travelDirZ = pose.z > lot.gate.z + 8 ? -1
      : pose.z < lot.gate.z - 8 ? 1
      : fwdZ < -0.3 ? -1 : 1;
    const laneX = highwayLaneX(travelDirZ < 0);
    const pts: RoutePoint[] = [];
    // 先平順併入正確車道（在到閘口之前完成，不在路口斜切）
    if (Math.abs(pose.x - laneX) > 0.45) {
      const mergeZ = pose.z + travelDirZ * 16;
      const steps = 6;
      for (let i = 1; i <= steps; i++) {
        const u = i / steps, sm = u * u * (3 - 2 * u);
        pts.push({ x: pose.x + (laneX - pose.x) * sm, z: pose.z + (mergeZ - pose.z) * u, maxSpeed: 2.4 });
      }
    }
    const turnStartZ = lot.gate.z - travelDirZ * 7;
    const curZ = pts.length ? pts[pts.length - 1].z : pose.z;
    if (travelDirZ * (turnStartZ - curZ) > 1) {
      if (travelDirZ * (lot.gate.z - travelDirZ * 18 - curZ) > 1) {
        pts.push({ x: laneX, z: lot.gate.z - travelDirZ * 18, maxSpeed: 3.2 });
      }
      pts.push({ x: laneX, z: turnStartZ, maxSpeed: 1.5 });
      pts.push(...bezierTurnPts(
        { x: laneX, z: turnStartZ },
        { x: laneX, z: lot.gate.z },
        { x: laneX + side * 7, z: lot.gate.z },
        { maxSpeed: 1.05 }));
    } else {
      // 已在閘口旁邊：停穩在路口再轉入入口車道
      pts.push({ x: laneX, z: lot.gate.z, halt: true, maxSpeed: 1.2 });
      pts.push({ x: laneX + side * 7, z: lot.gate.z, maxSpeed: 1.0 });
    }
    pts.push({ x: lot.aisle.x - side * 4.2, z: lot.gate.z, maxSpeed: 1.15 });
    pts.push(...paidEntryInsidePts(lot, stall));
    return pts;
  };
  const currentPaidLot = (): PaidParkingLot | null =>
    PAID_PARKING_LOTS.find((lot) => inPaidLot(lot, van.x, van.z, van.y)) ?? null;
  let prevVanX = van.x;
  let prevVanZ = van.z;
  const checkPaidParking = (dt: number): void => {
    for (const lot of PAID_PARKING_LOTS) {
      const inside = inPaidLot(lot, van.x, van.z, van.y);
      let ses = paidSessions.get(lot.id);
      if (inside && !ses && state.mode === 'driving') {
        // 先建暫定 session，不立即收費：擦過邊界不算進場停車。
        ses = ensurePaidSession(lot);
      }
      if (ses && !ses.chargeable && state.mode === 'driving') {
        // 收費成立條件：停入格位（格心 3.4m 內）或充電中。
        // 不用「跨閘線」成立：山頂泥土路進單格的路線本身就跨過
        // 閘線延伸段（x≈-44.8、z=-75.2），用閘線判定會把去
        // 單格／路過轉彎的車誤判進場收費、出場再硬擋卡死
        // （2026-12-20 入口缺陷實測）。只穿通道未停格出場不收費，
        // 停格／充電者出場未繳仍硬擋。
        const nearStall = lot.stalls.some((st) => Math.hypot(van.x - st.x, van.z - st.z) < 3.4);
        if (nearStall || ses.chargingStallId) {
          ses.chargeable = true;
          hud.showToast(`🅿 進入${lot.name} — 出場繳費 NT$${lot.fee}／次，每格有 Type 2／CCS2 充電座`, 3800);
        }
      }
      if (!inside && ses && (ses.paid || !ses.chargeable)) {
        const b = lot.bounds;
        const margin = ses.paid ? 3 : 1.5;
        if (van.x < b.minX - margin || van.x > b.maxX + margin || van.z < b.minZ - margin || van.z > b.maxZ + margin) {
          paidSessions.delete(lot.id);
          ses = undefined;
        }
      }
      // 出場方向：車頭朝閘門外
      const exitDir = lot.gate.side === 'east' ? { x: 1, z: 0 }
        : lot.gate.side === 'west' ? { x: -1, z: 0 }
        : lot.gate.side === 'north' ? { x: 0, z: -1 } : { x: 0, z: -1 };
      const fwdX = -Math.sin(van.yaw), fwdZ = -Math.cos(van.yaw);
      const headingOut = fwdX * exitDir.x + fwdZ * exitDir.z > 0.3;
      const gateDist = Math.hypot(van.x - lot.gate.x, van.z - lot.gate.z);
      const autopilotPayExit = autopilot.route?.stops.some((st) => st.id === 'paid-gate-pay') ?? false;
      // 步行／騎單車在場內接近閘門同樣鎖桿（2026-12-26 Mo 穿桿）：
      // 未繳費桿不抬、欄杆碰撞擋人車；繳費後感應才抬桿放行。
      const playerPos = state.mode === 'biking' ? { x: bike.x, z: bike.z }
        : state.mode === 'walking' || state.mode === 'sitting' ? { x: camping.x, z: camping.z } : null;
      const playerHold = !!playerPos && paidFeeDue(lot) &&
        inPaidLot(lot, playerPos.x, playerPos.z, van.y) &&
        Math.hypot(playerPos.x - lot.gate.x, playerPos.z - lot.gate.z) < 9.5;
      const hold = (paidFeeDue(lot) && gateDist < 9.5 && (headingOut || autopilotPayExit) &&
        (inside || inPaidLot(lot, prevVanX, prevVanZ, van.y))) || playerHold;
      paidParking.setGateHold(lot.id, hold);
      if (hold && ses && elapsed - ses.noticeAt > 8) {
        ses.noticeAt = elapsed;
        hud.showToast(`🎫 出場請先繳費 NT$${paidTotal(lot)} — 點「繳停車費」或到繳費機付款`, 3800);
      }
      // 未繳費硬闖出場：擋回場內（閘桿不抬，車不能穿過去）。
      // 不只閘口 ±3m：從圍籬任何一側切出場外一樣擋回，必須
      // 付費感應從閘門出（2026-12-23 Mo 全五座規矩）。
      // 步距 >2m 是傳送／測試跳位，不擋；只穿通道未停格
      // （chargeable=false）照舊不收費放行。
      if (ses && ses.chargeable && !ses.paid && state.mode === 'driving' &&
          !inside && inPaidLot(lot, prevVanX, prevVanZ, van.y) &&
          Math.hypot(van.x - prevVanX, van.z - prevVanZ) < 2) {
        van.x = prevVanX; van.z = prevVanZ; van.speed = 0;
        van.root.position.set(van.x, van.y, van.z);
        hud.showToast(`🎫 尚未繳費 NT$${paidTotal(lot)} — 繳費後從閘門出場`, 3400);
      }
      // 充電進行：電池上升、度數累計、電纜連車；開動自動拔槍保護
      if (ses?.chargingStallId) {
        if (state.mode === 'driving' && Math.abs(van.speed) > 0.6) {
          stopCharging(lot, '車輛移動，充電槍自動脫離保護');
        } else {
          const before = cabin.power.batteryPercent;
          cabin.power.batteryPercent = Math.min(100, before + dt * 0.55);
          ses.chargeKwh += (cabin.power.batteryPercent - before) * 0.6;
          const stall = lot.stalls.find((st) => st.id === ses!.chargingStallId);
          if (stall) {
            const fx = -Math.sin(stall.charger.yaw), fz = -Math.cos(stall.charger.yaw);
            const from = new THREE.Vector3(
              stall.charger.x - fx * 0.35, lot.groundY + 0.78, stall.charger.z - fz * 0.35);
            const vfx = -Math.sin(van.yaw), vfz = -Math.cos(van.yaw);
            const to = new THREE.Vector3(
              van.x + vfz * 0.95 - vfx * 1.1, van.y + 0.9,
              van.z - vfx * 0.95 - vfz * 1.1);
            paidParking.updateChargeCable(from, to);
          }
          if (cabin.power.batteryPercent >= 100) stopCharging(lot, '🔋 電池已充滿 100%');
        }
      }
    }
    // 閘門感應含步行／騎單車玩家（繳費後騎車出場桿也要抬起）
    const gatePlayerPos = state.mode === 'biking' ? { x: bike.x, z: bike.z }
      : state.mode === 'walking' || state.mode === 'sitting' ? { x: camping.x, z: camping.z }
      : { x: van.x, z: van.z };
    paidParking.update(dt, van.x, van.z, gatePlayerPos.x, gatePlayerPos.z);
    prevVanX = van.x;
    prevVanZ = van.z;
  };
  // 跨區自動停車正式路段（2026-12-23 Mo 全五座規矩）：公路↔
  // 海岸路走聯絡小路，海岸路↔山頂走環山公路，絕不組直線跳點
  // 斜切田野／圍牆（舊版車庫選黃金海岸格在公路旁撞牆卡死）。
  const coastalLanePtLocal = (x: number, eastbound: boolean): RoutePoint => {
    const dz = (getRoadCenterZ(x + 1) - getRoadCenterZ(x - 1)) / 2;
    const dirx = eastbound ? 1 : -1;
    const dirz = eastbound ? dz : -dz;
    const dl = Math.hypot(dirx, dirz) || 1;
    return { x: x + (-dirz / dl) * 1.65, z: getRoadCenterZ(x) + (dirx / dl) * 1.65, maxSpeed: 3.8 };
  };
  const coastalLanePtsLocal = (eastbound: boolean, fromX: number, toX: number): RoutePoint[] => {
    const pts: RoutePoint[] = [];
    const step = eastbound ? 9 : -9;
    for (let x = fromX; eastbound ? x < toX : x > toX; x += step) pts.push(coastalLanePtLocal(x, eastbound));
    pts.push(coastalLanePtLocal(toX, eastbound));
    return pts;
  };
  const connectorPtsLocal = (outbound: boolean): RoutePoint[] => {
    const arcs: number[] = [];
    for (let a = 48; a < CONNECTOR_LENGTH;) {
      arcs.push(a);
      a += a < 195 || a > CONNECTOR_LENGTH - 175 ? 6 : 18;
    }
    arcs.push(CONNECTOR_LENGTH);
    const ordered = outbound ? arcs : [...arcs].reverse();
    return ordered.map((a) => {
      const pt = getConnectorLanePoint(a, outbound);
      const cap = connectorSpeedCapAtArc(a);
      return { ...pt, maxSpeed: Math.min(cap, 10) };
    });
  };
  const highwayToCoastalPts = (): RoutePoint[] => {
    // 公路南下到南端（聯絡小路起點 z≈-1426）再轉入小路北上走廊
    const pts: RoutePoint[] = [];
    for (let z = -200; z > -1400; z -= 120) pts.push({ x: highwayLaneX(true), z, maxSpeed: 10 });
    pts.push({ x: highwayLaneX(true), z: -1426, maxSpeed: 6 });
    pts.push(...connectorPtsLocal(true));
    pts.push(...coastalLanePtsLocal(false, 84, 48));
    return pts;
  };
  const coastalToHighwayPts = (fromX: number): RoutePoint[] => {
    const pts: RoutePoint[] = [
      ...coastalLanePtsLocal(true, fromX, 84),
      ...connectorPtsLocal(false),
    ];
    // 小路南端接回公路北上車道，一路北上到家／商店路段
    for (let z = -1400; z < -200; z += 120) pts.push({ x: highwayLaneX(false), z, maxSpeed: 10 });
    pts.push({ x: highwayLaneX(false), z: -120, maxSpeed: 6 });
    return pts;
  };
  const mountainUpPtsLocal = (): RoutePoint[] => {
    const pts: RoutePoint[] = [{ x: MOUNTAIN_ROAD_POINTS[0][0], z: MOUNTAIN_ROAD_POINTS[0][1], maxSpeed: 2.4 }];
    for (let arc = 6; arc < MOUNTAIN_ROAD_LENGTH - 4; arc += 3) {
      pts.push({ ...getMountainLanePoint(arc, true), maxSpeed: 3.8 });
    }
    pts.push({ x: -42, z: -80.5, maxSpeed: 1.6 });
    return pts;
  };
  const mountainDownPtsLocal = (): RoutePoint[] => {
    const pts: RoutePoint[] = [];
    for (let arc = MOUNTAIN_ROAD_LENGTH - 6; arc > 4; arc -= 3) {
      pts.push({ ...getMountainLanePoint(arc, false), maxSpeed: 3.8 });
    }
    pts.push({ x: MOUNTAIN_ROAD_POINTS[0][0], z: MOUNTAIN_ROAD_POINTS[0][1], maxSpeed: 2.4 });
    return pts;
  };
  const startAutoPark = (stall: AutoParkStall): boolean => {
    if (state.mode !== 'driving' || autopilot.status !== 'off') return false;
    if (stall.occupied) {
      hud.showToast(`🅿 ${stall.label}已有車停放 — 選旁邊的空格`, 2400);
      return false;
    }
    if (van.brakeTestOn) toggleBrakeTest();
    setEngineOn(true, false);
    const points: RoutePoint[] = [{ x: van.x, z: van.z }];
    let stopYaw = stall.yaw;
    let stopPointIndex = -1; // -1 = 路線最後一點；觀景格另加越過點讓投影抵達停靠弧長
    const extraStops: RouteStop[] = [];
    const paidNow = currentPaidLot();
    // 出場後姿態：目標路線一律從出場後車道位置組裝，不從場內
    // 原位置斜切馬路（舊版全家對面智慧場前後卡住主因）。
    let pose = { x: van.x, z: van.z, yaw: van.yaw };
    const targetZ = stall.paidLot?.gate.z ?? stall.z;
    const storeZoneNow = journey.storeParkingAt(van.x, van.z);
    const homeStallNow = homeStallIndexAt();
    if (paidNow && stall.paidLot?.id !== paidNow.id) {
      // 在收費場內選場外格子：先自動出場（閘門前繳費），到路口
      // 轉入朝目標方向的正確車道，再去目標格。
      const exit = paidExitPts(paidNow);
      for (const pt of exit.pts) points.push(pt);
      if (paidFeeDue(paidNow)) {
        extraStops.push({ pointIndex: 1 + exit.payIdx, id: 'paid-gate-pay', name: '停車場閘門繳費', inStall: false });
      }
      if (paidNow.id === 'familymart' || paidNow.id === 'seven') {
        const travelDirZ = targetZ < paidNow.gate.z ? -1 : 1;
        const turnPts = sideTurnIntoLanePts(points[points.length - 1].x, paidNow.gate.z, travelDirZ);
        for (const pt of turnPts) points.push(pt);
        pose = { x: highwayLaneX(travelDirZ < 0), z: turnPts[turnPts.length - 1].z, yaw: travelDirZ < 0 ? 0 : Math.PI };
      } else if (paidNow.id === 'beach' && stall.paidLot?.id === 'summit') {
        // 黃金海岸場 → 山頂場：出場後西行海岸路、環山公路上山。
        points.push(...coastalLanePtsLocal(false, 44, -48));
        points.push(...mountainUpPtsLocal());
        pose = { x: -42, z: -80.5, yaw: Math.PI };
      } else if (paidNow.id === 'summit' && stall.paidLot?.id === 'beach') {
        // 山頂場 → 黃金海岸場：下山、東行海岸路到前庭西行車道。
        points.push(...mountainDownPtsLocal());
        points.push(...coastalLanePtsLocal(true, -48, 44));
        pose = { x: 44, z: 4.4, yaw: Math.PI / 2 };
      } else if (paidNow.id === 'beach' && (stall.paidLot?.id === 'familymart' || stall.paidLot?.id === 'seven' || stall.store || stall.id.startsWith('home-'))) {
        // 黃金海岸場 → 公路側：東行海岸路、聯絡小路回公路北上車道。
        points.push(...coastalToHighwayPts(39));
        pose = { x: highwayLaneX(false), z: -84, yaw: Math.PI };
      } else if (paidNow.id === 'summit' && (stall.paidLot?.id === 'familymart' || stall.paidLot?.id === 'seven' || stall.store || stall.id.startsWith('home-'))) {
        // 山頂場 → 公路側：下山、東行海岸路、聯絡小路回公路。
        points.push(...mountainDownPtsLocal());
        points.push(...coastalToHighwayPts(-48));
        pose = { x: highwayLaneX(false), z: -84, yaw: Math.PI };
      } else {
        const end = points[points.length - 1];
        pose = { x: end.x, z: end.z, yaw: Math.PI };
      }
    } else if (storeZoneNow && stall.store?.id === storeZoneNow.id) {
      // 同店店前格互換：沿店前走道直行到目標格定位點再倒車入格。
      // 舊版先出場到公路車道，出口終點已越過定位點，接近路線
      // 組出車後方的點，車在護欄邊打轉（2026-12-20 回歸實測）。
      const aisleX = HIGHWAY_X + storeZoneNow.side * 4.6;
      const fwdX = -Math.sin(pose.yaw);
      const facingStore = fwdX * storeZoneNow.side > 0.3;
      points.push({ x: aisleX, z: pose.z, reverse: facingStore, halt: true, maxSpeed: 0.8 });
      pose = { x: aisleX, z: pose.z, yaw: stall.z < pose.z ? 0 : Math.PI };
    } else if (storeZoneNow) {
      // 在店門口選格（含對面後方智慧場）：先直行到路口轉入正確
      // 車道，再沿車道到目標出入口旁邊轉彎，不斜切馬路。
      const travelDirZ = targetZ < storeZoneNow.z ? -1 : 1;
      const exit = exitStorefrontToLanePts(storeZoneNow, travelDirZ, pose);
      for (const pt of exit.pts) points.push(pt);
      pose = exit.end;
    } else if ((homeStallNow >= 0 || inHomeParking(van.x, van.z)) && !stall.id.startsWith('home-')) {
      const exit = homeStallNow >= 0
        ? homeExitLotPts(HOME_PARK_STALL_Z[homeStallNow])
        : homeAisleExitPts();
      for (const pt of exit.pts) points.push(pt);
      if (homeParkFeeDue()) {
        extraStops.push({ pointIndex: 1 + exit.payIdx, id: 'home-gate-pay', name: '停車場閘門繳費', inStall: false });
      }
      const travelDirZ = targetZ < -19.4 ? -1 : 1;
      const turnPts = sideTurnIntoLanePts(points[points.length - 1].x, -19.4, travelDirZ);
      for (const pt of turnPts) points.push(pt);
      pose = { x: highwayLaneX(travelDirZ < 0), z: turnPts[turnPts.length - 1].z, yaw: travelDirZ < 0 ? 0 : Math.PI };
    } else if (journey.stage === 'garage' && van.z > -8.6 && !stall.id.startsWith('home-')) {
      // 車庫內選場外格：開捲門沿車道出庫併入北上車道再前往。
      garageAutoParkExit = true;
      journey.doorOpening = true;
      const curve = homeDrivewayCurve(5);
      for (const pt of curve) {
        if (pt.z < 0.4) points.push({ x: pt.x, z: pt.z, maxSpeed: 2.2 });
      }
      points.push({ x: highwayLaneX(true), z: -84, maxSpeed: 3.2 });
      pose = { x: highwayLaneX(true), z: -84, yaw: 0 };
    }
    if (stall.store && stall.stallZ !== undefined) {
      // 商店格：沿正確車道到出入口旁邊才轉彎，定位點停穩倒車入格。
      const store = stall.store;
      const zc = stall.stallZ;
      const poseFwdZ = -Math.cos(pose.yaw);
      const dirZ = Math.abs(poseFwdZ) > 0.3 ? (poseFwdZ < 0 ? -1 : 1)
        : pose.z > stall.z ? -1 : 1;
      const R = 4.2;
      const ARC_END_U = STORE_STALL_CENTER_U - 0.9;
      const PARK_U = STORE_STALL_CENTER_U - 0.25;
      const arcPt = (t: number) => {
        const u = (ARC_END_U - R) + R * (1 - Math.cos(t * Math.PI / 2));
        const w = dirZ * zc + R * (1 - Math.sin(t * Math.PI / 2));
        return { x: HIGHWAY_X + store.side * u, z: store.z + dirZ * w };
      };
      const staging = arcPt(0);
      const laneX = highwayLaneX(dirZ < 0);
      const sameSide = store.side === (dirZ < 0 ? 1 : -1);
      const inAisle = Math.abs(pose.x - staging.x) < 0.6 && storeZoneNow?.id === store.id;
      if (inAisle) {
        // 已在店前走道：沿走道直行到定位點（staging.x 就是走道中心）
        points.push({ x: staging.x, z: staging.z, maxSpeed: 1.1 });
      } else if (sameSide) {
        const preZ = staging.z - dirZ * 14;
        if (dirZ * (preZ - pose.z) > 2) points.push({ x: laneX, z: preZ, maxSpeed: 3.2 });
        const fromZ = points[points.length - 1].z;
        const fromX = points[points.length - 1].x;
        const steps = 7;
        for (let i = 1; i <= steps; i++) {
          const u = i / steps, sm = u * u * (3 - 2 * u);
          points.push({
            x: fromX + (staging.x - fromX) * sm,
            z: fromZ + (staging.z - fromZ) * u,
            maxSpeed: 2.0,
          });
        }
      } else {
        // 對面商店：S 形順向接近，不鉤回貼牆（見 oppositeStoreApproachPts）
        points.push(...oppositeStoreApproachPts(staging, laneX, store.side, dirZ, pose.z));
      }
      points.push({ x: staging.x, z: staging.z, halt: true, maxSpeed: 1.4 });
      for (let i = 1; i <= 12; i++) {
        const pt = arcPt(i / 12);
        points.push({ x: pt.x, z: pt.z, reverse: true, maxSpeed: 0.8 });
      }
      for (let i = 1; i <= 3; i++) {
        const u = ARC_END_U + (PARK_U - ARC_END_U) * (i / 3);
        points.push({ x: HIGHWAY_X + store.side * u, z: stall.z, reverse: true, maxSpeed: 0.9 });
      }
    } else if (stall.id.startsWith('home-')) {
      // 家前停車場（2026-12-17 擴充）：經 5.6m 閘門進 14m 寬通道，
      // 以 6m 迴轉半徑弧線轉入格子，不切圍籬角、不穿任何東西。
      const curStallIdx = homeStallIndexAt();
      const targetStallIdx = Number(stall.id.slice(5)) - 1;
      if (curStallIdx === targetStallIdx) {
        hud.showToast(`🅿 已經停在${stall.label}了 — 選其他空格或自動駕駛離場`, 2800);
        return true;
      }
      if (curStallIdx >= 0) {
        // 已停在格內再停其他格：先倒車出格到通道再轉入目標格，
        // 不能直接朝通道弧線起點開（格內掉頭卡住，Mo 實測）。
        points.push(...homeStallToStallPts(HOME_PARK_STALL_Z[curStallIdx], stall.z));
        // 末點是越過點（承接拉正蠕行），停靠點在其前一點
        stopPointIndex = points.length - 2;
      } else if (journey.stage === 'garage' && van.z > -8.6) {
        // 車庫內選格：先開捲門，沿車庫中央直行出庫，不斜切門框；
        // 出庫後對正閘門再西行進停車場。器材未裝完也放行停車，
        // 不能被捲門夾住（自動駕駛出發仍要裝完，兩者分開）。
        garageAutoParkExit = true;
        journey.doorOpening = true;
        points.push({ x: 206, z: -3.5, maxSpeed: 1.1 });
        points.push({ x: 206, z: -7, maxSpeed: 1.1 });
        points.push({ x: 206, z: -10.5, maxSpeed: 1.2 });
        points.push({ x: 207, z: -14.5, maxSpeed: 1.4 });
        points.push({ x: 208, z: -17.5, maxSpeed: 1.4 });
        points.push({ x: 208, z: -19.4, maxSpeed: 1.5 });
        points.push({ x: 205, z: -19.4, maxSpeed: 1.1 });
        points.push({ x: 201, z: -19.4, maxSpeed: 1.1 });
        points.push({ x: 197.5, z: -19.4, maxSpeed: 1.2 });
      } else {
        // 車道／閘口旁／公路／場內通道：先對正閘門軸線再西行進場
        // （homeEntryPts 正規化，不組回頭點卡起落架旁，Mo 截圖）。
        for (const pt of homeEntryPts(pose)) points.push(pt);
      }
      // 通道內先到格子側邊的弧線起點，再四分之一圓弧轉正朝西入格
      // （格內互轉已由 homeStallToStallPts 完整給出，不再加這段）
      if (curStallIdx < 0) {
      // 通道直行對正目標格再西行入格（2026-12-23 Mo 跑隔壁格）：
      // 舊 6m 大弧從閘門軸線斜切，弧線掃過鄰格、停妥偏一格。
      // 新版沿東側通道 x=196.5 直行到格口前 4m，4m 弧轉正朝西，
      // 再直線拉正停在目標格中心，不跨鄰格。
      const dir = Math.sign(stall.z + 19.4);
      {
        points.push({ x: 196.5, z: -19.4, maxSpeed: 1.1 });
        if (dir === 0) {
          points.push({ x: 192.5, z: stall.z, maxSpeed: 0.9 });
        } else {
          points.push({ x: 196.5, z: stall.z - dir * 4, maxSpeed: 1.0 });
          for (let i = 1; i <= 8; i++) {
            const t = (i / 8) * Math.PI / 2;
            points.push({
              x: 192.5 + 4 * Math.cos(t),
              z: stall.z - dir * 4 + dir * 4 * Math.sin(t),
              maxSpeed: 0.85,
            });
          }
        }
      }
      points.push({ x: 188.5, z: stall.z, maxSpeed: 0.8 });
      points.push({ x: stall.x - 0.3, z: stall.z, maxSpeed: 0.65 });
      stopPointIndex = points.length - 1;
      points.push({ x: stall.x - 1.6, z: stall.z, maxSpeed: 0.5 });
      }
    } else if (stall.id === 'beach-park' && pose.z < 18) {
      // 先對正車格軸線再直行進格：舊 S 彎會掃到北側三角錐。
      points.push({ x: -4, z: 11.8, maxSpeed: 1.0 });
      points.push({ x: -2.8, z: 12.7, maxSpeed: 0.9 });
      points.push({ x: -0.9, z: 16.2, maxSpeed: 0.8 });
      points.push({ x: stall.x, z: stall.z, maxSpeed: 0.7 });
    } else if (stall.id === 'mountain-park') {
      // 下層環山公路選山頂格：先沿正確車道上山到出口，再進營地，
      // 不從橋下直切上層平台。
      if (van.y < 23 && getMountainRoadProgress(pose.x, pose.z).dist < 12) {
        const arc0 = getMountainRoadProgress(pose.x, pose.z).arc;
        for (let arc = arc0 + 3; arc < MOUNTAIN_ROAD_LENGTH - 4; arc += 2) {
          points.push({ ...getMountainLanePoint(arc, true), maxSpeed: 1.6 });
        }
        points.push({ x: -42, z: -80.5, maxSpeed: 1.6 });
      }
      // 山頂營地單格在入口西側停車灣：經正式入口西行進格，
      // 不穿收費場車格／停放車。
      if (pose.x > -44.8 && pose.z < -82) {
        points.push({ x: -42, z: -80.5, maxSpeed: 2.2 });
        points.push({ x: -43.4, z: -79.4, maxSpeed: 1.5 });
      }
      points.push({ x: -44.6, z: -76.4, maxSpeed: 0.8 });
      // 南側寬弧進格：先拉直對正格軸線 z=-74.5 再西行，避免
      // 車身停在格北 1m 前後蠕行不宣告（2026-12-23 實測）。
      points.push({ x: -45.2, z: -75.6, maxSpeed: 0.65 });
      points.push({ x: -46.8, z: -74.6, halt: true, maxSpeed: 0.6 });
      points.push({ x: -48.5, z: -74.5, maxSpeed: 0.55 });
      points.push({ x: stall.x, z: stall.z, maxSpeed: 0.45 });
      stopPointIndex = points.length - 1;
      // 越過點讓投影抵達停靠弧長並修正車頭朝向，不停在格北側蠕行。
      points.push({ x: stall.x - 2.2, z: stall.z, maxSpeed: 0.55 });
    } else if (stall.id === 'viewpoint-park') {
      // 觀景休息站：依車頭方向決定進格朝向。平台在路側，近距離由
      // 車道橫移進格時車頭朝東北（與格子標線軸反向）；舊版停靠 yaw
      // 鎖西南，車到格前被迫掉頭繞圈停不進去（2026-12-18 實測）。
      const vpArc = getMountainRoadProgress(stall.x, stall.z).arc;
      const vanArc = getMountainRoadProgress(pose.x, pose.z).arc;
      const center = getMountainRoadPointAtArc(vpArc);
      const parkOff = (stall.x - center.x) * -center.dz + (stall.z - center.z) * center.dx;
      const fwdX = -Math.sin(pose.yaw), fwdZ = -Math.cos(pose.yaw);
      const travelDir = fwdX * center.dx + fwdZ * center.dz >= 0 ? 1 : -1;
      const laneOff = travelDir * 1.65;
      const profilePt = (arc: number, off: number): RoutePoint => {
        const c = getMountainRoadPointAtArc(arc);
        return { x: c.x - c.dz * off, z: c.z + c.dx * off, maxSpeed: 2.4 };
      };
      const aheadM = travelDir * (vpArc - vanArc);
      if (aheadM > 18) {
        // 先沿車道走到剖面起點（不斜切彎道護欄），再平滑滑出進平台
        for (let a = vanArc + travelDir * 6; travelDir * (vpArc - travelDir * 18 - a) > 0; a += travelDir * 6) {
          const pt = profilePt(a, laneOff);
          pt.maxSpeed = 1.6;
          points.push(pt);
        }
        // 還在 18m 外：沿山路平滑滑出車道進平台，停靠朝向依行進方向
        for (let d = -18; d <= 0; d += 3) {
          const u = (d + 18) / 18;
          const sm = u * u * (3 - 2 * u);
          const pt = profilePt(vpArc + travelDir * d, laneOff + (parkOff - laneOff) * sm);
          pt.maxSpeed = 1.4;
          points.push(pt);
        }
        stopYaw = travelDir > 0 ? stall.yaw : stall.yaw - Math.PI;
      } else {
        // 已在觀景點旁（或剛過）：先在車道對正，再逐段低速橫移到
        // 平台；最後一段由西側進格，車頭朝東北，停靠 yaw 對齊進格方向。
        if (aheadM > 6) {
          const mid = profilePt(vanArc + travelDir * 3, laneOff);
          mid.maxSpeed = 0.9;
          points.push(mid);
          const lanePt = profilePt(vpArc - travelDir * 6, laneOff);
          lanePt.maxSpeed = 0.9;
          points.push(lanePt);
        }
        for (const off of [-1.5, -3.0, -4.5, -6.0]) {
          const pt = profilePt(vpArc, off);
          pt.maxSpeed = 0.55;
          points.push(pt);
        }
        const lastPt = points[points.length - 1];
        stopYaw = Math.atan2(-(stall.x - lastPt.x), -(stall.z - lastPt.z));
        // 末段對正點：沿進格軸線直線進格，車身拉正再停
        // （舊版橫移後直接斜入格心，停妥斜約 4.5°，稽核 B）。
        const dLast = Math.hypot(stall.x - lastPt.x, stall.z - lastPt.z);
        if (dLast > 2.4) {
          const u = 2.2 / dLast;
          points.push({ x: stall.x - (stall.x - lastPt.x) * u, z: stall.z - (stall.z - lastPt.z) * u, maxSpeed: 0.5 });
        }
      }
      points.push({ x: stall.x, z: stall.z, maxSpeed: 0.55 });
      stopPointIndex = points.length - 1;
      // 越過點：車停在格中心前 0.35m 時投影弧長差 >0.12，抵達判定
      // 永遠不成立原地蠕行（2026-12-18 實測三種接近都卡在格內）。
      const ofx = -Math.sin(stopYaw), ofz = -Math.cos(stopYaw);
      points.push({ x: stall.x + ofx * 2, z: stall.z + ofz * 2, maxSpeed: 0.55 });
    } else if (stall.paidLot && stall.paidStall) {
      // 收費充電停車場：沿正確車道到閘口旁邊才轉入凹入入口，
      // 沿通道到格旁停穩、倒車入格；同場互轉先出格到通道。
      const lot = stall.paidLot;
      const cur = vanPaidStall();
      if (cur && cur.stall.id === stall.id) {
        hud.showToast(`🅿 已經停在${stall.label}了 — 插槍充電或選其他空格`, 3000);
        return true;
      }
      if (inPaidLot(lot, van.x, van.z, van.y)) {
        points.push(...paidInsideToStallPts(lot, stall.paidStall));
      } else if (lot.id === 'familymart' || lot.id === 'seven') {
        points.push(...paidRoadApproachPts(lot, stall.paidStall, pose));
      } else if (lot.id === 'beach') {
        // 已在入口車道對正朝南：直行進場；朝北出場中選同場格：
        // 直線倒車退回通道停穩，不繞海岸路回頭卡閘門機。
        const poseFwdZ = -Math.cos(pose.yaw);
        if (Math.abs(pose.x - lot.gate.x) < 4.5 && pose.z < lot.aisle.z + 2 && poseFwdZ > 0.3) {
          points.push({ x: lot.gate.x, z: lot.aisle.z - 4.2, maxSpeed: 1.1 });
        } else if (Math.abs(pose.x - lot.gate.x) < 4.5 && pose.z < lot.aisle.z + 2 && poseFwdZ < -0.3) {
          // 倒車退到通道中央停穩再進格弧線（只退到閘口會甩尾掃圍籬）
          points.push({ x: lot.gate.x, z: lot.aisle.z, reverse: true, halt: true, maxSpeed: 0.75 });
        } else if (pose.x < lot.gate.x) {
          // 西側東行靠右車道 → 前庭西側進場線右轉南下，不逆向、不斜切。
          points.push({ x: 16, z: 5.4, maxSpeed: 2.4 });
          points.push({ x: 22.5, z: 6.8, maxSpeed: 1.4 });
          points.push(...bezierTurnPts(
            { x: 22.5, z: 6.8 }, { x: lot.gate.x, z: 7.4 }, { x: lot.gate.x, z: 10.6 },
            { maxSpeed: 1.0 }));
        } else {
          // 在公路／車庫選黃金海岸格：先沿公路南下、聯絡小路、
          // 海岸路西行到前庭，不組直線跳點斜切（2026-12-23 撞牆）。
          if (pose.x > 150) {
            if (pose.z > -84) points.push({ x: highwayLaneX(true), z: -84, maxSpeed: 3.2 });
            points.push(...highwayToCoastalPts());
          }
          // 東側西行靠右車道 → 路口左轉，經全寬迴轉前庭對正閘門。
          points.push({ x: 44, z: 4.4, maxSpeed: 2.4 });
          points.push({ x: 37.5, z: 4.4, maxSpeed: 1.4 });
          points.push(...bezierTurnPts(
            { x: 37.5, z: 4.4 }, { x: lot.gate.x, z: 4.4 }, { x: lot.gate.x, z: 10.6 },
            { maxSpeed: 1.0 }, 14));
        }
        if (!(poseFwdZ < -0.3 && Math.abs(pose.x - lot.gate.x) < 4.5 && pose.z < lot.aisle.z + 2)) {
          points.push({ x: lot.gate.x, z: lot.aisle.z - 4.2, maxSpeed: 1.1 });
        }
        points.push(...paidEntryInsidePts(lot, stall.paidStall));
      } else {
        // 山頂：下層山路先沿正確車道上山；已在上層則沿泥土路
        // 到閘門旁邊直行進通道。入口朝南出場中選同場格則直線
        // 倒車退回通道，不回頭卡閘門機。
        if (pose.x > 100) {
          // 在公路／車庫選山頂格：公路南下、聯絡小路、海岸路
          // 西行、環山公路上山，正式路段全程（2026-12-23 規矩）。
          if (pose.z > -84) points.push({ x: highwayLaneX(true), z: -84, maxSpeed: 3.2 });
          points.push(...highwayToCoastalPts());
          points.push(...coastalLanePtsLocal(false, 44, -48));
          points.push(...mountainUpPtsLocal());
          pose = { x: -42, z: -80.5, yaw: Math.PI };
        } else if (van.y < 23 && getMountainRoadProgress(pose.x, pose.z).dist < 12) {
          const arc0 = getMountainRoadProgress(pose.x, pose.z).arc;
          for (let arc = arc0 + 3; arc < MOUNTAIN_ROAD_LENGTH - 4; arc += 2) {
            points.push({ ...getMountainLanePoint(arc, true), maxSpeed: 1.6 });
          }
          points.push({ x: -42, z: -80.5, maxSpeed: 1.6 });
          pose = { x: -42, z: -80.5, yaw: Math.PI };
        }
        const summitFwdZ = -Math.cos(pose.yaw);
        if (Math.abs(pose.x - lot.aisle.x) < 4 && pose.z < -70 && summitFwdZ < -0.3) {
          points.push({ x: lot.aisle.x, z: -76, reverse: true, halt: true, maxSpeed: 0.75 });
        } else {
          if (pose.z < -76) {
            points.push({ x: -42, z: -80.5, maxSpeed: 2.2 });
            points.push({ x: -43.6, z: -79.6, maxSpeed: 1.5 });
          }
          points.push({ x: lot.aisle.x, z: -76, maxSpeed: 1.2 });
        }
        points.push(...paidEntryInsidePts(lot, stall.paidStall));
      }
    } else {
      const fx = -Math.sin(stall.yaw), fz = -Math.cos(stall.yaw);
      points.push({ x: stall.x - fx * 11, z: stall.z - fz * 11, maxSpeed: 2.2 });
      points.push({ x: stall.x - fx * 7.5, z: stall.z - fz * 7.5, maxSpeed: 1.4 });
      points.push({ x: stall.x - fx * 4, z: stall.z - fz * 4, maxSpeed: 1.0 });
      points.push({ x: stall.x, z: stall.z, maxSpeed: 1.0 });
    }
    // 跨區長路線（公路↔海岸／山頂）用公路巡航速，場內短路線維持慢速
    let routeLen = 0;
    for (let i = 1; i < points.length; i++) routeLen += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    const route: AutopilotRoute = {
      points,
      stops: [...extraStops, { pointIndex: stopPointIndex >= 0 ? stopPointIndex : points.length - 1, id: 'autopark', name: stall.label, yaw: stopYaw, inStall: true }],
      destName: stall.label,
      cruiseSpeed: routeLen > 400 ? 10 : 3.2,
    };
    autopilot.route = route;
    autopilot.arcs = routeArcLengths(route.points);
    autopilot.nextStopIdx = 0;
    autopilot.progressArc = 0;
    autopilot.reversing = false;
    resetOvertake();
    autopilot.status = 'driving';
    autopilot.pausedStopName = null;
    autopilot.pausedInStall = false;
    autopilot.remainingM = autopilot.arcs[autopilot.arcs.length - 1];
    autopilot.nextStopName = stall.label;
    audio.playSwitchClick();
    syncAutopilotVisuals();
    hud.showToast(`🅿 自動停車 → ${stall.label}，停正置中。碰左下操縱桿立即接管`, 3200);
    return true;
  };

  /** 每幀駕駛更新時呼叫：回傳要覆寫的手動輸入，或 null 表示沒啟用。 */
  let autopilotStuckT = 0;
  let autopilotBlockedT = 0;
  const autopilotDriveInput = (
    manual: { throttle: number; steer: number; handbrake: boolean },
    dt = 1 / 60
  ): { throttle: number; steer: number; handbrake: boolean } | null => {
    if (autopilot.status === 'off' || !autopilot.route) return null;
    if (autopilot.status === 'paused') {
      // 已停入停車格不用雙閃；路邊暫停才雙閃警示。
      if (autopilot.pausedInStall) clearAutoSignal();
      else setAutoSignal('hazard');
      return { throttle: 0, steer: 0, handbrake: true };
    }
    // 安全接管：玩家碰方向／油門／煞車，立刻取消自動駕駛。
    if (Math.abs(manual.throttle) > 0.12 || Math.abs(manual.steer) > 0.15 || manual.handbrake) {
      cancelAutopilot('🖐 手動接管 — 自動駕駛已取消');
      return null;
    }
    const step = autopilotStep(autopilot.route, autopilot.arcs, van, autopilot.nextStopIdx, autopilot.progressArc);
    autopilot.progressArc = Math.max(autopilot.progressArc, step.projArc);
    // 定位點停穩後鎖定進倒車段，不在換檔點前後翻段振盪。
    if (step.haltArc !== null && Math.abs(van.speed) < 0.45 && step.projArc > step.haltArc - 0.5) {
      autopilot.progressArc = Math.max(autopilot.progressArc, step.haltArc + 0.15);
    }
    autopilot.reversing = step.reversing;
    autopilot.remainingM = step.remainingM;
    autopilot.nextStopName = step.nextStopName;
    updateAutoSignal(dt);
    if (step.arrivedStop && step.arrivedStop.id === 'autopark') {
      van.speed = 0;
      const label = step.arrivedStop.name;
      clearAutoSignal(); // 已停入停車格：雙閃／方向燈關閉
      garageAutoParkExit = false;
      autopilot.status = 'off';
      autopilot.route = null;
      autopilot.nextStopName = null;
      autopilot.pausedStopName = null;
      autopilot.pausedInStall = false;
      syncAutopilotVisuals();
      audio.playSwitchClick();
      hud.showToast(`🅿 已自動停入${label} — 停正置中，點「停車下車」開始露營／買東西`, 4200);
      return { throttle: 0, steer: 0, handbrake: true };
    }
    if (step.arrivedStop?.id === 'paid-gate-pay') {
      const lot = currentPaidLot();
      if (!lot || !paidFeeDue(lot)) {
        autopilot.nextStopIdx++;
        autopilot.nextStopName = autopilot.route.stops[autopilot.nextStopIdx]?.name ?? null;
        return { throttle: Math.max(step.throttle, 0.4), steer: step.steer, handbrake: false };
      }
    }
    if (step.arrivedStop?.id === 'home-gate-pay' && !homeParkFeeDue()) {
      // 已按提示按鈕在車上繳費（不用下車）：不再停在繳費點，直接穿閘門出場。
      autopilot.nextStopIdx++;
      autopilot.nextStopName = autopilot.route.stops[autopilot.nextStopIdx]?.name ?? null;
      return { throttle: Math.max(step.throttle, 0.4), steer: step.steer, handbrake: false };
    }
    if (step.arrivedStop) {
      autopilot.nextStopIdx++;
      autopilot.status = 'paused';
      autopilot.pausedInStall = !!step.arrivedStop.inStall;
      // 已停入停車格（商店格／觀景格）不用雙閃，關閉倒車過程的
      // 雙閃；路邊暫停靠站才保持雙閃警示。
      if (autopilot.pausedInStall) clearAutoSignal();
      else setAutoSignal('hazard');
      autopilot.pausedStopName = step.arrivedStop.name;
      autopilot.nextStopName = autopilot.route.stops[autopilot.nextStopIdx]?.name ?? null;
      van.speed = 0;
      audio.playSwitchClick();
      hud.showToast(step.arrivedStop.id === 'paid-gate-pay'
        ? `🎫 已停在停車場閘門前 — 點「繳停車費」，繳完閘門開啟自動出場`
        : step.arrivedStop.id === 'home-gate-pay'
        ? `🎫 已停在停車場閘門前 — 點「繳停車費 NT$${HOME_PARK_FEE}」，繳完閘門開啟自動出場`
        : step.arrivedStop.id === 'viewpoint'
          ? '📸 已自動停靠山路觀景點 — 下車走到木牌旁拍照看山谷，回車上點上方「路線設定」繼續自動駕駛'
          : `🛑 已自動停靠${step.arrivedStop.name} — 點「下車買東西」，買完回車上點上方「路線設定」繼續自動駕駛`, 4600);
      syncAutopilotVisuals();
      return { throttle: 0, steer: 0, handbrake: true };
    }
    if (step.arrivedDest) {
      const destName = autopilot.route.destName;
      van.speed = 0;
      clearAutoSignal(); // 抵達目的地停好：自動燈號關閉
      if (autopilot.dest === 'home') {
        autopilot.status = 'off';
        autopilot.route = null;
        syncAutopilotVisuals();
        arriveHomeAtGarage();
      } else {
        cancelAutopilot(`🎉 自動駕駛抵達${destName}！停好車下車開始露營`);
      }
      return { throttle: 0, steer: 0, handbrake: true };
    }
    syncAutopilotVisuals();
    // 交通感知覆寫：跟車煞停／打燈超車優先於路線巡航速度；
    // 跟著停住的前車等待時不觸發下方停滯自救去頂前車。
    const trafficInput = applyTrafficControl(step, dt);
    if (trafficInput) {
      autopilotStuckT = 0;
      autopilotBlockedT = 0;
      return { throttle: trafficInput.throttle, steer: trafficInput.steer, handbrake: false };
    }
    // 停滯自救（Mo 影片：剩餘距離停滯數秒慢慢蹭）：行駛中車速近零
    // 超過 2.5 秒就低速蠕行脫困，不無限卡住。
    if (Math.abs(van.speed) < 0.12 && step.remainingM > 3 && step.targetSpeed > 0.3 && !step.haltGate) autopilotStuckT += dt;
    else autopilotStuckT = 0;
    if (autopilotStuckT > 2.5) {
      return { throttle: step.reversing ? -0.55 : 0.55, steer: step.steer, handbrake: false };
    }
    // 頂牆／頂閘門保護：車速近零、目標速度也近零、剩餘還很遠
    // 持續 6 秒就取消自駕停穩，不無限頂著牆橫衝直撞（Mo 卡牆）。
    if (Math.abs(van.speed) < 0.12 && step.remainingM > 3 && step.targetSpeed <= 0.3 && !step.haltGate) {
      autopilotBlockedT += dt;
      if (autopilotBlockedT > 6) {
        autopilotBlockedT = 0;
        cancelAutopilot('🛑 自動駕駛前方受阻，已停穩取消 — 請手動接管或重新選格');
        return { throttle: 0, steer: 0, handbrake: true };
      }
    } else autopilotBlockedT = 0;
    return { throttle: step.throttle, steer: step.steer, handbrake: false };
  };


  const enterOverlook = () => {
    overlookMode = true;
    overlookYaw = 0;
    overlookPitch = 0;
    overlookUserMoved = false;
    hud.showToast(pickText('站在觀景台鳥瞰山下 — 雲海與天氣一覽無遺，單指拖曳可 360 度轉動視角，雙指捏合縮放，按 E 或 Esc 離開觀景模式', '站在觀景台鳥瞰山下 — 雲海與天氣一覽無遺，單指拖曳可 360 度轉動視角，雙指捏合縮放，點「離開觀景」回到營地'), 3200);
  };

  const exitOverlook = () => {
    overlookMode = false;
  };

  const toggleOverlook = (): boolean => {
    if (overlookMode) exitOverlook();
    else enterOverlook();
    return overlookMode;
  };

  const syncCabinLightToVehicle = () => {
    const p = cabin.power;
    van.setInteriorDashLight(p.interiorLightColor, p.interiorLightBrightness, p.interiorLightOn);
    awning.setLightStyle(p.interiorLightColor, p.interiorLightBrightness, p.interiorLightOn);
  };

  const lightPanel = new CabinLightPanelUI({
    onColorChange: (hexColor) => {
      cabin.setInteriorLightColor(hexColor);
      syncCabinLightToVehicle();
      lightPanel.syncState(cabin.power.interiorLightColor, cabin.power.interiorLightBrightness, cabin.power.interiorLightOn);
      refreshLightPowerSummary();
    },
    onBrightnessChange: (brightness) => {
      cabin.setInteriorLightBrightness(brightness);
      syncCabinLightToVehicle();
      lightPanel.syncState(cabin.power.interiorLightColor, cabin.power.interiorLightBrightness, cabin.power.interiorLightOn);
      refreshLightPowerSummary();
    },
    onTogglePower: () => {
      const on = cabin.toggleInteriorLight();
      syncCabinLightToVehicle();
      audio.playSwitchClick();
      lightPanel.syncState(cabin.power.interiorLightColor, cabin.power.interiorLightBrightness, on);
      refreshLightPowerSummary();
      hud.showToast(on ? '車內燈光已開啟' : '車內燈光已關閉', 1400);
    },
    onResetWarmWhite: () => {
      cabin.resetInteriorLight();
      syncCabinLightToVehicle();
      audio.playSwitchClick();
      lightPanel.syncState(cabin.power.interiorLightColor, cabin.power.interiorLightBrightness, cabin.power.interiorLightOn);
      refreshLightPowerSummary();
      hud.showToast('車內燈光已重設為預設暖白光', 1500);
    },
    onClose: () => {
      closeLightPanel();
    },
  });

  // 電力分析摘要餵進燈光彈窗上方（Mo 2026-12-25）：分析與燈光盤同框，
  // 太陽能／淨功率／充電預估／負載明細／電池清水即時更新。
  let lastLightSummaryAt = -1;
  const refreshLightPowerSummary = (): void => {
    lastLightSummaryAt = elapsed;
    const p = cabin.power;
    const r = cabin.powerReading;
    const net = r?.netWatts ?? (p.solarWatts - p.loadWatts);
    const parts = (r?.breakdown ?? []).map((b) => `${b.label} ${b.watts}W`).join('・');
    lightPanel.setPowerSummary(
      `☀ 太陽能 <strong>+${p.solarWatts} W</strong>（${p.solarStatus}）<br>` +
      `淨功率 <strong>${net >= 0 ? '+' : ''}${net} W</strong>・${r?.etaLabel ?? ''}<br>` +
      `負載 -${p.loadWatts} W${parts ? `（${parts}）` : ''}<br>` +
      `🔋 電池 ${Math.round(p.batteryPercent)}%・💧 清水 ${Math.round(p.waterPercent)}%`
    );
  };

  // 觸控電視／電源面板（Mo 2026-12-24）：切第一人稱、站到螢幕正前方，
  // 螢幕置於畫面中間操作；關閉後維持第一人稱，要第三人稱用功能面板視角鍵。
  const focusCabinScreen = (kind: 'panel' | 'tv'): void => {
    state.cameraView = 'first';
    cabin.focusScreen(kind);
  };

  const openLightPanel = () => {
    if (state.screen !== 'playing' || state.mode !== 'cabin') return;
    // 電力分析面板常顯（Mo 2026-12-25 恢復），點右側燈光盤彈出調節窗
    cabin.setPanelDisplayOn(true);
    refreshLightPowerSummary();
    focusCabinScreen('panel');
    // Cleanly release pointer lock & active input drags so the user can freely drag the color wheel
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore if unsupported
      }
    }
    keys.clear();
    isDraggingLook = false;
    lookPointerId = null;
    touchControls.resetInputs();
    audio.playSwitchClick();
    lightPanel.open(cabin.power.interiorLightColor, cabin.power.interiorLightBrightness, cabin.power.interiorLightOn);
  };

  const closeLightPanel = () => {
    if (!lightPanel.isOpen()) return;
    lightPanel.close();
    cabin.setPanelDisplayOn(true); // 關閉彈窗面板仍常顯分析，不回待機黑屏（Mo 2026-12-25）
    audio.playSwitchClick();
  };

  const setCabinLightStyle = (hexColor: string, brightness?: number) => {
    cabin.setInteriorLightColor(hexColor);
    if (typeof brightness === 'number') {
      cabin.setInteriorLightBrightness(brightness);
    }
    syncCabinLightToVehicle();
    lightPanel.syncState(cabin.power.interiorLightColor, cabin.power.interiorLightBrightness, cabin.power.interiorLightOn);
    cabin.update(1 / 60, elapsed, atmosphere.solarFactor, atmosphere.weather, atmosphere.nightFactor, state.mode === 'cabin');
    awning.update(1 / 60, elapsed, atmosphere.nightFactor);
    renderer.render(scene, camera);
  };

  const toggleCabinLight = (): boolean => {
    const on = cabin.toggleInteriorLight();
    syncCabinLightToVehicle();
    if (lightPanel.isOpen()) {
      lightPanel.syncState(cabin.power.interiorLightColor, cabin.power.interiorLightBrightness, on);
    }
    audio.playSwitchClick();
    hud.showToast(on ? '車內燈光已開啟' : '車內燈光已關閉', 1500);
    return on;
  };

  const setHeadlightsOn = (on: boolean): boolean => {
    const next = van.setHeadlightsOn(on);
    state.headlightsOn = next;
    van.update(1 / 60, { throttle: 0, steer: 0, handbrake: true }, allObstacles, atmosphere.nightFactor);
    audio.playSwitchClick();
    hud.showToast(next ? '露營車頭燈已開啟 — 照亮前方沙灘與林道' : '露營車頭燈已關閉', 1600);
    renderer.render(scene, camera);
    return next;
  };

  const toggleHeadlights = (): boolean => {
    return setHeadlightsOn(!van.headlightsOn);
  };

  // --- 車燈／方向燈／雙閃／手煞車（駕駛座面板開關＋拉把＋鍵盤共用同一組動作）---
  const syncSignalState = (): void => {
    state.turnSignal = van.turnSignal;
    state.brakeLightsOn = van.braking;
  };

  const setTurnSignal = (mode: TurnSignalMode): void => {
    van.setTurnSignal(mode);
    syncSignalState();
  };

  const toggleHazard = (): void => {
    van.pressHazard();
    syncSignalState();
    audio.playSwitchClick();
    hud.showToast(van.turnSignal === 'hazard' ? '⚠ 雙閃燈已開啟 — 前後方向燈一起閃爍' : '雙閃燈已關閉', 1600);
  };

  const pressSignal = (side: 'left' | 'right'): void => {
    van.pressSignal(side);
    syncSignalState();
    audio.playSwitchClick();
    const label =
      van.turnSignal === 'left' ? '◀ 左方向燈開啟' : van.turnSignal === 'right' ? '右方向燈開啟 ▶' : '方向燈已關閉';
    hud.showToast(label, 1400);
  };

  // 車窗自動變色隱蔽（Mo）：開啟後依日夜自動深淺（白天深色隱蔽、
  // 夜晚更深），關閉回復透明。深淺每幀在 stepSimulation 平滑趨近。
  let windowTintOn = false;
  const toggleWindowTint = (): void => {
    windowTintOn = !windowTintOn;
    audio.playSwitchClick();
    hud.showToast(windowTintOn ? '🕶 車窗自動變色隱蔽已開啟 — 外面看不進來，裡面看得出去' : '車窗變色隱蔽已關閉，回復透明', 2200);
  };

  const toggleBrakeTest = (): boolean => {
    const on = van.toggleBrakeTest();
    syncSignalState();
    audio.playSwitchClick();
    hud.showToast(on ? '🛑 手煞車已拉起 — 車尾煞車燈亮著' : '手煞車已放下', 1600);
    return on;
  };

  /** 白點指到儀表板／CarPlay／方向燈按鈕列時，點一下做的事（3D 點按與右邊情境鍵共用）。 */
  const performDashAction = (kind: DashboardAction): void => {
    if (kind === 'cluster') {
      van.cycleClusterMode();
      audio.playSwitchClick();
      hud.showToast('儀表已切換里程／時間顯示', 1400);
    } else if (kind === 'headlight') {
      toggleHeadlights();
    } else if (kind === 'signal_left') {
      pressSignal('left');
    } else if (kind === 'signal_right') {
      pressSignal('right');
    } else if (kind === 'signal_hazard') {
      toggleHazard();
    } else if (kind === 'handbrake') {
      toggleBrakeTest();
    } else if (kind === 'autopilot') {
      openCarPlay('autopilot');
    } else if (kind === 'mailibao') {
      audio.playSwitchClick();
      van.mailibao.wake();
    }
  };

  /**
   * 白點目前指到的駕駛座儀表功能，E 鍵／提示橫條／右邊情境鍵共用的操作。
   * 指到 CarPlay 時開啟大面板音樂頁；點在螢幕下方按鈕的精確位置
   * 則走 3D 點按（tryHitDashboardControls），直接開對應頁面。
   */
  const operateDashboardAim = (): boolean => {
    if ((state.mode !== 'driving' && state.mode !== 'passenger') || state.cameraView !== 'first') return false;
    const aim = van.getDashboardAim(camera);
    if (!aim) return false;
    // 副駕只操作 CarPlay 螢幕，不碰方向燈／手煞車等駕駛開關。
    if (state.mode === 'passenger' && aim.kind !== 'carplay' && aim.kind !== 'mailibao') return false;
    if (aim.kind === 'carplay') {
      if (!van.carplayPowerOn) {
        van.setCarPlayPower(true);
        audio.playSwitchClick();
        openCarPlay('music'); // 點電源直接開主畫面（Mo：副駕點電源開主畫面）
        hud.showToast('⏻ CarPlay 已開啟 — 音樂／導航／自動駕駛／車控都在這裡', 2200);
      } else {
        openCarPlay('music');
      }
    } else {
      performDashAction(aim.kind);
    }
    return true;
  };

  // --- CarPlay 大面板：點車上小螢幕開啟，五張車控卡與音樂/導航全部連動真實狀態 ---
  /**
   * 接近自動停車場提示（2026-12-18 Mo）：駕駛／副駕在場外 55m 內，
   * CarPlay 閃爍顯示最近一座自動停車場名稱、距離與空位；家前場與
   * 四座收費充電場都算。已進場、客廳／沙發／車庫階段不提示；
   * 高度差過濾避免下層山路誤報山頂停車場。
   */
  const nearbyParkingAlert = (): CarPlayOverlayState['nearbyParking'] => {
    if (state.mode !== 'driving' && state.mode !== 'passenger') return null;
    if (journey.stage === 'sofa' || journey.stage === 'living' || journey.stage === 'garage' || journey.stage === 'returned') return null;
    const vanH = van.y;
    const candidates: NonNullable<CarPlayOverlayState['nearbyParking']>[] = [];
    const addCandidate = (
      id: string, name: string, gateX: number, gateZ: number,
      available: number, charging: boolean, inside: boolean,
    ) => {
      if (inside) return;
      const distanceM = Math.hypot(van.x - gateX, van.z - gateZ);
      if (distanceM > 55) return;
      if (Math.abs(getSurfaceHeight(gateX, gateZ) - vanH) > 3) return;
      candidates.push({ id, name, distanceM, available, charging });
    };
    addCandidate(
      'home', '家前停車場', HOME_PARK_GATE.x, HOME_PARK_GATE.z,
      HOME_PARK_STALL_Z.filter((_, i) => i !== 4).length, false,
      inHomeParking(van.x, van.z),
    );
    // 濱海營地附近智慧停車感應（2026-12-30 Mo）：接近 7-Eleven
    // 後方智慧停車場時，CarPlay 提示同時標明濱海營地就在前方。
    if (Math.hypot(van.x - COASTAL_CAMP.entrance.x, van.z - COASTAL_CAMP.entrance.z) < 130) {
      const sevenLot = PAID_PARKING_LOTS.find((l) => l.id === 'seven')!;
      addCandidate('coastal-smart', '濱海營地・7-Eleven 後方智慧停車場',
        sevenLot.gate.x, sevenLot.gate.z,
        sevenLot.stalls.filter((stall) => !stall.occupied).length, true,
        inPaidLot(sevenLot, van.x, van.z, van.y));
    }
    for (const lot of PAID_PARKING_LOTS) {
      addCandidate(
        lot.id, lot.shortName, lot.gate.x, lot.gate.z,
        lot.stalls.filter((stall) => !stall.occupied).length, true,
        inPaidLot(lot, van.x, van.z, van.y),
      );
    }
    candidates.sort((a, b) => a.distanceM - b.distanceM);
    return candidates[0] ?? null;
  };

  /** 目前待繳停車費（五座統一）：任何繳費都顯示在 CarPlay 自動支付。 */
  const currentParkingPayment = (): CarPlayOverlayState['parkingPayment'] => {
    for (const lot of PAID_PARKING_LOTS) {
      if (paidFeeDue(lot)) return { id: lot.id, name: lot.shortName, amount: paidTotal(lot) };
    }
    if (homeParkFeeDue()) return { id: 'home', name: '家前停車場', amount: HOME_PARK_FEE };
    return null;
  };
  const payCurrentParking = (): boolean => {
    for (const lot of PAID_PARKING_LOTS) if (payPaidParking(lot)) return true;
    return payHomeParkingFee();
  };

  const getCarPlayState = (): CarPlayOverlayState => {
    const onHighway = journey.stage === 'highway' || journey.stage === 'returning';
    const nav = navRoute();
    const dest = journey.stage === 'returning' || autopilot.dest === 'home' ? '家（車庫→客廳）' : onHighway ? destinationDef(journey.destination).name : nav.destName;
    const music = audio.getCarPlayMusicState();
    const track = CARPLAY_TRACKS[music.trackIdx];
    const fx = -Math.sin(van.yaw);
    const fz = -Math.cos(van.yaw);
    const headingDeg = ((Math.atan2(fx, -fz) * 180) / Math.PI + 360) % 360;
    return {
      powerOn: van.carplayPowerOn,
      timeText: state.timeText,
      batteryPct: cabin.power.batteryPercent,
      solarWatts: cabin.power.solarWatts,
      solarStatus: cabin.power.solarStatus,
      loadWatts: cabin.power.loadWatts,
      headlightsOn: van.headlightsOn,
      interiorLightOn: cabin.power.interiorLightOn,
      awningExtended: awning.extended,
      hazardOn: van.turnSignal === 'hazard',
      handbrakeOn: van.brakeTestOn,
      windowTintOn,
      windowTintPct: Math.round(van.windowTintLevel * 100),
      wipersOn: van.wipersOn,
      engineOn,
      raining: atmosphere.weather === 'rain',
      musicPlaying: music.playing,
      musicMode: music.mode,
      musicVolume: music.volume,
      musicTitle: track.title,
      musicArtist: track.artist,
      musicProgress: music.progress,
      musicTrackIdx: music.trackIdx,
      musicRepeat: music.repeat,
      musicElapsedSec: music.elapsedSec,
      musicDurationSec: music.durationSec,
      musicMuted: music.muted,
      locationName: getConnectorProgress(van.x, van.z).dist < 8 ? '營地聯絡小路' : onHighway && van.x > 170 ? '海岸公路' : getLocationName(van.x, van.z).replace(/^[^\u4e00-\u9fff]+/, ''),
      headingText: compassLabel(van.yaw).replace('朝向：', '朝向 '),
      headingDeg,
      speedKmh: state.speedKmh,
      destination: dest,
      destinationDistanceM: journey.stage === 'returning' || autopilot.dest === 'home' ? journey.homeDistanceM(van.x, van.z) : onHighway ? journey.distanceKm(van.x, van.z) * 1000 : nav.distanceM,
      vanX: van.x,
      vanZ: van.z,
      nearbyParking: nearbyParkingAlert(),
      parkingPayment: currentParkingPayment(),
      autopilot: autopilotOverlayState(),
    };
  };

  // 電視 CarPlay 的 YouTube 鍵跳播放視窗；播放窗在下方建立，先留轉接函式。
  let openYouTubeWindow: () => void = () => {};
  const carplayUI = new CarPlayOverlayUI({
    onToggleHeadlights: () => { audio.unlock(); toggleHeadlights(); carplayUI.update(getCarPlayState()); },
    onToggleInteriorLight: () => { audio.unlock(); toggleCabinLight(); carplayUI.update(getCarPlayState()); },
    onToggleAwning: () => { audio.unlock(); toggleAwning(); carplayUI.update(getCarPlayState()); },
    onToggleHazard: () => { audio.unlock(); toggleHazard(); carplayUI.update(getCarPlayState()); },
    onToggleHandbrake: () => { audio.unlock(); toggleBrakeTest(); carplayUI.update(getCarPlayState()); },
    onToggleWindowTint: () => { audio.unlock(); toggleWindowTint(); carplayUI.update(getCarPlayState()); },
    onToggleWipers: () => {
      audio.unlock();
      const on = van.toggleWipers();
      audio.playSwitchClick();
      hud.showToast(on ? '🌧 雨刷已開啟 — 前擋兩個雨刷刷動中' : '雨刷已關閉，回到停放位置', 2000);
      carplayUI.update(getCarPlayState());
    },
    onToggleEngine: () => { audio.unlock(); toggleEngine(); carplayUI.update(getCarPlayState()); },
    onMusicToggle: () => {
      audio.unlock();
      // 常駐音樂開關（🔊/🔇）與 CarPlay 同步：靜音時點播放先解除靜音。
      if (audio.isMusicMuted()) {
        audio.toggleMusicMute();
        audio.setCarPlayMusicPlaying(true);
      } else {
        audio.toggleCarPlayMusic();
      }
      carplayUI.update(getCarPlayState());
    },
    onMusicPrev: () => { audio.unlock(); audio.stepCarPlayTrack(-1); carplayUI.update(getCarPlayState()); },
    onMusicNext: () => { audio.unlock(); audio.stepCarPlayTrack(1); carplayUI.update(getCarPlayState()); },
    onMusicMode: (mode) => { audio.unlock(); audio.setCarPlayMusicMode(mode); carplayUI.update(getCarPlayState()); },
    onMusicVolume: (volume) => { audio.unlock(); audio.setCarPlayMusicVolume(volume); },
    onMusicSelect: (idx) => { audio.unlock(); if (audio.isMusicMuted()) audio.toggleMusicMute(); audio.selectCarPlayTrack(idx); carplayUI.update(getCarPlayState()); },
    onMusicRepeatCycle: () => { audio.cycleCarPlayRepeat(); carplayUI.update(getCarPlayState()); },
    onMusicSeek: (frac) => { audio.seekCarPlay(frac); carplayUI.update(getCarPlayState()); },
    onAutopilotDest: (dest) => {
      autopilot.dest = dest;
      if (dest === 'home' && autopilot.stops.size === 0) for (const st of HIGHWAY_STORES) autopilot.stops.add(st.id);
      audio.playSwitchClick();
      carplayUI.update(getCarPlayState());
    },
    onAutopilotToggleStop: (stopId) => {
      if (autopilot.stops.has(stopId)) autopilot.stops.delete(stopId);
      else autopilot.stops.add(stopId);
      audio.playSwitchClick();
      carplayUI.update(getCarPlayState());
    },
    onAutopilotSpeed: (mode) => {
      autopilot.speedMode = mode;
      if (autopilot.route) {
        const speeds = AUTOPILOT_SPEEDS[mode];
        autopilot.route.cruiseSpeed = autopilot.context === 'campsite' ? speeds.road : speeds.highway;
      }
      audio.playSwitchClick();
      carplayUI.update(getCarPlayState());
    },
    onAutopilotStart: () => startAutopilot(),
    onAutopilotContinue: () => continueAutopilot(),
    onAutopilotCancel: () => { cancelAutopilot('已取消自動駕駛，手動接管 🚐'); carplayUI.update(getCarPlayState()); },
    onAutoPark: (stallId) => {
      const stall = autoParkStalls().find((st) => st.id === stallId);
      if (!stall) return;
      if (startAutoPark(stall)) carplayUI.close();
      else carplayUI.update(getCarPlayState());
    },
    onPayParking: () => { audio.unlock(); if (payCurrentParking()) carplayUI.update(getCarPlayState()); },
    onClose: () => { carplayUI.close(); audio.playSwitchClick(); },
    onYouTube: () => openYouTubeWindow(),
    onPowerOff: () => {
      carplayUI.close();
      van.setCarPlayPower(false);
      audio.playSwitchClick();
      hud.showToast('⏻ CarPlay 已關閉 — 螢幕回到電源圖示，點電源再開啟', 2200);
      carplayUI.update(getCarPlayState());
    },
    onPowerOn: () => {
      van.setCarPlayPower(true);
      audio.playSwitchClick();
      hud.showToast('⏻ CarPlay 已開啟（遙控器）', 1800);
      carplayUI.update(getCarPlayState());
    },
  });

  const openCarPlay = (page: CarPlayOverlayPage): void => {
    // 駕駛與副駕都能操作 CarPlay（2026-12-16 Mo）；其他模式不行。
    if (state.mode !== 'driving' && state.mode !== 'passenger') return;
    van.setCarPlayPower(true);
    van.setCarPlayPage(page);
    carplayUI.open(page, getCarPlayState());
    audio.playSwitchClick();
  };

  /** 每幀把即時資訊餵給實體儀表與 CarPlay（速度、電量、時間、導航、負載）。 */
  const feedClusterInfo = (): void => {
    const onHighway = journey.stage === 'highway';
    const nav = navRoute();
    const dest = journey.stage === 'returning' ? '家（車庫）' : onHighway ? destinationDef(journey.destination).name : nav.destName;
    const navKm = journey.stage === 'returning' ? journey.homeDistanceM(van.x, van.z) / 1000 : onHighway ? journey.distanceKm(van.x, van.z) : nav.distanceM / 1000;
    // 車輛電器負載進鋰電系統：開大燈/雙閃/煞車燈，CarPlay 負載 W 數即時增加。
    cabin.vehicleLoadWatts =
      12 + // CarPlay + 儀表待機
      (van.headlightsOn ? 55 : 0) +
      (van.turnSignal === 'hazard' ? (van.blinkOn ? 36 : 6) : van.turnSignal !== 'off' ? (van.blinkOn ? 18 : 3) : 0) +
      (van.braking ? 21 : 0);
    const music = audio.getCarPlayMusicState();
    van.setClusterInfo({
      speedKmh: state.speedKmh,
      batteryPct: cabin.power.batteryPercent,
      timeText: state.timeText,
      nightFactor: atmosphere.nightFactor,
      navDest: dest,
      navKm,
      solarWatts: cabin.power.solarWatts,
      loadWatts: cabin.power.loadWatts,
      musicTitle: CARPLAY_TRACKS[music.trackIdx].title,
      musicPlaying: music.playing,
      autopilotText: autopilot.status === 'driving'
        ? `自動駕駛中 → ${autopilotDestName()}・剩餘 ${Math.round(autopilot.remainingM)}m`
        : autopilot.status === 'paused'
          ? `自動駕駛已停靠${autopilot.pausedStopName ?? ''}`
          : '',
      parkingAlertText: nearbyParkingText(nearbyParkingAlert()),
    });
    syncAutopilotVisuals();
    if (carplayUI.isOpen() && state.mode !== 'driving' && state.mode !== 'passenger' && !(state.mode === 'cabin' && carplayUI.isEntertainmentOpen())) carplayUI.close();
    // 手機遙控器連著時，即使大面板關著也要持續同步狀態給手機。
    if (carplayUI.isOpen() || carplayUI.isRemoteConnected()) {
      carplayUI.update(getCarPlayState());
    }
  };

  // 車內電視（Mo 2026-12-24 澄清）：觸控電視切第一人稱、螢幕置中，
  // 開 CarPlay 功能（音樂／收音機・Podcast／導航／電源／遙控器），
  // 只拿掉車控與自動駕駛；另加 YouTube 播放選擇鍵，點了才跳播放視窗。
  const openCabinEntertainment = (page: 'music' | 'radio' | 'nav'): void => {
    if (state.mode !== 'cabin') return;
    focusCabinScreen('tv');
    van.setCarPlayPower(true);
    van.setCarPlayPage(page === 'music' ? 'music' : 'home');
    carplayUI.openEntertainment(page, getCarPlayState());
    audio.playSwitchClick();
  };
  const cabinTv = new CabinTvUI({
    onOpenCarPlayEntertainment: openCabinEntertainment,
    onPowerOff: () => { if (cabin.power.avPowerOn) toggleCabinAV(); },
    onClose: () => audio.playSwitchClick(),
  });
  const openCabinTv = (): void => {
    if (state.mode !== 'cabin') return;
    if (!cabin.power.avPowerOn && !cabin.toggleAV()) {
      hud.showToast('電池電量太低，電視開不起來 — 先充電或接營地電源', 2200);
      return;
    }
    if (document.pointerLockElement && document.exitPointerLock) {
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
    keys.clear();
    isDraggingLook = false;
    lookPointerId = null;
    touchControls.resetInputs();
    openCabinEntertainment('music');
    hud.showToast('車內電視已開啟 — CarPlay 音樂／收音機／導航，點 YouTube 鍵看網路視頻', 2400);
  };

  // CarPlay 裡的 YouTube 鍵：跳出播放視窗（選影片／貼連結），關窗回電視 CarPlay。
  openYouTubeWindow = (): void => {
    if (state.mode !== 'cabin') return;
    focusCabinScreen('tv');
    carplayUI.close();
    audio.playSwitchClick();
    cabinTv.open();
  };

  const toggleCabinAV = (): boolean => {
    const on = cabin.toggleAV();
    if (!on) cabinTv.close();
    audio.playSwitchClick();
    hud.showToast(on ? '視聽設備已開啟 — 點電視看 YouTube／CarPlay 娛樂' : '視聽設備已關閉', 1800);
    return on;
  };

  const toggleCabinFaucet = (): boolean => {
    const on = cabin.toggleFaucet();
    audio.playSwitchClick();
    hud.showToast(
      on
        ? '流理台水龍頭已開啟'
        : cabin.power.waterPercent <= 0
          ? '清水箱已空 — 到山上取水龍頭補滿清水'
          : '流理台水龍頭已關閉',
      1800
    );
    return on;
  };

  const detachAndMountBike = (): boolean => {
    // 隨時停車騎單車的前提（2026-12-25 Mo）：露營車停穩並熄火才取下。
    // 車還在動時只提示不取車；車已停穩、人已在車外但引擎還開著時
    // （例如自動駕駛停靠下車），先替他熄火再取下——車外沒有鑰匙可關，
    // 只提示會變成永遠拿不下來（Mo 實測正是卡在這裡）。
    if (bike.state === 'racked' && Math.abs(van.speed) > 0.1) {
      hud.showToast('🔑 請先把露營車停穩並熄火，再取下單車騎乘', 2600);
      return false;
    }
    if (bike.state === 'racked' && engineOn) {
      setEngineOn(false);
    }
    if (bike.state === 'racked') {
      const dropPos = van.getBikeDropPosition();
      bike.detachToGround(dropPos, van.yaw + Math.PI / 2); // 面朝車身左側空地騎出，不撞店牆/車身
      audio.playBikeRackSound();
    }
    if (bike.state === 'parked' || bike.state === 'walking') {
      bike.startRiding();
      camping.deselectItem();
      syncEditingState();
      camping.seatedChair = null;
      state.selectedGear = 'none';
      camping.setGuitarVisible(false);
      state.mode = 'biking';
      state.bikeState = bike.state;
      audio.playBikeBell();
      setTouchGamepadForMode('biking', handleLookDelta);
      if (!state.tasks.bike) {
        state.tasks.bike = true;
        state.score += 60;
      }
      hud.showToast(pickText('已取下並騎上登山自行車！WASD 騎乘 • E 下車 • 騎回車尾按 F 掛回車架', '已取下並騎上登山自行車！左下搖桿騎乘 • 點「下車」下車 • 騎回車尾點「掛回車架」'), 3200);
      return true;
    }
    return false;
  };

  const dismountBike = (): boolean => {
    if (state.mode !== 'biking') return false;
    const standPos = bike.dismount();
    safeSpawn(standPos, bike.yaw);
    state.mode = 'walking';
    state.bikeState = bike.state;
    audio.playPlaceGear();
    setTouchGamepadForMode('walking', handleLookDelta);
    hud.showToast(pickText('已停妥登山自行車 — 可徒步撿木柴或拍照，靠近按 E 再次騎乘', '已停妥登山自行車 — 可徒步撿木柴或拍照，靠近點「騎乘單車」再次騎乘'));
    return true;
  };

  // 牽著車走：從停放狀態開始，人物站在車右側牽著車把、推著車慢慢走
  const startWalkingBike = (): boolean => {
    if (bike.state !== 'parked') return false;
    bike.startWalking();
    state.bikeState = bike.state;
    audio.playPlaceGear();
    hud.showToast(pickText('牽著登山自行車走 — 走路速度慢慢推，靠近按 E 上車騎乘', '牽著登山自行車走 — 走路速度慢慢推，靠近點「上車騎乘」上車'));
    return true;
  };

  // 騎乘中下車改牽車：車留在原地，玩家站到車左側，人物改站車右側牽著等
  const dismountBikeToWalk = (): boolean => {
    if (state.mode !== 'biking') return false;
    const standPos = bike.dismountToWalk();
    safeSpawn(standPos, bike.yaw);
    state.mode = 'walking';
    state.bikeState = bike.state;
    audio.playPlaceGear();
    setTouchGamepadForMode('walking', handleLookDelta);
    hud.showToast(pickText('下車牽著單車走 — 慢慢推著走，靠近按 E 上車騎乘', '下車牽著單車走 — 慢慢推著走，靠近點「上車騎乘」上車'));
    return true;
  };

  // 牽車時把車放下：車停在原地，人物站在車旁等著
  const parkWalkingBike = (): boolean => {
    if (bike.state !== 'walking') return false;
    bike.parkFromWalking();
    state.bikeState = bike.state;
    audio.playPlaceGear();
    hud.showToast('已把單車停在路邊');
    return true;
  };

  const rackBike = (): boolean => {
    if (bike.state === 'racked') return false;
    const wasRiding = state.mode === 'biking';
    const bikePosDist = van.distanceToRearRack(bike.x, bike.z);
    if (bikePosDist > 6.8) {
      const remain = Math.max(1, Math.round(bikePosDist - 6.8));
      hud.showToast(
        pickText(
          `單車離車尾車架還有約 ${remain} 公尺，請騎回露營車後方車架旁再按 F 掛回`,
          `單車離車尾車架還有約 ${remain} 公尺，請騎回露營車後方車架旁再點「掛回車架」`
        )
      );
      return false;
    }
    bike.attachToRack();
    state.bikeState = bike.state;
    audio.playBikeRackSound();
    if (wasRiding) {
      const rearStand = van.getRearRackPosition();
      safeSpawn(rearStand, van.yaw);
      state.mode = 'walking';
      setTouchGamepadForMode('walking', handleLookDelta);
    }
    hud.showToast('已將登山自行車穩固掛回車尾車架！');
    return true;
  };

  // 山上設施／路牌的動作（瞄準目標與靠近目標共用同一份邏輯）。
  const doMountainAction = (kind: MountainTargetKind): void => {
    if (kind === 'sign_beach') {
      const nav = navRoute();
      hud.showToast(`⛰ 路牌：山頂露營場沿山路約 ${Math.round(MOUNTAIN_ROAD_LENGTH)} 公尺 — 上車沿環山公路開上去，CarPlay 導航剩餘約 ${Math.round(nav.distanceM)} 公尺`, 3600);
      return;
    }
    if (kind === 'sign_mountain') {
      const nav = navRoute();
      hud.showToast(`🏖 路牌：金黃海岸沙灘沿山路下山約 ${Math.round(MOUNTAIN_ROAD_LENGTH)} 公尺 — 上車沿環山公路開下去，CarPlay 導航剩餘約 ${Math.round(nav.distanceM)} 公尺`, 3600);
      return;
    }
    if (kind === 'washroom') {
      state.score += 10;
      audio.playPickup();
      hud.showToast('在山間盥洗間梳洗一番，清爽多了！(+10)', 2200);
      return;
    }
    if (kind === 'water') {
      cabin.refillWater();
      mountain.burstWater();
      audio.playPickup();
      state.score += 10;
      hud.showToast('清水箱已補滿（100%）💧 車內水龍頭又可以用了', 2400);
      return;
    }
    if (kind === 'power') {
      const on = cabin.setShorePower(!cabin.power.shorePowerOn);
      mountain.setPowerLed(on);
      audio.playSwitchClick();
      hud.showToast(on ? '已接上營地電源樁 — 電池充電中 ⚡' : '已拔下營地電源樁', 2000);
      return;
    }
    if (kind === 'overlook') {
      toggleOverlook();
    }
  };

  // 提示橫條目前顯示的第一個指令。橫條點擊必須執行文字寫的那個指令，
  // 不能一律走 E 鍵的 handleInteract：例如騎乘靠近車架時橫條寫
  // 「點擊「掛回車架」收納單車」，E 動作卻是下車，點下去就變成下車／牽車，
  // 跟文字不一致。每幀產生 promptText 時同步設定這個動作（見下方更新迴圈）。
  let currentPromptAction: (() => void) | null = null;
  let lastPromptText = ''; // 麥力寶依目前提示回答

  /** 車廂物件動作（白點情境鍵與手指直接點物件共用同一套）。 */
  const performCabinAction = (kind: string): void => {
    if (kind === 'light_touch_panel' || kind === 'power_panel') {
      openLightPanel();
    } else if (kind === 'av_system') {
      openCabinTv();
    } else if (kind === 'faucet') {
      toggleCabinFaucet();
    } else if (kind === 'bunk_bed') {
      const lying = cabin.toggleBunkLie();
      if (lying) {
        state.timePreset = atmosphere.cyclePreset();
        hud.showToast(`躺上雙層床小憩 — 天色轉為：${atmosphere.getPresetLabel()}（再點一次起身）`, 2600);
      } else {
        hud.showToast('從雙層床起身', 1600);
      }
    } else if (kind === 'dinette_seat') {
      const sat = cabin.toggleDinetteSeat();
      hud.showToast(
        sat ? '坐到餐桌旁 — 餐桌吊燈暖暖的，慢慢欣賞車內與窗外風景' : '從餐桌旁起身',
        2000
      );
    } else if (kind === 'dinette_table') {
      const folded = cabin.toggleDinetteTable();
      audio.playSwitchClick();
      hud.showToast(folded ? '餐桌翻收起來 — 走道寬敞不擋人，碰桌板可再攤開' : '餐桌攤開 — 可以坐到長椅旁用餐', 2200);
    } else if (kind === 'passenger_seat') {
      const facing = cabin.togglePassengerSeat();
      audio.playSwitchClick();
      hud.showToast(facing ? '副駕駛椅旋轉面向餐桌 — 可以一起用餐聊天' : '副駕駛椅轉回前方', 2200);
    } else if (kind === 'driver_seat') {
      enterVan();
    } else if (kind === 'exit_door') {
      exitCabin();
    }
  };

  const handleInteract = () => {
    if (state.screen !== 'playing' || paused) return;
    // 第一階段旅程互動優先（站起來／決定出發／拿裝備／放上車／上車）
    if (journey.isActive() && state.mode === 'walking' && journeyInteract()) return;

    // Overlook view mode: E exits back to walking
    if (overlookMode) {
      exitOverlook();
      return;
    }

    if (state.mode === 'driving') {
      // 往回看後座時 E／白點／觸控鍵都走入後艙；引擎啟動中只提示禁止，
      // 不會誤觸下車。
      if (driverLookingRear()) {
        walkDriverToCabin();
        return;
      }
      // 白點指到駕駛座儀表／CarPlay／方向燈按鈕列：先操作儀表，而不是下車。
      if (operateDashboardAim()) return;
      // 隨時下車（2026-12-26 Mo）：不設速度／地點奇怪限制，
      // exitVan 會停穩熄火再開門。
      exitVan();
      return;
    }

    if (state.mode === 'passenger') {
      // 副駕：白點指到 CarPlay 螢幕時 E 操作 CarPlay；否則 E 開門下車。
      if (operateDashboardAim()) return;
      exitPassenger();
      return;
    }

    if (state.mode === 'biking') {
      dismountBike();
      return;
    }

    if (state.mode === 'cabin') {
      const target = cabin.findCabinTarget();
      if (!target) {
        exitCabin();
        return;
      }
      performCabinAction(target.kind);
      return;
    }

    // 帳篷裡：白點指到睡袋／睡墊／充氣椅／營燈／門口就對那個東西動作；
    // 沒指到東西時按 E 就走出帳篷。睡覺中（黑場淡入淡出）不接受互動。
    if (state.mode === 'tent') {
      if (sleeping || !currentTent) return;
      const interior = currentTent.interior;
      const target = interior.findTentTarget();
      if (!target) {
        exitTent();
        return;
      }
      if (target.kind === 'sleeping_bag') {
        void sleepInTent();
      } else if (target.kind === 'sleeping_pad') {
        toggleTentPad();
      } else if (target.kind === 'inflatable_chair') {
        const sat = interior.toggleChairSeat();
        hud.showToast(
          sat ? '坐在充氣椅上 — 帳篷裡暖暖的，慢慢欣賞營地風景' : '從充氣椅起身',
          2000
        );
      } else if (target.kind === 'tent_lantern') {
        toggleTentLight();
      } else if (target.kind === 'exit_door') {
        exitTent();
      }
      return;
    }

    if (state.mode === 'walking' && camping.isMovingItem) {
      confirmMoveSelectedItem();
      return;
    }

    if (state.mode === 'walking' && camping.selectedItem && interactWithSelectedItem()) {
      return;
    }

    if (
      state.mode === 'walking' &&
      Math.hypot(camping.x - VIEWPOINT_SIGN.x, camping.z - VIEWPOINT_SIGN.z) < 6.5 &&
      !currentAimTarget
    ) {
      takeViewpointPhoto();
      return;
    }

    // Mountain campsite facilities / signs / overlook (walking only).
    // 白點瞄準優先：先對白點指到的山上設施／路牌動作；沒指到時才用靠近判定。
    if (state.mode === 'walking') {
      if (currentAimTarget && isMountainAimKind(currentAimTarget.kind)) {
        doMountainAction(currentAimTarget.kind);
        return;
      }
      const mTarget = mountain.getTarget(camping.x, camping.z);
      if (mTarget) {
        doMountainAction(mTarget.kind);
        return;
      }
    }

    const distToDoor = van.distanceToDoor(camping.x, camping.z);
    const distToRearRack = van.distanceToRearRack(camping.x, camping.z);
    const distToBike = bike.distanceTo(camping.x, camping.z);
    const distToAwning = awning.distanceToAwningSide(camping.x, camping.z);
    // 白點瞄準優先：指到營地物件時 E 就對那個物件動作；沒指到才用靠近判定。
    const target: InteractionTarget | null =
      state.mode === 'walking' && currentAimTarget && !isMountainAimKind(currentAimTarget.kind)
        ? {
            kind: currentAimTarget.kind as InteractionTarget['kind'],
            label: aimTargetLabel(currentAimTarget),
            firewood: currentAimTarget.firewood,
            campfire: currentAimTarget.campfire,
            cooking: currentAimTarget.cooking,
            coffee: currentAimTarget.coffee,
            chair: currentAimTarget.chair,
            tent: currentAimTarget.tent,
          }
        : camping.findInteractionTarget(
            state.mode === 'sitting',
            distToDoor,
            world.firewoodPickups,
            distToRearRack,
            bike.state,
            distToBike,
            distToAwning,
            awning.extended
          );
    if (!target) {
      if (state.selectedGear !== 'none' && state.selectedGear !== 'guitar') {
        placeCurrentGear();
      } else if (state.mode === 'walking' && camping.hoveredItem) {
        selectCampItemByRef(camping.hoveredItem);
      }
      return;
    }

    if (target.kind === 'stand_up') {
      camping.seatedChair = null;
      state.mode = 'walking';
      hud.showToast('已起身');
      return;
    }

    if (target.kind === 'firewood' && target.firewood) {
      target.firewood.collected = true;
      target.firewood.mesh.visible = false;
      state.firewood++;
      state.score += 15;
      audio.playPickup();
      hud.showToast(`撿起木柴（目前 ${state.firewood} 根）`);
      return;
    }

    if (target.kind === 'campfire' && target.campfire) {
      camping.igniteCampfire(target.campfire);
      state.litCampfires = camping.campfires.filter((c) => c.lit).length;
      if (!state.tasks.fire) {
        state.tasks.fire = true;
        state.score += 80;
      }
      audio.playIgniteFire();
      hud.showToast(pickText('營火熊熊燃起！按 G 拿出木吉他享受營火之夜', '營火熊熊燃起！點底部「木吉他」拿出吉他享受營火之夜'));
      return;
    }

    if (target.kind === 'cooking' && target.cooking) {
      const on = camping.toggleCookingStation(target.cooking);
      state.activeStoves = camping.cookingStations.filter((s) => s.cooking).length;
      audio.playStoveToggle(on);
      if (on) {
        state.score += 15;
        hud.showToast('爐火點燃！鐵鍋香腸與燉鍋正冒著熱氣慢燉中 🍳');
      } else {
        hud.showToast('已關閉戶外炊具爐火');
      }
      return;
    }

    if (target.kind === 'coffee' && target.coffee) {
      camping.brewCoffee(target.coffee);
      state.brewedCoffees++;
      state.score += 15;
      audio.playCoffeeBrew();
      hud.showToast('手沖咖啡香氣四溢 ☕ 伴著海風細細品嚐！');
      return;
    }

    if (target.kind === 'chair' && target.chair) {
      camping.deselectItem();
      syncEditingState();
      camping.seatedChair = target.chair;
      camping.yaw = target.chair.yaw;
      state.mode = 'sitting';
      hud.showToast(pickText('坐在露營椅上聽著海浪聲 — 按 G 可彈奏木吉他', '坐在露營椅上聽著海浪聲 — 點底部「木吉他」可彈奏'));
      return;
    }

    if (target.kind === 'toggle_awning') {
      toggleAwning();
      return;
    }

    if (target.kind === 'bike_rack_detach' || target.kind === 'mount_bike' || target.kind === 'bike_rack_attach') {
      detachAndMountBike();
      return;
    }

    if (target.kind === 'enter_driver_door') {
      enterFrontDoor('driver');
      return;
    }

    if (target.kind === 'enter_passenger_door') {
      enterFrontDoor('passenger');
      return;
    }

    if (target.kind === 'enter_cabin') {
      enterCabin();
      return;
    }

    if (target.kind === 'enter_tent') {
      enterTent(target.tent);
      return;
    }

    if (target.kind === 'enter_van') {
      enterVan();
    }
  };

  // 點提示橫條：執行橫條文字的第一個指令（跟上排情境按鈕同一個動作）。
  // 純說明文字（沒有指令）時 currentPromptAction 為 null，點了不做事，
  // 不會偷偷執行別的動作。鍵盤 E/F/R 仍走原本的 handleInteract／
  // handleSecondaryF，備援邏輯不變。
  const handlePromptAction = () => {
    if (state.screen !== 'playing' || paused) return;
    currentPromptAction?.();
  };

  const handleSecondaryF = () => {
    if (state.screen !== 'playing' || paused) return;

    if (state.mode === 'biking') {
      rackBike();
      return;
    }

    if (state.mode === 'cabin') {
      toggleCabinAV();
      return;
    }

    if (state.mode === 'driving') {
      handleInteract();
      return;
    }

    if (state.mode === 'walking' && camping.isMovingItem) {
      confirmMoveSelectedItem();
      return;
    }

    if (state.mode === 'walking' && camping.selectedItem) {
      startMovingSelectedItem();
      return;
    }

    if (state.selectedGear !== 'none' && state.selectedGear !== 'guitar') {
      placeCurrentGear();
      return;
    }

    // Walking near rear bike rack -> detach or attach mountain bike!
    const distToRearRack = van.distanceToRearRack(camping.x, camping.z);
    if (distToRearRack < 4.0) {
      if (bike.state === 'racked') {
        detachAndMountBike();
        return;
      }
      if (bike.state === 'parked' && bike.distanceTo(camping.x, camping.z) < 6.5) {
        rackBike();
        return;
      }
      if (bike.state === 'walking' && bike.distanceTo(camping.x, camping.z) < 6.5) {
        rackBike();
        return;
      }
    }

    // Walking near the campervan right side / sliding door -> extend or retract side awning!
    if (
      van.distanceToDoor(camping.x, camping.z) < 4.2 ||
      awning.distanceToAwningSide(camping.x, camping.z) < 4.5
    ) {
      toggleAwning();
      return;
    }

    handleInteract();
  };

  // --- 白點準心瞄準（第一人稱中央原點指到哪個物件，就顯示那個物件的功能）---
  // 之前步行互動只看「玩家站得夠不夠近」（XZ 距離），不管白點指著哪裡，
  // 所以靠近車門時提示一次列出進入車廂／車邊帳／回到駕駛座三個功能，
  // 右邊卻只放得下其中兩個。現在改成以畫面中央射線（ray-sphere）瞄準為主：
  // 每幀從相機位置沿視線方向打一條射線，看落在哪個可互動物件的瞄準球裡；
  // 指到才顯示功能、移開就換掉或消失；太遠（超出該物件的互動距離）也不顯示。
  // 鍵盤 E/F/R 仍保留靠近判定當備援（handleInteract 會先用瞄準目標，沒有才用靠近目標），
  // 所以電腦版不用精確瞄準也能按 E 操作；車廂內本來就用看向評分（cabin.findCabinTarget），
  // 開車／騎車／鳥瞰／吉他則維持原來的狀態式按鈕，不走這套瞄準。
  type AimKind = InteractionTarget['kind'] | MountainTargetKind;
  interface AimTarget {
    kind: AimKind;
    firewood?: FirewoodPickup;
    campfire?: PlacedCampfire;
    cooking?: PlacedCookingStation;
    coffee?: PlacedCoffeeStation;
    chair?: PlacedChair;
    tent?: PlacedTent;
  }
  interface AimSpot {
    kind: AimKind;
    x: number;
    y: number;
    z: number;
    radius: number;
    maxDist: number;
    firewood?: FirewoodPickup;
    campfire?: PlacedCampfire;
    cooking?: PlacedCookingStation;
    coffee?: PlacedCoffeeStation;
    chair?: PlacedChair;
    tent?: PlacedTent;
  }
  const aimOrigin = new THREE.Vector3();
  const aimDir = new THREE.Vector3();
  const aimToSpot = new THREE.Vector3();

  // 擺放瞄準射線：白點準心（畫面正中央）打出去的方向，預覽落點就跟著它走。
  // 2026-12-11 置放優化：預覽不再固定在玩家前方固定距離，站著不動、
  // 拖動畫面轉視角就能把預覽瞄到想要的位置。
  const getPlacementAimRay = (): { origin: THREE.Vector3; dir: THREE.Vector3 } => {
    camera.updateMatrixWorld();
    camera.getWorldPosition(aimOrigin);
    camera.getWorldDirection(aimDir);
    return { origin: aimOrigin, dir: aimDir };
  };
  // 目前白點指到的目標（每幀在步行時更新；離開步行或沒指到東西時為 null），
  // 提示橫條、右邊情境鍵和 E 鍵互動都以它為準。
  let currentAimTarget: AimTarget | null = null;
  // 方向燈閃爍上一幀亮或暗：亮起的瞬間響一聲繼電器「答」，暗下來不響。
  let prevBlinkOn = false;

  const MOUNTAIN_AIM_LABELS: Record<MountainTargetKind, string> = {
    sign_beach: `⛰ 路牌：山頂露營場沿山路約 ${Math.round(MOUNTAIN_ROAD_LENGTH)} 公尺 — 看導航資訊`,
    sign_mountain: `🏖 路牌：金黃海岸沙灘沿山路下山約 ${Math.round(MOUNTAIN_ROAD_LENGTH)} 公尺 — 看導航資訊`,
    washroom: '按 E 進盥洗間梳洗一番',
    water: '按 E 在取水龍頭補滿車內清水箱',
    power: '按 E 接上 / 拔下營地電源樁（幫電池充電）',
    overlook: '按 E 站上觀景台鳥瞰山下',
  };

  const isMountainAimKind = (kind: AimKind): kind is MountainTargetKind =>
    kind === 'sign_beach' ||
    kind === 'sign_mountain' ||
    kind === 'washroom' ||
    kind === 'water' ||
    kind === 'power' ||
    kind === 'overlook';

  // 瞄準目標的提示文字（電腦版寫法；觸控版再經 toTouchLabel 去掉按鍵）。
  const aimTargetLabel = (a: AimTarget): string => {
    switch (a.kind) {
      case 'firewood':
        return '按 E 撿拾木柴';
      case 'campfire':
        return '按 E 點燃營火';
      case 'cooking':
        return a.cooking?.cooking ? '按 E 關閉戶外炊具爐火' : '按 E 點燃戶外炊具烹煮料理';
      case 'coffee':
        return a.coffee && a.coffee.brewTimer > 2
          ? '按 E 品嚐溫熱手沖咖啡（或續沖一杯）'
          : '按 E 手沖一杯海岸咖啡';
      case 'chair':
        return '按 E 坐下歇息賞海';
      case 'bike_rack_detach':
        return '按 F 取下登山自行車（或按 E 直接騎乘）';
      case 'bike_rack_attach':
        return '按 F 將登山自行車掛回車尾車架 • 按 E 騎乘單車';
      case 'mount_bike':
        return bike.state === 'walking' ? '按 E 上車騎乘 • 或點「放下單車」' : '按 E 騎乘登山自行車';
      case 'enter_driver_door':
        return '按 E 開駕駛座側前門，坐上駕駛座';
      case 'enter_passenger_door':
        return '按 E 開副駕側前門，坐上副駕駛座';
      case 'enter_cabin':
        return '按 E 打開車門進入車廂 • 按 R 回到駕駛座';
      case 'enter_tent':
        return '按 E 進入帳篷';
      case 'toggle_awning':
        return `按 E / F ${awning.extended ? '收起車邊帳' : '展開車邊帳'}`;
      default:
        return MOUNTAIN_AIM_LABELS[a.kind as MountainTargetKind] ?? '';
    }
  };

  const findAimTarget = (): AimTarget | null => {
    if (state.mode !== 'walking' || state.screen !== 'playing' || paused) return null;
    camera.updateMatrixWorld();
    camera.getWorldPosition(aimOrigin);
    camera.getWorldDirection(aimDir);
    const spots: AimSpot[] = [];
    // 可互動的營地物件：瞄準球半徑約為物件大小，maxDist 沿用原本的靠近互動距離。
    for (const fw of world.firewoodPickups) {
      if (!fw.collected) {
        spots.push({ kind: 'firewood', x: fw.x, y: fw.y + 0.25, z: fw.z, radius: 0.55, maxDist: 3.1, firewood: fw });
      }
    }
    for (const cf of camping.campfires) {
      if (!cf.lit) {
        spots.push({ kind: 'campfire', x: cf.x, y: cf.y + 0.5, z: cf.z, radius: 0.8, maxDist: 3.4, campfire: cf });
      }
    }
    for (const st of camping.cookingStations) {
      spots.push({ kind: 'cooking', x: st.x, y: st.y + 0.6, z: st.z, radius: 0.7, maxDist: 2.6, cooking: st });
    }
    for (const cf of camping.coffeeStations) {
      spots.push({ kind: 'coffee', x: cf.x, y: cf.y + 0.6, z: cf.z, radius: 0.6, maxDist: 2.5, coffee: cf });
    }
    for (const ch of camping.chairs) {
      spots.push({ kind: 'chair', x: ch.x, y: ch.y + 0.5, z: ch.z, radius: 0.7, maxDist: 2.2, chair: ch });
    }
    // 車尾單車架／已停放的單車
    if (bike.state === 'racked') {
      const rack = van.getRearRackPosition();
      spots.push({ kind: 'bike_rack_detach', x: rack.x, y: rack.y + 0.9, z: rack.z, radius: 0.9, maxDist: 3.6 });
    } else if (bike.state === 'parked' || bike.state === 'walking') {
      // 停放或牽著車時，白點指到車尾架就能掛回（牽車以前漏了這個目標，
      // 牽回車邊指著車架也出不了掛回指令）；指到單車本身則是上車騎乘。
      const rack = van.getRearRackPosition();
      if (van.distanceToRearRack(bike.x, bike.z) < 6.8 || bike.distanceTo(camping.x, camping.z) < 6.5) {
        spots.push({ kind: 'bike_rack_attach', x: rack.x, y: rack.y + 0.9, z: rack.z, radius: 0.9, maxDist: 3.6 });
      }
      spots.push({ kind: 'mount_bike', x: bike.x, y: bike.y + 0.7, z: bike.z, radius: 0.9, maxDist: 2.9 });
    }
    // 車門（瞄準門板中央，約離地 1.3m）與車邊帳（瞄準車側遮陽區中央，約離地 1.8m）是兩個不同的點：
    // 指到車門顯示進入車廂／回到駕駛座，指到車邊帳才顯示展開／收起車邊帳。
    const door = van.getDoorAimPosition();
    const doorSideX = van.localSideX(camping.x, camping.z);
    if (doorSideX > 0.6 && doorSideX < 2.3) {
      spots.push({ kind: 'enter_cabin', x: door.x, y: door.y, z: door.z, radius: 0.85, maxDist: 2.8 });
    }
    // 兩邊前門（瞄準門板中央）：指到駕駛側門開門坐駕駛座，指到副駕側門坐副駕。
    // 只給玩家所在那一側的門，白點不能隔著車身瞄到對側門。
    const playerSideX = van.localSideX(camping.x, camping.z);
    for (const side of ['driver', 'passenger'] as FrontDoorSide[]) {
      if (side === 'driver' && playerSideX > 0.4) continue;
      if (side === 'passenger' && playerSideX < -0.4) continue;
      const p = van.getFrontDoorAimPosition(side);
      spots.push({
        kind: side === 'driver' ? 'enter_driver_door' : 'enter_passenger_door',
        x: p.x,
        y: p.y,
        z: p.z,
        radius: 0.85,
        maxDist: 3.0,
      });
    }
    // 帳篷門口（瞄準門口中央，約離地 0.9m）：白點指到就顯示進入帳篷。
    for (const t of camping.tents) {
      const d = t.interior.getDoorWorldPosition(aimToSpot);
      spots.push({ kind: 'enter_tent', x: d.x, y: d.y, z: d.z, radius: 1.0, maxDist: 3.2, tent: t });
    }
    const patio = awning.getPatioCenterWorld();
    spots.push({
      kind: 'toggle_awning',
      x: patio.x,
      y: getSurfaceHeight(patio.x, patio.z, van.y) + 1.8,
      z: patio.z,
      radius: 1.4,
      maxDist: 4.0,
    });
    // 山上設施與路牌
    const mSpots: { kind: MountainTargetKind; x: number; z: number; yOff: number; radius: number; maxDist: number }[] = [
      { kind: 'sign_beach', x: MOUNTAIN_SIGN_BEACH.x, z: MOUNTAIN_SIGN_BEACH.z, yOff: 1.8, radius: 0.9, maxDist: 3.6 },
      { kind: 'sign_mountain', x: MOUNTAIN_SIGN.x, z: MOUNTAIN_SIGN.z, yOff: 1.8, radius: 0.9, maxDist: 3.6 },
      { kind: 'washroom', x: MOUNTAIN_WASHROOM.x, z: MOUNTAIN_WASHROOM.z, yOff: 1.2, radius: 1.2, maxDist: 3.4 },
      { kind: 'water', x: MOUNTAIN_WATER_TAP.x, z: MOUNTAIN_WATER_TAP.z, yOff: 0.8, radius: 0.8, maxDist: 3.0 },
      { kind: 'power', x: MOUNTAIN_POWER_POST.x, z: MOUNTAIN_POWER_POST.z, yOff: 0.9, radius: 0.8, maxDist: 3.0 },
      { kind: 'overlook', x: MOUNTAIN_OVERLOOK.x, z: MOUNTAIN_OVERLOOK.z, yOff: 1.0, radius: 1.4, maxDist: 4.2 },
    ];
    for (const m of mSpots) {
      spots.push({
        kind: m.kind,
        x: m.x,
        y: getSurfaceHeight(m.x, m.z, camping.y) + m.yOff,
        z: m.z,
        radius: m.radius,
        maxDist: m.maxDist,
      });
    }

    // 射線—球：白點要真的指到物件才顯示指令（2026-12-11 Mo 回報判定太鬆，
    // 只是指在附近指令就跳出來）。容忍範圍約為物件本身大小（半徑×0.62，
    // 再加一點點距離餘裕 t×0.025），不再是以前半徑 + 距離×0.18 那種
    // 3 公尺外偏 1.4 公尺也算指到的寬鬆錐角；距離上限也只放寬 0.6 公尺。
    // 勝出者看「相對偏移」：白點離物件中心越近（以物件大小為單位）越優先，
    // 大物件（遮陽棚）不會因為判定球大就搶走旁邊小物件（車門）的指令。
    let best: AimTarget | null = null;
    let bestScore = Infinity;
    let bestT = Infinity;
    for (const s of spots) {
      aimToSpot.set(s.x - aimOrigin.x, s.y - aimOrigin.y, s.z - aimOrigin.z);
      const t = aimToSpot.dot(aimDir);
      if (t < 0.3 || t > s.maxDist + 0.6) continue;
      const px = aimToSpot.x - aimDir.x * t;
      const py = aimToSpot.y - aimDir.y * t;
      const pz = aimToSpot.z - aimDir.z * t;
      const perp = Math.hypot(px, py, pz);
      if (perp > s.radius * 0.62 + t * 0.025) continue;
      const score = perp / Math.max(s.radius, 0.001) + (perp / Math.max(t, 0.5)) * 0.35;
      if (score < bestScore - 1e-6 || (Math.abs(score - bestScore) <= 1e-6 && t < bestT)) {
        bestScore = score;
        bestT = t;
        best = {
          kind: s.kind,
          firewood: s.firewood,
          campfire: s.campfire,
          cooking: s.cooking,
          coffee: s.coffee,
          chair: s.chair,
          tent: s.tent,
        };
      }
    }
    return best;
  };

  // --- 自動辨識電腦 / iPad 觸控操作（開局自動判斷，動態切換，手動按鈕留作備用）---

  // 相機縮放（觸控雙指捏合 / 電腦滾輪共用）：調 FOV，各種視角都適用
  const setCameraZoom = (zoom: number) => {
    cameraZoom = THREE.MathUtils.clamp(zoom, 0.6, 1.7);
    applyCameraFov();
  };

  const inputMode = new InputModeManager((mode, source) => {
    // 模式切換時才跑：bootstrap 完成後才會有真實輸入，不會碰到 TDZ
    touchControls.setEnabled(mode === 'touch');
    hud.setInputMode(mode, source);
  });
  const touchControls = new TouchControls(
    {
      onBikeBell: () => audio.playBikeBell(),
      onUserGesture: () => audio.unlock(),
      // 碰左下操縱桿＝手動接管，立刻取消自動駕駛（行駛中與停靠中皆然）
      onJoystickTouch: () => {
        if (state.mode === 'driving' && autopilot.status !== 'off') {
          cancelAutopilot('🖐 手動接管 — 自動駕駛已取消');
        }
      },
    },
    { initialEnabled: inputMode.isTouch() }
  );

  // 觸控版文案：同一個提示，電腦顯示鍵盤按鍵寫法，觸控顯示點按鈕寫法。
  // 只在執行時才讀 touchControls，所有呼叫點都在初始化完成之後，不會碰到 TDZ。
  const pickText = (desktop: string, touch: string): string =>
    touchControls.isEnabled() ? touch : desktop;

  const toggleDayNight = (): TimePreset => {
    const isNight =
      atmosphere.nightFactor >= 0.45 ||
      atmosphere.getPreset() === 'night' ||
      atmosphere.getPreset() === 'twilight';
    const next: TimePreset = isNight ? 'day' : 'night';
    atmosphere.setPreset(next, false);
    state.timePreset = next;
    if (next === 'night') {
      van.setHeadlightsOn(true);
      state.headlightsOn = true;
    }
    hud.showToast(next === 'night' ? '天色轉為 🌙 繁星夜空，營火與車燈亮起！' : '天色轉為 ☀ 晴朗日間，太陽能開始充電！', 2000);
    return next;
  };

  const toggleRain = (): WeatherType => {
    const next: WeatherType = atmosphere.weather === 'rain' ? 'clear' : 'rain';
    atmosphere.setWeather(next, false);
    state.weather = next;
    state.weatherLabel = atmosphere.getWeatherLabel();
    lastNotifiedWeather = next;
    hud.showToast(
      next === 'rain' ? '天氣切換為：☂ 細雨綿綿，伴隨療癒雨聲' : '雨過天晴：☀ 晴朗海岸',
      2000
    );
    return next;
  };


  // --- 第一階段旅程流程（客廳 → 車庫 → 公路 → 抵達）---
  let garageBlockToastAt = 0;
  let roadMilestone = '';
  let guardrailToastAt = 0;
  let mountainNightLightDone = false;
  const syncJourneyState = () => {
    state.journeyStage = journey.stage;
    state.journeySelected = [...journey.selected];
    state.journeySelectionOpen = journey.selectionOpen;
    state.journeyOutfitConfirmed = journey.outfitConfirmed;
    state.journeyLoaded = [...journey.loaded];
    state.journeyCarrying = journey.carrying;
    state.journeyDistanceKm = Number(journey.distanceKm(van.x, van.z).toFixed(2));
    state.journeyPurchased = [...journey.purchased.entries()].map(([id, n]) => `${id}x${n}`);
  };

  journey.onLoadedGearRemoved = (ids) => {
    if (ids.includes('bike')) {
      bike.detachToGround(new THREE.Vector3(212.75, 0, 6.05), 0);
      state.bikeState = bike.state;
    }
    if (ids.includes('firewood')) state.firewood = Math.max(0, state.firewood - 3);
    syncJourneyState();
  };
  journey.onReturnToLiving = (reason) => {
    state.mode = 'walking';
    state.cameraView = 'first'; // 所有場景起始第一人稱（2026-12-18 Mo）
    safeSpawn(new THREE.Vector3(SOFA_POS.x, 0, SOFA_POS.z - 0.9), SOFA_POS.yaw);
    camping.pitch = -0.03;
    setTouchGamepadForMode('walking', handleLookDelta);
    syncJourneyState();
    hud.showToast(reason === 'personal'
      ? '↩ 回客廳重選主角與個人裝備'
      : '↩ 回客廳重選目的地', 3200);
  };

  // 家門口彎曲車道走廊：手動駕駛也可走車道進出，不被公路矩形邊界夾住。
  const drivewayCurvePts = homeDrivewayCurve(7);
  const distToDriveway = (x: number, z: number): number => {
    let best = Infinity;
    for (let i = 0; i < drivewayCurvePts.length - 1; i++) {
      const a = drivewayCurvePts[i], b = drivewayCurvePts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      const u = lenSq > 0 ? THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / lenSq, 0, 1) : 0;
      best = Math.min(best, Math.hypot(x - (a.x + dx * u), z - (a.z + dz * u)));
    }
    return best;
  };
  /** 公路邊界：靠右車道＋商店停車區＋家門口車道走廊。
   *  南端 z<-1468 是聯絡小路大彎，不再用公路矩形夾住（走廊邊界在 vehicle）。 */
  const clampHighwayVan = (): void => {
    if (van.z < -1468) return;
    if (van.z > -80 && distToDriveway(van.x, van.z) < 5.0) {
      van.z = THREE.MathUtils.clamp(van.z, HIGHWAY_END_Z + 4, 6.8);
      van.root.position.set(van.x, van.y, van.z);
      return;
    }
    let minX = HIGHWAY_X - 4.1;
    let maxX = HIGHWAY_X + 4.1;
    // 家前五格停車場擴充後在公路西側（x178..202.4）：放行西界到格尾，
    // 否則車被公路夾制擋在 x201.9 進不了閘門（2026-12-17 實測）
    if (van.z > -34 && van.z < -6 && van.x < HIGHWAY_X) minX = 177.2;
    for (const store of HIGHWAY_STORES) {
      if (Math.abs(van.z - store.z) < 17) {
        if (store.side < 0) minX = HIGHWAY_X - 11.6;
        else maxX = HIGHWAY_X + 11.6;
      }
    }
    // 斜對面後方智慧充電停車場：放行到格尾，凹入閘門進得去
    for (const lot of PAID_PARKING_LOTS) {
      if ((lot.id === 'familymart' || lot.id === 'seven') &&
          van.z >= lot.bounds.minZ - 3 && van.z <= lot.bounds.maxZ + 3) {
        if (lot.id === 'familymart') maxX = Math.max(maxX, lot.bounds.maxX - 7.6);
        if (lot.id === 'seven') minX = Math.min(minX, lot.bounds.minX + 7.6);
      }
    }
    if (inCoastalCamp(van.x, van.z)) maxX = Math.max(maxX, 261); // 濱海營地柏油路/車泊坪
    const clampedX = THREE.MathUtils.clamp(van.x, minX, maxX);
    if (clampedX !== van.x) {
      if (Math.abs(clampedX - van.x) > 0.01) van.boundaryHits++;
      van.x = clampedX;
      van.speed *= 0.92;
    }
    van.z = THREE.MathUtils.clamp(van.z, -1514, 6.8);
    van.root.position.set(van.x, van.y, van.z);
  };

  let connectorMilestone = '';
  /**
   * 沿聯絡小路匯入海岸路、開到目的地營地一帶才算抵達（2026-12-14 Mo：
   * 正式小路走進去，不淡入轉場、不突然衝進營場）。海邊目的地進海岸
   * 營地區、山頂目的地到山頂停車區（或在海邊下車先到海邊）觸發。
   */
  const arriveAtCampsite = (site: 'beach' | 'mountain', coastal = false): void => {
    if (journey.stage !== 'highway' && journey.stage !== 'garage') return;
    state.site = site;
    if (site === 'beach') state.tasks.beach = true;
    journey.arrive();
    syncBikePresence();
    syncJourneyState();
    const bought = journey.purchasedSummary();
    hud.showToast(
      site === 'mountain'
        ? `⛰ 沿聯絡小路與環山公路抵達山頂露營場！停好車下車，裝備都在車上，開始露營${bought ? ` — 便利商店買了${bought}` : ''}`
        : coastal
          ? `🌴 抵達濱海露營場！車停車泊分區，木平台與小廣場營火在東側草地，沙灘小路往東走${bought ? ` — 便利商店買了${bought}` : ''}`
          : `🏖 沿聯絡小路匯入海岸路，抵達金黃沙灘營地！停好車下車，裝備都在車上，開始露營${bought ? ` — 便利商店買了${bought}` : ''}`,
      4600
    );
  };
  const arriveHomeAtGarage = (): void => {
    if (journey.stage === 'returned') return;
    autopilot.status = 'off';
    autopilot.route = null;
    autopilot.dest = 'beach';
    autopilot.stops.clear();
    syncAutopilotVisuals();
    journey.fadeTransition(() => {
      van.teleport(GARAGE_VAN.x, GARAGE_VAN.z, GARAGE_VAN.yaw);
      van.speed = 0;
      if (journey.loaded.has('bike')) bike.detachToGround(new THREE.Vector3(212.75, 0, 6.05), 0);
      else bike.setAbsent();
      state.mode = 'walking';
      state.cameraView = 'first'; // 所有場景起始第一人稱（2026-12-18 Mo）
      camping.spawnAt(new THREE.Vector3(SOFA_POS.x, 0, SOFA_POS.z), SOFA_POS.yaw);
      camping.pitch = -0.03;
      journey.arriveHome();
      syncJourneyState();
      setTouchGamepadForMode('walking', handleLookDelta);
      hud.showToast('🏠 回到家了！旅程結束 — 回到客廳沙發休息，下次再出發', 5600);
    });
  };

  const journeyAim = () => {
    const cabinDoor = van.getDoorAimPosition();
    return journey.aimTarget(camera, camping.x, camping.z, van.x, van.z, {
      driver: van.getFrontDoorAimPosition('driver'),
      passenger: van.getFrontDoorAimPosition('passenger'),
      cabin: new THREE.Vector3(cabinDoor.x, cabinDoor.y + 1.3, cabinDoor.z),
      playerSideX: van.localSideX(camping.x, camping.z),
    });
  };

  const chooseDestination = (destId: string): boolean => {
    if (journey.stage !== 'living' || state.mode !== 'walking') return false;
    if (!journey.outfitConfirmed) {
      hud.showToast('先選擇主角並確認個人服裝與隨身裝備，再選目的地', 2800);
      return false;
    }
    audio.unlock();
    journey.setDestination(destId);
    const dd = destinationDef(journey.destination);
    hud.showToast(`${dd.icon} 目的地：${dd.name} — 去車庫準備裝備！`, 3000);
    journey.fadeTransition(() => {
      van.teleport(GARAGE_VAN.x, GARAGE_VAN.z, GARAGE_VAN.yaw);
      bike.detachToGround(new THREE.Vector3(212.75, 0, 6.05), 0);
      safeSpawn(new THREE.Vector3(GARAGE_VAN.x, 0, 6.8), 0);
      state.cameraView = 'first'; // 進車庫拿器材起始第一人稱（2026-12-18 Mo）
      journey.enterGarage();
      syncJourneyState();
    });
    audio.playDoor();
    syncJourneyState();
    return true;
  };

  const journeyInteract = (forcedAimId?: string): boolean => {
    if (!journey.isActive() || state.mode !== 'walking') return false;
    const aim = forcedAimId ? { id: forcedAimId, label: '' } : journeyAim();
    if (!aim) return false;
    audio.unlock();
    if (aim.id === 'tv:intro') {
      journey.openTvVideo();
      hud.showToast('📺 麥力寶介紹影片 — 靜音播放，點 🔊 開聲音', 2600);
    } else if (aim.id === 'restart') {
      // 回家後重新出發（2026-12-23 Mo：回到家沒有重新出發選項）：
      // 回到沙發重新走完整流程（個人裝備→目的地→車庫器材），
      // 與第一次開始旅程同一入口，不跳過核心順序。
      beginJourney();
      hud.showToast('🔄 重新出發 — 從沙發跳起來，再去露營！', 3000);
    } else if (aim.id === 'stand') {
      journey.standUp();
      safeSpawn(new THREE.Vector3(SOFA_POS.x, 0, SOFA_POS.z - 0.9), camping.yaw);
      audio.playPickup();
      hud.showToast('我要去旅行露營了！🎒', 2600);
    } else if (aim.id.startsWith('dest:')) {
      return chooseDestination(aim.id.slice(5));
    } else if (aim.id.startsWith('unselected:')) {
      const def = journeyItemDef(aim.id.slice('unselected:'.length));
      hud.showToast(`${def?.label ?? '這樣器材'}這次沒有勾選，不帶出門`, 2200);
    } else if (aim.id.startsWith('take:')) {
      const id = aim.id.slice(5);
      const loadedId = journey.loadItem(id);
      if (!loadedId) return false;
      const def = journeyItemDef(id)!;
      if (id === 'bike') {
        bike.attachToRack();
        state.bikeState = bike.state;
        audio.playBikeRackSound();
      } else {
        audio.playPickup();
      }
      if (id === 'firewood') state.firewood += 3;
      hud.showToast(
        journey.allLoaded()
          ? `✅ ${def.label}已放到${def.loadSpot}，勾選器材全部裝好了！上車出發`
          : `✅ ${def.label}已直接放到${def.loadSpot}（${journey.loaded.size}/${journey.selected.size}）`,
        2800
      );
      if (journey.allLoaded()) journey.showSubtitle('勾選器材全部裝好了，上車出發！🚐💨', 4600);
    } else if (aim.id.startsWith('buy:')) {
      heroActionPose = 'shop'; heroActionUntil = elapsed + 2.6;
      const [, storeId, productId] = aim.id.split(':');
      if (storeId === 'robotcafe') {
        const prod = journey.buyProduct(productId);
        if (prod) {
          audio.playPickup();
          hud.showToast(`${prod.icon} 點了${prod.label} NT$${prod.price} — 機器人現做，放進車上庫存`, 3000);
        }
      } else {
        const prod = journey.addToCart(storeId, productId);
        if (prod) {
          audio.playPickup();
          const t = journey.cartTotals(storeId);
          hud.showToast(`🧺 ${prod.icon}${prod.label} 已加入購物籃（${t.count} 樣 NT$${t.total}）— 到櫃檯結帳`, 3200);
        }
      }
    } else if (aim.id === 'cafe:sit') {
      heroActionPose = 'coffee'; heroActionUntil = elapsed + 6;
      const cafe = HIGHWAY_STORES.find((st) => st.kind === 'cafe')!;
      camping.spawnAt(new THREE.Vector3(HIGHWAY_X + cafe.side * CAFE_STOOL_U, 0, cafe.z), cafe.side < 0 ? Math.PI / 2 : -Math.PI / 2);
      hud.showToast('☕ 坐在吧台看 MAZY 機器人沖咖啡 — 白點指檯面咖啡杯點一杯', 3600);
    } else if (aim.id.startsWith('shop:')) {
      heroActionPose = 'shop'; heroActionUntil = elapsed + 2.6;
      journey.openShop(aim.id.slice(5));
      audio.playPickup();
    } else if (aim.id === 'door:driver') {
      journey.closeShop();
      enterFrontDoor('driver');
    } else if (aim.id === 'door:passenger') {
      enterFrontDoor('passenger');
    } else if (aim.id === 'door:cabin') {
      enterCabin();
    }
    syncJourneyState();
    return true;
  };

  const beginJourney = () => {
    journey.beginAtSofa();
    van.teleport(GARAGE_VAN.x, GARAGE_VAN.z, GARAGE_VAN.yaw);
    bike.detachToGround(new THREE.Vector3(212.75, 0, 6.05), 0);
    state.mode = 'walking';
    state.cameraView = 'first'; // 遊戲起始第一人稱（2026-12-18 Mo）
    state.site = 'beach';
    camping.spawnAt(new THREE.Vector3(SOFA_POS.x, 0, SOFA_POS.z), SOFA_POS.yaw);
    camping.pitch = -0.03;
    setTouchGamepadForMode('walking', handleLookDelta);
    syncJourneyState();
  };

  const startGame = () => {
    if (state.screen === 'playing') return;
    paused = false;
    // 空拍機／環景相機／相簿回到乾淨狀態再開始
    drone.reset();
    droneRemote.hide();
    droneView = 'first';
    droneOrbitYaw = 0;
    droneOrbitPitch = 0;
    droneRemote.setViewMode('first');
    if (panoPreviewOpen) closePanoPreview();
    if (albumUI.isOpen()) albumUI.close();
    closePostcard();
    state.screen = 'playing';
    adminMenu?.setScreen('playing');
    audio.unlock();
    hud.showGameplay();
    touchControls.setVisible(true);
    // 開始旅程：從客廳沙發出發（第一階段）
    atmosphere.setPreset('day', true);
    state.timePreset = atmosphere.getPreset();
    beginJourney();
    hud.showToast(
      touchControls.isEnabled()
        ? '週末早晨坐在沙發上 — 滑動畫面環顧客廳，點「從沙發跳起來」'
        : '週末早晨坐在沙發上 — 拖曳滑鼠環顧客廳，按 E 從沙發跳起來',
      3600
    );
  };

  // --- Return to the title screen (main menu) from anywhere in the game ---
  const returnToTitle = () => {
    if (state.screen !== 'playing') return;
    if (overlookMode) exitOverlook();
    closeLightPanel();
    hud.closeHelpModal();
    hud.closePauseMenu();
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore if unsupported
      }
    }
    keys.clear();
    isDraggingLook = false;
    lookPointerId = null;
    touchControls.resetInputs();
    // 空拍機／環景相機／相簿也一起收起來
    if (state.mode === 'drone') {
      drone.reset();
      droneRemote.hide();
      droneView = 'first';
      droneOrbitYaw = 0;
      droneOrbitPitch = 0;
      droneRemote.setViewMode('first');
    }
    if (panoPreviewOpen) closePanoPreview();
    if (albumUI.isOpen()) albumUI.close();
    closePostcard();
    // Cleanly leave whatever the player was doing: cabin / tent / bike / sitting / moving / placing
    cancelPendingFrontDoor();
    cancelPendingSlidingDoor();
    van.closeFrontDoorsInstant();
    if (state.mode === 'cabin') {
      exitCabinNow();
    } else if (state.mode === 'tent') {
      exitTent();
    } else if (state.mode === 'biking') {
      dismountBike();
    } else if (state.mode === 'sitting') {
      camping.seatedChair = null;
      state.mode = 'walking';
    }
    if (camping.isMovingItem) camping.cancelMoveSelectedItem();
    camping.deselectItem();
    syncEditingState();
    state.selectedGear = 'none';
    camping.setGuitarVisible(false);
    // Park the van back at the beach start so the title scenic camera and the
    // next start are clean, whichever site the player came from.
    van.speed = 0;
    van.teleport(2.0, 21.5, -Math.PI * 0.85);
    van.headLookYaw = 0;
    van.headLookPitch = -0.04;
    // 回主選單：方向燈與煞車測試燈都關掉，下次開始旅程從乾淨狀態開始。
    van.setTurnSignal('off');
    if (van.brakeTestOn) van.toggleBrakeTest();
    syncSignalState();
    if (awning.extended) setAwningExtended(false);
    journey.reset();
    bike.attachToRack();
    syncJourneyState();
    state.site = 'beach';
    state.mode = 'driving';
    // 下次開始旅程一樣從第一人稱起始（2026-12-18 Mo）
    state.cameraView = 'first';
    // 回到主選單時主頁環繞重設：下次進主頁恢復緩慢自動環繞與原始取景
    titleYaw = 0;
    titlePitch = 0;
    titleUserMoved = false;
    state.speedKmh = 0;
    state.player = { x: van.x, y: van.y, z: van.z, yaw: van.yaw };
    state.van = { x: van.x, y: van.y, z: van.z, yaw: van.yaw };
    state.locationName = '海岸景觀林道';
    paused = false;
    state.screen = 'title';
    adminMenu?.setScreen('title');
    hud.showTitle();
    touchControls.setVisible(false);
  };

  const openPauseMenu = () => {
    if (state.screen !== 'playing' || hud.isPauseMenuOpen()) return;
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore if unsupported
      }
    }
    keys.clear();
    isDraggingLook = false;
    lookPointerId = null;
    touchControls.resetInputs();
    paused = true;
    hud.openPauseMenu();
  };

  const resumeGame = () => {
    if (!hud.isPauseMenuOpen()) return;
    hud.closePauseMenu();
    paused = false;
  };

  const hud = new CampHUD({
    onStart: () => startGame(),
    onReturnToMenu: returnToTitle,
    onResumeGame: resumeGame,
    onOpenPauseMenu: openPauseMenu,
    onOpenHelpFromPause: () => {
      // 觸控版操作說明的入口在暫停選單裡：先回到遊戲，再開說明，
      // 跟電腦按 H 直接開說明一樣，不會卡在暫停狀態。
      resumeGame();
      hud.openHelpModal();
    },
    onToggleCamera: () => {
      // 空拍機／環景相機操作時，這顆鍵切的是它們的第三人稱；
      // 開車／騎車時切的是原本的第一人稱／第三人稱。
      if (state.mode === 'drone') {
        toggleDroneView();
        return;
      }
      if (panoPreviewOpen) {
        togglePanoView();
        return;
      }
      state.cameraView = state.cameraView === 'first' ? 'third' : 'first';
      hud.showToast(state.cameraView === 'third' ? '📷 第三人稱視角' : '📷 第一人稱視角', 1400);
    },
    onCycleTime: () => {
      const next = atmosphere.cyclePreset();
      state.timePreset = next;
      hud.showToast(`時段切換為：${atmosphere.getPresetLabel()}`, 1800);
    },
    onToggleDayNight: () => {
      audio.unlock();
      toggleDayNight();
    },
    onCycleWeather: () => {
      const next = atmosphere.cycleWeather();
      state.weather = next;
      state.weatherLabel = atmosphere.getWeatherLabel();
      lastNotifiedWeather = next;
      hud.showToast(`天氣切換為：${atmosphere.getWeatherIcon()} ${state.weatherLabel}`, 1800);
    },
    onToggleRain: () => {
      audio.unlock();
      toggleRain();
    },
    onToggleFog: () => {
      const on = atmosphere.toggleFog();
      hud.showToast(on ? '🌫 霧氣開啟' : '🌫 霧氣關閉 — 海岸景觀看得更清楚', 1800);
      return on;
    },
    onToggleAudio: () => {
      audio.unlock();
      const m = audio.toggleMute();
      hud.showToast(m ? '背景聲音已關閉（CarPlay 不受影響）' : '背景聲音已開啟', 1500);
      return m;
    },
    onToggleCarPlayAudio: () => {
      audio.unlock();
      const m = audio.toggleMusicMute();
      hud.showToast(m ? 'CarPlay聲音已關閉（背景聲不受影響）' : 'CarPlay聲音已開啟', 1500);
      return m;
    },
    onToggleTouchMode: () => {
      audio.unlock();
      const next = inputMode.toggleManual();
      hud.showToast(
        next === 'touch'
          ? '已手動切換為觸控操作（摸一下螢幕或按一下鍵盤會再自動辨識）'
          : '已手動切換為電腦鍵盤滑鼠操作（摸一下螢幕或按一下鍵盤會再自動辨識）',
        2200
      );
    },
    onSelectGear: selectGear,
    onSelectTentStyle: setTentStyle,
    onStrumChord: strumGuitar,
    onPromptAction: handlePromptAction,
    onToggleCabinLight: toggleCabinLight,
    onOpenLightPanel: openLightPanel,
    onToggleHeadlights: () => {
      audio.unlock();
      toggleHeadlights();
    },
    onSignalLeft: () => {
      audio.unlock();
      pressSignal('left');
    },
    onSignalRight: () => {
      audio.unlock();
      pressSignal('right');
    },
    onSignalHazard: () => {
      audio.unlock();
      toggleHazard();
    },
    onBrakeTest: () => {
      audio.unlock();
      toggleBrakeTest();
    },
    onToggleCabinAV: toggleCabinAV,
    onToggleCabinFaucet: toggleCabinFaucet,
    onEnterDriverSeat: enterVan,
    onExitCabin: exitCabin,
    onToggleTentLight: () => {
      toggleTentLight();
    },
    onToggleTentPad: () => {
      toggleTentPad();
    },
    onExitTent: exitTent,
    onRotateLeft: () => {
      audio.unlock();
      rotatePlacementOrSelected(-30);
    },
    onRotateRight: () => {
      audio.unlock();
      rotatePlacementOrSelected(30);
    },
    onStartMoveItem: () => {
      audio.unlock();
      startMovingSelectedItem();
    },
    onConfirmMoveItem: () => {
      audio.unlock();
      confirmMoveSelectedItem();
    },
    onCancelMoveItem: () => {
      audio.unlock();
      cancelMoveSelectedItem();
    },
    onDeleteItem: () => {
      audio.unlock();
      deleteSelectedCampItem();
    },
    onDeselectItem: () => {
      audio.unlock();
      deselectCampItem();
    },
    onInteractSelectedItem: () => {
      audio.unlock();
      interactWithSelectedItem();
    },
    onConfirmPlaceGear: () => {
      audio.unlock();
      placeCurrentGear();
    },
    onCancelPlaceGear: () => {
      audio.unlock();
      selectGear('none');
    },
    onOpenAlbum: () => {
      audio.unlock();
      openAlbum();
    },
  });

  // 自動辨識開始監聽（在 HUD 建好之後才接，避免回呼碰到未初始化的 HUD）
  inputMode.attach();
  hud.setInputMode(inputMode.getMode(), inputMode.getSource());

  // Raycasters for direct 3D clicks / taps on the cabin light touch panel & placed camping equipment
  const cabinRaycaster = new THREE.Raycaster();
  const cabinRayNdc = new THREE.Vector2();
  const campRaycaster = new THREE.Raycaster();
  const campRayNdc = new THREE.Vector2();

  const tryHitDashboardHeadlightSwitch = (clientX: number, clientY: number, useCenter: boolean): boolean => {
    if (state.mode !== 'driving' || state.cameraView !== 'first') return false;
    if (useCenter) {
      cabinRayNdc.set(0, 0);
    } else {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      cabinRayNdc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
    }
    cabinRaycaster.setFromCamera(cabinRayNdc, camera);
    if (van.hitTestHeadlightSwitch(cabinRaycaster)) {
      toggleHeadlights();
      return true;
    }
    return false;
  };

  // 麥力寶依目前地點／階段／提示回答（Mo：顯示訊息到哪就回答什麼）
  van.mailibao.setContextProvider(() => {
    const nav = navRoute();
    const park = nearbyParkingAlert();
    const stageNames: Record<string, string> = {
      sofa: '客廳沙發', living: '客廳', garage: '車庫', highway: '海岸公路',
      returning: '回程公路', arrived: '營地', returned: '回到客廳', none: getLocationName(van.x, van.z),
    };
    return {
      location: stageNames[journey.stage] ?? getLocationName(van.x, van.z),
      stage: journey.stage,
      mode: state.mode,
      prompt: lastPromptText,
      destination: journey.stage === 'none' || journey.stage === 'arrived' ? nav.destName : destinationDef(journey.destination).name,
      distanceText: journey.stage === 'none' || journey.stage === 'arrived' ? `${Math.round(nav.distanceM)} 公尺` : '',
      autopilotText: autopilot.status === 'driving' ? '自動駕駛進行中，碰方向或油門就能接管'
        : autopilot.status === 'paused' ? `自動駕駛停靠中${autopilot.pausedStopName ? `（${autopilot.pausedStopName}）` : ''}` : '',
      parkingText: park ? `附近有${park.name}，約 ${Math.round(park.distanceM)} 公尺，空位 ${park.available} 格` : '',
      engineOn,
      speedKmh: van.getSpeedKmh(),
    };
  });

  // 駕駛座第一人稱點一下實體儀表／CarPlay／方向燈按鈕列（跟白點瞄準同一組動作）。
  // CarPlay 要用點擊在螢幕上的位置（uv）決定點到哪個 App 或按鈕，所以另外處理。
  const tryHitDashboardControls = (clientX: number, clientY: number, useCenter: boolean): boolean => {
    if ((state.mode !== 'driving' && state.mode !== 'passenger') || state.cameraView !== 'first') return false;
    if (useCenter) {
      cabinRayNdc.set(0, 0);
    } else {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      cabinRayNdc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
    }
    cabinRaycaster.setFromCamera(cabinRayNdc, camera);
    const hit = van.hitTestDashboard(cabinRaycaster);
    if (!hit) return false;
    if (state.mode === 'passenger' && hit.kind !== 'carplay' && hit.kind !== 'mailibao') return false;
    if (hit.kind === 'carplay') {
      const tap = van.carplayTapAt(hit.uv);
      if (tap === 'power-on') {
        van.setCarPlayPower(true);
        audio.playSwitchClick();
        openCarPlay('music'); // 點電源直接開主畫面（Mo：副駕點電源開主畫面）
        hud.showToast('⏻ CarPlay 已開啟 — 音樂／導航／自動駕駛／車控都在這裡', 2200);
      } else if (tap === 'remote') {
        openCarPlay('music');
        carplayUI.openRemote();
      } else if (tap === 'power-off') {
        van.setCarPlayPower(false);
        audio.playSwitchClick();
        hud.showToast('⏻ CarPlay 已關閉 — 螢幕回到電源圖示', 2000);
      } else {
        openCarPlay(tap);
      }
    } else {
      performDashAction(hit.kind);
    }
    return true;
  };

  const tryHitCabinLightTouchPanel = (clientX: number, clientY: number, useCenter: boolean): boolean => {
    if (state.mode !== 'cabin' || lightPanel.isOpen() || cabinTv.isOpen() || carplayUI.isEntertainmentOpen()) return false;
    if (useCenter) {
      cabinRayNdc.set(0, 0);
    } else {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      cabinRayNdc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
    }
    cabinRaycaster.setFromCamera(cabinRayNdc, camera);
    // 手指直接點物件（Mo 2026-12-24：電視觸控無法彈出、副駕椅
    // 無法觸控轉後）：電視／副駕椅／床／餐桌／水龍頭／車門／電力板
    // 點到就做該物件的動作，不用先把白點精準瞄準再點情境鍵。
    const kind = cabin.hitTestCabinObject(cabinRaycaster);
    if (kind) {
      performCabinAction(kind);
      return true;
    }
    return false;
  };

  const trySelectCampItemAtPointer = (clientX: number, clientY: number, useCenter: boolean): boolean => {
    if (state.mode !== 'walking' || state.selectedGear !== 'none') return false;
    if (useCenter) {
      campRayNdc.set(0, 0);
    } else {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      campRayNdc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
    }
    campRaycaster.setFromCamera(campRayNdc, camera);
    const hit = camping.hitTestPlacedItem(campRaycaster, 18);
    if (hit) {
      if (camping.selectedItem === hit) {
        return true;
      }
      selectCampItemByRef(hit);
      return true;
    }
    if (camping.selectedItem && !camping.isMovingItem) {
      deselectCampItem();
    }
    return false;
  };

  // --- INPUT LISTENERS (Keyboard, Mouse PointerLock + Touch Swipe Look, Gamepad) ---
  window.addEventListener('keydown', (e) => {
    // Pause menu open: only Esc resumes, everything else is ignored while paused
    if (hud.isPauseMenuOpen()) {
      if (e.code === 'Escape') {
        e.preventDefault();
        resumeGame();
      }
      return;
    }

    // 打卡明信片開著時：只有 Esc 關掉它，其他按鍵都忽略（遊戲已暫停，
    // 所以下面那個 paused 檢查不會攔住 Esc）。
    if (postcardUI.isOpen()) {
      if (e.code === 'Escape') {
        e.preventDefault();
        closePostcard();
      }
      return;
    }

    if (state.screen !== 'playing' || paused) {
      if (state.screen === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
        startGame();
      }
      return;
    }

    if (hud.isHelpModalOpen()) {
      if (e.code === 'Escape' || e.code === 'KeyH' || e.key === '?') {
        e.preventDefault();
        hud.closeHelpModal();
      }
      return;
    }

    if (lightPanel.isOpen()) {
      if (e.code === 'Escape') {
        e.preventDefault();
        closeLightPanel();
      }
      return;
    }

    if (carplayUI.isOpen() && (e.code === 'Escape' || e.code === 'KeyC')) {
      e.preventDefault();
      carplayUI.close();
      audio.playSwitchClick();
      return;
    }

    const code = e.code;
    if (code === 'KeyH' || e.key === '?') {
      e.preventDefault();
      hud.toggleHelpModal();
      return;
    }

    const isRepeat = keys.has(code);
    keys.add(code);
    audio.unlock();

    if (isRepeat) return;

    if (code === 'Tab' && state.mode === 'walking' && state.selectedGear === 'tent') {
      e.preventDefault();
      cycleTentStyle();
      return;
    }

    const isPlacingOrEditing =
      state.mode === 'walking' &&
      (Boolean(camping.selectedItem) ||
        (state.selectedGear !== 'none' && state.selectedGear !== 'guitar'));

    if (code === 'KeyE') {
      handleInteract();
    } else if (code === 'KeyF') {
      handleSecondaryF();
    } else if (code === 'KeyR') {
      if (isPlacingOrEditing) {
        rotatePlacementOrSelected(30);
      } else if (state.mode === 'cabin') {
        enterVan();
      } else if (state.mode === 'driving') {
        pressSignal('right');
      } else if (state.mode === 'walking' && van.distanceToDoor(camping.x, camping.z) < 4.5) {
        enterVan();
      }
    } else if (code === 'KeyQ') {
      if (state.mode === 'tent') {
        exitTent();
      } else if (state.mode === 'cabin') {
        exitCabin();
      } else if (state.mode === 'passenger') {
        exitPassenger();
      } else if (state.mode === 'driving') {
        pressSignal('left');
      } else if (isPlacingOrEditing) {
        rotatePlacementOrSelected(-30);
      } else if (state.mode === 'walking' && camping.hoveredItem) {
        selectCampItemByRef(camping.hoveredItem);
      }
    } else if (
      (code === 'KeyX' || code === 'Delete' || code === 'Backspace') &&
      state.mode === 'walking' &&
      camping.selectedItem
    ) {
      e.preventDefault();
      deleteSelectedCampItem();
    } else if (code === 'Enter' && state.mode === 'walking' && camping.isMovingItem) {
      confirmMoveSelectedItem();
    } else if (code === 'KeyV' && state.mode === 'drone') {
      toggleDroneView();
    } else if (code === 'KeyV' && panoPreviewOpen) {
      togglePanoView();
    } else if (code === 'KeyV' && (state.mode === 'driving' || state.mode === 'biking' || state.mode === 'passenger' || state.mode === 'walking' || state.mode === 'sitting' || state.mode === 'cabin' || state.mode === 'tent')) {
      state.cameraView = state.cameraView === 'first' ? 'third' : 'first';
      hud.showToast(state.cameraView === 'third' ? '📷 第三人稱視角' : '📷 第一人稱視角', 1400);
    } else if (code === 'KeyL' && state.mode === 'driving') {
      toggleHeadlights();
    } else if (code === 'KeyZ' && state.mode === 'driving') {
      toggleHazard();
    } else if (code === 'KeyB' && state.mode === 'driving') {
      toggleBrakeTest();
    } else if (code === 'KeyP' && (state.mode === 'driving' || state.mode === 'passenger')) {
      openCarPlay('autopilot');
    } else if (code === 'KeyC' && (state.mode === 'driving' || state.mode === 'passenger')) {
      openCarPlay('music');
    } else if (code === 'KeyC' && state.mode === 'drone') {
      takeDronePhoto();
    } else if (code === 'KeyL' && state.mode === 'drone') {
      exitDroneMode(false);
    } else if (code === 'KeyT') {
      state.timePreset = atmosphere.cyclePreset();
      hud.showToast(`時段切換為：${atmosphere.getPresetLabel()}`, 1800);
    } else if (code === 'KeyY') {
      const nextW = atmosphere.cycleWeather();
      state.weather = nextW;
      state.weatherLabel = atmosphere.getWeatherLabel();
      lastNotifiedWeather = nextW;
      hud.showToast(`天氣切換為：${atmosphere.getWeatherIcon()} ${state.weatherLabel}`, 1800);
    } else if (code === 'KeyU') {
      const on = atmosphere.toggleFog();
      const fogBtn = document.getElementById('btn-fog');
      if (fogBtn) fogBtn.textContent = on ? '🌫 霧氣：開' : '🌫 霧氣：關';
      hud.showToast(on ? '🌫 霧氣開啟' : '🌫 霧氣關閉 — 海岸景觀看得更清楚', 1800);
    } else if (code === 'KeyM') {
      const m = audio.toggleMute();
      hud.showToast(m ? '背景聲音已關閉' : '背景聲音已開啟', 1500);
    } else if (code === 'Space' && state.mode === 'biking') {
      audio.playBikeBell();
    } else if (code === 'Space' && state.mode === 'drone') {
      e.preventDefault();
      takeDronePhoto();
    } else if (code === 'KeyG' && (state.mode === 'walking' || state.mode === 'sitting')) {
      selectGear(state.selectedGear === 'guitar' ? 'none' : 'guitar');
    } else if (code === 'Escape') {
      if (postcardUI.isOpen()) {
        closePostcard();
      } else if (overlookMode) {
        exitOverlook();
      } else if (albumUI.isOpen()) {
        closeAlbum();
      } else if (camping.isMovingItem) {
        cancelMoveSelectedItem();
      } else if (camping.selectedItem) {
        deselectCampItem();
      } else if (state.mode === 'cabin') {
        exitCabin();
      } else if (state.mode === 'passenger') {
        exitPassenger();
      } else if (state.mode === 'tent') {
        exitTent();
      } else if (state.mode === 'drone') {
        exitDroneMode(true);
      } else if (panoPreviewOpen) {
        closePanoPreview();
      } else if (state.selectedGear !== 'none') {
        selectGear('none');
      } else {
        // Nothing contextual to cancel: open the pause menu (return to title lives there)
        openPauseMenu();
      }
    } else if (state.mode === 'walking' || state.mode === 'sitting') {
      if (state.selectedGear === 'guitar') {
        if (code === 'Space') {
          e.preventDefault();
          strumGuitar();
        } else if (code >= 'Digit1' && code <= 'Digit6') {
          strumGuitar(Number(code.slice(5)) - 1);
        }
      } else {
        if (code === 'Digit1') selectGear(state.selectedGear === 'tent' ? 'none' : 'tent');
        if (code === 'Digit2') selectGear(state.selectedGear === 'lantern' ? 'none' : 'lantern');
        if (code === 'Digit3') selectGear(state.selectedGear === 'chair' ? 'none' : 'chair');
        if (code === 'Digit4') selectGear(state.selectedGear === 'table_set' ? 'none' : 'table_set');
        if (code === 'Digit5') selectGear(state.selectedGear === 'cooking' ? 'none' : 'cooking');
        if (code === 'Digit6') selectGear(state.selectedGear === 'coffee' ? 'none' : 'coffee');
        if (code === 'Digit7') selectGear(state.selectedGear === 'campfire' ? 'none' : 'campfire');
        if (code === 'Digit8') selectGear('drone');
        if (code === 'Digit9') selectGear('pano360');
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  // Mouse scroll wheel smoothly rotates placement preview or selected camping object;
  // otherwise it zooms the camera (desktop parity with touch pinch-to-zoom)
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (state.screen !== 'playing' || paused || lightPanel.isOpen() || hud.isHelpModalOpen()) return;
      const canRotate =
        state.mode === 'walking' &&
        (Boolean(camping.selectedItem) ||
          (state.selectedGear !== 'none' && state.selectedGear !== 'guitar'));
      e.preventDefault();
      if (canRotate) {
        rotatePlacementOrSelected(e.deltaY > 0 ? -15 : 15);
      } else {
        setCameraZoom(cameraZoom * (e.deltaY > 0 ? 0.92 : 1.09));
      }
    },
    { passive: false }
  );

  let lookPointerId: number | null = null;
  let lookPointerType = 'mouse';
  let pointerDownTime = 0;
  let pointerDownHandlerTime = 0;
  let pointerMovedDist = 0;

  // 雙指捏合縮放（iPad）：兩指在畫面上時取消單指轉視角，改算兩指距離
  const pinchPointers = new Map<number, { x: number; y: number }>();
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  const pinchDistance = () => {
    const [a, b] = [...pinchPointers.values()];
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  window.addEventListener('blur', () => {
    keys.clear();
    isDraggingLook = false;
    lookPointerId = null;
    pinchPointers.clear();
    pinchStartDist = 0;
  });

  // 點一下畫面（或按下滑鼠）：擺放／移動時，觸控點按不再直接放下——
  // 2026-12-11 置放優化：以前畫面上任何一點都會放下，手指想拖動轉視角、
  // 才動一點點就被誤判成點按，東西就掉下去了。現在觸控點按只用來瞄準
  // （拖動轉視角），放下一定要點底部編輯列的大按鈕「✓ 擺放／確認位置」；
  // 滑鼠點擊（電腦版）和鍵盤 F/E 維持原本一點就放下，操作習慣不變。
  // 手指直接點車門／單車本體就開門／騎車（2026-12-25 Mo 全面檢修：
  // 點什麼都打不開、登山車不能騎、車門打不開）。以前直接點按只看
  // 中央白點瞄準，手指點在門上、白點在別處就沒反應；營地段甚至
  // 完全沒有點門的路徑。現在點按射線先判三扇門與單車（人在該側、
  // 距離合理才算），命中就直接執行，不必先把白點移準。
  const tryTapVanDoorOrBike = (clientX: number, clientY: number, useCenter: boolean): boolean => {
    if (state.mode !== 'walking') return false;
    const rect = canvas.getBoundingClientRect();
    const ndcX = useCenter ? 0 : ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = useCenter ? 0 : -((clientY - rect.top) / rect.height) * 2 + 1;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const sideX = van.localSideX(camping.x, camping.z);
    type TapCand = { kind: 'driver' | 'passenger' | 'cabin' | 'bike'; pos: THREE.Vector3; radius: number };
    const cands: TapCand[] = [];
    if (sideX < 0.6 && sideX > -3.4 && van.distanceToFrontDoor('driver', camping.x, camping.z) < 4.2) {
      cands.push({ kind: 'driver', pos: van.getFrontDoorAimPosition('driver'), radius: 1.05 });
    }
    if (sideX > 0.6 && sideX < 3.4) {
      if (van.distanceToFrontDoor('passenger', camping.x, camping.z) < 4.2) {
        cands.push({ kind: 'passenger', pos: van.getFrontDoorAimPosition('passenger'), radius: 1.05 });
      }
      if (van.distanceToDoor(camping.x, camping.z) < 3.6) {
        const d = van.getDoorAimPosition();
        cands.push({ kind: 'cabin', pos: new THREE.Vector3(d.x, d.y, d.z), radius: 1.15 });
      }
    }
    if (bike.present && bike.state === 'racked' && van.distanceToRearRack(camping.x, camping.z) < 4.6) {
      const rear = van.getRearRackPosition();
      cands.push({ kind: 'bike', pos: new THREE.Vector3(rear.x, rear.y + 1.1, rear.z), radius: 1.25 });
    } else if (bike.present && (bike.state === 'parked' || bike.state === 'walking') && bike.distanceTo(camping.x, camping.z) < 3.6) {
      cands.push({ kind: 'bike', pos: new THREE.Vector3(bike.x, bike.y + 0.9, bike.z), radius: 1.15 });
    }
    let best: TapCand | null = null;
    let bestScore = Infinity;
    for (const c of cands) {
      const to = c.pos.clone().sub(ray.ray.origin);
      const t = to.dot(ray.ray.direction);
      if (t < 0.25 || t > 9) continue;
      const perp = ray.ray.distanceToPoint(c.pos);
      if (perp > c.radius + t * 0.12) continue;
      const score = perp / c.radius;
      if (score < bestScore) { bestScore = score; best = c; }
    }
    if (!best) return false;
    audio.unlock();
    if (best.kind === 'driver') enterFrontDoor('driver');
    else if (best.kind === 'passenger') enterFrontDoor('passenger');
    else if (best.kind === 'cabin') enterCabin();
    else detachAndMountBike();
    return true;
  };

  const handleCanvasTapOrClick = (clientX: number, clientY: number, useCenter: boolean, allowPlaceTap = true) => {
    if (state.mode === 'driving' || state.mode === 'passenger') {
      // 副駕點 CarPlay 螢幕也要能開（2026-12-17 Mo：副駕無法開啟）；
      // tryHitDashboardControls 內已限制副駕只能操作 CarPlay。
      if (tryHitDashboardControls(clientX, clientY, useCenter)) return;
      if (state.mode === 'driving') tryHitDashboardHeadlightSwitch(clientX, clientY, useCenter);
    } else if (state.mode === 'cabin') {
      tryHitCabinLightTouchPanel(clientX, clientY, useCenter);
    } else if (state.mode === 'walking' && (journey.stage === 'living' || journey.stage === 'sofa' || journey.stage === 'returned')) {
      // 直接點電視看介紹影片（2026-12-20 Mo）；點照片選目的地（iPad 手指／滑鼠都可），
      // 優先於裝備擺放分支，避免已選裝備時點按被擺放邏輯吃掉（2026-12-13 Mo iPad 實測）。
      const rect = canvas.getBoundingClientRect();
      const ndcX = useCenter ? 0 : ((clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = useCenter ? 0 : -((clientY - rect.top) / rect.height) * 2 + 1;
      if (journey.pickTvAtPointer(camera, ndcX, ndcY)) journeyInteract('tv:intro');
      else if (journey.stage === 'living') {
        const destId = journey.pickDestinationAtPointer(camera, ndcX, ndcY);
        if (destId) chooseDestination(destId);
        else {
          // 點位沒精確落在照片上、但白點正指著某張照片時，點畫面就選那張
          const aim = journeyAim();
          if (aim?.id.startsWith('dest:')) chooseDestination(aim.id.slice(5));
        }
      } else if (journey.stage === 'sofa') {
        journeyInteract('stand');
      }
    } else if (state.mode === 'walking' && journey.isActive()) {
      if (tryTapVanDoorOrBike(clientX, clientY, useCenter)) return;
      const rect = canvas.getBoundingClientRect();
      const ndcX = useCenter ? 0 : ((clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = useCenter ? 0 : -((clientY - rect.top) / rect.height) * 2 + 1;
      const itemAim = journey.pickItemAtPointer(camera, ndcX, ndcY);
      journeyInteract(itemAim ?? undefined);
    } else if ((state.mode === 'walking' || state.mode === 'sitting') && state.selectedGear === 'guitar') {
      strumGuitar();
    } else if (state.mode === 'walking' && camping.isMovingItem) {
      if (tryTapVanDoorOrBike(clientX, clientY, useCenter)) return;
      if (allowPlaceTap) confirmMoveSelectedItem();
    } else if (state.mode === 'walking' && state.selectedGear !== 'none') {
      if (tryTapVanDoorOrBike(clientX, clientY, useCenter)) return;
      if (allowPlaceTap) placeCurrentGear();
    } else if (state.mode === 'walking') {
      if (tryTapVanDoorOrBike(clientX, clientY, useCenter)) return;
      trySelectCampItemAtPointer(clientX, clientY, useCenter);
    }
  };

  // 視角拖曳掛 window（2026-12-17 Mo：手指下滑沒反應）：從畫面上半部
  // HUD 訊息列開始下滑時，事件落在 HUD 元素上、canvas 收不到，
  // 只有從下半部往上滑才有效。改掛 window 並排除按鈕／選單等互動元素，
  // 上下滑在任何非互動區都能轉視角。
  window.addEventListener('pointerdown', (e) => {
    if (state.screen !== 'playing' || paused || lightPanel.isOpen() || hud.isHelpModalOpen()) return;
    const targetEl = e.target as HTMLElement | null;
    // 選單／輸入框內不拖視角（要捲動／操作）；按鈕上開始滑也要能轉
    // （Mo 下滑起點常落在上方按鈕列），拖超過門檻後抑制該次 click。
    if (targetEl && targetEl !== canvas &&
      targetEl.closest?.('input, select, textarea, [role="dialog"]')) return;
    audio.unlock();
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    // When pointer-locked, mouse click acts immediately along the center reticle
    if (e.pointerType === 'mouse' && document.pointerLockElement === canvas) {
      handleCanvasTapOrClick(e.clientX, e.clientY, true);
      return;
    }

    // 觸控捏合：第二指落下就取消單指轉視角，改成雙指縮放；
    // 第三指以上不開新的拖曳也不參與捏合，避免手勢打架。
    if (e.pointerType === 'touch') {
      pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinchPointers.size === 2) {
        isDraggingLook = false;
        lookPointerId = null;
        pinchStartDist = pinchDistance();
        pinchStartZoom = cameraZoom;
        return;
      }
      if (pinchPointers.size > 2) return;
    }

    if (lookPointerId === null) {
      lookPointerId = e.pointerId;
      lookPointerType = e.pointerType;
      isDraggingLook = true;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      // 用事件自己的 timeStamp 算點按時長：畫面忙碌時 handler 晚執行，
      // 用 performance.now() 會把真的點按誤判成長按丟掉（面板開關點不動）。
      pointerDownTime = e.timeStamp;
      pointerDownHandlerTime = performance.now();
      pointerMovedDist = 0;
      // 按鈕上起手不把 capture 搶到 canvas，否則 click 被吃掉、圖示點了沒反應；
      // 拖曳轉視角靠 window pointermove，拖過門檻仍抑制 click。
      if (!targetEl?.closest?.('button')) {
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if unsupported
        }
      }
    }
  });

  window.addEventListener('pointermove', (e) => {
    if (state.screen !== 'playing' || paused || lightPanel.isOpen() || hud.isHelpModalOpen()) return;
    if (document.pointerLockElement === canvas && e.pointerType === 'mouse') {
      handleLookDelta(e.movementX, e.movementY);
      return;
    }
    // 雙指捏合縮放：兩指距離變大＝拉近，變小＝拉遠
    if (e.pointerType === 'touch' && pinchPointers.has(e.pointerId)) {
      pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinchPointers.size === 2 && pinchStartDist > 0) {
        setCameraZoom(pinchStartZoom * (pinchDistance() / pinchStartDist));
        return;
      }
    }
    if (isDraggingLook && lookPointerId === e.pointerId) {
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      pointerMovedDist += Math.hypot(dx, dy);
      const scale = lookPointerType === 'touch' ? 1.35 : 1.0;
      handleLookDelta(dx * scale, dy * scale);
    }
  });

  const endCanvasPointer = (e: PointerEvent) => {
    if (pinchPointers.has(e.pointerId)) {
      pinchPointers.delete(e.pointerId);
      if (pinchPointers.size < 2) {
        pinchStartDist = 0;
      } else if (pinchPointers.size === 2) {
        // 三指變回兩指時以現在的距離重新當縮放基準，避免中間的移動造成突然跳變
        pinchStartDist = pinchDistance();
        pinchStartZoom = cameraZoom;
      }
      // 捏合放開一指後，剩下的那指直接接手轉視角，不用抬起重按；
      // 把移動量記成很大，避免放開瞬間被誤判成一次點選而亂跳。
      if (
        pinchPointers.size === 1 &&
        lookPointerId === null &&
        state.screen === 'playing' &&
        !paused &&
        !lightPanel.isOpen() &&
        !hud.isHelpModalOpen()
      ) {
        const [restId, restPos] = [...pinchPointers.entries()][0];
        lookPointerId = restId;
        lookPointerType = 'touch';
        isDraggingLook = true;
        lastPointerX = restPos.x;
        lastPointerY = restPos.y;
        pointerDownTime = e.timeStamp;
      pointerDownHandlerTime = performance.now();
        pointerMovedDist = 999;
      }
    }
    if (lookPointerId !== e.pointerId) return;
    const maxDrag = lookPointerType === 'touch' ? 16 : 10;
    const maxMs = journey.isActive() ? Number.POSITIVE_INFINITY : lookPointerType === 'touch' ? 700 : 340; // 旅程點照片/裝備只看移動距離，長按也算點選，畫面忙碌不誤判
    // Short tap/click without camera drag -> interact / place / select camping item cleanly.
    // 觸控點按不直接放下（上面 handleCanvasTapOrClick 的說明）：放下只走底部大按鈕，
    // 避免拖動轉視角時誤觸；滑鼠點擊維持一點就放下。
    if (
      !lightPanel.isOpen() &&
      !hud.isHelpModalOpen() &&
      !(e.target as HTMLElement | null)?.closest?.('button, [role="dialog"], input, select, textarea, #prompt-banner, #hud-context-cluster, .hud-edge-controls, .hud-pop-panel, #bottom-bar, #journey-checklist, .touch-layer') &&
      pointerMovedDist < maxDrag &&
      Math.min(e.timeStamp - pointerDownTime, performance.now() - pointerDownHandlerTime) < maxMs
    ) {
      handleCanvasTapOrClick(e.clientX, e.clientY, false, lookPointerType === 'mouse');
    }
    isDraggingLook = false;
    lookPointerId = null;
  };

  window.addEventListener('click', (e) => {
    if (pointerMovedDist > 14) { e.preventDefault(); e.stopPropagation(); pointerMovedDist = 0; }
  }, true);
  window.addEventListener('pointerup', endCanvasPointer);
  window.addEventListener('pointercancel', endCanvasPointer);

  canvas.addEventListener('dblclick', () => {
    if (
      !lightPanel.isOpen() &&
      !hud.isHelpModalOpen() &&
      !touchControls.isEnabled() &&
      state.screen === 'playing' &&
      (state.mode === 'walking' || state.mode === 'cabin' || state.mode === 'tent') &&
      canvas.requestPointerLock
    ) {
      try {
        canvas.requestPointerLock();
      } catch {
        // Ignore if disallowed
      }
    }
  });

  // --- 主頁（title screen）360 度環繞：手指 / 滑鼠拖曳轉視角、雙指捏合與滾輪縮放 ---
  // 原本轉不動有三個原因：(1) #title-screen 蓋住整個畫面（pointer-events: auto，
  // z-index 30），手指／滑鼠根本碰不到 canvas；(2) 所有拖曳監聽都只在
  // state.screen === 'playing' 時才生效；(3) 主頁相機每幀被自動環繞覆寫。
  // 所以拖曳直接綁在 #title-screen 上，主頁相機改由 titleYaw/titlePitch 驅動。
  // 主頁提示文字本來就寫著「單指滑動轉視角，雙指捏合縮放／滑鼠拖曳轉視角，滾輪縮放」，
  // 這次是讓主頁真的做到它寫的。
  const titleScreenEl = document.getElementById('title-screen');
  let titleDragPointerId: number | null = null;
  let titleDragLastX = 0;
  let titleDragLastY = 0;
  let titleDragMoved = 0;
  let titleDragSuppressClick = false;
  const titlePinch = new Map<number, { x: number; y: number }>();
  let titlePinchStartDist = 0;
  let titlePinchStartZoom = 1;
  const titlePinchDistance = () => {
    const [a, b] = [...titlePinch.values()];
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  if (titleScreenEl) {
    titleScreenEl.addEventListener('pointerdown', (e) => {
      if (state.screen !== 'title') return;
      // 按鈕本身留給按鈕處理，不要把點按鈕變成拖曳；上一輪拖曳的誤觸旗標也清掉
      if ((e.target as HTMLElement).closest('button')) {
        titleDragSuppressClick = false;
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      audio.unlock();
      // 雙指捏合縮放：第二指落下就取消單指轉視角，改算兩指距離
      if (e.pointerType === 'touch') {
        titlePinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (titlePinch.size === 2) {
          titleDragPointerId = null;
          titlePinchStartDist = titlePinchDistance();
          titlePinchStartZoom = cameraZoom;
          return;
        }
        if (titlePinch.size > 2) return;
      }
      if (titleDragPointerId === null) {
        titleDragPointerId = e.pointerId;
        titleDragLastX = e.clientX;
        titleDragLastY = e.clientY;
        titleDragMoved = 0;
        try {
          titleScreenEl.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if unsupported
        }
      }
    });
    titleScreenEl.addEventListener('pointermove', (e) => {
      if (state.screen !== 'title') return;
      // 雙指捏合縮放：兩指距離變大＝拉近，變小＝拉遠
      if (e.pointerType === 'touch' && titlePinch.has(e.pointerId)) {
        titlePinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (titlePinch.size === 2 && titlePinchStartDist > 0) {
          setCameraZoom(titlePinchStartZoom * (titlePinchDistance() / titlePinchStartDist));
          return;
        }
      }
      if (titleDragPointerId !== e.pointerId) return;
      const dx = e.clientX - titleDragLastX;
      const dy = e.clientY - titleDragLastY;
      titleDragLastX = e.clientX;
      titleDragLastY = e.clientY;
      titleDragMoved += Math.hypot(dx, dy);
      if (titleDragMoved > 2) titleUserMoved = true;
      titleYaw -= dx * 0.0042;
      titlePitch = THREE.MathUtils.clamp(titlePitch - dy * 0.003, -0.5, 0.5);
    });
    const endTitleDrag = (e: PointerEvent) => {
      if (titlePinch.has(e.pointerId)) {
        titlePinch.delete(e.pointerId);
        if (titlePinch.size < 2) {
          titlePinchStartDist = 0;
        } else if (titlePinch.size === 2) {
          // 三指變回兩指時以現在的距離重新當縮放基準，避免突然跳變
          titlePinchStartDist = titlePinchDistance();
          titlePinchStartZoom = cameraZoom;
        }
        // 捏合放開一指後，剩下的那指直接接手轉視角，不用抬起重按
        if (titlePinch.size === 1 && titleDragPointerId === null && state.screen === 'title') {
          const [restId, restPos] = [...titlePinch.entries()][0];
          titleDragPointerId = restId;
          titleDragLastX = restPos.x;
          titleDragLastY = restPos.y;
          titleDragMoved = 999;
        }
      }
      if (titleDragPointerId !== e.pointerId) return;
      titleDragPointerId = null;
      // 拖超過 10px 就當作拖曳，擋掉接著觸發的那次 click，避免拖完誤觸開始按鈕；
      // pointercancel 不會觸發 click，所以只有 pointerup 才設旗標
      if (e.type === 'pointerup' && titleDragMoved > 10) titleDragSuppressClick = true;
    };
    titleScreenEl.addEventListener('pointerup', endTitleDrag);
    titleScreenEl.addEventListener('pointercancel', endTitleDrag);
    // 捕獲階段擋掉拖曳後的誤觸 click；一般點「開始旅程」按鈕不受影響
    titleScreenEl.addEventListener(
      'click',
      (e) => {
        if (titleDragSuppressClick) {
          titleDragSuppressClick = false;
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );
    titleScreenEl.addEventListener(
      'wheel',
      (e) => {
        if (state.screen !== 'title') return;
        e.preventDefault();
        setCameraZoom(cameraZoom * (e.deltaY > 0 ? 0.92 : 1.09));
      },
      { passive: false }
    );
  }

  // Resize & WebGL context loss handling
  // 不只聽 window resize：iPad 分割/側欄/visualViewport 變化不一定觸發
  // 它，ResizeObserver 直接盯 canvas 顯示盒，盒子一變就同步 buffer 與
  // aspect，任何場景都不會拉伸（2026-12-22 Mo）。
  const onResize = () => syncViewport();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => window.setTimeout(onResize, 60));
  window.visualViewport?.addEventListener('resize', onResize);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(onResize).observe(canvas);
  }
  syncViewport(true);

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    paused = true;
    // iPad GPU 資源壓力時 context 遺失：明示使用者而非只剩黑畫面
    hud.showToast('⚠️ 畫面資源不足（WebGL context 遺失）— 請重新整理頁面繼續', 8000);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    paused = false;
  });

  // --- 真實硬體搖桿／手把（Logitech F310/F510/F710、飛行搖桿等）---
  // 左搖桿駕駛／移動、右搖桿視角、RT 油門 LT 煞車倒車、B 手煞車、
  // A 互動、X 次要動作、Y 切視角、LB/RB 方向燈（步行旋轉裝備）、
  // 十字鍵上下調馬力、左右換裝備、Back 開 CarPlay 自動駕駛、
  // Start 暫停。連接／斷線跳提示，中心校準＋死區在 gamepad.ts。
  const hardwareGamepad = new HardwareGamepad();
  let gpState: HardwareGamepadState = EMPTY_GAMEPAD_STATE;
  let gpPolledAt = 0;
  hardwareGamepad.onConnectionChange = (st) => {
    if (st.connected) {
      const dMode = st.isLogitech && st.mapping !== 'standard' && !st.isFlightStick;
      hud.showToast(
        `🎮 已連接 ${st.label} — 左搖桿駕駛／移動、右搖桿轉視角、RT 油門 LT 煞車、A 互動、Y 切視角` +
          (dMode ? '（目前是 D 模式，建議把背後開關切到 X，扳機才有類比）' : ''),
        5200
      );
      hardwareGamepad.rumble(0.35, 0.2, 140);
    } else {
      hud.showToast('🎮 搖桿／手把已斷線 — 可用鍵盤滑鼠或觸控繼續', 3200);
    }
  };
  window.addEventListener('gamepadconnected', () => { gpPolledAt = 0; });
  window.addEventListener('gamepaddisconnected', () => { gpPolledAt = 0; });

  const GEAR_CYCLE: GearType[] = ['none', 'tent', 'lantern', 'chair', 'table_set', 'cooking', 'coffee', 'campfire', 'guitar'];
  const handleGamepadButton = (btn: GamepadButtonName): void => {
    audio.unlock();
    if (hud.isPauseMenuOpen()) {
      if (btn === 'start' || btn === 'b' || btn === 'a') resumeGame();
      return;
    }
    if (postcardUI.isOpen()) {
      if (btn === 'b' || btn === 'start' || btn === 'a') closePostcard();
      return;
    }
    if (hud.isHelpModalOpen()) {
      if (btn === 'b' || btn === 'start' || btn === 'y') hud.closeHelpModal();
      return;
    }
    if (lightPanel.isOpen()) {
      if (btn === 'b' || btn === 'start') closeLightPanel();
      return;
    }
    if (albumUI.isOpen()) {
      if (btn === 'b' || btn === 'start') closeAlbum();
      return;
    }
    if (carplayUI.isOpen()) {
      if (btn === 'b' || btn === 'back' || btn === 'start') {
        carplayUI.close();
        audio.playSwitchClick();
      }
      return;
    }
    if (state.screen === 'title') {
      if (btn === 'a' || btn === 'start') startGame();
      return;
    }
    if (state.screen !== 'playing' || paused) return;
    const placing = state.mode === 'walking' &&
      (Boolean(camping.selectedItem) || (state.selectedGear !== 'none' && state.selectedGear !== 'guitar'));
    switch (btn) {
      case 'a':
        if ((state.mode === 'walking' || state.mode === 'sitting') && state.selectedGear === 'guitar') strumGuitar();
        else handleInteract();
        break;
      case 'x':
        handleSecondaryF();
        break;
      case 'y':
        if (state.mode === 'drone') toggleDroneView();
        else if (panoPreviewOpen) togglePanoView();
        else if (['driving', 'biking', 'passenger', 'walking', 'sitting', 'cabin', 'tent'].includes(state.mode)) {
          state.cameraView = state.cameraView === 'first' ? 'third' : 'first';
          hud.showToast(state.cameraView === 'third' ? '📷 第三人稱視角' : '📷 第一人稱視角', 1400);
        }
        break;
      case 'b':
        // 駕駛／騎車時 B 是手煞車（按住），不觸發離開動作
        if (state.mode === 'driving' || state.mode === 'biking') break;
        if (overlookMode) exitOverlook();
        else if (camping.isMovingItem) cancelMoveSelectedItem();
        else if (camping.selectedItem) deselectCampItem();
        else if (state.mode === 'cabin') exitCabin();
        else if (state.mode === 'passenger') exitPassenger();
        else if (state.mode === 'tent') exitTent();
        else if (state.mode === 'drone') exitDroneMode(true);
        else if (panoPreviewOpen) closePanoPreview();
        else if (state.selectedGear !== 'none') selectGear('none');
        break;
      case 'lb':
      case 'rb': {
        const dir = btn === 'lb' ? -1 : 1;
        if (state.mode === 'driving') pressSignal(dir < 0 ? 'left' : 'right');
        else if (placing) rotatePlacementOrSelected(dir * 30);
        else if (state.mode === 'walking' && state.selectedGear === 'tent') cycleTentStyle();
        break;
      }
      case 'back':
        if (state.mode === 'driving' || state.mode === 'passenger') openCarPlay('autopilot');
        else hud.openHelpModal();
        break;
      case 'start':
      case 'home':
        openPauseMenu();
        break;
      case 'r3':
        if (state.mode === 'driving') toggleHeadlights();
        break;
      case 'dup':
      case 'ddown': {
        const ti = touchControls.input;
        const cur = state.mode === 'driving' ? ti.drivePowerLimit
          : state.mode === 'biking' ? ti.powerLimit : ti.walkPowerLimit;
        const next = THREE.MathUtils.clamp(cur + (btn === 'dup' ? 0.1 : -0.1), 0.2, 1);
        if (state.mode === 'driving') ti.drivePowerLimit = next;
        else if (state.mode === 'biking') ti.powerLimit = next;
        else ti.walkPowerLimit = next;
        hud.showToast(`🎮 馬力上限 ${Math.round(next * 100)}%`, 1400);
        break;
      }
      case 'dleft':
      case 'dright': {
        if (state.mode === 'driving') {
          pressSignal(btn === 'dleft' ? 'left' : 'right');
        } else if (state.mode === 'walking' || state.mode === 'sitting') {
          const idx = Math.max(0, GEAR_CYCLE.indexOf(state.selectedGear));
          const next = GEAR_CYCLE[(idx + (btn === 'dright' ? 1 : GEAR_CYCLE.length - 1)) % GEAR_CYCLE.length];
          selectGear(next);
        }
        break;
      }
      default:
        break;
    }
  };

  const pollHardwareGamepad = (): HardwareGamepadState => {
    const now = performance.now();
    // animate 與 stepSimulation 同一幀只輪詢一次，按鈕邊緣不重複觸發
    if (now - gpPolledAt < 8) return gpState;
    gpPolledAt = now;
    gpState = hardwareGamepad.poll();
    for (const btn of gpState.pressed) handleGamepadButton(btn);
    return gpState;
  };

  // --- SIMULATION STEP ---

  // --- 男女主角每幀擺放（2026-12-15 Mo：第三人稱所有場景都要有人）---
  let heroPrevX = 0;
  let heroPrevZ = 0;
  let companionX = 0;
  let companionZ = 0;
  let companionYaw = 0;
  let companionInit = false;
  let companionStuckTime = 0;
  let companionStuckSide = 1;
  const vanLocalToWorld = (x: number, y: number, z: number): THREE.Vector3 => {
    van.root.updateMatrixWorld(true);
    return new THREE.Vector3(x, y, z).applyMatrix4(van.root.matrixWorld);
  };
  const placeInVanSeat = (fig: HeroFigure, seatX: number, pose: HeroPose, dt: number): void => {
    const pos = vanLocalToWorld(seatX, 0.78, -0.7);
    fig.placeAt(pos.x, pos.y, pos.z, van.yaw);
    fig.update(dt, pose, 0, van.steerAngle);
  };
  const updateHeroes = (dt: number): void => {
    const third = state.cameraView === 'third';
    if (state.screen === 'title') {
      const a = vanLocalToWorld(1.7, 0, -0.7);
      const b = vanLocalToWorld(2.45, 0, 0.35);
      hero.placeAt(a.x, van.y, a.z, van.yaw + 2.75);
      hero.update(dt, 'wave');
      companion.placeAt(b.x, van.y, b.z, van.yaw + 2.95);
      companion.update(dt, 'stand');
      return;
    }
    if (state.mode === 'driving') {
      if (third) placeInVanSeat(hero, -0.44, 'drive', dt); else hero.hide();
      placeInVanSeat(companion, 0.44, 'passenger', dt);
      companionInit = false;
      return;
    }
    if (state.mode === 'passenger') {
      placeInVanSeat(companion, -0.44, 'drive', dt);
      if (third) placeInVanSeat(hero, 0.44, 'passenger', dt); else hero.hide();
      companionInit = false;
      return;
    }
    if (state.mode === 'biking') {
      hero.hide(); // 騎士就是主角（bike 依性別換模型）
      placeInVanSeat(companion, 0.44, 'passenger', dt);
      companionInit = false;
      return;
    }
    if (state.mode === 'cabin') {
      if (cabin.lyingOnBunk) {
        if (third) {
          // 腳在車尾端、頭朝車頭（Mo 換方向躺，頭不伸出床外）
          const pos = vanLocalToWorld(-0.51, 1.02, 2.02);
          hero.placeLying(pos.x, pos.y, pos.z, van.yaw);
          hero.update(dt, 'lie');
        } else hero.hide();
        const cpos = vanLocalToWorld(-0.42, 0.92, -0.10); // 躺床視角：夥伴坐加長長椅前端，不擋床邊畫面
        companion.placeAt(cpos.x, cpos.y, cpos.z, van.yaw - Math.PI / 2);
        companion.update(dt, 'sit');
        companionInit = false;
        return;
      }
      // 第三人稱車廂看得到主角本人（Mo 視角切換常無作用的修復）：
      // 站立／走動站姿、坐餐桌坐姿；第一人稱隱藏不擋畫面。
      if (third) {
        if (cabin.seatedAtDinette) {
          const pos = vanLocalToWorld(-0.42, 0.92, -0.10);
          hero.placeAt(pos.x, pos.y, pos.z, van.yaw - Math.PI / 2);
          hero.update(dt, 'sit');
        } else {
          const pos = vanLocalToWorld(cabin.localX, 0.52, cabin.localZ);
          hero.placeAt(pos.x, pos.y, pos.z, van.yaw + cabin.localYaw);
          hero.update(dt, 'stand');
        }
      } else hero.hide();
      // 操作電視／電源面板時夥伴坐餐桌旁，不站在螢幕正前方擋畫面（Mo 2026-12-24）。
      if (cabin.seatedAtDinette || lightPanel.isOpen() || cabinTv.isOpen() || carplayUI.isEntertainmentOpen()) {
        // 餐桌坐姿：夥伴坐主角旁邊同一張加長長椅（z=0.34 在椅面
        // 內、離床尾梯子 z=1.86 很遠），一起面朝餐桌（+X）
        const pos = vanLocalToWorld(-0.42, 0.92, 0.34);
        companion.placeAt(pos.x, pos.y, pos.z, van.yaw - Math.PI / 2);
        companion.update(dt, 'sit');
      } else {
        const pos = vanLocalToWorld(0.16, 0.32, 1.02); // 站走道中段，不擋床尾梯子與電視
        companion.placeAt(pos.x, pos.y, pos.z, van.yaw + Math.PI);
        companion.update(dt, 'stand');
      }
      companionInit = false;
      return;
    }
    if (state.mode === 'tent') {
      if (third && currentTent) {
        const pw = currentTent.interior.playerWorld();
        // 充氣椅椅面僅0.26m：低椅坐姿原點抬0.16，臀貼椅面、腳不埋地板
        hero.placeAt(pw.x, pw.y + (currentTent.interior.seated ? 0.16 : 0), pw.z, pw.yaw);
        hero.update(dt, currentTent.interior.seated ? 'sitLow' : 'stand');
      } else hero.hide();
      companion.hide();
      companionInit = false;
      return;
    }
    if (state.mode === 'drone') {
      hero.placeAt(camping.x, camping.y, camping.z, camping.yaw);
      hero.update(dt, 'remote');
      const rx = Math.cos(camping.yaw);
      const rz = -Math.sin(camping.yaw);
      // 夥伴站位先找空位，不插進桌椅／樹木／車身（全域碰撞）
      const spot = findFreeSpot(camping.x + rx * 0.95, camping.z + rz * 0.95, 0.4,
        [...allObstacles, vanObstacle(van.x, van.z, van.yaw)], 2.4, camping.y);
      companion.placeAt(spot.x, getSurfaceHeight(spot.x, spot.z, camping.y), spot.z, camping.yaw);
      companion.update(dt, 'stand');
      companionInit = false;
      return;
    }
    // walking / sitting
    camping.setGuitarVisible(state.selectedGear === 'guitar' && !third);
    // 主角保險：任何進場／切換殘留讓人站在牆或家具裡，立刻移到最近
    // 空位（沙發坐姿、咖啡吧台、椅子坐姿是刻意貼著家具，跳過）。
    if (state.mode === 'walking' && journey.stage !== 'sofa') {
      const obs = [...allObstacles, vanObstacle(van.x, van.z, van.yaw)];
      if (isBlocked(camping.x, camping.z, 0.36, obs, camping.y)) {
        const spot = findFreeSpot(camping.x, camping.z, 0.36, obs, 2.4, camping.y);
        camping.x = spot.x;
        camping.z = spot.z;
      }
    }
    const speed = dt > 0 ? Math.hypot(camping.x - heroPrevX, camping.z - heroPrevZ) / dt : 0;
    heroPrevX = camping.x;
    heroPrevZ = camping.z;
    const action = heroActionPose && elapsed < heroActionUntil ? heroActionPose : null;
    const cafe = HIGHWAY_STORES.find((st) => st.kind === 'cafe')!;
    const cafeSitX = HIGHWAY_X + cafe.side * CAFE_STOOL_U;
    const atCafeBar = Math.hypot(camping.x - cafeSitX, camping.z - cafe.z) < 1.3 && !camping.isMoving;
    let heroPose: HeroPose = 'stand';
    let heroY = camping.y;
    if (panoPreviewOpen) {
      heroPose = 'pano';
    } else if (journey.stage === 'sofa') {
      heroPose = 'sit';
      // 臀貼座墊頂（地板+0.58，pose hip +0.1）：不陷進沙發被包住
      heroY = camping.y + 0.48;
    } else if (state.mode === 'sitting' && camping.seatedChair) {
      heroPose = 'sit';
      heroY = camping.seatedChair.y + 0.45;
    } else if (atCafeBar || action === 'coffee') {
      heroPose = 'coffee';
      heroY = camping.y + 0.76; // 臀高對齊高腳椅面 0.865（pose hip +0.1），不陷坐
    } else if (action) {
      heroPose = action;
    } else if (state.selectedGear === 'guitar') {
      heroPose = 'guitar';
    } else if (camping.isMoving) {
      heroPose = speed > 3.6 ? 'run' : 'walk';
    }
    // 咖啡吧台：主角對齊最近高腳椅坐正（不懸空、不插吧台），
    // 夥伴坐相鄰一張高腳椅（椅距 2.4m，與建模一致）
    let heroX = camping.x;
    let heroZ = camping.z;
    if (journey.stage === 'sofa') {
      // 兩人各坐一張座墊中心（±0.88），不擠在兩墊接縫被抱枕包住
      heroX = SOFA_POS.x - 0.88;
      heroZ = 3.3; // 臀在座墊前段、膝蓋越過座墊前緣(3.08)、小腿垂在沙發外不穿正面
    }
    let cafeCompanionZ: number | null = null;
    if (atCafeBar || action === 'coffee') {
      const stoolZs = [-4.8, -2.4, 0, 2.4, 4.8].map((o) => cafe.z + o);
      const nearest = stoolZs.reduce((a, b) => Math.abs(b - camping.z) < Math.abs(a - camping.z) ? b : a);
      heroX = cafeSitX;
      heroZ = nearest;
      const idx = stoolZs.indexOf(nearest);
      cafeCompanionZ = stoolZs[idx < stoolZs.length - 1 ? idx + 1 : idx - 1];
    }
    if (third || panoPreviewOpen || overlookMode) {
      if (panoPreviewOpen && panoView === 'first') hero.hide();
      else {
        // 吧台坐姿固定面朝機器人，拖曳轉鏡頭時人不跟著旋轉掃櫃
        const heroYaw = cafeCompanionZ !== null ? (cafe.side < 0 ? Math.PI / 2 : -Math.PI / 2) : journey.stage === 'sofa' ? SOFA_POS.yaw : camping.yaw; // 沙發坐姿固定面朝電視，拖曳環顧不轉身掃過沙發（Mo 2026-12-25）
        hero.placeAt(heroX, heroY, heroZ, heroYaw);
        hero.update(dt, heroPose, speed);
      }
    } else {
      hero.hide();
    }
    // 夥伴跟隨：站在主角右側一起走／一起逛商店喝咖啡，第一人稱也看得到人。
    // 全域碰撞（2026-12-15 Mo：人物不要和物體交叉）：跟隨目標先選
    // 無障礙的一側、移動走子步進碰撞沿牆滑開、卡住自動繞行，
    // 永遠不穿桌椅牆壁貨架車輛樹木建築。
    if (journey.stage === 'sofa') {
      companion.placeAt(SOFA_POS.x + 0.88, camping.y + 0.48, 3.3, SOFA_POS.yaw);
      companion.update(dt, 'sit');
      companionInit = false;
    } else if (cafeCompanionZ !== null) {
      companion.placeAt(cafeSitX, camping.y + 0.76, cafeCompanionZ, cafe.side < 0 ? Math.PI / 2 : -Math.PI / 2);
      companion.update(dt, 'coffee');
      companionInit = false;
    } else {
      const personR = PERSON_RADIUS;
      // 單車在地面（牽行／停放）也是夥伴的障礙：舊版夥伴右後跟隨位
      // 正好壓在牽行單車上，跨在輪胎上與騎士複本重疊變三個人
      // （2026-12-26 Mo 第一幕車庫截圖）。
      const bikeOnGround = bike.present && (bike.state === 'walking' || bike.state === 'parked');
      const compObs = [...allObstacles, vanObstacle(van.x, van.z, van.yaw),
        { x: camping.x, z: camping.z, radius: 0.36, label: '主角' },
        ...(bikeOnGround ? [{ x: bike.x, z: bike.z, radius: 0.62, label: '單車' }] : [])];
      const rx = Math.cos(camping.yaw);
      const rz = -Math.sin(camping.yaw);
      const fx = -Math.sin(camping.yaw);
      const fz = -Math.cos(camping.yaw);
      // 候選站位：右後（預設）→ 左後 → 右 → 左 → 正後，選第一個
      // 本身無障礙、且從夥伴目前位置走過去不被擋的。
      // 牽車時單車在主角右側，夥伴改優先走左側，兩人一車不重疊。
      const sideOrder: [number, number][] = bike.state === 'walking'
        ? [[-0.95, -0.25], [-1.05, 0.15], [0, -1.25], [0.95, -0.25], [1.05, 0.15]]
        : [[0.95, -0.25], [-0.95, -0.25], [1.05, 0.15], [-1.05, 0.15], [0, -1.1]];
      const candidates: [number, number][] = sideOrder
        .map(([r, f]) => [camping.x + rx * r + fx * f, camping.z + rz * r + fz * f] as [number, number]);
      let tx = candidates[0][0];
      let tz = candidates[0][1];
      for (const [cx2, cz2] of candidates) {
        if (isBlocked(cx2, cz2, personR, compObs, camping.y)) continue;
        tx = cx2; tz = cz2;
        if (!companionInit || !segmentBlocked(companionX, companionZ, cx2, cz2, personR, compObs, camping.y)) break;
      }
      if (isBlocked(tx, tz, personR, compObs, camping.y)) {
        const spot = findFreeSpot(tx, tz, personR, compObs, 2.4, camping.y);
        tx = spot.x; tz = spot.z;
      }
      if (!companionInit || Math.hypot(tx - companionX, tz - companionZ) > 7) {
        // 傳送／場景切換：直接落在空位，不落在家具裡
        const spot = findFreeSpot(tx, tz, personR, compObs, 2.4, camping.y);
        companionX = spot.x; companionZ = spot.z; companionYaw = camping.yaw; companionInit = true;
      }
      const dx = tx - companionX;
      const dz = tz - companionZ;
      const dist = Math.hypot(dx, dz);
      let cPose: HeroPose = action === 'shop' ? 'shop' : 'stand';
      let cSpeed = 0;
      if (dist > 0.12) {
        cSpeed = Math.min(5.2, dist * 2.4);
        const step = Math.min(dist, cSpeed * dt);
        let mvx = (dx / dist) * step;
        let mvz = (dz / dist) * step;
        // 前方被擋（桌角／貨架端）：先側移繞行再前進，不硬穿
        if (segmentBlocked(companionX, companionZ, tx, tz, personR, compObs, camping.y)) {
          const px = -dz / dist;
          const pz = dx / dist;
          const side = companionStuckSide;
          mvx += px * side * step * 0.9;
          mvz += pz * side * step * 0.9;
        }
        const res = moveWithCollision(companionX, companionZ, mvx, mvz, personR, compObs, camping.y);
        companionX = res.x;
        companionZ = res.z;
        // 卡住偵測：想走卻走不動就換繞行方向
        if (res.moved < step * 0.3 && dist > 0.5) {
          companionStuckTime += dt;
          if (companionStuckTime > 0.6) {
            companionStuckSide *= -1;
            companionStuckTime = 0;
          }
        } else {
          companionStuckTime = 0;
        }
        companionYaw = Math.atan2(-dx, -dz);
        cPose = cSpeed > 3.6 ? 'run' : 'walk';
      } else {
        companionYaw = camping.yaw;
        companionStuckTime = 0;
      }
      // 最後保險：任何情況都不站在障礙裡（被推擠／場景切換殘留）
      if (isBlocked(companionX, companionZ, personR, compObs, camping.y)) {
        const spot = findFreeSpot(companionX, companionZ, personR, compObs, 2.4, camping.y);
        companionX = spot.x;
        companionZ = spot.z;
      }
      companion.placeAt(companionX, getSurfaceHeight(companionX, companionZ, camping.y), companionZ, companionYaw);
      companion.update(dt, cPose, cSpeed);
    }
    // 步行／坐下第三人稱鏡頭：拉到主角身後，看得到人物走路跑步互動
    if (third && !panoPreviewOpen && !overlookMode && journey.stage === 'sofa') {
      // 沙發第三人稱（2026-12-18 Mo：兩人被沙發包住）：鏡頭拉到
      // 沙發後上方俯看兩人坐姿，不被沙發背擋、不塞進靠墊裡；
      // 拖曳仍可環繞／升降。
      const cx = SOFA_POS.x + Math.sin(camping.yaw) * 1.75;
      const cz = Math.min(5.05, 3.45 + Math.cos(camping.yaw) * 1.75);
      const cy = camping.y + 2.35 + camping.pitch * 0.8;
      camera.position.set(cx, cy, cz);
      camera.lookAt(SOFA_POS.x, camping.y + 0.72, 3.3);
    } else if (third && !panoPreviewOpen && !overlookMode) {
      const indoor = journey.isActive();
      // 鏡頭不穿牆：身後有牆／家具就拉近距離，人物不被牆吞掉
      let dist = indoor ? 3.1 : 4.3;
      const camObs = [...allObstacles, vanObstacle(van.x, van.z, van.yaw)];
      // 線段檢查：鏡頭落點在牆外但中間穿牆也要拉近（車庫後牆／沙發背）
      while (dist > 0.85 && segmentBlocked(
        camping.x, camping.z,
        camping.x + Math.sin(camping.yaw) * dist,
        camping.z + Math.cos(camping.yaw) * dist, 0.24, camObs, camping.y)) {
        dist -= 0.3;
      }
      const cx = camping.x + Math.sin(camping.yaw) * dist;
      const cz = camping.z + Math.cos(camping.yaw) * dist;
      // 上下拖曳（camping.pitch）必須真的移動第三人稱鏡頭高低：
      // 以前 cy 固定，客廳／車庫第三人稱只能左右轉、上下完全沒反應
      // （2026-12-18 Mo 反覆回報）。pitch 正＝手指上滑，鏡頭升高俯看；
      // pitch 負＝手指下滑，鏡頭降低仰看，上下對稱且夾在室內高度內。
      const baseCy = heroY + (indoor ? 1.2 + dist * 0.38 : 2.25);
      let cy = baseCy + camping.pitch * (indoor ? 1.15 : 1.6);
      cy = THREE.MathUtils.clamp(cy, heroY + 0.55, heroY + (indoor ? 3.05 : 4.3));
      const minCy = getSurfaceHeight(cx, cz, camping.y) + 0.55;
      if (cy < minCy) cy = minCy;
      camera.position.set(cx, cy, cz);
      camera.lookAt(camping.x, heroY + (indoor ? 1.0 : 1.3) - camping.pitch * 0.25, camping.z);
    }
  };

  const stepSimulation = (dt: number) => {
    elapsed += dt;
    const gp = pollHardwareGamepad();
    if (bike.state === 'parked') {
      bikeDynObstacle.x = bike.x;
      bikeDynObstacle.z = bike.z;
      bikeDynObstacle.radius = 0.62;
    } else {
      bikeDynObstacle.radius = 0;
      bikeDynObstacle.x = 9999;
      bikeDynObstacle.z = 9999;
    }
    // 車窗變色：自動依日夜（白天 0.72、夜晚 1.0），關閉平滑回復透明
    const tintTarget = windowTintOn ? 0.72 + 0.28 * atmosphere.nightFactor : 0;
    if (Math.abs(van.windowTintLevel - tintTarget) > 0.002) {
      van.setWindowTint(van.windowTintLevel + (tintTarget - van.windowTintLevel) * Math.min(1, dt * 2.2));
    }

    if (state.screen === 'title') {
      // 搖桿主頁：左／右搖桿環繞看車，RT/LT 縮放，A/Start 開始旅程
      if (gp.connected && (Math.abs(gp.lx) > 0 || Math.abs(gp.ly) > 0 || Math.abs(gp.rx) > 0 || Math.abs(gp.ry) > 0)) {
        titleUserMoved = true;
        titleYaw -= (gp.lx + gp.rx) * dt * 1.7;
        titlePitch = THREE.MathUtils.clamp(titlePitch - (gp.ly + gp.ry) * dt * 1.1, -0.5, 0.5);
      }
      if (gp.connected && (gp.rt > 0.05 || gp.lt > 0.05)) {
        setCameraZoom(cameraZoom * (1 + (gp.rt - gp.lt) * dt * 1.4));
      }
      // Live scenic golden-hour camera framing the campervan (showing roof solar panels & rear bike rack!)
      // 沒拖曳時緩慢自動環繞；使用者一拖曳就接手，之後停在拖到的角度，
      // 不再被每幀的自動環繞拉回去（回到主選單時才重設）。
      const sway = titleUserMoved ? 0 : Math.sin(elapsed * 0.18) * 0.16;
      const orbitYaw = sway + titleYaw;
      const cosY = Math.cos(orbitYaw);
      const sinY = Math.sin(orbitYaw);
      // 主頁背景視角（2026-12-15 Mo 澄清：還沒進遊戲前的主頁背景）：
      // 鏡頭在露營車東南側高一點看車頭＋側面，注視點抬高讓整台車
      // 落在標題下方看得清楚，不被樹葉擋、也不被標題字蓋住。
      // 只改主頁背景角度，開始旅程照原流程進客廳，不動其他流程。
      // 主頁環繞半徑內樹木已在 world.ts 淨空，拖曳 360 度也不被樹擋。
      const baseX = 6.2;
      const baseZ = 9.2;
      const offX = baseX * cosY + baseZ * sinY;
      const offZ = -baseX * sinY + baseZ * cosY;
      camera.position.set(van.x + offX, van.y + 3.1 + titlePitch * 2.4, van.z + offZ);
      camera.lookAt(van.x + 3.6, van.y + 2.7, van.z + 3.6);
      focusVec.set(van.x, van.y, van.z);
      atmosphere.update(dt, elapsed, focusVec, false);
      terrain.update(elapsed, atmosphere.sunDir, atmosphere.currentSunColor, atmosphere.currentHorizonColor, atmosphere.nightFactor, atmosphere.rainIntensity, atmosphere.windBoost, atmosphere.fog.color, atmosphere.fog.density);
      mountain.update(dt, elapsed, atmosphere.weather, atmosphere.nightFactor);
      scenery.update(dt, elapsed, atmosphere.sunDir, atmosphere.currentSunColor, atmosphere.currentHorizonColor, atmosphere.nightFactor);
      coastalLife.update(dt, elapsed, {
        vanX: van.x, vanZ: van.z, vanVelZ: -Math.cos(van.yaw) * van.speed, vanYaw: van.yaw,
        personX: state.mode === 'biking' ? bike.x : camping.x,
        personZ: state.mode === 'biking' ? bike.z : camping.z,
        personActive: state.mode === 'walking' || state.mode === 'sitting' || state.mode === 'biking',
      });
    updateVegetationWind(elapsed, atmosphere.windBoost);
      updateVegetationWind(elapsed, atmosphere.windBoost);
      cabin.update(dt, elapsed, atmosphere.solarFactor, atmosphere.weather, atmosphere.nightFactor, false);
      awning.update(dt, elapsed, atmosphere.nightFactor);
      bike.syncWorldCoords();
    world.update(elapsed);
      updateHeroes(dt);
      return;
    }

    // 防呆：如果帳篷模式卻沒有對應的帳篷（例如帳篷剛被收起），直接回到徒步，
    // 避免相機卡在錯誤的位置。
    if (state.mode === 'tent' && !currentTent) {
      state.mode = 'walking';
      state.tentLightOn = false;
    }
    const ti = touchControls.input;
    if (state.mode !== 'drone' && (Math.abs(gp.rx) > 0 || Math.abs(gp.ry) > 0)) {
      handleLookDelta(gp.rx * 1150 * dt, gp.ry * 900 * dt);
    }
    processPendingFrontDoor();
    processPendingSlidingDoor();

    if (state.mode === 'driving') {
      let throttle = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) throttle += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) throttle -= 1;
      if (Math.abs(gp.ly) > 0) throttle = THREE.MathUtils.clamp(throttle - gp.ly, -1, 1);
      // RT 類比油門、LT 類比煞車／倒車、飛行搖桿油門滑桿
      if (gp.rt > 0.03 || gp.lt > 0.03) throttle = THREE.MathUtils.clamp(throttle + gp.rt - gp.lt, -1, 1);
      if (Math.abs(gp.throttleAxis) > 0.12) throttle = THREE.MathUtils.clamp(throttle + gp.throttleAxis, -1, 1);
      if (Math.abs(ti.throttle) > 0) throttle = THREE.MathUtils.clamp(throttle + ti.throttle, -1, 1);

      let steer = 0;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) steer += 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) steer -= 1;
      if (Math.abs(gp.lx) > 0) steer = THREE.MathUtils.clamp(steer - gp.lx, -1, 1);
      if (Math.abs(ti.steer) > 0) steer = THREE.MathUtils.clamp(steer + ti.steer, -1, 1);

      const handbrake = keys.has('Space') || gp.held.has('b') || ti.brake;

      // 自動駕駛覆寫油門／方向（手動輸入會在 autopilotDriveInput 內觸發接管取消）。
      const apInput = autopilotDriveInput({ throttle, steer, handbrake }, dt);
      van.update(
        dt,
        {
          throttle: apInput ? apInput.throttle : throttle,
          steer: apInput ? apInput.steer : steer,
          handbrake: apInput ? apInput.handbrake : handbrake,
          power: apInput ? 1 : ti.drivePowerLimit,
          // 公路狂奔：極速拉高，儀表指針與風聲跟著速度感走
          // 公路＋聯絡小路直線可快，海岸路/山路回正常速限
          speedScale:
            (journey.stage === 'highway' || journey.stage === 'returning') &&
            (van.x > 102 || van.z < -140)
              ? 2.3
              : 1,
        },
        allObstacles,
        atmosphere.nightFactor
      );
      // 第一階段：車庫門開啟、公路護欄引導、抵達營地銜接
      if (journey.stage === 'garage' && (journey.allLoaded() || garageAutoParkExit)) {
        journey.doorOpening = true;
        if (van.z < -8.6) {
          if (garageAutoParkExit && !journey.allLoaded()) journey.exitGarageToParking();
          else journey.startHighway();
          syncBikePresence();
          syncJourneyState();
        }
      }
      if (journey.stage === 'garage') {
        van.x = THREE.MathUtils.clamp(van.x, HIGHWAY_X - 7.6, HIGHWAY_X + 7.6);
        // 清單未裝完：手動不能開出捲門出發；但選家前格自動停車
        // 要能開門出庫停車（garageAutoParkExit），不卡在捲門前。
        const canExitGarage = journey.allLoaded() || garageAutoParkExit;
        const zMin = canExitGarage ? -9.5 : -5.4;
        if (!canExitGarage && van.z < zMin + 0.4 && throttle > 0) {
          if (performance.now() - garageBlockToastAt > 3200) {
            garageBlockToastAt = performance.now();
            hud.showToast(`清單還沒裝完（${journey.loaded.size}/${journey.selected.size}）— 裝完裝備才能開出車庫出發`, 2600);
          }
        }
        van.z = THREE.MathUtils.clamp(van.z, zMin, 6.8);
        if (!canExitGarage && van.z <= zMin + 0.01 && van.speed > 0) van.speed = 0;
        van.root.position.set(van.x, van.y, van.z);
      } else if (journey.stage === 'highway' || journey.stage === 'returning' ||
                 journey.stage === 'arrived' || journey.stage === 'none') {
        // 公路 → 聯絡小路 → 海岸路全程連續開（2026-12-14 Mo：正式小路
        // 走進營地，不淡入轉場）。stage 依車所在路段切換：
        // highway 開到目的地營地才 arrived；arrived 開進小路切 returning；
        // returning 開回海岸路切回 arrived。
        const connNow = getConnectorProgress(van.x, van.z);
        const onConnectorNow = connNow.dist < 9 && connNow.arc > 36 && van.x < 198;
        const coastalNow = van.x < 112 && van.z > -58 && van.z < 30;
        if (journey.stage === 'highway') {
          if (van.x > 190) clampHighwayVan();
          if (van.x > 190 && van.z < -425 && van.z > -535 && !van.headlightsOn) {
            setHeadlightsOn(true);
            hud.showToast('💡 進隧道，自動開啟大燈', 2200);
          }
          if (onConnectorNow && connectorMilestone !== 'connector') {
            connectorMilestone = 'connector';
            hud.showToast(`🛣 進入營地聯絡小路 — 沿小路北上匯入海岸路，距${destinationDef(journey.destination).shortName}約 ${(journey.distanceKm(van.x, van.z)).toFixed(1)} km，彎道慢行靠右`, 4200);
          } else if (coastalNow && van.x < 100 && connectorMilestone === 'connector') {
            connectorMilestone = 'coastal';
            hud.showToast(
              destinationDef(journey.destination).site === 'mountain'
                ? '🌊 已匯入原海岸路 — 沿海岸路西行到山路口，再上環山公路到山頂營地'
                : '🌊 已匯入原海岸路 — 沿海岸路西行，金黃沙灘停車位就在前面',
              4200
            );
          }
          syncJourneyState();
          const destSite = destinationDef(journey.destination).site;
          if (journey.destination === 'coastal' && inCoastalCamp(van.x, van.z) && van.x > 220) {
            arriveAtCampsite('beach', true);
          } else if (destSite === 'beach' && journey.destination !== 'coastal' && coastalNow && van.x < 36) {
            arriveAtCampsite('beach');
          } else if (
            destSite === 'mountain' &&
            (Math.hypot(van.x - MOUNTAIN_PARK.x, van.z - MOUNTAIN_PARK.z) < 13 ||
              (getMountainRoadDistanceAndT(van.x, van.z).dist < 6 &&
                getMountainRoadDistanceAndT(van.x, van.z).t > 0.93))
          ) {
            arriveAtCampsite('mountain');
          }
        } else if (journey.stage === 'returning') {
          if (coastalNow && van.x < 88) {
            journey.backToCampsite();
            connectorMilestone = '';
            syncJourneyState();
            hud.showToast('🏖 開回海岸路營地一帶了 — 要回家就沿海岸路東行進聯絡小路', 3600);
          } else {
            if (van.x > 190) clampHighwayVan();
            if (van.x > 190 && van.z < -425 && van.z > -535 && !van.headlightsOn) {
              setHeadlightsOn(true);
              hud.showToast('💡 進隧道，自動開啟大燈', 2200);
            }
            if (onConnectorNow && connectorMilestone !== 'return-connector') {
              connectorMilestone = 'return-connector';
              hud.showToast('🏠 沿聯絡小路回海岸公路 — 經過機器人咖啡、7-Eleven、全家，回車庫停好', 4200);
            }
            syncJourneyState();
            if (Math.hypot(van.x - GARAGE_VAN.x, van.z - GARAGE_VAN.z) < 4 && van.z > -8 && Math.abs(van.speed) < 1.4 && autopilot.status === 'off') {
              arriveHomeAtGarage();
            }
          }
        } else if (onConnectorNow && connNow.arc < CONNECTOR_LENGTH - 18 && van.x > 96) {
          // 手動/自動開進聯絡小路：自動切回程階段（不轉場、不停車）
          journey.startReturning();
          connectorMilestone = 'return-connector';
          syncJourneyState();
          hud.showToast('🏠 進入聯絡小路回程 — 沿小路上海岸公路，經過機器人咖啡、7-Eleven、全家回家', 4600);
        }
      }
      // Auto-retract side awning if player drives away
      if (awning.extended && Math.abs(van.speed) > 0.65) {
        awning.setExtended(false);
        state.awningExtended = false;
        audio.playAwningSound(false);
        hud.showToast('露營車行駛中，車邊帳已自動收起', 2000);
      }
      if (performance.now() - lastLookInputAt > 2500 && Math.abs(van.speed) > 1.2) {
        van.recenterLook(dt);
      }
      van.applyCamera(camera, state.cameraView, dt);

      vanPosVec.set(van.x, van.y, van.z);
      bike.update(dt, { throttle: 0, steer: 0, brake: true }, allObstacles, vanPosVec, van.yaw);

      state.speedKmh = van.getSpeedKmh();
      state.player.x = van.x;
      state.player.y = van.y;
      state.player.z = van.z;
      state.player.yaw = van.yaw;
      focusVec.set(van.x, van.y, van.z);

      if (!state.tasks.beach && getSurfaceType(van.x, van.z) === 'sand') {
        state.tasks.beach = true;
        state.score += 50;
        hud.showToast('抵達金黃海岸沙灘！下車展開車邊帳、搭帳篷與享受海岸露營', 3000);
      }

      // Driving up / down the winding mountain road updates the current site.
      // Phase 2: this drive is the only way between campsites.
      const mRoadNow = getMountainRoadDistanceAndT(van.x, van.z);
      const mProg = getMountainRoadProgress(van.x, van.z);
      // 山頂營地／停車場在下層螺旋車道上方：平面距離近但高度差
      // 5m，軟護欄拉力不可把上層車輛往下層路面吸（邊格卡死主因）。
      // 整個橋面（含入口西側單格 x≈-50）都豁免；舊範圍漏掉單格，
      // 軟護欄把車吸向北側山路並殺速度，單格永遠停不進去。
      const inSummitLot = van.y > 23.5 && van.x >= -64 && van.x <= -26 && van.z >= -79 && van.z <= -49;
      if (!journey.isActive() && !inSummitLot && mProg.arc > 3 && mProg.arc < MOUNTAIN_ROAD_LENGTH - 3) {
        // Soft guardrail shoulder: drifting past the guard posts slows the
        // van and eases it back toward the road instead of dropping off
        // the mountainside. Only on the mountain road, nowhere else.
        if (mProg.dist > 5.4 && mProg.dist < 10) {
          van.speed *= Math.max(0, 1 - 1.6 * dt);
          if (mProg.dist > 7.2) {
            const pull = (mProg.dist - 7.2) * 0.55;
            van.x += ((mProg.px - van.x) / mProg.dist) * pull;
            van.z += ((mProg.pz - van.z) / mProg.dist) * pull;
            van.root.position.set(van.x, van.y, van.z);
          }
          if (performance.now() - guardrailToastAt > 6000) {
            guardrailToastAt = performance.now();
            hud.showToast('⚠ 靠近山路護欄了 — 放慢速度，回到右側車道', 2400);
          }
        }
        // Milestone guidance along the road (once per zone per trip).
        const frac = mProg.arc / MOUNTAIN_ROAD_LENGTH;
        const zone = state.site === 'beach'
          ? frac < 0.12 ? 'up-start' : frac < 0.55 ? 'up-mid' : frac < 0.88 ? 'up-near' : 'up-top'
          : frac > 0.88 ? 'down-start' : frac > 0.45 ? 'down-mid' : frac > 0.12 ? 'down-near' : 'down-end';
        if (mProg.dist < 6 && zone !== roadMilestone) {
          roadMilestone = zone;
          const nav = navRoute();
          const msgs: Record<string, string> = {
            'up-start': `⛰ 進入山路 — 沿雙線道山路靠右慢慢開，山頂露營場沿路約 ${Math.round(nav.distanceM)} 公尺`,
            'up-mid': `⛰ 山路過半 — 彎道放慢，山頂露營場沿路剩餘約 ${Math.round(nav.distanceM)} 公尺`,
            'up-near': `⛰ 快到山頂了 — 前方就是山頂露營場停車區，剩餘約 ${Math.round(nav.distanceM)} 公尺`,
            'up-top': '⛰ 山頂露營場就在前面 — 找平坦處停車下車',
            'down-start': `🏖 開始下山 — 沿山路慢慢開，金黃海岸沙灘沿路約 ${Math.round(nav.distanceM)} 公尺`,
            'down-mid': `🏖 下山過半 — 彎道放慢，金黃海岸沙灘沿路剩餘約 ${Math.round(nav.distanceM)} 公尺`,
            'down-near': `🏖 快回到海岸了 — 金黃海岸沙灘沿路剩餘約 ${Math.round(nav.distanceM)} 公尺`,
            'down-end': '🏖 山路出口在前面 — 回到海岸公路往沙灘營地',
          };
          if (msgs[zone]) hud.showToast(msgs[zone], 3200);
        }
      } else if (mProg.dist >= 9) {
        roadMilestone = '';
      }
      if (state.site === 'beach' && mRoadNow.dist < 5 && mRoadNow.t > 0.9) {
        state.site = 'mountain';
        state.score += 50;
        roadMilestone = '';
        hud.showToast('⛰ 抵達山頂露營場！找平坦處停車下車，觀景台在營地南邊，盥洗間、取水龍頭與電源樁都在營地裡', 4200);
      } else if (state.site === 'mountain' && mRoadNow.dist < 5 && mRoadNow.t < 0.08) {
        state.site = 'beach';
        roadMilestone = '';
        hud.showToast('🏖 沿山路回到海岸了 — 金黃海岸沙灘營地就在前面，停好車下車展開車邊帳', 3600);
      }
      // 抵達引導箭頭：開車且接近目的地營地（導航剩餘 <70m）才顯示，
      // 停進停車位後消失；夜間也看得見（自發光）。
      {
        const navNow = navRoute();
        const park = state.site === 'beach' ? MOUNTAIN_PARK : BEACH_PARK;
        const parkDist = Math.hypot(van.x - park.x, van.z - park.z);
        // 回到目前營地附近也引導進停車位（site 已翻回海邊時目的地變山頂，
        // 但玩家正要停進海邊停車位，箭頭不能消失）。
        const homePark = state.site === 'beach' ? BEACH_PARK : MOUNTAIN_PARK;
        const homeDist = Math.hypot(van.x - homePark.x, van.z - homePark.z);
        const guideTarget =
          !journey.isActive() && navNow.distanceM < 70 && parkDist > 4.5
            ? park
            : !journey.isActive() && homeDist < 32 && homeDist > 4.5
              ? homePark
              : null;
        phase2Scenery.updateGuide(elapsed, guideTarget);
        // 夜間在山路上自動開車燈照路（只開不關，尊重玩家手動關閉後
        // 下次進山路再開；用旗標避免每幀重複觸發）。
        if (navNow.onMountainRoad && atmosphere.nightFactor > 0.4 && !van.headlightsOn && !mountainNightLightDone) {
          mountainNightLightDone = true;
          setHeadlightsOn(true);
          hud.showToast('💡 夜間山路 — 車燈已自動打開照路，護欄柱反光引導彎道', 3000);
        }
        if (!navNow.onMountainRoad) mountainNightLightDone = false;
      }
    } else if (state.mode === 'passenger') {
      // 副駕：車停著，人坐副駕看風景，拖曳轉頭；不能開車。
      van.update(dt, { throttle: 0, steer: 0, handbrake: true }, allObstacles, atmosphere.nightFactor);
      vanPosVec.set(van.x, van.y, van.z);
      bike.update(dt, { throttle: 0, steer: 0, brake: true }, allObstacles, vanPosVec, van.yaw);
      van.applyCamera(camera, state.cameraView, dt, 0.44);
      state.speedKmh = 0;
      state.player.x = van.x;
      state.player.y = van.y;
      state.player.z = van.z;
      state.player.yaw = van.yaw;
      focusVec.set(van.x, van.y, van.z);
    } else if (state.mode === 'biking') {
      van.update(dt, { throttle: 0, steer: 0, handbrake: true }, allObstacles, atmosphere.nightFactor);

      let throttle = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) throttle += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) throttle -= 1;
      if (Math.abs(gp.ly) > 0) throttle = THREE.MathUtils.clamp(throttle - gp.ly, -1, 1);
      if (Math.abs(ti.throttle) > 0) throttle = THREE.MathUtils.clamp(throttle + ti.throttle, -1, 1);

      let steer = 0;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) steer += 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) steer -= 1;
      if (Math.abs(gp.lx) > 0) steer = THREE.MathUtils.clamp(steer - gp.lx, -1, 1);
      if (Math.abs(ti.steer) > 0) steer = THREE.MathUtils.clamp(steer + ti.steer, -1, 1);

      if (gp.rt > 0.03 || gp.lt > 0.03) throttle = THREE.MathUtils.clamp(throttle + gp.rt - gp.lt, -1, 1);
      const brake = keys.has('Space') || gp.held.has('b') || gp.lt > 0.55 || ti.brake;

      vanPosVec.set(van.x, van.y, van.z);
      bike.update(dt, { throttle, steer, brake, power: ti.powerLimit }, allObstacles, vanPosVec, van.yaw);
      if (performance.now() - lastLookInputAt > 2500 && Math.abs(bike.speed) > 1.0) {
        bike.recenterLook(dt);
      }
      bike.applyCamera(camera, state.cameraView, dt);

      state.speedKmh = bike.getSpeedKmh();
      state.player.x = bike.x;
      state.player.y = bike.y;
      state.player.z = bike.z;
      state.player.yaw = bike.yaw;
      focusVec.set(bike.x, bike.y, bike.z);

      if (!state.tasks.beach && getSurfaceType(bike.x, bike.z) === 'sand') {
        state.tasks.beach = true;
        state.score += 50;
      }
    } else if (state.mode === 'cabin') {
      van.update(dt, { throttle: 0, steer: 0, handbrake: true }, allObstacles, atmosphere.nightFactor);
      vanPosVec.set(van.x, van.y, van.z);
      bike.update(dt, { throttle: 0, steer: 0, brake: true }, allObstacles, vanPosVec, van.yaw);
      state.speedKmh = 0;

      let forward = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) forward += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) forward -= 1;
      if (Math.abs(gp.ly) > 0) forward = THREE.MathUtils.clamp(forward - gp.ly, -1, 1);
      if (Math.abs(ti.moveY) > 0) forward = THREE.MathUtils.clamp(forward + ti.moveY, -1, 1);

      let right = 0;
      if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1;
      if (Math.abs(gp.lx) > 0) right = THREE.MathUtils.clamp(right + gp.lx, -1, 1);
      if (Math.abs(ti.moveX) > 0) right = THREE.MathUtils.clamp(right + ti.moveX, -1, 1);

      cabin.updateCabinWalk(dt, { forward, right }, camera, state.cameraView === 'third');

      state.player.x = camera.position.x;
      state.player.y = camera.position.y;
      state.player.z = camera.position.z;
      state.player.yaw = van.yaw + cabin.localYaw;
      focusVec.set(van.x, van.y, van.z);
    } else if (state.mode === 'tent' && currentTent) {
      // 帳篷裡第一人稱：帳篷空間小，慢慢走、看四面八方；睡覺中不動。
      van.update(dt, { throttle: 0, steer: 0, handbrake: true }, allObstacles, atmosphere.nightFactor);
      vanPosVec.set(van.x, van.y, van.z);
      bike.update(dt, { throttle: 0, steer: 0, brake: true }, allObstacles, vanPosVec, van.yaw);
      state.speedKmh = 0;

      let forward = 0;
      if (!sleeping) {
        if (keys.has('KeyW') || keys.has('ArrowUp')) forward += 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) forward -= 1;
        if (Math.abs(gp.ly) > 0) forward = THREE.MathUtils.clamp(forward - gp.ly, -1, 1);
        if (Math.abs(ti.moveY) > 0) forward = THREE.MathUtils.clamp(forward + ti.moveY, -1, 1);
      }
      let right = 0;
      if (!sleeping) {
        if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1;
        if (Math.abs(gp.lx) > 0) right = THREE.MathUtils.clamp(right + gp.lx, -1, 1);
        if (Math.abs(ti.moveX) > 0) right = THREE.MathUtils.clamp(right + ti.moveX, -1, 1);
      }

      currentTent.interior.updateTentWalk(dt, { forward, right }, camera, state.cameraView === 'third');
      state.tentLightOn = currentTent.interior.lightOn;
      state.tentPadPlaced = currentTent.interior.padPlaced;
      state.player.x = camera.position.x;
      state.player.y = camera.position.y;
      state.player.z = camera.position.z;
      state.player.yaw = currentTent.interior.localYaw;
      focusVec.set(currentTent.x, currentTent.y, currentTent.z);
    } else if (state.mode === 'drone') {
      // 空拍機飛行：玩家本人站在原地不動，鏡頭就是空拍機雲台看到的即時畫面。
      van.update(dt, { throttle: 0, steer: 0, handbrake: true }, allObstacles, atmosphere.nightFactor);
      vanPosVec.set(van.x, van.y, van.z);
      bike.update(dt, { throttle: 0, steer: 0, brake: true }, allObstacles, vanPosVec, van.yaw);

      // 遙控器搖桿＋鍵盤＋手把：左搖桿升降／轉向，右搖桿前後／左右
      const ri = droneRemote.getInput();
      let dForward = ri.forward;
      let dStrafe = ri.strafe;
      let dAscend = ri.ascend;
      let dYaw = ri.yawRate;
      if (keys.has('KeyW')) dForward += 1;
      if (keys.has('KeyS')) dForward -= 1;
      if (keys.has('KeyA')) dStrafe -= 1;
      if (keys.has('KeyD')) dStrafe += 1;
      if (keys.has('ArrowUp')) dAscend += 1;
      if (keys.has('ArrowDown')) dAscend -= 1;
      if (keys.has('ArrowLeft') || keys.has('KeyQ')) dYaw -= 1;
      if (keys.has('ArrowRight') || keys.has('KeyE')) dYaw += 1;
      if (Math.abs(gp.ly) > 0) dForward = THREE.MathUtils.clamp(dForward - gp.ly, -1, 1);
      if (Math.abs(gp.lx) > 0) dStrafe = THREE.MathUtils.clamp(dStrafe + gp.lx, -1, 1);
      // 手把右搖桿：上下升降、左右轉向；RT 上升 LT 下降
      if (Math.abs(gp.ry) > 0) dAscend = THREE.MathUtils.clamp(dAscend - gp.ry, -1, 1);
      if (Math.abs(gp.rx) > 0) dYaw = THREE.MathUtils.clamp(dYaw + gp.rx, -1, 1);
      if (gp.rt > 0.03 || gp.lt > 0.03) dAscend = THREE.MathUtils.clamp(dAscend + gp.rt - gp.lt, -1, 1);
      dForward = THREE.MathUtils.clamp(dForward, -1, 1);
      dStrafe = THREE.MathUtils.clamp(dStrafe, -1, 1);
      dAscend = THREE.MathUtils.clamp(dAscend, -1, 1);
      dYaw = THREE.MathUtils.clamp(dYaw, -1, 1);

      drone.update(dt, { forward: dForward, strafe: dStrafe, ascend: dAscend, yawRate: dYaw });
      if (droneView === 'third') {
        // 第三人稱：鏡頭拉到玩家身後，同時看得到空拍機和玩家操作遙控器；
        // 飛行操作（搖桿、拍照、降落、遙測）完全不受視角影響。
        drone.applyThirdPersonCamera(
          camera,
          { x: camping.x, y: camping.y, z: camping.z, yaw: camping.yaw },
          droneOrbitYaw,
          droneOrbitPitch,
          dt
        );
      } else {
        drone.applyCamera(camera);
      }
      droneRemote.setTelemetry(drone.getTelemetry());

      state.speedKmh = Math.round(drone.getHorizontalSpeed() * 3.6);
      state.player.x = camping.x;
      state.player.y = camping.y;
      state.player.z = camping.z;
      state.player.yaw = camping.yaw;
      focusVec.set(drone.x, drone.y, drone.z);
    } else {
      // Walking or Sitting
      van.update(dt, { throttle: 0, steer: 0, handbrake: true }, allObstacles, atmosphere.nightFactor);
      vanPosVec.set(van.x, van.y, van.z);
      bike.update(dt, { throttle: 0, steer: 0, brake: true }, allObstacles, vanPosVec, van.yaw);
      state.speedKmh = 0;

      let forward = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) forward += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) forward -= 1;
      if (Math.abs(gp.ly) > 0) forward = THREE.MathUtils.clamp(forward - gp.ly, -1, 1);
      if (Math.abs(ti.moveY) > 0) forward = THREE.MathUtils.clamp(forward + ti.moveY, -1, 1);

      let right = 0;
      if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1;
      if (Math.abs(gp.lx) > 0) right = THREE.MathUtils.clamp(right + gp.lx, -1, 1);
      if (Math.abs(ti.moveX) > 0) right = THREE.MathUtils.clamp(right + ti.moveX, -1, 1);

      const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || ti.sprint || gp.held.has('l3') || gp.lt > 0.3;
      if (journey.stage === 'sofa') {
        // 坐在沙發上：只能轉頭環顧，站起來才走動
        forward = 0;
        right = 0;
      }
      if (overlookMode) {
        forward = 0;
        right = 0;
      }
      if (panoPreviewOpen) {
        // 環景相機即時預覽：玩家站著不動，只拖動看四面八方（拍照位置固定）。
        forward = 0;
        right = 0;
      }
      camping.updateWalk(dt, { forward, right, sprint, power: ti.walkPowerLimit }, allObstacles, vanPosVec, camera, state.mode === 'sitting', van.yaw);
      if (journey.isActive() && state.mode === 'walking') {
        const clamped = journey.clampWalker(camping.x, camping.z);
        camping.x = clamped.x;
        camping.z = clamped.z;
        // 邊界夾取後再解一次碰撞，夾取不把人推進家具／牆裡
        // （坐沙發階段人不移動、位置在沙發上，跳過）
        if (journey.stage !== 'sofa' && isBlocked(camping.x, camping.z, PERSON_RADIUS, allObstacles, camping.y)) {
          const out = resolveObstacles(camping.x, camping.z, PERSON_RADIUS, allObstacles, camping.y);
          camping.x = out.x;
          camping.z = out.z;
        }
        camera.position.x = camping.x;
        camera.position.z = camping.z;
        if (journey.stage === 'sofa') camera.position.y = camping.y + 1.32;
        checkStoreWelcome();
      }
      if (panoPreviewOpen && panoView === 'third') {
        // 環景相機第三人稱：鏡頭拉到玩家身後，看得到他單手舉起自拍棒上的環景相機在拍全景；
        // 拍照還是從玩家（相機）位置拍，視角切換不會拍錯位置。
        const pyaw = camping.yaw + panoOrbitYaw;
        const cx = camping.x + Math.sin(pyaw) * 4.2;
        const cz = camping.z + Math.cos(pyaw) * 4.2;
        let cy = camping.y + 2.35 + panoOrbitPitch * 1.6;
        const minCy = getSurfaceHeight(cx, cz, camping.y) + 0.7;
        if (cy < minCy) cy = minCy;
        camera.position.set(cx, cy, cz);
        camera.lookAt(camping.x, camping.y + 1.5, camping.z);
      }
      if (panoPreviewOpen) {
        panoPreview.setDirection(compassLabel(camping.yaw));
      }
      // 擺放預覽跟著白點準心走：站著不動、拖動畫面就能瞄準落點，不用走路轉身硬喬位置。
      camping.updatePlacementPreview(
        state.selectedGear,
        state.mode === 'walking',
        state.firewood,
        getPlacementAimRay(),
        { x: van.x, z: van.z }
      );
      // 擺放／移動中才把即時狀態同步給 HUD 編輯列；其他時候一律顯示可以放
      const isPlacingOrMoving =
        state.mode === 'walking' &&
        (camping.isMovingItem || (state.selectedGear !== 'none' && state.selectedGear !== 'guitar'));
      state.placementValid = isPlacingOrMoving ? camping.placementValid : true;
      state.placementHint = isPlacingOrMoving ? camping.placementInvalidReason : null;

      // 牽著單車走：單車跟在玩家右側，騎士在車右側牽著車把一起走
      if (state.mode === 'walking' && bike.state === 'walking') {
        bike.followWalker(dt, camping.x, camping.z, camping.yaw, allObstacles);
      }

      // Overlook view mode: deck camera the user can orbit 360° with one finger.
      // Before the user drags, it slowly pans across the valley as before;
      // once the user drags, the auto-pan stops and the drag controls the view.
      if (overlookMode) {
        const eye = mountain.getOverlookEye();
        camera.position.copy(eye);
        const look = mountain.getOverlookLookAt();
        if (!overlookUserMoved) look.x += Math.sin(elapsed * 0.1) * 8;
        overlookDirVec.copy(look).sub(eye).normalize();
        overlookDirVec.applyAxisAngle(UP_VEC, overlookYaw);
        tmpRightVec.crossVectors(overlookDirVec, UP_VEC).normalize();
        overlookDirVec.applyAxisAngle(tmpRightVec, overlookPitch);
        overlookTargetVec.copy(eye).addScaledVector(overlookDirVec, 40);
        camera.lookAt(overlookTargetVec);
      }

      // Update center-reticle hover detection for placed camping items
      if (state.mode === 'walking' && !camping.isMovingItem && state.selectedGear === 'none' && camping.placedItems.length > 0) {
        camera.updateMatrixWorld();
        campRayNdc.set(0, 0);
        campRaycaster.setFromCamera(campRayNdc, camera);
        camping.hoveredItem = camping.hitTestPlacedItem(campRaycaster, 14);
      } else {
        camping.hoveredItem = null;
      }

      const surf = getSurfaceType(camping.x, camping.z);
      audio.updateFootsteps(dt, camping.isMoving, sprint, surf);

      state.player.x = camping.x;
      state.player.y = camping.y;
      state.player.z = camping.z;
      state.player.yaw = camping.yaw;
      focusVec.set(camping.x, camping.y, camping.z);

      if (!state.tasks.beach && surf === 'sand') {
        state.tasks.beach = true;
        state.score += 50;
      }

      // Walking up to the summit (or back down to the beach) updates the current site
      const dCamp = Math.hypot(camping.x - MOUNTAIN_CAMP.x, camping.z - MOUNTAIN_CAMP.z);
      if (dCamp < 17 && state.site !== 'mountain') {
        state.site = 'mountain';
        hud.showToast('⛰ 走上山頂露營場了！', 2600);
      } else if (camping.z > 8 && state.site !== 'beach') {
        state.site = 'beach';
      }
    }

    if (state.mode !== 'walking') {
      camping.hoveredItem = null;
    }
    journey.setFocus(state.player.x, state.player.z);
    journey.setDoorSensor(
      state.mode === 'biking' ? bike.x : camping.x,
      state.mode === 'biking' ? bike.z : camping.z,
      state.mode === 'walking' || state.mode === 'biking');
    // 抵達營地判定不限步行（Mo 2026-12-24：進車廂再到露營地，
    // 設備選單橫條不見）：在車廂／駕駛／副駕／步行只要車已在
    // 海岸營地區或山頂營地區，就切 arrived，底部設備列才會恢復。
    // 以前只認步行下車與駕駛座標，停好先進車廂再出來時階段卡在
    // highway，journey-before-camp 把設備橫條一直藏著。
    const vanAtBeachCamp = (van.x < 112 && van.z > -58 && van.z < 30) ||
      (inCoastalCamp(van.x, van.z) && van.x > 220);
    const vanAtSummitCamp =
      Math.hypot(van.x - MOUNTAIN_PARK.x, van.z - MOUNTAIN_PARK.z) < 22 ||
      Math.hypot(van.x - MOUNTAIN_CAMP.x, van.z - MOUNTAIN_CAMP.z) < 26;
    if ((journey.stage === 'highway' || journey.stage === 'garage') && (vanAtBeachCamp || vanAtSummitCamp)) {
      arriveAtCampsite(vanAtSummitCamp && !vanAtBeachCamp ? 'mountain' : 'beach');
    } else if (journey.stage === 'returning' && ((van.x < 88 && van.z > -58 && van.z < 30) || vanAtSummitCamp)) {
      journey.backToCampsite();
      connectorMilestone = '';
      syncJourneyState();
    }
    camping.updateSelectionVisuals(elapsed, state.selectedGear, state.mode === 'walking');
    syncEditingState();

    // Update environment & effects (automatic 24h day-night cycle + dynamic weather)
    checkHomeParking();
    checkPaidParking(dt);
    journey.setCoastalSensor([
      { x: van.x, z: van.z },
      { x: camping.x, z: camping.z },
      { x: bike.x, z: bike.z },
    ]);
    journey.update(dt);
    journey.setIndoorLighting(atmosphere.nightFactor, atmosphere.rainIntensity);
    atmosphere.update(dt, elapsed, focusVec, true);
    state.timeOfDay = Number(atmosphere.timeOfDay.toFixed(4));
    state.timePreset = atmosphere.getPreset();
    state.timeText = atmosphere.getFormattedTime();
    state.weather = atmosphere.weather;
    state.weatherLabel = atmosphere.getWeatherLabel();

    if (atmosphere.weather !== lastNotifiedWeather) {
      lastNotifiedWeather = atmosphere.weather;
      hud.showToast(`天氣漸漸轉為：${atmosphere.getWeatherIcon()} ${state.weatherLabel}`, 2400);
    }

    // Update cabin solar power, lighting, TV screen, faucet, sliding door, and side awning
    const shouldOpenDoor = slidingDoorOpen;
    cabin.update(dt, elapsed, atmosphere.solarFactor, atmosphere.weather, atmosphere.nightFactor, shouldOpenDoor);
    awning.update(dt, elapsed, atmosphere.nightFactor);
    state.awningExtended = awning.extended;

    state.van.x = van.x;
    state.van.y = van.y;
    state.van.z = van.z;
    state.van.yaw = van.yaw;
    state.bikeState = bike.state;
    state.bike.x = bike.x;
    state.bike.y = bike.y;
    state.bike.z = bike.z;
    state.bike.yaw = bike.yaw;
    state.journeyStage = journey.stage;
    state.journeySelectionOpen = journey.selectionOpen;
    state.journeyOutfitConfirmed = journey.outfitConfirmed;
    // 選角橢圓透明按鈕只在客廳出現（2026-12-15 Mo：主頁不要放選角）
    document.getElementById('hero-select')?.classList.toggle(
      'hud-hidden',
      !((journey.stage === 'sofa' || journey.stage === 'living') &&
        !journey.outfitConfirmed && !journey.outfitOpen && !journey.selectionOpen),
    );
    state.locationName =
      journey.stage === 'sofa' || journey.stage === 'living' || journey.stage === 'returned'
        ? '🏠 溫暖的家・客廳'
        : journey.stage === 'garage'
          ? '🔧 MAZYLAB 車庫'
          : journey.stage === 'returning'
            ? `🏠 ${getConnectorProgress(van.x, van.z).dist < 8 ? '聯絡小路回程' : '海岸公路回程'}・距車庫 ${(journey.homeDistanceM(van.x, van.z) / 1000).toFixed(1)} km`
            : journey.stage === 'highway'
              ? `${getConnectorProgress(van.x, van.z).dist < 8 ? '🛣 營地聯絡小路' : '🌊 海岸公路'}・距${destinationDef(journey.destination).shortName} ${journey.distanceKm(van.x, van.z).toFixed(1)} km`
            : state.mode === 'cabin'
        ? '露營車溫馨車廂內'
        : state.mode === 'tent'
          ? '帳篷裡休憩'
          : getLocationName(state.player.x, state.player.z);

    terrain.update(elapsed, atmosphere.sunDir, atmosphere.currentSunColor, atmosphere.currentHorizonColor, atmosphere.nightFactor, atmosphere.rainIntensity, atmosphere.windBoost, atmosphere.fog.color, atmosphere.fog.density);
    mountain.update(dt, elapsed, atmosphere.weather, atmosphere.nightFactor);
    scenery.update(dt, elapsed, atmosphere.sunDir, atmosphere.currentSunColor, atmosphere.currentHorizonColor, atmosphere.nightFactor);
    coastalLife.update(dt, elapsed, {
        vanX: van.x, vanZ: van.z, vanVelZ: -Math.cos(van.yaw) * van.speed, vanYaw: van.yaw,
        personX: state.mode === 'biking' ? bike.x : camping.x,
        personZ: state.mode === 'biking' ? bike.z : camping.z,
        personActive: state.mode === 'walking' || state.mode === 'sitting' || state.mode === 'biking',
      });
    world.update(elapsed);
    camping.updateEffects(dt, elapsed, atmosphere.nightFactor);

    // Spatial ambient audio (waves, coastal wind, gentle rain, engine, campfire)
    const distToOcean = Math.max(0, getShoreZ(camera.position.x) - camera.position.z);
    const distToFire = camping.getNearestLitFireDistance(camera.position.x, camera.position.z);
    const distToVan = Math.hypot(camera.position.x - van.x, camera.position.z - van.z);
    const isPlayingGuitar =
      (state.mode === 'walking' || state.mode === 'sitting') && state.selectedGear === 'guitar';
    // 背景環境聲場景閘門（2026-12-21 Mo）：客廳／車庫／商店室內、
    // 車廂與帳篷內不播海浪海風背景聲；真正出門到戶外才淡入。
    // 用玩家／車輛所在位置判斷，不用相機，避免第三人稱鏡頭穿牆誤判。
    const audioFocus =
      state.mode === 'driving' || state.mode === 'passenger' || state.mode === 'cabin'
        ? van
        : camping;
    const inHomeInterior = JOURNEY_INDOOR_ZONES.some((zone) =>
      audioFocus.x >= zone.minX && audioFocus.x <= zone.maxX &&
      audioFocus.z >= zone.minZ && audioFocus.z <= zone.maxZ);
    const inStoreInterior = HIGHWAY_STORES.some((store) => {
      if (store.kind !== 'store') return false;
      const off = (camping.x - HIGHWAY_X) * store.side;
      return off > 12.6 && off < 30.4 && Math.abs(camping.z - store.z) < 8.2;
    });
    const ambientSceneTarget =
      journey.stage === 'none' || inHomeInterior || inStoreInterior ||
      state.mode === 'cabin' || state.mode === 'tent'
        ? 0
        : 1;
    // 電視開聲自動讓路（2026-12-22 Mo）：背景音樂不與電視聲重疊。
    audio.setTvAudioAudible(journey.tvAudioAudible);
    audio.updateAmbient(
      dt,
      state.mode === 'driving',
      state.mode === 'driving' ? state.speedKmh : 0,
      distToOcean,
      distToFire,
      isPlayingGuitar || (state.mode === 'cabin' && cabin.power.avPowerOn),
      atmosphere.rainIntensity,
      atmosphere.windBoost,
      state.mode === 'cabin',
      atmosphere.nightFactor,
      isPlayingGuitar,
      ambientSceneTarget,
      engineOn
    );
    audio.updateCabinAndBikeAudio(
      dt,
      cabin.power.avPowerOn,
      cabin.power.faucetOn,
      distToVan,
      state.mode === 'biking',
      state.mode === 'biking' ? state.speedKmh : 0
    );

    // 帳篷營燈開著時慢慢耗電（約 20W 的小燈，跟車內照明同一顆電池）；
    // 電池耗盡就自動關掉，跟車內電器同一個沒電自動關的邏輯。人在帳篷外、
    // 燈還開著時也一樣耗電（燈是真的亮著）。
    for (const t of camping.tents) {
      if (!t.interior.lightOn) continue;
      cabin.power.batteryPercent = Math.max(0, cabin.power.batteryPercent - dt * 0.05);
      if (cabin.power.batteryPercent <= 0.2) {
        t.interior.setLight(false);
        if (currentTent === t) state.tentLightOn = false;
        hud.showToast('電池沒電了，帳篷營燈已自動關閉', 2200);
      }
    }

    // Contextual prompt & iPad touch action buttons calculation
    let promptText: string | null = null;
    // 與 promptText 同步：橫條文字的第一個指令，點橫條就執行這個。
    let promptAction: (() => void) | null = null;
    const touchActions: TouchActionDef[] = [];
    const touchOn = touchControls.isEnabled();
    // 每幀先清空瞄準目標，步行分支再依白點重新算出（離開步行就保持沒有目標）。
    currentAimTarget = null;

    if (journey.isActive() && state.mode === 'walking') {
      const aim = journeyAim();
      if (aim) {
        promptText = aim.label;
        promptAction = () => {
          journeyInteract();
        };
        const labels: Record<string, string> = {
          stand: '🛋 從沙發跳起來',
          restart: '🔄 重新出發',
          'tv:intro': '📺 看麥力寶介紹影片',
          'dest:beach': '🏖 去海邊金黃沙灘',
          'dest:mountain': '⛰ 去山上山頂營地',
          load: '🧳 放上車',
          'door:driver': journey.allLoaded() ? '🚪 開門坐上駕駛座・出發' : '🚪 開門坐上駕駛座',
          'door:passenger': '🚪 開門坐上副駕',
          'door:cabin': '🚪 打開側滑門進車廂',
        };
        if (journey.stage !== 'living' || aim.id === 'tv:intro') touchActions.push({
          id: 'journey_interact',
          label: aim.id.startsWith('take:') ? `🙌 取用${journeyItemDef(aim.id.slice(5))?.label ?? '器材'}放上車` : aim.id.startsWith('buy:') ? `🛒 ${aim.label}` : aim.id.startsWith('shop:') ? '🧾 櫃檯結帳買東西' : aim.id === 'cafe:sit' ? '☕ 坐吧台喝咖啡' : aim.id.startsWith('dest:') ? destinationDef(aim.id.slice(5)).tag : labels[aim.id] ?? '互動',
          variant: 'primary',
          onPress: () => {
            journeyInteract();
          },
        });
      } else if (journey.stage === 'living') {
        promptText = !journey.outfitConfirmed
          ? '先點左邊選擇男女主角，勾選個人服裝與隨身裝備'
          : '選目的地 — 白點指照片、直接點照片，或點按鈕：去海邊還是去山上？';
      }
      // 客廳選目的地：兩顆大按鈕常駐（2026-12-13 Mo iPad 實測白點／按鍵沒反應），
      // 不依賴瞄準，站在客廳任何位置都能點；瞄準到照片時也保留兩顆可改選。
      if (journey.stage === 'living' && journey.outfitConfirmed) {
        for (const d of JOURNEY_DESTINATIONS) {
          touchActions.push({
            id: `dest_btn_${d.id}`,
            label: d.tag,
            variant: aim?.id === `dest:${d.id}` ? 'primary' : 'secondary',
            onPress: () => { chooseDestination(d.id); },
          });
        }
      }
      if ((journey.stage === 'highway' || journey.stage === 'returning') && !aim) {
        promptText = '🏪 停車休息中 — 走進便利商店／機器人咖啡吧台，白點指商品買東西，或指櫃檯開選單；買完回車邊上車';
      } else if (journey.stage === 'garage' && !aim) {
        promptText = journey.selectionOpen
          ? '在車庫勾選要裝上車的露營器材，確認後開始裝車'
          : journey.allLoaded()
            ? '全部裝好了 — 白點指到駕駛門上車出發'
            : `照勾選清單找器材（${journey.loaded.size}/${journey.selected.size}）— 白點指到器材就出現取用指令，點了直接放上車`;
      }
      // 隨時停車騎單車（2026-12-25 Mo：便利商店門口、任何停車地點都要能取下騎，
      // 不是只有營地）：highway/returning 步行分支原本只出旅程指令（購物/車門），
      // 單車情境鍵只在抵達營地後的分支產生，商店門口走到車尾完全沒有取下按鈕。
      // 現在只要本趟有帶單車，靠近車尾架/停放單車就給同一組指令（取下騎乘、
      // 騎乘、牽車、放下、掛回），與營地分支共用同一批動作函式。
      if ((journey.stage === 'garage' || journey.stage === 'highway' || journey.stage === 'returning') && journey.loaded.has('bike')) {
        const distToRearRack = van.distanceToRearRack(camping.x, camping.z);
        const distToBike = bike.distanceTo(camping.x, camping.z);
        if (bike.state === 'racked' && distToRearRack < 4.2) {
          if (!aim?.id.startsWith('door:')) promptText = Math.abs(van.speed) > 0.1
            ? '🔑 露營車停穩熄火後，才能取下單車騎乘'
            : engineOn
              ? '🔑 露營車已停妥 — 點「取下並騎單車」會先熄火再取下'
            : touchOn
              ? '點擊「取下並騎單車」— 隨時停車都能騎，騎回車尾再掛回車架'
              : '按 E / F 取下登山自行車並騎乘 — 隨時停車都能騎';
          if (!aim?.id.startsWith('door:')) promptAction = () => { detachAndMountBike(); };
          touchActions.unshift({
            id: 'detach_bike',
            label: '🚲 取下並騎單車',
            variant: 'primary',
            onPress: () => { detachAndMountBike(); },
          });
        } else if ((bike.state === 'parked' || bike.state === 'walking') && distToBike < 3.2) {
          promptText = bike.state === 'walking'
            ? (touchOn ? '點擊「上車騎乘」或「放下單車」' : '按 E 上車騎乘')
            : (touchOn ? '點擊「騎乘單車」或「牽著車走」' : '按 E 騎乘登山自行車');
          promptAction = () => { detachAndMountBike(); };
          touchActions.unshift(
            {
              id: 'mount_bike',
              label: bike.state === 'walking' ? '🚴 上車騎乘' : '🚴 騎乘單車',
              variant: 'primary',
              onPress: () => { detachAndMountBike(); },
            },
            bike.state === 'walking'
              ? { id: 'park_bike', label: '🅿️ 放下單車', variant: 'secondary' as const, onPress: () => { parkWalkingBike(); } }
              : { id: 'walk_bike', label: '🚶 牽著車走', variant: 'secondary' as const, onPress: () => { startWalkingBike(); } }
          );
        }
        if (
          (bike.state === 'parked' || bike.state === 'walking') &&
          distToRearRack < 4.2 &&
          (van.distanceToRearRack(bike.x, bike.z) < 6.8 || distToBike < 6.5) &&
          !touchActions.some((a) => a.id === 'attach_bike')
        ) {
          touchActions.push({
            id: 'attach_bike',
            label: '🚲 掛回車尾架',
            variant: 'accent',
            onPress: () => { rackBike(); },
          });
        }
      }
    } else if ((journey.stage === 'highway' || journey.stage === 'returning') && state.mode === 'driving') {
      const dashAim = state.cameraView === 'first' ? van.getDashboardAim(camera) : null;
      const parkedStore = journey.storeParkingAt(van.x, van.z);
      const nearStore = van.x > 190 ? journey.nearbyStore(van.z, journey.stage === 'returning') : null;
      promptText = dashAim
        ? dashAim.label
        : autopilot.status === 'paused'
          ? `🛑 自動駕駛已停靠${autopilot.pausedStopName ?? ''} — 下車買東西，或點上方「路線設定」繼續自動駕駛`
          : autopilot.status === 'driving'
            ? `🤖 自動駕駛中 → ${autopilotDestName()}・剩餘 ${Math.round(autopilot.remainingM)} m${autopilot.nextStopName ? `・下一站 ${autopilot.nextStopName}` : ''} — 碰左下操縱桿立即接管`
            : parkedStore
              ? `🏪 已開進${parkedStore.name}停車區 — 停好車點「下車買東西」`
          : nearStore
            ? `🏪 前方 ${Math.round(nearStore.aheadM)} m ${nearStore.store.name} — 可開進停車區暫停買東西`
            : journey.stage === 'returning'
              ? `🏠 ${getConnectorProgress(van.x, van.z).dist < 8 ? '聯絡小路回程中' : '海岸公路回程'} — 距車庫 ${(journey.homeDistanceM(van.x, van.z) / 1000).toFixed(1)} km，經過機器人咖啡、7-Eleven、全家回家`
              : getConnectorProgress(van.x, van.z).dist < 8
                ? `🛣 營地聯絡小路 — 距${destinationDef(journey.destination).shortName} ${journey.distanceKm(van.x, van.z).toFixed(1)} km，靠右慢行，匯入海岸路就到營地`
                : `🌊 海岸公路狂奔中 — 距${destinationDef(journey.destination).shortName} ${journey.distanceKm(van.x, van.z).toFixed(1)} km，CarPlay 音樂開起來`;
      // 停車下車永遠顯示（2026-12-26 Mo）：停車場、路邊、營地都一樣，
      // 駕駛停妥隨時下車；舊版只在商店停車區給這顆鍵，停車場裡
      // 駕駛座怎麼按都出不來。
      touchActions.push({
        id: 'exit_van',
        label: parkedStore ? '🏪 下車買東西' : '🚪 停車下車',
        variant: 'primary',
        onPress: () => { exitVan(); },
      });
      if (!dashAim) promptAction = () => { exitVan(); };
      if (dashAim) {
        promptAction = () => {
          operateDashboardAim();
        };
        touchActions.push({
          id: 'dash_interact',
          label: '🖥 儀表 / CarPlay',
          variant: 'primary',
          onPress: () => {
            operateDashboardAim();
          },
        });
      }
      if (Math.abs(van.speed) < 1.2 && autopilot.status !== 'driving') {
        touchActions.push({
          id: 'engine_key',
          label: engineOn ? '🔑 熄火' : '🔑 發動引擎',
          variant: 'secondary',
          onPress: () => { toggleEngine(); },
        });
        // 提示橫條點按＝停車下車（與上方情境鍵一致），不被鑰匙鍵搶走。
        promptText += engineOn ? '・🔑 引擎運轉中' : '・🔑 已熄火，點鑰匙發動';
      }
      touchActions.push({
        id: 'autopilot_settings',
        label: autopilot.status === 'off' ? '🤖 自動駕駛' : '🗺 路線設定',
        variant: 'secondary',
        onPress: () => { openCarPlay('autopilot'); },
      });
      // 視角切換恰好一顆：在右邊功能圖示彈出裡（Mo 2026-12-17），情境鍵不重複。
    } else if (overlookMode) {
      promptText = touchOn ? '觀景模式中 • 點擊「離開觀景」回到營地' : '觀景模式中 • 按 E 或 Esc 離開觀景模式';
      promptAction = handleInteract;
      touchActions.push({
        id: 'exit_overlook',
        label: '🔭 離開觀景',
        variant: 'primary',
        onPress: handleInteract,
      });
    } else if (state.mode === 'drone') {
      // 空拍機飛行中：畫面只留遙控器（拍照／降落／離開），右邊不再出其他情境鍵。
      promptText = null;
    } else if (state.mode === 'passenger') {
      // 副駕：坐著看風景，也能操作 CarPlay（點螢幕／情境鍵／C 鍵），
      // 下車開副駕門回門外，也能直接進車廂。
      const passengerDashAim = state.cameraView === 'first' ? van.getDashboardAim(camera) : null;
      promptText = passengerDashAim?.kind === 'carplay'
        ? passengerDashAim.label
        : touchOn
          ? '坐在副駕看風景 • 點 CarPlay 螢幕或「操作 CarPlay」 • 滑動畫面轉視角'
          : '坐在副駕看風景 • 白點指 CarPlay 按 E 或按 C 操作 • 滑鼠拖曳轉視角';
      promptAction = passengerDashAim?.kind === 'carplay'
        ? () => { operateDashboardAim(); }
        : () => { openCarPlay('music'); };
      touchActions.push(
        { id: 'passenger_carplay', label: '📱 操作 CarPlay', variant: 'primary', onPress: () => { openCarPlay('music'); } },
        { id: 'exit_passenger', label: '🚪 下車', variant: 'secondary', onPress: exitPassenger },
        { id: 'passenger_cabin', label: '🏠 進入車廂', variant: 'secondary', onPress: enterCabin }
      );
      // 視角切換恰好一顆：在右邊功能圖示彈出裡（Mo 2026-12-17），情境鍵不重複。
    } else if (state.mode === 'driving') {
      // 白點指到駕駛座儀表／CarPlay／方向燈按鈕列：提示該處功能，右邊出一顆操作鍵。
      const dashAim = state.cameraView === 'first' ? van.getDashboardAim(camera) : null;
      if (state.speedKmh < 12 && getSurfaceType(van.x, van.z) === 'sand') {
        promptText = touchOn
          ? '點擊「停車下車」展開車邊帳、探索內裝與沙灘露營'
          : '按 E 停妥露營車，下車展開車邊帳、探索內裝與沙灘露營';
        promptAction = handleInteract;
      }
      if (Math.hypot(van.x - MOUNTAIN_SIGN_BEACH.x, van.z - MOUNTAIN_SIGN_BEACH.z) < 12 && state.site === 'beach') {
        const nav = navRoute();
        promptText = `⛰ 山路入口 — 沿環山盤旋公路開上山，山頂露營場沿路約 ${Math.round(nav.distanceM)} 公尺，CarPlay 導航中`;
        // 橫條是導航引導，點橫條顯示同一份導航資訊，不能變成停車下車。
        promptAction = () => {
          hud.showToast(`⛰ 沿山路慢慢開，彎道有護欄柱 — 山頂露營場沿路剩餘約 ${Math.round(navRoute().distanceM)} 公尺`, 3000);
        };
      } else if (navRoute().onMountainRoad) {
        const nav = navRoute();
        const vpDist = Math.hypot(van.x - VIEWPOINT_PARK.x, van.z - VIEWPOINT_PARK.z);
        promptText = vpDist < 16
          ? '📸 前方山路觀景點 — 可停進 P 停車格，下車拍照看山谷'
          : `⛰ 蜿蜒山路 — 往${nav.destName}沿路剩餘約 ${Math.round(nav.distanceM)} 公尺，CarPlay 導航中`;
        promptAction = () => {
          hud.showToast(`⛰ 往${navRoute().destName}沿路剩餘約 ${Math.round(navRoute().distanceM)} 公尺 — 彎道放慢，護欄柱在路肩`, 3000);
        };
      }
      // 抵達引導：接近目的地停車位（琥珀箭頭標記處）顯示距離與停好提示。
      if (!journey.isActive()) {
        const park = state.site === 'beach' ? MOUNTAIN_PARK : BEACH_PARK;
        const parkDist = Math.hypot(van.x - park.x, van.z - park.z);
        const atOwnPark = Math.hypot(van.x - (state.site === 'beach' ? BEACH_PARK.x : MOUNTAIN_PARK.x), van.z - (state.site === 'beach' ? BEACH_PARK.z : MOUNTAIN_PARK.z)) < 4.5;
        if (parkDist < 26) {
          promptText = parkDist < 4.5
            ? `🅿 已停進${state.site === 'beach' ? '山頂' : '海邊'}營地停車位 — 點「停車下車」開始露營，底部選單擺裝備`
            : `🅿 ${state.site === 'beach' ? '山頂' : '海邊'}營地停車位在琥珀箭頭處 — 剩餘約 ${Math.round(parkDist)} 公尺，慢慢開過去停好`;
          promptAction = handleInteract;
        } else if (atOwnPark && Math.abs(van.speed) < 0.5) {
          promptText = `🅿 已停在${state.site === 'beach' ? '海邊' : '山頂'}營地停車位 — 下車露營，或開山路去${state.site === 'beach' ? '山頂' : '海邊'}（CarPlay 導航 ${Math.round(navRoute().distanceM)} 公尺）`;
          promptAction = handleInteract;
        }
      }
      // 家前停車場出場繳費：未繳費靠近閘門，提示＋情境鍵直接繳費放行
      if (homeParkFeeDue() && inHomeParking(van.x, van.z) &&
          Math.hypot(van.x - 202.4, van.z + 19.4) < 11) {
        promptText = `🎫 出場請先繳停車費 NT$${HOME_PARK_FEE} — 繳費後閘門開啟`;
        promptAction = () => { payHomeParkingFee(); };
        touchActions.unshift({
          id: 'pay_home_parking',
          label: `🎫 繳停車費 NT$${HOME_PARK_FEE}`,
          variant: 'primary',
          onPress: () => { payHomeParkingFee(); },
        });
      }
      if (dashAim) {
        promptText = dashAim.label;
        promptAction = () => {
          operateDashboardAim();
        };
        touchActions.push({
          id: 'dash_interact',
          label: '🖥 儀表 / CarPlay',
          variant: 'primary',
          onPress: () => {
            operateDashboardAim();
          },
        });
      }
      // iPad 簡潔版：開車時右邊情境鍵（儀表操作、下車、視角）。第二階段起沒有跳場鍵，換營地開山路。
      // 車燈夜間本來就會自動亮，不用一直佔著畫面；視角切換在電腦版用 V 鍵，
      // 觸控版改用這顆「切換視角」按鈕，點了就是同一個切換動作。
      touchActions.push({
        id: 'exit_van',
        label: '🚪 停車下車',
        variant: 'primary',
        onPress: handleInteract,
      });
      touchActions.push({
        id: 'autopilot_settings',
        label: autopilot.status === 'off' ? '🤖 自動駕駛' : '🗺 路線設定',
        variant: 'secondary',
        onPress: () => { openCarPlay('autopilot'); },
      });
      // 視角切換恰好一顆：在右邊功能圖示彈出裡，情境鍵不重複。
    } else if (state.mode === 'biking') {
      const nearRack = van.distanceToRearRack(bike.x, bike.z) < 6.8;
      if (nearRack) {
        promptText = touchOn
          ? '點擊「掛回車架」收納單車 • 或點擊「下車」'
          : '按 F 將登山自行車掛回車尾車架 • 按 E 就地停車';
        // 橫條第一個指令是掛回車架，點橫條就跟上排「掛回車架」按鈕
        // 一樣真的掛回去（太遠時 rackBike 會跳距離提示），不能走 E 的下車。
        promptAction = () => {
          rackBike();
        };
      }
      // 「掛回車架」騎乘時永遠顯示，不藏起來：還沒騎回車邊時點了會提示
      // 還差幾公尺（rackBike 裡的 toast），不會無聲無息沒反應。
      touchActions.push({
        id: 'rack_bike',
        label: '🚲 掛回車架',
        variant: 'accent',
        onPress: () => {
          rackBike();
        },
      });
      touchActions.push(
        {
          id: 'dismount_bike',
          label: '🚶 下車',
          variant: 'primary',
          onPress: () => {
            dismountBike();
          },
        },
        {
          id: 'dismount_walk_bike',
          label: '🚶 牽車走',
          variant: 'secondary',
          onPress: () => {
            dismountBikeToWalk();
          },
        }
      );
      // 觸控版騎車也要能切第一／第三人稱：Mo 要看得到卡通人物騎車，
      // 也要能自己切回第一人稱；車鈴同樣保留，兩顆都按得到。
      // 電腦版維持 V 鍵和空白鍵，不多加情境鍵。
      if (touchOn) {
        touchActions.push({
            id: 'bike_bell',
            label: '🔔 車鈴',
            variant: 'secondary',
            onPress: () => {
              audio.playBikeBell();
            },
          });
      }
    } else if (state.mode === 'cabin') {
      // 燈光彈窗開著時電力摘要每 0.5 秒跟著即時數據走（Mo 2026-12-25）
      if (lightPanel.isOpen() && elapsed - lastLightSummaryAt > 0.5) refreshLightPowerSummary();
      const cTarget = cabin.findCabinTarget();
      promptText = lightPanel.isOpen() || cabinTv.isOpen() || carplayUI.isEntertainmentOpen()
        ? null
        : cTarget
          ? cTarget.label
          : touchOn
            ? '左側搖桿走動檢視內裝 • 滑動畫面轉動視角'
            : 'WASD 走動檢視內裝（餐桌／雙層床／流理台／浴廁／電力面板／車內燈光觸控盤）• 按 R 駕駛 • 按 Q 走出車廂';
      if (cTarget && !lightPanel.isOpen() && !cabinTv.isOpen() && !carplayUI.isEntertainmentOpen()) promptAction = handleInteract;
      if (cTarget) {
        const cabinBtnLabels: Record<string, string> = {
          light_touch_panel: '🎨 車內燈光',
          power_panel: '🎛 電源燈光面板',
          av_system: '📺 車內電視娛樂',
          faucet: '🚰 流理台水泵',
          bunk_bed: cabin.lyingOnBunk ? '🛏 從雙層床起身' : '🛏 躺上雙層床小憩',
          dinette_seat: cabin.seatedAtDinette ? '🪑 從餐桌起身' : '🪑 坐到餐桌旁',
          driver_seat: '🚐 坐上駕駛座',
          passenger_seat: cabin.passengerSeatFacingDinette ? '💺 副駕椅轉回前方' : '💺 副駕椅轉向餐桌',
          exit_door: '🚪 走出車廂',
        };
        touchActions.push({
          id: `cabin_${cTarget.kind}`,
          label: cabinBtnLabels[cTarget.kind] ?? '互動',
          variant: 'primary',
          onPress: handleInteract,
        });
      }
      // iPad 簡潔版：車廂內右邊最多兩顆（對準的設備＋走出車廂），
      // 「坐上駕駛座」在底部列裡已經有，不重複。
      touchActions.push(
        {
          id: 'exit_cabin',
          label: '🚪 走出車廂',
          variant: 'secondary',
          onPress: exitCabin,
        }
      );
    } else if (state.mode === 'tent') {
      // 帳篷裡：白點指到的東西出一顆操作鍵（跟車廂內同一套做法），
      // 再加一顆永遠在的「走出帳篷」，底部列也有燈光開關和走出帳篷。
      const interior = currentTent?.interior;
      const tTarget = sleeping ? null : interior?.findTentTarget() ?? null;
      promptText = lightPanel.isOpen()
        ? null
        : tTarget
          ? tTarget.label
          : touchOn
            ? '左側搖桿在帳篷裡走動 • 滑動畫面轉動視角'
            : 'WASD 在帳篷裡走動（空間小，慢慢走）• 滑動畫面轉動視角';
      if (tTarget && interior && !lightPanel.isOpen()) promptAction = handleInteract;
      if (tTarget && interior) {
        const tentBtnLabels: Record<string, string> = {
          sleeping_bag: '😴 睡一覺到天亮',
          sleeping_pad: interior.padPlaced ? '📦 收起睡墊' : '🛏 鋪好睡墊',
          inflatable_chair: interior.seated ? '🧍 從充氣椅起身' : '🪑 坐上充氣椅',
          tent_lantern: interior.lightOn ? '💡 關掉營燈' : '💡 開啟營燈',
          exit_door: '🚪 走出帳篷',
        };
        touchActions.push({
          id: `tent_${tTarget.kind}`,
          label: tentBtnLabels[tTarget.kind] ?? '互動',
          variant: 'primary',
          onPress: handleInteract,
        });
      }
      touchActions.push({
        id: 'exit_tent',
        label: '🚪 走出帳篷',
        variant: 'secondary',
        onPress: exitTent,
      });
    } else if (state.selectedGear === 'guitar') {
      promptText = state.mode === 'sitting'
        ? touchOn
          ? '點擊下方和弦或「撥響吉他」彈奏 • 可隨時起身或收起'
          : '空白鍵 / 點擊 撥響木吉他 • 按 E 起身 • 按 G 收起'
        : touchOn
          ? '點擊下方和弦或「撥響吉他」彈奏木吉他'
          : '空白鍵 / 點擊 撥響木吉他（1~6 切換和弦）• 按 G 收起';
      promptAction = () => strumGuitar();
      touchActions.push({
        id: 'strum_guitar',
        label: '🎸 撥響吉他',
        variant: 'primary',
        onPress: () => strumGuitar(),
      });
      if (state.mode === 'sitting') {
        touchActions.push({
          id: 'stand_up',
          label: '🧍 起身',
          variant: 'secondary',
          onPress: handleInteract,
        });
      }
      touchActions.push({
        id: 'stow_guitar',
        label: '✕ 收起吉他',
        variant: 'danger',
        onPress: () => selectGear('none'),
      });
    } else if (state.mode === 'walking' && camping.selectedItem) {
      // Camp Edit Bar handles status & buttons cleanly without duplicating #prompt-banner
      promptText = null;
      // iPad 簡潔版：編輯／移動物件的按鈕底部編輯列已經有了（且是觸控友善版），
      // 右邊不再重複出一套。
      if (!touchOn && camping.isMovingItem) {
        touchActions.push(
          {
            id: 'confirm_move',
            label: '✓ 確認位置',
            variant: 'primary',
            onPress: () => {
              confirmMoveSelectedItem();
            },
          },
          {
            id: 'rotate_move',
            label: '↻ 旋轉 30°',
            variant: 'accent',
            onPress: () => {
              rotatePlacementOrSelected(30);
            },
          },
          {
            id: 'cancel_move',
            label: '✕ 取消移動',
            variant: 'danger',
            onPress: () => cancelMoveSelectedItem(),
          }
        );
      } else if (!touchOn) {
        touchActions.push(
          {
            id: 'start_move',
            label: '✥ 移動物件',
            variant: 'primary',
            onPress: () => {
              startMovingSelectedItem();
            },
          },
          {
            id: 'rotate_sel',
            label: '↻ 旋轉 30°',
            variant: 'accent',
            onPress: () => {
              rotatePlacementOrSelected(30);
            },
          },
          {
            id: 'delete_sel',
            label: '↩ 收回物件',
            variant: 'danger',
            onPress: () => {
              deleteSelectedCampItem();
            },
          }
        );
      }
    } else if (state.selectedGear === 'tent') {
      promptText = null;
      if (!touchOn) touchActions.push(
        {
          id: 'place_tent',
          label: '✓ 搭起帳篷',
          variant: 'primary',
          onPress: () => {
            placeCurrentGear();
          },
        },
        {
          id: 'rotate_place',
          label: '↻ 旋轉 30°',
          variant: 'accent',
          onPress: () => {
            rotatePlacementOrSelected(30);
          },
        },
        {
          id: 'cycle_tent',
          label: '⛺ 換帳篷款式',
          variant: 'secondary',
          onPress: () => {
            cycleTentStyle();
          },
        },
        {
          id: 'cancel_gear',
          label: '✕ 取消擺放',
          variant: 'danger',
          onPress: () => selectGear('none'),
        }
      );
    } else if (state.selectedGear !== 'none') {
      const names: Record<GearType, string> = {
        none: '',
        tent: '帳篷',
        lantern: '營燈',
        chair: '摺疊椅',
        table_set: '露營桌椅組',
        cooking: '戶外炊具',
        coffee: '手沖咖啡器具',
        campfire: '營火',
        guitar: '木吉他',
        drone: '空拍機',
        pano360: '環景相機',
        sleeping: '睡袋',
        cooler: '食材冰桶',
        backpack: '登山背包',
      };
      promptText = null;
      // iPad 簡潔版：擺放的按鈕底部編輯列已經有了，右邊不再重複。
      if (!touchOn) touchActions.push(
        {
          id: 'place_gear',
          label: `✓ 擺放${names[state.selectedGear]}`,
          variant: 'primary',
          onPress: () => {
            placeCurrentGear();
          },
        },
        {
          id: 'rotate_place',
          label: '↻ 旋轉 30°',
          variant: 'accent',
          onPress: () => {
            rotatePlacementOrSelected(30);
          },
        },
        {
          id: 'cancel_gear',
          label: '✕ 取消擺放',
          variant: 'danger',
          onPress: () => selectGear('none'),
        }
      );
    } else {
      const distToDoor = van.distanceToDoor(camping.x, camping.z);
      const distToRearRack = van.distanceToRearRack(camping.x, camping.z);
      const distToBike = bike.distanceTo(camping.x, camping.z);
      const distToAwning = awning.distanceToAwningSide(camping.x, camping.z);
      // 白點準心瞄準：提示橫條與右邊情境鍵只顯示白點現在指到的物件的功能。
      // 坐下時（起身是狀態動作）仍用靠近判定；其餘步行狀態一律以瞄準為準，
      // 沒指到東西就不顯示該功能的按鈕，白點移開按鈕就跟著換或消失。
      // 靠近判定只留給鍵盤 E/F/R 當備援（見 handleInteract），不再決定顯示內容。
      const aimTarget = state.mode === 'walking' ? findAimTarget() : null;
      currentAimTarget = aimTarget;
      const proxTarget = camping.findInteractionTarget(
        state.mode === 'sitting',
        distToDoor,
        world.firewoodPickups,
        distToRearRack,
        bike.state,
        distToBike,
        distToAwning,
        awning.extended
      );
      // 顯示用的目標：坐下用靠近目標（起身），步行用瞄準目標；山上設施／路牌也走瞄準。
      const target: InteractionTarget | null =
        state.mode === 'sitting'
          ? proxTarget
          : aimTarget && !isMountainAimKind(aimTarget.kind)
            ? {
                kind: aimTarget.kind as InteractionTarget['kind'],
                label: aimTargetLabel(aimTarget),
                firewood: aimTarget.firewood,
                campfire: aimTarget.campfire,
                cooking: aimTarget.cooking,
                coffee: aimTarget.coffee,
                chair: aimTarget.chair,
                tent: aimTarget.tent,
              }
            : null;
      const mTarget =
        aimTarget && isMountainAimKind(aimTarget.kind)
          ? { kind: aimTarget.kind, label: MOUNTAIN_AIM_LABELS[aimTarget.kind] }
          : null;
      const hovered = camping.hoveredItem;
      if (target && hovered) {
        promptText = touchOn
          ? `${target.label} • 點擊「${hovered.label}」可編輯`
          : `${target.label} • 點擊 / 按 Q 編輯「${hovered.label}」`;
      } else if (target) {
        promptText = target.label;
      } else if (hovered) {
        promptText = touchOn
          ? `點擊「${hovered.label}」可移動、旋轉或收回`
          : `點擊左鍵或按 Q 編輯「${hovered.label}」（移動／旋轉／收回）`;
      } else {
        promptText = null;
      }

      if (!target && hovered) {
        promptAction = () => {
          selectCampItemByRef(hovered);
        };
      }
      if (target) {
        // 橫條第一個指令：多數跟 E 相同，但掛回車架（文字第一個是掛回、
        // E 是騎乘）和進車廂／遮陽棚要用各自的動作，跟上排按鈕一致。
        if (target.kind === 'bike_rack_attach') {
          promptAction = () => {
            rackBike();
          };
        } else if (target.kind === 'bike_rack_detach' || target.kind === 'mount_bike') {
          promptAction = () => {
            detachAndMountBike();
          };
        } else if (target.kind === 'enter_driver_door') {
          promptAction = () => enterFrontDoor('driver');
        } else if (target.kind === 'enter_passenger_door') {
          promptAction = () => enterFrontDoor('passenger');
        } else if (target.kind === 'enter_cabin') {
          promptAction = enterCabin;
        } else if (target.kind === 'toggle_awning') {
          promptAction = () => {
            toggleAwning();
          };
        } else {
          promptAction = handleInteract;
        }
        if (target.kind === 'stand_up') {
          touchActions.push({ id: 'stand_up', label: '🧍 起身', variant: 'primary', onPress: handleInteract });
        } else if (target.kind === 'firewood') {
          touchActions.push({ id: 'pickup_wood', label: '🪵 撿拾木柴', variant: 'primary', onPress: handleInteract });
        } else if (target.kind === 'campfire') {
          touchActions.push({ id: 'light_fire', label: '🔥 點燃營火', variant: 'primary', onPress: handleInteract });
        } else if (target.kind === 'cooking') {
          touchActions.push({
            id: 'toggle_cook',
            label: target.cooking?.cooking ? '🍳 關閉爐火' : '🍳 點燃爐火',
            variant: 'primary',
            onPress: handleInteract,
          });
        } else if (target.kind === 'coffee') {
          touchActions.push({ id: 'brew_coffee', label: '☕ 手沖咖啡', variant: 'primary', onPress: handleInteract });
        } else if (target.kind === 'chair') {
          touchActions.push({ id: 'sit_chair', label: '🪑 坐下歇息', variant: 'primary', onPress: handleInteract });
        } else if (target.kind === 'bike_rack_detach') {
          touchActions.push({
            id: 'detach_bike',
            label: '🚲 取下並騎單車',
            variant: 'primary',
            onPress: () => {
              detachAndMountBike();
            },
          });
        } else if (target.kind === 'bike_rack_attach') {
          touchActions.push(
            {
              id: 'attach_bike',
              label: '🚲 掛回車尾架',
              variant: 'accent',
              onPress: () => {
                rackBike();
              },
            },
            {
              id: 'mount_bike',
              label: '🚴 騎乘單車',
              variant: 'primary',
              onPress: () => {
                detachAndMountBike();
              },
            }
          );
        } else if (target.kind === 'mount_bike') {
          if (bike.state === 'walking') {
            // 牽著車走時：上車騎乘，或把車放下讓人物在車旁等著
            touchActions.push(
              {
                id: 'mount_bike',
                label: '🚴 上車騎乘',
                variant: 'primary',
                onPress: () => {
                  detachAndMountBike();
                },
              },
              {
                id: 'park_bike',
                label: '🅿️ 放下單車',
                variant: 'secondary',
                onPress: () => {
                  parkWalkingBike();
                },
              }
            );
          } else {
            // 停放的單車：直接騎上車，或牽著車慢慢走
            touchActions.push(
              {
                id: 'mount_bike',
                label: '🚴 騎乘單車',
                variant: 'primary',
                onPress: () => {
                  detachAndMountBike();
                },
              },
              {
                id: 'walk_bike',
                label: '🚶 牽著車走',
                variant: 'secondary',
                onPress: () => {
                  startWalkingBike();
                },
              }
            );
          }
        } else if (target.kind === 'enter_driver_door') {
          touchActions.push({
            id: 'enter_driver_door',
            label: '🚪 開門坐上駕駛座',
            variant: 'primary',
            onPress: () => enterFrontDoor('driver'),
          });
        } else if (target.kind === 'enter_passenger_door') {
          touchActions.push({
            id: 'enter_passenger_door',
            label: '🚪 開門坐上副駕',
            variant: 'primary',
            onPress: () => enterFrontDoor('passenger'),
          });
        } else if (target.kind === 'enter_cabin') {
          touchActions.push(
            { id: 'enter_cabin', label: '🚪 打開車門進入車廂', variant: 'primary', onPress: enterCabin },
            { id: 'enter_van', label: '🚐 上車駕駛', variant: 'accent', onPress: enterVan }
          );
        } else if (target.kind === 'enter_tent') {
          touchActions.push({
            id: 'enter_tent',
            label: '⛺ 進入帳篷',
            variant: 'primary',
            onPress: handleInteract,
          });
        } else if (target.kind === 'toggle_awning') {
          touchActions.push({
            id: 'toggle_awning',
            label: awning.extended ? '⛱ 收起車邊帳' : '⛱ 展開車邊帳',
            variant: 'primary',
            onPress: () => {
              toggleAwning();
            },
          });
        }
      }

      // 靠近滑門就給開門按鈕（2026-12-12 Mo 指定：白點指到或靠近才產生
      // 打開指令）：白點指到遮陽棚時遮陽棚按鈕照出，開門按鈕也不消失，
      // 兩個相鄰指令不互相搶。沒靠近就不出現。
      if (
        state.mode === 'walking' &&
        distToDoor < 2.8 &&
        van.localSideX(camping.x, camping.z) > 0.6 &&
        van.localSideX(camping.x, camping.z) < 2.3 &&
        !touchActions.some((a) => a.id === 'enter_cabin')
      ) {
        touchActions.unshift({
          id: 'enter_cabin',
          label: '🚪 打開車門進入車廂',
          variant: 'primary',
          onPress: enterCabin,
        });
      }

      // 掛回車架不能只靠白點瞄準：下車／牽車回到車尾附近時，人常常背對
      // 車架或白點指著別處，指令就消失、看起來像壞掉。只要人走到車架
      // 附近、單車也在附近，就明確給一顆「掛回車尾架」按鈕（跟鍵盤 F
      // 的靠近判定同一組條件）；單車還太遠時點了會提示還差幾公尺。
      if (
        (bike.state === 'parked' || bike.state === 'walking') &&
        distToRearRack < 4.2 &&
        (van.distanceToRearRack(bike.x, bike.z) < 6.8 || distToBike < 6.5) &&
        !touchActions.some((a) => a.id === 'attach_bike')
      ) {
        touchActions.unshift({
          id: 'attach_bike',
          label: '🚲 掛回車尾架',
          variant: 'accent',
          onPress: () => {
            rackBike();
          },
        });
        if (!promptText) {
          promptText = touchOn
            ? '點擊「掛回車尾架」把單車收納回露營車'
            : '按 F 將登山自行車掛回車尾車架';
          // 橫條寫掛回，點橫條就要掛回，不能走靠近判定的 E（可能變騎乘）。
          promptAction = () => {
            rackBike();
          };
        }
      }

      // 取下/騎乘也不能只靠白點瞄準（2026-12-25 Mo 隨時停車騎單車）：
      // 營地分支原本白點沒指準車架就沒有取下鍵，看起來像壞掉。
      // 靠近車尾架（單車在架上）或靠近停放單車就給同一組指令。
      if (bike.state === 'racked' && distToRearRack < 4.2 && !touchActions.some((a) => a.id === 'detach_bike')) {
        touchActions.unshift({
          id: 'detach_bike',
          label: '🚲 取下並騎單車',
          variant: 'primary',
          onPress: () => { detachAndMountBike(); },
        });
        if (!promptText) {
          promptText = Math.abs(van.speed) > 0.1
            ? '🔑 露營車停穩熄火後，才能取下單車騎乘'
            : engineOn
              ? '🔑 露營車已停妥 — 點「取下並騎單車」會先熄火再取下'
            : touchOn
              ? '點擊「取下並騎單車」— 隨時停車都能騎，騎回車尾再掛回車架'
              : '按 E / F 取下登山自行車並騎乘 — 隨時停車都能騎';
          promptAction = () => { detachAndMountBike(); };
        }
      } else if (
        (bike.state === 'parked' || bike.state === 'walking') &&
        distToBike < 3.2 &&
        !touchActions.some((a) => a.id === 'mount_bike')
      ) {
        touchActions.unshift(
          {
            id: 'mount_bike',
            label: bike.state === 'walking' ? '🚴 上車騎乘' : '🚴 騎乘單車',
            variant: 'primary',
            onPress: () => { detachAndMountBike(); },
          },
          bike.state === 'walking'
            ? { id: 'park_bike', label: '🅿️ 放下單車', variant: 'secondary' as const, onPress: () => { parkWalkingBike(); } }
            : { id: 'walk_bike', label: '🚶 牽著車走', variant: 'secondary' as const, onPress: () => { startWalkingBike(); } }
        );
        if (!promptText) {
          promptText = touchOn ? '點擊「騎乘單車」上車' : '按 E 騎乘登山自行車';
          promptAction = () => { detachAndMountBike(); };
        }
      }

      // 靠近前門就給開門按鈕（2026-12-25 全面檢修）：以前只要白點
      // 指到別的營地物件，靠近前門的備援就被取消，站在門前也沒鍵。
      // 現在不管瞄準什麼，2.4m 內、且人在該門這一側就給鍵（不重複）。
      if (state.mode === 'walking') {
        const sideX = van.localSideX(camping.x, camping.z);
        const nearDriver = van.distanceToFrontDoor('driver', camping.x, camping.z);
        const nearPassenger = van.distanceToFrontDoor('passenger', camping.x, camping.z);
        const nearSide: FrontDoorSide | null =
          nearDriver < 2.4 && sideX < 0.6 && sideX > -2.3 ? 'driver'
          : nearPassenger < 2.4 && sideX > 0.6 && sideX < 2.3 ? 'passenger' : null;
        if (nearSide && !touchActions.some((a) => a.id === 'enter_driver_door' || a.id === 'enter_passenger_door')) {
          if (!promptText) {
            promptText =
              nearSide === 'driver'
                ? touchOn
                  ? '點擊「開門坐上駕駛座」'
                  : '按 E 開駕駛座側前門，坐上駕駛座'
                : touchOn
                  ? '點擊「開門坐上副駕」'
                  : '按 E 開副駕側前門，坐上副駕駛座';
            promptAction = () => enterFrontDoor(nearSide);
          }
          touchActions.unshift({
            id: nearSide === 'driver' ? 'enter_driver_door' : 'enter_passenger_door',
            label: nearSide === 'driver' ? '🚪 開門坐上駕駛座' : '🚪 開門坐上副駕',
            variant: 'primary',
            onPress: () => enterFrontDoor(nearSide),
          });
        }
      }

      // 山路觀景點：走到木牌旁（或停車格附近）給拍照按鈕，拍完跳明信片存相簿。
      if (
        state.mode === 'walking' &&
        Math.hypot(camping.x - VIEWPOINT_SIGN.x, camping.z - VIEWPOINT_SIGN.z) < 6.5
      ) {
        promptText = touchOn
          ? '📸 山路觀景點 — 點「拍照打卡」把山谷海景存進相簿'
          : '📸 山路觀景點 — 按 E 或點「拍照打卡」把山谷海景存進相簿';
        promptAction = takeViewpointPhoto;
        touchActions.unshift({
          id: 'viewpoint_photo',
          label: '📸 拍照打卡',
          variant: 'primary',
          onPress: takeViewpointPhoto,
        });
      }

      // Mountain facilities / signs / overlook take priority in the prompt
      if (mTarget) {
        promptText = mTarget.label;
        promptAction = () => doMountainAction(mTarget.kind);
        const mLabels: Record<string, string> = {
          sign_beach: '⛰ 看路牌導航',
          sign_mountain: '🏖 看路牌導航',
          washroom: '🚿 盥洗',
          water: '💧 補滿清水',
          power: '🔌 電源樁',
          overlook: '🔭 鳥瞰山下',
        };
        touchActions.unshift({
          id: 'mountain_interact',
          label: mLabels[mTarget.kind] ?? '互動',
          variant: 'primary',
          onPress: handleInteract,
        });
      }

      // 第二階段：徒步也沒有跳場鍵，換營地要上車開山路（路牌只給導航）。

      if (hovered) {
        touchActions.push({
          id: 'edit_hovered',
          label: `🛠 編輯${hovered.label}`,
          variant: 'accent',
          onPress: () => {
            selectCampItemByRef(hovered);
          },
        });
      }

      // 注意：以前這裡還有「靠近車門／車邊帳就補一顆車邊帳鍵」和
      // 「靠近車門就補一顆上車駕駛鍵」，那正是截圖 bug 的來源：
      // 補的按鈕 id 不在下方的 keepIds 白名單裡，進了觸控精簡就被砍掉，
      // 提示寫三個功能、按鈕卻只有兩個。現在車門／車邊帳都走白點瞄準，
      // 指到車門出「進入車廂＋上車駕駛」，指到車邊帳出「展開／收起車邊帳」，
      // 不再用靠近距離補按鈕。

      // 便利商店買的東西：到營地可吃（庫存顯示在按鈕上）。
      if (journey.stage === 'arrived' && journey.purchasedSummary()) {
        touchActions.unshift({
          id: 'eat_snack',
          label: `🍙 吃買來的：${journey.purchasedSummary()}`,
          variant: 'primary',
          onPress: () => {
            const prod = journey.eatOne();
            if (prod) {
              audio.playPickup();
              hud.showToast(`${prod.icon} 吃了${prod.label}，好滿足！${journey.purchasedSummary() ? `還剩${journey.purchasedSummary()}` : ''}`, 3200);
              syncJourneyState();
            }
          },
        });
      }

      if (journey.stage === 'arrived' && journey.purchasedSummary() && (!promptText || window.innerWidth < 600)) {
        promptText = `🍙 點這裡吃買來的：${journey.purchasedSummary()}`;
        promptAction = () => {
          const prod = journey.eatOne();
          if (prod) {
            audio.playPickup();
            hud.showToast(`${prod.icon} 吃了${prod.label}，好滿足！${journey.purchasedSummary() ? `還剩${journey.purchasedSummary()}` : ''}`, 3200);
            syncJourneyState();
          }
        };
      }

      // Handy guitar shortcut when sitting or exploring freely
      if (touchActions.length < 3 && (journey.stage !== 'arrived' || journey.loaded.has('guitar'))) {
        touchActions.push({
          id: 'equip_guitar',
          label: '🎸 拿出吉他',
          variant: 'secondary',
          onPress: () => selectGear('guitar'),
        });
      }
    }

    // iPad 簡潔版：右邊情境鍵一般最多留 4 顆（瞄準到的功能優先，其次
    // 編輯物件、拿吉他）。第二階段移除跳場鍵後上限不變，瞄準功能優先。
    // 騎車是例外：掛回車架、下車、牽車走、切換視角、車鈴五顆都是
    // iPad 上沒有鍵盤替代的功能，少任何一顆就按不到，所以騎車留 5 顆；
    // iPad 窄一點時情境鍵固定區會換行，不會把第五顆切掉。
    // 白名單必須包含所有可能 push 的 id，否則會重演車邊帳被精簡砍掉的 bug。
    // 注意：開車／騎車／車廂／觀景／吉他的 id 也要在名單裡，否則觸控模式
    // 下開車會連「停車下車」「切換視角」都看不到（2026-12-11 補上）。
    // 全域停車格自動感應（Mo）：白點指到空格，上方提示＋右邊情境鍵
    // 出現「自動停入」，點選就自動停正置中；指到有車的格提示換空格。
    // 出場繳費提早出現（Mo 2026-12-23）：五座智慧停車場統一，閘門
    // 20m 內不管自駕／手動、第一人稱車內／第三人稱外面、轉頭朝哪，
    // 繳費提示與大按鈕都要出現，不能等碰到閘門才找得到而卡住出不去。
    // 步行在場外靠近閘門（12m）也出現，可在繳費機旁直接繳。
    const payPos = state.mode === 'walking' || state.mode === 'sitting'
      ? { x: camping.x, z: camping.z }
      : state.mode === 'biking' ? { x: bike.x, z: bike.z } : { x: van.x, z: van.z };
    const payRange = state.mode === 'walking' || state.mode === 'sitting' || state.mode === 'biking' ? 12 : 20;
    const homeFeePromptActive = homeParkFeeDue() &&
      Math.hypot(payPos.x - 202.4, payPos.z + 19.4) < payRange;
    // 收費充電停車場：停在充電格→插槍／拔槍；近閘門未繳→繳費。
    const paidHere = vanPaidStall();
    const paidGateLot = PAID_PARKING_LOTS.find((lot) =>
      paidFeeDue(lot) &&
      Math.hypot(payPos.x - lot.gate.x, payPos.z - lot.gate.z) < payRange) ?? null;
    const paidPromptActive = state.mode === 'driving' &&
      (!!paidGateLot || (autopilot.status === 'off' && !!paidHere));
    // 駕駛座往回看後艙：這個明確視線意圖優先於一般公路／營地／
    // 自動停車提示；繳費提示仍在下方覆蓋，避免擋住出場繳費。
    const driverRearPromptActive = driverLookingRear();
    if (driverRearPromptActive) {
      if (driverCanWalkToCabin() && autopilot.status === 'off') {
        promptText = touchOn
          ? '🏠 已熄火停妥 — 點「走到後艙活動」，在車內走動使用設備'
          : '🏠 已熄火停妥 — 按 E 走到後艙活動，在車內走動使用設備';
        promptAction = () => { walkDriverToCabin(); };
        touchActions.unshift({
          id: 'driver_cabin',
          label: '🏠 走到後艙活動',
          variant: 'primary',
          onPress: () => { walkDriverToCabin(); },
        });
      } else {
        const canShutOff = engineOn && Math.abs(van.speed) < 0.3 && autopilot.status === 'off';
        promptText = autopilot.status !== 'off'
          ? '🤖 自動駕駛中不能離開駕駛座走去後艙 — 先取消自動駕駛並停妥熄火'
          : engineOn
            ? '🔑 引擎運轉中不能走去後艙 — 先停妥熄火，再往回看後座'
            : '🚐 車還沒停穩，不能走去後艙 — 先停妥再熄火';
        promptAction = canShutOff
          ? () => { toggleEngine(); }
          : () => { walkDriverToCabin(); };
        if (canShutOff && !touchActions.some((a) => a.id === 'engine_key')) {
          touchActions.unshift({
            id: 'engine_key',
            label: '🔑 熄火',
            variant: 'primary',
            onPress: () => { toggleEngine(); },
          });
        }
      }
    }
    if (paidPromptActive && paidHere && Math.abs(van.speed) < 0.8) {
      const { lot, stall } = paidHere;
      const charging = paidSessions.get(lot.id)?.chargingStallId === stall.id;
      promptText = charging
        ? `⚡ ${lot.shortName} ${stall.index + 1} 號格充電中 — 電池 ${Math.round(cabin.power.batteryPercent)}%，已充 ${(paidSessions.get(lot.id)?.chargeKwh ?? 0).toFixed(1)} 度`
        : `⚡ 已停入${lot.shortName} ${stall.index + 1} 號充電格 — 插上 Type 2／CCS2 充電座供電`;
      promptAction = () => { toggleCharging(); };
      touchActions.unshift({
        id: 'toggle_charging',
        label: charging ? '🔌 拔下充電槍' : `⚡ 插槍充電・${stall.index + 1} 號座`,
        variant: 'primary',
        onPress: () => { toggleCharging(); },
      });
    } else if (paidPromptActive && paidGateLot) {
      promptText = `🎫 出場請先繳費 NT$${paidTotal(paidGateLot)} — 繳費後閘門開啟`;
      promptAction = () => { payPaidParking(paidGateLot); };
      touchActions.unshift({
        id: 'pay_paid_parking',
        label: `🎫 繳停車費 NT$${paidTotal(paidGateLot)}`,
        variant: 'primary',
        onPress: () => { payPaidParking(paidGateLot); },
      });
    }
    if (state.mode === 'driving' && autopilot.status === 'off' && !homeFeePromptActive && !paidPromptActive && !driverRearPromptActive) {
      const stall = aimedAutoParkStall();
      if (stall) {
        promptText = stall.occupied
          ? `🅿 ${stall.label}已有車停放 — 看旁邊的空格自動停入`
          : `🅿 看到空格：${stall.label} — 點「自動停車」就自動停正置中`;
        promptAction = () => { startAutoPark(stall); };
        if (!stall.occupied) {
          touchActions.unshift({
            id: 'auto_park',
            label: `🅿 自動停車・停入${stall.label}`,
            variant: 'primary',
            onPress: () => { startAutoPark(stall); },
          });
        }
      }
    }

    // 出場繳費最終優先（Mo 2026-12-23）：五座統一，閘門範圍內不管
    // 自駕／手動、第一人稱車內／第三人稱外面、轉頭朝哪、步行碰到
    // 閘門前，提示橫條與繳費大按鈕都提早出現，點了就繳、閘桿往上
    // 開，不會卡在閘口找不到繳費鍵。自駕暫停等繳費時也一樣出現，
    // 繳完自動續行出場（pay* 內已處理）。
    if ((state.mode === 'driving' || state.mode === 'passenger' ||
         state.mode === 'walking' || state.mode === 'sitting' || state.mode === 'biking') &&
        (homeFeePromptActive || paidGateLot)) {
      // 去重：只留一顆繳費鍵，永遠排第一。
      for (let i = touchActions.length - 1; i >= 0; i--) {
        if (touchActions[i].id === 'pay_home_parking' || touchActions[i].id === 'pay_paid_parking') {
          touchActions.splice(i, 1);
        }
      }
      if (paidGateLot) {
        const lot = paidGateLot;
        promptText = `🎫 ${lot.shortName}出場繳費 NT$${paidTotal(lot)} — 點「繳停車費」，繳完閘門開啟`;
        promptAction = () => { payPaidParking(lot); };
        touchActions.unshift({
          id: 'pay_paid_parking',
          label: `🎫 繳停車費 NT$${paidTotal(lot)}`,
          variant: 'primary',
          onPress: () => { payPaidParking(lot); },
        });
      } else {
        promptText = `🎫 出場繳費 NT$${HOME_PARK_FEE} — 點「繳停車費」，繳完閘門開啟`;
        promptAction = () => { payHomeParkingFee(); };
        touchActions.unshift({
          id: 'pay_home_parking',
          label: `🎫 繳停車費 NT$${HOME_PARK_FEE}`,
          variant: 'primary',
          onPress: () => { payHomeParkingFee(); },
        });
      }
    }

    if (touchOn) {
      const keepIds = new Set([
        'mountain_interact',
        'viewpoint_photo',
        'journey_interact',
        'dest_btn_beach',
        'dest_btn_mountain',
        'dest_btn_beach',
        'dest_btn_mountain',
        'stand_up',
        'pickup_wood',
        'light_fire',
        'toggle_cook',
        'brew_coffee',
        'sit_chair',
        'detach_bike',
        'attach_bike',
        'mount_bike',
        'walk_bike',
        'park_bike',
        'enter_cabin',
        'enter_van',
        'enter_driver_door',
        'enter_passenger_door',
        'passenger_carplay',
        'exit_passenger',
        'passenger_cabin',
        'driver_cabin',
        'engine_key',
        'toggle_awning',
        'edit_hovered',
        'equip_guitar',
        'eat_snack',
        'exit_overlook',
        'exit_van',
        'toggle_camera',
        'dash_interact',
        'autopilot_settings',
        'auto_park',
        'pay_home_parking',
        'pay_paid_parking',
        'toggle_charging',
        'rack_bike',
        'dismount_bike',
        'dismount_walk_bike',
        'bike_bell',
        'exit_cabin',
        'cabin_light_touch_panel',
        'cabin_power_panel',
        'cabin_av_system',
        'cabin_faucet',
        'cabin_bunk_bed',
        'cabin_dinette_seat',
        'cabin_driver_seat',
        'cabin_exit_door',
        'enter_tent',
        'exit_tent',
        'tent_sleeping_bag',
        'tent_sleeping_pad',
        'tent_inflatable_chair',
        'tent_lantern',
        'tent_exit_door',
        'strum_guitar',
        'stow_guitar',
      ]);
      const maxTouchActions = state.mode === 'biking' ? 5 : 4;
      const kept = touchActions
        .filter((a) => keepIds.has(a.id))
        .slice(0, maxTouchActions);
      touchActions.splice(0, touchActions.length, ...kept);
    }

    // 觸控版：提示橫條不顯示鍵盤按鍵寫法（「按 E 撿拾木柴」→「撿拾木柴」），
    // 動作本身不變，點橫條或右邊情境鍵一樣可以互動；電腦版維持原樣。
    if (touchOn && promptText) promptText = toTouchLabel(promptText);

    // 開車時：每幀同步方向燈／煞車燈狀態到底部列，餵即時資訊給儀表板與 CarPlay，
    // 方向燈每亮一下輕響一聲繼電器「答」。
    if (state.mode === 'driving' || state.mode === 'passenger' || carplayUI.isOpen() || carplayUI.isRemoteConnected()) {
      if (state.mode === 'driving') syncSignalState();
      feedClusterInfo();
      if (van.blinkOn !== prevBlinkOn) {
        if (van.blinkOn) audio.playTurnTick();
        prevBlinkOn = van.blinkOn;
      }
    }

    currentPromptAction = promptText ? promptAction : null;
    lastPromptText = promptText ?? '';
    updateHeroes(dt);
    syncJourneyState();
    touchControls.update(state.mode, touchActions);
    hud.update(
      state,
      atmosphere.getPresetLabel(),
      atmosphere.getWeatherIcon(),
      audio.isAmbientMuted(),
      promptText,
      atmosphere.nightFactor,
      touchOn,
      audio.isMusicMuted()
    );
  };

  // --- 管理員跳段測試（Mo 2026-12-25）---
  // 主頁淡淡白齒輪登入後，折疊選單直接跳到某個遊戲段開始檢驗，
  // 不用每次從客廳跑一遍。每次跳段先回主選單再開始旅程取得乾淨
  // 狀態（旅程／車／裝備重置），再把車與人放到該段的合理位置：
  // 商店車停店前格人站店門口、停車場車停閘門外駕駛座（可測進場／
  // 自動停車／繳費出場）、營地車停停車位人下車。只供管理員測試，
  // 一般玩家流程（客廳→裝備→目的地→車庫）完全不變。
  const adminJump = (targetId: string, opts: AdminJumpOptions): void => {
    if (state.screen === 'playing') returnToTitle();
    startGame();
    journey.outfitConfirmed = true;
    const mountainTargets = ['summit', 'overlook', 'viewpoint', 'lot-summit'];
    journey.setDestination(mountainTargets.includes(targetId) ? 'mountain' : 'beach');
    state.site = mountainTargets.includes(targetId) ? 'mountain' : 'beach';
    if (opts.loadAllGear && targetId !== 'living' && targetId !== 'garage') {
      journey.setSelectedItems(JOURNEY_ITEMS.map((i) => i.id));
      journey.stage = 'garage';
      journey.selectionConfirmed = true;
      journey.selectionOpen = false;
      for (const item of JOURNEY_ITEMS) {
        journey.loadItem(item.id);
        if (item.id === 'bike') bike.attachToRack();
      }
      state.bikeState = bike.state;
    }
    if (opts.timePreset !== 'keep') {
      atmosphere.setPreset(opts.timePreset, true);
      state.timePreset = atmosphere.getPreset();
    }
    const walkAt = (x: number, z: number, yaw: number) => {
      state.mode = 'walking';
      state.cameraView = 'first';
      safeSpawn(new THREE.Vector3(x, 0, z), yaw);
      setTouchGamepadForMode('walking', handleLookDelta);
    };
    const driveAt = (x: number, z: number, yaw: number) => {
      van.teleport(x, z, yaw);
      state.mode = 'driving';
      state.cameraView = 'first';
      van.headLookYaw = 0;
      van.headLookPitch = -0.04;
      setEngineOn(true, false);
      setTouchGamepadForMode('driving', handleLookDelta);
    };
    const storeJump = (storeId: string) => {
      const store = HIGHWAY_STORES.find((s) => s.id === storeId)!;
      journey.startHighway();
      van.teleport(
        HIGHWAY_X + store.side * (STORE_STALL_CENTER_U + 0.05),
        store.z - 7.8,
        store.side * Math.PI / 2,
      );
      walkAt(HIGHWAY_X + store.side * 11.0, store.z, -store.side * Math.PI / 2);
      return store.name;
    };
    let label = targetId;
    switch (targetId) {
      case 'living':
        label = '客廳沙發';
        break;
      case 'garage':
        van.teleport(GARAGE_VAN.x, GARAGE_VAN.z, GARAGE_VAN.yaw);
        walkAt(GARAGE_VAN.x, 6.8, 0);
        journey.enterGarage();
        label = '車庫裝備';
        break;
      case 'highway':
        journey.startHighway();
        driveAt(highwayLaneX(true), -300, 0);
        label = '海岸公路';
        break;
      case 'familymart':
      case 'seven':
      case 'robotcafe':
        label = storeJump(targetId);
        break;
      case 'lot-home':
        journey.startHighway();
        driveAt(209.5, HOME_PARK_GATE.z, Math.PI / 2);
        label = '家前停車場閘門外';
        break;
      case 'lot-familymart':
        journey.startHighway();
        driveAt(211, -668, -Math.PI / 2);
        label = '全家後方智慧停車場閘門外';
        break;
      case 'lot-seven':
        journey.startHighway();
        driveAt(201, -1108, Math.PI / 2);
        label = '7-Eleven 後方智慧停車場閘門外';
        break;
      case 'lot-beach':
        journey.arrive();
        driveAt(30, 8, Math.PI);
        label = '黃金海岸停車場閘門外';
        break;
      case 'lot-summit':
        journey.arrive();
        driveAt(-43.6, -78.5, 0);
        label = '山頂停車場閘門外';
        break;
      case 'coastal':
        journey.setDestination('coastal');
        journey.arrive();
        van.teleport(COASTAL_CAMP.park.x, COASTAL_CAMP.park.z, COASTAL_CAMP.park.yaw);
        walkAt(COASTAL_CAMP.plaza.x - 4, COASTAL_CAMP.plaza.z, -Math.PI / 2);
        label = '濱海露營場';
        break;
      case 'coastal-gate':
        journey.setDestination('coastal');
        journey.startHighway();
        driveAt(highwayLaneX(true), -1132, 0);
        label = '濱海營地木門外（公路）';
        break;
      case 'beach':
        journey.arrive();
        van.teleport(BEACH_PARK.x, BEACH_PARK.z, 0.5 + Math.PI);
        walkAt(5.5, 17.5, Math.PI * 0.75);
        label = '金黃海岸營地';
        break;
      case 'summit':
        journey.arrive();
        van.teleport(MOUNTAIN_PARK.x, MOUNTAIN_PARK.z, Math.PI / 2);
        walkAt(MOUNTAIN_CAMP.x, MOUNTAIN_CAMP.z, Math.PI);
        label = '山頂營地';
        break;
      case 'overlook':
        journey.arrive();
        van.teleport(MOUNTAIN_PARK.x, MOUNTAIN_PARK.z, Math.PI / 2);
        walkAt(MOUNTAIN_OVERLOOK.x, MOUNTAIN_OVERLOOK.z + 2.2, Math.PI);
        label = '山頂觀景台';
        break;
      case 'viewpoint': {
        journey.arrive();
        const vpArc = getMountainRoadProgress(VIEWPOINT_PARK.x, VIEWPOINT_PARK.z).arc;
        const c = getMountainRoadPointAtArc(vpArc);
        const vpYaw = Math.atan2(-c.dx, -c.dz);
        van.teleport(VIEWPOINT_PARK.x, VIEWPOINT_PARK.z, vpYaw);
        walkAt(VIEWPOINT_PARK.x + 2.6, VIEWPOINT_PARK.z + 1.2, vpYaw + Math.PI);
        label = '山路觀景點';
        break;
      }
      default:
        break;
    }
    syncJourneyState();
    adminMenu?.setScreen('playing');
    hud.showToast(`🛠 管理員跳段：${label} — 直接從這裡開始測試`, 3600);
  };
  adminMenu = new AdminMenu({ onJump: adminJump });
  adminMenu.setScreen(state.screen === 'playing' ? 'playing' : 'title');

  // --- EXPOSE DETERMINISTIC PLAYTEST & DEBUG HANDLE ---
  window.game = {
    state,
    cabin, // 測試介面：車廂狀態（餐桌開合／坐姿）headless 驗證用
    getViewportInfo: () => ({
      cssWidth: canvas.clientWidth,
      cssHeight: canvas.clientHeight,
      bufferWidth: canvas.width,
      bufferHeight: canvas.height,
      aspect: camera.aspect,
      fov: camera.fov,
      horizontalFov: THREE.MathUtils.radToDeg(
        2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect),
      ),
    }),
    sim(seconds: number) {
      const steps = Math.max(1, Math.round(seconds * 60));
      const dt = seconds / steps;
      for (let i = 0; i < steps; i++) {
        stepSimulation(dt);
      }
      renderer.render(scene, camera);
      capturePendingPhotos();
    },
    // 測試用大步進：自動駕駛長路線驗證不必跑滿 60fps 步數。
    simFast(seconds: number, dt = 0.2, render = true) {
      const steps = Math.max(1, Math.round(seconds / dt));
      for (let i = 0; i < steps; i++) {
        stepSimulation(dt);
      }
      if (render) renderer.render(scene, camera);
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
    },
    setHeroGender,
    getHeroInfo: () => ({
      gender: heroGender, heroReady: hero.ready, companionReady: companion.ready,
      heroVisible: hero.visible, companionVisible: companion.visible,
      heroPos: hero.root.position.toArray(), companionPos: companion.root.position.toArray(),
      bikeRiderOutfit: bike.getVisibleOutfit(), bikeRiderVisible: bike.riderVisible, outfit: [...journey.outfit].sort(),
    }),
    startGame: () => startGame(),
    adminJump: (id: string) => adminJump(id, { loadAllGear: true, timePreset: 'keep' }),
    journeyInteract,
    getTvDebug: () => journey.tvDebugState,
    teleportVan(x: number, z: number, yaw: number) {
      van.teleport(x, z, yaw);
      stepSimulation(1 / 60);
      renderer.render(scene, camera);
    },
    teleportPlayer(x: number, z: number, yaw: number, pitch = 0) {
      camping.spawnAt(new THREE.Vector3(x, 0, z), yaw);
      camping.pitch = pitch;
      stepSimulation(1 / 60);
      renderer.render(scene, camera);
    },
    setTimePreset(preset: TimePreset) {
      atmosphere.setPreset(preset, true);
      state.timeOfDay = Number(atmosphere.timeOfDay.toFixed(4));
      state.timePreset = atmosphere.getPreset();
      state.timeText = atmosphere.getFormattedTime();
      state.weather = atmosphere.weather;
      state.weatherLabel = atmosphere.getWeatherLabel();
      lastNotifiedWeather = atmosphere.weather;
      cabin.update(1 / 60, elapsed, atmosphere.solarFactor, atmosphere.weather, atmosphere.nightFactor, state.mode === 'cabin');
      awning.update(1 / 60, elapsed, atmosphere.nightFactor);
      camping.updateEffects(1 / 60, elapsed, atmosphere.nightFactor);
      hud.update(state, atmosphere.getPresetLabel(), atmosphere.getWeatherIcon(), audio.isAmbientMuted(), null, atmosphere.nightFactor, touchControls.isEnabled(), audio.isMusicMuted());
      renderer.render(scene, camera);
    },
    setTimeOfDay(normalizedTime: number) {
      atmosphere.setTimeOfDay(normalizedTime);
      state.timeOfDay = Number(atmosphere.timeOfDay.toFixed(4));
      state.timePreset = atmosphere.getPreset();
      state.timeText = atmosphere.getFormattedTime();
      cabin.update(1 / 60, elapsed, atmosphere.solarFactor, atmosphere.weather, atmosphere.nightFactor, state.mode === 'cabin');
      awning.update(1 / 60, elapsed, atmosphere.nightFactor);
      camping.updateEffects(1 / 60, elapsed, atmosphere.nightFactor);
      hud.update(state, atmosphere.getPresetLabel(), atmosphere.getWeatherIcon(), audio.isAmbientMuted(), null, atmosphere.nightFactor, touchControls.isEnabled(), audio.isMusicMuted());
      renderer.render(scene, camera);
    },
    toggleDayNight() {
      const next = toggleDayNight();
      atmosphere.setPreset(next, true);
      state.timeOfDay = Number(atmosphere.timeOfDay.toFixed(4));
      state.timePreset = atmosphere.getPreset();
      state.timeText = atmosphere.getFormattedTime();
      cabin.update(1 / 60, elapsed, atmosphere.solarFactor, atmosphere.weather, atmosphere.nightFactor, state.mode === 'cabin');
      awning.update(1 / 60, elapsed, atmosphere.nightFactor);
      camping.updateEffects(1 / 60, elapsed, atmosphere.nightFactor);
      hud.update(state, atmosphere.getPresetLabel(), atmosphere.getWeatherIcon(), audio.isAmbientMuted(), null, atmosphere.nightFactor, touchControls.isEnabled(), audio.isMusicMuted());
      renderer.render(scene, camera);
      return next;
    },
    setWeather(weather: WeatherType) {
      atmosphere.setWeather(weather, true);
      state.weather = atmosphere.weather;
      state.weatherLabel = atmosphere.getWeatherLabel();
      lastNotifiedWeather = atmosphere.weather;
      cabin.update(1 / 60, elapsed, atmosphere.solarFactor, atmosphere.weather, atmosphere.nightFactor, state.mode === 'cabin');
      hud.update(state, atmosphere.getPresetLabel(), atmosphere.getWeatherIcon(), audio.isAmbientMuted(), null, atmosphere.nightFactor, touchControls.isEnabled(), audio.isMusicMuted());
      renderer.render(scene, camera);
    },
    toggleFog() { const on = atmosphere.toggleFog(); const b=document.getElementById('btn-fog'); if(b) b.textContent = on ? '🌫 霧氣：開' : '🌫 霧氣：關'; return on; },
    getFogInfo: () => ({ enabled: atmosphere.fogEnabled, density: atmosphere.fog.density, mist: atmosphere.mistIntensity }),
    cycleWeather() {
      const nextW = atmosphere.cycleWeather();
      state.weather = nextW;
      state.weatherLabel = atmosphere.getWeatherLabel();
      lastNotifiedWeather = nextW;
      return nextW;
    },
    toggleRain() {
      const nextW = toggleRain();
      atmosphere.setWeather(nextW, true);
      state.weather = atmosphere.weather;
      state.weatherLabel = atmosphere.getWeatherLabel();
      lastNotifiedWeather = atmosphere.weather;
      cabin.update(1 / 60, elapsed, atmosphere.solarFactor, atmosphere.weather, atmosphere.nightFactor, state.mode === 'cabin');
      hud.update(state, atmosphere.getPresetLabel(), atmosphere.getWeatherIcon(), audio.isAmbientMuted(), null, atmosphere.nightFactor, touchControls.isEnabled(), audio.isMusicMuted());
      renderer.render(scene, camera);
      return nextW;
    },
    setTouchControlsEnabled(enabled: boolean) {
      inputMode.setManual(enabled ? 'touch' : 'desktop');
      stepSimulation(1 / 60);
      renderer.render(scene, camera);
    },
    isTouchControlsEnabled() {
      return inputMode.isTouch();
    },
    openHelpModal() {
      hud.openHelpModal();
    },
    closeHelpModal() {
      hud.closeHelpModal();
    },
    isHelpModalOpen() {
      return hud.isHelpModalOpen();
    },
    teleportToBeach() {
      van.teleport(2.0, 21.5, -Math.PI * 0.85);
      state.tasks.beach = true;
      stepSimulation(1 / 60);
      renderer.render(scene, camera);
    },
    getNavRoute: () => navRoute(),
    getDepartureItems: () => departureItems(),
    isDeparturePackOpen: () => departurePackUI.isOpen(),
    collectAllGear,
    takeViewpointPhoto,
    isGuideVisible: () => phase2Scenery.guideVisible,
    getAlbumCount: () => album.count,
    getCollisionInfo: () => ({
      obstacleCount: allObstacles.length,
      labels: [...new Set(allObstacles.map((o) => o.label).filter((l): l is string => !!l))],
      vanCollision: van.lastCollisionLabel,
      collisionFrames: van.collisionFrames,
      boundaryHits: van.boundaryHits,
      lastCollisionAt: van.lastCollisionAt,
    }),
    // 人物全域碰撞測試：任意點／主角／夥伴是否站在障礙裡
    isPersonBlockedAt: (x: number, z: number) =>
      isBlocked(x, z, 0.4, [...allObstacles, vanObstacle(van.x, van.z, van.yaw)], getSurfaceHeight(x, z)),
    getPersonCollision: () => ({
      heroBlocked: isBlocked(camping.x, camping.z, PERSON_RADIUS, allObstacles, camping.y),
      companionBlocked: companion.visible &&
        isBlocked(companion.root.position.x, companion.root.position.z, 0.4,
          [...allObstacles, vanObstacle(van.x, van.z, van.yaw)]),
      playerX: camping.x, playerZ: camping.z,
    }),
    getObstacleSample: (label: string) => {
      const o = allObstacles.find((ob) => ob.label === label);
      return o ? { x: o.x, z: o.z, radius: o.radius, hw: o.hw ?? null, hl: o.hl ?? null } : null;
    },
    getLoadedGearInfo: () => journey.loadedGearInfo(),
    getMountainRoadProgress: (x: number, z: number) => getMountainRoadProgress(x, z),
    getMountainRoadPointAtArc: (arc: number) => getMountainRoadPointAtArc(arc),
    getMountainLanePoint: (arc: number, up: boolean) => getMountainLanePoint(arc, up),
    mountainRoadLength: MOUNTAIN_ROAD_LENGTH,
    getMountainRoadHeightAtArc: (arc: number) => getMountainRoadHeightAtArc(arc),
    getTerrainHeightAt: (x: number, z: number) => getTerrainHeight(x, z),
    getSurfaceHeightAt: (x: number, z: number, y?: number) => getSurfaceHeight(x, z, y),
    mountainDeckArea: MOUNTAIN_DECK_AREA,
    deployBikeParked: () => {
      if (bike.state === 'racked') bike.detachToGround(van.getBikeDropPosition(), van.yaw + Math.PI / 2);
      state.bikeState = bike.state;
      return bike.state;
    },
    toggleOverlook,
    isOverlookMode: () => overlookMode,
    returnToTitle,
    openPauseMenu,
    isPauseMenuOpen: () => hud.isPauseMenuOpen(),
    exitVan,
    enterVan,
    enterPassenger,
    exitPassenger,
    enterFrontDoor,
    frontDoorAlpha: (side: FrontDoorSide) => van.frontDoorOpenAlpha(side),
    slidingDoorAlpha: () => cabin.slidingDoorAlpha,
    enterCabin,
    exitCabin,
    getVehicleInfo: () => ({ kind: 'mint', label: '薄荷綠 MAZYLAB', doorExitLocal: van.doorExitLocal }),
    cabinInteract: () => handleInteract(),
    setCabinPose: (x: number, z: number, yaw: number, pitch = -0.06) => { cabin.localX = x; cabin.localZ = z; cabin.localYaw = yaw; cabin.localPitch = pitch; stepSimulation(1 / 60); renderer.render(scene, camera); return cabin.findCabinTarget(); },
    walkDriverToCabin,
    setDriverHeadLook: (yaw: number, pitch = -0.04) => {
      van.headLookYaw = yaw;
      van.headLookPitch = pitch;
      stepSimulation(1 / 60);
      renderer.render(scene, camera);
      return { yaw: van.headLookYaw, pitch: van.headLookPitch };
    },
    getDriverCabinAccess: () => ({
      lookingRear: driverLookingRear(),
      canWalk: driverCanWalkToCabin() && autopilot.status === 'off',
      engineOn, speed: van.speed, headLookYaw: van.headLookYaw,
      mode: state.mode, cameraView: state.cameraView,
      autopilot: autopilot.status,
    }),
    enterTent: () => enterTent(),
    exitTent,
    toggleCabinLight,
    openLightPanel,
    closeLightPanel,
    isLightPanelOpen: () => lightPanel.isOpen(),
    setCabinLightStyle,
    toggleHeadlights,
    setHeadlightsOn,
    setTurnSignal,
    toggleHazard,
    toggleBrakeTest,
    toggleCabinAV,
    openCabinTv,
    getCabinTvInfo: () => ({ open: cabinTv.isOpen(), videoId: cabinTv.currentVideoId(), entertainmentOpen: carplayUI.isEntertainmentOpen() }),
    toggleCabinFaucet,
    detachAndMountBike,
    dismountBike,
    rackBike,
    toggleAwning,
    setAwningExtended,
    openCarPlay,
    getAutopilot: () => ({
      status: autopilot.status, dest: autopilot.dest, stops: [...autopilot.stops],
      speedMode: autopilot.speedMode, remainingM: Math.round(autopilot.remainingM),
      nextStopName: autopilot.nextStopName, pausedStopName: autopilot.pausedStopName,
      vanX: van.x, vanZ: van.z, vanYaw: van.yaw, vanSpeed: van.speed, stage: journey.stage,
      turnSignal: van.turnSignal, autoSignal,
      collisionFrames: van.collisionFrames, boundaryHits: van.boundaryHits, lastCollisionAt: van.lastCollisionAt,
      reversing: autopilot.reversing, progressArc: Math.round(autopilot.progressArc),
      overtake: {
        phase: overtake.phase, leaderId: overtake.leaderId, dir: overtake.dir,
        leaderGapM: Number.isFinite(overtake.leaderGapM) ? Number(overtake.leaderGapM.toFixed(1)) : null,
        leaderSpeed: Number(overtake.leaderSpeed.toFixed(1)),
        oncomingGapM: Number.isFinite(overtake.oncomingGapM) ? Number(overtake.oncomingGapM.toFixed(1)) : null,
        signal: overtake.signal, passes: overtake.passes,
      },
      routePoints: autopilot.route ? autopilot.route.points.map((pt) => ({ x: Number(pt.x.toFixed(1)), z: Number(pt.z.toFixed(1)), reverse: !!pt.reverse, halt: !!pt.halt })) : [],
    }),
    debugSetTraffic: (specs: { dir: 1 | -1; z: number; speed: number; cruise?: number }[]) => coastalLife.debugSetTraffic(specs),
    getTrafficState: () => coastalLife.getTrafficState(),
    setAutopilotDest: (d: AutopilotDest) => { autopilot.dest = d; if (d === 'home' && autopilot.stops.size === 0) for (const st of HIGHWAY_STORES) autopilot.stops.add(st.id); },
    setJourneySelection: (ids: string[]) => { journey.setSelectedItems(ids); if (journey.stage === 'garage') journey.confirmGearSelection(); syncJourneyState(); return [...journey.selected]; },
    setOutfit: (ids: string[]) => { journey.outfit = new Set(ids); journey.onOutfitChange?.(ids); return [...journey.outfit]; },
    getOutfit: () => [...journey.outfit],
    chooseDestination,
    getCabinInfo: () => ({ seatedAtDinette: cabin.seatedAtDinette, lyingOnBunk: cabin.lyingOnBunk, passengerSeatFacingDinette: cabin.passengerSeatFacingDinette, panelDisplayOn: cabin.panelDisplayOn, localX: cabin.localX, localZ: cabin.localZ, localYaw: cabin.localYaw, mode: state.mode, power: { ...cabin.power }, reading: cabin.powerReading, heroVisible: hero.visible, heroPos: { x: hero.root.position.x, y: hero.root.position.y, z: hero.root.position.z }, heroScale: hero.root.scale.x }),
    getBikeInfo: () => ({ state: bike.state, present: bike.present, visible: bike.root.visible, loaded: [...journey.loaded], selected: [...journey.selected], stage: journey.stage }),
    getGamepadInfo: () => ({ connected: gpState.connected, id: gpState.id, label: gpState.label, isLogitech: gpState.isLogitech, mapping: gpState.mapping, lx: gpState.lx, ly: gpState.ly, rx: gpState.rx, ry: gpState.ry, lt: gpState.lt, rt: gpState.rt, held: [...gpState.held] }),
    setAutopilotStops: (ids: string[]) => { autopilot.stops = new Set(ids); },
    setAutopilotSpeed: (m: AutopilotSpeedMode) => { autopilot.speedMode = m; },
    startAutopilot, continueAutopilot,
    getAutoParkStalls: () => autoParkStalls().map((st) => ({ id: st.id, label: st.label, x: st.x, z: st.z, yaw: st.yaw, occupied: st.occupied })),
    aimedAutoParkStall: () => aimedAutoParkStall()?.id ?? null,
    getLastStoreWelcome: () => lastStoreWelcome,
    getCameraPosition: () => ({ x: camera.position.x, y: camera.position.y, z: camera.position.z }),
    getCameraDirection: () => { const d = new THREE.Vector3(); camera.getWorldDirection(d); return { x: d.x, y: d.y, z: d.z }; },
    getHomeParking: () => ({
      session: !!homeParkSession, paid: homeParkSession?.paid ?? null,
      feeDue: homeParkFeeDue(), fee: HOME_PARK_FEE,
      gateHold: journey.homeGateHold, gateOpen: journey.homeGateOpen01,
      inside: inHomeParking(van.x, van.z),
    }),
    payHomeParkingFee: () => payHomeParkingFee(),
    getEngineOn: () => engineOn,
    toggleEngine: () => { toggleEngine(); return engineOn; },
    getPaidParking: () => PAID_PARKING_LOTS.map((lot) => ({
      id: lot.id, name: lot.name, inside: inPaidLot(lot, van.x, van.z, van.y),
      attractionDist: Number(paidLotAttractionDist(lot).toFixed(1)),
      session: !!paidSessions.get(lot.id), paid: paidSessions.get(lot.id)?.paid ?? null, chargeable: paidSessions.get(lot.id)?.chargeable ?? null,
      feeDue: paidFeeDue(lot), total: paidTotal(lot),
      chargeKwh: Number((paidSessions.get(lot.id)?.chargeKwh ?? 0).toFixed(2)),
      chargingStallId: paidSessions.get(lot.id)?.chargingStallId ?? null,
      gateOpen: paidParking.gateOpen01(lot.id),
      battery: Number(cabin.power.batteryPercent.toFixed(1)),
      stalls: lot.stalls.map((st) => ({ id: st.id, x: st.x, z: st.z, occupied: st.occupied, charger: st.charger })),
    })),
    toggleCharging: () => toggleCharging(),
    getNearbyParkingAlert: () => nearbyParkingAlert(),
    getCoastalGate: () => ({ open01: journey.coastalGateOpen01(), entrance: COASTAL_CAMP.entrance, park: COASTAL_CAMP.park, platforms: COASTAL_CAMP.platforms }),
    payPaidParking: (id: string) => { const lot = paidLotById(id); return lot ? payPaidParking(lot) : false; },
    getDoorInfo: () => ({
      garage: journey.garageDoorOpen01(),
      familymart: journey.storeDoorOpen01('familymart'),
      seven: journey.storeDoorOpen01('seven'),
      robotClerks: journey.robotClerkCount,
      familyMartModelMeshes: journey.familyMartModelMeshes,
      sevenModelMeshes: journey.sevenModelMeshes,
      homeGate: journey.homeGateOpen01,
      coffeeArms: journey.coffeeArmCount,
    }),
    startAutoPark: (id: string) => {
      const stall = autoParkStalls().find((st) => st.id === id);
      return stall ? startAutoPark(stall) : false;
    },
    setWipers: (on: boolean) => van.setWipersOn(on),
    getWipers: () => van.wipersOn,
    getCarPlayPower: () => van.carplayPowerOn,
    openCarPlayRemote: () => { openCarPlay('music'); carplayUI.openRemote(); return carplayUI.remoteInfo(); },
    getCarPlayRemoteInfo: () => carplayUI.remoteInfo(),
    // 診斷：模擬 iPad 貼圖上傳失敗（移除所有 map），驗證平面保險色不整片黑
    debugStripMaps: () => { const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); black.needsUpdate = true; let n = 0; scene.traverse((o) => { const mesh = o as THREE.Mesh; const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]; for (const m of mats) { const sm = m as THREE.MeshStandardMaterial; if (sm && sm.map) { sm.map = black; sm.needsUpdate = true; n++; } } }); return n; },
    getCoastalLifeInfo: () => ({ ...coastalLife.getInfo(), ecology: roadsideEcology.getInfo() }),
    getPerfInfo: () => ({ pixelRatio, pixelRatioCap, fps: Math.round(perfFps), textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, programs: renderer.info.programs?.length ?? 0, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, visiblePointLights: lightBudgetStats.points, visibleSpotLights: lightBudgetStats.spots, highwayVisible: journey.highwayVisibleInfo() }),
    setCarPlayPower: (on: boolean) => van.setCarPlayPower(on),
    cancelAutopilot: () => cancelAutopilot(),
    closeCarPlay: () => carplayUI.close(),
    isCarPlayOpen: () => carplayUI.isOpen(),
    getCarPlayState,
    getMusicSource: () => audio.getMusicSourceDebug(),
    loadAllJourneyItems: () => {
      for (const item of journey.selectedItems()) {
        journey.loadItem(item.id);
        if (item.id === 'bike') bike.attachToRack();
      }
      syncJourneyState();
      return [...journey.loaded];
    },
    setTentStyle,
    cycleTentStyle,
    selectGear,
    placeCurrentGear,
    rotatePlacementOrSelected,
    getPlacedItems() {
      return camping.placedItems.map((i) => ({
        id: i.id,
        kind: i.kind,
        label: i.label,
        x: Number(i.x.toFixed(3)),
        y: Number(i.y.toFixed(3)),
        z: Number(i.z.toFixed(3)),
        yaw: Number(i.yaw.toFixed(4)),
      }));
    },
    selectCampItem,
    deselectCampItem,
    startMovingSelectedItem,
    confirmMoveSelectedItem,
    cancelMoveSelectedItem,
    deleteSelectedCampItem,
    collectNearbyFirewood() {
      let picked = 0;
      for (const fw of world.firewoodPickups) {
        if (!fw.collected && picked < 3) {
          fw.collected = true;
          fw.mesh.visible = false;
          state.firewood++;
          picked++;
        }
      }
      return state.firewood;
    },
    lightNearbyCampfire() {
      for (const cf of camping.campfires) {
        if (!cf.lit) {
          camping.igniteCampfire(cf);
          state.litCampfires = camping.campfires.filter((c) => c.lit).length;
          state.tasks.fire = true;
          return true;
        }
      }
      return false;
    },
    toggleNearbyCooking() {
      for (const st of camping.cookingStations) {
        const on = camping.toggleCookingStation(st);
        state.activeStoves = camping.cookingStations.filter((s) => s.cooking).length;
        audio.playStoveToggle(on);
        return on;
      }
      return false;
    },
    brewNearbyCoffee() {
      for (const cf of camping.coffeeStations) {
        camping.brewCoffee(cf);
        state.brewedCoffees++;
        audio.playCoffeeBrew();
        return true;
      }
      return false;
    },
    strumGuitar,
    getAudioDebug() {
      return audio.getDebugInfo();
    },
    enterDroneMode,
    exitDroneMode,
    takeDronePhoto,
    openPanoPreview,
    closePanoPreview,
    takePanoramaPhoto,
    openAlbum,
    closeAlbum,
    isAlbumOpen: () => albumUI.isOpen(),
  };

  // --- MAIN RENDER LOOP (THREE.Timer with dt <= 0.05 clamping) ---
  const timer = new THREE.Timer();
  // 動態解析度監測：每 2 秒結算一次平均幀率（跳過開場載入/編譯的
  // 前 4 秒，避免誤降）。降級立即、升級需連續 3 個好窗口，避免抖動。
  const ratioSteps = [pixelRatioCap, 1.5, 1.25, 1]
    .filter((v, i, a) => v <= pixelRatioCap && a.indexOf(v) === i)
    .sort((a, b) => b - a);
  let frameAccMs = 0;
  let frameCount = 0;
  let lastFrameAt = 0;
  let goodWindows = 0;
  const perfStartAt = performance.now() + 4000;
  const monitorPerf = (now: number): void => {
    if (lastFrameAt > 0 && now > perfStartAt) {
      frameAccMs += now - lastFrameAt;
      frameCount++;
      if (frameAccMs >= 2000 && frameCount > 0) {
        perfFps = 1000 / (frameAccMs / frameCount);
        frameAccMs = 0;
        frameCount = 0;
        const idx = ratioSteps.indexOf(pixelRatio);
        if (perfFps < 45 && idx >= 0 && idx < ratioSteps.length - 1) {
          applyPixelRatio(ratioSteps[idx + 1]);
          goodWindows = 0;
        } else if (perfFps > 57 && idx > 0) {
          goodWindows++;
          if (goodWindows >= 3) {
            applyPixelRatio(ratioSteps[idx - 1]);
            goodWindows = 0;
          }
        } else {
          goodWindows = 0;
        }
      }
    }
    lastFrameAt = now;
  };
  // 燈光預算（2026-12-21 材質消失根治）：全場常駐約 16 盞 PointLight
  // ＋3 Spot，每個 MeshStandardMaterial fragment 都要跑全部燈光，
  // 是 iPad tile GPU 與 shader 重編的主要壓力。每 0.4 秒只保留
  // 「有強度、離鏡頭夠近、最近的 8 點光＋3 聚光」進 shader；
  // 遠處商店／車庫／隧道／車廂燈熄滅（visible=false），接近時
  // 自動恢復。強度 0 的燈（吊燈／閱讀燈／大燈未開）不佔 shader。
  let budgetLights: (THREE.PointLight | THREE.SpotLight)[] = [];
  let lightBudgetAt = 0;
  let lightCollectAt = 0;
  const lightWorldPos = new THREE.Vector3();
  const applyLightBudget = (now: number): void => {
    if (now < lightBudgetAt) return;
    lightBudgetAt = now + 400;
    if (now >= lightCollectAt || budgetLights.length === 0) {
      lightCollectAt = now + 10000;
      budgetLights = [];
      scene.traverse((o) => {
        if (o instanceof THREE.PointLight || o instanceof THREE.SpotLight) budgetLights.push(o);
      });
    }
    const scored = budgetLights.map((light) => {
      light.getWorldPosition(lightWorldPos);
      const dist = lightWorldPos.distanceTo(camera.position);
      const reach = Math.max(30, (light.distance || 20) * 2.4);
      // 分段顯示隱藏的遠處商店／隧道父層裡的燈不算入預算：
      // 父層不可見的燈 Three 本來就不收進 shader，若還佔 8 盞名額
      // 會讓實際燈數變少觸發重編（2026-12-30 濱海效能分段）。
      let parentVisible = true;
      for (let p = light.parent; p; p = p.parent) {
        if (!p.visible) { parentVisible = false; break; }
      }
      return { light, dist, parentVisible, want: parentVisible && light.intensity > 0.01 && dist < reach };
    });
    // 可見燈「數量」必須恆定（2026-12-21 Mo 海岸公路卡幾秒）：
    // visible 燈數一變，Three 就重編所有材質 shader，行駛中每
    // 0.4 秒切換進出範圍的燈造成週期性數秒停頓。改為永遠保持
    // 最近 8 點光＋3 聚光 visible（想要的優先、不足用最近的補滿，
    // 強度 0／遠處燈不影響畫面），shader 燈數不再變動。
    let points = 0;
    let spots = 0;
    const ranked = scored.sort((a, b) =>
      (Number(b.want) - Number(a.want)) ||
      (Number(b.parentVisible) - Number(a.parentVisible)) ||
      (a.dist - b.dist));
    for (const e of ranked) {
      if (e.light instanceof THREE.SpotLight) { e.light.visible = spots < 3; if (e.light.visible) spots++; }
      else { e.light.visible = points < 8; if (e.light.visible) points++; }
    }
    lightBudgetStats.points = points;
    lightBudgetStats.spots = spots;
  };
  window.setInterval(() => applyLightBudget(performance.now()), 500);
  // 載入／卡頓轉圈（2026-12-21 Mo）：首幀渲染後隱藏全屏載入；
  // 之後幀間隔 >400ms（GLB 下載解碼、shader 編譯）顯示右下小
  // 徽章，連續順暢 20 幀自動消失，不擋操作（pointer-events none）。
  const spinnerEl = document.getElementById('loading-spinner');
  const spinnerText = document.getElementById('loading-spinner-text');
  let spinnerFrames = 0;
  let spinnerLastAt = performance.now();
  // interval 監看（主執行緒卡住時 interval 也會延後，恢復後第一
  // 時間顯示；卡住期間 CSS 轉圈動畫由合成器繼續轉，不會凍結）
  window.setInterval(() => {
    if (!spinnerEl) return;
    const gap = performance.now() - spinnerLastAt;
    if (spinnerFrames >= 3 && gap > 400) {
      if (spinnerText) spinnerText.textContent = '載入中，請稍等…';
      spinnerEl.classList.add('mini');
      spinnerEl.classList.remove('hidden');
    } else if (spinnerFrames >= 3 && gap <= 400 && spinnerEl.classList.contains('mini')) {
      spinnerEl.classList.add('hidden');
    }
  }, 200);
  // 影片優先模式（2026-12-22/23 Mo：電視介紹影片仍卡）：
  // 首頁暖機 3 幀（編譯 shader）後完全停模擬/停渲染；
  // 電視放大面板開著時背後 3D 完全暫停模擬/渲染（舊版 12fps 仍卡），
  // 保留最後一幀客廳畫面在面板四周，把解碼器/GPU/合成全讓給影片
  // 原生幀率。只保留電視出聲時背景音樂讓路的廉價更新。
  // 開始旅程／關面板後下一幀立即恢復全速，不改任何流程。
  let tvPanelViewportKey = '';
  const animate = (now: number) => {
    requestAnimationFrame(animate);
    spinnerFrames++;
    spinnerLastAt = now;
    if (spinnerEl && spinnerFrames === 3) spinnerEl.classList.add('hidden');
    monitorPerf(now);
    // 每幀先同步顯示盒：ResizeObserver 回呼在主執行緒忙碌時可能延後，
    // 渲染前再量一次保證這一幀 buffer/aspect 與 CSS 盒同比例，不拉伸。
    syncViewport();
    timer.update(now);
    const rawDt = timer.getDelta();
    pollHardwareGamepad();
    if (state.screen === 'title' && spinnerFrames > 3) return;
    if (journey.tvVideoOpen) {
      audio.setTvAudioAudible(journey.tvAudioAudible);
      // 面板開著期間視窗尺寸改變會清空 canvas buffer：補渲染一幀
      // 客廳背景，其餘時間完全不模擬/不渲染。
      const key = `${viewportWidth}x${viewportHeight}`;
      if (key !== tvPanelViewportKey) {
        tvPanelViewportKey = key;
        renderer.render(scene, camera);
      }
      return;
    }
    tvPanelViewportKey = '';
    applyLightBudget(now);
    const dt = Math.min(rawDt, 0.05);
    if (!paused) {
      stepSimulation(dt);
    }
    if (state.mode !== 'driving') phase2Scenery.updateGuide(0, null);
    renderer.render(scene, camera);
    // 空拍機拍照：這一幀剛渲染完、緩衝區還在，同步抓下來就是空拍機鏡頭的畫面；
    // 遙控器 UI 是 DOM，不會進照片。抓完立刻跳打卡明信片（遊戲先暫停）。
    capturePendingPhotos();
  };
  requestAnimationFrame(animate);
}

// 入口 script 被轉成 classic script 時，若放在 <head> 且沒有 defer，
// 會在 <body> 還沒解析完就執行，getElementById('game-canvas') 會拿到 null，
// WebGLRenderer 建構子讀 null.width 直接拋錯，整個遊戲起不來、主頁背景全黑。
// 等 DOM 解析完再啟動，就不管 script 怎麼載入（module / classic defer / classic 無 defer）都不會壞。
const startApp = (): void => {
  // 手機掃 QR 開啟的遙控頁（?r= 參數／#r= hash／配對碼）：只顯示手機版 CarPlay，不啟動遊戲。
  if (initCarPlayRemoteMode()) return;
  // QR 連遊戲公開連結 ?r=CODE#r=CODE 直達遙控電源頁（上方攔截）；
  // 遊戲主頁不放遙控器按鈕（2026-12-16 Mo 明確要求）。
  void bootstrap();
};
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startApp, { once: true });
} else {
  startApp();
}
