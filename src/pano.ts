import * as THREE from 'three';

// ---------------------------------------------------------------------------
// 360 度環景相機：
// 1. 即時 360° 模擬取景：點選環景相機後，先出現即時全景預覽——
//    畫面就是玩家現在站的位置、即時看到的 3D 景色，單指拖動看四面八方、
//    雙指縮放，先看一圈、確認好要拍的景，再點大大的拍照鍵。
// 2. 拍照：用 CubeCamera 從玩家眼睛位置拍六個面，轉成等距圓柱全景圖
//    （2048×1024 JPEG），存進相簿。
// 3. 相簿裡的全景照片用 PanoViewer（倒扣球體＋等距圓柱貼圖）打開，
//    單指拖動看四面八方、雙指縮放。
// ---------------------------------------------------------------------------

/** 從玩家朝向算出羅盤方向（北／東北／東／東南／南／西南／西／西北＋度數）。 */
export function compassLabel(yaw: number): string {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const deg = (THREE.MathUtils.radToDeg(Math.atan2(fx, -fz)) + 360) % 360;
  const names = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
  const idx = Math.round(deg / 45) % 8;
  return `朝向：${names[idx]} ${Math.round(deg)}°`;
}

/**
 * 全景瀏覽器的初始 yaw：等距圓柱圖的正中央（u=0.5）拍的是世界 -Z 方向，
 * 而球體貼圖在瀏覽器裡正中央出現在 +X 方向；要讓打開時先看到拍攝當下
 * 玩家面對的方向，初始 yaw = 拍攝 yaw − 90°。
 */
export function viewerInitialYaw(captureYaw: number): number {
  return captureYaw - Math.PI / 2;
}

// --- CubeCamera → 等距圓柱全景圖（拍照用，單例重複使用） ---
let cubeCamera: THREE.CubeCamera | null = null;
let equirectRT: THREE.WebGLRenderTarget | null = null;
let quadScene: THREE.Scene | null = null;
let quadCam: THREE.OrthographicCamera | null = null;

