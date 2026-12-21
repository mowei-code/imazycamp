import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Obstacle } from './types';
import { getRoadCenterZ, getShoreZ, getTerrainHeight, getMountainBlend, getMountainRoadDistance, MOUNTAIN_CAMP, MOUNTAIN_OVERLOOK } from './terrain';
import { applyTreeWind, applyWindSway, enhanceImportedPine } from './vegetation';
import { normalizeImportedModel } from './materialFallback';

export interface LoadedModels {
  campervan: THREE.Group;
  camperUpgrades: THREE.Group;
  mountainBike: THREE.Group;
  tent: THREE.Group;
  tentDome: THREE.Group;
  tentBell: THREE.Group;
  lantern: THREE.Group;
  chair: THREE.Group;
  campTableSet: THREE.Group;
  cookingGear: THREE.Group;
  coffeeGear: THREE.Group;
  campfire: THREE.Group;
  firewood: THREE.Group;
  guitar: THREE.Group;
  pineTree: THREE.Group;
  palmTree: THREE.Group;
  rock: THREE.Group;
}

export interface FirewoodPickup {
  mesh: THREE.Group;
  x: number;
  y: number;
  z: number;
  collected: boolean;
}

export interface WorldProps {
  models: LoadedModels;
  obstacles: Obstacle[];
  firewoodPickups: FirewoodPickup[];
  update(elapsed: number): void;
}

function enableShadows(root: THREE.Object3D, cast = true, receive = true): void {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = cast;
      obj.receiveShadow = receive;
    }
  });
}

function groundToZero(root: THREE.Group): THREE.Group {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (Number.isFinite(box.min.y)) {
    root.position.y -= box.min.y;
  }
  const wrapper = new THREE.Group();
  wrapper.add(root);
  return wrapper;
}

