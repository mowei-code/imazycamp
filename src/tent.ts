import * as THREE from 'three';
import type { TentStyle } from './types';

/**
 * 帳篷內部（2026-12-11 新增）：
 * 帳篷放好以後可以第一人稱走進去，裡面有睡墊、睡袋、充氣椅、營燈＋燈串。
 * 內部裝潢掛在帳篷自己的 group 底下當子物件，所以帳篷移動、旋轉、刪除時
 * 裡面的東西會跟著走，不會留在原地飄在空中；每頂帳篷各自記住自己裡面的
 * 東西（睡墊鋪好／收起、營燈開關、坐在哪張椅子上）。
 *
 * 座標：全部用帳篷本地座標（帳篷 group 的本地空間，x 右、z 前後、y 上）。
 * 三種帳篷的門方向不一樣：三角帳的門在本地 -Z，圓頂和鐘型在本地 +Z，
 * 所以版面用 doorZ（門那一側的 z）與 backSign（朝帳篷深處的方向）來算，
 * 三種帳篷共用同一套版面邏輯。帳篷布料本來就是雙面材質，從裡面也看得到。
 */

export type TentTargetKind =
  | 'sleeping_bag'
  | 'sleeping_pad'
  | 'inflatable_chair'
  | 'tent_lantern'
  | 'exit_door';

export interface TentInteractionTarget {
  kind: TentTargetKind;
  label: string;
}

export interface TentWalkInput {
  forward: number; // -1..1
  right: number; // -1..1
}

interface TentLayout {
  halfW: number;
  halfD: number;
  height: number;
  doorZ: number; // 門那一側的本地 z（三角帳 -1.43，圓頂 +1.50，鐘型 +2.10）
  eyeHeight: number; // 帳篷裡蹲著走的眼睛高度（鐘型夠高可以站直）
  walkX: number; // 本地可走動範圍 x 半徑
  walkZ: number; // 本地可走動範圍 z 半徑
  padX: number; // 睡墊中心 x
  padZ: number; // 睡墊中心 z（靠帳篷深處那一側）
  chairX: number; // 充氣椅中心 x
  chairZ: number; // 充氣椅中心 z（靠門那一側）
  lanternY: number; // 營燈掛的高度
  ridgeY: number; // 燈串沿著的屋脊高度
  poleRadius: number; // 中央帳桿碰撞半徑（只有鐘型有，0 表示沒有）
}

const TENT_LAYOUTS: Record<TentStyle, TentLayout> = {
  aframe: {
    halfW: 1.3,
    halfD: 1.43,
    height: 1.71,
    doorZ: -1.43,
    eyeHeight: 1.15,
    walkX: 0.72,
    walkZ: 0.88,
    padX: -0.55,
    padZ: 0.55,
    chairX: 0.62,
    chairZ: -0.55,
    lanternY: 1.02,
    ridgeY: 1.5,
    poleRadius: 0,
  },
  dome: {
    halfW: 1.32,
    halfD: 1.5,
    height: 1.7,
    doorZ: 1.5,
    eyeHeight: 1.15,
    walkX: 0.72,
    walkZ: 0.92,
    padX: -0.55,
    padZ: -0.55,
    chairX: 0.62,
    chairZ: 0.55,
    lanternY: 1.02,
    ridgeY: 1.48,
    poleRadius: 0,
  },
  bell: {
    halfW: 2.0,
    halfD: 2.17,
    height: 2.79,
    doorZ: 2.1,
    eyeHeight: 1.55,
    walkX: 1.3,
    walkZ: 1.4,
    padX: -1.05,
    padZ: -0.85,
    chairX: 1.05,
    chairZ: 0.85,
    lanternY: 1.85,
    ridgeY: 2.4,
    poleRadius: 0.28,
  },
};

/** 門在帳篷本地座標的哪一側（+1：+Z，-1：-Z）：放帳篷時要讓門朝著玩家，
 *  不然圓頂／鐘型帳的門會朝外、離玩家太遠，按 E 也進不去。 */