function getCaptureTools(scene: THREE.Scene): {
  cube: THREE.CubeCamera;
  rt: THREE.WebGLRenderTarget;
  quad: THREE.Scene;
  cam: THREE.OrthographicCamera;
} {
  if (!cubeCamera) {
    const cubeRT = new THREE.WebGLCubeRenderTarget(1024, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    cubeCamera = new THREE.CubeCamera(0.1, 500, cubeRT);
    scene.add(cubeCamera);
  }
  if (!equirectRT) {
    equirectRT = new THREE.WebGLRenderTarget(2048, 1024, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    // 輸出寫進 sRGB 貼圖，讀出來的像素就是正確的照片顏色（跟主畫面一致）。
    equirectRT.texture.colorSpace = THREE.SRGBColorSpace;
  }
  if (!quadScene) {
    quadScene = new THREE.Scene();
    quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mat = new THREE.ShaderMaterial({
      uniforms: { tCube: { value: cubeCamera.renderTarget.texture } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `
        uniform samplerCube tCube; varying vec2 vUv;
        void main(){
          float phi = vUv.x * 6.28318530718;
          // vUv.y=1 是影像上方，必須對應天頂（theta=0、dir.y=+1）；
          // 若直接用 vUv.y*PI，上方會變成地面，整張全景上下顛倒。
          float theta = (1.0 - vUv.y) * 3.14159265359;
          vec3 dir = vec3(sin(theta)*sin(phi), cos(theta), sin(theta)*cos(phi));
          gl_FragColor = textureCube(tCube, dir);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
  }
  return { cube: cubeCamera, rt: equirectRT, quad: quadScene, cam: quadCam! };
}

/**
 * 在 position 拍一張 360 度全景照片，回傳 JPEG data URL（2048×1024）。
 * hidden 裡的物件（例如空拍機）拍照時先藏起來，不會入鏡。
 */
export function capturePanorama(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  position: THREE.Vector3,
  hidden: THREE.Object3D[] = []
): string {
  const { cube, rt, quad, cam } = getCaptureTools(scene);
  for (const o of hidden) o.visible = false;
  cube.position.copy(position);
  cube.update(renderer, scene);
  for (const o of hidden) o.visible = true;

  renderer.setRenderTarget(rt);
  renderer.render(quad, cam);
  renderer.setRenderTarget(null);

  const w = 2048;
  const h = 1024;
  const buf = new Uint8Array(4 * w * h);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);

  // readRenderTargetPixels 是由下往上讀，畫到 canvas 時要上下翻轉，
  // 第一行才是天空（全景圖的上方）。
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const rowBytes = w * 4;
  for (let y = 0; y < h; y++) {
    const srcStart = (h - 1 - y) * rowBytes;
    img.data.set(buf.subarray(srcStart, srcStart + rowBytes), y * rowBytes);
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.85);
}

// ---------------------------------------------------------------------------
// 全景照片瀏覽器：自己的小渲染器＋倒扣球體，拖動看四面八方、滾輪／雙指縮放。
// ---------------------------------------------------------------------------

export class PanoViewer {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private yaw: number;
  private pitch = 0;
  private fov = 70;
  private raf = 0;
  private disposed = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist = 0;
  private pinchStartFov = 70;
  private material: THREE.MeshBasicMaterial;
  private texture: THREE.Texture | null = null;

  constructor(container: HTMLElement, dataUrl: string, initialYaw = 0) {
    this.container = container;
    this.yaw = initialYaw;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.domElement.className = 'pano-viewer-canvas';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(70, 1, 0.1, 120);
    this.camera.rotation.order = 'YXZ';

    this.material = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(50, 48, 32), this.material);
    this.scene.add(sphere);

    // 等距圓柱貼圖是非同步載入，載好才貼上球體。
    new THREE.TextureLoader().load(dataUrl, (tex) => {
      if (this.disposed) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      this.texture = tex;
      this.material.map = tex;
      this.material.needsUpdate = true;
    });

    this.resize();
    this.bindEvents();
    const loop = () => {
      if (this.disposed) return;
      this.camera.rotation.y = this.yaw;
      this.camera.rotation.x = this.pitch;
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  public resize(): void {
    const w = this.container.clientWidth || 320;
    const h = this.container.clientHeight || 240;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private bindEvents(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinchStartDist = Math.hypot(a.x - b.x, a.y - b.y);
        this.pinchStartFov = this.fov;
      }
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      e.preventDefault();
      if (this.pointers.size === 2) {
        p.x = e.clientX;
        p.y = e.clientY;
        const [a, b] = [...this.pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinchStartDist > 0) {
          this.fov = THREE.MathUtils.clamp(
            this.pinchStartFov * (this.pinchStartDist / Math.max(1, dist)),
            35,
            100
          );
        }
        return;
      }
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      this.yaw -= dx * 0.0032;
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.003, -1.5, 1.5);
    });
    const end = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinchStartDist = 0;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.fov = THREE.MathUtils.clamp(this.fov * (e.deltaY > 0 ? 1.08 : 0.92), 35, 100);
      },
      { passive: false }
    );
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.texture?.dispose();
    this.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

// ---------------------------------------------------------------------------
// 環景相機即時預覽畫面：覆蓋層 UI（標題＋朝向＋大拍照鍵＋離開鍵）。
// 預覽本身就是主畫面即時 3D 景色（玩家站著不動、拖動看四面八方），
// 所以這裡只負責 UI，不另外開一個渲染器。
// ---------------------------------------------------------------------------

export interface PanoPreviewCallbacks {
  onCapture: () => void;
  onClose: () => void;
  onToggleView: () => void;
}

export class PanoPreviewUI {
  private rootEl: HTMLElement;
  private dirEl: HTMLElement;

  constructor(callbacks: PanoPreviewCallbacks) {
    const existing = document.getElementById('pano-preview');
    this.rootEl = existing ?? document.createElement('div');
    this.rootEl.id = 'pano-preview';
    this.rootEl.className = 'pano-preview hud-hidden';
    if (!existing) {
      this.rootEl.innerHTML = `
        <div class="pano-topbar">
          <span class="pano-title">🌐 環景相機 — 360° 即時預覽</span>
          <span id="pano-direction" class="pano-direction">朝向：北 0°</span>
        </div>
        <div class="pano-hint">拖動畫面看四面八方 • 雙指捏合縮放 • 確認好景色再拍照 • 🎥 可切換第三人稱看自己單手舉起自拍棒</div>
        <div class="pano-actions">
          <button id="pano-btn-capture" class="pano-btn pano-btn-capture" type="button">📷<span>拍照</span></button>
          <button id="pano-btn-view" class="pano-btn pano-btn-view" type="button">🎥<span>切換視角</span></button>
          <button id="pano-btn-close" class="pano-btn" type="button">✕<span>離開</span></button>
        </div>`;
      document.body.appendChild(this.rootEl);
    }
    this.dirEl = this.rootEl.querySelector('#pano-direction') as HTMLElement;
    const bindBtn = (id: string, fn: () => void) => {
      const btn = this.rootEl.querySelector(id) as HTMLButtonElement | null;
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        fn();
      });
    };
    bindBtn('#pano-btn-capture', callbacks.onCapture);
    bindBtn('#pano-btn-view', callbacks.onToggleView);
    bindBtn('#pano-btn-close', callbacks.onClose);
  }

  /** 第三人稱時按鈕亮起來，表示現在看到的是玩家單手舉起自拍棒的樣子。 */
  public setViewMode(view: 'first' | 'third'): void {
    const btn = this.rootEl.querySelector('#pano-btn-view') as HTMLElement | null;
    btn?.classList.toggle('active', view === 'third');
  }

  public show(): void {
    this.rootEl.classList.remove('hud-hidden');
  }

  public hide(): void {
    this.rootEl.classList.add('hud-hidden');
  }

  public setDirection(text: string): void {
    this.dirEl.textContent = text;
  }
}
