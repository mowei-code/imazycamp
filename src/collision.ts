import type { Obstacle } from './types';

/**
 * 全域碰撞（2026-12-14 Mo：車會和物件融合、人可走進車子）。
 * 統一障礙模型：圓（樹幹／路燈桿／石頭）＋ OBB 矩形（建築牆／吧台／
 * 貨架／車身）。resolveObstacles 把一個圓形身體（玩家或車身子圓）
 * 推到所有障礙外，推不動就停住、沿牆滑開，不穿透融合。
 * 各場景（world/scenery/journey/mountain/phase2）各自提供障礙清單，
 * main 合併後同時餵給車、單車與步行玩家——同一份邏輯全域適用。
 */

/** 人物碰撞半徑：肩寬＋背包深度，中心離牆 0.45m 背包不插牆。 */
export const PERSON_RADIUS = 0.45;

export interface ResolveResult {
  x: number;
  z: number;
  /** 是否有撞到任何障礙（車用來減速、提示）。 */
  hit: boolean;
  /** 撞到的障礙標籤（提示文案用，沒有就 null）。 */
  label: string | null;
}

export function resolveObstacles(
  x: number,
  z: number,
  radius: number,
  obstacles: Obstacle[],
  bodyY?: number
): ResolveResult {
  let hit = false;
  let label: string | null = null;
  // 兩輪迭代：推開 A 可能又壓進 B（牆角），第二輪收斂。
  for (let pass = 0; pass < 4; pass++) { // 牆角/貨架夾縫多輪收斂，不殘留穿透
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (bodyY !== undefined && o.minY !== undefined && o.maxY !== undefined &&
        (bodyY > o.maxY + 0.25 || bodyY + 1.8 < o.minY)) continue;
      // 距離快速排除（2026-12-30 效能）：全域障礙上千個，每幀
      // 車／單車／人物／夥伴／鏡頭反覆全掃；遠處障礙先用軸向
      // 距離排除，不做三角函數。近處解算完全沿用原邏輯不變。
      const reach = radius + (o.hw !== undefined && o.hl !== undefined
        ? Math.max(o.hw, o.hl) * 1.42
        : o.radius);
      if (Math.abs(x - o.x) > reach || Math.abs(z - o.z) > reach) continue;
      if (o.hw !== undefined && o.hl !== undefined) {
        // --- OBB：轉到障礙局部座標，找最近點 ---
        const yaw = o.yaw ?? 0;
        const cos = Math.cos(yaw);
        const sin = Math.sin(yaw);
        const dx = x - o.x;
        const dz = z - o.z;
        // 世界→局部（yaw 繞 Y，局部 +X 向右、+Z 向後，與車身慣例一致）
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;
        const cx = Math.max(-o.hw, Math.min(o.hw, lx));
        const cz = Math.max(-o.hl, Math.min(o.hl, lz));
        const ddx = lx - cx;
        const ddz = lz - cz;
        const d2 = ddx * ddx + ddz * ddz;
        if (d2 >= radius * radius) continue;
        hit = true;
        label = o.label ?? label;
        let nlx: number;
        let nlz: number;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const push = radius - d + 0.005;
          nlx = lx + (ddx / d) * push;
          nlz = lz + (ddz / d) * push;
        } else {
          // 中心已在盒內：沿穿透最淺的軸推出去
          const px = o.hw + radius - Math.abs(lx);
          const pz = o.hl + radius - Math.abs(lz);
          if (px < pz) {
            nlx = Math.sign(lx || 1) * (o.hw + radius + 0.005);
            nlz = lz;
          } else {
            nlx = lx;
            nlz = Math.sign(lz || 1) * (o.hl + radius + 0.005);
          }
        }
        // 局部→世界
        x = o.x + nlx * cos + nlz * sin;
        z = o.z - nlx * sin + nlz * cos;
      } else {
        // --- 圓障礙 ---
        const dx = x - o.x;
        const dz = z - o.z;
        const minD = radius + o.radius;
        const d2 = dx * dx + dz * dz;
        if (d2 >= minD * minD) continue;
        hit = true;
        label = o.label ?? label;
        const d = Math.sqrt(d2);
        if (d > 0.001) {
          const push = minD - d + 0.005;
          x += (dx / d) * push;
          z += (dz / d) * push;
        } else {
          x += minD + 0.005;
        }
      }
    }
  }
  return { x, z, hit, label };
}

