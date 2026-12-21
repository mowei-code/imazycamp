// 回歸檢查：CarPlay 卡拉 OK 權威音訊時鐘。
// 模擬 iPad html5 起播延遲、currentTime 凍結、seek stale、暫停續播延遲、
// 切歌舊位置與低幀率取樣；歌詞時間只能跟著 node.currentTime 前進。
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const clockSource = readFileSync(new URL('../src/carplayAudioClock.ts', import.meta.url), 'utf8');
const audioSource = readFileSync(new URL('../src/audio.ts', import.meta.url), 'utf8');
const transpiled = ts.transpileModule(clockSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { AuthoritativeAudioClock } = await import(
  `data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`
);

const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures.push(name);
};
const near = (a, b, tol = 0.03) => Math.abs(a - b) <= tol;
const sample = (currentTime, over = {}) => ({
  currentTime,
  paused: false,
  ended: false,
  readyState: 4,
  seeking: false,
  playbackRate: 1,
  duration: 146,
  ...over,
});

// 1) 起播延遲 3 秒：意圖播放但 node paused/readyState 不足，歌詞停在 0。
{
  const clock = new AuthoritativeAudioClock();
  clock.reset(0, 0, 0, 146);
  let t = 0;
  for (let ms = 0; ms <= 3000; ms += 250) {
    t = clock.observe(sample(0, { paused: true, readyState: 1 }), true, ms);
  }
  check('未起播不跑歌詞', t === 0 && clock.time(4000) === 0, `t=${t}`);
  clock.observe(sample(0), true, 3250);
  t = clock.observe(sample(0.25), true, 3500);
  check('真正前進後才起跑', near(t, 0.25) && clock.running, `t=${t}`);
}

// 2) 低幀率（4fps）取樣：每幀直接對齊 node，不受 dt 上限漂移。
{
  const clock = new AuthoritativeAudioClock();
  clock.reset(10, 0, 10, 146);
  let ok = true;
  for (let i = 0; i <= 40; i++) {
    const media = 10 + i * 0.25;
    const t = clock.observe(sample(media), true, i * 250);
    if (i > 0 && !near(t, media)) ok = false;
  }
  check('低幀率仍逐幀對齊 node', ok);
}

// 3) 播放中凍結 5 秒（paused=false 但 currentTime 不動）：最多外推 0.22s，
//    之後停在 node 位置；恢復前進後重新對齊。
{
  const clock = new AuthoritativeAudioClock();
  clock.reset(20, 0, 20, 146);
  clock.observe(sample(20), true, 0);
  clock.observe(sample(20.5), true, 500);
  let maxDuringFreeze = 0;
  let t = 0;
  for (let ms = 750; ms <= 5500; ms += 250) {
    t = clock.observe(sample(20.5), true, ms);
    maxDuringFreeze = Math.max(maxDuringFreeze, t, clock.time(ms));
  }
  check('凍結時歌詞不自行跑遠', maxDuringFreeze <= 20.73 && near(t, 20.5), `max=${maxDuringFreeze.toFixed(3)} t=${t}`);
  clock.observe(sample(20.75), true, 5750);
  t = clock.observe(sample(21), true, 6000);
  check('凍結恢復後重新對齊', near(t, 21) && clock.running, `t=${t}`);
}

// 4) 向前 seek stale：node 先回報舊位置，歌詞凍結在目標，落點後前進。
{
  const clock = new AuthoritativeAudioClock();
  clock.reset(20, 0, 20, 146);
  clock.observe(sample(20), true, 0);
  clock.observe(sample(20.5), true, 500);
  clock.seek(60, 600, 20.5, 146);
  let t = clock.observe(sample(20.75, { seeking: true }), true, 800);
  t = clock.observe(sample(21, { seeking: true }), true, 1100);
  check('向前 seek stale 不拉回舊位置', t === 60 && clock.time(1400) === 60, `t=${t}`);
  t = clock.observe(sample(60.1), true, 1500);
  const t2 = clock.observe(sample(60.35), true, 1750);
  check('向前 seek 落點後前進', near(t, 60.1) && near(t2, 60.35), `t=${t} t2=${t2}`);
}

// 5) 向後 seek stale + 暫停中 seek + 續播延遲。
{
  const clock = new AuthoritativeAudioClock();
  clock.reset(80, 0, 80, 146);
  clock.observe(sample(80, { paused: true }), false, 0);
  clock.seek(30, 100, 80, 146);
  let t = clock.observe(sample(80, { paused: true, seeking: true }), false, 400);
  check('暫停中向後 seek 顯示目標', t === 30, `t=${t}`);
  t = clock.observe(sample(30, { paused: true }), false, 800);
  check('暫停中 seek 落點凍結', t === 30 && clock.time(2000) === 30, `t=${t}`);
  // 續播意圖已開，但 node 延遲 1 秒才真正前進。
  t = clock.observe(sample(30, { paused: true, readyState: 2 }), true, 2100);
  t = clock.observe(sample(30), true, 2600);
  check('續播延遲不先跑', t === 30, `t=${t}`);
  t = clock.observe(sample(30.25), true, 2850);
  check('續播真正前進後對齊', near(t, 30.25), `t=${t}`);
}

