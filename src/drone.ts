import * as THREE from 'three';
import { getShoreZ, getTerrainHeight, WORLD_HALF } from './terrain';

// ---------------------------------------------------------------------------
// 大疆空拍機（DJI 風格四軸）：程式建模，灰色機身、四個會轉的螺旋槳、
// 下方雲台鏡頭、前方紅／綠定位燈。玩家點器具欄的空拍機就從身邊起飛，
// 遙控器第一視角操作；離開時自動飛回來降落收回。
// 速度刻意放慢，符合這個遊戲慢慢來的感覺：水平最高速 3.5 m/s，
// 升降最高速 2.0 m/s，高度限制離地 30 公尺，不飛出地圖邊界。
// ---------------------------------------------------------------------------

export type DronePhase = 'hidden' | 'takeoff' | 'flying' | 'returning' | 'landing' | 'landed';

export interface DroneInput {
  forward: number; // -1..1：右搖桿上下（上 = 前進）
  strafe: number; // -1..1：右搖桿左右（右 = 右移）
  ascend: number; // -1..1：左搖桿上下（上 = 上升）
  yawRate: number; // -1..1：左搖桿左右（右 = 右轉）
}

export interface DroneTelemetry {
  heightM: number; // 離地高度（公尺）
  distanceM: number; // 離起飛點的水平距離（公尺）
  speedMs: number; // 水平速度（m/s）
  battery: number; // 電池 %（只顯示，不會真的沒電）
  gimbalDeg: number; // 雲台俯仰角度（度，負 = 往下看）
}

const MAX_H_SPEED = 3.5; // 水平最高速 m/s
const MAX_V_SPEED = 2.0; // 升降最高速 m/s
const MAX_HEIGHT = 30; // 離地最高 30 公尺
const MIN_HEIGHT = 0.6; // 離地最低 0.6 公尺
const TAKEOFF_HEIGHT = 2.0; // 起飛後懸停高度
const TAKEOFF_TIME = 1.6; // 起飛動畫秒數
const UP = new THREE.Vector3(0, 1, 0);

export class DroneController {
  public readonly root = new THREE.Group();
  public phase: DronePhase = 'hidden';
  public x = 0;
  public y = 0;
  public z = 0;
  public yaw = 0;

  private vel = new THREE.Vector3();
  private home = new THREE.Vector3();
  private homeYaw = 0;
  private takeoffT = 0;
  private takeoffGround = 0;
  private flightTime = 0;
  private propSpeed = 0;
  private landedTimer = 0;
  private onDone: (() => void) | null = null;
  private doneCalled = false;

  // 雲台視角：拖動 FPV 畫面調整（像 DJI App 拖動畫面轉雲台），
  // yaw 是相對於機身前方的左右角度，pitch 是俯仰（負 = 往下看）。
  private gimbalYaw = 0;
  private gimbalPitch = -0.26; // 預設微微往下看，地面和風景都入鏡

