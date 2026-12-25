import * as THREE from 'three';
import type { Obstacle } from './types';
import {
  getTerrainHeight,
  getRoadCenterZ,
  LAKE_CENTER,
  LAKE_WATER_Y,
  WATERFALL_BLUFF,
  LIGHTHOUSE_POS,
  MEADOW_CENTER,
  FOREST_CENTER,
} from './terrain';
import { applyWindSway } from './vegetation';

// ---------------------------------------------------------------------------
// New scenery (2026-12-11, for the drone's 360° / tilt camera):
// mountain lake + waterfall, coastal cliffs + lighthouse, flower meadow +
// eastern pine forest. Same art style as the beach / mountain scenes:
// sage / cream / warm-wood palette, same pine_tree + rock GLBs, same
// dirt-road texture language. Nothing here introduces a new visual style.
// ---------------------------------------------------------------------------

const SAGE = '#5d8f73';
const CREAM = '#efe6d0';
const WOOD = '#7a5a38';
const WOOD_DARK = '#5d4126';
const SLATE = '#2e3a3f';
const STONE = '#8a8f96';

function std(color: string, roughness = 0.85, metalness = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSignTexture(lines: string[]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 288;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = WOOD;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = CREAM;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, c.width - 28, c.height - 28);
  ctx.fillStyle = '#fdf6e3';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 64px sans-serif';
  lines.forEach((line, i) => {
    ctx.fillText(line, c.width / 2, 84 + i * 78);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Soft white blob (waterfall foam / mist puffs). */
function makeBlobTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const blob = (x: number, y: number, r: number, a: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  blob(64, 70, 52, 0.9);
  blob(40, 84, 34, 0.7);
  blob(90, 82, 30, 0.7);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Vertical falling-water streaks (scrolls downward in update). */
function makeFallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = 'rgba(178, 224, 238, 0.55)';
  ctx.fillRect(0, 0, c.width, c.height);
  const rng = mulberry32(77);
  for (let i = 0; i < 26; i++) {
    const x = rng() * c.width;
    const w = 2 + rng() * 7;
    const a = 0.35 + rng() * 0.55;
    ctx.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`;
    ctx.fillRect(x, 0, w, c.height);
  }
  for (let i = 0; i < 14; i++) {
    const x = rng() * c.width;
    const y = rng() * c.height;
    ctx.fillStyle = `rgba(255,255,255,${(0.25 + rng() * 0.4).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 3 + rng() * 5, 8 + rng() * 16, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1.6);
  return tex;
}

/** Red / white horizontal bands for the lighthouse tower. */
function makeLighthouseTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const bands = ['#f5efe2', '#d94f3d', '#f5efe2', '#d94f3d', '#f5efe2'];
  bands.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.fillRect(0, (i * c.height) / bands.length, c.width, c.height / bands.length + 1);
  });
  // Soft vertical shading so the cylinder reads as round, not flat
  const g = ctx.createLinearGradient(0, 0, c.width, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.18)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.10)');
  g.addColorStop(0.55, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface SceneryModels {
  pineTree: THREE.Group;
  rock: THREE.Group;
}

export class ScenerySystem {
  public group = new THREE.Group();
  private obstacles: Obstacle[] = [];
  private waterMat: THREE.ShaderMaterial;
  private fallTex: THREE.CanvasTexture;
  private foamSprites: THREE.Sprite[] = [];
  private beamGroup = new THREE.Group();
  private beamMat: THREE.MeshBasicMaterial;
  private lampMat: THREE.MeshStandardMaterial;
  private spot: THREE.SpotLight;
  private lampBaseY = 0;

  constructor(scene: THREE.Scene, models: SceneryModels) {
    const g = this.group;
    const rng = mulberry32(20261211);

    // ================= 1. Mountain lake =================
    // Calm reflective water disc (own small shader, same sun/sky/night uniforms as the ocean)
    const waterUniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.25, 0.88).normalize() },
        uSunColor: { value: new THREE.Color('#ffaa58') },
        uSkyColor: { value: new THREE.Color('#5a7ba6') },
        uNight: { value: 0.0 },
      },
    ]);
    this.waterMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: waterUniforms,
      vertexShader: `
        #include <common>
        #include <fog_pars_vertex>
        uniform float uTime;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float w1 = sin(wp.x * 0.9 + uTime * 1.4) * 0.035;
          float w2 = cos(wp.z * 0.7 + uTime * 1.1) * 0.03;
          wp.y += w1 + w2;
          float d1 = cos(wp.x * 0.9 + uTime * 1.4) * 0.035 * 0.9;
          float d2 = -sin(wp.z * 0.7 + uTime * 1.1) * 0.03 * 0.7;
          vNormalW = normalize(vec3(-d1, 1.0, -d2));
          vWorldPos = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        #include <common>
        #include <fog_pars_fragment>
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        uniform float uNight;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          vec3 deepDay = vec3(0.06, 0.30, 0.34);
          vec3 shallowDay = vec3(0.18, 0.52, 0.50);
          vec3 deepNight = vec3(0.03, 0.08, 0.13);
          vec3 shallowNight = vec3(0.07, 0.18, 0.23);
          vec3 deepCol = mix(deepDay, deepNight, uNight);
          vec3 shallowCol = mix(shallowDay, shallowNight, uNight);
          float edge = smoothstep(15.2, 11.0, length(vWorldPos.xz - vec2(${LAKE_CENTER.x.toFixed(1)}, ${LAKE_CENTER.z.toFixed(1)})));
          vec3 waterCol = mix(deepCol, shallowCol, edge * 0.7);
          waterCol = mix(waterCol, uSkyColor * 0.9, fresnel * 0.55);
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 64.0) * 1.1;
          waterCol += uSunColor * spec;
          // Faint drifting sparkle so the surface reads as alive, not a flat disc
          float sparkle = sin(vWorldPos.x * 2.1 + uTime * 1.8) * sin(vWorldPos.z * 1.7 - uTime * 1.4);
          waterCol += vec3(0.05) * smoothstep(0.75, 1.0, sparkle);
          gl_FragColor = vec4(waterCol, 0.93);
          #include <fog_fragment>
        }
      `,
    });
    const lakeWater = new THREE.Mesh(new THREE.CircleGeometry(15.2, 48), this.waterMat);
    lakeWater.rotation.x = -Math.PI / 2;
    lakeWater.position.set(LAKE_CENTER.x, LAKE_WATER_Y, LAKE_CENTER.z);
    lakeWater.receiveShadow = true;
    g.add(lakeWater);
    // Lake is water, not a road: keep the van & walker on the shore
    this.obstacles.push({ x: LAKE_CENTER.x, z: LAKE_CENTER.z, radius: 14.5 });

    // Lake shore boulders (decorative ring, same rock GLB as the coast)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + rng() * 0.5;
      const r = 15.8 + rng() * 1.6;
      const rx = LAKE_CENTER.x + Math.cos(a) * r;
      const rz = LAKE_CENTER.z + Math.sin(a) * r;
      // Leave the waterfall side open (north rim is the cliff face)
      if (Math.sin(a) < -0.55) continue;
      const rock = models.rock.clone();
      const s = 0.9 + rng() * 0.9;
      rock.scale.set(s, s * 0.7, s);
      rock.rotation.y = rng() * Math.PI * 2;
      rock.position.set(rx, getTerrainHeight(rx, rz) - 0.15, rz);
      g.add(rock);
    }

    // ================= 2. Waterfall =================
    // Rock chute slab from the bluff top down into the lake, computed from the
    // real terrain so it always sits on the cliff face (top = bluff, bottom = lake).
    const topY = getTerrainHeight(WATERFALL_BLUFF.x, WATERFALL_BLUFF.z) + 0.3;
    const topPt = new THREE.Vector3(WATERFALL_BLUFF.x, topY, WATERFALL_BLUFF.z + 2.5);
    const botPt = new THREE.Vector3(LAKE_CENTER.x, LAKE_WATER_Y + 0.4, LAKE_CENTER.z - 5.0);
    const chuteDir = botPt.clone().sub(topPt);
    const chuteLen = chuteDir.length();
    const chuteTheta = Math.atan2(-chuteDir.y, chuteDir.z); // rotation.x for the slab
    const chuteMid = topPt.clone().add(botPt).multiplyScalar(0.5);
    const chuteNormal = new THREE.Vector3(0, Math.cos(chuteTheta), Math.sin(chuteTheta));

    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(4.6, 0.5, chuteLen),
      std('#7d7468', 0.95)
    );
    slab.position.copy(chuteMid);
    slab.rotation.x = chuteTheta;
    slab.castShadow = true;
    slab.receiveShadow = true;
    g.add(slab);
    // Side walls framing the chute so the water reads as a channel, not a sheet
    for (const sx of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.1, chuteLen * 0.92), std('#6b6257', 0.95));
      wall.position.copy(chuteMid).add(new THREE.Vector3(sx * 2.45, 0.35, 0));
      wall.rotation.x = chuteTheta;
      wall.castShadow = true;
      g.add(wall);
    }
    // Falling water: scrolling streak texture on the slab face
    this.fallTex = makeFallTexture();
    const fallGeo = new THREE.PlaneGeometry(3.5, chuteLen - 0.8);
    fallGeo.rotateX(-Math.PI / 2);
    const fallMat = new THREE.MeshStandardMaterial({
      map: this.fallTex,
      transparent: true,
      opacity: 0.88,
      roughness: 0.3,
      metalness: 0.05,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fall = new THREE.Mesh(fallGeo, fallMat);
    fall.position.copy(chuteMid).addScaledVector(chuteNormal, 0.32);
    fall.rotation.x = chuteTheta;
    g.add(fall);
    // Source pool on the bluff top where the stream starts
    const pool = new THREE.Mesh(
      new THREE.CircleGeometry(2.3, 24),
      new THREE.MeshStandardMaterial({ color: '#6fb8d8', roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.9 })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(topPt.x, topPt.y + 0.12, topPt.z - 0.6);
    g.add(pool);
    // White foam / mist puffs at the plunge base
    const blobTex = makeBlobTexture();
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.SpriteMaterial({
        map: blobTex,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.position.set(
        botPt.x + (rng() - 0.5) * 3.2,
        LAKE_WATER_Y + 0.25 + rng() * 0.5,
        botPt.z + (rng() - 0.5) * 1.4
      );
      sp.scale.set(2.0 + rng() * 1.4, 1.2 + rng() * 0.8, 1);
      sp.userData.phase = rng() * Math.PI * 2;
      this.foamSprites.push(sp);
      g.add(sp);
    }
    // Two big plunge rocks at the chute foot so the falling water lands on
    // stone, not on thin air where the cliff face drops away below the slab
    for (const [px, pz, ps] of [
      [69.3, -66.2, 2.2],
      [74.6, -66.6, 2.0],
    ] as [number, number, number][]) {
      const rock = models.rock.clone();
      rock.scale.set(ps, ps * 0.75, ps);
      rock.rotation.y = rng() * Math.PI * 2;
      rock.position.set(px, getTerrainHeight(px, pz) - 0.2, pz);
      g.add(rock);
    }

    // ================= 3. Coastal cliffs + lighthouse =================
    const lhBaseY = getTerrainHeight(LIGHTHOUSE_POS.x, LIGHTHOUSE_POS.z);
    const lh = new THREE.Group();
    // Stone plinth so the tower sits level on the uneven headland
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.9, 1.0, 12), std(STONE, 0.95));
    plinth.position.y = 0.5;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    lh.add(plinth);
    // Tower: white / red bands (canvas texture, same palette as the van)
    const tower = new THREE.Mesh(
      new THREE.CylinderGeometry(1.05, 1.5, 10, 16),
      new THREE.MeshStandardMaterial({ map: makeLighthouseTexture(), roughness: 0.6 })
    );
    tower.position.y = 1.0 + 5.0;
    tower.castShadow = true;
    tower.receiveShadow = true;
    lh.add(tower);
    // Gallery platform + lamp room + dark roof
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.28, 16), std(SLATE, 0.7, 0.3));
    gallery.position.y = 11.15;
    gallery.castShadow = true;
    lh.add(gallery);
    const lampRoom = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 0.95, 1.4, 12),
      new THREE.MeshStandardMaterial({ color: '#cfe8f5', roughness: 0.12, metalness: 0.3, transparent: true, opacity: 0.45 })
    );
    lampRoom.position.y = 12.0;
    lh.add(lampRoom);
    this.lampMat = new THREE.MeshStandardMaterial({
      color: '#ffe9a8',
      emissive: new THREE.Color('#ffd27a'),
      emissiveIntensity: 1.4,
      roughness: 0.3,
    });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 12), this.lampMat);
    lamp.position.y = 12.0;
    lh.add(lamp);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.3, 1.1, 16), std('#3a2f28', 0.7, 0.2));
    roof.position.y = 13.25;
    roof.castShadow = true;
    lh.add(roof);
    // Wood door (land side) + two small windows
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.8, 0.12), std(WOOD_DARK, 0.9));
    door.position.set(0, 1.9, -1.48);
    lh.add(door);
    for (const wy of [4.2, 7.4]) {
      const win = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.7, 0.08),
        std('#9fc3d8', 0.25, 0.4)
      );
      win.position.set(0, wy, -1.32);
      lh.add(win);
    }
    lh.position.set(LIGHTHOUSE_POS.x, lhBaseY, LIGHTHOUSE_POS.z);
    g.add(lh);
    this.lampBaseY = lhBaseY + 12.0;

    // Rotating light beam: two opposite translucent cones + one spotlight, all
    // mounted on a group that spins around the lamp at night.
    this.beamMat = new THREE.MeshBasicMaterial({
      color: '#ffe9a8',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    });
    const beamGeo = new THREE.ConeGeometry(2.8, 55, 16, 1, true);
    for (const s of [1, -1]) {
      const cone = new THREE.Mesh(beamGeo, this.beamMat);
      cone.rotation.z = s > 0 ? -Math.PI / 2 : Math.PI / 2;
      cone.position.x = s * 27.5;
      this.beamGroup.add(cone);
    }
    this.spot = new THREE.SpotLight('#ffe9a8', 0, 160, 0.2, 0.6, 1.3);
    this.spot.position.set(0, 0, 0);
    const spotTarget = new THREE.Object3D();
    spotTarget.position.set(40, -1.5, 0);
    this.beamGroup.add(spotTarget);
    this.spot.target = spotTarget;
    this.beamGroup.add(this.spot);
    this.beamGroup.position.set(LIGHTHOUSE_POS.x, this.lampBaseY, LIGHTHOUSE_POS.z);
    g.add(this.beamGroup);

    // Cliff-edge wooden fence (same warm wood as the overlook railing) + rim rocks,
    // so the van / walker cannot casually roll off the headland into the sea.
    const fencePosts: THREE.Vector3[] = [];
    for (let x = -112; x <= -92; x += 2) {
      const z = 16.5 + Math.cos((x + 102) / 10) * 1.2;
      fencePosts.push(new THREE.Vector3(x, getTerrainHeight(x, z), z));
    }
    const fenceMat = std(WOOD_DARK, 0.9);
    for (const p of fencePosts) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.1, 8), fenceMat);
      post.position.set(p.x, p.y + 0.55, p.z);
      g.add(post);
    }
    for (let i = 0; i < fencePosts.length - 1; i++) {
      const a = fencePosts[i];
      const b = fencePosts[i + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      for (const railY of [1.0, 0.55]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(len + 0.1, 0.07, 0.07), fenceMat);
        rail.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + railY, (a.z + b.z) / 2);
        rail.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
        g.add(rail);
      }
    }
    const rimSpots: [number, number, number][] = [
      [-112, 15, 1.8], [-94, 17, 2.0], [-108, 20, 1.6], [-96, 20.5, 1.9],
    ];
    for (const [rx, rz, rs] of rimSpots) {
      const rock = models.rock.clone();
      rock.scale.set(rs, rs * 0.8, rs);
      rock.rotation.y = rng() * Math.PI * 2;
      rock.position.set(rx, getTerrainHeight(rx, rz) - 0.15, rz);
      g.add(rock);
      this.obstacles.push({ x: rx, z: rz, radius: rs * 1.05, label: '岩石' });
    }

    // ================= 4. Flower meadow =================
    const FLOWER_COLORS = ['#e8a0b4', '#b9a7e6', '#f2e6c8', '#f5d76e', '#d98a5f', '#f5f0e6'];
    const flowerCount = 420;
    const stemGeo = new THREE.CylinderGeometry(0.015, 0.02, 0.42, 5);
    stemGeo.translate(0, 0.21, 0);
    const stemMat = new THREE.MeshStandardMaterial({ color: '#4d7a36', roughness: 0.88 });
    applyWindSway(stemMat, 0.42, 0.035);
    const stemInst = new THREE.InstancedMesh(stemGeo, stemMat, flowerCount);
    const headGeo = new THREE.IcosahedronGeometry(0.085, 0);
    const headMat = new THREE.MeshStandardMaterial({ roughness: 0.7 });
    applyWindSway(headMat, 0.12, 0.035);
    const headInst = new THREE.InstancedMesh(headGeo, headMat, flowerCount);
    const dummy = new THREE.Object3D();
    const flowerCol = new THREE.Color();
    for (let i = 0; i < flowerCount; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * 19;
      const fx = MEADOW_CENTER.x + Math.cos(a) * r;
      const fz = MEADOW_CENTER.z + Math.sin(a) * r;
      // Keep the meadow flowers off the coastal road
      if (Math.abs(fz - getRoadCenterZ(fx)) < 4.2) {
        dummy.position.set(fx, -50, fz);
      } else {
        const fy = getTerrainHeight(fx, fz);
        dummy.position.set(fx, fy - 0.02, fz);
      }
      dummy.rotation.set((rng() - 0.5) * 0.22, rng() * Math.PI * 2, (rng() - 0.5) * 0.22);
      const sc = 0.8 + rng() * 0.7;
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      stemInst.setMatrixAt(i, dummy.matrix);
      dummy.position.y += 0.42 * sc;
      dummy.updateMatrix();
      headInst.setMatrixAt(i, dummy.matrix);
      flowerCol.set(FLOWER_COLORS[Math.floor(rng() * FLOWER_COLORS.length)]);
      headInst.setColorAt(i, flowerCol);
    }
    stemInst.receiveShadow = true;
    headInst.castShadow = false;
    g.add(stemInst);
    g.add(headInst);
    // Extra grass tufts in the meadow (same cone tufts as the rest of the world)
    const tuftGeo = new THREE.ConeGeometry(0.16, 0.52, 5);
    tuftGeo.translate(0, 0.24, 0);
    const tuftMat = new THREE.MeshStandardMaterial({ color: '#4d7a36', roughness: 0.88 });
    applyWindSway(tuftMat, 0.5, 0.045);
    const meadowTufts = new THREE.InstancedMesh(tuftGeo, tuftMat, 150);
    for (let i = 0; i < 150; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * 20;
      const gx = MEADOW_CENTER.x + Math.cos(a) * r;
      const gz = MEADOW_CENTER.z + Math.sin(a) * r;
      if (Math.abs(gz - getRoadCenterZ(gx)) < 3.6) {
        dummy.position.set(gx, -50, gz);
      } else {
        dummy.position.set(gx, getTerrainHeight(gx, gz) - 0.04, gz);
      }
      dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
      const sc = 0.7 + rng() * 0.9;
      dummy.scale.set(sc, sc * (0.8 + rng() * 0.5), sc);
      dummy.updateMatrix();
      meadowTufts.setMatrixAt(i, dummy.matrix);
    }
    meadowTufts.receiveShadow = true;
    g.add(meadowTufts);

    // ================= 5. Eastern pine forest =================
    const forestSpots: { x: number; z: number; s: number }[] = [];
    let fAttempts = 0;
    while (forestSpots.length < 55 && fAttempts < 600) {
      fAttempts++;
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * 24;
      const tx = FOREST_CENTER.x + Math.cos(a) * r;
      const tz = FOREST_CENTER.z + Math.sin(a) * r;
      if (tx > 108 || tx < -108) continue;
      if (Math.hypot(tx - LAKE_CENTER.x, tz - LAKE_CENTER.z) < 27) continue;
      if (Math.hypot(tx - MEADOW_CENTER.x, tz - MEADOW_CENTER.z) < 21) continue;
      if (Math.abs(tz - getRoadCenterZ(tx)) < 5.6) continue;
      if (forestSpots.some((p) => Math.hypot(p.x - tx, p.z - tz) < 4.5)) continue;
      const s = 0.95 + rng() * 0.65;
      forestSpots.push({ x: tx, z: tz, s });
    }
    for (const p of forestSpots) {
      const tree = models.pineTree.clone();
      tree.scale.set(p.s, p.s * (0.92 + rng() * 0.2), p.s);
      tree.rotation.y = rng() * Math.PI * 2;
      tree.position.set(p.x, getTerrainHeight(p.x, p.z) - 0.12, p.z);
      g.add(tree);
      this.obstacles.push({ x: p.x, z: p.z, radius: 0.9 * p.s, label: '樹木' });
    }

    // ================= 6. Wooden signposts (visual guide, no interaction) =================
    const makeSignpost = (x: number, z: number, yaw: number, lines: string[]) => {
      // 牌柱分開不穿插（Mo 2026-12-25）：木柱退到牌面後方 0.19m，
      // 橫支架齊平接牌背與柱面，柱身不穿過牌面中心。
      const nx = Math.sin(yaw), nz = Math.cos(yaw);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 2.4, 8), std(WOOD_DARK, 0.9));
      post.position.set(x - nx * 0.19, getTerrainHeight(x, z) + 1.1, z - nz * 0.19);
      post.castShadow = true;
      g.add(post);
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(2.2, 1.25, 0.1),
        new THREE.MeshStandardMaterial({ map: makeSignTexture(lines), roughness: 0.85 })
      );
      board.position.set(x, getTerrainHeight(x, z) + 2.15, z);
      board.rotation.y = yaw;
      board.castShadow = true;
      g.add(board);
      // 背面同文案牌夾住木柱（雙面夾柱）：兩面字都不被柱擋。
      const backBoard = new THREE.Mesh(
        new THREE.BoxGeometry(2.2, 1.25, 0.1),
        new THREE.MeshStandardMaterial({ map: makeSignTexture(lines), roughness: 0.85 })
      );
      backBoard.position.set(x - nx * 0.38, getTerrainHeight(x, z) + 2.15, z - nz * 0.38);
      backBoard.rotation.y = yaw + Math.PI;
      backBoard.castShadow = true;
      g.add(backBoard);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.08, 0.58), std(SLATE, 0.7, 0.3));
      cap.position.set(x - nx * 0.19, getTerrainHeight(x, z) + 2.85, z - nz * 0.19);
      cap.rotation.y = yaw;
      cap.castShadow = true;
      g.add(cap);
    };
    makeSignpost(57, -46, 0.7, ['💧 山湖瀑布', '走過來看看湖水']);
    makeSignpost(-90, 0, -0.6, ['🗼 燈塔懸崖', '晚上燈塔會發光']);
    makeSignpost(34, -16, 0.3, ['🌸 花海草原', '野花和松樹林']);

    scene.add(g);
  }

  public getObstacles(): Obstacle[] {
    return this.obstacles;
  }

  public update(
    dt: number,
    elapsed: number,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    skyColor: THREE.Color,
    nightFactor: number
  ): void {
    // Lake water follows the same sun / sky / night as the ocean
    this.waterMat.uniforms.uTime.value = elapsed;
    this.waterMat.uniforms.uSunDir.value.copy(sunDir);
    this.waterMat.uniforms.uSunColor.value.copy(sunColor);
    this.waterMat.uniforms.uSkyColor.value.copy(skyColor);
    this.waterMat.uniforms.uNight.value = nightFactor;
    // Waterfall keeps falling
    this.fallTex.offset.y -= dt * 0.55;
    // Foam puffs breathe at the plunge base
    for (const sp of this.foamSprites) {
      const ph = sp.userData.phase as number;
      const pulse = 0.75 + Math.sin(elapsed * 1.6 + ph) * 0.25;
      const mat = sp.material as THREE.SpriteMaterial;
      mat.opacity = 0.4 + 0.25 * pulse;
      const base = 2.0 + (ph % 1.4);
      sp.scale.set(base * pulse, base * 0.62 * pulse, 1);
    }
    // Lighthouse: beam spins, lamp glows, only really visible at night
    this.beamGroup.rotation.y += dt * 0.55;
    this.beamMat.opacity = nightFactor * 0.3;
    this.lampMat.emissiveIntensity = 1.2 + nightFactor * 3.2;
    this.spot.intensity = nightFactor * 500;
  }
}
