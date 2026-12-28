import * as THREE from 'three';
import type { BikeState, Obstacle } from './types';
import { getShoreZ, getSurfaceHeight, getTerrainNormal, WORLD_HALF } from './terrain';
import { findFreeSpot, moveWithCollision, resolveObstacles, vanObstacle } from './collision';
import {
  buildHand,
  RiggedFigure,
  type RigPoseTargets,
} from './figureDetails';
import { buildHeroOutfit, type HeroGender } from './heroFigure';

// 卡通騎士：配色跟露營車搭配（薄荷綠／米白／陶土色）。
const UP = new THREE.Vector3(0, 1, 0);
const MINT = 0x6fae9c; // 薄荷綠車架／車衣／頭盔

export interface BikeInput {
  throttle: number; // -1..1
  steer: number;    // -1..1 (+1 = left, -1 = right)
  brake: boolean;
  power?: number;   // 0.2..1.0 搖桿下方半圓拉條的馬力上限，預設 1.0（不限）
}

/**
 * Manages the rear-rack-mounted 3D mountain bike:
 * - 'racked': rigidly attached to the campervan rear bike rack
 * - 'parked': resting on the ground where the player dismounted
 * - 'riding': player rides with nimble handling, natural turn lean, spinning wheels & pedals
 */
export class MountainBikeController {
  public state: BikeState = 'racked';
  /** 本趟是否真的帶出門；沒勾選上車時 absent，全程不出現。 */
  public present = true;
  public root: THREE.Group;
  public x = 0;
  public y = 0;
  public z = 0;
  public yaw = 0;
  public speed = 0; // m/s
  public steerAngle = 0;
  public leanAngle = 0;
  public headLookYaw = 0;
  public headLookPitch = -0.08;
  // 第三人稱環繞視角：拖曳可 360 度繞著車子轉（yaw 不設限），pitch 控制高低。
  public orbitYaw = 0;
  public orbitPitch = 0;

  private scene: THREE.Scene;
  private rackAnchor: THREE.Group;
  private tiltGroup: THREE.Group;
  private forkGroup: THREE.Object3D | null = null;
  private frontWheel: THREE.Object3D | null = null;
  private rearWheel: THREE.Object3D | null = null;
  private crankGroup: THREE.Object3D | null = null;
  private pedalLObj: THREE.Object3D | null = null;
  private pedalRObj: THREE.Object3D | null = null;

  // 騎車的人：現成 GLB 骨架模型（vinish.dev Road Cyclist，CC BY 4.0），
  // 用骨頭 IK 擺姿勢（腳跟踏板、身體前傾、轉彎側傾），不再用程式建的幾何體。
  // riderGroup 掛在 scene 下，騎乘時跟著單車走，下車時站在車旁。
  private riderGroup: THREE.Group = new THREE.Group();
  private riderMode: 'hidden' | 'riding' | 'standing' | 'walking' = 'hidden';
  private riderFirstPerson = false;
  private riderRig: RiggedFigure | null = null;
  private standPos = new THREE.Vector3();
  private standYaw = 0;
  // 第一人稱騎乘時只留的雙手（程式建的手掌，握在車把上）；第三人稱時藏起來，改看 GLB 人物的手。
  private handL!: THREE.Group;
  private handR!: THREE.Group;
  private rigTargets: RigPoseTargets = {
    hip: new THREE.Vector3(),
    shoulderL: new THREE.Vector3(),
    shoulderR: new THREE.Vector3(),
    elbowL: new THREE.Vector3(),
    elbowR: new THREE.Vector3(),
    handL: new THREE.Vector3(),
    handR: new THREE.Vector3(),
    kneeL: new THREE.Vector3(),
    kneeR: new THREE.Vector3(),
    footL: new THREE.Vector3(),
    footR: new THREE.Vector3(),
  };
  private tmpHipL = new THREE.Vector3();
  private tmpHipR = new THREE.Vector3();

  private wheelSpin = 0;
  private crankSpin = 0;
  private walkPhase = 0;
  private lastWalkX = 0;
  private lastWalkZ = 0;
  private snapCamera = false;

  private tmpNormal = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpUp = new THREE.Vector3(0, 1, 0);
  private tmpYawQuat = new THREE.Quaternion();
  private tmpSlopeQuat = new THREE.Quaternion();
  private tmpWorldPos = new THREE.Vector3();