export function tentDoorLocalZSign(style: TentStyle): 1 | -1 {
  return TENT_LAYOUTS[style].doorZ >= 0 ? 1 : -1;
}

/** 睡覺時的黑場淡入淡出：直接在 body 上掛一層黑幕，不動 index.html。 */
let sleepFadeEl: HTMLDivElement | null = null;
export function sleepFadeToBlack(black: boolean, ms: number): Promise<void> {
  if (!sleepFadeEl) {
    sleepFadeEl = document.createElement('div');
    sleepFadeEl.id = 'tent-sleep-fade';
    sleepFadeEl.style.cssText =
      'position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;z-index:9999;transition:opacity 0.9s ease;';
    document.body.appendChild(sleepFadeEl);
  }
  sleepFadeEl.style.transitionDuration = `${Math.max(0.2, ms / 1000)}s`;
  // 先強制重排再改透明度，否則 transition 不會跑。
  void sleepFadeEl.offsetWidth;
  sleepFadeEl.style.opacity = black ? '1' : '0';
  return new Promise((resolve) => window.setTimeout(resolve, ms + 60));
}

function flatMat(color: string, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, metalness: 0, ...opts });
}

export class TentInterior {
  public readonly style: TentStyle;
  public readonly layout: TentLayout;
  /** 掛在帳篷 group 底下的內部裝潢（移動／旋轉／刪除帳篷時自動跟著走）。 */
  public readonly group = new THREE.Group();
  /** 睡墊鋪好（預設鋪好，進帳篷第一眼就看到睡覺的地方）。 */
  public padPlaced = true;
  /** 營燈＋燈串開著。 */
  public lightOn = false;
  /** 坐在充氣椅上。 */
  public seated = false;

  // 帳篷本地第一人稱狀態（跟 cabin.localX/localZ/localYaw 同一套概念）
  public localX = 0;
  public localZ = 0;
  public localYaw = 0;
  public localPitch = -0.04;

  private tentGroup: THREE.Group;
  private padGroup = new THREE.Group();
  private bagGroup = new THREE.Group();
  private lanternLight!: THREE.PointLight;
  private lanternBulbMat!: THREE.MeshStandardMaterial;
  private stringBulbMats: THREE.MeshStandardMaterial[] = [];
  private tmpWorldPos = new THREE.Vector3();
  private tmpLookDir = new THREE.Vector3();
  private tmpTargetPos = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();

  constructor(tentGroup: THREE.Group, style: TentStyle) {
    this.tentGroup = tentGroup;
    this.style = style;
    this.layout = TENT_LAYOUTS[style];
    this.group.name = 'tent-interior';
    this.buildInterior();
    tentGroup.add(this.group);
    this.enter();
  }

  /** 門那一側在本地 z 的符號：三角帳 -1，圓頂／鐘型 +1。 */
  private get doorSign(): number {
    return Math.sign(this.layout.doorZ);
  }

  /** 朝帳篷深處的方向（本地 z 的符號）：三角帳 +1，圓頂／鐘型 -1。 */
  private get backSign(): number {
    return -this.doorSign;
  }