/** 車身 OBB（玩家／單車不能走進車子；開門進出走專用流程不受影響）。 */
export function vanObstacle(x: number, z: number, yaw: number): Obstacle {
  return { x, z, radius: 0, hw: 1.02, hl: 2.78, yaw, label: '露營車' };
}

/**
 * 人物全域碰撞（2026-12-15 Mo：人物不要和物體交叉，全域設置）。
 * 主角（玩家步行）與夥伴（跟隨 NPC）共用同一套：子步進移動避免
 * 高速穿牆、找空位讓跟隨目標／傳送擺放永遠落在障礙外。
 */

/** 圓形身體在 (x,z) 是否與任一障礙重疊（穿透深度 > 0）。 */
export function isBlocked(x: number, z: number, radius: number, obstacles: Obstacle[], bodyY?: number): boolean {
  for (const o of obstacles) {
    if (bodyY !== undefined && o.minY !== undefined && o.maxY !== undefined &&
      (bodyY > o.maxY + 0.25 || bodyY + 1.8 < o.minY)) continue;
    const reach = radius + (o.hw !== undefined && o.hl !== undefined
      ? Math.max(o.hw, o.hl) * 1.42
      : o.radius);
    if (Math.abs(x - o.x) > reach || Math.abs(z - o.z) > reach) continue;
    if (o.hw !== undefined && o.hl !== undefined) {
      const yaw = o.yaw ?? 0;
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      const dx = x - o.x;
      const dz = z - o.z;
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      const cx = Math.max(-o.hw, Math.min(o.hw, lx));
      const cz = Math.max(-o.hl, Math.min(o.hl, lz));
      const ddx = lx - cx;
      const ddz = lz - cz;
      if (ddx * ddx + ddz * ddz < radius * radius) return true;
    } else {
      const dx = x - o.x;
      const dz = z - o.z;
      const minD = radius + o.radius;
      if (dx * dx + dz * dz < minD * minD) return true;
    }
  }
  return false;
}

/**
 * 子步進移動：把位移切成 ≤0.12m 的小步逐步 resolve，
 * 跑步／跟隨加速時也不會一幀跳過薄牆、桌邊、貨架。
 * 回傳最終位置與實際移動距離（夥伴卡住偵測用）。
 */
export function moveWithCollision(
  x: number,
  z: number,
  dx: number,
  dz: number,
  radius: number,
  obstacles: Obstacle[],
  bodyY?: number
): { x: number; z: number; moved: number; hit: boolean } {
  const dist = Math.hypot(dx, dz);
  // 沒移動就不推人：坐沙發／坐椅子本來就貼著家具，不能被彈出去
  if (dist < 1e-6) return { x, z, moved: 0, hit: false };
  const steps = Math.max(1, Math.ceil(dist / 0.12));
  let hit = false;
  let cx = x;
  let cz = z;
  for (let i = 0; i < steps; i++) {
    const res = resolveObstacles(cx + dx / steps, cz + dz / steps, radius, obstacles, bodyY);
    cx = res.x;
    cz = res.z;
    if (res.hit) hit = true;
  }
  return { x: cx, z: cz, moved: Math.hypot(cx - x, cz - z), hit };
}

/**
 * 在 (x,z) 附近找最近的無障礙位置：先試原點，再同心圓擴散搜尋。
 * 夥伴跟隨目標、傳送擺放、坐下旁邊位置都先過這一關，
 * 保證人物永遠不站在桌子／牆壁／貨架裡面。
 */
export function findFreeSpot(
  x: number,
  z: number,
  radius: number,
  obstacles: Obstacle[],
  maxR = 2.4,
  bodyY?: number
): { x: number; z: number } {
  if (!isBlocked(x, z, radius, obstacles, bodyY)) return { x, z };
  for (let r = 0.25; r <= maxR; r += 0.25) {
    const n = Math.max(8, Math.round(r * 16));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (!isBlocked(px, pz, radius, obstacles, bodyY)) return { x: px, z: pz };
    }
  }
  const res = resolveObstacles(x, z, radius, obstacles, bodyY);
  return { x: res.x, z: res.z };
}

/** 線段是否被障礙擋住（夥伴選跟隨側、繞行判斷用，取樣檢查）。 */
export function segmentBlocked(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  radius: number,
  obstacles: Obstacle[],
  bodyY?: number
): boolean {
  const dist = Math.hypot(x2 - x1, z2 - z1);
  const steps = Math.max(1, Math.ceil(dist / 0.3));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isBlocked(x1 + (x2 - x1) * t, z1 + (z2 - z1) * t, radius, obstacles, bodyY)) return true;
  }
  return false;
}
