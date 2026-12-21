import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 全域植被微風（2026-12-21 Mo）：樹冠／棕櫚葉／草叢／花隨風微飄。
// 用 onBeforeCompile 頂點 shader 擺動，共享 uniform，一次套用所有
// 同材質實例；不逐幀改矩陣、不加貼圖，iPad 效能友善。
// 擺幅依高度比例（根部不動、梢部最大），相位依世界座標錯開，
// 避免整片植被同步搖晃像波浪板。

const windUniforms = {
  uWindTime: { value: 0 },
  uWindStrength: { value: 1 },
};

export function updateVegetationWind(elapsed: number, windBoost = 0): void {
  windUniforms.uWindTime.value = elapsed;
  windUniforms.uWindStrength.value = THREE.MathUtils.clamp(1 + windBoost * 1.6, 0.45, 2.1);
}

const patched = new WeakSet<THREE.Material>();

/**
 * 給植被材質加微風擺動。
 * @param heightRef 部位全高（公尺，局部座標）：草 0.5、花 0.45、樹冠 3、棕櫚葉 2
 * @param amp 梢部最大擺幅（公尺）
 */
export function applyWindSway(mat: THREE.Material, heightRef: number, amp: number): void {
  if (patched.has(mat)) return;
  patched.add(mat);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    shader.uniforms.uWindTime = windUniforms.uWindTime;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.uniforms.uWindHeight = { value: heightRef };
    shader.uniforms.uWindAmp = { value: amp };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        uniform float uWindStrength;
        uniform float uWindHeight;
        uniform float uWindAmp;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec2 windPhasePos;
          #ifdef USE_INSTANCING
            windPhasePos = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
          #else
            windPhasePos = vec2(modelMatrix[3][0], modelMatrix[3][2]);
          #endif
          float windH = clamp(transformed.y / max(uWindHeight, 0.05), 0.0, 1.0);
          windH *= windH;
          float windPhase = windPhasePos.x * 0.37 + windPhasePos.y * 0.53;
          float gust = 0.62 + 0.38 * sin(uWindTime * 0.43 + windPhasePos.x * 0.045);
          float sway = sin(uWindTime * 1.45 + windPhase) * 0.72
                     + sin(uWindTime * 2.63 + windPhase * 1.7) * 0.28;
          float swayZ = cos(uWindTime * 1.18 + windPhase * 1.31) * 0.55;
          transformed.x += sway * uWindAmp * uWindStrength * gust * windH;
          transformed.z += swayZ * uWindAmp * uWindStrength * gust * windH;
        }`,
      );
  };
  // 不同 heightRef/amp 的材質不可共用同一 program cache key 誤判
  mat.customProgramCacheKey = () => `wind-${heightRef}-${amp}`;
  mat.needsUpdate = true;
}

/** GLB 樹木：只讓葉片材質擺動，樹幹／椰子不動。 */
export function applyTreeWind(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const name = m.name || '';
      if (/Leaf/i.test(name)) applyWindSway(m, 3.2, 0.055);
      else if (/Frond/i.test(name)) applyWindSway(m, 2.2, 0.11);
    }
  });
}

// ---------- 細緻化沿途樹木（2026-12-22 Mo：不要圓錐假樹） ----------
// 全部 instanced、無新貼圖：樹幹（含根部隆起）／分枝／多團樹冠
// 三個批次，松樹五層樹冠＋闊葉樹圓團樹冠混植，顏色逐實例變化，
// 樹冠隨風微飄。130 棵也只有 3 個 draw call，iPad 效能友善。
function jitteredBlob(r: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(r, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  let s = seed;
  const rand = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const seen = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    if (!seen.has(key)) seen.set(key, 0.82 + rand() * 0.36);
    const k = seen.get(key)!;
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 0.78, pos.getZ(i) * k);
  }
  geo.computeVertexNormals();
  return geo;
}

function clusterGeometry(seed: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const blobs: [number, number, number, number][] = [
    [0, 0, 0, 0.62], [0.42, 0.1, 0.16, 0.44], [-0.4, 0.06, -0.14, 0.46],
    [0.12, 0.24, -0.38, 0.4], [-0.14, 0.2, 0.4, 0.42], [0.02, -0.16, 0.05, 0.5],
  ];
  blobs.forEach(([x, y, z, r], i) => {
    const b = jitteredBlob(r, seed + i * 131);
    b.translate(x, y, z);
    parts.push(b);
  });
  return mergeGeometries(parts)!;
}

function trunkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.11, 0.24, 2.3, 9, 3);
  trunk.translate(0, 1.15, 0);
  parts.push(trunk);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const root = new THREE.ConeGeometry(0.13, 0.62, 6);
    root.translate(0, 0.31, 0);
    root.rotateZ(0.72);
    root.rotateY(a);
    root.translate(Math.cos(a) * 0.16, 0.02, Math.sin(a) * 0.16);
    parts.push(root);
  }
  return mergeGeometries(parts)!;
}

function branchGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    const len = 0.95 - (i % 3) * 0.14;
    const br = new THREE.CylinderGeometry(0.025, 0.055, len, 6);
    br.translate(0, len / 2, 0);
    br.rotateZ(0.95 + (i % 2) * 0.18);
    br.rotateY(a);
    parts.push(br);
    const twig = new THREE.CylinderGeometry(0.012, 0.028, len * 0.55, 5);
    twig.translate(0, len * 0.275, 0);
    twig.rotateZ(0.55);
    twig.rotateY(a + 0.7);
    twig.translate(Math.cos(a) * len * 0.55, len * 0.52, -Math.sin(a) * len * 0.55);
    parts.push(twig);
  }
  return mergeGeometries(parts)!;
}

export interface DetailedTreePoint { x: number; y: number; z: number; s: number; rot?: number }

export function buildDetailedTrees(points: DetailedTreePoint[]): THREE.Group {
  const group = new THREE.Group();
  if (!points.length) return group;
  const hash = (i: number, k: number) => {
    const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, flatShading: true });
  const branchMat = new THREE.MeshStandardMaterial({ color: '#5d4630', roughness: 0.95, flatShading: true });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: '#ffffff', roughness: 0.9, flatShading: true, emissive: '#ffffff', emissiveIntensity: 0.035,
  });
  applyWindSway(canopyMat, 0.75, 0.045);
  const clustersPerTree = 9;
  const trunkIM = new THREE.InstancedMesh(trunkGeometry(), trunkMat, points.length);
  const branchIM = new THREE.InstancedMesh(branchGeometry(), branchMat, points.length * 2);
  const canopyIM = new THREE.InstancedMesh(clusterGeometry(20261222), canopyMat, points.length * clustersPerTree);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const BARKS = ['#6b4f30', '#5d4630', '#77563a', '#66482e'];
  const PINES = ['#2f6b45', '#356b45', '#3e7d4e', '#2c5f3e', '#478a58'];
  const BROAD = ['#4d8f5a', '#5d9c66', '#3e7d4e', '#6fae55', '#478a58'];
  let bi = 0;
  let ci = 0;
  points.forEach((p, i) => {
    const pine = hash(i, 1) < 0.62;
    const rot = p.rot ?? hash(i, 2) * Math.PI * 2;
    const lean = (hash(i, 3) - 0.5) * 0.045;
    dummy.position.set(p.x, p.y - 0.06 * p.s, p.z);
    dummy.rotation.set(lean, rot, lean * 0.7);
    dummy.scale.set(p.s * (0.92 + hash(i, 4) * 0.2), p.s * (pine ? 1.18 : 1.0), p.s);
    dummy.updateMatrix();
    trunkIM.setMatrixAt(i, dummy.matrix);
    trunkIM.setColorAt(i, col.set(BARKS[i % BARKS.length]));
    for (let b = 0; b < 2; b++) {
      dummy.position.set(p.x, p.y + (1.55 + b * 0.85) * p.s, p.z);
      dummy.rotation.set(0, rot + b * 1.15, 0);
      dummy.scale.setScalar(p.s * (1 - b * 0.28));
      dummy.updateMatrix();
      branchIM.setMatrixAt(bi++, dummy.matrix);
    }
    for (let c = 0; c < clustersPerTree; c++) {
      let lx = 0, ly = 0, lz = 0, cs = 1;
      if (pine) {
        const tier = Math.min(4, Math.floor(c / 2));
        const side = c % 2 === 0 ? 0 : (hash(i, 10 + c) - 0.5) * 0.9;
        const a = rot + c * 2.4;
        lx = Math.cos(a) * Math.abs(side) * (1.15 - tier * 0.16);
        lz = Math.sin(a) * Math.abs(side) * (1.15 - tier * 0.16);
        ly = 2.05 + tier * 0.62;
        cs = 1.28 - tier * 0.19;
      } else {
        const a = (c / clustersPerTree) * Math.PI * 2 + rot;
        const ring = c === 0 ? 0 : 0.72 + hash(i, 20 + c) * 0.35;
        lx = Math.cos(a) * ring;
        lz = Math.sin(a) * ring;
        ly = 2.75 + (c === 0 ? 0.55 : hash(i, 30 + c) * 0.65);
        cs = c === 0 ? 1.25 : 0.82 + hash(i, 40 + c) * 0.3;
      }
      dummy.position.set(p.x + lx * p.s, p.y + ly * p.s, p.z + lz * p.s);
      dummy.rotation.set(hash(i, 50 + c) * 0.5, rot + c * 1.37, hash(i, 60 + c) * 0.4);
      dummy.scale.set(cs * p.s, cs * p.s * 0.82, cs * p.s);
      dummy.updateMatrix();
      canopyIM.setMatrixAt(ci, dummy.matrix);
      const palette = pine ? PINES : BROAD;
      canopyIM.setColorAt(ci, col.set(palette[Math.floor(hash(i, 70 + c) * palette.length)]));
      ci++;
    }
  });
  trunkIM.castShadow = branchIM.castShadow = canopyIM.castShadow = true;
  trunkIM.receiveShadow = canopyIM.receiveShadow = true;
  group.add(trunkIM, branchIM, canopyIM);
  return group;
}

/** GLB 松樹細緻化：圓錐層換成多團不規則樹冠（clone 共享幾何，不增 draw call）。 */
export function enhanceImportedPine(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !/^Tier_\d+$/.test(obj.name)) return;
    mesh.geometry.computeBoundingBox();
    const bb = mesh.geometry.boundingBox!;
    const size = new THREE.Vector3();
    bb.getSize(size);
    const center = new THREE.Vector3();
    bb.getCenter(center);
    const geo = clusterGeometry(7100 + Number(obj.name.slice(5)) * 977);
    geo.scale(size.x * 0.72, Math.max(size.y * 0.62, 0.5), size.z * 0.72);
    geo.translate(center.x, center.y, center.z);
    mesh.geometry = geo;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const sm = m as THREE.MeshStandardMaterial;
      sm.flatShading = true;
      sm.needsUpdate = true;
    }
  });
}