  private props: THREE.Group[] = [];
  private tiltGroup = new THREE.Group();
  private tmpVec = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.buildModel();
    this.root.visible = false;
    scene.add(this.root);
  }

  private buildModel(): void {
    const grey = new THREE.MeshStandardMaterial({ color: 0xc9ced1, roughness: 0.55, metalness: 0.25 });
    const darkGrey = new THREE.MeshStandardMaterial({ color: 0x6d7478, roughness: 0.6, metalness: 0.3 });
    const black = new THREE.MeshStandardMaterial({ color: 0x2c2f31, roughness: 0.5, metalness: 0.4 });
    const accent = new THREE.MeshStandardMaterial({ color: 0xd94f3d, roughness: 0.5, metalness: 0.2 });

    // 機身：扁平圓角方塊（DJI Mavic 風格的灰色機身）
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.26), grey);
    body.castShadow = true;
    this.tiltGroup.add(body);
    // 機身上蓋小圓頂
    const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.05, 16), darkGrey);
    dome.position.y = 0.07;
    this.tiltGroup.add(dome);
    // 機身前方紅色細條（大疆的感覺）
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.02), accent);
    stripe.position.set(0, 0.02, -0.135);
    this.tiltGroup.add(stripe);

    // 四個機臂（對角線方向）＋馬達＋螺旋槳
    const armLen = 0.34;
    for (let i = 0; i < 4; i++) {
      const a = (Math.PI / 4) * (1 + i * 2); // 45°、135°、225°、315°
      const dirX = Math.cos(a);
      const dirZ = Math.sin(a);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(armLen, 0.025, 0.05), darkGrey);
      arm.position.set((dirX * armLen) / 2, 0.01, (dirZ * armLen) / 2);
      arm.rotation.y = -a;
      arm.castShadow = true;
      this.tiltGroup.add(arm);

      const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.05, 12), black);
      motor.position.set(dirX * armLen, 0.03, dirZ * armLen);
      this.tiltGroup.add(motor);

      // 螺旋槳：兩片槳葉，繞 Y 軸轉
      const prop = new THREE.Group();
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.008, 0.045), black);
      blade.castShadow = true;
      prop.add(blade);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.02, 8), darkGrey);
      prop.add(hub);
      prop.position.set(dirX * armLen, 0.065, dirZ * armLen);
      this.tiltGroup.add(prop);
      this.props.push(prop);
    }

    // 雲台鏡頭：機身前方下方的小雲台＋鏡頭
    const gimbalArm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.05), darkGrey);
    gimbalArm.position.set(0, -0.07, -0.1);
    this.tiltGroup.add(gimbalArm);
    const camBall = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), black);
    camBall.position.set(0, -0.11, -0.12);
    this.tiltGroup.add(camBall);
    const lens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.022, 0.03, 12),
      new THREE.MeshStandardMaterial({ color: 0x101418, roughness: 0.2, metalness: 0.6 })
    );
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, -0.11, -0.155);
    this.tiltGroup.add(lens);

    // 起落架
    for (const sx of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.12, 8), darkGrey);
      leg.position.set(sx * 0.12, -0.1, 0.06);
      this.tiltGroup.add(leg);
    }

    // 前方定位燈：左紅右綠，飛行時看得出機頭方向
    const ledL = new THREE.Mesh(
      new THREE.SphereGeometry(0.012, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2a1a, emissiveIntensity: 1.2 })
    );
    ledL.position.set(-0.14, 0, -0.13);
    this.tiltGroup.add(ledL);
    const ledR = new THREE.Mesh(
      new THREE.SphereGeometry(0.012, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0x2aff66, emissive: 0x2aff66, emissiveIntensity: 1.2 })
    );
    ledR.position.set(0.14, 0, -0.13);
    this.tiltGroup.add(ledR);

    this.root.add(this.tiltGroup);
  }

  public isFlying(): boolean {
    return this.phase === 'flying';
  }

  public getHorizontalSpeed(): number {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  public getTelemetry(): DroneTelemetry {
    const ground = getTerrainHeight(this.x, this.z);
    return {
      heightM: Math.max(0, this.y - ground),
      distanceM: Math.hypot(this.x - this.home.x, this.z - this.home.z),
      speedMs: this.getHorizontalSpeed(),
      battery: Math.max(25, Math.round(100 - this.flightTime * 0.15)),
      gimbalDeg: Math.round(THREE.MathUtils.radToDeg(this.gimbalPitch)),
    };
  }

  public takeoff(from: THREE.Vector3, yaw: number): void {
    this.home.copy(from);
    this.homeYaw = yaw;
    this.x = from.x;
    this.z = from.z;
    this.takeoffGround = getTerrainHeight(from.x, from.z);
    this.y = this.takeoffGround + 0.35;
    this.yaw = yaw;
    this.gimbalYaw = 0;
    this.gimbalPitch = -0.26;
    this.vel.set(0, 0, 0);
    this.flightTime = 0;
    this.takeoffT = 0;
    this.phase = 'takeoff';
    this.doneCalled = false;
    this.onDone = null;
    this.root.visible = true;
    this.root.position.set(this.x, this.y, this.z);
    this.root.rotation.y = this.yaw;
  }

  /** 原地降落後收回（遙控器「降落」鍵）。 */
  public landInPlace(onDone: () => void): void {
    if (this.phase === 'hidden' || this.phase === 'landed') {
      onDone();
      return;
    }
    this.onDone = onDone;
    this.doneCalled = false;
    this.phase = 'landing';
  }

  /** 自動飛回玩家身邊再降落收回（遙控器「離開」鍵）。 */
  public returnHome(onDone: () => void): void {
    if (this.phase === 'hidden' || this.phase === 'landed') {
      onDone();
      return;
    }
    this.onDone = onDone;
    this.doneCalled = false;
    this.phase = 'returning';
  }

  public reset(): void {
    this.phase = 'hidden';
    this.root.visible = false;
    this.vel.set(0, 0, 0);
    this.onDone = null;
  }

  /** 拖動 FPV 畫面調整雲台角度（像 DJI App 一樣）。 */
  public addLookDelta(dx: number, dy: number): void {
    this.gimbalYaw = THREE.MathUtils.clamp(this.gimbalYaw - dx * 0.0022, -2.1, 2.1);
    this.gimbalPitch = THREE.MathUtils.clamp(this.gimbalPitch - dy * 0.002, -1.57, 0.35);
  }

  /** 水平移動＋原地轉向：flying 和 takeoff 共用。
    * 右搖桿上下＝前飛／後退、左右＝左／右平移；左搖桿左右＝原地轉向。
    * 前進方向以機頭朝向（yaw）為準，和 FPV 鏡頭看的方向一致。 */
  private applyHorizontal(dt: number, input: DroneInput): void {
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const tx = (fwdX * input.forward + rightX * input.strafe) * MAX_H_SPEED;
    const tz = (fwdZ * input.forward + rightZ * input.strafe) * MAX_H_SPEED;
    const k = Math.min(1, dt * 3);
    this.vel.x = THREE.MathUtils.lerp(this.vel.x, tx, k);
    this.vel.z = THREE.MathUtils.lerp(this.vel.z, tz, k);
    this.yaw -= input.yawRate * 1.5 * dt;
    this.x += this.vel.x * dt;
    this.z += this.vel.z * dt;
    // 不飛出地圖邊界、不飛進海裡。
    this.x = THREE.MathUtils.clamp(this.x, -WORLD_HALF + 6, WORLD_HALF - 6);
    this.z = THREE.MathUtils.clamp(this.z, -WORLD_HALF + 6, getShoreZ(this.x) - 0.4);
  }

  public update(dt: number, input: DroneInput): void {
    if (this.phase === 'hidden') return;

    const ground = getTerrainHeight(this.x, this.z);
    const targetProp = this.phase === 'flying' || this.phase === 'takeoff' || this.phase === 'returning' ? 1 : 0;
    this.propSpeed = THREE.MathUtils.lerp(this.propSpeed, targetProp, Math.min(1, dt * 2));
    for (let i = 0; i < this.props.length; i++) {
      this.props[i].rotation.y += dt * (6 + this.propSpeed * 42) * (i % 2 === 0 ? 1 : -1);
    }

    if (this.phase === 'takeoff') {
      this.takeoffT += dt;
      const t = Math.min(1, this.takeoffT / TAKEOFF_TIME);
      const eased = 1 - Math.pow(1 - t, 2);
      this.y = this.takeoffGround + 0.35 + (TAKEOFF_HEIGHT - 0.35) * eased;
      this.flightTime += dt;
      // 起飛動畫期間右搖桿也能水平飛行、左搖桿能原地轉向：
      // 以前這 1.6 秒內水平輸入完全被忽略，點了空拍機馬上推右搖桿，
      // 空拍機只會原地上升、一點都不動（實測重現的問題）。
      // 高度仍照起飛曲線自動上升，升降輸入在進入 flying 後才生效。
      this.applyHorizontal(dt, input);
      // 起飛時飛到地勢較高的地方也不要鑽進地裡。
      const g0 = getTerrainHeight(this.x, this.z);
      if (this.y < g0 + MIN_HEIGHT) this.y = g0 + MIN_HEIGHT;
      if (t >= 1) this.phase = 'flying';
    } else if (this.phase === 'flying') {
      this.flightTime += dt;
      this.applyHorizontal(dt, input);
      const ty = input.ascend * MAX_V_SPEED;
      const k = Math.min(1, dt * 3);
      this.vel.y = THREE.MathUtils.lerp(this.vel.y, ty, k);
      this.y += this.vel.y * dt;
      const g2 = getTerrainHeight(this.x, this.z);
      this.y = THREE.MathUtils.clamp(this.y, g2 + MIN_HEIGHT, g2 + MAX_HEIGHT);
    } else if (this.phase === 'returning') {
      this.flightTime += dt;
      const dx = this.home.x - this.x;
      const dz = this.home.z - this.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1.5) {
        this.phase = 'landing';
        this.vel.set(0, 0, 0);
      } else {
        const sp = Math.min(3, dist * 0.8);
        this.vel.x = (dx / dist) * sp;
        this.vel.z = (dz / dist) * sp;
        this.vel.y = THREE.MathUtils.lerp(this.vel.y, 0, Math.min(1, dt * 2));
        // 回程時機頭朝向玩家
        const targetYaw = Math.atan2(-dx, -dz);
        let dyaw = targetYaw - this.yaw;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2;
        while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        this.yaw += THREE.MathUtils.clamp(dyaw, -1.8 * dt, 1.8 * dt);
        this.x += this.vel.x * dt;
        this.z += this.vel.z * dt;
        const g2 = getTerrainHeight(this.x, this.z);
        const targetY = g2 + TAKEOFF_HEIGHT;
        this.y = THREE.MathUtils.lerp(this.y, targetY, Math.min(1, dt * 1.5));
      }
    } else if (this.phase === 'landing') {
      this.vel.x = THREE.MathUtils.lerp(this.vel.x, 0, Math.min(1, dt * 4));
      this.vel.z = THREE.MathUtils.lerp(this.vel.z, 0, Math.min(1, dt * 4));
      this.x += this.vel.x * dt;
      this.z += this.vel.z * dt;
      this.y -= 1.1 * dt;
      const g3 = getTerrainHeight(this.x, this.z);
      if (this.y <= g3 + 0.35) {
        this.y = g3 + 0.35;
        this.phase = 'landed';
        this.landedTimer = 0;
      }
    } else if (this.phase === 'landed') {
      this.landedTimer += dt;
      if (this.landedTimer > 0.7 && !this.doneCalled) {
        this.doneCalled = true;
        this.phase = 'hidden';
        this.root.visible = false;
        this.onDone?.();
        this.onDone = null;
      }
    }

    // 機身姿態：前進時微微前傾、平移時微微側傾，螺旋槳跟著轉
    const fwdSpeed = this.vel.x * -Math.sin(this.yaw) + this.vel.z * -Math.cos(this.yaw);
    const sideSpeed = this.vel.x * Math.cos(this.yaw) + this.vel.z * -Math.sin(this.yaw);
    this.tiltGroup.rotation.x = THREE.MathUtils.lerp(this.tiltGroup.rotation.x, THREE.MathUtils.clamp(fwdSpeed * 0.03, -0.14, 0.14), Math.min(1, dt * 4));
    this.tiltGroup.rotation.z = THREE.MathUtils.lerp(this.tiltGroup.rotation.z, THREE.MathUtils.clamp(-sideSpeed * 0.03, -0.14, 0.14), Math.min(1, dt * 4));

    this.root.position.set(this.x, this.y, this.z);
    this.root.rotation.y = this.yaw;
  }

  /** 第一視角：鏡頭在雲台位置，朝雲台指的方向看。 */
  public applyCamera(camera: THREE.PerspectiveCamera): void {
    const yaw = this.yaw + this.gimbalYaw;
    const pitch = this.gimbalPitch;
    const dir = this.tmpVec.set(
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch)
    );
    camera.position.set(
      this.x + -Math.sin(yaw) * 0.3,
      this.y - 0.05,
      this.z + -Math.cos(yaw) * 0.3
    );
    camera.lookAt(camera.position.x + dir.x * 10, camera.position.y + dir.y * 10, camera.position.z + dir.z * 10);
  }

  private tpCamPos = new THREE.Vector3();
  private tpCamTarget = new THREE.Vector3();
  private tpInit = false;

  /** 切回第三人稱時把鏡頭位置重設（不要從上一個位置慢慢滑過去）。 */
  public resetThirdPersonCamera(): void {
    this.tpInit = false;
  }

  /**
   * 第三人稱：鏡頭拉到玩家身後（空拍機的對側），同時看得到玩家和空拍機，
   * 特別是起飛／降落時看得到空拍機從玩家身邊升起來、再慢慢降回來。
   * orbitYaw：使用者拖曳環繞的角度（0 = 正後方）；orbitPitch：調整鏡頭高低。
   * 鏡頭位置和注視點每幀平滑跟隨，不會跳動；鏡頭高度不會鑽進地形裡。
   */
  public applyThirdPersonCamera(
    camera: THREE.PerspectiveCamera,
    player: { x: number; y: number; z: number; yaw: number },
    orbitYaw: number,
    orbitPitch: number,
    dt: number
  ): void {
    // 注視點：玩家頭頂和空拍機之間的中點，兩個都入鏡
    const lookX = (player.x + this.x) / 2;
    const lookY = (player.y + 1.3 + this.y) / 2;
    const lookZ = (player.z + this.z) / 2;
    // 鏡頭在玩家背後（空拍機的對側）；起降時空拍機就在身邊，改用玩家朝向當基準
    const dx = player.x - this.x;
    const dz = player.z - this.z;
    const distH = Math.hypot(dx, dz);
    const off = this.tmpVec.set(
      distH < 1.2 ? Math.sin(player.yaw) : dx / distH,
      0,
      distH < 1.2 ? Math.cos(player.yaw) : dz / distH
    );
    off.applyAxisAngle(UP, orbitYaw);
    const dist = 7;
    const desiredX = player.x + off.x * dist;
    const desiredZ = player.z + off.z * dist;
    let desiredY = player.y + 2.6 + orbitPitch * 2.2;
    const minY = getTerrainHeight(desiredX, desiredZ) + 0.7;
    if (desiredY < minY) desiredY = minY;

    if (!this.tpInit) {
      this.tpCamPos.set(desiredX, desiredY, desiredZ);
      this.tpCamTarget.set(lookX, lookY, lookZ);
      this.tpInit = true;
    } else {
      const k = Math.min(1, dt * 5);
      this.tpCamPos.x = THREE.MathUtils.lerp(this.tpCamPos.x, desiredX, k);
      this.tpCamPos.y = THREE.MathUtils.lerp(this.tpCamPos.y, desiredY, k);
      this.tpCamPos.z = THREE.MathUtils.lerp(this.tpCamPos.z, desiredZ, k);
      const kt = Math.min(1, dt * 6);
      this.tpCamTarget.x = THREE.MathUtils.lerp(this.tpCamTarget.x, lookX, kt);
      this.tpCamTarget.y = THREE.MathUtils.lerp(this.tpCamTarget.y, lookY, kt);
      this.tpCamTarget.z = THREE.MathUtils.lerp(this.tpCamTarget.z, lookZ, kt);
    }
    camera.position.copy(this.tpCamPos);
    camera.lookAt(this.tpCamTarget);
  }
}

