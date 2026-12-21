export type ScreenState = 'title' | 'playing' | 'gameover';
export type PlayerMode = 'driving' | 'passenger' | 'walking' | 'sitting' | 'cabin' | 'tent' | 'biking' | 'drone';
// 駕駛方向燈狀態：off 關閉 / left 左 / right 右 / hazard 雙閃（左右一起閃）
export type TurnSignalMode = 'off' | 'left' | 'right' | 'hazard';
export type GearType =
  | 'none'
  | 'tent'
  | 'lantern'
  | 'chair'
  | 'table_set'
  | 'cooking'
  | 'coffee'
  | 'campfire'
  | 'guitar'
  | 'drone'
  | 'pano360'
  | 'sleeping'
  | 'cooler'
  | 'backpack';
export type TentStyle = 'aframe' | 'dome' | 'bell';
export type TimePreset = 'dawn' | 'day' | 'sunset' | 'twilight' | 'night';
export type WeatherType = 'clear' | 'mist' | 'cloudy' | 'rain';
export type SurfaceType = 'water' | 'sand' | 'road' | 'grass';
export type BikeState = 'racked' | 'parked' | 'riding' | 'walking' | 'absent';

export interface Obstacle {
  x: number;
  z: number;
  radius: number;
  /** OBB 矩形障礙（建築牆／吧台／貨架／車身）：半寬（局部 X）與半長（局部 Z），有值時忽略 radius。 */
  hw?: number;
  hl?: number;
  /** OBB 朝向（繞 Y，車身慣例：局部 -Z 為前方）。 */
  yaw?: number;
  /** 碰撞提示標籤（路燈桿／建築…）。 */
  label?: string;
  /** 障礙物垂直範圍（下層山路護欄用）：身體高度不在範圍內不碰撞，
   *  山頂平台車輛不會被下方螺旋車道護欄隔空擋住。 */
  minY?: number;
  maxY?: number;
}

export interface CozyTasks {
  beach: boolean;
  tent: boolean;
  fire: boolean;
  guitar: boolean;
  bike: boolean;
}

export interface CabinPowerState {
  batteryPercent: number;
  solarWatts: number;
  loadWatts: number;
  solarStatus: string;
  interiorLightOn: boolean;
  interiorLightColor: string;
  interiorLightBrightness: number; // 0.05..1.0
  avPowerOn: boolean;
  faucetOn: boolean;
  doorOpen: boolean;
  waterPercent: number; // 車內清水箱 0..100（山上取水龍頭可補滿，開水龍頭會慢慢消耗）
  shorePowerOn: boolean; // 山上電源樁供電中（接上後電池充電更快）
}

export type CampItemType =
  | 'tent'
  | 'lantern'
  | 'chair'
  | 'table_set'
  | 'cooking'
  | 'coffee'
  | 'campfire'
  | 'sleeping'
  | 'cooler'
  | 'backpack';

