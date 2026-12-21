import * as THREE from 'three';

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
