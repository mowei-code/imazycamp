import * as THREE from 'three';

/**
 * 全域材質防回歸（2026-12-21 Mo：便利商店材質又不見，改其他就破壞）。
 *
 * 根因不是單一商店，而是全場常駐模型、貼圖、燈光與自訂 shader
 * 持續增加後，iPad tile GPU 先犧牲貼圖上傳／mipmap；舊修法只在
 * 各商店、人物、機器人、停放車裡各寫一份，新增功能很容易漏掉
 * 其中一處或再把資源壓力推過門檻。所有進口模型因此統一走這裡：
 * 1. 只保留 baseColor，移除 normal/MR/AO（檔案與 runtime 都不吃）；
 * 2. 金屬度封頂，避免無環境反射時整片黑；
 * 3. 貼圖關 mipmap、anisotropy=1，降低上傳與頻寬壓力；
 * 4. emissive 使用與貼圖解耦的平面底色；
 * 5. shader 偵測貼圖取樣近純黑時換已知底色，正常貼圖不洗細節。
 */

const preparedTextures = new WeakSet<THREE.Texture>();
const patchedMaterials = new WeakSet<THREE.MeshStandardMaterial>();

export function prepareTextureForIPad(tex: THREE.Texture | null | undefined): void {
  if (!tex || preparedTextures.has(tex)) return;
  preparedTextures.add(tex);
  tex.colorSpace = THREE.SRGBColorSpace;
  // 256px 商品標籤／384px 人物貼圖在遊戲尺度不需要 mipmap；
  // 關掉可省約 1/3 VRAM，也避開 iPad mipmap 生成失敗整片黑。
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 1;
}

export function applyTextureFallback(mat: THREE.MeshStandardMaterial, fallbackHex: number): void {
  if (patchedMaterials.has(mat)) return;
  patchedMaterials.add(mat);
  const fallback = new THREE.Color(fallbackHex);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    shader.uniforms.uFallbackColor = { value: fallback };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uFallbackColor;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
#ifdef USE_MAP
        {
          float sampledLuma = dot(sampledDiffuseColor.rgb, vec3(0.3333));
          // iPad 貼圖上傳失敗不一定是純黑，也可能是近黑／暗灰；
          // 門檻太低（舊 0.02）會漏掉，整片商品看起來像材質消失。
          // 近黑直接換已知底色，暗部再墊一層底色下限，正常貼圖
          // 的亮部與標籤細節不受影響。
          if (sampledLuma < 0.045) diffuseColor.rgb = uFallbackColor;
          else diffuseColor.rgb = max(diffuseColor.rgb, uFallbackColor * 0.22);
        }
#endif`,
      );
  };
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|texture-fallback-v3`;
}

export interface ImportedMaterialOptions {
  fallbackHex?: number;
  emissiveIntensity?: number;
  maxMetalness?: number;
  roughness?: number;
  doubleSide?: boolean;
  preserveColor?: boolean;
}

/** 正規化單一進口材質；回傳是否為玻璃類材質。 */
export function normalizeImportedMaterial(
  mat: THREE.MeshStandardMaterial,
  options: ImportedMaterialOptions = {},
): boolean {
  const name = mat.name ?? '';
  const isGlass = /^glass_/i.test(name) || /glass/i.test(name) || mat.transparent;
  mat.normalMap = null;
  mat.metalnessMap = null;
  mat.roughnessMap = null;
  mat.aoMap = null;
  mat.metalness = Math.min(mat.metalness ?? 0, options.maxMetalness ?? (isGlass ? 0.12 : 0.08));
  if (options.roughness !== undefined) mat.roughness = options.roughness;
  else if (isGlass) mat.roughness = Math.min(mat.roughness || 0.28, 0.32);
  else mat.roughness = THREE.MathUtils.clamp(mat.roughness || 0.72, 0.38, 0.92);
  if (options.doubleSide) mat.side = THREE.DoubleSide;

  const rgb = /_(\d+)_(\d+)_(\d+)$/.exec(name);
  const fallbackHex = options.fallbackHex
    ?? (rgb ? (Number(rgb[1]) << 16) | (Number(rgb[2]) << 8) | Number(rgb[3]) : undefined)
    ?? (mat.color && mat.color.getHex() !== 0x000000 ? mat.color.getHex() : 0xd8d3c8);

  if (mat.map) {
    prepareTextureForIPad(mat.map);
    if (!options.preserveColor) mat.color.setHex(0xffffff);
    else if (mat.color.getHex() === 0x000000) mat.color.setHex(0xffffff);
    mat.emissive = new THREE.Color(fallbackHex);
    mat.emissiveMap = null;
    // 0.07 在夜雨／室內燈被燈光預算切掉時太暗，商品像材質消失；
    // 0.16 是底色下限而非洗白（白霧版是 0.34＋過曝疊加）。
    mat.emissiveIntensity = options.emissiveIntensity ?? (isGlass ? 0.02 : 0.16);
    if (!isGlass) applyTextureFallback(mat, fallbackHex);
  } else {
    if (mat.color.getHex() === 0x000000 && !/black|rubber|tire|tyre/i.test(name)) {
      mat.color.setHex(fallbackHex);
    }
    mat.emissive = new THREE.Color(fallbackHex);
    mat.emissiveMap = null;
    mat.emissiveIntensity = Math.max(mat.emissiveIntensity || 0, options.emissiveIntensity ?? 0.16);
  }
  mat.envMapIntensity = Math.min(mat.envMapIntensity ?? 0.35, 0.4);
  mat.needsUpdate = true;
  return isGlass;
}

/** 正規化整個進口模型；共享材質只處理一次。 */
export function normalizeImportedModel(
  root: THREE.Object3D,
  options: ImportedMaterialOptions = {},
): { meshes: number; materials: number; textures: number } {
  const seen = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  let meshes = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes++;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m || seen.has(m)) continue;
      seen.add(m);
      const sm = m as THREE.MeshStandardMaterial;
      if ((sm as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        if (sm.map) textures.add(sm.map);
        normalizeImportedMaterial(sm, options);
      }
    }
  });
  return { meshes, materials: seen.size, textures: textures.size };
}