// ---------------------------------------------------------------------------
// 空拍機遙控器畫面（DJI App 風格的即時操作介面）：
// 上方是即時遙測（高度／距離／速度／電池／雲台角度），畫面中央是取景器
// 十字準心＋四角框線，下方左右兩個搖桿，中間是拍照／降落／離開。
// 遙控器本身是 DOM 覆蓋層（pointer-events 只在控制元件上），
// FPV 畫面是主 3D 畫面即時渲染，拖動畫面空白處調整雲台角度。
// ---------------------------------------------------------------------------

interface StickState {
  x: number; // -1..1
  y: number; // -1..1（上 = +1）
}

class VirtualStick {
  private baseEl: HTMLElement;
  private knobEl: HTMLElement;
  private pointerId: number | null = null;
  private centerX = 0;
  private centerY = 0;
  private readonly radius = 42;
  public value: StickState = { x: 0, y: 0 };

  constructor(baseEl: HTMLElement) {
    this.baseEl = baseEl;
    this.knobEl = baseEl.querySelector('.drone-stick-knob') as HTMLElement;

    baseEl.addEventListener('pointerdown', (e) => {
      if (this.pointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.pointerId = e.pointerId;
      const rect = baseEl.getBoundingClientRect();
      this.centerX = rect.left + rect.width / 2;
      this.centerY = rect.top + rect.height / 2;
      baseEl.classList.add('active');
      try {
        baseEl.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      this.updateFromPointer(e.clientX, e.clientY);
    });
    baseEl.addEventListener('pointermove', (e) => {
      if (this.pointerId !== e.pointerId) return;
      e.preventDefault();
      this.updateFromPointer(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      if (this.pointerId !== e.pointerId) return;
      this.pointerId = null;
      this.value = { x: 0, y: 0 };
      this.knobEl.style.transform = 'translate3d(0, 0, 0)';
      baseEl.classList.remove('active');
    };
    baseEl.addEventListener('pointerup', end);
    baseEl.addEventListener('pointercancel', end);
    baseEl.addEventListener('lostpointercapture', end);
  }

  private updateFromPointer(clientX: number, clientY: number): void {
    const dx = clientX - this.centerX;
    const dy = clientY - this.centerY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, this.radius);
    const angle = dist > 0.001 ? Math.atan2(dy, dx) : 0;
    const ox = Math.cos(angle) * clamped;
    const oy = Math.sin(angle) * clamped;
    this.knobEl.style.transform = `translate3d(${ox.toFixed(1)}px, ${oy.toFixed(1)}px, 0)`;
    const norm = clamped / this.radius;
    if (norm < 0.12) {
      this.value = { x: 0, y: 0 };
    } else {
      this.value = { x: ox / this.radius, y: -oy / this.radius };
    }
  }

  public reset(): void {
    this.pointerId = null;
    this.value = { x: 0, y: 0 };
    this.knobEl.style.transform = 'translate3d(0, 0, 0)';
    this.baseEl.classList.remove('active');
  }
}

export interface DroneRemoteCallbacks {
  onPhoto: () => void;
  onLand: () => void;
  onExit: () => void;
  onToggleView: () => void;
}

export class DroneRemoteUI {
  private rootEl: HTMLElement;
  private heightEl: HTMLElement;
  private distEl: HTMLElement;
  private speedEl: HTMLElement;
  private battEl: HTMLElement;
  private gimbalEl: HTMLElement;
  private leftStick: VirtualStick;
  private rightStick: VirtualStick;
  private lastTelem = '';

  constructor(callbacks: DroneRemoteCallbacks) {
    const existing = document.getElementById('drone-remote');
    this.rootEl = existing ?? document.createElement('div');
    this.rootEl.id = 'drone-remote';
    this.rootEl.className = 'drone-remote hud-hidden';
    if (!existing) {
      this.rootEl.innerHTML = `
        <div class="drone-viewfinder" aria-hidden="true">
          <span class="drone-vf-corner tl"></span><span class="drone-vf-corner tr"></span>
          <span class="drone-vf-corner bl"></span><span class="drone-vf-corner br"></span>
          <span class="drone-crosshair"></span>
          <span class="drone-live-dot">● LIVE&nbsp;&nbsp;空拍機鏡頭</span>
        </div>
        <div class="drone-telemetry">
          <span class="drone-telem">高度 <b id="dr-telem-height">0.0m</b></span>
          <span class="drone-telem">距離 <b id="dr-telem-dist">0m</b></span>
          <span class="drone-telem">速度 <b id="dr-telem-speed">0.0 公里/時</b></span>
          <span class="drone-telem">🔋 <b id="dr-telem-batt">100%</b></span>
          <span class="drone-telem">雲台 <b id="dr-telem-gimbal">-15°</b></span>
        </div>
        <div class="drone-stick" id="dr-stick-left" aria-label="左搖桿：升降，左右推原地轉向">
          <div class="drone-stick-knob"></div>
          <span class="drone-stick-label">升降</span>
        </div>
        <div class="drone-stick" id="dr-stick-right" aria-label="右搖桿：前進／後退／左右">
          <div class="drone-stick-knob"></div>
          <span class="drone-stick-label">前進／後退／左右</span>
        </div>
        <div class="drone-actions">
          <button id="dr-btn-photo" class="drone-btn drone-btn-photo" type="button">📷<span>拍照</span></button>
          <button id="dr-btn-view" class="drone-btn drone-btn-view" type="button">🎥<span>切換視角</span></button>
          <button id="dr-btn-land" class="drone-btn" type="button">🛬<span>降落</span></button>
          <button id="dr-btn-exit" class="drone-btn" type="button">✕<span>離開</span></button>
        </div>
        <div class="drone-hint">左搖桿：上下升降、左右轉向 • 右搖桿：上下前後、左右平移 • 拖動畫面調整雲台角度 • 🎥 可切換第三人稱看空拍機起降</div>`;
      document.body.appendChild(this.rootEl);
    }
    this.heightEl = this.rootEl.querySelector('#dr-telem-height') as HTMLElement;
    this.distEl = this.rootEl.querySelector('#dr-telem-dist') as HTMLElement;
    this.speedEl = this.rootEl.querySelector('#dr-telem-speed') as HTMLElement;
    this.battEl = this.rootEl.querySelector('#dr-telem-batt') as HTMLElement;
    this.gimbalEl = this.rootEl.querySelector('#dr-telem-gimbal') as HTMLElement;
    this.leftStick = new VirtualStick(this.rootEl.querySelector('#dr-stick-left') as HTMLElement);
    this.rightStick = new VirtualStick(this.rootEl.querySelector('#dr-stick-right') as HTMLElement);

    const bindBtn = (id: string, fn: () => void) => {
      const btn = this.rootEl.querySelector(id) as HTMLButtonElement | null;
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        fn();
      });
    };
    bindBtn('#dr-btn-photo', callbacks.onPhoto);
    bindBtn('#dr-btn-view', callbacks.onToggleView);
    bindBtn('#dr-btn-land', callbacks.onLand);
    bindBtn('#dr-btn-exit', callbacks.onExit);
  }

  /** 第三人稱時：取景器框線／十字準心是 FPV 雲台的東西，先藏起來；按鈕亮起來表示現在是第三人稱。 */
  public setViewMode(view: 'first' | 'third'): void {
    this.rootEl.classList.toggle('third-person', view === 'third');
    const btn = this.rootEl.querySelector('#dr-btn-view') as HTMLElement | null;
    btn?.classList.toggle('active', view === 'third');
  }

  public show(): void {
    this.leftStick.reset();
    this.rightStick.reset();
    this.rootEl.classList.remove('hud-hidden');
  }

  public hide(): void {
    this.leftStick.reset();
    this.rightStick.reset();
    this.rootEl.classList.add('hud-hidden');
  }

  /** 左搖桿 = 升降／轉向，右搖桿 = 前進／左右。 */
  public getInput(): DroneInput {
    return {
      forward: this.rightStick.value.y,
      strafe: this.rightStick.value.x,
      ascend: this.leftStick.value.y,
      yawRate: this.leftStick.value.x,
    };
  }

  public setTelemetry(t: DroneTelemetry): void {
    // 數字變化很小就不重寫，避免每幀觸發布局。
    const sig = `${t.heightM.toFixed(1)}|${Math.round(t.distanceM)}|${t.speedMs.toFixed(1)}|${t.battery}|${t.gimbalDeg}`;
    if (sig === this.lastTelem) return;
    this.lastTelem = sig;
    this.heightEl.textContent = `${t.heightM.toFixed(1)}m`;
    this.distEl.textContent = `${Math.round(t.distanceM)}m`;
    this.speedEl.textContent = `${(t.speedMs * 3.6).toFixed(1)} 公里/時`;
    this.battEl.textContent = `${t.battery}%`;
    this.gimbalEl.textContent = `${t.gimbalDeg}°`;
  }
}
