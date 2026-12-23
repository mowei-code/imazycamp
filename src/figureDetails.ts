import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { applyTextureFallback, prepareTextureForIPad } from './materialFallback';

// ---------------------------------------------------------------------------
// 卡通人物共用細節：臉、手、鞋子、上衣裝飾。
// 同時用在 playerFigure.ts（站立人物：空拍機遙控器／單手舉自拍棒）和
// bike.ts（單車騎士）。兩邊都是同一個畫風（薄荷綠／米白／陶土色／膚色、
// 扁平著色低多邊形），關節結構和動畫驅動都不在這裡，改細節不會動到動畫。
// 人物面朝 -Z，前方是 -Z。
// ---------------------------------------------------------------------------

export const FIG_MINT = 0x6fae9c;
export const FIG_MINT_DARK = 0x4f8a7a;
export const FIG_CREAM = 0xf2e8d5;
export const FIG_CREAM_DARK = 0xd9c9a8;
export const FIG_TERRA = 0xc97b5a;
export const FIG_TERRA_DARK = 0xb06a4c;
export const FIG_SKIN = 0xe8b98a;
export const FIG_HAIR = 0x5b4636;
export const FIG_DARK = 0x2e2a26;

export function flatMat(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true });
}

export interface FaceOptions {
  hair: boolean; // 有頭髮（站立人物）；安全帽的騎士不加，頭髮和耳朵會被帽子蓋住
  brows: boolean; // 眉毛；安全帽的騎士不加，眉毛位置剛好被帽沿蓋住
}

/**
 * 細緻的臉：眼白＋瞳孔＋高光、眉毛、鼻子、微笑嘴、耳朵、
 * 有層次的頭髮（髮蓋＋前額劉海＋兩側髮束）。
 * (cx, cy, cz) 是頭中心，r 是頭半徑。
 */
export function buildFace(
  parent: THREE.Object3D,
  cx: number,
  cy: number,
  cz: number,
  r: number,
  opts: FaceOptions
): void {
  const skin = flatMat(FIG_SKIN);
  const dark = flatMat(FIG_DARK);
  const hairMat = flatMat(FIG_HAIR);
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, flatShading: true });
  const mouthMat = flatMat(0x8a4a3a);

  const add = (mesh: THREE.Mesh, x: number, y: number, z: number): THREE.Mesh => {
    mesh.position.set(cx + x, cy + y, cz + z);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  };

  for (const sx of [-1, 1]) {
    // 眼白
    const eyeWhite = new THREE.Mesh(new THREE.SphereGeometry(r * 0.17, 10, 8), white);
    eyeWhite.scale.set(1, 1.15, 0.6);
    add(eyeWhite, sx * 0.35 * r, 0.1 * r, -0.9 * r);
    // 瞳孔
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(r * 0.085, 8, 6), dark);
    add(pupil, sx * 0.35 * r, 0.1 * r, -0.97 * r);
    // 眼睛高光
    const highlight = new THREE.Mesh(new THREE.SphereGeometry(r * 0.032, 6, 4), white);
    add(highlight, sx * 0.35 * r - 0.03 * r, 0.1 * r + 0.04 * r, -1.045 * r);
    // 眉毛（內側微微下垂，看起來溫和）
    if (opts.brows) {
      const brow = new THREE.Mesh(new THREE.BoxGeometry(r * 0.3, r * 0.05, r * 0.03), hairMat);
      brow.rotation.z = -sx * 0.12;
      add(brow, sx * 0.34 * r, 0.38 * r, -0.875 * r);
    }
    // 耳朵
    if (opts.hair) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(r * 0.1, 8, 6), skin);
      ear.scale.set(0.4, 0.65, 0.55);
      add(ear, sx * 1.0 * r, -0.02 * r, 0);
    }
  }

  // 鼻子：小小的圓錐，朝前下方
  const nose = new THREE.Mesh(new THREE.ConeGeometry(r * 0.11, r * 0.22, 8), skin);
  nose.rotation.x = -Math.PI / 2 - 0.3;
  add(nose, 0, -0.12 * r, -0.95 * r);

  // 微笑的嘴：下半圓弧
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(r * 0.15, r * 0.022, 6, 14, Math.PI), mouthMat);
  mouth.rotation.z = Math.PI;
  add(mouth, 0, -0.4 * r, -0.92 * r);

  if (opts.hair) {
    // 頭髮：髮蓋（半球，往後傾，露出臉）＋前額三撮劉海＋兩側髮束
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(r * 1.02, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
      hairMat
    );
    cap.rotation.x = 0.35;
    add(cap, 0, 0.16 * r, 0.12 * r);
    for (const fx of [-0.32, 0, 0.32]) {
      const fringe = new THREE.Mesh(new THREE.SphereGeometry(r * 0.2, 8, 6), hairMat);
      add(fringe, fx * r, (fx === 0 ? 0.56 : 0.5) * r, -0.78 * r);
    }
    for (const sx of [-1, 1]) {
      const tuft = new THREE.Mesh(new THREE.SphereGeometry(r * 0.15, 8, 6), hairMat);
      add(tuft, sx * 0.88 * r, 0, -0.3 * r);
    }
  }
}

