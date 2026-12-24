import type { WeatherType } from './types';

/**
 * 露營車內設備包裹（Mo 2026-12-24）：器材歸位、雙層床、整合電源／燈光
 * 面板、電力模型與內裝材質全部集中定義。新車（Sprinter）接入時只換
 * 車體座標原點與外殼，整包功能原樣轉移，不再各處寫死。
 * 座標為車廂 local：-Z 車頭、+Z 車尾、地板 y≈0.52。
 */
export const CABIN_PACKAGE = {
  gearSlots: {
    // 吉他立架：雙層床床尾端（z 0.58 在床架 z0.70 之前），琴身面朝車頭，
    // 不穿插上下床、不擋走道（x -0.80..-0.22 全在床寬內）。
    guitar: { x: -0.51, y: 0.90, z: 0.58, ry: Math.PI, scale: 0.9, label: '雙層床床尾吉他立架' },
    // 背包落地墊：滑門旁落地區，不擋走道與門口。
    backpack: { x: 0.60, y: 0.78, z: 0.16, ry: -0.25, scale: 0.62, label: '滑門旁背包落地墊' },
  },
  bunk: {
    // 躺向（Mo 2026-12-24）：頭朝車頭、腳朝車尾。舊版頭朝車尾，
    // 身長超出床尾，頭伸出床外／車尾；換方向後枕頭在床頭端（z≈0.88），
    // 腳在車尾端（z≈2.02），整個人落在床面內。
    mattressY: 0.96, pillowZ: 0.88, feetZ: 2.02, centerX: -0.51,
    eye: { x: -0.51, y: 1.14, z: 0.98 },
    thirdCamera: { x: 0.35, y: 1.62, z: 0.30 },
  },
  panel: { x: 0.825, y: 1.58, z: 0.80, width: 0.42, height: 0.28 },
  power: {
    solarPeakWatts: 320, // 車頂兩片單晶板合計峰值
    batteryKwh: 5.12, // 12.8V 400Ah 磷酸鐵鋰
    shoreWatts: 240,
    standbyWatts: 4,
  },
  // 內裝材質色票：深一階、飽和一點，解決白濛濛（舊色太淡＋燈太強）。
  materials: {
    FloorPlankOak: '#96683c', FloorPlankSeam: '#6e4c2a', CeilingBirch: '#c2a173',
    CabinetBirchWood: '#9c7146', CushionCream: '#cdbb96', MugTerracotta: '#b45a38',
    MugSage: '#5f8a6d', CabinetMatteCream: '#c9b995', BlanketSage: '#63916f',
    PillowLinen: '#dfd0ae', CounterStone: '#7e868e', StainlessSteel: '#9aa2a9',
    BathPanelIvory: '#cfc3a8', CeramicWhite: '#e6e1d4', VanSeatCream: '#cdbb96',
    VanDashWood: '#6e4c2a', VanSeatTrim: '#5f8a6d',
  } as Record<string, string>,
} as const;

export interface CabinPowerReading {
  solarWatts: number; solarStatus: string; loadWatts: number;
  netWatts: number; etaHours: number | null; etaLabel: string;
  breakdown: { label: string; watts: number }[];
}

/** 電力模型：太陽能即時發電、負載明細、淨功率與充放電預估，單一來源。 */
export function computeCabinPower(input: {
  solarFactor: number; weather: WeatherType; nightFactor: number; elapsed: number;
  interiorLightOn: boolean; interiorLightBrightness: number;
  avPowerOn: boolean; faucetOn: boolean; vehicleLoadWatts: number;
  shorePowerOn: boolean; batteryPercent: number;
}): CabinPowerReading {
  const P = CABIN_PACKAGE.power;
  let solarWatts = 0;
  let solarStatus = '夜間停止發電';
  if (input.solarFactor >= 0.025 && input.nightFactor <= 0.88) {
    const ripple = 1 + Math.sin(input.elapsed * 0.65) * 0.03;
    solarWatts = Math.max(0, Math.round(input.solarFactor * P.solarPeakWatts * ripple));
    if (solarWatts === 0) solarStatus = '夜間停止發電';
    else if (input.weather === 'rain') solarStatus = '細雨微弱充電';
    else if (input.weather === 'cloudy') solarStatus = '多雲降載充電';
    else if (input.weather === 'mist') solarStatus = '薄霧微光充電';
    else if (solarWatts >= 240) solarStatus = '正午高效充電中';
    else if (solarWatts >= 120) solarStatus = '晴朗穩定充電中';
    else solarStatus = '斜陽微光充電中';
  }
  const breakdown = [{ label: '待機', watts: P.standbyWatts }];
  if (input.interiorLightOn) breakdown.push({ label: '車內燈', watts: Math.round(8 + 20 * input.interiorLightBrightness) });
  if (input.avPowerOn) breakdown.push({ label: '視聽', watts: 58 });
  if (input.faucetOn) breakdown.push({ label: '水泵', watts: 18 });
  const vehicle = Math.max(0, Math.round(input.vehicleLoadWatts));
  if (vehicle > 0) breakdown.push({ label: '車輛電器', watts: vehicle });
  const loadWatts = breakdown.reduce((s, b) => s + b.watts, 0);
  const shore = input.shorePowerOn ? P.shoreWatts : 0;
  if (input.shorePowerOn) solarStatus = '營地電源樁供電中';
  const netWatts = solarWatts + shore - loadWatts;
  const capacityWh = P.batteryKwh * 1000;
  let etaHours: number | null = null;
  let etaLabel = '電力平衡';
  if (netWatts > 2 && input.batteryPercent < 99.5) {
    etaHours = ((100 - input.batteryPercent) / 100 * capacityWh) / netWatts;
    etaLabel = `約 ${etaHours < 1 ? `${Math.round(etaHours * 60)} 分鐘` : `${etaHours.toFixed(1)} 小時`}充滿`;
  } else if (netWatts < -2 && input.batteryPercent > 0.5) {
    etaHours = (input.batteryPercent / 100 * capacityWh) / -netWatts;
    etaLabel = `可用約 ${etaHours < 1 ? `${Math.round(etaHours * 60)} 分鐘` : etaHours >= 48 ? `${(etaHours / 24).toFixed(1)} 天` : `${etaHours.toFixed(1)} 小時`}`;
  } else if (input.batteryPercent >= 99.5) etaLabel = '電池已充滿';
  return { solarWatts, solarStatus, loadWatts, netWatts, etaHours, etaLabel, breakdown };
}
