import * as THREE from 'three';
import type { TimePreset, WeatherType } from './types';

interface SkyKeyframe {
  t: number; // 0..1 time of day (0 = 00:00, 0.25 = 06:00, 0.5 = 12:00, 0.75 = 18:00)
  zenith: THREE.Color;
  horizon: THREE.Color;
  sunColor: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  fogColor: THREE.Color;
  sunIntensity: number;
  hemiIntensity: number;
  starsOpacity: number;
  nightFactor: number;
  mistBonus: number; // Natural dawn/morning mist boost
}

interface WeatherConfig {
  label: string;
  icon: string;
  fogDensity: number;
  fogTint: THREE.Color;
  fogTintWeight: number;
  skyDesat: number;
  skyDarken: number;
  cloudCover: number;
  sunTransmit: number;
  hemiScale: number;
  starMask: number;
  mistAlpha: number;
  rainIntensity: number;
  windBoost: number;
}

// 24-hour cyclic keyframes for rich, photorealistic coastal atmosphere
const SKY_KEYFRAMES: SkyKeyframe[] = [
  {
    t: 0.0, // 00:00 深夜
    zenith: new THREE.Color('#070d20'),
    horizon: new THREE.Color('#192a47'),
    sunColor: new THREE.Color('#9ec4ff'),
    hemiSky: new THREE.Color('#4c6ca3'),
    hemiGround: new THREE.Color('#242938'),
    fogColor: new THREE.Color('#17243d'),
    sunIntensity: 1.15,
    hemiIntensity: 1.12, // Keep >= 1.0 so beach & pine silhouettes stay readable at night
    starsOpacity: 1.0,
    nightFactor: 1.0,
    mistBonus: 0.15,
  },
  {
    t: 0.19, // 04:34 黎明前
    zenith: new THREE.Color('#172647'),
    horizon: new THREE.Color('#6f5a75'),
    sunColor: new THREE.Color('#e09b88'),
    hemiSky: new THREE.Color('#687ca8'),
    hemiGround: new THREE.Color('#34323d'),
    fogColor: new THREE.Color('#5a546b'),
    sunIntensity: 1.4,
    hemiIntensity: 1.25,
    starsOpacity: 0.52,
    nightFactor: 0.58,
    mistBonus: 0.45,
  },
  {
    t: 0.25, // 06:00 晨霧破曉
    zenith: new THREE.Color('#4a80b8'),
    horizon: new THREE.Color('#f7cca0'),
    sunColor: new THREE.Color('#ffe0a6'),
    hemiSky: new THREE.Color('#cde3fa'),
    hemiGround: new THREE.Color('#6c6252'),
    fogColor: new THREE.Color('#e5d7c6'),
    sunIntensity: 2.15,
    hemiIntensity: 1.28,
    starsOpacity: 0.04,
    nightFactor: 0.04,
    mistBonus: 0.72,
  },
  {
    t: 0.33, // 07:55 朝陽微霧
    zenith: new THREE.Color('#3a7bc4'),
    horizon: new THREE.Color('#b8ddf5'),
    sunColor: new THREE.Color('#fff2d4'),
    hemiSky: new THREE.Color('#c8e5ff'),
    hemiGround: new THREE.Color('#6b6a57'),
    fogColor: new THREE.Color('#c8e0ef'),
    sunIntensity: 2.45,
    hemiIntensity: 1.32,
    starsOpacity: 0.0,
    nightFactor: 0.0,
    mistBonus: 0.25,
  },
  {
    t: 0.52, // 12:28 朗晴日間
    zenith: new THREE.Color('#2366bd'),
    horizon: new THREE.Color('#9cd1f5'),
    sunColor: new THREE.Color('#fff9ed'),
    hemiSky: new THREE.Color('#d8efff'),
    hemiGround: new THREE.Color('#73705e'),
    fogColor: new THREE.Color('#b6daf2'),
    sunIntensity: 2.65,
    hemiIntensity: 1.38,
    starsOpacity: 0.0,
    nightFactor: 0.0,
    mistBonus: 0.0,
  },
  {
    t: 0.66, // 15:50 午後暖陽
    zenith: new THREE.Color('#316cb5'),
    horizon: new THREE.Color('#e2c698'),
    sunColor: new THREE.Color('#ffe2a4'),
    hemiSky: new THREE.Color('#ecd9b8'),
    hemiGround: new THREE.Color('#6b5d4a'),
    fogColor: new THREE.Color('#d9c9af'),
    sunIntensity: 2.45,
    hemiIntensity: 1.30,
    starsOpacity: 0.0,
    nightFactor: 0.0,
    mistBonus: 0.0,
  },
  {
    t: 0.732, // 17:34 金黃夕陽
    zenith: new THREE.Color('#2a4575'),
    horizon: new THREE.Color('#f58e4a'),
    sunColor: new THREE.Color('#ffb25c'),
    hemiSky: new THREE.Color('#ffb474'),
    hemiGround: new THREE.Color('#5a4433'),
    fogColor: new THREE.Color('#de9766'),
    sunIntensity: 2.35,
    hemiIntensity: 1.22,
    starsOpacity: 0.1,
    nightFactor: 0.06,
    mistBonus: 0.05,
  },
  {
    t: 0.792, // 19:00 暮色晚霞
    zenith: new THREE.Color('#141c3c'),
    horizon: new THREE.Color('#9e5168'),
    sunColor: new THREE.Color('#ef8367'),
    hemiSky: new THREE.Color('#707cb0'),
    hemiGround: new THREE.Color('#342d38'),
    fogColor: new THREE.Color('#5a4663'),
    sunIntensity: 1.45,
    hemiIntensity: 1.18,
    starsOpacity: 0.64,
    nightFactor: 0.56,
    mistBonus: 0.08,
  },
  {
    t: 0.87, // 20:52 繁星夜空
    zenith: new THREE.Color('#091024'),
    horizon: new THREE.Color('#1e2f4f'),
    sunColor: new THREE.Color('#9dc3ff'),
    hemiSky: new THREE.Color('#4f6ea3'),
    hemiGround: new THREE.Color('#252936'),
    fogColor: new THREE.Color('#192640'),
    sunIntensity: 1.15,
    hemiIntensity: 1.12,
    starsOpacity: 1.0,
    nightFactor: 1.0,
    mistBonus: 0.1,
  },
];