/**
 * 細緻的手：手掌＋四根微捲的手指＋拇指，握遙控器、握自拍棒、
 * 握車把時看得出是真的握住，不再是一顆圓球。
 * isRight：右手（拇指在 -X 側），左手相反。手指朝前方微捲。
 */
export function buildHand(isRight: boolean): THREE.Group {
  const skin = flatMat(FIG_SKIN);
  const g = new THREE.Group();
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), skin);
  palm.scale.set(1, 1.15, 0.72);
  palm.castShadow = true;
  g.add(palm);
  for (let i = 0; i < 4; i++) {
    const finger = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0075, 0.045, 8), skin);
    finger.position.set(-0.024 + i * 0.016, -0.055, -0.012);
    finger.rotation.x = 0.55;
    finger.castShadow = true;
    g.add(finger);
  }
  const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.008, 0.035, 8), skin);
  thumb.position.set(isRight ? -0.042 : 0.042, -0.02, -0.012);
  thumb.rotation.z = isRight ? -0.7 : 0.7;
  thumb.rotation.x = 0.3;
  thumb.castShadow = true;
  g.add(thumb);
  return g;
}

/** 鞋子細節：深色鞋底、鞋帶、鞋頭加固。w/h/d 是鞋子盒子的尺寸。 */
export function addShoeDetails(shoe: THREE.Mesh, w: number, h: number, d: number): void {
  const soleMat = flatMat(0x3a3230);
  const laceMat = flatMat(0xf5f1e6);
  const sole = new THREE.Mesh(new THREE.BoxGeometry(w + 0.012, 0.016, d + 0.02), soleMat);
  sole.position.set(0, -h / 2 - 0.004, 0.005);
  sole.castShadow = true;
  shoe.add(sole);
  for (const lz of [-0.055, -0.025, 0.005]) {
    const lace = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.006, 0.013), laceMat);
    lace.position.set(0, h / 2 + 0.002, lz);
    shoe.add(lace);
  }
  const toe = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, h * 0.5, 0.02), soleMat);
  toe.position.set(0, -h * 0.1, -d / 2 + 0.005);
  shoe.add(toe);
}

/**
 * 上衣細節：領口、脖子、胸前口袋＋口袋蓋、拉鍊線。
 * cy 是上衣膠囊中心高度，frontZ 是上衣前方表面（負值，面朝 -Z）。
 */
export function addShirtDetails(parent: THREE.Object3D, cy: number, frontZ: number): void {
  const cream = flatMat(FIG_CREAM);
  // 脖子：連接頭和上衣
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.09, 10), flatMat(FIG_SKIN));
  neck.position.set(0, cy + 0.28, 0);
  parent.add(neck);
  // 領口：扁平的圓環，貼著肩膀，不會像游泳圈一樣浮在脖子外面
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.022, 8, 16), cream);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, cy + 0.21, 0);
  collar.castShadow = true;
  parent.add(collar);
  // 胸前口袋＋口袋蓋
  const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.11, 0.02), cream);
  pocket.position.set(0.08, cy + 0.06, frontZ - 0.008);
  parent.add(pocket);
  const flap = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 0.022), flatMat(FIG_CREAM_DARK));
  flap.position.set(0.08, cy + 0.1, frontZ - 0.009);
  parent.add(flap);
  // 拉鍊線
  const zip = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.3, 0.01), flatMat(FIG_MINT_DARK));
  zip.position.set(0, cy, frontZ - 0.004);
  parent.add(zip);
}

