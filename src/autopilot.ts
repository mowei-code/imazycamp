/**
 * 自動駕駛（2026-12-13 Mo）：儀表板按鈕 → CarPlay 地圖設定路線
 * （目的地／停靠點／速度）→ 沿公路與山路自動行駛、停靠、抵達。
 *
 * 這裡只放純邏輯：路線幾何（折線＋停靠點）與純追蹤（pure pursuit）
 * 控制器，輸入車輛位置／朝向／速度，輸出油門與方向盤，交給既有
 * CampervanController.update 執行，所以碰撞、護欄、地形高度、輪胎
 * 與方向盤動畫全部沿用手動駕駛那一套，不另寫一套物理。
 * 路線組裝（公路商店、山路節點）由 main.ts 依場景狀態完成。
 */

export interface RoutePoint {
  x: number; z: number;
  /** 從前一點到這一點以倒車行駛（車尾領先，商店倒車入格用）。 */
  reverse?: boolean;
  /** 到這一點先停穩換檔（前進→倒車的入格定位點），再繼續下一段。 */
  halt?: boolean;
  /** 到這一點的路段速限 m/s（車道／商店接近／倒車入格低速機動）。 */
  maxSpeed?: number;
  /** 終點必須精準到位才算抵達（前進進車庫用，不在門口提前結束）。 */
  precise?: boolean;
}

export interface RouteStop {
  /** 折線上的點索引，車到這個點要停下來等玩家。 */
  pointIndex: number;
  id: string;
  name: string;
  /** 停靠完成時車頭朝向（倒車入格要垂直對齊格子才算停好）。 */
  yaw?: number;
  /** 停靠點在停車格內（商店格／觀景格）：停妥後不用雙閃（Mo 2026-12-15）；
   *  未標記＝路邊暫停，停靠期間自動雙閃警示。 */
  inStall?: boolean;
}

export interface AutopilotRoute {
  points: RoutePoint[];
  stops: RouteStop[];
  /** 終點名稱（抵達提示用）。 */
  destName: string;
  /** 巡航速度上限 m/s（彎道與停靠前會自動放慢）。 */
  cruiseSpeed: number;
}