  private buildInterior(): void {
    const L = this.layout;
    const back = this.backSign;

    // --- 地墊：鋪在帳篷中央的編織地毯（兩層圓盤，外圈陶土、內圈米白）---
    const rugOuter = new THREE.Mesh(new THREE.CylinderGeometry(L.walkX + 0.18, L.walkX + 0.18, 0.02, 24), flatMat('#c98d5f'));
    rugOuter.position.set(0, 0.03, back * 0.1);
    rugOuter.receiveShadow = true;
    this.group.add(rugOuter);
    const rugInner = new THREE.Mesh(new THREE.CylinderGeometry(L.walkX - 0.12, L.walkX - 0.12, 0.022, 24), flatMat('#e8d9b8'));
    rugInner.position.set(0, 0.032, back * 0.1);
    this.group.add(rugInner);

    // --- 睡墊＋睡袋（靠帳篷深處那一側，左邊）---
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.07, 1.85), flatMat('#d96f4e'));
    pad.position.set(0, 0.075, 0);
    pad.castShadow = true;
    this.padGroup.add(pad);
    const padStripe = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.075, 0.22), flatMat('#6fae9c'));
    padStripe.position.set(0, 0.075, 0.55);
    this.padGroup.add(padStripe);
    // 睡袋：膠囊形狀平躺在睡墊上，薄荷綠＋米白枕頭
    const bag = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 1.25, 6, 12), flatMat('#6fae9c'));
    bag.rotation.x = Math.PI / 2;
    bag.position.set(0, 0.2, 0.05);
    bag.castShadow = true;
    this.bagGroup.add(bag);
    const bagTrim = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.3), flatMat('#f2e7cf'));
    bagTrim.position.set(0, 0.24, -0.62);
    this.bagGroup.add(bagTrim);
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.09, 0.26), flatMat('#f7efdd'));
    pillow.position.set(0, 0.17, -0.88);
    this.bagGroup.add(pillow);
    this.padGroup.add(this.bagGroup);
    this.padGroup.position.set(L.padX, 0, L.padZ);
    this.group.add(this.padGroup);

    // --- 充氣椅（靠門那一側，右邊，椅背朝著睡覺區）---
    const chair = new THREE.Group();
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.2, 0.5), flatMat('#e8b04b'));
    seat.position.set(0, 0.16, 0);
    seat.castShadow = true;
    chair.add(seat);
    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.5, 0.16), flatMat('#e8b04b'));
    backrest.position.set(0, 0.42, 0.26);
    backrest.rotation.x = -0.22;
    backrest.castShadow = true;
    chair.add(backrest);
    for (const sx of [-0.32, 0.32]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.42), flatMat('#d96f4e'));
      arm.position.set(sx, 0.32, 0.02);
      chair.add(arm);
    }
    // 充氣椅的圓潤感：座位兩側各一顆小氣囊
    for (const sx of [-0.26, 0.26]) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), flatMat('#e8b04b'));
      puff.position.set(sx, 0.26, -0.2);
      chair.add(puff);
    }
    // 椅子預設朝本地 -Z；朝深處看時，三角帳（深處 +Z）要轉 180 度。
    chair.rotation.y = back > 0 ? Math.PI : 0;
    chair.position.set(L.chairX, 0, L.chairZ);
    this.group.add(chair);

    // --- 營燈：從屋脊垂一根短繩掛下來的小燈籠＋暖光 ---
    const lantern = new THREE.Group();
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.22, 6), flatMat('#3f4a55'));
    cord.position.set(0, 0.14, 0);
    lantern.add(cord);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 0.05, 10), flatMat('#3f4a55'));
    cap.position.set(0, 0.02, 0);
    lantern.add(cap);
    this.lanternBulbMat = new THREE.MeshStandardMaterial({
      color: '#fff6dd',
      emissive: new THREE.Color('#ffd9a0'),
      emissiveIntensity: 0.06,
      roughness: 0.4,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), this.lanternBulbMat);
    bulb.position.set(0, -0.05, 0);
    lantern.add(bulb);
    const cage = new THREE.Mesh(
      new THREE.CylinderGeometry(0.062, 0.062, 0.1, 10, 1, true),
      new THREE.MeshStandardMaterial({ color: '#3f4a55', flatShading: true, roughness: 0.6, metalness: 0.4, side: THREE.DoubleSide })
    );
    cage.position.set(0, -0.05, 0);
    lantern.add(cage);
    this.lanternLight = new THREE.PointLight('#ffb45e', 0, 4.5, 1.8);
    this.lanternLight.position.set(0, -0.08, 0);
    lantern.add(this.lanternLight);
    lantern.position.set(0, L.lanternY, 0.1);
    this.group.add(lantern);

    // --- 燈串：沿著屋脊掛在帳篷深處那一半，5 顆小燈泡＋一條細線 ---
    //    不拉到門口那一端：門口那顆燈泡離進門的玩家臉只有約 0.3m，
    //    看起來像一顆擋住視線的大氣球；燈串收在深處一半，進門先看到營燈。
    const bulbCount = 5;
    const zFrom = back * (L.halfD - 0.35);
    const zTo = back * 0.15;
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < bulbCount; i++) {
      const t = i / (bulbCount - 1);
      const z = zFrom + (zTo - zFrom) * t;
      const y = L.ridgeY - 0.12 - Math.sin(t * Math.PI) * 0.08;
      points.push(new THREE.Vector3(0, y, z));
      const mat = new THREE.MeshStandardMaterial({
        color: '#fff6dd',
        emissive: new THREE.Color('#ffd9a0'),
        emissiveIntensity: 0.06,
        roughness: 0.4,
      });
      this.stringBulbMats.push(mat);
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), mat);
      b.position.copy(points[i]);
      this.group.add(b);
    }
    const curve = new THREE.CatmullRomCurve3(points);
    const wire = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 20, 0.006, 5),
      flatMat('#3f4a55', { roughness: 0.9 })
    );
    this.group.add(wire);

    this.applyLightVisual();
  }

  /** 營燈／燈串的發光外觀跟著開關走。 */
  private applyLightVisual(): void {
    const on = this.lightOn;
    this.lanternBulbMat.emissiveIntensity = on ? 2.2 : 0.06;
    this.lanternLight.intensity = on ? 5.5 : 0;
    for (const m of this.stringBulbMats) m.emissiveIntensity = on ? 2.0 : 0.06;
  }

  /** 睡墊鋪好／收起：收起來時睡袋也跟著收（睡袋要鋪在睡墊上）。 */
  public togglePad(): boolean {
    this.padPlaced = !this.padPlaced;
    this.padGroup.visible = this.padPlaced;
    return this.padPlaced;
  }

  /** 營燈＋燈串開關。 */
  public toggleLight(): boolean {
    this.lightOn = !this.lightOn;
    this.applyLightVisual();
    return this.lightOn;
  }

  public setLight(on: boolean): void {
    if (this.lightOn === on) return;
    this.lightOn = on;
    this.applyLightVisual();
  }

  /** 坐上充氣椅／起身。坐下時眼睛高度降到 0.85 m，看向睡覺區。 */
  public toggleChairSeat(): boolean {
    this.seated = !this.seated;
    if (this.seated) {
      this.localX = this.layout.chairX;
      this.localZ = this.layout.chairZ;
      // 椅子朝深處看：三角帳深處 +Z 看過去 yaw = π，圓頂／鐘型深處 -Z 看過去 yaw = 0。
      this.localYaw = this.backSign > 0 ? Math.PI : 0;
      this.localPitch = -0.06;
    }
    return this.seated;
  }

  public standUp(): void {
    this.seated = false;
  }

  /** 進帳篷：站在門口剛進來的位置，面向帳篷深處（睡墊那一邊）。 */
  public enter(): void {
    this.seated = false;
    this.localX = 0;
    this.localZ = this.layout.doorZ * 0.58;
    this.localYaw = this.doorSign > 0 ? 0 : Math.PI;
    this.localPitch = -0.04;
  }

  public addLookDelta(dx: number, dy: number): void {
    this.localYaw -= dx * 0.0024;
    this.localPitch = THREE.MathUtils.clamp(this.localPitch - dy * 0.0022, -0.95, 0.95);
  }

  /**
   * 帳篷內走動（跟 cabin.updateCabinWalk 同一套做法）：
   * 坐著時推搖桿／按方向鍵就起身；走動限制在帳篷本地範圍內，不會穿出帳篷布；
   * 鐘型帳篷中間有帳桿，靠近會被輕輕推開。
   */
  public updateTentWalk(dt: number, input: TentWalkInput, camera: THREE.PerspectiveCamera, third = false): void {
    if (this.seated) {
      if (Math.abs(input.forward) > 0.12 || Math.abs(input.right) > 0.12) {
        this.seated = false;
      } else {
        this.applyCamera(camera, 0.85, third);
        return;
      }
    }

    const walkSpeed = 1.1; // 帳篷裡空間小，慢慢走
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
    const L = this.layout;
    this.localX = THREE.MathUtils.clamp(this.localX + mx * walkSpeed * dt, -L.walkX, L.walkX);
    this.localZ = THREE.MathUtils.clamp(this.localZ + mz * walkSpeed * dt, -L.walkZ, L.walkZ);
    // 鐘型帳篷中央帳桿：走進去會被推開，不會穿桿而過
    if (L.poleRadius > 0) {
      const d = Math.hypot(this.localX, this.localZ);
      if (d < L.poleRadius && d > 0.001) {
        this.localX = (this.localX / d) * L.poleRadius;
        this.localZ = (this.localZ / d) * L.poleRadius;
      }
    }
    this.applyCamera(camera, L.eyeHeight, third);
  }

  /** 玩家在帳篷內的世界座標＋世界朝向（第三人稱放人物用）。 */
  public playerWorld(): { x: number; y: number; z: number; yaw: number } {
    this.tentGroup.updateMatrixWorld(true);
    const v = new THREE.Vector3(this.localX, 0, this.localZ).applyMatrix4(this.tentGroup.matrixWorld);
    const q = new THREE.Quaternion();
    this.tentGroup.getWorldQuaternion(q);
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    return { x: v.x, y: v.y, z: v.z, yaw: e.y + this.localYaw };
  }

  private applyCamera(camera: THREE.PerspectiveCamera, eyeHeight: number, third = false): void {
    this.tentGroup.updateMatrixWorld(true);
    // 第三人稱（Mo 2026-12-24 視角切換常無作用）：帳篷裡也要拉到
    // 人物身後看得到人，鏡頭夾在帳篷範圍內不穿布。
    if (third) {
      const L = this.layout;
      const camX = THREE.MathUtils.clamp(this.localX + Math.sin(this.localYaw) * 1.45, -L.halfW + 0.15, L.halfW - 0.15);
      const camZ = THREE.MathUtils.clamp(this.localZ + Math.cos(this.localYaw) * 1.45, -L.halfD + 0.15, L.halfD - 0.15);
      this.tmpWorldPos.set(camX, Math.min(L.height - 0.18, eyeHeight + 0.55), camZ)
        .applyMatrix4(this.tentGroup.matrixWorld);
      camera.position.copy(this.tmpWorldPos);
      this.tmpTargetPos.set(this.localX, eyeHeight - 0.25, this.localZ)
        .applyMatrix4(this.tentGroup.matrixWorld);
      camera.lookAt(this.tmpTargetPos);
      return;
    }
    this.tmpWorldPos.set(this.localX, eyeHeight, this.localZ).applyMatrix4(this.tentGroup.matrixWorld);
    camera.position.copy(this.tmpWorldPos);
    this.tmpLookDir.set(
      -Math.sin(this.localYaw) * Math.cos(this.localPitch),
      Math.sin(this.localPitch),
      -Math.cos(this.localYaw) * Math.cos(this.localPitch)
    );
    this.tmpLookDir.applyQuaternion(this.tentGroup.quaternion);
    this.tmpTargetPos.copy(this.tmpWorldPos).addScaledVector(this.tmpLookDir, 6);
    camera.lookAt(this.tmpTargetPos);
  }

  /**
   * 白點瞄準：看向哪個帳篷內的東西，就顯示那個東西的功能。
   * 跟 cabin.findCabinTarget 同一套計分：距離近＋視線正對的分數高。
   */
  public findTentTarget(): TentInteractionTarget | null {
    if (this.seated) {
      return { kind: 'inflatable_chair', label: '按 E 從充氣椅起身' };
    }
    const L = this.layout;
    const back = this.backSign;
    const lookX = -Math.sin(this.localYaw);
    const lookZ = -Math.cos(this.localYaw);
    const scoreSpot = (tx: number, tz: number, maxDist: number): number => {
      const dx = tx - this.localX;
      const dz = tz - this.localZ;
      const d = Math.hypot(dx, dz);
      if (d > maxDist) return -1;
      const dot = d > 0.01 ? (dx * lookX + dz * lookZ) / d : 1;
      if (dot < 0.35) return -1;
      return dot * 2.0 - d * 0.45;
    };
    const candidates: { score: number; target: TentInteractionTarget }[] = [];

    // 1. 睡袋（睡墊鋪好時才有）：瞄準點放在睡袋頭端（枕頭那一側），
    //    跟睡墊尾端拉開距離；看過去就能睡一覺到天亮。
    //    鐘型帳比較大，瞄準距離放寬到 2.2m，門口也指得到。
    if (this.padPlaced) {
      const s = scoreSpot(L.padX, L.padZ - back * 0.55, 2.2);
      if (s > 0) {
        candidates.push({
          score: s + 0.12,
          target: { kind: 'sleeping_bag', label: '按 E 鑽進睡袋睡一覺（睡到天亮）' },
        });
      }
    }
    // 2. 睡墊（腳那一端，遠離枕頭）：鋪好／收起。
    //    瞄準距離只給 1.2m：只有走近尾端、真的低頭看它才會出現，
    //    不然從門口看睡袋會被睡墊搶走、睡不了覺（兩個點在 2D 計分上重疊，
    //    尾端離門口遠、睡袋離門口近，距離分會讓睡墊永遠贏）。
    const sPad = scoreSpot(L.padX, L.padZ + back * 0.75, 1.2);
    if (sPad > 0) {
      candidates.push({
        score: sPad,
        target: {
          kind: 'sleeping_pad',
          label: this.padPlaced ? '按 E 收起睡墊' : '按 E 鋪好睡墊',
        },
      });
    }
    // 3. 充氣椅：坐下
    const sChair = scoreSpot(L.chairX, L.chairZ, 1.6);
    if (sChair > 0) {
      candidates.push({
        score: sChair + 0.05,
        target: { kind: 'inflatable_chair', label: '按 E 坐上充氣椅' },
      });
    }
    // 4. 營燈（掛在中央上方）：開關
    const sLamp = scoreSpot(0, 0.1, 1.9);
    if (sLamp > 0) {
      candidates.push({
        score: sLamp,
        target: {
          kind: 'tent_lantern',
          label: this.lightOn ? '按 E 關掉營燈和燈串' : '按 E 開啟營燈和燈串',
        },
      });
    }
    // 5. 門口：走出帳篷
    const sExit = scoreSpot(0, L.doorZ * 0.85, 1.7);
    if (sExit > 0) {
      candidates.push({
        score: sExit + 0.1,
        target: { kind: 'exit_door', label: '按 E 走出帳篷' },
      });
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].target;
  }

  /** 每幀：營燈開著時微微閃爍（像真的火焰燈芯），關著就維持 0。 */
  public update(_dt: number, elapsed: number, _nightFactor: number): void {
    if (this.lightOn) {
      this.lanternLight.intensity = 5.5 + Math.sin(elapsed * 9.3) * 0.5 + Math.sin(elapsed * 23.7) * 0.25;
    }
  }

  /** 門口在世界上的位置（進出、瞄準都用它）。 */
  public getDoorWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.tentGroup.updateWorldMatrix(true, false);
    return this.tentGroup.localToWorld(out.set(0, 0.9, this.layout.doorZ));
  }

  /** 門朝外的世界方向（本地門方向經帳篷旋轉後）。 */
  public getDoorOutDirection(out: THREE.Vector3): THREE.Vector3 {
    this.tentGroup.updateWorldMatrix(true, false);
    out.set(0, 0, this.doorSign);
    return out.applyQuaternion(this.tentGroup.getWorldQuaternion(new THREE.Quaternion()));
  }
}