/** 短褲細節（站立人物用，位置固定）：兩側口袋蓋＋褲襠線。 */
export function addShortsDetails(parent: THREE.Object3D, cx: number, cy: number, cz: number): void {
  const mat = flatMat(FIG_CREAM_DARK);
  for (const sx of [-1, 1]) {
    const flap = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.07, 0.09), mat);
    flap.position.set(cx + sx * 0.19, cy + 0.01, cz + 0.02);
    parent.add(flap);
  }
  const fly = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.08, 0.01), mat);
  fly.position.set(cx, cy + 0.02, cz - 0.146);
  parent.add(fly);
}

/** 短褲細節（單車騎士用）：群組原點＝臀部中心，每幀跟著臀部走。 */
export function buildShortsDetailGroup(): THREE.Group {
  const g = new THREE.Group();
  addShortsDetails(g, 0, 0, 0);
  return g;
}

// ---------------------------------------------------------------------------
// 現成 GLB 骨架人物（授權乾淨的 CC0 / CC-BY 模型，取代程式建的簡單人物）。
// 模型來源與授權見 README.md「使用的第三方模型」。
// ---------------------------------------------------------------------------

/** 遊戲內授權標示用的文字（主頁／操作說明接入時直接引用這裡的字串）。 */
export const MODEL_CREDITS =
  '男女主角模型：Ara 3D Gen（https://ara3dgen.com/）以 MakeHuman CC0 資料集產生的年輕男女，CC0；' +
  '其他人物模型："Road Cyclist"、"Footballer" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0；' +
  '單車模型："Mountain Bike" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0（車架改色）；' +
  '機器人模型："Humanoid Robot"、"Industrial Robot Arm" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0（改色／加 MAZY AI 胸屏）；' +
  '棒球帽模型："Black Baseball Cap" by Mint (https://mint.gg/free-3d-models/black-baseball-cap), CC0（減面／改色）；' +
  '停放車輛模型："Hot Hatchback"、"Luxury SUV" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0（減面／改色）';

/** 雙骨 IK（在 YZ 平面解膝蓋／手肘），跟 bike.ts 的 solveKnee 同一個做法。 */
export function solveKnee2D(
  hip: THREE.Vector3,
  foot: THREE.Vector3,
  l1: number,
  l2: number,
  bendSign: number,
  out: THREE.Vector3
): void {
  const dz = foot.z - hip.z;
  const dy = foot.y - hip.y;
  const dist = Math.hypot(dz, dy) || 0.001;
  const clamped = THREE.MathUtils.clamp(dist, 0.05, l1 + l2 - 0.01);
  const uz = dz / dist;
  const uy = dy / dist;
  const cosA = THREE.MathUtils.clamp(
    (l1 * l1 + clamped * clamped - l2 * l2) / (2 * l1 * clamped),
    -1,
    1
  );
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  let pz = -uy;
  let py = uz;
  if (Math.sign(pz) !== bendSign) {
    pz = -pz;
    py = -py;
  }
  out.set(
    hip.x + (foot.x - hip.x) * 0.5,
    hip.y + (uy * cosA + py * sinA) * l1,
    hip.z + (uz * cosA + pz * sinA) * l1
  );
}

/** 骨架關節的目標位置（人物本地座標：原點在地面、面朝 -Z）。 */
export interface RigPoseTargets {
  hip: THREE.Vector3;
  shoulderL: THREE.Vector3;
  shoulderR: THREE.Vector3;
  elbowL: THREE.Vector3;
  elbowR: THREE.Vector3;
  handL: THREE.Vector3;
  handR: THREE.Vector3;
  kneeL: THREE.Vector3;
  kneeR: THREE.Vector3;
  footL: THREE.Vector3;
  footR: THREE.Vector3;
}