  constructor(scene: THREE.Scene, vanRoot: THREE.Group, bikeModel: THREE.Group) {
    this.scene = scene;

    // Anchor on the campervan's rear bike rack wheel tray (local +Z rear, rotated sideways across the tray!)
    this.rackAnchor = new THREE.Group();
    this.rackAnchor.position.set(0.0, 0.70, 2.86);
    this.rackAnchor.rotation.set(0, Math.PI * 0.5, 0);
    vanRoot.add(this.rackAnchor);

    // Bike hierarchy: root (position + terrain alignment + yaw) -> tiltGroup (roll lean) -> bike
    // bikeModel 是 main.ts 從 world.models.mountainBike 傳進來的
    // assets/models/mountain_bike.glb（vinish.dev 29 吋登山車，CC BY 4.0）。
    this.root = new THREE.Group();
    this.tiltGroup = new THREE.Group();
    // 登山車真實比例：29 吋輪、車長約 1.85m（2026-12-13 Mo：車庫裡太小台）
    this.tiltGroup.scale.setScalar(1.0); // 真實尺寸：車長約1.85m
    this.mountGlbBike(bikeModel);
    this.root.add(this.tiltGroup);

    this.buildRider();
    this.attachToRack();
  }

  // ---------- 現成 GLB 登山車 ----------
  private mountGlbBike(bikeModel: THREE.Group): void {
    // 2026-12-13 Mo 實測：程序建的登山車不像、胎紋亂，換成 vinish.dev
    // 29 吋硬尾登山車 GLB（CC BY 4.0，署名在 README 與說明頁，車架改色
    // 薄荷綠）：避震前叉、油壓碟煞、真實胎紋塊、12 速飛輪、升降座管、
    // 寬平把；Fork／Front_Wheel／Rear_Wheel／Crank／Pedal_L／Pedal_R
    // 都是獨立節點，轉向、輪轉、踩踏照舊運作。
    // GLB 面朝 +Z、原點偏後輪（後軸 z=-0.58、前軸 z=+0.37、輪徑 0.744）；
    // 轉 180 度面朝遊戲前方 -Z，再往前移 0.105m 讓車身置中（前後軸 ±0.475）。
    bikeModel.visible = true;
    bikeModel.rotation.y = Math.PI;
    bikeModel.position.z = -0.105;
    bikeModel.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        if (std.name === 'Paint_Teal' && std.color) std.color.setHex(MINT);
      }
    });
    this.tiltGroup.add(bikeModel);
    this.forkGroup = bikeModel.getObjectByName('Fork') ?? null;
    this.frontWheel = bikeModel.getObjectByName('Front_Wheel') ?? null;
    this.rearWheel = bikeModel.getObjectByName('Rear_Wheel') ?? null;
    this.crankGroup = bikeModel.getObjectByName('Crank') ?? null;
    this.pedalLObj = bikeModel.getObjectByName('Pedal_L') ?? null;
    this.pedalRObj = bikeModel.getObjectByName('Pedal_R') ?? null;
  }

  // ---------- 卡通騎士 ----------
  // 騎車的人：現成 GLB 骨架模型（vinish.dev Road Cyclist，CC BY 4.0，
  // 女公路單車手、真人比例 1.7m、17 根骨頭、通風安全帽＋太陽眼鏡）。
  // 車衣換色成薄荷綠，安全帽和太陽眼鏡保留。載入是非同步的，
  // 載好之前騎士先藏起來（單車一開始掛在車架上，本來就看不到騎士）。
  private buildRider(): void {
    // 第一人稱騎乘時只留的雙手（程式建的手掌，握在車把上）；
    // 第三人稱時藏起來，改看 GLB 人物自己的手。
    this.handL = buildHand(false);
    this.handR = buildHand(true);
    this.handL.visible = false;
    this.handR.visible = false;
    this.riderGroup.add(this.handL, this.handR);

    this.loadRiderModel('man');

    this.riderGroup.visible = false;
    this.scene.add(this.riderGroup);
  }

  private riderGender: HeroGender = 'man';
  private riderRigGroup: THREE.Group | null = null;
  // 騎士服飾配件與步行主角一致（2026-12-15 補缺口）：同一套
  // buildHeroOutfit 掛骨頭，客廳勾選同步進來（帽子/背包/墨鏡等）。
  private riderOutfit = new Set<string>(['cap', 'backpack']);
  private riderOutfitGroups = new Map<string, THREE.Group[]>();

  public setOutfit(ids: Iterable<string>): void {
    this.riderOutfit = new Set(ids);
    this.applyRiderOutfit();
  }

  private applyRiderOutfit(): void {
    for (const [id, groups] of this.riderOutfitGroups) {
      for (const g of groups) g.visible = this.riderOutfit.has(id);
    }
  }

  /** 測試/驗證用：騎士人物目前是否可見（牽車／停放應為 false，只有騎乘 true）。 */
  public get riderVisible(): boolean {
    return this.riderGroup.visible;
  }

  /** 測試/驗證用：目前勾選且可見的騎士配件 id。 */
  public getVisibleOutfit(): string[] {
    const out: string[] = [];
    for (const [id, groups] of this.riderOutfitGroups) {
      if (groups.some((g) => g.visible)) out.push(id);
    }
    return out.sort();
  }

  /** 騎士＝主角本人（2026-12-15）：依選的性別換男女主角模型騎車。 */
  public setRiderGender(gender: HeroGender): void {
    if (gender === this.riderGender && this.riderRig) return;
    this.riderGender = gender;
    this.loadRiderModel(gender);
  }

  private loadRiderModel(gender: HeroGender): void {
    const url = gender === 'man' ? 'assets/models/hero_man.glb' : 'assets/models/hero_woman.glb';
    RiggedFigure.load(url, {})
      .then((rig) => {
        if (this.riderGender !== gender) return;
        if (this.riderRigGroup) this.riderGroup.remove(this.riderRigGroup);
        rig.group.rotation.y = Math.PI;
        this.riderOutfitGroups = buildHeroOutfit(rig, gender).groups;
        this.applyRiderOutfit();
        this.riderGroup.add(rig.group);
        this.riderRigGroup = rig.group;
        this.riderRig = rig;
      })
      .catch((err) => {
        console.error(`[bike] 載入 ${url} 失敗，騎士無法顯示`, err);
      });
  }

  // 雙骨 IK（在 YZ 平面解膝蓋／手肘）：bendSign -1 膝蓋往前（-Z）、+1 手肘往後（+Z）
  private solveKnee(hip: THREE.Vector3, foot: THREE.Vector3, l1: number, l2: number, bendSign: number, out: THREE.Vector3): void {
    const dz = foot.z - hip.z;
    const dy = foot.y - hip.y;
    const dist = Math.hypot(dz, dy) || 0.001;
    const clamped = THREE.MathUtils.clamp(dist, 0.05, l1 + l2 - 0.01);
    const uz = dz / dist;
    const uy = dy / dist;
    const cosA = THREE.MathUtils.clamp((l1 * l1 + clamped * clamped - l2 * l2) / (2 * l1 * clamped), -1, 1);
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

  // 擺姿勢：mode riding 踩踏板、standing 站立、walking 牽車走路。
  // 算出關節目標位置（騎士本地座標，面朝 -Z），再交給 GLB 骨架去轉骨頭。
  // 肢段長度用模型靜止姿勢量到的值（Road Cyclist：大腿 0.407／小腿 0.403、
  // 上臂 0.28／前臂 0.239、肩寬 0.322、肩膀比臀部高 0.416）。
  private poseRider(lean: number, hipY: number, mode: 'riding' | 'standing' | 'walking'): void {
    const rig = this.riderRig;
    if (!rig) return;
    const t = this.rigTargets;
    const hipZ = mode === 'riding' ? 0.22 : 0;
    const hipHW = rig.hipHalfWidth; // 0.092
    const shHW = rig.shoulderHalfWidth; // 0.161
    const shH = rig.shoulderHeight; // 0.416

    const cosL = Math.cos(lean);
    const sinL = Math.sin(lean);
    // 肩膀在臀部上方 shH，照前傾角往前移
    t.shoulderL.set(-shHW, hipY + shH * cosL, hipZ - shH * sinL);
    t.shoulderR.set(shHW, hipY + shH * cosL, hipZ - shH * sinL);
    t.hip.set(0, hipY, hipZ);

    if (mode === 'riding') {
      // 雙腳跟著真實踏板位置走（踏板是曲柄的子物件，世界座標轉回騎士本地座標）
      this.riderGroup.updateMatrixWorld(true);
      if (this.pedalLObj) {
        this.pedalLObj.getWorldPosition(t.footL);
        this.riderGroup.worldToLocal(t.footL);
      } else {
        t.footL.set(-hipHW, 0.31, 0.05);
      }
      if (this.pedalRObj) {
        this.pedalRObj.getWorldPosition(t.footR);
        this.riderGroup.worldToLocal(t.footR);
      } else {
        t.footR.set(hipHW, 0.31, 0.05);
      }
      // 雙手握登山車寬平把兩端握把（把寬 0.72m，配合 1.07 倍車身）
      t.handL.set(-0.35, 1.0, -0.46);
      t.handR.set(0.35, 1.0, -0.46);
    } else if (mode === 'walking') {
      // 牽車走路：雙腳交替邁步（不是踩踏板），左手牽著車把，右手自然擺動
      const p = this.walkPhase;
      const liftL = 0.04 + 0.08 * Math.max(0, Math.cos(p));
      const liftR = 0.04 + 0.08 * Math.max(0, Math.cos(p + Math.PI));
      t.footL.set(-hipHW, liftL, 0.05 - 0.2 * Math.sin(p));
      t.footR.set(hipHW, liftR, 0.05 + 0.2 * Math.sin(p));
      // 左手牽著車把（GLB 車把頂約 y 0.90）
      t.handL.set(-0.1, 0.92, -0.15);
      const swing = 0.1 * Math.sin(p);
      t.handR.set(0.22, hipY - 0.02 + swing * 0.15, 0.05 + swing * 0.4);
    } else {
      // 站立等候：雙腳站好（照靜止姿勢的站法），雙手自然垂在身側
      t.footL.set(-hipHW, 0.08, 0.02);
      t.footR.set(hipHW, 0.08, 0.02);
      t.handL.set(-0.22, hipY - 0.08, 0.1);
      t.handR.set(0.22, hipY - 0.08, 0.1);
    }

    // 腿：臀部 → 膝蓋 → 腳（踏板／地面），用模型量到的肢段長度解膝蓋
    this.tmpHipL.set(-hipHW, hipY, hipZ);
    this.tmpHipR.set(hipHW, hipY, hipZ);
    this.solveKnee(this.tmpHipL, t.footL, rig.thighLen, rig.shinLen, -1, t.kneeL);
    this.solveKnee(this.tmpHipR, t.footR, rig.thighLen, rig.shinLen, -1, t.kneeR);
    // 手臂：肩膀 → 手肘 → 手（車把／身側），用模型量到的肢段長度解手肘
    this.solveKnee(t.shoulderL, t.handL, rig.upperArmLen, rig.forearmLen, 1, t.elbowL);
    this.solveKnee(t.shoulderR, t.handR, rig.upperArmLen, rig.forearmLen, 1, t.elbowR);

    rig.pose(t, lean);

    // 第一人稱騎乘時 GLB 身體藏起來，只留程式建的雙手在車把上。
    if (mode === 'riding') {
      this.handL.position.copy(t.handL);
      this.handR.position.copy(t.handR);
      // 手掌包住橫向的車把：手指往下捲
      this.handL.rotation.set(-1.1, 0, 0);
      this.handR.rotation.set(-1.1, 0, 0);
    }
  }

  // 每幀更新騎士位置與姿勢（update() 開頭呼叫，各狀態都會走這裡）
  private updateRider(): void {
    // 騎士人物就是主角本人（2026-12-26 Mo 第一幕截圖：牽車變三個人）。
    // 只有騎乘時主角人物隱藏、由騎士人物代表主角；牽車／停放站立時
    // 主角與夥伴兩個人物已在場，騎士人物再出現就變第三個人，還會跟
    // 夥伴重疊跨在輪胎上，所以牽車／站立一律隱藏騎士人物，
    // 由主角本人牽車、夥伴走另一側（main.ts 跟隨避開單車）。
    if (this.riderMode !== 'riding') {
      this.riderGroup.visible = false;
      return;
    }
    // GLB 人物還沒載好之前先藏起來（載入通常不到一秒）。
    if (!this.riderRig) {
      this.riderGroup.visible = false;
      return;
    }
    this.riderGroup.visible = true;
    if (this.riderMode === 'riding') {
      // 騎士跟著單車走（含轉彎側傾）。登山車平把騎姿較直立：
      // 慢速約 30 度、全速約 37 度，雙手握寬平把兩端。
      this.riderGroup.position.copy(this.root.position);
      this.riderGroup.quaternion.copy(this.root.quaternion).multiply(this.tiltGroup.quaternion);
      const speedF = Math.min(1, Math.abs(this.speed) / 8);
      const lean = 0.52 + speedF * 0.12 + Math.sin(this.crankSpin * 2) * 0.02;
      this.poseRider(lean, 0.93, 'riding');
    } else if (this.riderMode === 'walking') {
      // 牽車：騎士站在單車右側前方（右側 0.38m、前方 0.22m），
      // 左手剛好搆得到車把，面向單車前方
      const fwdX = -Math.sin(this.yaw);
      const fwdZ = -Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      this.riderGroup.position.set(
        this.x + rightX * 0.38 + fwdX * 0.22,
        this.y,
        this.z + rightZ * 0.38 + fwdZ * 0.22
      );
      this.riderGroup.quaternion.copy(this.root.quaternion);
      this.poseRider(0.32, 0.92, 'walking');
    } else {
      // 站立等候：站在下車位置，面向單車
      this.riderGroup.position.copy(this.standPos);
      this.riderGroup.quaternion.setFromAxisAngle(UP, this.standYaw);
      this.poseRider(0.03, this.riderRig.hipHeight, 'standing');
    }
    // 第一人稱騎乘時 GLB 身體藏起來、只留程式建的雙手在車把上，
    // 不擋視線；第三人稱／牽車／站立看得到完整 GLB 人物，程式建的雙手藏起來。
    const firstPerson = this.riderMode === 'riding' && this.riderFirstPerson;
    this.riderRig.setVisible(!firstPerson);
    this.handL.visible = firstPerson;
    this.handR.visible = firstPerson;
  }

  public attachToRack(): void {
    this.present = true;
    this.root.visible = true;
    this.state = 'racked';
    this.riderMode = 'hidden';
    this.speed = 0;
    this.steerAngle = 0;
    this.leanAngle = 0;
    this.tiltGroup.rotation.set(0, 0, 0);
    if (this.forkGroup) this.forkGroup.rotation.y = 0;

    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.rackAnchor.add(this.root);
    this.syncWorldCoords();
  }

  public detachToGround(worldPos: THREE.Vector3, yaw: number): void {
    this.present = true;
    this.root.visible = true;
    this.state = 'parked';
    this.riderMode = 'hidden';
    this.speed = 0;
    this.steerAngle = 0;
    this.leanAngle = 0.09; // Kickstand lean when parked
    this.x = worldPos.x;
    this.z = worldPos.z;
    this.y = getSurfaceHeight(this.x, this.z, worldPos.y > 0 ? worldPos.y : undefined);
    this.yaw = yaw;

    this.scene.add(this.root);
    this.tiltGroup.rotation.z = this.leanAngle;
    this.syncTransform(1.0);
  }

  /** 沒勾選沒帶：藏起模型與騎士，狀態 absent，所有互動都不出現。 */
  public setAbsent(): void {
    this.present = false;
    this.state = 'absent';
    this.riderMode = 'hidden';
    this.speed = 0;
    this.root.visible = false;
    this.riderGroup.visible = false;
  }

  public startRiding(): void {
    if (this.state === 'racked' || this.state === 'absent') return;
    this.state = 'riding';
    this.riderMode = 'riding';
    this.speed = 0;
    this.headLookYaw = 0;
    this.headLookPitch = -0.08;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.leanAngle = 0;
    this.snapCamera = true;
  }

  // 牽著車走：從停放狀態開始，玩家步行、單車跟在身旁，騎士在單車右側牽著車把
  public startWalking(): void {
    if (this.state === 'racked' || this.state === 'absent') return;
    this.state = 'walking';
    this.riderMode = 'walking';
    this.speed = 0;
    this.steerAngle = 0;
    this.leanAngle = 0;
    this.tiltGroup.rotation.z = 0;
    this.walkPhase = 0;
    this.lastWalkX = this.x;
    this.lastWalkZ = this.z;
    this.syncTransform(1.0);
  }

  // 騎乘中下車改牽車：車留在原地，玩家站到車左側，騎士改站車右側牽著等
  public dismountToWalk(): THREE.Vector3 {
    this.state = 'walking';
    this.riderMode = 'walking';
    this.speed = 0;
    this.steerAngle = 0;
    this.leanAngle = 0;
    this.tiltGroup.rotation.z = 0;
    this.walkPhase = 0;
    const leftX = this.x - Math.cos(this.yaw) * 1.05;
    const leftZ = this.z + Math.sin(this.yaw) * 1.05;
    this.lastWalkX = leftX;
    this.lastWalkZ = leftZ;
    return new THREE.Vector3(leftX, getSurfaceHeight(leftX, leftZ, this.y), leftZ);
  }

  // 牽車時把車放下：車停在原地，騎士站在車旁等著
  public parkFromWalking(): void {
    if (this.state !== 'walking') return;
    this.state = 'parked';
    this.speed = 0;
    this.leanAngle = 0.09;
    this.tiltGroup.rotation.z = this.leanAngle;
    this.standPos.set(
      this.x - Math.cos(this.yaw) * 1.05,
      getSurfaceHeight(this.x - Math.cos(this.yaw) * 1.05, this.z + Math.sin(this.yaw) * 1.05, this.y),
      this.z + Math.sin(this.yaw) * 1.05
    );
    this.standYaw = Math.atan2(-(this.x - this.standPos.x), -(this.z - this.standPos.z));
    this.riderMode = 'standing';
  }

  // 牽車跟隨：單車跟在玩家右側 0.62m（手邊牽車把的距離，車輪平面
  // 離主角腿約 0.5m 不跨輪；舊 0.95m 正好壓在夥伴右後跟隨位上，
  // 2026-12-26 Mo 截圖夥伴跨在輪胎上），轉彎一起轉，輪子跟著走路速度轉
  public followWalker(dt: number, px: number, pz: number, yaw: number, obstacles: Obstacle[] = []): void {
    if (this.state !== 'walking') return;
    // 由玩家位移算出走路速度（走路 4.2 m/s、跑步 7 m/s，牽車時玩家跑起來也跟得上）
    const moved = Math.hypot(px - this.lastWalkX, pz - this.lastWalkZ);
    const moveSpeed = dt > 0 ? Math.min(moved / dt, 7.5) : 0;
    this.lastWalkX = px;
    this.lastWalkZ = pz;
    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    let tx = px + rightX * 0.62 + fwdX * 0.15;
    let tz = pz + rightZ * 0.62 + fwdZ * 0.15;
    // 牽車全域碰撞（2026-12-15）：目標先找空位、移動走子步進碰撞，
    // 單車與牽車人物不穿桌椅牆壁樹木
    if (obstacles.length) {
      const spot = findFreeSpot(tx, tz, 0.45, obstacles);
      tx = spot.x; tz = spot.z;
    }
    const k = Math.min(1, dt * 8);
    const mvx = (tx - this.x) * k;
    const mvz = (tz - this.z) * k;
    if (obstacles.length) {
      const res = moveWithCollision(this.x, this.z, mvx, mvz, 0.45, obstacles);
      this.x = res.x;
      this.z = res.z;
    } else {
      this.x += mvx;
      this.z += mvz;
    }
    let dy = yaw - this.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw += dy * Math.min(1, dt * 6);
    this.y += (getSurfaceHeight(this.x, this.z, this.y) - this.y) * Math.min(1, dt * 8);
    this.speed = moveSpeed;
    this.wheelSpin -= (moveSpeed * dt) / 0.372;
    // GLB 轉了 180 度，本地 X 軸與世界相反，輪轉角度取負號才往前滾
    if (this.frontWheel) this.frontWheel.rotation.x = -this.wheelSpin;
    if (this.rearWheel) this.rearWheel.rotation.x = -this.wheelSpin;
    if (moveSpeed > 0.1) this.walkPhase += moveSpeed * dt * 2.4;
    this.syncTransform(1.0);
  }

  public dismount(): THREE.Vector3 {
    this.state = 'parked';
    this.riderMode = 'standing';
    this.speed = 0;
    this.steerAngle = 0;
    this.leanAngle = 0.09;
    this.tiltGroup.rotation.z = this.leanAngle;

    // Return a clean standing position to the left of the bike
    const leftX = this.x - Math.cos(this.yaw) * 1.05;
    const leftZ = this.z + Math.sin(this.yaw) * 1.05;
    this.standPos.set(leftX, getSurfaceHeight(leftX, leftZ, this.y), leftZ);
    // 騎士站在車旁等著，面向單車
    this.standYaw = Math.atan2(-(this.x - leftX), -(this.z - leftZ));
    return new THREE.Vector3(leftX, getSurfaceHeight(leftX, leftZ, this.y), leftZ);
  }

  public addLookDelta(dx: number, dy: number): void {
    // 第一人稱轉頭：yaw 不設限，可以 360 度轉頭看車後；pitch 仍限制上下範圍。
    this.headLookYaw -= dx * 0.0022;
    this.headLookPitch = THREE.MathUtils.clamp(this.headLookPitch - dy * 0.002, -0.65, 0.65);
    // 第三人稱環繞：同一筆拖曳也轉環繞視角，兩個視角各自記住角度。
    this.orbitYaw -= dx * 0.0022;
    this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch - dy * 0.002, -0.85, 0.85);
  }

  public recenterLook(dt: number): void {
    this.headLookYaw = THREE.MathUtils.lerp(this.headLookYaw, 0, Math.min(1, dt * 2.8));
    this.headLookPitch = THREE.MathUtils.lerp(this.headLookPitch, -0.08, Math.min(1, dt * 2.8));
    this.orbitYaw = THREE.MathUtils.lerp(this.orbitYaw, 0, Math.min(1, dt * 2.8));
    this.orbitPitch = THREE.MathUtils.lerp(this.orbitPitch, 0, Math.min(1, dt * 2.8));
  }

  public getSpeedKmh(): number {
    return Math.round(Math.abs(this.speed) * 3.6);
  }

  public distanceTo(px: number, pz: number): number {
    if (this.state === 'absent') return Infinity;
    this.syncWorldCoords();
    return Math.hypot(px - this.x, pz - this.z);
  }

  public syncWorldCoords(): void {
    if (this.state === 'racked') {
      this.rackAnchor.updateMatrixWorld(true);
      this.root.getWorldPosition(this.tmpWorldPos);
      this.x = this.tmpWorldPos.x;
      this.y = this.tmpWorldPos.y;
      this.z = this.tmpWorldPos.z;
    }
  }

  public update(
    dt: number,
    input: BikeInput,
    obstacles: Obstacle[],
    vanPos: THREE.Vector3,
    vanYaw = 0
  ): void {
    if (this.state === 'absent') {
      this.root.visible = false;
      this.riderGroup.visible = false;
      return;
    }
    // 騎士每幀跟著單車狀態更新（騎乘／牽車／站立等候／收起來隱藏）
    this.updateRider();

    if (this.state === 'racked') {
      this.syncWorldCoords();
      return;
    }

    if (this.state === 'parked') {
      this.tiltGroup.rotation.z = THREE.MathUtils.lerp(this.tiltGroup.rotation.z, 0.09, Math.min(1, dt * 6));
      return;
    }

    if (this.state === 'walking') {
      // 牽車跟隨由 main.ts 的走路分支呼叫 followWalker，這裡只維持直立
      this.tiltGroup.rotation.z = THREE.MathUtils.lerp(this.tiltGroup.rotation.z, 0, Math.min(1, dt * 6));
      return;
    }

    // --- Riding Physics（悠閒露營騎車：搖桿推多少就騎多快）---
    // 搖桿／鍵盤油門是「目標速度」不是加速度：輕推慢慢騎，推到底才到最高速。
    // 2026-12-11 第二輪修正：上一輪 7.5 m/s 還是太快，Mo 幾乎感覺不到變化。
    // 原因有二：(1) 7.5 只比舊的 10.8 降 30%，而且比跑步 7.0 還快；
    // (2) 搖桿行程只有 46px，拇指隨便一推就推到底，比例控制實際上是二進位的，
    // 所以騎車幾乎永遠都是最高速在跑。對策：最高速再降到 5.0，
    // 並把油門改成非線性曲線，推一半只有約三分之一速，推到底才到最高速。
    // 2026-12-11 第三輪修正：Mo 在 iPad 上試了還是太快，馬力拉到最低也還是太快，
    // 最高速基準再減半到 2.5（馬力 70% 時約 1.75 m/s、100% 時 2.5 m/s、20% 時 0.5 m/s）。
    const power = THREE.MathUtils.clamp(input.power ?? 1, 0.2, 1);
    const maxForward = 2.5 * power; // 半圓馬力拉條：最高速 = 2.5 m/s × 馬力比例
    const maxReverse = -2.0;
    const accel = 1.6; // 再平順一點：推到底約 3.1 秒到最高速
    const coastDecel = 2.0; // 放開搖桿慢慢滑行減速，不急煞
    const brakeDecel = 14.5;

    // 搖桿推的幅度 = 目標速度（非線性曲線：推一半只有約 1/3 速）；
    // 轉彎時降速一半，好控制
    let targetSpeed = 0;
    if (Math.abs(input.throttle) > 0.01) {
      // 非線性油門曲線：|t|^1.6，t=0.5 時只有 0.33，t=0.8 時 0.70，t=1.0 時 1.0。
      // 鍵盤 W/S 是 0/1，不受曲線影響；搖桿和手把類比輸入才吃得到曲線的好處。
      const curved = Math.sign(input.throttle) * Math.pow(Math.abs(input.throttle), 1.6);
      targetSpeed = curved > 0
        ? curved * maxForward
        : curved * -maxReverse;
      if (targetSpeed > 0) {
        targetSpeed *= 1 - 0.5 * Math.abs(input.steer);
      }
    }

    if (input.brake) {
      if (Math.abs(this.speed) < 0.25) {
        this.speed = 0;
      } else {
        this.speed -= Math.sign(this.speed) * brakeDecel * 1.25 * dt;
      }
    } else if (targetSpeed > this.speed) {
      // 要加速：車還在倒退、要往前時先用煞車力道煞停，否則平順加速
      const rate = this.speed < -0.35 ? brakeDecel : accel;
      this.speed = Math.min(this.speed + rate * dt, targetSpeed);
    } else if (targetSpeed < this.speed) {
      // 要減速：車還在往前、要倒退時先用煞車力道煞停，否則慢慢滑行減速
      const rate = this.speed > 0.35 && targetSpeed < 0 ? brakeDecel : coastDecel;
      this.speed = Math.max(this.speed - rate * dt, targetSpeed);
    }
    if (Math.abs(input.throttle) <= 0.01 && Math.abs(this.speed) < 0.12) {
      this.speed = 0;
    }
    this.speed = THREE.MathUtils.clamp(this.speed, maxReverse, maxForward);

    // Nimble handlebar steering
    const targetSteer = input.steer * 0.65;
    this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, targetSteer, Math.min(1, dt * 10.0));

    if (Math.abs(this.speed) > 0.06) {
      const speedFactor = Math.min(1.0, Math.abs(this.speed) / 2.6);
      const dir = this.speed >= 0 ? 1 : -1;
      this.yaw += this.steerAngle * 2.45 * speedFactor * dir * dt;
    }

    // Natural lean into turns (rolls left when turning left, right when turning right)
    const leanFactor = Math.min(1.0, Math.abs(this.speed) / 5.5);
    const targetLean = this.steerAngle * leanFactor * 0.44 * (this.speed >= 0 ? 1 : -0.4);
    this.leanAngle = THREE.MathUtils.lerp(this.leanAngle, targetLean, Math.min(1, dt * 7.5));
    this.tiltGroup.rotation.z = this.leanAngle;

    // Move along forward vector (-sin(yaw), 0, -cos(yaw))
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    // 禁止穿透：單車高速同樣子步進碰撞。
    const moveSteps = Math.min(10, Math.max(1, Math.ceil((Math.abs(this.speed) * dt) / 0.14)));
    const h = dt / moveSteps;
    for (let step = 0; step < moveSteps; step++) {
      let nextX = this.x + fwdX * this.speed * h;
      let nextZ = this.z + fwdZ * this.speed * h;

      // 世界邊界（2026-12-25 Mo 隨時停車騎單車）：舊邊界只涵蓋海灘營地
      // （±115），在便利商店/公路停車取下單車一騎就被夾到海灘角落瞬移。
      // 邊界放大到涵蓋海岸公路全線（x 至 245、z 至 -1560）與山頂；
      // 海岸線防落水只在海灘區（x<140）套用，公路區不夾 z 上限。
      nextX = THREE.MathUtils.clamp(nextX, -WORLD_HALF - 20, 245);
      nextZ = THREE.MathUtils.clamp(
        nextZ,
        -1560,
        nextX < 140 ? getShoreZ(nextX) - 1.0 : 60
      );

      // 全域碰撞：單車圓對全部障礙＋露營車身 OBB（不能騎穿車身/建築/樹）。
      const res = resolveObstacles(nextX, nextZ, 0.55, [
        ...obstacles,
        vanObstacle(vanPos.x, vanPos.z, vanYaw),
      ], getSurfaceHeight(nextX, nextZ, this.y));
      nextX = res.x;
      nextZ = res.z;
      if (res.hit) this.speed *= 0.4;

      this.x = nextX;
      this.z = nextZ;
      if (this.speed === 0) break;
    }

    this.y = getSurfaceHeight(this.x, this.z, this.y);

    // Animate spinning tires, steering fork, and pedaling crankset
    const wheelRadius = 0.372;
    this.wheelSpin -= (this.speed * dt) / wheelRadius;
    if (this.frontWheel) this.frontWheel.rotation.x = -this.wheelSpin;
    if (this.rearWheel) this.rearWheel.rotation.x = -this.wheelSpin;
    if (this.forkGroup) this.forkGroup.rotation.y = this.steerAngle * 0.72; // 2026-12-26 Mo：前叉轉向與實際轉彎同向（左轉前輪向左），舊負號看起來左右相反
    // 只要車在往前走就踩踏板（速度越快踩得越快），停下來就停住
    if (this.crankGroup && this.speed > 0.2) {
      this.crankSpin -= (this.speed * dt) * 1.9;
      this.crankGroup.rotation.x = -this.crankSpin;
      // 踏板反向補償保持水平
      if (this.pedalLObj) this.pedalLObj.rotation.x = this.crankSpin;
      if (this.pedalRObj) this.pedalRObj.rotation.x = this.crankSpin;
    }

    this.syncTransform(Math.min(1, dt * 10.0));
  }

  private syncTransform(lerpAlpha: number): void {
    this.root.position.set(this.x, this.y, this.z);
    getTerrainNormal(this.x, this.z, this.tmpNormal);
    this.tmpSlopeQuat.setFromUnitVectors(this.tmpUp, this.tmpNormal);
    this.tmpYawQuat.setFromAxisAngle(this.tmpUp, this.yaw);
    this.tmpQuat.multiplyQuaternions(this.tmpSlopeQuat, this.tmpYawQuat);
    if (lerpAlpha >= 0.99) {
      this.root.quaternion.copy(this.tmpQuat);
    } else {
      this.root.quaternion.slerp(this.tmpQuat, lerpAlpha);
    }
  }

  public applyCamera(camera: THREE.PerspectiveCamera, view: 'first' | 'third', dt: number): void {
    // 第一人稱只留騎士雙手在車把上，身體不擋視線；第三人稱看得到完整騎士
    this.riderFirstPerson = view === 'first';
    this.root.updateMatrixWorld(true);
    if (view === 'first') {
      // Rider eye position above saddle looking over the 3D MTB handlebars & front suspension fork
      const eyeLocal = new THREE.Vector3(0, 1.56, 0.16);
      const eyeWorld = eyeLocal.applyMatrix4(this.tiltGroup.matrixWorld);
      camera.position.copy(eyeWorld);

      const lookDir = new THREE.Vector3(
        -Math.sin(this.headLookYaw) * Math.cos(this.headLookPitch),
        Math.sin(this.headLookPitch),
        -Math.cos(this.headLookYaw) * Math.cos(this.headLookPitch)
      );
      lookDir.applyQuaternion(this.root.quaternion);
      camera.lookAt(eyeWorld.clone().add(lookDir.multiplyScalar(12)));
    } else {
      // Smooth 3rd-person trail chase camera behind the mountain bike.
      // 拖曳可 360 度環繞，上下拖曳調整高低。
      const behind = new THREE.Vector3(0, 2.05, 3.35);
      behind.applyAxisAngle(this.tmpUp, this.orbitYaw);
      behind.y += this.orbitPitch * 2.0;
      behind.applyMatrix4(this.root.matrixWorld);
      const minH = getSurfaceHeight(behind.x, behind.z, this.y) + 0.65;
      if (behind.y < minH) behind.y = minH;
      if (this.snapCamera) {
        camera.position.copy(behind);
        this.snapCamera = false;
      } else {
        camera.position.lerp(behind, Math.min(1, dt * 7.5));
      }
      const target = new THREE.Vector3(0, 0.95, -1.4).applyMatrix4(this.root.matrixWorld);
      camera.lookAt(target);
    }
  }
}
