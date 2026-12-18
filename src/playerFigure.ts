import * as THREE from 'three';
import { RiggedFigure, type RigPoseTargets, solveKnee2D } from './figureDetails';

// ---------------------------------------------------------------------------
// 站立的玩家人物：現成 GLB 骨架模型（vinish.dev Footballer，CC BY 4.0，
// 男、真人比例 1.80m、17 根骨頭），紅色球衣換色成薄荷綠上衣、米白短褲、
// 陶土色鞋子，膚色、黑髮、臉部貼圖保留。
// 平常走路是第一人稱看不到他，只有在空拍機／環景相機的第三人稱視角才
// 出現，讓人看得到設備在運作：
//  - pose 'remote'：站在地上、雙手在胸前拿著空拍機遙控器
//  - pose 'pano'：右手單手舉起自拍棒，360 相機裝在棒子頂端、高過頭頂；
//    左手自然垂在身邊（照 Insta360 參考照片：單手握棒舉高，不用兩隻手）
// 姿勢用骨架擺：手臂（肩膀→手肘→手）由 solveKnee2D 解，雙腿維持站姿。
// 模型原點在地面、面朝 -Z（跟 camping.yaw 的朝向慣例一致）。
// ---------------------------------------------------------------------------

const MINT = 0x6fae9c; // 薄荷綠上衣
const CREAM = 0xf2e8d5; // 米白短褲
const TERRA = 0xc97b5a; // 陶土色鞋子
const DARK = 0x2e2a26; // 深色（遙控器／相機機身）

export type PlayerPose = 'remote' | 'pano';

export class PlayerFigure {
  public readonly root = new THREE.Group();

  private rig: RiggedFigure | null = null;
  private pose: PlayerPose = 'remote';
  private targets: RigPoseTargets = {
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
  private remoteGroup = new THREE.Group();
  private panoCamGroup = new THREE.Group();

  constructor(scene: THREE.Scene) {
    const mat = (color: number): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true });
    const dark = mat(DARK);

