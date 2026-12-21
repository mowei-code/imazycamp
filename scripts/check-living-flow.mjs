// 回歸檢查：客廳個人裝備 → 選擇目的地 → 車庫裝露營器材。
// Mo 2026-12-16 明確流程，不可隨便改變順序。
import { readFileSync } from 'node:fs';

const journey = readFileSync(new URL('../src/journey.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const failures = [];
const check = (name, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failures.push(name); };
const block = (src, start, end) => {
  const a = src.indexOf(start); const b = src.indexOf(end, a + start.length);
  return a >= 0 && b > a ? src.slice(a, b) : '';
};

const standUp = block(journey, 'public standUp()', 'public selectedItems()');
check('站起不直接開露營器材清單', !!standUp && !standUp.includes('openGearSelection'));
check('站起先引導個人裝備／目的地', standUp.includes('個人服裝與隨身裝備') && standUp.includes('選目的地'));

const confirmOutfit = block(journey, 'public confirmOutfitSelection()', 'private updateReselectVisibility()');
check('個人裝備確認後不開器材清單', !!confirmOutfit && !confirmOutfit.includes('openGearSelection'));
check('個人裝備確認後選目的地', confirmOutfit.includes('選目的地'));

const chooseDestination = block(main, 'const chooseDestination', 'const journeyInteract');
check('目的地需先確認個人裝備', chooseDestination.includes('!journey.outfitConfirmed'));
check('目的地不被器材清單擋住', !!chooseDestination && !chooseDestination.includes('selectionConfirmed'));

const enterGarage = block(journey, 'public enterGarage()', 'public setChecklistVisible');
check('進車庫才開露營器材清單', enterGarage.includes('openGearSelection()'));

const confirmGear = block(journey, 'public confirmGearSelection()', 'private renderGearSelection()');
check('器材確認限車庫階段', confirmGear.includes("this.stage !== 'garage'"));

const loadItem = block(journey, 'public loadItem(id: string)', 'public takeItem');
check('裝車需在車庫且器材已確認', loadItem.includes("this.stage !== 'garage'") && loadItem.includes('!this.selectionConfirmed'));

check('目的地按鈕在個人裝備確認後出現',
  main.includes("journey.stage === 'living' && journey.outfitConfirmed"));
check('客廳目的地瞄準需個人裝備確認',
  journey.includes('if (this.outfitConfirmed)') && journey.includes("'tv:intro'") && journey.includes('video.muted = false'));

check('不再有返回重選彈出選單',
  !journey.includes('journey-reselect-menu') && !journey.includes('toggleReselectMenu') &&
  !journey.includes('journey-reselect-personal'));
check('上方返回鈕直接回上一步',
  journey.includes('this.returnToPreviousStep()') && journey.includes('this.reselectGear()') &&
  journey.includes('this.reselectPersonal()'));
check('個人裝備預設全部未選',
  journey.includes('public outfit = new Set<string>();'));
check('露營器材預設全部未選',
  journey.includes('public selected = new Set<string>();') &&
  !journey.includes('defaultSelected: true') &&
  main.includes('journeySelected: [],'));
check('重開流程清除個人與器材勾選',
  journey.includes('this.selected = new Set();') && journey.includes('this.outfit = new Set();'));
check('不再有清除勾選重選按鈕',
  !journey.includes('清除勾選重選') &&
  !journey.includes('journey-gear-reselect') &&
  !journey.includes('journey-outfit-reselect'));
const beginJourney = block(main, 'const beginJourney', 'const startGame');
check('遊戲起始第一人稱且可切換第三人稱',
  main.includes("cameraView: 'first',") &&
  beginJourney.includes("state.cameraView = 'first'; // 遊戲起始第一人稱") &&
  main.includes("state.cameraView = state.cameraView === 'first' ? 'third' : 'first';"));
check('回客廳與進車庫起始第一人稱',
  (main.match(/state\.cameraView = 'first'; \/\/ (所有場景起始|進車庫拿器材起始)第一人稱/g) || []).length >= 3 &&
  !main.includes("state.cameraView = 'third'; // 回客廳") &&
  !main.includes("state.cameraView = 'third'; // 進車庫"));
check('重選個人裝備回到未確認並回客廳',
  journey.includes('this.outfitConfirmed = false;') && journey.includes("this.returnToLiving('personal')"));
check('重選目的地回客廳且保留個人裝備確認',
  journey.includes("this.returnToLiving('destination')"));
check('重選器材只在車庫重開清單',
  journey.includes("if (this.stage !== 'garage') return;") && journey.includes('this.openGearSelection();'));
check('取消勾選已裝器材會放回貨架',
  journey.includes('const removed = [...this.loaded].filter') && journey.includes('this.restoreLoadedItem(id)'));

if (failures.length) {
  console.error(`\n客廳流程回歸檢查失敗：${failures.join('、')}`);
  process.exit(1);
}
console.log('\n客廳流程順序正確：個人裝備 → 目的地 → 車庫裝露營器材');
