import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { normalizeImportedMaterial } from './materialFallback';

/**
 * 全域停放車輛真實模型（2026-12-15 Mo：方塊車換更真實的模型）。
 * vinish.dev Realistic Cars「Hot Hatchback」/「Luxury SUV」，CC BY 4.0
 * （署名見 README 與遊戲內 MODEL_CREDITS）；原檔 112k/129k tris，
 * 已減面至約 25k/26k tris、貼圖縮至 512px（iPad 效能），外形保留。
 * 兩台共用載入、clone 擺放，Paint 材質逐台改色。
 */
export type ParkedCarKind = 'hatchback' | 'suv';

const URLS: Record<ParkedCarKind, string> = {
  hatchback: 'assets/models/parked_car_hatchback.glb',
  suv: 'assets/models/parked_car_suv.glb',
};

let cache: Promise<Record<ParkedCarKind, THREE.Group>> | null = null;

function loadParkedCars(): Promise<Record<ParkedCarKind, THREE.Group>> {
  if (!cache) {
    const loader = new GLTFLoader();
    cache = Promise.all([
      loader.loadAsync(URLS.hatchback),
      loader.loadAsync(URLS.suv),
    ]).then(([h, s]) => ({ hatchback: h.scene, suv: s.scene }));
  }
  return cache;
}

/**
 * 在 anchor 上掛一台停放車。模型原點在地面中心、車頭朝 +Z；
 * anchor 的 rotation.y 由呼叫端決定朝向。color 改 Paint 材質。
 * 載入失敗時 anchor 留空（不放方塊備援，避免又出現方塊車）。
 */
export function attachParkedCar(
  anchor: THREE.Group,
  kind: ParkedCarKind,
  color: number,
  targetLength = 4.5
): void {
  void loadParkedCars()
    .then((models) => {
      const car = models[kind].clone(true);
      // 依實測包圍盒縮放到目標車長、貼地置中
      car.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(car);
      const size = box.getSize(new THREE.Vector3());
      const scale = targetLength / Math.max(size.z, 0.001);
      car.scale.setScalar(scale);
      car.updateMatrixWorld(true);
      const box2 = new THREE.Box3().setFromObject(car);
      const center = box2.getCenter(new THREE.Vector3());
      car.position.set(-center.x, -box2.min.y, -center.z);
      car.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const cloned = mats.map((m) => {
          const sm = (m as THREE.MeshStandardMaterial).clone();
          // 全域材質保險統一走 materialFallback，新增功能不再漏改。
          const chrome = sm.name === 'Chrome' || sm.name === 'Mirror';
          normalizeImportedMaterial(sm, { preserveColor: true, emissiveIntensity: 0.18, maxMetalness: chrome ? 0.35 : 0.12 });
          if (sm.name.startsWith('Paint')) {
            sm.color.set(color);
            sm.roughness = 0.32;
            sm.metalness = 0.12;
            sm.emissive = new THREE.Color(color);
            sm.emissiveMap = null;
            sm.emissiveIntensity = 0.22;
          } else if (sm.map) {
            sm.emissive = sm.color.clone();
            sm.emissiveMap = null;
            sm.emissiveIntensity = 0.18;
            sm.color.setHex(0xffffff);
          } else if (sm.emissiveIntensity === 0 || sm.emissive.getHex() === 0) {
            sm.emissive = sm.color.clone();
            sm.emissiveIntensity = 0.14;
          }
          sm.needsUpdate = true;
          return sm;
        });
        mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0];
      });
      anchor.add(car);
    })
    .catch(() => {
      // 模型載入失敗：留空，不放方塊車
    });
}