export async function loadAllModels(): Promise<LoadedModels> {
  const loader = new GLTFLoader();
  const paths = {
    campervan: 'assets/models/campervan.glb',
    camperUpgrades: 'assets/models/camper_upgrades.glb',
    mountainBike: 'assets/models/mountain_bike.glb',
    tent: 'assets/models/tent.glb',
    tentDome: 'assets/models/tent_dome.glb',
    tentBell: 'assets/models/tent_bell.glb',
    lantern: 'assets/models/lantern.glb',
    chair: 'assets/models/chair.glb',
    campTableSet: 'assets/models/camp_table_set.glb',
    cookingGear: 'assets/models/cooking_gear.glb',
    coffeeGear: 'assets/models/coffee_gear.glb',
    campfire: 'assets/models/campfire.glb',
    firewood: 'assets/models/firewood.glb',
    guitar: 'assets/models/guitar.glb',
    pineTree: 'assets/models/pine_tree.glb',
    palmTree: 'assets/models/palm_tree.glb',
    rock: 'assets/models/rock.glb',
  };

  const keepLocalOrigin = new Set(['campervan', 'camperUpgrades', 'mountainBike', 'guitar']);
  const entries = await Promise.all(
    Object.entries(paths).map(async ([key, url]) => {
      const gltf = await loader.loadAsync(url);
      // 全域材質防回歸：所有進口模型同一套 iPad 貼圖／金屬／保險色規則。
      normalizeImportedModel(gltf.scene, { preserveColor: true, emissiveIntensity: 0.03 });
      enableShadows(gltf.scene, true, true);
      return [key, keepLocalOrigin.has(key) ? gltf.scene : groundToZero(gltf.scene)] as const;
    })
  );

  const models = Object.fromEntries(entries) as unknown as LoadedModels;
  // 樹冠／棕櫚葉隨風微飄（材質共享，clone 全部生效）
  enhanceImportedPine(models.pineTree);
  applyTreeWind(models.pineTree);
  applyTreeWind(models.palmTree);
  return models;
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

export async function buildWorldProps(scene: THREE.Scene): Promise<WorldProps> {
  const models = await loadAllModels();
  const obstacles: Obstacle[] = [];
  const firewoodPickups: FirewoodPickup[] = [];
  const envGroup = new THREE.Group();
  const rng = mulberry32(202607);

  // Keep spawn area & main beach camping vista open and unobstructed
  const isClearZone = (x: number, z: number): boolean => {
    // Spawn corridor around (-20..12, -10..12)
    if (x > -24 && x < 14 && z > -10 && z < 12) return true;
    // Prime golden beach camping clearing (x: -18..24, z: 12..29)
    if (x > -18 && x < 24 && z > 12 && z < 29) return true;
    // 黃金海岸收費充電停車場整區淨空（2026-12-18）：格位／通道／
    // 閘門不種樹，棕櫚移到場外沙灘邊。
    if (x > 10.2 && x < 49.8 && z > -2 && z < 34) return true; // 含閘門前全寬迴轉前庭
    // 主頁環繞鏡頭淨空（2026-12-15 Mo 截圖：主頁被松樹樹冠擋住幾秒）：
    // 露營車主頁位置（開場 -14,-2／回主選單 2,21.5）半徑 15 內不種樹，
    // 環繞半徑約 9.7 加樹冠寬度，拖曳 360 度都不會被樹擋。
    if (Math.hypot(x + 14, z + 2) < 19) return true;
    if (Math.hypot(x - 2, z - 21.5) < 19) return true;
    // Keep coastal road clear
    if (Math.abs(z - getRoadCenterZ(x)) < 5.6) return true;
    // Keep mountain summit camp clearing & winding mountain road clear
    if (Math.hypot(x - MOUNTAIN_CAMP.x, z - MOUNTAIN_CAMP.z) < 16) return true;
    // 山頂營地＋東側停車場＋入口整區淨空（2026-12-15 Mo：停車場
    // 大樹還是沒有移掉）——隨機松樹樹冠不准蓋進停車格與通道，
    // 營地內杉木由 mountain.ts 刻意種植，不受影響。
    if (x > -67 && x < -23 && z > -84 && z < -46) return true; // 擴大架橋營地全區
    if (Math.hypot(x - MOUNTAIN_OVERLOOK.x, z - MOUNTAIN_OVERLOOK.z) < 8) return true;
    if (Math.hypot(x + 21.6, z + 54.8) < 12) return true; // 觀景停靠淨空，樹不擋鏡頭
    if (getMountainRoadDistance(x, z) < 8.6) return true; // 雙線道＋路肩＋護欄淨空
    // Keep the new drone scenery clear (planted separately in scenery.ts):
    // mountain lake + waterfall bluff, flower meadow, eastern forest, lighthouse headland
    if (Math.hypot(x - 72, z + 62) < 27) return true;
    if (Math.hypot(x - 48, z + 30) < 22) return true;
    if (Math.hypot(x - 92, z + 30) < 26) return true;
    if (Math.hypot(x + 102, z - 10) < 18) return true;
    return false;
  };

  // 1. Coastal Pine Forest (z < 12)
  let pinePlaced = 0;
  let attempts = 0;
  while (pinePlaced < 72 && attempts < 500) {
    attempts++;
    const x = (rng() * 2 - 1) * 95;
    const z = -88 + rng() * 102;
    const shoreDist = getShoreZ(x) - z;
    if (shoreDist < 22 || isClearZone(x, z)) continue;

    // Avoid overlapping existing obstacles
    if (obstacles.some((o) => Math.hypot(o.x - x, o.z - z) < 5.5)) continue;

    const tree = models.pineTree.clone();
    const s = 0.85 + rng() * 0.65;
    tree.scale.set(s, s * (0.92 + rng() * 0.2), s);
    tree.rotation.y = rng() * Math.PI * 2;
    tree.position.set(x, getTerrainHeight(x, z) - 0.12, z);
    envGroup.add(tree);

    obstacles.push({ x, z, radius: 0.9 * s, label: '樹木' });
    pinePlaced++;
  }

  // 1b. Mountain pines on the northern slopes (same pine GLB, same style as the coast)
  let mPinePlaced = 0;
  attempts = 0;
  while (mPinePlaced < 42 && attempts < 500) {
    attempts++;
    const x = -98 + rng() * 92;
    const z = -108 + rng() * 62;
    if (getMountainBlend(x, z) < 0.25) continue;
    if (Math.hypot(x - MOUNTAIN_CAMP.x, z - MOUNTAIN_CAMP.z) < 15) continue;
    if (x > -67 && x < -23 && z > -84 && z < -46) continue; // 擴大架橋營地全區淨空，同上
    if (Math.hypot(x - MOUNTAIN_OVERLOOK.x, z - MOUNTAIN_OVERLOOK.z) < 8) continue;
    if (Math.hypot(x + 21.6, z + 54.8) < 12) continue;
    if (getMountainRoadDistance(x, z) < 8.6) continue;
    if (obstacles.some((o) => Math.hypot(o.x - x, o.z - z) < 5.5)) continue;

    const tree = models.pineTree.clone();
    const s = 0.95 + rng() * 0.7;
    tree.scale.set(s, s * (0.92 + rng() * 0.2), s);
    tree.rotation.y = rng() * Math.PI * 2;
    tree.position.set(x, getTerrainHeight(x, z) - 0.12, z);
    envGroup.add(tree);

    obstacles.push({ x, z, radius: 0.9 * s, label: '樹木' });
    mPinePlaced++;
  }

  // 2. Scenic Beach Palm Trees along the golden sand transition
  const palmSpots: [number, number][] = [
    [-28, 17], [-22, 22], [50, 24], [50, 22], [-38, 19],
    [52, 11], [-14, 14], [15, 27], [54, 19], [-46, 23],
    [10, 11], [-32, 13],
  ];
  for (const [px, pz] of palmSpots) {
    // 同主頁環繞淨空：棕櫚也不進露營車主頁位置半徑 15 內
    if (Math.hypot(px + 14, pz + 2) < 19 || Math.hypot(px - 2, pz - 21.5) < 19) continue;
    const palm = models.palmTree.clone();
    const s = 0.95 + rng() * 0.32;
    palm.scale.setScalar(s);
    palm.rotation.y = rng() * Math.PI * 2;
    palm.position.set(px, getTerrainHeight(px, pz) - 0.08, pz);
    envGroup.add(palm);
    obstacles.push({ x: px, z: pz, radius: 0.75 * s });
  }

  // 3. Natural Coastal Boulders along headlands & forest
  // 大岩石已移除（2026-12-14 Mo）：沙灘出口/海岸路/山腳接口不再有
  // 大白岩擋路擋視線，只留小景石。
  const rockSpots: [number, number, number][] = [
    [-26, 6, 1.4], [-18, -22, 1.8], [16, -24, 1.5],
    [5, -34, 1.7], [-12, -38, 1.5],
  ];
  for (const [rx, rz, rs] of rockSpots) {
    const rock = models.rock.clone();
    rock.scale.set(rs * (0.9 + rng() * 0.3), rs * (0.75 + rng() * 0.3), rs * (0.9 + rng() * 0.3));
    rock.rotation.y = rng() * Math.PI * 2;
    rock.position.set(rx, getTerrainHeight(rx, rz) - 0.18, rz);
    envGroup.add(rock);
    obstacles.push({ x: rx, z: rz, radius: rs * 1.05, label: '岩石' });
  }

  // 山坡大岩石已移除（2026-12-14 Mo），營地與環山公路周邊淨空。

  // 4. Instanced Lush Grass Tufts along forest & trail borders
  const tuftGeo = new THREE.ConeGeometry(0.16, 0.52, 5);
  tuftGeo.translate(0, 0.24, 0);
  const tuftMat = new THREE.MeshStandardMaterial({ color: '#4d7a36', roughness: 0.88 });
  applyWindSway(tuftMat, 0.5, 0.045);
  const tuftCount = 320;
  const tuftInst = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftCount);
  const dummy = new THREE.Object3D();
  let placedTufts = 0;
  for (let i = 0; i < 900 && placedTufts < tuftCount; i++) {
    const gx = (rng() * 2 - 1) * 75;
    const gz = -58 + rng() * 75;
    const shoreDist = getShoreZ(gx) - gz;
    if (shoreDist < 20.5 || Math.abs(gz - getRoadCenterZ(gx)) < 3.6) continue;
    if (gx > 11.2 && gx < 48.8 && gz > 5 && gz < 27) continue; // 黃金海岸收費停車場不長草
    if (getMountainRoadDistance(gx, gz) < 6.8) continue; // 不長在雙線道與接口邊
    if (Math.hypot(gx + 62, gz + 6) < 9.5) continue; // 山腳接口淨空
    // Keep tufts out of the mountain lake (they would sit under water)
    if (Math.hypot(gx - 72, gz + 62) < 25) continue;
    dummy.position.set(gx, getTerrainHeight(gx, gz) - 0.04, gz);
    dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
    const sc = 0.7 + rng() * 0.9;
    dummy.scale.set(sc, sc * (0.8 + rng() * 0.5), sc);
    dummy.updateMatrix();
    tuftInst.setMatrixAt(placedTufts++, dummy.matrix);
  }
  tuftInst.count = placedTufts;
  tuftInst.receiveShadow = true;
  envGroup.add(tuftInst);

  // 4b. Mountain grass tufts on the northern slopes (same cone tufts, same green)
  const mTuftInst = new THREE.InstancedMesh(tuftGeo, tuftMat, 130);
  let mPlacedTufts = 0;
  for (let i = 0; i < 500 && mPlacedTufts < 130; i++) {
    const gx = -95 + rng() * 90;
    const gz = -108 + rng() * 60;
    if (getMountainBlend(gx, gz) < 0.2) continue;
    if (getMountainRoadDistance(gx, gz) < 5.2) continue;
    if (Math.hypot(gx - MOUNTAIN_CAMP.x, gz - MOUNTAIN_CAMP.z) < 17) continue; // 擴大後營地含停車場不長草叢
    dummy.position.set(gx, getTerrainHeight(gx, gz) - 0.04, gz);
    dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
    const sc = 0.7 + rng() * 0.9;
    dummy.scale.set(sc, sc * (0.8 + rng() * 0.5), sc);
    dummy.updateMatrix();
    mTuftInst.setMatrixAt(mPlacedTufts++, dummy.matrix);
  }
  mTuftInst.count = mPlacedTufts;
  mTuftInst.receiveShadow = true;
  envGroup.add(mTuftInst);

  // 5. Collectible Firewood Bundles (scattered near beach driftwood & forest edge)
  const woodLocations: [number, number][] = [
    [-8, 16], [6, 18], [14, 15], [-16, 19], [22, 22],
    [-4, 10], [11, 8], [-15, 5], [18, -4], [-10, -14],
    [4, -16], [15, -18], [-22, -10], [26, 12], [-25, 14],
    [0, 23], [9, 24], [-12, 24],
    // Mountain camp firewood (same bundles, around the summit clearing)
    [-57, -74], [-58, -66], [-52, -76], [-44, -62], // 營地邊緣木柴，不壓車道
  ];

  for (const [wx, wz] of woodLocations) {
    const wy = getTerrainHeight(wx, wz);
    const fw = models.firewood.clone();
    fw.scale.setScalar(1.15);
    fw.rotation.y = rng() * Math.PI * 2;
    fw.position.set(wx, wy + 0.02, wz);
    envGroup.add(fw);
    firewoodPickups.push({ mesh: fw, x: wx, y: wy, z: wz, collected: false });
  }

  scene.add(envGroup);

  return {
    models,
    obstacles,
    firewoodPickups,
    update(elapsed: number) {
      // Subtle gentle bob on uncollected firewood bundles so players spot them naturally
      for (let i = 0; i < firewoodPickups.length; i++) {
        const fw = firewoodPickups[i];
        if (!fw.collected) {
          fw.mesh.position.y = fw.y + 0.03 + Math.sin(elapsed * 2.2 + i) * 0.025;
        }
      }
    },
  };
}