    // 空拍機遙控器：胸前的小深色盒子＋上面兩根小搖桿
    const remote = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.15), dark);
    remote.castShadow = true;
    this.remoteGroup.add(remote);
    for (const sx of [-0.06, 0.06]) {
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 8), dark);
      stick.position.set(sx, 0.05, 0);
      this.remoteGroup.add(stick);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), mat(0x8a8f92));
      knob.position.set(sx, 0.08, 0);
      this.remoteGroup.add(knob);
    }
    // 遙控器細節：頂部小螢幕（即時遙測畫面）、天線、兩個小按鈕、掛繩
    const remoteScreenCanvas = document.createElement('canvas');
    remoteScreenCanvas.width = 128;
    remoteScreenCanvas.height = 48;
    const rctx = remoteScreenCanvas.getContext('2d')!;
    rctx.fillStyle = '#12262b';
    rctx.fillRect(0, 0, 128, 48);
    rctx.fillStyle = '#7ee0c0';
    for (let i = 0; i < 3; i++) {
      rctx.fillRect(10 + i * 10, 36 - i * 8, 6, 8 + i * 8);
    }
    rctx.fillStyle = '#ffffff';
    rctx.font = 'bold 13px sans-serif';
    rctx.textAlign = 'left';
    rctx.textBaseline = 'middle';
    rctx.fillText('DJI  12.6 km/h', 48, 14);
    rctx.fillStyle = '#e2574c';
    rctx.beginPath();
    rctx.arc(118, 12, 4, 0, Math.PI * 2);
    rctx.fill();
    rctx.fillStyle = '#ffffff';
    rctx.font = '11px sans-serif';
    rctx.fillText('ALT 2.0m', 48, 34);
    const remoteScreenTex = new THREE.CanvasTexture(remoteScreenCanvas);
    remoteScreenTex.colorSpace = THREE.SRGBColorSpace;
    const remoteScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.12, 0.045),
      new THREE.MeshBasicMaterial({ map: remoteScreenTex })
    );
    remoteScreen.rotation.x = -Math.PI / 2;
    remoteScreen.position.set(0, 0.032, 0);
    this.remoteGroup.add(remoteScreen);
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.09, 8), dark);
    antenna.position.set(0.1, 0.07, 0.06);
    antenna.rotation.z = -0.35;
    this.remoteGroup.add(antenna);
    for (const sx of [-0.095, 0.095]) {
      const rbtn = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 8), mat(0xc9574a));
      rbtn.position.set(sx, 0.033, -0.05);
      this.remoteGroup.add(rbtn);
    }
    const lanyard = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.2, 0.008), mat(0x8a4a3a));
    lanyard.position.set(0, -0.12, 0.055);
    lanyard.rotation.x = 0.15;
    this.remoteGroup.add(lanyard);
    this.remoteGroup.position.set(0, 1.15, -0.36);
    this.root.add(this.remoteGroup);

    // 360 度環景相機＋自拍棒（照 Insta360 參考照片）：群組原點＝右手握棒處，
    // 棒子從手裡往上伸，頂端裝一台小長方體機身（深灰）、頂部前後各一顆
    // 大大的魚眼鏡頭、前面一塊小螢幕，整組舉得比頭頂高。
    const stickMat = new THREE.MeshStandardMaterial({ color: 0x24262a, roughness: 0.6, metalness: 0.4 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x1c1e20, roughness: 1, metalness: 0.1 });
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 0.5, metalness: 0.3 });
    // 握把：比棒身粗一點，3 圈防滑紋路
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.024, 0.2, 10), gripMat);
    grip.position.set(0, 0.1, 0);
    grip.castShadow = true;
    this.panoCamGroup.add(grip);
    for (const gy of [0.05, 0.1, 0.15]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0245, 0.0035, 6, 14), gripMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, gy, 0);
      this.panoCamGroup.add(ring);
    }
    // 棒身：細長、可伸縮的黑色自拍棒（上細下粗）
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.017, 0.42, 10), stickMat);
    stick.position.set(0, 0.41, 0);
    stick.castShadow = true;
    this.panoCamGroup.add(stick);
    // 棒身上的品牌字（小小一塊白字，朝向第三人稱鏡頭那一面）
    const brandCanvas = document.createElement('canvas');
    brandCanvas.width = 256;
    brandCanvas.height = 32;
    const bctx = brandCanvas.getContext('2d')!;
    bctx.clearRect(0, 0, 256, 32);
    bctx.fillStyle = '#e8e8e8';
    bctx.font = 'bold 22px sans-serif';
    bctx.textAlign = 'center';
    bctx.textBaseline = 'middle';
    bctx.fillText('Insta360', 128, 17);
    const brandTex = new THREE.CanvasTexture(brandCanvas);
    brandTex.colorSpace = THREE.SRGBColorSpace;
    const brand = new THREE.Mesh(
      new THREE.PlaneGeometry(0.055, 0.007),
      new THREE.MeshBasicMaterial({ map: brandTex, transparent: true })
    );
    brand.position.set(0, 0.38, 0.0165);
    this.panoCamGroup.add(brand);
    // 機身：小長方體，深灰色
    const camBody = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.16, 0.055), bodyMat);
    camBody.position.set(0, 0.7, 0);
    camBody.castShadow = true;
    this.panoCamGroup.add(camBody);
    // 前後魚眼鏡頭：鏡頭座＋玻璃圓頂（大大的圓圓鏡頭，亮面反光）
    const lensMat = new THREE.MeshStandardMaterial({ color: 0x0d1420, roughness: 0.08, metalness: 0.9 });
    for (const sz of [-1, 1]) {
      const ringBase = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.015, 16), bodyMat);
      ringBase.rotation.x = Math.PI / 2;
      ringBase.position.set(0, 0.745, sz * 0.032);
      this.panoCamGroup.add(ringBase);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), lensMat);
      dome.rotation.x = sz < 0 ? -Math.PI / 2 : Math.PI / 2;
      dome.position.set(0, 0.745, sz * 0.04);
      this.panoCamGroup.add(dome);
    }
    // 前面小螢幕：畫一個簡單的即時畫面（天空＋太陽＋山丘＋錄影紅點＋360）
    const screenCanvas = document.createElement('canvas');
    screenCanvas.width = 128;
    screenCanvas.height = 96;
    const sctx = screenCanvas.getContext('2d')!;
    const sky = sctx.createLinearGradient(0, 0, 0, 60);
    sky.addColorStop(0, '#7ec8e3');
    sky.addColorStop(1, '#cfeef7');
    sctx.fillStyle = sky;
    sctx.fillRect(0, 0, 128, 60);
    sctx.fillStyle = '#ffd94d';
    sctx.beginPath();
    sctx.arc(100, 16, 9, 0, Math.PI * 2);
    sctx.fill();
    sctx.fillStyle = '#7fae6a';
    sctx.beginPath();
    sctx.moveTo(0, 60);
    sctx.quadraticCurveTo(40, 44, 80, 60);
    sctx.quadraticCurveTo(110, 70, 128, 58);
    sctx.lineTo(128, 96);
    sctx.lineTo(0, 96);
    sctx.closePath();
    sctx.fill();
    sctx.fillStyle = '#e2574c';
    sctx.beginPath();
    sctx.arc(12, 12, 5, 0, Math.PI * 2);
    sctx.fill();
    sctx.fillStyle = '#ffffff';
    sctx.font = 'bold 13px sans-serif';
    sctx.textAlign = 'left';
    sctx.textBaseline = 'middle';
    sctx.fillText('360', 8, 86);
    const screenTex = new THREE.CanvasTexture(screenCanvas);
    screenTex.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.075, 0.055),
      new THREE.MeshBasicMaterial({ map: screenTex })
    );
    screen.rotation.y = Math.PI;
    screen.position.set(0, 0.665, -0.0285);
    this.panoCamGroup.add(screen);
    // 螢幕下方的小按鈕
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.008, 10), bodyMat);
    btn.rotation.x = Math.PI / 2;
    btn.position.set(0, 0.625, -0.028);
    this.panoCamGroup.add(btn);
    // 棒子微微往前傾、往外斜，像真的單手舉棒拍照；位置在 setPose 的 pano 姿勢裡定
    this.panoCamGroup.rotation.set(-0.12, 0, 0.06);
    this.root.add(this.panoCamGroup);

    // 站立人物：現成 GLB 骨架模型（vinish.dev Footballer，CC BY 4.0），
    // 紅球衣→薄荷綠上衣、白短褲→米白、紅襪→米白、黑釘鞋→陶土色。
    // 載入是非同步的，載好之前先不顯示人物（遙控器／自拍棒也等人物一起）。
    RiggedFigure.load('assets/models/standing_person.glb', {
      Kit_Red: MINT,
      Kit_White: CREAM,
      Sock_Red: CREAM,
      Cleat_Black: TERRA,
    })
      .then((rig) => {
        // 模型本身面朝 +Z，轉 180 度讓它面朝人物的 -Z 前方。
        rig.group.rotation.y = Math.PI;
        this.root.add(rig.group);
        this.rig = rig;
        this.applyPose();
      })
      .catch((err) => {
        console.error('[playerFigure] 載入 standing_person.glb 失敗，站立人物無法顯示', err);
      });

    this.setPose('remote');
    this.root.visible = false;
    scene.add(this.root);
  }

  public setPose(pose: PlayerPose): void {
    this.pose = pose;
    if (pose === 'remote') {
      this.remoteGroup.visible = true;
      this.panoCamGroup.visible = false;
    } else {
      this.remoteGroup.visible = false;
      this.panoCamGroup.visible = true;
    }
    this.applyPose();
  }

  // 把目前姿勢擺到 GLB 骨架上（還沒載好就先跳過，等載好會再擺一次）。
  // 關節目標是人物本地座標（面朝 -Z）；肢段長度用模型靜止姿勢量到的值
  // （Footballer：大腿 0.432／小腿 0.432、上臂 0.304／前臂 0.263、
  // 臀高 0.977、肩寬 0.366、肩膀比臀部高 0.448）。
  private applyPose(): void {
    const rig = this.rig;
    if (!rig) return;
    const t = this.targets;
    const hipY = rig.hipHeight; // 0.977
    const shHW = rig.shoulderHalfWidth; // 0.183
    const shH = rig.shoulderHeight; // 0.448
    const hipHW = rig.hipHalfWidth; // 0.092

    t.hip.set(0, hipY, 0);
    t.shoulderL.set(-shHW, hipY + shH, 0);
    t.shoulderR.set(shHW, hipY + shH, 0);
    // 雙腿維持站姿：腳在靜止姿勢的位置，膝蓋用 IK 解（膝蓋朝前）
    t.footL.set(-hipHW, 0.081, 0.025);
    t.footR.set(hipHW, 0.081, 0.025);
    const hipL = new THREE.Vector3(-hipHW, hipY, 0);
    const hipR = new THREE.Vector3(hipHW, hipY, 0);
    solveKnee2D(hipL, t.footL, rig.thighLen, rig.shinLen, -1, t.kneeL);
    solveKnee2D(hipR, t.footR, rig.thighLen, rig.shinLen, -1, t.kneeR);

    if (this.pose === 'remote') {
      // 雙手在胸前拿遙控器：手掌收在遙控器兩側，手肘由 IK 解（往外微彎）
      t.handL.set(-0.13, 1.15, -0.34);
      t.handR.set(0.13, 1.15, -0.34);
    } else {
      // 單手舉起自拍棒：右手掌舉到頭頂旁邊握住棒子，手肘由 IK 解（往外上抬）；
      // 左手自然垂在身邊
      t.handL.set(-0.25, 0.87, 0.05);
      t.handR.set(0.3, 1.9, -0.12);
      // 自拍棒群組原點＝右手握棒處，棒子從手裡往上伸
      this.panoCamGroup.position.copy(t.handR);
    }
    solveKnee2D(t.shoulderL, t.handL, rig.upperArmLen, rig.forearmLen, 1, t.elbowL);
    solveKnee2D(t.shoulderR, t.handR, rig.upperArmLen, rig.forearmLen, 1, t.elbowR);
    rig.pose(t, 0);
  }

  /** 顯示在指定位置與朝向（yaw 跟 camping.yaw 同一個慣例，面朝 -Z 方向）。 */
  public showAt(x: number, y: number, z: number, yaw: number, pose: PlayerPose): void {
    this.root.position.set(x, y, z);
    this.root.rotation.y = yaw;
    this.setPose(pose);
    this.root.visible = true;
  }

  public hide(): void {
    this.root.visible = false;
  }
}