/**
 * 帶骨架的 GLB 人物：用關節目標位置去轉骨頭，而不是擺程式建的幾何體。
 * 模型本身面朝 +Z、原點在地面；掛進人物群組時群組要轉 180 度（rotation.y = PI），
 * 讓模型面朝人物的 -Z 前方。pose() 吃的目標位置是「人物本地座標」
 * （面朝 -Z），內部會自己轉成模型座標。
 *
 * 做法：臀部骨頭先擺到目標位置＋身體前傾角（整個上半身跟著傾），
 * 手臂和腿再用「靜止方向 → 目標方向」的對齊四元數去轉每一根骨頭，
 * 父骨頭轉完才算子骨頭，所以手肘／膝蓋永遠接得上。
 */
/** 各模型骨名 → 遊戲正規骨名（vinish 17 骨／Ara Mixamo 骨共用）。 */
const BONE_ALIASES: Record<string, string> = {
  Spine2: 'Chest',
  LeftShoulder: 'Shoulder_L', RightShoulder: 'Shoulder_R',
  LeftArm: 'UpperArm_L', RightArm: 'UpperArm_R',
  LeftForeArm: 'LowerArm_L', RightForeArm: 'LowerArm_R',
  LeftHand: 'Hand_L', RightHand: 'Hand_R',
  LeftUpLeg: 'UpperLeg_L', RightUpLeg: 'UpperLeg_R',
  LeftLeg: 'LowerLeg_L', RightLeg: 'LowerLeg_R',
  LeftFoot: 'Foot_L', RightFoot: 'Foot_R',
};

export class RiggedFigure {
  public readonly group: THREE.Group;
  public ready = false;

  /** 靜止姿勢量到的肢段長度（公尺），給 IK 用。 */
  public thighLen = 0.43;
  public shinLen = 0.43;
  public upperArmLen = 0.3;
  public forearmLen = 0.28;
  /** 靜止姿勢的臀部高度、臀寬、肩寬、肩膀比臀部高多少。 */
  public hipHeight = 0.92;
  public hipHalfWidth = 0.13;
  public shoulderHalfWidth = 0.21;
  public shoulderHeight = 0.46;

  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<string, THREE.AnimationAction>();
  private currentClip = '';
  private bones = new Map<string, THREE.Bone>();
  private allBones: THREE.Bone[] = [];
  private canonicalOf = new Map<THREE.Bone, string>();
  private restLocalByBone = new Map<THREE.Bone, THREE.Quaternion>();
  private restPos = new Map<string, THREE.Vector3>();
  private restWorldQuat = new Map<string, THREE.Quaternion>();
  private restLocalQuat = new Map<string, THREE.Quaternion>();
  private worldQuat = new Map<string, THREE.Quaternion>();
  private meshes: THREE.Object3D[] = [];

  private tmpQ = new THREE.Quaternion();
  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private tmpV3 = new THREE.Vector3();

  private constructor(group: THREE.Group) {
    this.group = group;
  }

  /**
   * 載入 GLB 骨架人物。recolor 是材質名稱 → 新顏色的對照表，
   * 換色的材質會拿掉貼圖、改成扁平單色（跟遊戲畫風一致）。
   */
  /** 同一 GLB 只載入一份貼圖／材質，之後用骨架複製共用（Mo 2026-12-15
   *  iPad 車庫夜晚男女主角全身變紫：主角＋同伴＋單車騎士各載一份
   *  17 張貼圖，iPad 貼圖記憶體吃緊時 baseColor 沒上 GPU，只剩白色
   *  factor 被夜晚藍光染成紫色。共用一份＋拿掉法線／粗糙度貼圖
   *  減負擔，再給衣物材質一個淡色 factor 當保險，貼圖就算沒上，
   *  皮膚／衣服／頭髮也還是自己的顏色，不會整個人變紫）。 */
  private static gltfCache = new Map<string, Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>>();