const WEATHER_CONFIGS: Record<WeatherType, WeatherConfig> = {
  clear: {
    label: '晴朗',
    icon: '☀',
    fogDensity: 0.0024,
    fogTint: new THREE.Color('#ffffff'),
    fogTintWeight: 0.0,
    skyDesat: 0.0,
    skyDarken: 1.0,
    cloudCover: 0.18,
    sunTransmit: 1.0,
    hemiScale: 1.0,
    starMask: 1.0,
    mistAlpha: 0.0,
    rainIntensity: 0.0,
    windBoost: 0.0,
  },
  mist: {
    label: '晨霧',
    icon: '〰',
    fogDensity: 0.0105,
    fogTint: new THREE.Color('#dce4ec'),
    fogTintWeight: 0.30,
    skyDesat: 0.28,
    skyDarken: 0.96,
    cloudCover: 0.42,
    sunTransmit: 0.64,
    hemiScale: 1.06,
    starMask: 0.45,
    mistAlpha: 0.95,
    rainIntensity: 0.0,
    windBoost: -0.14,
  },
  cloudy: {
    label: '微風多雲',
    icon: '☁',
    fogDensity: 0.0034,
    fogTint: new THREE.Color('#a8b6c7'),
    fogTintWeight: 0.16,
    skyDesat: 0.36,
    skyDarken: 0.86,
    cloudCover: 0.72,
    sunTransmit: 0.46,
    hemiScale: 0.94,
    starMask: 0.3,
    mistAlpha: 0.04,
    rainIntensity: 0.0,
    windBoost: 0.28,
  },
  rain: {
    label: '細雨',
    icon: '☂',
    fogDensity: 0.0062,
    fogTint: new THREE.Color('#6f8299'),
    fogTintWeight: 0.30,
    skyDesat: 0.55,
    skyDarken: 0.72,
    cloudCover: 0.92,
    sunTransmit: 0.24,
    hemiScale: 0.88,
    starMask: 0.1,
    mistAlpha: 0.16,
    rainIntensity: 1.0,
    windBoost: 0.42,
  },
};

export const TIME_ORDER: TimePreset[] = ['dawn', 'day', 'sunset', 'twilight', 'night'];
export const WEATHER_ORDER: WeatherType[] = ['clear', 'mist', 'cloudy', 'rain'];

const PRESET_TIMES: Record<TimePreset, number> = {
  dawn: 0.252,    // 06:03 晨霧破曉
  day: 0.52,      // 12:28 朗晴日間
  sunset: 0.732,  // 17:34 金黃夕陽
  twilight: 0.792,// 19:00 暮色晚霞
  night: 0.935,   // 22:26 繁星夜空
};

// Full 24-hour cycle completes in 240 real seconds (4 minutes)
const DAY_CYCLE_SECONDS = 240;

export interface IndoorZone { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number; }

export class AtmosphereSystem {
  public sunLight: THREE.DirectionalLight;
  public hemiLight: THREE.HemisphereLight;
  public fog: THREE.FogExp2;
  public sunDir = new THREE.Vector3(0.25, 0.22, 0.94).normalize();
  public currentSunColor = new THREE.Color('#ffb25c');
  public currentHorizonColor = new THREE.Color('#f58e4a');
  public nightFactor = 0.0;