// 6) 切歌：新曲 node 舊位置 80，seek 0 未落點前歌詞停在 0。
{
  const clock = new AuthoritativeAudioClock();
  clock.reset(0, 0, 80, 135);
  let t = clock.observe(sample(80, { paused: true, seeking: true, duration: 135 }), true, 300);
  check('切歌舊位置不污染新曲', t === 0, `t=${t}`);
  t = clock.observe(sample(0, { duration: 135 }), true, 700);
  t = clock.observe(sample(0.25, { duration: 135 }), true, 950);
  check('切歌落點後從頭對齊', near(t, 0.25), `t=${t}`);
}

// 7) seek 長時間未落點且 node 明確在播舊位置：服從實際聽到的位置。
{
  const clock = new AuthoritativeAudioClock();
  clock.reset(20, 0, 20, 146);
  clock.observe(sample(20), true, 0);
  clock.observe(sample(20.5), true, 500);
  clock.seek(60, 600, 20.5, 146);
  let t = 60;
  for (let ms = 850; ms <= 3350; ms += 250) {
    t = clock.observe(sample(20.5 + (ms - 600) / 1000), true, ms);
  }
  check('seek 失效時服從實際 node', t > 20 && t < 30, `t=${t.toFixed(2)}`);
}

// 8) 靜態接線：audio.ts 必須讀 node 欄位，且主題曲不再 dt 累積/偏差校正。
check('audio 讀 node currentTime/paused/readyState/seeking',
  audioSource.includes('currentTime: node.currentTime') &&
  audioSource.includes('paused: node.paused') &&
  audioSource.includes('readyState: node.readyState') &&
  audioSource.includes('seeking: node.seeking'));
check('主題曲不再用 dt 累積或 0.85s 偏差校正',
  !audioSource.includes('themeSyncGuardUntil') &&
  !audioSource.includes('> 0.85') &&
  audioSource.includes('if (musicOn && !this.isThemeTrack())'));