export type AutopilotSpeedMode = 'slow' | 'normal' | 'fast';
export const AUTOPILOT_SPEEDS: Record<AutopilotSpeedMode, { label: string; highway: number; road: number }> = {
  slow: { label: '🐢 悠閒', highway: 6, road: 2.6 },
  normal: { label: '🚐 適中', highway: 10, road: 3.8 },
  fast: { label: '💨 快速', highway: 16, road: 5.2 }, // 公路＋聯絡小路直線巡航（彎道另有速限），聯絡段約 2 分鐘內走完
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const wrapAngle = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

/** 折線累計長度（每個點到起點的沿路距離）。 */
export function routeArcLengths(points: RoutePoint[]): number[] {
  const arcs = [0];
  for (let i = 1; i < points.length; i++) {
    arcs.push(arcs[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  }
  return arcs;
}

export interface RouteProjection {
  /** 最近點在折線上的沿路距離。 */
  arc: number;
  /** 到折線的垂直距離。 */
  dist: number;
  px: number;
  pz: number;
}

/** 車在路線折線上的最近投影（沿路進度）。 */
export function projectOnRoute(points: RoutePoint[], arcs: number[], x: number, z: number, maxSegment = Infinity, minArc = -Infinity, maxArc = Infinity): RouteProjection {
  let best: RouteProjection = { arc: 0, dist: Infinity, px: points[0].x, pz: points[0].z };
  for (let i = 0; i < Math.min(points.length - 1, maxSegment); i++) {
    if (arcs[i + 1] < minArc || arcs[i] > maxArc) continue;
    const ax = points[i].x, az = points[i].z;
    const dx = points[i + 1].x - ax, dz = points[i + 1].z - az;
    const lenSq = dx * dx + dz * dz;
    const u = lenSq > 0 ? clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1) : 0;
    const px = ax + dx * u, pz = az + dz * u;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.dist) {
      best = { arc: arcs[i] + Math.sqrt(lenSq) * u, dist: d, px, pz };
    }
  }
  return best;
}

/** 沿路距離 arc 處的路線點（夾在頭尾之間）。 */
export function pointAtArc(points: RoutePoint[], arcs: number[], arc: number): RoutePoint {
  const total = arcs[arcs.length - 1];
  const a = clamp(arc, 0, total);
  let i = 0;
  while (i < arcs.length - 2 && arcs[i + 1] < a) i++;
  const segLen = Math.max(0.001, arcs[i + 1] - arcs[i]);
  const u = clamp((a - arcs[i]) / segLen, 0, 1);
  return {
    x: points[i].x + (points[i + 1].x - points[i].x) * u,
    z: points[i].z + (points[i + 1].z - points[i].z) * u,
  };
}

/**
 * 把完整路線裁到車目前位置之後：車在營地／山路中段啟動自動駕駛時，
 * 不用先倒回起點，路線從最近投影點開始。停靠點索引同步平移，
 * 已在車後方的停靠點直接丟掉。
 */
export function trimRouteToVehicle(route: AutopilotRoute, x: number, z: number): AutopilotRoute {
  const arcs = routeArcLengths(route.points);
  const proj = projectOnRoute(route.points, arcs, x, z);
  // 離路線太遠（例如停在營地草地）就不裁，整條路線從頭引導過去。
  if (proj.dist > 26 || proj.arc < 4) return route;
  const kept: RoutePoint[] = [{ x: proj.px, z: proj.pz }];
  const indexMap = new Map<number, number>();
  route.points.forEach((p, i) => {
    if (arcs[i] > proj.arc + 1.5) {
      indexMap.set(i, kept.length);
      kept.push(p);
    }
  });
  if (kept.length < 2) return route;
  const stops = route.stops
    .filter((s) => indexMap.has(s.pointIndex))
    .map((s) => ({ ...s, pointIndex: indexMap.get(s.pointIndex)! }));
  return { ...route, points: kept, stops };
}

export interface AutopilotStep {
  throttle: number; // -1..1，負值行進中 = 煞車
  steer: number;    // -1..1，+1 左轉（同 VehicleInput）
  /** 沿路剩餘距離 m。 */
  remainingM: number;
  /** 目前目標速度 m/s。 */
  targetSpeed: number;
  /** 到達下一個停靠點（車已停穩在停靠點旁）。 */
  arrivedStop: RouteStop | null;
  /** 到達終點。 */
  arrivedDest: boolean;
  /** 下一個停靠點名稱（狀態列顯示）。 */
  nextStopName: string | null;
  /** 目前是否在倒車段（商店倒車入格）。 */
  reversing: boolean;
  /** 沿路進度弧長（呼叫端保存，下幀傳回避免倒車弧投影跳段）。 */
  projArc: number;
  /** 正在定位點煞停換檔。 */
  haltGate: boolean;
  /** 前方換檔點弧長（無則 null），呼叫端停穩後鎖定進倒車段。 */
  haltArc: number | null;
}

/**
 * 純追蹤控制器：瞄準前方一段距離的路線點轉向；目標速度取
 * 巡航、彎道曲率、停靠／終點煞車距離三者最小值，進彎與停靠前
 * 自動放慢煞車。nextStopIdx 是還沒停過的第一個停靠點索引。
 */
export function autopilotStep(
  route: AutopilotRoute,
  arcs: number[],
  van: { x: number; z: number; yaw: number; speed: number },
  nextStopIdx: number,
  progressArc = 0
): AutopilotStep {
  const total = arcs[arcs.length - 1];
  const stop = nextStopIdx < route.stops.length ? route.stops[nextStopIdx] : null;
  // 目前所在段是否倒車（商店倒車入格）：投影弧長落在該段內判定。
  // 先粗投影一次找段，再用停靠點限制正式投影（兩者弧長一致）。
  // 進度窗投影：倒車弧與接近線重疊，全段投影會跳到弧上誤判已換檔；
  // 只在已走進度附近找投影，進度由呼叫端單調保存。
  let coarse = projectOnRoute(route.points, arcs, van.x, van.z, stop ? stop.pointIndex : Infinity, progressArc - 1.0, progressArc + 8);
  if (!isFinite(coarse.dist) || coarse.dist > 18) {
    const global = projectOnRoute(route.points, arcs, van.x, van.z, stop ? stop.pointIndex : Infinity);
    // 山頂架橋上下層平面重疊：全域最近點可能是上層通道，
    // 跳過去會把下層車輛直引穿護欄。只接受進度附近的復原投影。
    if (global.arc <= progressArc + 30 || !isFinite(coarse.dist)) coarse = global;
  }
  let segIdx = 0;
  const segArc = Math.max(coarse.arc, progressArc - 0.05);
  while (segIdx < arcs.length - 2 && arcs[segIdx + 1] < segArc + 0.01) segIdx++;
  const segReverse = !!route.points[segIdx + 1]?.reverse;
  // 換檔閘門：投影已越過定位點但車還在前進時，先煞停才准倒車，
  // 不帶著前進速度直接切倒車甩尾。
  const haltGate = segReverse && !!route.points[segIdx]?.halt && van.speed > 0.35;
  const reversing = segReverse && !haltGate;
  // 前方第一個換檔停頓點（halt）：為它煞車停穩後才進倒車段。
  let haltArc = Infinity;
  for (let i = segIdx + 1; i < route.points.length; i++) {
    if (route.points[i].halt && arcs[i] > segArc + 0.05) { haltArc = arcs[i]; break; }
    if (stop && i >= stop.pointIndex) break;
  }
  // 有停靠點時投影只算到停靠點為止：觀景點路線要繞進停車格再繞回山路，
  // 全段投影會誤判已過停靠點（投影跳到回程段）而永遠煞停在半路。
  const proj = coarse;
  const remainingM = Math.max(0, total - proj.arc);
  const stopArc = stop ? arcs[stop.pointIndex] : Infinity;
  const distToStop = stop ? Math.max(0, stopArc - proj.arc) : Infinity;
  // 停靠點與終點哪個先到就先為哪個煞車。
  const stopPtEarly = stop ? route.points[stop.pointIndex] : null;
  const stopEuclidEarly = stopPtEarly ? Math.hypot(van.x - stopPtEarly.x, van.z - stopPtEarly.z) : Infinity;
  const brakeDist = Math.min(distToStop, remainingM, Math.max(0, haltArc - proj.arc),
    stop && stop.yaw === undefined ? stopEuclidEarly : Infinity);

  // --- 目標速度 ---
  // 彎道：看前方路線方向變化，轉得越急開越慢。商店進出停車區是
  // 低速機動（2026-12-14 Mo 影片：提早轉彎撞護欄卡住），彎折大時
  // 硬上限壓到步行級速度，車身才跟得上曲線不切角。
  const ahead1 = pointAtArc(route.points, arcs, proj.arc + 4);
  const ahead2 = pointAtArc(route.points, arcs, proj.arc + 12);
  const dir1 = Math.atan2(-(ahead1.x - proj.px), -(ahead1.z - proj.pz));
  const dir2 = Math.atan2(-(ahead2.x - ahead1.x), -(ahead2.z - ahead1.z));
  const bend = Math.abs(wrapAngle(dir2 - dir1));
  let curveSpeed = route.cruiseSpeed * clamp(1 - bend * 1.15, 0.22, 1);
  if (bend > 0.5) curveSpeed = Math.min(curveSpeed, 2.6);
  else if (bend > 0.32) curveSpeed = Math.min(curveSpeed, 3.4);
  // 煞車距離：舒適減速度反推允許速度；最後 0.75m 前保留蠕行速度
  // 對齊停車格，不提早停在格外、也不衝過頭。
  const brakeSpeed = Math.sqrt(2 * 1.35 * Math.max(0, brakeDist - 0.55));
  let targetSpeed = Math.min(
    route.cruiseSpeed, curveSpeed,
    Math.max(brakeSpeed, brakeDist > 5 ? 1.5 : brakeDist > 0.75 ? 0.55 : 0)
  );
  if (brakeDist <= 1.2) targetSpeed = 0;
  // 繳費停靠低速接近：速度太快會衝過繳費點卡在閘門硬擋前
  if (stop && stop.yaw === undefined && stopEuclidEarly < 7) {
    targetSpeed = Math.min(targetSpeed, stopEuclidEarly < 3 ? 0.55 : 0.85);
  }
  if (reversing && !stop && remainingM > 0.35 && brakeDist <= 1.2) targetSpeed = 0.45;
  // 精準前進終點（進車庫）末段同樣蠕行到位，不停在定位前 1.2m 振盪。
  if (!reversing && !stop && route.points[route.points.length - 1].precise && remainingM > 0.35 && brakeDist <= 1.2) targetSpeed = 0.45;
  // 換檔點要真的開到點上停穩（蠕行到 0.25m 內），否則停在點前永遠不換檔。
  if (haltArc !== Infinity && brakeDist > 0.05 && brakeDist <= 1.2) targetSpeed = 0.5;
  // 倒車入格限速：步行級速度慢慢倒，車尾對齊格子不衝撞鄰車。
  if (reversing) targetSpeed = Math.min(targetSpeed, 1.0);
  if (haltGate) targetSpeed = 0;
  // 路段速限：看前方 14m 內最低速限提前減速（車道彎道／商店接近）
  for (let i = segIdx + 1; i < route.points.length && arcs[i] < proj.arc + 14; i++) {
    const ms = route.points[i].maxSpeed;
    if (ms !== undefined) targetSpeed = Math.min(targetSpeed, ms);
    if (stop && i >= stop.pointIndex) break;
  }
  // 已到停靠點弧長但橫向還沒對齊（歐氏距離大）：低速蠕行朝停靠點
  // 修正，不原地停滯卡死。
  const stopPt = stop ? route.points[stop.pointIndex] : null;
  const stopEuclid = stopPt ? Math.hypot(van.x - stopPt.x, van.z - stopPt.z) : Infinity;
  const stopYawErr = stop?.yaw !== undefined ? Math.abs(wrapAngle(stop.yaw - van.yaw)) : 0;
  if (stop && distToStop > 0.12 && distToStop < 2 && stopEuclid > 2.4 && haltArc === Infinity) targetSpeed = Math.max(targetSpeed, 0.65);

  // --- 轉向：純追蹤前方瞄準點 ---
  // 瞄準距短且隨彎折／橫向誤差再縮短：瞄太遠會切西瓜提早斜切
  // 護欄（Mo 影片主因），短瞄準讓車身貼著進出曲線走。
  let lookahead = reversing ? 1.25 : clamp(2.4 + Math.abs(van.speed) * 0.5, 2.4, 6.5);
  if (bend > 0.3) lookahead = Math.min(lookahead, 4);
  if (targetSpeed < 3.5) lookahead = Math.min(lookahead, 2.8);
  if (proj.dist > 1.2) lookahead = Math.min(lookahead, 3.2);
  const aimLimit = reversing ? (stop ? stopArc : total) : Math.min(stop ? stopArc : total, haltArc);
  const aimArc = clamp(proj.arc + lookahead, Math.min(proj.arc + 0.8, aimLimit), aimLimit);
  const aim = haltGate ? route.points[segIdx] : pointAtArc(route.points, arcs, aimArc);
  // 車頭方向 yaw：forward = (-sin yaw, -cos yaw)；目標方向同慣例換算。
  const travelYaw = Math.atan2(-(aim.x - van.x), -(aim.z - van.z));
  // 倒車時車頭朝行進反方向；方向盤效應也反向（vehicle yaw 變化乘 speed 符號），
  // 所以 steer 取反，車尾才朝瞄準點倒進去。
  let desiredYaw = reversing ? wrapAngle(travelYaw + Math.PI) : travelYaw;
  // 入格最後 3m（Mo：停正、格子正中間）：目標朝向直接鎖定格子
  // 垂直方向，再依橫向誤差微傾把車尾修正回格中心，不再只追
  // 路徑點方向（舊版停好時還斜約 11°）。
  if (stop?.yaw !== undefined && stopPt && distToStop < 3.0) {
    // 前進停入（觀景/營地格）同樣鎖定格子朝向，否則到格內角度差
    // >4° 永遠不宣告停好、原地振盪（2026-12-15 觀景格實測）。
    const fwdX = -Math.sin(stop.yaw), fwdZ = -Math.cos(stop.yaw);
    const rightX = -fwdZ, rightZ = fwdX; // 車頭朝向的右側
    const latErr = (stopPt.x - van.x) * rightX + (stopPt.z - van.z) * rightZ;
    // 橫向修正傾角隨接近停靠點淡出：末段先把車身拉正再停，
    // 否則到格中心時還帶著修正傾角停斜 4–6°（家前換格／觀景格實測）。
    const tiltFade = clamp(distToStop / 2.2, 0.2, 1);
    desiredYaw = wrapAngle(stop.yaw + (reversing ? 1 : -1) * clamp(latErr * 0.1, -0.12, 0.12) * tiltFade);
  }
  const yawErr = wrapAngle(desiredYaw - van.yaw);
  // 入格末段（停靠點前 3.5m）前進轉向增益加大：低速蠕行時
  // 車身拉正要夠快，否則為修正偏角一路蠕行越過格中心 1m 以上
  // 才停正（家前非相鄰換格實測 err 1.09m）。
  const finalAlign = stop?.yaw !== undefined && distToStop < 3.5;
  const steer = clamp((reversing ? -1 : 1) * yawErr * (reversing ? 4.2 : finalAlign ? 4.0 : 2.1), -1, 1);
  // 方向還沒對準就先慢慢開，避免大角度衝出車道撞護欄。
  if (Math.abs(yawErr) > 0.8) targetSpeed = Math.min(targetSpeed, 1.0);
  else if (Math.abs(yawErr) > 0.5) targetSpeed = Math.min(targetSpeed, 1.6);

  // 已近停靠點但還沒停正置中：低速蠕行修正角度與位置，不宣告停好。
  // 只在還沒越過停靠點時蠕行（distToStop>0.12），越過頭不再倒更深。
  if (stop && distToStop > 0.12 && distToStop < 1.6 && stopEuclid >= 0.22 && stopEuclid < 2.4 && targetSpeed <= 0.01) {
    targetSpeed = 0.45;
  }
  if (stop && reversing && stopEuclid < 0.9 && stopYawErr > 0.06 && targetSpeed <= 0.01) {
    targetSpeed = 0.4;
  }
  if (stop && !reversing && stopPt && stopEuclid < 1.8 && stopEuclid > 0.22 && targetSpeed <= 0.01) {
    // 只在車頭朝向格子時蠕行對正；已越過格子就停住等到站判定，
    // 不越開越遠（2026-12-15 觀景格實測蠕行衝出平台）。
    const toStopDot = (-Math.sin(van.yaw) * (stopPt.x - van.x) - Math.cos(van.yaw) * (stopPt.z - van.z)) / stopEuclid;
    // 門檻不可太高：已越過停靠弧長但橫向偏 1.5m 時 dot≈0.24，
    // 舊門檻讓車停在格北側永遠不修正（山頂單格實測）。
    if (toStopDot > 0.05) targetSpeed = 0.4;
  }
  // 前進停入已到格中心附近但車身還斜（>~3°）：低速蠕行拉正，
  // 不宣告停好也不原地卡死；路線末端有越過點承接這段蠕行
  // （家前換格／觀景格停斜 4–6° 實測，2026-12-20 稽核 B）。
  if (stop?.yaw !== undefined && !reversing && stopEuclid < 1.2 && stopYawErr > 0.05 && targetSpeed <= 0.01) {
    targetSpeed = 0.35;
  }
  // --- 油門／煞車：追目標速度（倒車段目標速度為負） ---
  const signedTarget = reversing ? -targetSpeed : targetSpeed;
  const speedErr = signedTarget - van.speed;
  let throttle: number;
  if (targetSpeed <= 0.01) {
    throttle = Math.abs(van.speed) > 0.25 ? -Math.sign(van.speed) * 0.85 : 0;
  } else if (Math.abs(speedErr) > 0.4 && Math.sign(speedErr) === Math.sign(signedTarget)) {
    throttle = clamp(Math.sign(signedTarget) * (0.45 + Math.abs(speedErr) * 0.22), -1, 1);
  } else if (Math.abs(speedErr) > 0.6) {
    throttle = clamp(speedErr * 0.35, -0.9, 0.9);
  } else {
    throttle = clamp(speedErr * 0.3, -0.45, 0.45);
  }

  // 停靠判定（Mo：停得完美一點、停正、格子中間）：位置置中
  // （距格定位點 <0.55m）且車身幾乎完全垂直才算停好；斜停
  // 不宣告，繼續低速修正。前進停入舊門檻 0.32rad（18°）太寬，
  // 家前換格／觀景格斜 4–6° 就宣告停好，收緊到 0.05rad（~2.9°）。
  // 繳費停靠（gate-pay）：車停穩在閘口前即算抵達——即使被閘門
  // 硬擋停在繳費點前方數公尺（全家／7-Eleven 智慧場實測停在
  // 閘口不轉 paused），也要停下來等繳費，不能永遠 driving。
  const isPayStop = !!stop && stop.id.endsWith('gate-pay');
  // 繳費停靠必須真的開到閘門前繳費點才停（2026-12-23 Mo v.001
  // 家前 1 號格自駕回家撞牆）：舊版 distToStop<4.5＋歐氏<3.6m
  // 在場內迴轉彎道就提早暫停，繳費續行又把進度跳到繳費點弧長，
  // 跳過迴轉／對正閘門路段，車斜切圍籬／牆。現在繳費點前
  // 1.4m 弧長內、歐氏 2m 內才停；只有已越過繳費弧長又被閘門
  // 硬擋停住（distToStop≈0、車速近零）才用寬鬆判定等繳費。
  const arrivedPayStop = isPayStop && (
    (distToStop < 1.4 && stopEuclid < 2.0 && Math.abs(van.speed) < 0.65) ||
    (distToStop < 0.5 && stopEuclid < 4.6 && Math.abs(van.speed) < 0.35));
  const arrivedStop =
    arrivedPayStop ? stop
    : stop && !isPayStop && distToStop < 0.9 && Math.abs(van.speed) < (reversing ? 0.55 : stop.yaw === undefined ? 1.2 : 0.6) &&
    stopYawErr < (reversing ? 0.1 : stop.yaw === undefined ? 0.32 : 0.05) &&
    (stopEuclid < (reversing ? 0.4 : 0.45) ||
      (distToStop < 0.12 && stopEuclid < (reversing ? 0.75 : 1.3))) // 前進停入 0.45m 內已置中；倒車入格停在格心 0.63m 前後蠕行振盪永遠不宣告（2026-12-23 7-Eleven 智慧場出場停店前格實測）
      ? stop
      : null;
  const endPoint = route.points[route.points.length - 1];
  // 精準終點（倒車入格／前進進車庫）要真的到位才算抵達，
  // 不在門口提前結束（前進進庫曾在定位前 1.8m 就宣告抵達）。
  const arrivedDest = endPoint.reverse || endPoint.precise
    ? !stop && remainingM < 0.4 && Math.hypot(van.x - endPoint.x, van.z - endPoint.z) < 0.65 && Math.abs(van.speed) < 0.4
    : !stop && remainingM < 1.8 && Math.hypot(van.x - endPoint.x, van.z - endPoint.z) < 3.2 && Math.abs(van.speed) < 1.0;

  return {
    throttle,
    steer,
    remainingM,
    targetSpeed,
    arrivedStop,
    arrivedDest,
    nextStopName: stop ? stop.name : null,
    reversing,
    projArc: proj.arc,
    haltGate: haltGate || (haltArc !== Infinity && haltArc - proj.arc < 2),
    haltArc: haltArc === Infinity ? null : haltArc,
  };
}