  // Real-time continuous day-night & weather telemetry
  public timeOfDay = 0.715; // Start in warm golden late afternoon (~17:10)
  public autoCycle = true;
  public sunElevation = 0.22; // Real sun elevation in radians (<= 0 at night)
  public solarFactor = 0.55;  // 0..1 effective solar irradiance (elevation * weather)
  public weather: WeatherType = 'clear';
  public rainIntensity = 0.0; // 0..1 smooth current rain intensity
  public mistIntensity = 0.0; // 0..1 smooth current mist intensity
  public windBoost = 0.0;     // -0.2..+0.5 weather wind modifier
  /** 霧氣開關（2026-12-21 Mo）：關閉後霧密度與霧粒子大幅降低，看清海岸景觀；天氣本身不變。 */
  public fogEnabled = true;

  private targetWeather: WeatherType = 'clear';
  private prevWeather: WeatherType = 'clear';
  private weatherBlend = 1.0;
  private weatherTimer = 46;
  private lastDawnMistDay = -1;
  private dayCounter = 0;

  // Smooth jump transition when player presses T or naps in bunk bed
  private timeJumpTarget: number | null = null;

  private skyMesh: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private starsPoints: THREE.Points;
  private starsMat: THREE.ShaderMaterial;

  // Weather particle systems
  private rainLines: THREE.LineSegments;
  private rainMat: THREE.LineBasicMaterial;
  private rainData: Float32Array; // [x, y, z, speed] per drop
  private readonly rainCount = 680;

  private indoorZones: IndoorZone[] = [];
  private mistPoints: THREE.Points;
  private mistMat: THREE.PointsMaterial;
  private mistData: Float32Array; // [x, y, z, driftPhase] per puff
  private readonly mistCount = 120;

  // Working colors (avoid per-frame allocations)
  private cZenith = new THREE.Color();
  private cHorizon = new THREE.Color();
  private cSun = new THREE.Color();
  private cHemiSky = new THREE.Color();
  private cHemiGround = new THREE.Color();
  private cFog = new THREE.Color();
  private cFogTint = new THREE.Color();
  private cGrey = new THREE.Color();
  private cMoonDir = new THREE.Vector3();
  private cRealSunDir = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.fog = new THREE.FogExp2('#dfa172', 0.0052);
    scene.fog = this.fog;