  public static async load(
    url: string,
    recolor: Record<string, number>
  ): Promise<RiggedFigure> {
    let cached = RiggedFigure.gltfCache.get(url);
    if (!cached) {
      cached = new GLTFLoader().loadAsync(url).then((g) => ({
        scene: g.scene as THREE.Group,
        animations: g.animations,
      }));
      RiggedFigure.gltfCache.set(url, cached);
    }
    const gltf = await cached;
    const group = cloneSkinned(gltf.scene) as THREE.Group;
    const rig = new RiggedFigure(group);
    const isHero = url.includes('hero_');
    const isWoman = url.includes('hero_woman');
    // 衣物／頭髮的保險色（淡色，與貼圖相乘只會讓顏色更飽和一點；
    // 貼圖若沒上 GPU，靠它保持薄荷／陶土上衣、卡其／牛仔褲、棕髮）。
    // 亞洲東方人（2026-12-22 Mo：不要白人）：皮膚貼圖本是
    // skin_young_asian，但舊保險色偏白、頭髮紅棕＋淺棕 emissive
    // 洗成白人感。改暖黃膚色、黑棕髮、深眉睫，保險色同步，
    // 貼圖失效時也維持東方人膚色髮色，不變白不變黑。
    const heroTint: Record<string, number> = {
      Skin: 0xe9b98d,
      'Skin details': 0xe9b98d,
      Hair: 0x2b211b,
      'Resort shirt': isWoman ? 0xf0c4ae : 0xbfe3d6,
      'Fatigue pants': isWoman ? 0xaec6d8 : 0xe8dcc0,
      Belt: 0xa9825f,
      'Sneaker leather': 0xf2ead8,
    };
    const seenMats = new Set<THREE.Material>();

    group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh || (o as THREE.SkinnedMesh).isSkinnedMesh) {
        const mesh = o as THREE.Mesh;
        mesh.castShadow = true;
        rig.meshes.push(mesh);
        const needsOwnMats = Object.keys(recolor).length > 0 || isHero; // 主角材質各自複本，不共用被改黑
        if (needsOwnMats) {
          mesh.material = Array.isArray(mesh.material)
            ? mesh.material.map((m) => m.clone())
            : (mesh.material as THREE.Material).clone();
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const mat = m as THREE.MeshStandardMaterial;
          if (!mat || seenMats.has(mat)) continue;
          seenMats.add(mat);
          if (recolor[mat.name] !== undefined) {
            mat.color.setHex(recolor[mat.name]);
            mat.map = null;
            mat.metalness = 0;
            mat.roughness = 0.85;
          } else if (isHero) {
            // 主角只留 baseColor：法線／金屬粗糙度貼圖在遊戲尺度
            // 看不出來，卻多吃一倍貼圖記憶體與 texture unit。
            mat.normalMap = null;
            mat.roughnessMap = null;
            mat.metalnessMap = null;
            mat.metalness = 0;
            if (heroTint[mat.name] !== undefined) {
              // 不要用保險色乘掉衣服／皮膚貼圖，否則 iPad 上只剩扁平
              // 色塊（2026-12-19 Mo：人物材質不見）。貼圖存在時以
              // 貼圖為準並用同一張圖自發光；無貼圖才用保險色。
              if (mat.map) {
                // 保險色與貼圖解耦（2026-12-20 Mo：人物又全黑）：
                // 舊版 emissiveMap 用同一張貼圖，iPad 貼圖上傳失敗
                // 時漫反射與自發光一起黑。改用已知膚色／衣色作
                // 平面自發光底色，貼圖正常時細節由漫反射呈現。
                // 保留 GLB 原始 baseColorFactor（尤其 Skin/Mouth/Teeth
                // 的暖色乘數）；舊版改白色會把膚色與五官洗淡，看起來
                // 像材質不見。平面保險色只作低強度底色，不蓋貼圖細節。
                mat.emissive.setHex(heroTint[mat.name]);
                mat.emissiveMap = null;
                mat.emissiveIntensity = mat.name === 'Hair' ? 0.32 : 0.18; // 夜雨底色下限
                // 貼圖乘數：膚色暖黃、頭髮壓成黑棕（紅棕髮是白人感主因）
                if (mat.name === 'Skin' || mat.name === 'Skin details') mat.color.setHex(0xf0c49c);
                if (mat.name === 'Hair') mat.color.setHex(0x55453a);
                applyTextureFallback(mat, heroTint[mat.name]);
              } else {
                mat.color.setHex(heroTint[mat.name]);
                mat.emissive.setHex(heroTint[mat.name]);
                mat.emissiveIntensity = 0.55;
              }
            } else if (mat.color.getHex() === 0x000000) {
              mat.color.setHex(0xffffff);
            }
            mat.roughness = Math.min(mat.roughness, 0.9);
            if (mat.map) {
              prepareTextureForIPad(mat.map); // 關 mipmap／anisotropy=1，避免 iPad 貼圖壓力回歸
              if (heroTint[mat.name] === undefined) {
                // 眼睛／牙齒／舌頭／眉毛等小材質同樣解耦保險
                const smallFallback: Record<string, number> = {
                  Eyes: 0xf5f2ea, Teeth: 0xf2ead8, Tongue: 0xc96a6a,
                  Mouth: 0x8a4a42, Eyebrows: 0x2b211a, Eyelashes: 0x1f1a16,
                };
                mat.emissive.setHex(smallFallback[mat.name] ?? 0xd8c8b8);
                mat.emissiveMap = null;
                applyTextureFallback(mat, smallFallback[mat.name] ?? 0xd8c8b8);
                mat.emissiveIntensity = Math.max(mat.emissiveIntensity, 0.16);
                if (mat.color.getHex() === 0x000000) mat.color.setHex(0xffffff);
              }
            }
            mat.needsUpdate = true;
          }
        }
      }
      if ((o as THREE.Bone).isBone) {
        const bone = o as THREE.Bone;
        rig.allBones.push(bone);
        // 骨名正規化：vinish 17 骨（UpperArm_L…）與 Ara/MakeHuman
        // Mixamo 骨名（LeftArm…）共用同一套 IK／配件掛點。
        const canon = BONE_ALIASES[o.name] ?? o.name;
        rig.canonicalOf.set(bone, canon);
        if (!rig.bones.has(canon)) rig.bones.set(canon, bone);
      }
    });

    // 東方臉型微調：頭骨略寬、略扁（圓臉），幅度小不影響帽子／
    // 墨鏡掛點與脖子接合；動畫只驅動旋轉，scale 不會被覆寫。
    if (isHero) {
      const headBone = rig.bones.get('Head');
      if (headBone) headBone.scale.set(1.05, 0.98, 0.95);
    }

    // 量靜止姿勢：關節位置、世界朝向、肢段長度。
    group.updateMatrixWorld(true);
    const wp = new THREE.Vector3();
    const wq = new THREE.Quaternion();
    for (const bone of rig.allBones) {
      rig.restLocalByBone.set(bone, bone.quaternion.clone());
    }
    for (const [name, bone] of rig.bones) {
      bone.getWorldPosition(wp);
      rig.restPos.set(name, wp.clone());
      bone.getWorldQuaternion(wq);
      rig.restWorldQuat.set(name, wq.clone());
      rig.restLocalQuat.set(name, bone.quaternion.clone());
    }
    const at = (n: string): THREE.Vector3 => rig.restPos.get(n) ?? new THREE.Vector3();
    const dist = (a: string, b: string): number => at(a).distanceTo(at(b));
    rig.thighLen = dist('UpperLeg_L', 'LowerLeg_L') || rig.thighLen;
    rig.shinLen = dist('LowerLeg_L', 'Foot_L') || rig.shinLen;
    rig.upperArmLen = dist('UpperArm_L', 'LowerArm_L') || rig.upperArmLen;
    rig.forearmLen = dist('LowerArm_L', 'Hand_L') || rig.forearmLen;
    rig.hipHeight = at('Hips').y || rig.hipHeight;
    rig.hipHalfWidth = Math.abs(at('UpperLeg_L').x) || rig.hipHalfWidth;
    rig.shoulderHalfWidth = Math.abs(at('UpperArm_L').x) || rig.shoulderHalfWidth;
    rig.shoulderHeight = at('UpperArm_L').y - at('Hips').y || rig.shoulderHeight;
    // 模型內建 Idle/Walk/Run 真人動畫（2026-12-15 Mo：走路姿勢醜陋，
    // 程序 IK 步態改用模型自帶的正常人步態，IK 只留開車／坐下等互動姿勢）。
    rig.mixer = new THREE.AnimationMixer(group);
    for (const clip of gltf.animations) {
      const action = rig.mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      rig.actions.set(clip.name, action);
    }
    rig.ready = true;
    return rig;
  }

  /** 靜止姿勢的某個關節位置（模型座標，複本）。 */
  public restJoint(name: string): THREE.Vector3 {
    return (this.restPos.get(name) ?? new THREE.Vector3()).clone();
  }

  /** 播內建動畫（Idle/Walk/Run），切換時交叉淡入，timeScale 跟移動速度同步防滑步。 */
  public playClip(name: string, dt: number, timeScale = 1): boolean {
    const action = this.actions.get(name);
    if (!this.mixer || !action) return false;
    if (this.currentClip !== name) {
      const prev = this.actions.get(this.currentClip);
      action.reset().setEffectiveWeight(1).play();
      if (prev && prev !== action) prev.crossFadeTo(action, 0.18, false);
      this.currentClip = name;
    }
    action.timeScale = timeScale;
    this.mixer.update(dt);
    return true;
  }

  /** 把配件掛到骨頭上（臉部 3D 五官跟頭走，座標是模型空間、面朝 +Z）。 */
  public attachToBone(name: string, obj: THREE.Object3D): boolean {
    const bone = this.bones.get(name);
    if (!bone) return false;
    // 配件座標以「模型空間軸向、原點在骨頭」設計；骨頭本身的靜止
    // 朝向各模型不同（Ara 頭骨就轉了約 28°），先掛一層反向補償的
    // holder，配件才不會跟著骨頭靜止朝向歪掉／漂移。
    const holder = new THREE.Group();
    const restW = this.restWorldQuat.get(name);
    if (restW) holder.quaternion.copy(restW).invert();
    holder.add(obj);
    bone.add(holder);
    return true;
  }

  /** 顯示／隱藏整個人物。 */
  public setVisible(show: boolean): void {
    for (const m of this.meshes) m.visible = show;
  }

  /** 人物本地座標（面朝 -Z）→ 模型座標（面朝 +Z）：x、z 取反。 */
  private toModel(v: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    return out.set(-v.x, v.y, -v.z);
  }

  /** 把一根骨頭的模型空間朝向記下來（父骨頭的朝向要先算好，子骨頭才接得上）。 */
  private noteModelQuat(name: string, modelQuat: THREE.Quaternion): void {
    this.worldQuat.set(name, modelQuat.clone());
  }

  /**
   * 用關節目標位置擺姿勢。t 是人物本地座標（面朝 -Z），
   * lean 是身體前傾角（弧度，>0 往前傾，跟舊程式 torsoGroup.rotation.x = -lean 同義）。
   * 所有的朝向都在「模型群組本地」空間算（模型面朝 +Z），不吃場景的世界朝向，
   * 所以人物群組怎麼轉、掛在哪裡都不影響。
   */
  public pose(t: RigPoseTargets, lean: number): void {
    if (!this.ready) return;
    if (this.currentClip) {
      this.mixer?.stopAllAction();
      this.currentClip = '';
    }
    const hips = this.bones.get('Hips');
    if (!hips) return;
    // 先全部回到靜止姿勢，避免動畫 clip 殘留（Spine1／肩骨／腳趾等
    // IK 沒管到的骨頭會停在上一段動畫的位置，造成姿勢歪斜）。
    for (const bone of this.allBones) {
      const rest = this.restLocalByBone.get(bone);
      if (rest) bone.quaternion.copy(rest);
    }
    this.worldQuat.clear();

    // 1) 臀部：擺到目標位置，整個上半身照前傾角轉（脊椎／胸／脖子／頭跟著走）。
    //    人物本地往前傾是繞 X 軸 -lean；模型面朝 +Z，同樣的往前傾是繞 X 軸 +lean。
    this.toModel(t.hip, this.tmpV);
    hips.position.copy(this.tmpV);
    this.tmpQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), lean);
    // 期望的模型空間朝向＝前傾 × 靜止世界朝向（Ara 臀骨靜止朝向非單位，
    // 不能直接拿局部四元數當模型朝向，否則身體會歪）。
    const hipsDesired = this.tmpQ.clone()
      .multiply(this.restWorldQuat.get('Hips') ?? new THREE.Quaternion());
    hips.quaternion.copy(hipsDesired);
    this.noteModelQuat('Hips', hipsDesired);

    // 2) 脊椎鏈／肩骨／脖子／頭：保持靜止局部朝向，跟著臀部前傾走。
    for (const name of ['Spine', 'Spine1', 'Chest', 'Shoulder_L', 'Shoulder_R', 'Neck', 'Head']) {
      const bone = this.bones.get(name);
      if (!bone || !bone.parent) continue;
      const local = this.restLocalQuat.get(name) ?? new THREE.Quaternion();
      bone.quaternion.copy(local);
      const parentCanon = this.canonicalOf.get(bone.parent as THREE.Bone)
        ?? (bone.parent as THREE.Bone).name;
      const parentQ = this.worldQuat.get(parentCanon) ?? new THREE.Quaternion();
      this.noteModelQuat(name, parentQ.clone().multiply(local));
    }

    // 3) 手臂和腿：每根骨頭對齊「靜止方向 → 目標方向」。
    const align = (boneName: string, parentName: string, fromJoint: string, toJoint: string, from: THREE.Vector3, to: THREE.Vector3): void => {
      const bone = this.bones.get(boneName);
      if (!bone) return;
      const restFrom = this.restPos.get(fromJoint);
      const restTo = this.restPos.get(toJoint);
      if (!restFrom || !restTo) return;
      // 靜止方向（模型空間）。
      this.tmpV.subVectors(restTo, restFrom).normalize();
      // 目標方向（人物本地 → 模型空間）。
      this.toModel(from, this.tmpV2);
      this.toModel(to, this.tmpV3);
      this.tmpV3.subVectors(this.tmpV3, this.tmpV2).normalize();
      const qAlign = new THREE.Quaternion().setFromUnitVectors(this.tmpV, this.tmpV3);
      const restW = this.restWorldQuat.get(boneName) ?? new THREE.Quaternion();
      const desired = qAlign.multiply(restW);
      const parentW = this.worldQuat.get(parentName) ?? new THREE.Quaternion();
      const local = parentW.clone().invert().multiply(desired);
      bone.quaternion.copy(local);
      this.noteModelQuat(boneName, desired);
    };

    align('UpperLeg_L', 'Hips', 'UpperLeg_L', 'LowerLeg_L', t.hip, t.kneeL);
    align('LowerLeg_L', 'UpperLeg_L', 'LowerLeg_L', 'Foot_L', t.kneeL, t.footL);
    align('UpperLeg_R', 'Hips', 'UpperLeg_R', 'LowerLeg_R', t.hip, t.kneeR);
    align('LowerLeg_R', 'UpperLeg_R', 'LowerLeg_R', 'Foot_R', t.kneeR, t.footR);
    align('UpperArm_L', this.bones.has('Shoulder_L') ? 'Shoulder_L' : 'Chest', 'UpperArm_L', 'LowerArm_L', t.shoulderL, t.elbowL);
    align('LowerArm_L', 'UpperArm_L', 'LowerArm_L', 'Hand_L', t.elbowL, t.handL);
    align('UpperArm_R', this.bones.has('Shoulder_R') ? 'Shoulder_R' : 'Chest', 'UpperArm_R', 'LowerArm_R', t.shoulderR, t.elbowR);
    align('LowerArm_R', 'UpperArm_R', 'LowerArm_R', 'Hand_R', t.elbowR, t.handR);

    // 手掌／腳掌：跟著前臂／小腿走，不另外轉。
    for (const name of ['Hand_L', 'Hand_R', 'Foot_L', 'Foot_R']) {
      const bone = this.bones.get(name);
      if (bone) bone.quaternion.copy(this.restLocalQuat.get(name) ?? new THREE.Quaternion());
    }
  }
}