// 9) CampAudio 整合模擬：假 Howl node 驗證切歌/seek/暫停續播/播畢接線。
{
  const audioTranspiled = ts.transpileModule(audioSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText.replace(/^import.*$/gm, '');
  const stubs = `
    class Howl {}
    const Howler = { ctx: null, mute() {} };
    const radioPlayer = { subscribe() {}, isActive: () => false, stop() {}, setMuted() {} };
  `;
  const mod = await import(
    `data:text/javascript;base64,${Buffer.from(transpiled + stubs + audioTranspiled).toString('base64')}`
  );

  class FakeNode {
    constructor(duration, currentTime = 0) {
      this.duration = duration;
      this.currentTime = currentTime;
      this.paused = true;
      this.ended = false;
      this.readyState = 4;
      this.seeking = false;
      this.playbackRate = 1;
    }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  class FakeHowl {
    constructor(node) {
      this.node = node;
      this._sounds = [{ _id: 1, _node: node, _paused: true, _ended: false }];
      this._volume = 0;
      this.seekTargets = [];
      this.landSeekImmediately = true;
      this.startImmediately = true;
    }
    playing() { return !this._sounds[0]._paused; }
    play() {
      this._sounds[0]._paused = false;
      if (this.startImmediately) this.node.paused = false;
      return 1;
    }
    pause() { this._sounds[0]._paused = true; this.node.paused = true; }
    seek(value) {
      if (value === undefined) return this.node.currentTime;
      this.seekTargets.push(value);
      if (this.landSeekImmediately) this.node.currentTime = value;
      else this.node.seeking = true;
      return this;
    }
    volume(value) {
      if (value === undefined) return this._volume;
      this._volume = value;
      return this;
    }
    duration() { return this.node.duration; }
    on() { return this; }
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const audio = new mod.CampAudio();
  const node0 = new FakeNode(134.76, 80);
  const node1 = new FakeNode(146, 80);
  const howl0 = new FakeHowl(node0);
  const howl1 = new FakeHowl(node1);
  audio.started = true;
  audio.themeHowls = [howl0, howl1];
  audio.carplayTrackIdx = 2;

  // 切到主題曲 1：先 seek 0（node stale 80）且起播延遲，歌詞停在 0。
  howl0.landSeekImmediately = false;
  howl0.startImmediately = false;
  node0.readyState = 1;
  audio.selectCarPlayTrack(0);
  let state = audio.getCarPlayMusicState();
  check('整合：切歌 stale+延遲起播停在 0',
    state.elapsedSec === 0 && howl0.seekTargets.at(-1) === 0,
    `elapsed=${state.elapsedSec}`);
  node0.seeking = false;
  node0.readyState = 4;
  node0.currentTime = 0;
  node0.paused = false;
  state = audio.getCarPlayMusicState();
  node0.currentTime = 0.5;
  state = audio.getCarPlayMusicState();
  check('整合：node 前進後歌詞對齊', near(state.elapsedSec, 0.5), `elapsed=${state.elapsedSec}`);

  // 凍結：node paused=false 但 currentTime 不動，歌詞不跑遠並回到 node。
  await sleep(360);
  state = audio.getCarPlayMusicState();
  check('整合：凍結後停在 node 位置', near(state.elapsedSec, 0.5), `elapsed=${state.elapsedSec}`);

  // seek stale：目標 60，node 先停在舊位置，歌詞顯示目標不被拉回。
  howl0.landSeekImmediately = false;
  audio.seekCarPlay(60 / 134.76);
  state = audio.getCarPlayMusicState();
  check('整合：seek stale 顯示目標', near(state.elapsedSec, 60), `elapsed=${state.elapsedSec}`);
  node0.seeking = false;
  node0.currentTime = 60.1;
  state = audio.getCarPlayMusicState();
  node0.currentTime = 60.35;
  state = audio.getCarPlayMusicState();
  check('整合：seek 落點後對齊', near(state.elapsedSec, 60.35), `elapsed=${state.elapsedSec}`);

  // 暫停與續播延遲：續播意圖開啟但 node 未前進前歌詞凍結。
  audio.setCarPlayMusicPlaying(false);
  state = audio.getCarPlayMusicState();
  check('整合：暫停凍結', near(state.elapsedSec, 60.35) && node0.paused, `elapsed=${state.elapsedSec}`);
  howl0.startImmediately = false;
  audio.setCarPlayMusicPlaying(true);
  state = audio.getCarPlayMusicState();
  check('整合：續播延遲不先跑', near(state.elapsedSec, 60.35), `elapsed=${state.elapsedSec}`);
  node0.paused = false;
  node0.currentTime = 60.6;
  state = audio.getCarPlayMusicState();
  check('整合：續播前進後對齊', near(state.elapsedSec, 60.6), `elapsed=${state.elapsedSec}`);

  // 切到主題曲 2：舊位置 80 不污染，落點後從頭。
  howl1.landSeekImmediately = false;
  audio.selectCarPlayTrack(1);
  state = audio.getCarPlayMusicState();
  check('整合：切第二首停在 0', state.trackIdx === 1 && state.elapsedSec === 0,
    `track=${state.trackIdx} elapsed=${state.elapsedSec}`);
  node1.seeking = false;
  node1.currentTime = 0.2;
  state = audio.getCarPlayMusicState();
  check('整合：第二首落點對齊', near(state.elapsedSec, 0.2), `elapsed=${state.elapsedSec}`);

  // 播畢：單曲循環回 0；清單循環進下一首。
  audio.carplayRepeat = 'single';
  audio.pendingThemeEnd = { idx: 1, atMs: performance.now() };
  state = audio.getCarPlayMusicState();
  check('整合：單曲播畢重播', state.trackIdx === 1 && state.elapsedSec === 0,
    `track=${state.trackIdx} elapsed=${state.elapsedSec}`);
  audio.carplayRepeat = 'list';
  audio.pendingThemeEnd = { idx: 1, atMs: performance.now() };
  state = audio.getCarPlayMusicState();
  check('整合：清單播畢下一首', state.trackIdx === 2 && state.elapsedSec === 0,
    `track=${state.trackIdx} elapsed=${state.elapsedSec}`);
}

// 10) 兩首逐行邊界：每行 starts 前一瞬間是上一行，starts 當下與 +0.25s 是本行。
{
  const carplaySource = readFileSync(new URL('../src/carplay.ts', import.meta.url), 'utf8');
  const carplayTranspiled = ts.transpileModule(carplaySource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];$/gm, '');
  const stubs = `
    class Peer {}
    const qrcode = () => ({});
    const RADIO_STATIONS = [];
    const PODCAST_SHOWS = [];
    const PODCAST_SNAPSHOT_DATE = '';
    const radioPlayer = {
      subscribe() {}, isActive: () => false, stop() {}, setMuted() {},
      state: { mode: 'idle', status: 'idle', stationIdx: -1, showId: null, episodeTitle: '', volume: 0.8, muted: false, errorMsg: '', elapsedSec: 0, durationSec: 0 },
    };
  `;
  const mod = await import(
    `data:text/javascript;base64,${Buffer.from(stubs + carplayTranspiled).toString('base64')}`
  );
  for (const track of mod.CARPLAY_TRACKS.slice(0, 2)) {
    const flat = track.lyrics.flatMap((section) => section.lines);
    let ok = flat.length === track.lyricStarts.length;
    track.lyricStarts.forEach((start, i) => {
      const before = mod.lyricLineAt(track, start - 0.01, track.durationSec);
      const at = mod.lyricLineAt(track, start, track.durationSec);
      const after = mod.lyricLineAt(track, start + 0.25, track.durationSec);
      if (!(before.index === i - 1 && at.index === i && after.index === i && at.line === flat[i])) ok = false;
      if (i > 0 && !(start > track.lyricStarts[i - 1])) ok = false;
    });
    check(`逐行邊界 ${track.title}（${flat.length} 行）`, ok);
  }
}

if (failures.length) {
  console.error(`\n卡拉 OK 時鐘檢查失敗：${failures.join('、')}`);
  process.exit(1);
}
console.log('\n卡拉 OK 權威音訊時鐘模擬全部通過');