    this.hemiLight = new THREE.HemisphereLight('#ffb97a', '#5a4636', 1.55);
    scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#ffb25c', 3.1);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 140;
    const d = 34;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Sky Dome Shader with sun/moon disc & soft procedural clouds
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: new THREE.Color('#2a4575') },
        uHorizon: { value: new THREE.Color('#f58e4a') },
        uSunColor: { value: new THREE.Color('#ffb25c') },
        uSunDir: { value: this.sunDir.clone() },
        uMoonDir: { value: new THREE.Vector3(-0.3, 0.5, -0.8).normalize() },
        uNight: { value: 0.0 },
        uCloudCover: { value: 0.18 },
        uTime: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform float uNight;
        uniform float uCloudCover;
        uniform float uTime;
        varying vec3 vDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise2(p);
            p = p * 2.03 + vec2(7.1, 3.7);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vDir);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uZenith, pow(h, 0.52));

          // Sun disc + warm atmospheric scattering halo (fades out below horizon)
          float sunVis = smoothstep(-0.08, 0.06, uSunDir.y) * (1.0 - uCloudCover * 0.65);
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float sunHalo = pow(sunDot, 9.0) * 0.42 + pow(sunDot, 64.0) * 0.52;
          float sunDisc = smoothstep(0.9978, 0.9991, sunDot);
          col += (uSunColor * sunHalo + vec3(1.0, 0.97, 0.88) * sunDisc * 1.45) * sunVis;

          // Moon disc + silver halo at night
          float moonVis = smoothstep(0.0, 0.14, uMoonDir.y) * uNight * (1.0 - uCloudCover * 0.6);
          float moonDot = max(dot(dir, normalize(uMoonDir)), 0.0);
          float moonHalo = pow(moonDot, 16.0) * 0.22 + pow(moonDot, 96.0) * 0.32;
          float moonDisc = smoothstep(0.9986, 0.9994, moonDot);
          col += (vec3(0.62, 0.78, 1.0) * moonHalo + vec3(0.92, 0.96, 1.0) * moonDisc * 1.25) * moonVis;

          // Soft drifting coastal clouds projected onto upper sky hemisphere
          if (dir.y > 0.02) {
            vec2 cloudUV = dir.xz / (dir.y + 0.24) * 0.95 + vec2(uTime * 0.009, -uTime * 0.005);
            float n = fbm(cloudUV);
            float threshold = mix(0.68, 0.28, uCloudCover);
            float cloudMask = smoothstep(threshold, threshold + 0.28, n) * smoothstep(0.02, 0.24, dir.y);
            vec3 cloudLit = mix(uHorizon * 1.12 + vec3(0.18), vec3(0.32, 0.39, 0.52), uNight * 0.8);
            vec3 cloudShade = mix(uZenith * 0.82 + vec3(0.16), vec3(0.12, 0.17, 0.28), uNight * 0.85);
            vec3 cloudCol = mix(cloudShade, cloudLit, clamp(0.45 + sunDot * 0.55, 0.0, 1.0));
            col = mix(col, cloudCol, cloudMask * mix(0.38, 0.82, uCloudCover));
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(280, 32, 20), this.skyMat);
    scene.add(this.skyMesh);

    // Twinkling Starfield dome with per-star twinkle phase & brightness
    const starCount = 1150;
    const starPos = new Float32Array(starCount * 3);
    const starPhase = new Float32Array(starCount);
    const starSize = new Float32Array(starCount);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.08 + Math.random() * 0.92);
      const r = 242;
      starPos[i * 3 + 0] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      starPhase[i] = Math.random() * Math.PI * 2;
      starSize[i] = 1.6 + Math.pow(Math.random(), 2.2) * 3.2;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(starPhase, 1));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1));
    this.starsMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: 0.1 },
        uTime: { value: 0.0 },
      },
      vertexShader: `
        attribute float aPhase;
        attribute float aSize;
        uniform float uTime;
        varying float vTwinkle;
        void main() {
          vTwinkle = 0.62 + 0.38 * sin(uTime * 2.4 + aPhase * 3.7);
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (0.85 + 0.25 * vTwinkle);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        varying float vTwinkle;
        void main() {
          vec2 c = gl_PointCoord - vec2(0.5);
          float d = length(c);
          if (d > 0.5) discard;
          float core = smoothstep(0.5, 0.05, d);
          vec3 col = mix(vec3(0.84, 0.91, 1.0), vec3(1.0, 0.95, 0.84), vTwinkle);
          gl_FragColor = vec4(col, core * uOpacity * vTwinkle);
        }
      `,
    });
    this.starsPoints = new THREE.Points(starGeo, this.starsMat);
    scene.add(this.starsPoints);

    // --- 3D Gentle Rain Particles (LineSegments) ---
    this.rainData = new Float32Array(this.rainCount * 4);
    const rainPositions = new Float32Array(this.rainCount * 6);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainData[i * 4 + 0] = (Math.random() - 0.5) * 56;
      this.rainData[i * 4 + 1] = Math.random() * 24;
      this.rainData[i * 4 + 2] = (Math.random() - 0.5) * 56;
      this.rainData[i * 4 + 3] = 15.5 + Math.random() * 6.5;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: '#c9dff5',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    scene.add(this.rainLines);

    // --- 3D Drifting Morning Mist / Coastal Fog Wisps ---
    this.mistData = new Float32Array(this.mistCount * 4);
    const mistPositions = new Float32Array(this.mistCount * 3);
    for (let i = 0; i < this.mistCount; i++) {
      const mx = (Math.random() - 0.5) * 86;
      const my = 0.9 + Math.random() * 4.5;
      const mz = (Math.random() - 0.5) * 86;
      this.mistData[i * 4 + 0] = mx;
      this.mistData[i * 4 + 1] = my;
      this.mistData[i * 4 + 2] = mz;
      this.mistData[i * 4 + 3] = Math.random() * Math.PI * 2;
      mistPositions[i * 3 + 0] = mx;
      mistPositions[i * 3 + 1] = my;
      mistPositions[i * 3 + 2] = mz;
    }
    const mistGeo = new THREE.BufferGeometry();
    mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPositions, 3));
    this.mistMat = new THREE.PointsMaterial({
      map: this.createMistTexture(),
      color: '#eef3f7',
      size: 11.0,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      fog: false,
    });
    this.mistPoints = new THREE.Points(mistGeo, this.mistMat);
    this.mistPoints.frustumCulled = false;
    this.mistPoints.visible = false;
    scene.add(this.mistPoints);

    this.applyAtmosphere(0);
  }

  private createMistTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.55)');
      grad.addColorStop(0.45, 'rgba(245, 250, 255, 0.26)');
      grad.addColorStop(1.0, 'rgba(245, 250, 255, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public setTimeOfDay(normalizedTime: number): void {
    this.timeOfDay = ((normalizedTime % 1) + 1) % 1;
    this.timeJumpTarget = null;
    this.applyAtmosphere(0);
  }

  public setPreset(next: TimePreset, instant = false): void {
    const targetT = PRESET_TIMES[next];
    if (instant) {
      this.timeOfDay = targetT;
      this.timeJumpTarget = null;
      // When jumping explicitly to dawn, give a gentle morning mist atmosphere if currently clear
      if (next === 'dawn' && this.targetWeather === 'clear') {
        this.setWeather('mist', true);
      }
      this.applyAtmosphere(0);
      return;
    }
    this.timeJumpTarget = targetT;
    if (next === 'dawn' && this.targetWeather === 'clear') {
      this.setWeather('mist', false);
    }
  }

  public cyclePreset(): TimePreset {
    const cur = this.getPreset();
    const idx = TIME_ORDER.indexOf(cur);
    const next = TIME_ORDER[(idx + 1) % TIME_ORDER.length];
    this.setPreset(next, false);
    return next;
  }

  public setWeather(next: WeatherType, instant = false): void {
    this.weatherTimer = 52 + Math.random() * 30;
    if (instant) {
      this.prevWeather = next;
      this.targetWeather = next;
      this.weather = next;
      this.weatherBlend = 1.0;
      this.applyAtmosphere(0);
      return;
    }
    if (next === this.targetWeather) return;
    this.prevWeather = this.targetWeather;
    this.targetWeather = next;
    this.weather = next;
    this.weatherBlend = 0.0;
  }

  /** 室內範圍（客廳／車庫）：雨與霧粒子不進室內，窗外／門外照常（Mo 2026-12-13）。 */
  public setIndoorZones(zones: IndoorZone[]): void { this.indoorZones = zones; }

  private isIndoors(x: number, y: number, z: number): boolean {
    return this.indoorZones.some((zn) => x >= zn.minX && x <= zn.maxX && z >= zn.minZ && z <= zn.maxZ && y <= zn.maxY);
  }

  public setFogEnabled(enabled: boolean): boolean {
    this.fogEnabled = enabled;
    this.applyAtmosphere(0);
    return this.fogEnabled;
  }
  public toggleFog(): boolean { return this.setFogEnabled(!this.fogEnabled); }

  public cycleWeather(): WeatherType {
    const idx = WEATHER_ORDER.indexOf(this.targetWeather);
    const next = WEATHER_ORDER[(idx + 1) % WEATHER_ORDER.length];
    this.setWeather(next, false);
    return next;
  }

  public getPreset(): TimePreset {
    const t = this.timeJumpTarget ?? this.timeOfDay;
    if (t >= 0.21 && t < 0.34) return 'dawn';
    if (t >= 0.34 && t < 0.68) return 'day';
    if (t >= 0.68 && t < 0.77) return 'sunset';
    if (t >= 0.77 && t < 0.84) return 'twilight';
    return 'night';
  }

  public getPresetLabel(): string {
    const p = this.getPreset();
    if (p === 'dawn') return this.mistIntensity > 0.35 ? '晨霧破曉' : '清晨微光';
    if (p === 'day') return this.targetWeather === 'clear' ? '晴朗日間' : '日間';
    if (p === 'sunset') return '金黃夕陽';
    if (p === 'twilight') return '暮色晚霞';
    return this.targetWeather === 'rain' ? '雨夜海岸' : '繁星夜空';
  }

  public getWeatherLabel(): string {
    if (this.targetWeather === 'mist') {
      return this.getPreset() === 'dawn' ? '晨霧' : '薄霧';
    }
    return WEATHER_CONFIGS[this.targetWeather].label;
  }

  public getWeatherIcon(): string {
    if (this.targetWeather === 'clear' && this.nightFactor > 0.6) return '🌙';
    return WEATHER_CONFIGS[this.targetWeather].icon;
  }

  public getFormattedTime(): string {
    const totalMinutes = Math.floor((((this.timeOfDay % 1) + 1) % 1) * 24 * 60);
    const hh = Math.floor(totalMinutes / 60) % 24;
    const mm = totalMinutes % 60;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  private sampleKeyframes(tNorm: number): {
    a: SkyKeyframe;
    b: SkyKeyframe;
    k: number;
  } {
    const t = ((tNorm % 1) + 1) % 1;
    const n = SKY_KEYFRAMES.length;
    for (let i = 0; i < n; i++) {
      const a = SKY_KEYFRAMES[i];
      const b = SKY_KEYFRAMES[(i + 1) % n];
      const tA = a.t;
      const tB = i === n - 1 ? b.t + 1.0 : b.t;
      const tCur = i === n - 1 && t < a.t ? t + 1.0 : t;
      if (tCur >= tA && tCur <= tB) {
        const span = Math.max(0.0001, tB - tA);
        const u = THREE.MathUtils.clamp((tCur - tA) / span, 0, 1);
        return { a, b, k: THREE.MathUtils.smoothstep(u, 0, 1) };
      }
    }
    return { a: SKY_KEYFRAMES[0], b: SKY_KEYFRAMES[0], k: 0 };
  }

  private applyAtmosphere(elapsed: number): void {
    const { a, b, k } = this.sampleKeyframes(this.timeOfDay);

    // Base time-of-day colors
    this.cZenith.lerpColors(a.zenith, b.zenith, k);
    this.cHorizon.lerpColors(a.horizon, b.horizon, k);
    this.cSun.lerpColors(a.sunColor, b.sunColor, k);
    this.cHemiSky.lerpColors(a.hemiSky, b.hemiSky, k);
    this.cHemiGround.lerpColors(a.hemiGround, b.hemiGround, k);
    this.cFog.lerpColors(a.fogColor, b.fogColor, k);

    const baseSunIntensity = THREE.MathUtils.lerp(a.sunIntensity, b.sunIntensity, k);
    const baseHemiIntensity = THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, k);
    const baseStars = THREE.MathUtils.lerp(a.starsOpacity, b.starsOpacity, k);
    const baseNight = THREE.MathUtils.lerp(a.nightFactor, b.nightFactor, k);
    const dawnMistBonus = THREE.MathUtils.lerp(a.mistBonus, b.mistBonus, k);

    // Smoothly blend weather parameters
    const wa = WEATHER_CONFIGS[this.prevWeather];
    const wb = WEATHER_CONFIGS[this.targetWeather];
    const wk = THREE.MathUtils.smoothstep(this.weatherBlend, 0, 1);

    const fogDensity = (THREE.MathUtils.lerp(wa.fogDensity, wb.fogDensity, wk) + dawnMistBonus * 0.0016) * (this.fogEnabled ? 1 : 0.1);
    const fogTintWeight = THREE.MathUtils.lerp(wa.fogTintWeight, wb.fogTintWeight, wk);
    this.cFogTint.lerpColors(wa.fogTint, wb.fogTint, wk);
    const skyDesat = THREE.MathUtils.lerp(wa.skyDesat, wb.skyDesat, wk);
    const skyDarken = THREE.MathUtils.lerp(wa.skyDarken, wb.skyDarken, wk);
    const cloudCover = THREE.MathUtils.lerp(wa.cloudCover, wb.cloudCover, wk);
    const sunTransmit = THREE.MathUtils.lerp(wa.sunTransmit, wb.sunTransmit, wk);
    const hemiScale = THREE.MathUtils.lerp(wa.hemiScale, wb.hemiScale, wk);
    const starMask = THREE.MathUtils.lerp(wa.starMask, wb.starMask, wk);
    this.mistIntensity = this.fogEnabled ? THREE.MathUtils.clamp(
      THREE.MathUtils.lerp(wa.mistAlpha, wb.mistAlpha, wk) + dawnMistBonus * 0.35,
      0,
      1
    ) : 0;
    this.rainIntensity = THREE.MathUtils.lerp(wa.rainIntensity, wb.rainIntensity, wk);
    this.windBoost = THREE.MathUtils.lerp(wa.windBoost, wb.windBoost, wk);

    // Apply weather sky desaturation & mood tint
    const applySkyWeather = (col: THREE.Color) => {
      const lum = col.r * 0.299 + col.g * 0.587 + col.b * 0.114;
      this.cGrey.setRGB(lum, lum * 1.02, lum * 1.07);
      col.lerp(this.cGrey, skyDesat);
      col.multiplyScalar(skyDarken);
    };
    applySkyWeather(this.cZenith);
    applySkyWeather(this.cHorizon);

    // Tint fog softly (adapt tint brightness to nightFactor so mist/fog doesn't glow blindingly white at night)
    this.cFogTint.multiplyScalar(1.0 - baseNight * 0.72);
    this.cFog.lerp(this.cFogTint, fogTintWeight);

    // Continuous celestial orbital path:
    // Sun rises ~05:30 (t=0.23), peaks ~12:30 (t=0.52), sets over the ocean ~18:15 (t=0.76)
    const sunAngle = (this.timeOfDay - 0.25) * Math.PI * 2; // 0 at 06:00, PI/2 at 12:00, PI at 18:00
    const sunElev = Math.sin(sunAngle) * 1.02; // radians (-1.02..+1.02)
    this.sunElevation = sunElev;

    // Azimuth sweeps smoothly so sunset sits romantically over the ocean (+Z)
    const sunAzim = -Math.cos(sunAngle) * 0.92 + 0.18;
    this.cRealSunDir.set(
      Math.sin(sunAzim) * Math.cos(Math.max(-0.4, sunElev)),
      Math.sin(sunElev),
      Math.cos(sunAzim) * Math.cos(Math.max(-0.4, sunElev))
    ).normalize();

    // Moon follows opposite arc across the night sky
    const moonElev = Math.sin(sunAngle + Math.PI) * 0.78;
    const moonAzim = -Math.cos(sunAngle + Math.PI) * 0.65 - 0.25;
    this.cMoonDir.set(
      Math.sin(moonAzim) * Math.cos(Math.max(-0.2, moonElev)),
      Math.max(0.14, Math.sin(moonElev)),
      Math.cos(moonAzim) * Math.cos(Math.max(-0.2, moonElev))
    ).normalize();

    // Active directional light direction smoothly hands off from Sun to Moon near horizon
    const useMoon = THREE.MathUtils.smoothstep(baseNight, 0.45, 0.85);
    this.sunDir.copy(this.cRealSunDir).lerp(this.cMoonDir, useMoon).normalize();
    if (this.sunDir.y < 0.12) {
      this.sunDir.y = 0.12;
      this.sunDir.normalize();
    }

    // Real-time solar irradiance factor for campervan roof solar panels (0 at night, peaks at clear noon)
    const sunAbove = Math.max(0, Math.sin(Math.max(0, sunElev)));
    this.solarFactor = THREE.MathUtils.clamp(Math.pow(sunAbove, 0.82) * sunTransmit, 0, 1);

    this.currentSunColor.copy(this.cSun);
    this.currentHorizonColor.copy(this.cHorizon);
    this.nightFactor = baseNight;

    // Update sky shader uniforms
    this.skyMat.uniforms.uZenith.value.copy(this.cZenith);
    this.skyMat.uniforms.uHorizon.value.copy(this.cHorizon);
    this.skyMat.uniforms.uSunColor.value.copy(this.cSun);
    this.skyMat.uniforms.uSunDir.value.copy(this.cRealSunDir);
    this.skyMat.uniforms.uMoonDir.value.copy(this.cMoonDir);
    this.skyMat.uniforms.uNight.value = baseNight;
    this.skyMat.uniforms.uCloudCover.value = cloudCover;
    this.skyMat.uniforms.uTime.value = elapsed;

    // Update directional & hemisphere lighting (keep night readable >= 1.0 hemi)
    this.sunLight.color.copy(this.cSun);
    this.sunLight.intensity = Math.max(0.55, baseSunIntensity * THREE.MathUtils.lerp(1.0, sunTransmit, 1.0 - baseNight * 0.65));
    this.hemiLight.color.copy(this.cHemiSky);
    this.hemiLight.groundColor.copy(this.cHemiGround);
    this.hemiLight.intensity = Math.max(1.02, baseHemiIntensity * hemiScale);

    // Update exponential fog
    this.fog.color.copy(this.cFog);
    this.fog.density = fogDensity;

    // Update twinkling stars
    this.starsMat.uniforms.uOpacity.value = baseStars * starMask;
    this.starsMat.uniforms.uTime.value = elapsed;
    this.starsPoints.visible = baseStars * starMask > 0.015;
  }

  private pickNextAutoWeather(): WeatherType {
    const preset = this.getPreset();
    const r = Math.random();
    if (preset === 'dawn') {
      // High chance of atmospheric morning mist at dawn
      if (r < 0.58) return 'mist';
      if (r < 0.85) return 'clear';
      return 'cloudy';
    }
    if (preset === 'night') {
      // Favor clear starry skies at night, occasional light mist or clouds
      if (r < 0.62) return 'clear';
      if (r < 0.82) return 'mist';
      if (r < 0.94) return 'cloudy';
      return 'rain';
    }
    // Daytime / sunset variety
    if (r < 0.42) return 'clear';
    if (r < 0.68) return 'cloudy';
    if (r < 0.86) return 'mist';
    return 'rain';
  }

  private updateParticles(dt: number, elapsed: number, focusPos: THREE.Vector3): void {
    // --- Gentle Rain ---
    const showRain = this.rainIntensity > 0.03;
    this.rainLines.visible = showRain;
    if (showRain) {
      this.rainMat.opacity = this.rainIntensity * 0.44;
      const posAttr = this.rainLines.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const windX = 2.4 + this.windBoost * 3.2;
      const streakLen = 0.65;

      for (let i = 0; i < this.rainCount; i++) {
        const idx4 = i * 4;
        let rx = this.rainData[idx4 + 0];
        let ry = this.rainData[idx4 + 1];
        let rz = this.rainData[idx4 + 2];
        const spd = this.rainData[idx4 + 3];

        ry -= spd * dt;
        rx += windX * dt;
        if (ry < -1.0) {
          ry = 22.0 + Math.random() * 4.0;
          rx = (Math.random() - 0.5) * 56;
          rz = (Math.random() - 0.5) * 56;
        }
        if (rx > 28) rx -= 56;
        if (rx < -28) rx += 56;

        this.rainData[idx4 + 0] = rx;
        this.rainData[idx4 + 1] = ry;
        this.rainData[idx4 + 2] = rz;

        const wx = focusPos.x + rx;
        const wy = focusPos.y + ry;
        const wz = focusPos.z + rz;
        if (this.isIndoors(wx, wy, wz)) {
          // 室內不漏雨：這滴藏到地下，落到地面後在室外重生
          const idx6h = i * 6;
          arr[idx6h + 0] = wx; arr[idx6h + 1] = -60; arr[idx6h + 2] = wz;
          arr[idx6h + 3] = wx; arr[idx6h + 4] = -60; arr[idx6h + 5] = wz;
          continue;
        }

        const idx6 = i * 6;
        arr[idx6 + 0] = wx;
        arr[idx6 + 1] = wy;
        arr[idx6 + 2] = wz;
        arr[idx6 + 3] = wx - windX * 0.035;
        arr[idx6 + 4] = wy + streakLen;
        arr[idx6 + 5] = wz;
      }
      posAttr.needsUpdate = true;
    }

    // --- Drifting Morning Mist / Coastal Fog Wisps ---
    const showMist = this.mistIntensity > 0.05;
    this.mistPoints.visible = showMist;
    if (showMist) {
      this.mistMat.opacity = this.mistIntensity * (0.13 - this.nightFactor * 0.05);
      this.mistMat.color.copy(this.cFog).lerp(new THREE.Color('#ffffff'), 0.20);
      const posAttr = this.mistPoints.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < this.mistCount; i++) {
        const idx4 = i * 4;
        let mx = this.mistData[idx4 + 0];
        const my = this.mistData[idx4 + 1];
        let mz = this.mistData[idx4 + 2];
        const ph = this.mistData[idx4 + 3];

        mx += dt * (0.85 + Math.sin(elapsed * 0.3 + ph) * 0.25);
        mz += dt * Math.cos(elapsed * 0.22 + ph) * 0.22;
        if (mx > 43) mx -= 86;
        if (mx < -43) mx += 86;
        if (mz > 43) mz -= 86;
        if (mz < -43) mz += 86;

        this.mistData[idx4 + 0] = mx;
        this.mistData[idx4 + 2] = mz;

        const mwx = focusPos.x + mx;
        const mwy = Math.max(0.6, focusPos.y + my + Math.sin(elapsed * 0.45 + ph) * 0.45);
        const mwz = focusPos.z + mz;
        arr[i * 3 + 0] = mwx;
        arr[i * 3 + 1] = this.isIndoors(mwx, mwy, mwz) ? -60 : mwy;
        arr[i * 3 + 2] = mwz;
      }
      posAttr.needsUpdate = true;
    }
  }

  public update(dt: number, elapsed: number, focusPos: THREE.Vector3, advanceAuto = true): void {
    // 1. Advance continuous 24h time-of-day (or smoothly glide to jump target)
    if (this.timeJumpTarget !== null) {
      let diff = this.timeJumpTarget - this.timeOfDay;
      if (diff < 0) diff += 1.0; // Always advance forward smoothly
      if (diff > 0.72) diff -= 1.0; // Take shorter path if very close behind
      const step = dt * 0.28;
      if (Math.abs(diff) <= step) {
        this.timeOfDay = this.timeJumpTarget;
        this.timeJumpTarget = null;
      } else {
        this.timeOfDay = (this.timeOfDay + Math.sign(diff) * step + 1.0) % 1.0;
      }
    } else if (this.autoCycle && advanceAuto) {
      const prevT = this.timeOfDay;
      this.timeOfDay = (this.timeOfDay + dt / DAY_CYCLE_SECONDS) % 1.0;
      if (this.timeOfDay < prevT) {
        this.dayCounter++;
      }

      // Automatically invite morning mist when entering dawn (around 05:15)
      if (this.timeOfDay >= 0.22 && this.timeOfDay <= 0.27 && this.lastDawnMistDay !== this.dayCounter) {
        this.lastDawnMistDay = this.dayCounter;
        if (this.targetWeather === 'clear') {
          this.setWeather('mist', false);
        }
      }
    }

    // 2. Smooth weather blending & automatic weather shifts
    if (this.weatherBlend < 1.0) {
      this.weatherBlend = Math.min(1.0, this.weatherBlend + dt * 0.14);
    }
    if (advanceAuto) {
      this.weatherTimer -= dt;
      if (this.weatherTimer <= 0) {
        this.weatherTimer = 52 + Math.random() * 34;
        const nextW = this.pickNextAutoWeather();
        if (nextW !== this.targetWeather) {
          this.setWeather(nextW, false);
        }
      }
    }

    // 3. Apply sky, sun/moon, fog, and stars
    this.applyAtmosphere(elapsed);
    this.starsPoints.rotation.y = elapsed * 0.004;

    // 4. Update 3D rain & mist particles around active focus position
    this.updateParticles(dt, elapsed, focusPos);

    // 5. Keep sky dome & shadow frustum centered around active player/van
    this.skyMesh.position.set(focusPos.x, 0, focusPos.z);
    this.starsPoints.position.set(focusPos.x, 0, focusPos.z);

    this.sunLight.target.position.set(focusPos.x, focusPos.y, focusPos.z);
    this.sunLight.position.set(
      focusPos.x + this.sunDir.x * 58,
      focusPos.y + this.sunDir.y * 58,
      focusPos.z + this.sunDir.z * 58
    );
  }
}
