/**
 * CarPlay 主題曲卡拉 OK 的權威音訊時鐘。
 *
 * 舊版以遊戲幀 dt 累積歌詞時間，再偶爾用 Howl.seek() 校正：iPad html5
 * 起播延遲、dt 上限（0.05s）造成的低幀率漂移、系統暫停／緩衝凍結，
 * 都會讓歌詞先跑或整段錯位。這裡改以 html5 node 的 currentTime 為唯一
 * 真相：只有在「意圖播放、node 未暫停、readyState 足夠、且 currentTime
 * 被實際觀察到前進」時才允許錨點外推；未起播、凍結、seek 未落點時
 * 歌詞時間凍結在 node 位置／seek 目標，不自行前進。
 */

export interface AuthoritativeAudioSample {
  currentTime: number;
  paused: boolean;
  ended: boolean;
  readyState: number;
  seeking: boolean;
  playbackRate?: number;
  duration?: number;
}

const MAX_EXTRAPOLATION_SEC = 0.22;
const FREEZE_GRACE_MS = 300;
const SEEK_STALE_TIMEOUT_MS = 2500;
const SEEK_LAND_TOLERANCE_SEC = 0.45;

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export class AuthoritativeAudioClock {
  private displayTimeSec = 0;
  private anchorMediaTimeSec = 0;
  private anchorWallMs = 0;
  private confirmedRunning = false;
  private lastSampleMediaTimeSec: number | null = null;
  private lastSampleWallMs = 0;
  private lastAdvanceWallMs = 0;
  private pendingSeekTargetSec: number | null = null;
  private pendingSeekFromSec = 0;
  private pendingSeekSinceMs = 0;
  private playbackRate = 1;
  private durationSec = 0;
  private advanced = false;

  /** 切歌／單曲重播：回到目標位置等待 node 真正落點並前進。 */
  public reset(targetSec: number, nowMs: number, fromSec = this.displayTimeSec, durationSec = this.durationSec): void {
    this.seek(targetSec, nowMs, fromSec, durationSec);
    this.advanced = false;
  }

  /** 使用者 seek：先凍結在目標，忽略 node 短暫回報的舊位置。 */
  public seek(targetSec: number, nowMs: number, fromSec = this.displayTimeSec, durationSec = this.durationSec): void {
    if (durationSec > 0 && Number.isFinite(durationSec)) this.durationSec = durationSec;
    const target = this.clampTime(targetSec);
    this.displayTimeSec = target;
    this.anchorMediaTimeSec = target;
    this.anchorWallMs = nowMs;
    this.confirmedRunning = false;
    this.pendingSeekTargetSec = target;
    this.pendingSeekFromSec = this.clampTime(fromSec);
    this.pendingSeekSinceMs = nowMs;
    this.lastSampleMediaTimeSec = this.pendingSeekFromSec;
    this.lastSampleWallMs = nowMs;
    this.lastAdvanceWallMs = nowMs;
  }

  public get pendingTargetSec(): number | null {
    return this.pendingSeekTargetSec;
  }

  public get running(): boolean {
    return this.confirmedRunning;
  }

  public get hasAdvanced(): boolean {
    return this.advanced;
  }

  public get lastMediaTimeSec(): number | null {
    return this.lastSampleMediaTimeSec;
  }

  /**
   * 目前顯示時間。只在已確認 node 前進後做短距離錨點外推（平滑幀間
   * 顯示）；外推上限 0.22s，取樣停止或 node 凍結時不會自行跑遠。
   */
  public time(nowMs: number): number {
    if (this.pendingSeekTargetSec !== null) return this.pendingSeekTargetSec;
    if (!this.confirmedRunning) return this.displayTimeSec;
    const extrapolated =
      this.anchorMediaTimeSec +
      Math.min(Math.max(0, nowMs - this.anchorWallMs) / 1000, MAX_EXTRAPOLATION_SEC) * this.playbackRate;
    return this.clampTime(Math.max(this.displayTimeSec, extrapolated));
  }

  /**
   * 餵入一次 html5 node 取樣並回傳權威歌詞時間。
   * intendedPlaying 是 UI 意圖（播放且未靜音）；node 狀態才是真相。
   */
  public observe(sample: AuthoritativeAudioSample | null, intendedPlaying: boolean, nowMs: number): number {
    if (!sample || !Number.isFinite(sample.currentTime)) {
      // node 尚未建立／讀不到：凍結，不用牆鐘假裝播放。
      this.confirmedRunning = false;
      return this.displayTimeSec;
    }

    const sampleDuration = finiteOr(sample.duration, 0);
    if (sampleDuration > 0) this.durationSec = sampleDuration;
    const mediaTime = this.clampTime(sample.currentTime);
    const rate = finiteOr(sample.playbackRate, 1);
    this.playbackRate = Math.max(0.25, Math.min(4, rate > 0 ? rate : 1));

    if (this.pendingSeekTargetSec !== null) {
      const target = this.pendingSeekTargetSec;
      if (this.seekHasLanded(mediaTime, target)) {
        this.pendingSeekTargetSec = null;
        this.confirmedRunning = false;
        this.displayTimeSec = mediaTime;
        this.anchorMediaTimeSec = mediaTime;
        this.anchorWallMs = nowMs;
        this.lastSampleMediaTimeSec = mediaTime;
        this.lastSampleWallMs = nowMs;
        this.lastAdvanceWallMs = nowMs;
        return this.displayTimeSec;
      }

      const staleForMs = nowMs - this.pendingSeekSinceMs;
      const seekClearlyFailed =
        intendedPlaying &&
        !sample.paused &&
        !sample.ended &&
        !sample.seeking &&
        sample.readyState >= 2 &&
        staleForMs > SEEK_STALE_TIMEOUT_MS;
      if (!seekClearlyFailed) {
        // seek 尚未落點（或暫停中 seek）：顯示目標並凍結，
        // 絕不被 node 的舊 currentTime 拉回去。
        this.confirmedRunning = false;
        this.displayTimeSec = target;
        this.anchorMediaTimeSec = target;
        this.anchorWallMs = nowMs;
        this.lastSampleMediaTimeSec = mediaTime;
        this.lastSampleWallMs = nowMs;
        return this.displayTimeSec;
      }
      // node 明確在播舊位置且 seek 長時間未落點：以實際聽到的位置為準，
      // 避免歌詞永遠停在一個從未播到的目標。
      this.pendingSeekTargetSec = null;
      this.lastSampleMediaTimeSec = mediaTime;
      this.lastSampleWallMs = nowMs;
      this.displayTimeSec = mediaTime;
      this.anchorMediaTimeSec = mediaTime;
      this.anchorWallMs = nowMs;
      this.confirmedRunning = false;
      return this.displayTimeSec;
    }

    const trulyPlayable =
      intendedPlaying && !sample.paused && !sample.ended && !sample.seeking && sample.readyState >= 2;
    if (!trulyPlayable) {
      // 未起播、暫停、靜音暫停、seek 中、緩衝或已結束：
      // 凍結在 node 的實際位置。暫停續播的延遲也由這裡吸收。
      this.confirmedRunning = false;
      this.displayTimeSec = mediaTime;
      this.anchorMediaTimeSec = mediaTime;
      this.anchorWallMs = nowMs;
      this.lastSampleMediaTimeSec = mediaTime;
      this.lastSampleWallMs = nowMs;
      this.lastAdvanceWallMs = nowMs;
      return this.displayTimeSec;
    }

    if (this.lastSampleMediaTimeSec === null) {
      this.confirmedRunning = false;
      this.displayTimeSec = mediaTime;
      this.anchorMediaTimeSec = mediaTime;
      this.anchorWallMs = nowMs;
      this.lastSampleMediaTimeSec = mediaTime;
      this.lastSampleWallMs = nowMs;
      this.lastAdvanceWallMs = nowMs;
      return this.displayTimeSec;
    }

    const mediaDelta = mediaTime - this.lastSampleMediaTimeSec;
    this.lastSampleMediaTimeSec = mediaTime;
    this.lastSampleWallMs = nowMs;

    if (mediaDelta > 0.002) {
      // currentTime 被觀察到前進，才確認真播放並重新錨定。
      // 若先前短外推略超前，保留單調顯示等 node 追上，避免歌詞倒跳；
      // 大跳躍（外部 seek／重播）則直接以 node 為準。
      const previousDisplay = this.time(nowMs);
      this.confirmedRunning = true;
      this.advanced = true;
      this.anchorMediaTimeSec = mediaTime;
      this.anchorWallMs = nowMs;
      this.lastAdvanceWallMs = nowMs;
      this.displayTimeSec =
        previousDisplay > mediaTime && previousDisplay - mediaTime <= MAX_EXTRAPOLATION_SEC + 0.03
          ? previousDisplay
          : mediaTime;
      return this.displayTimeSec;
    }

    if (mediaDelta < -0.25) {
      // 未經本時鐘的跳轉（node 重置、外部 seek）：立即服從 node。
      this.confirmedRunning = false;
      this.displayTimeSec = mediaTime;
      this.anchorMediaTimeSec = mediaTime;
      this.anchorWallMs = nowMs;
      this.lastAdvanceWallMs = nowMs;
      return this.displayTimeSec;
    }

    // currentTime 未前進：短暫寬限內用錨點平滑（currentTime 更新粒度），
    // 超過寬限視為凍結／系統暫停，歌詞停在 node 位置不再前進。
    if (this.confirmedRunning && nowMs - this.lastAdvanceWallMs <= FREEZE_GRACE_MS) {
      this.displayTimeSec = this.time(nowMs);
      return this.displayTimeSec;
    }
    this.confirmedRunning = false;
    this.displayTimeSec = mediaTime;
    this.anchorMediaTimeSec = mediaTime;
    this.anchorWallMs = nowMs;
    return this.displayTimeSec;
  }

  private seekHasLanded(mediaTime: number, target: number): boolean {
    if (Math.abs(mediaTime - target) <= SEEK_LAND_TOLERANCE_SEC) return true;
    // 向前 seek：node 已越過目標（取樣較疏時可能已播過一小段）視為落點；
    // 向後 seek：node 已退到目標附近／之前視為落點。舊位置在另一側時不誤判。
    if (target > this.pendingSeekFromSec + SEEK_LAND_TOLERANCE_SEC) return mediaTime >= target - SEEK_LAND_TOLERANCE_SEC;
    if (target < this.pendingSeekFromSec - SEEK_LAND_TOLERANCE_SEC) return mediaTime <= target + SEEK_LAND_TOLERANCE_SEC;
    return false;
  }

  private clampTime(value: number): number {
    const v = Number.isFinite(value) ? Math.max(0, value) : 0;
    return this.durationSec > 0 ? Math.min(v, this.durationSec) : v;
  }
}