export interface PlacedItemSummary {
  id: string;
  kind: CampItemType;
  label: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface EditingItemState {
  id: string;
  kind: CampItemType;
  label: string;
  moving: boolean;
  interactLabel: string | null;
}

export interface GameState {
  screen: ScreenState;
  score: number;
  lives: number;
  mode: PlayerMode;
  site: 'beach' | 'mountain'; // 目前所在的露營場地（沙灘 / 山上）
  journeyStage: 'none' | 'sofa' | 'living' | 'garage' | 'highway' | 'arrived' | 'returning' | 'returned'; // 第一階段旅程進度
  journeySelected: string[]; // 車庫勾選要帶出門的器材 id（單一入庫清單）
  journeySelectionOpen: boolean; // 車庫器材勾選表是否開啟
  journeyOutfitConfirmed: boolean; // 個人服裝／隨身裝備是否已確認（器材清單前置步驟）
  journeyLoaded: string[]; // 車庫清單已上車的裝備 id
  journeyCarrying: string | null; // 相容舊狀態；新流程取用即直放車上，通常為 null
  journeyDistanceKm: number; // 公路距金黃沙灘（顯示用）
  journeyPurchased: string[]; // 便利商店買到的商品（id x 數量）
  selectedGear: GearType;
  tentStyle: TentStyle;
  awningExtended: boolean;
  headlightsOn: boolean;
  turnSignal: TurnSignalMode; // 方向燈 / 雙閃燈狀態（跟車頭車尾燈號同步）
  brakeLightsOn: boolean; // 煞車燈是否亮著（踩煞車、手煞車或手動測試）
  firewood: number;
  timePreset: TimePreset;
  timeOfDay: number; // 0..1 continuous 24h cycle (0 = 00:00, 0.5 = 12:00)
  timeText: string;  // Formatted HH:MM
  weather: WeatherType;
  weatherLabel: string;
  cameraView: 'first' | 'third';
  speedKmh: number;
  locationName: string;
  placedCounts: {
    tent: number;
    lantern: number;
    chair: number;
    table_set: number;
    cooking: number;
    coffee: number;
    campfire: number;
    sleeping: number;
    cooler: number;
    backpack: number;
  };
  editingItem: EditingItemState | null;
  hoveredItemLabel: string | null;
  placementValid: boolean; // 擺放／移動預覽目前能不能放（只在擺放／移動中有意義）
  placementHint: string | null; // 放不下的原因；可以放時為 null
  litCampfires: number;
  activeStoves: number;
  brewedCoffees: number;
  guitarStrums: number;
  tasks: CozyTasks;
  cabinPower: CabinPowerState;
  bikeState: BikeState;
  tentLightOn: boolean; // 帳篷裡的營燈＋燈串開著（底部列燈光按鈕的標籤跟著它變）
  tentPadPlaced: boolean; // 目前這頂帳篷的睡墊鋪著（底部列睡墊按鈕的標籤跟著它變）
  bike: {
    x: number;
    y: number;
    z: number;
    yaw: number;
  };
  player: {
    x: number;
    y: number;
    z: number;
    yaw: number;
  };
  van: {
    x: number;
    y: number;
    z: number;
    yaw: number;
  };
}

export interface AudioDebugInfo {
  started: boolean;
  muted: boolean;
  contextState: string;
  distToOcean: number;
  oceanProximity: number;
  waveEnergy: number;
  foamEnergy: number;
  windIntensity: number;
  oceanGain: number;
  windGain: number;
  rainGain: number;
  ambientSceneGain: number;
  ambientSceneTarget: number;
  campfireGuitarActive: boolean;
  campfireGuitarGain: number;
  footstepCount: number;
  bikeBellCount: number;
  welcomeChimeCount: number;
  engineGain: number;
}

export interface GameHandle {
  state: GameState;
  sim(seconds: number): void;
  simFast(seconds: number, dt?: number, render?: boolean): void;
  pause(): void;
  resume(): void;
  setHeroGender(gender: 'man' | 'woman'): void;
  getHeroInfo(): { gender: string; heroReady: boolean; companionReady: boolean; heroVisible: boolean; companionVisible: boolean; heroPos: number[]; companionPos: number[] };
  startGame(): void;
  journeyInteract(): boolean; // 執行目前旅程提示的動作（站起來／決定出發／拿裝備／放上車／上車）
  teleportVan(x: number, z: number, yaw: number): void;
  teleportPlayer(x: number, z: number, yaw: number): void; // playtest：步行玩家傳送
  setTimePreset(preset: TimePreset): void;
  setTimeOfDay(normalizedTime: number): void;
  toggleDayNight(): TimePreset;
  setWeather(weather: WeatherType): void;
  cycleWeather(): WeatherType;
  toggleRain(): WeatherType;
  setTouchControlsEnabled(enabled: boolean): void;
  isTouchControlsEnabled(): boolean;
  openHelpModal(): void;
  closeHelpModal(): void;
  isHelpModalOpen(): boolean;
  teleportToBeach(): void;
  getNavRoute(): { destName: string; distanceM: number; onMountainRoad: boolean; arc: number };
  getDepartureItems(): string[];
  isDeparturePackOpen(): boolean;
  collectAllGear(): number;
  takeViewpointPhoto(): void;
  isGuideVisible(): boolean;
  getAlbumCount(): number;
  getCollisionInfo(): { obstacleCount: number; labels: string[]; vanCollision: string | null };
  getTerrainHeightAt(x: number, z: number): number;
  deployBikeParked(): string;
  getObstacleSample(label: string): { x: number; z: number; radius: number; hw: number | null; hl: number | null } | null;
  getLoadedGearInfo(): { id: string; zone: string; x: number; y: number; z: number; hw: number; hl: number; inside: boolean; strapVisible: boolean; visible: boolean }[];
  getMountainRoadProgress(x: number, z: number): { dist: number; arc: number; total: number; px: number; pz: number };
  getMountainLanePoint(arc: number, up: boolean): { x: number; z: number };
  mountainRoadLength: number;
  getMountainRoadHeightAtArc(arc: number): number;
  toggleOverlook(): boolean;
  isOverlookMode(): boolean;
  returnToTitle(): void;
  openPauseMenu(): void;
  isPauseMenuOpen(): boolean;
  exitVan(): void;
  enterVan(): void;
  enterPassenger(): void;
  exitPassenger(): void;
  enterFrontDoor(side: 'driver' | 'passenger'): void;
  frontDoorAlpha(side: 'driver' | 'passenger'): number;
  slidingDoorAlpha(): number;
  enterCabin(): void;
  exitCabin(): void;
  enterTent(): void;
  exitTent(): void;
  toggleCabinLight(): boolean;
  openLightPanel(): void;
  closeLightPanel(): void;
  isLightPanelOpen(): boolean;
  setCabinLightStyle(hexColor: string, brightness?: number): void;
  toggleHeadlights(): boolean;
  setHeadlightsOn(on: boolean): boolean;
  // 方向燈／雙閃／煞車燈測試（2026-12-11 駕駛座儀表板）
  setTurnSignal(mode: TurnSignalMode): void; // 直接設定方向燈：off / left / right / hazard
  toggleHazard(): void;
  toggleBrakeTest(): boolean; // 手動開關煞車燈測試（停車時也能看尾燈亮）
  toggleCabinAV(): boolean;
  toggleCabinFaucet(): boolean;
  detachAndMountBike(): boolean;
  dismountBike(): boolean;
  rackBike(): boolean;
  toggleAwning(): boolean;
  setAwningExtended(extended: boolean): void;
  openCarPlay(page: 'music' | 'nav' | 'control' | 'autopilot'): void;
  getAutopilot(): { status: string; dest: string; stops: string[]; speedMode: string; remainingM: number; nextStopName: string | null; pausedStopName: string | null; vanX: number; vanZ: number; vanYaw: number; vanSpeed: number; turnSignal: string; autoSignal: string };
  setAutopilotDest(d: 'beach' | 'mountain' | 'home'): void;
  setAutopilotStops(ids: string[]): void;
  setAutopilotSpeed(m: 'slow' | 'normal' | 'fast'): void;
  startAutopilot(): void;
  continueAutopilot(): void;
  getAutoParkStalls(): { id: string; label: string; x: number; z: number; yaw: number; occupied: boolean }[];
  aimedAutoParkStall(): string | null;
  getLastStoreWelcome(): string;
  startAutoPark(id: string): boolean;
  getHomeParking(): { session: boolean; paid: boolean | null; feeDue: boolean; fee: number; gateHold: boolean; gateOpen: number; inside: boolean };
  payHomeParkingFee(): boolean;
  setWipers(on: boolean): boolean;
  getWipers(): boolean;
  getCarPlayPower(): boolean;
  setCarPlayPower(on: boolean): boolean;
  openCarPlayRemote(): { room: string; url: string; connected: boolean; clients: number; status: string };
  getCarPlayRemoteInfo(): { room: string; url: string; hostKind: string; connected: boolean; clients: number; status: string };
  getPerfInfo(): { pixelRatio: number; pixelRatioCap: number; fps: number };
  cancelAutopilot(): void;
  closeCarPlay(): void;
  isCarPlayOpen(): boolean;
  getCarPlayState(): unknown;
  getMusicSource(): unknown;
  loadAllJourneyItems(): string[];
  setJourneySelection(ids: string[]): string[];
  setOutfit(ids: string[]): string[];
  getOutfit(): string[];
  chooseDestination(destId: string): boolean;
  getCabinInfo(): { seatedAtDinette: boolean; localX: number; localZ: number; localYaw: number; mode: string };
  getBikeInfo(): { state: string; present: boolean; visible: boolean; loaded: string[]; selected: string[]; stage: string };
  getGamepadInfo(): { connected: boolean; id: string; label: string; isLogitech: boolean; mapping: string; lx: number; ly: number; rx: number; ry: number; lt: number; rt: number; held: string[] };
  setTentStyle(style: TentStyle): void;
  cycleTentStyle(): TentStyle;
  selectGear(gear: GearType): void;
  placeCurrentGear(): boolean;
  rotatePlacementOrSelected(deltaDeg?: number): boolean;
  getPlacedItems(): PlacedItemSummary[];
  selectCampItem(idOrIndex?: string | number): boolean;
  deselectCampItem(): void;
  startMovingSelectedItem(): boolean;
  confirmMoveSelectedItem(): boolean;
  cancelMoveSelectedItem(): void;
  deleteSelectedCampItem(): boolean;
  collectNearbyFirewood(): number;
  lightNearbyCampfire(): boolean;
  toggleNearbyCooking(): boolean;
  brewNearbyCoffee(): boolean;
  strumGuitar(chordIdx?: number): void;
  getAudioDebug(): AudioDebugInfo;
  // 大疆空拍機／360 度環景相機／相簿（2026-12-11 新增器材）
  enterDroneMode(): void;
  exitDroneMode(returnHome?: boolean): void;
  takeDronePhoto(): void;
  openPanoPreview(): void;
  closePanoPreview(): void;
  takePanoramaPhoto(): void;
  openAlbum(): void;
  closeAlbum(): void;
  isAlbumOpen(): boolean;
  // 人物全域碰撞測試（2026-12-15）
  isPersonBlockedAt(x: number, z: number): boolean;
  getPersonCollision(): {
    heroBlocked: boolean; companionBlocked: boolean;
    playerX: number; playerZ: number;
  };
  getObstacleSample(label: string): {
    x: number; z: number; radius: number;
    hw: number | null; hl: number | null;
  } | null;
}

declare global {
  interface Window {
    game?: GameHandle;
    pillowfort?: {
      storage?: {
        get?: (key: string) => Promise<unknown>;
        set?: (key: string, value: unknown) => Promise<void>;
      };
      gamepad?: {
        setControls: (controls: unknown) => void;
      };
    };
  }
}
