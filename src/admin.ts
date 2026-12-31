/**
 * 管理員選單（Mo 2026-12-25）：主頁右上角淡淡白齒輪，管理員登入後
 * 可用折疊選單直接跳到某個遊戲段（停車場／景點／便利商店…）
 * 開始測試檢驗，不用每次從頭跑一遍；之後慢慢增加管理員可控制的
 * 開關設定與遊戲功能管控。
 *
 * 安全說明（誠實揭露）：這是純前端遊戲的本機管理閘門，帳號與
 * 密碼雜湊存在這台裝置的 localStorage，沒有伺服器驗證；它擋的是
 * 一般玩家誤入，不是真正的帳號安全。預設管理員首次登入後請改密碼。
 * 使用者註冊為預留折疊（尚未開放），等之後接後端再啟用。
 */

export interface AdminJumpOptions {
  /** 跳段時自動帶齊全部露營裝備（營地段可直接搭帳測試）。 */
  loadAllGear: boolean;
  /** 跳段後時段：day 白天／dusk 黃昏／night 夜晚／keep 不變。 */
  timePreset: 'day' | 'dusk' | 'night' | 'keep';
}

export interface AdminMenuCallbacks {
  onJump: (targetId: string, opts: AdminJumpOptions) => void;
}

interface AdminAccount {
  account: string;
  hash: string;
  isDefault?: boolean;
}

const ACCOUNTS_KEY = 'mazylab-admin-accounts-v1';
const SESSION_KEY = 'mazylab-admin-session-v1';
const SETTINGS_KEY = 'mazylab-admin-settings-v1';
const DEFAULT_ACCOUNT = 'imazylab@gmail.com';
// 預設密碼只存雜湊，不寫明文進程式碼。
const DEFAULT_HASH = 'f32d0ec45e90380e068f25f6ce69d7f732e7dc8dba39e75644bfc20bf3680754';

function hashPassword(account: string, password: string): string {
  const str = `mazylab-admin:${account.trim().toLowerCase()}:${password}`;
  const part = (seed: number): string => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  };
  return part(1) + part(2) + part(3) + part(4);
}

const JUMP_GROUPS: { title: string; badge: string; items: { id: string; label: string; hint: string }[] }[] = [
  {
    title: '跳段測試・起始段', badge: '客廳／車庫／公路',
    items: [
      { id: 'living', label: '🏠 客廳沙發', hint: '核心流程起點' },
      { id: 'garage', label: '🧳 車庫裝備', hint: '勾器材裝車段' },
      { id: 'highway', label: '🛣 海岸公路', hint: '車在公路上，駕駛座開始' },
    ],
  },
  {
    title: '跳段測試・便利商店', badge: '全家／7-Eleven／咖啡',
    items: [
      { id: 'familymart', label: '🏪 全家便利商店', hint: '車停店前格，人站店門口' },
      { id: 'seven', label: '🏪 7-Eleven 便利商店', hint: '車停店前格，人站店門口' },
      { id: 'robotcafe', label: '☕ MAZY 機器人咖啡', hint: '車停店前格，人站吧台前' },
    ],
  },
  {
    title: '跳段測試・停車場', badge: '五座智慧停車場',
    items: [
      { id: 'lot-home', label: '🅿 家前停車場', hint: '車停閘門外，測進場／換格／繳費' },
      { id: 'lot-familymart', label: '🅿 全家後方智慧停車場', hint: '車停閘門外' },
      { id: 'lot-seven', label: '🅿 7-Eleven 後方智慧停車場', hint: '車停閘門外' },
      { id: 'lot-beach', label: '🅿 黃金海岸停車場', hint: '車停閘門外' },
      { id: 'lot-summit', label: '🅿 山頂停車場', hint: '車停閘門外（山頂平台）' },
    ],
  },
  {
    title: '跳段測試・景點營地', badge: '海岸／山頂／觀景',
    items: [
      { id: 'beach', label: '🏖 金黃海岸營地', hint: '車停營地停車位，人下車' },
      { id: 'coastal', label: '🌴 濱海露營場', hint: '車停車泊格，人站小廣場' },
      { id: 'coastal-gate', label: '🌴 濱海營地木門外', hint: '公路上駕駛座，測感應開門進場' },
      { id: 'summit', label: '⛰ 山頂營地', hint: '車停山頂單格，人下車' },
      { id: 'overlook', label: '🔭 山頂觀景台', hint: '人站觀景台旁，車停山頂' },
      { id: 'viewpoint', label: '📸 山路觀景點', hint: '車停觀景停車格，人下車' },
    ],
  },
];

const PANEL_CSS = `
#admin-gear{position:fixed;top:max(14px,env(safe-area-inset-top));right:max(14px,env(safe-area-inset-right));z-index:99996;width:44px;height:44px;border-radius:50%;border:1.5px solid rgba(255,255,255,.45);background:rgba(255,255,255,.10);color:rgba(255,255,255,.75);display:flex;align-items:center;justify-content:center;cursor:pointer;touch-action:manipulation;padding:0}
#admin-gear svg{width:24px;height:24px;fill:currentColor}
#admin-gear.in-game{top:auto;right:auto;left:max(10px,env(safe-area-inset-left));bottom:max(150px,env(safe-area-inset-bottom));width:38px;height:38px;opacity:.55}
#admin-gear.in-game svg{width:20px;height:20px}
#admin-overlay{position:fixed;inset:0;z-index:99997;display:none;align-items:center;justify-content:center;background:rgba(10,12,28,.45);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);padding:16px;box-sizing:border-box}
#admin-panel{width:min(430px,94vw);max-height:88vh;overflow-y:auto;background:rgba(24,22,64,.92);border:1.5px solid rgba(255,255,255,.65);border-radius:22px;color:#fff;font-family:system-ui,-apple-system,"PingFang TC","Microsoft JhengHei",sans-serif;padding:20px 18px 16px;box-sizing:border-box;box-shadow:0 18px 50px rgba(0,0,0,.45)}
#admin-panel h2{margin:0 0 4px;font-size:22px}
#admin-panel .admin-sub{color:rgba(255,255,255,.72);font-size:13px;margin-bottom:14px}
.admin-fold{border:1px solid rgba(255,255,255,.35);border-radius:14px;margin-bottom:10px;overflow:hidden;background:rgba(255,255,255,.05)}
.admin-fold-head{width:100%;display:flex;align-items:center;gap:8px;background:transparent;border:0;color:#fff;font:700 16px system-ui,sans-serif;padding:14px 14px;cursor:pointer;text-align:left;touch-action:manipulation}
.admin-fold-head .admin-badge{margin-left:auto;font-size:12px;font-weight:600;color:#ffd9a0;border:1px solid rgba(255,217,160,.55);border-radius:999px;padding:2px 10px;white-space:nowrap}
.admin-fold-head .admin-chev{transition:transform .2s;color:rgba(255,255,255,.8)}
.admin-fold.open .admin-chev{transform:rotate(180deg)}
.admin-fold-body{display:none;padding:2px 12px 12px}
.admin-fold.open .admin-fold-body{display:block}
.admin-jump{display:block;width:100%;text-align:left;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.28);border-radius:12px;color:#fff;font:700 15px system-ui,sans-serif;padding:11px 12px;margin-top:8px;cursor:pointer;touch-action:manipulation}
.admin-jump small{display:block;font-weight:500;font-size:12px;color:rgba(255,255,255,.68);margin-top:2px}
.admin-field{display:block;font-size:13px;color:#ffd9a0;font-weight:700;margin:12px 0 6px}
.admin-input{width:100%;box-sizing:border-box;border-radius:12px;border:1.5px solid rgba(255,255,255,.55);background:rgba(255,255,255,.12);color:#fff;font:600 16px system-ui,sans-serif;padding:12px 14px;outline:none}
.admin-input::placeholder{color:rgba(255,255,255,.55)}
.admin-row{display:flex;gap:10px;margin-top:16px}
.admin-btn{flex:1;min-height:50px;border-radius:999px;border:1.5px solid rgba(255,255,255,.65);background:transparent;color:#fff;font:800 16px system-ui,sans-serif;cursor:pointer;touch-action:manipulation}
.admin-btn.primary{background:#fff;color:#1c1a4a;border-color:#fff}
.admin-btn.small{flex:none;min-height:42px;padding:0 18px;font-size:14px;margin-top:10px}
.admin-msg{min-height:20px;font-size:13px;margin-top:10px;color:#ffb3a7}
.admin-msg.ok{color:#a8f0c8}
.admin-toggle{display:flex;align-items:center;gap:10px;width:100%;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.28);border-radius:12px;color:#fff;font:700 15px system-ui,sans-serif;padding:11px 12px;margin-top:8px;cursor:pointer;text-align:left;touch-action:manipulation;box-sizing:border-box}
.admin-toggle .admin-state{margin-left:auto;border-radius:999px;padding:2px 12px;font-size:13px;background:rgba(255,255,255,.18)}
.admin-toggle.on .admin-state{background:#f4a259;color:#2a1a05}
.admin-seg{display:flex;gap:8px;margin-top:8px}
.admin-seg button{flex:1;min-height:44px;border-radius:12px;border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.08);color:#fff;font:700 14px system-ui,sans-serif;cursor:pointer;touch-action:manipulation}
.admin-seg button.on{background:#f4a259;color:#2a1a05;border-color:#f4a259}
.admin-acct{display:flex;align-items:center;gap:8px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.25);border-radius:12px;padding:10px 12px;margin-top:8px;font-size:14px;word-break:break-all}
.admin-acct button{margin-left:auto;flex:none;border-radius:999px;border:1px solid rgba(255,179,167,.7);background:transparent;color:#ffb3a7;font:700 13px system-ui,sans-serif;padding:6px 12px;cursor:pointer}
.admin-note{font-size:13px;color:rgba(255,255,255,.72);line-height:1.6;margin-top:8px}
`;

export class AdminMenu {
  private gearEl: HTMLButtonElement;
  private overlayEl: HTMLDivElement;
  private panelEl: HTMLDivElement;
  private currentAccount: string | null = null;
  private settings: AdminJumpOptions = { loadAllGear: true, timePreset: 'keep' };

  constructor(private cb: AdminMenuCallbacks) {
    const style = document.createElement('style');
    style.textContent = PANEL_CSS;
    document.head.appendChild(style);

    this.gearEl = document.createElement('button');
    this.gearEl.id = 'admin-gear';
    this.gearEl.type = 'button';
    this.gearEl.setAttribute('aria-label', '管理員選單');
    this.gearEl.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94L14.4 2.81c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/></svg>';
    this.overlayEl = document.createElement('div');
    this.overlayEl.id = 'admin-overlay';
    this.panelEl = document.createElement('div');
    this.panelEl.id = 'admin-panel';
    this.overlayEl.appendChild(this.panelEl);
    document.body.append(this.gearEl, this.overlayEl);

    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) this.settings = { ...this.settings, ...JSON.parse(raw) };
      this.currentAccount = sessionStorage.getItem(SESSION_KEY);
    } catch { /* 儲存不可用就用預設 */ }

    const stop = (e: Event) => e.stopPropagation();
    this.gearEl.addEventListener('pointerdown', stop);
    this.overlayEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.target === this.overlayEl) this.close();
    });
    this.gearEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.open();
    });
  }

  /** 主頁顯示淡淡白齒輪；登入後遊戲中留小齒輪方便連續跳段，未登入遊戲中不顯示。 */
  setScreen(screen: 'title' | 'playing'): void {
    if (screen === 'title') {
      this.gearEl.style.display = 'flex';
      this.gearEl.classList.remove('in-game');
    } else if (this.currentAccount) {
      this.gearEl.style.display = 'flex';
      this.gearEl.classList.add('in-game');
    } else {
      this.gearEl.style.display = 'none';
    }
  }

  isLoggedIn(): boolean { return !!this.currentAccount; }

  private loadAccounts(): AdminAccount[] {
    try {
      const raw = localStorage.getItem(ACCOUNTS_KEY);
      if (raw) {
        const list = JSON.parse(raw) as AdminAccount[];
        if (Array.isArray(list) && list.length) return list;
      }
    } catch { /* 落到預設 */ }
    return [{ account: DEFAULT_ACCOUNT, hash: DEFAULT_HASH, isDefault: true }];
  }

  private saveAccounts(list: AdminAccount[]): void {
    try { localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  }

  private saveSettings(): void {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch { /* ignore */ }
  }

  open(): void {
    this.overlayEl.style.display = 'flex';
    if (this.currentAccount) this.renderMenu();
    else this.renderLogin();
  }

  close(): void {
    this.overlayEl.style.display = 'none';
  }

  private renderLogin(msg = ''): void {
    this.panelEl.innerHTML = `
      <h2>管理者登入</h2>
      <div class="admin-sub">開發與維修測試用，一般玩家請關閉此視窗。</div>
      <label class="admin-field" for="admin-login-account">管理者帳號</label>
      <input id="admin-login-account" class="admin-input" type="email" autocomplete="username" placeholder="管理者帳號">
      <label class="admin-field" for="admin-login-pass">密碼</label>
      <input id="admin-login-pass" class="admin-input" type="password" autocomplete="current-password" placeholder="密碼">
      <div class="admin-msg" id="admin-login-msg">${msg}</div>
      <div class="admin-row">
        <button class="admin-btn" id="admin-login-cancel" type="button">取消</button>
        <button class="admin-btn primary" id="admin-login-submit" type="button">登入</button>
      </div>`;
    const accountEl = this.panelEl.querySelector<HTMLInputElement>('#admin-login-account')!;
    const passEl = this.panelEl.querySelector<HTMLInputElement>('#admin-login-pass')!;
    const msgEl = this.panelEl.querySelector<HTMLDivElement>('#admin-login-msg')!;
    const submit = () => {
      const account = accountEl.value.trim().toLowerCase();
      const found = this.loadAccounts().find((a) => a.account.toLowerCase() === account);
      if (!found || found.hash !== hashPassword(account, passEl.value)) {
        msgEl.textContent = '帳號或密碼不正確，請再試一次。';
        return;
      }
      this.currentAccount = found.account;
      try { sessionStorage.setItem(SESSION_KEY, found.account); } catch { /* ignore */ }
      this.renderMenu();
    };
    this.panelEl.querySelector('#admin-login-cancel')?.addEventListener('click', () => this.close());
    this.panelEl.querySelector('#admin-login-submit')?.addEventListener('click', submit);
    passEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    accountEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') passEl.focus(); });
  }

  private fold(title: string, badge: string, bodyHtml: string, open = false): string {
    return `<div class="admin-fold${open ? ' open' : ''}">
      <button class="admin-fold-head" type="button">${title}<span class="admin-badge">${badge}</span><span class="admin-chev">▾</span></button>
      <div class="admin-fold-body">${bodyHtml}</div>
    </div>`;
  }

  private renderMenu(): void {
    const jumpFolds = JUMP_GROUPS.map((g, gi) => this.fold(
      g.title, g.badge,
      g.items.map((it) => `<button class="admin-jump" type="button" data-jump="${it.id}">${it.label}<small>${it.hint}</small></button>`).join(''),
      gi === 0,
    )).join('');

    const timeSeg = (['keep', 'day', 'dusk', 'night'] as const).map((t) => {
      const label = { keep: '不變', day: '白天', dusk: '黃昏', night: '夜晚' }[t];
      return `<button type="button" data-time="${t}" class="${this.settings.timePreset === t ? 'on' : ''}">${label}</button>`;
    }).join('');

    const systemFold = this.fold('系統開關設定', '跳段選項', `
      <button class="admin-toggle${this.settings.loadAllGear ? ' on' : ''}" id="admin-toggle-gear" type="button">
        跳段自動帶齊裝備<span class="admin-state">${this.settings.loadAllGear ? '開' : '關'}</span>
      </button>
      <div class="admin-note">開：跳到營地／商店／停車場時露營器材全部已裝上車，可直接測搭帳與底部裝備清單。</div>
      <label class="admin-field">跳段後時段</label>
      <div class="admin-seg">${timeSeg}</div>
      <div class="admin-note">之後管理員可控制的項目會慢慢加在這裡（功能開關、管制設定）。</div>
    `);

    const registerFold = this.fold('使用者註冊（預留）', '尚未開放', `
      <div class="admin-note">預留給以後一般使用者簡單註冊帳號（例如保存旅程進度、相簿）。目前尚未開放，不需要註冊也能完整遊玩；等接上後端帳號系統再由管理員在這裡開啟。</div>
      <button class="admin-toggle" type="button" disabled style="opacity:.55;cursor:not-allowed">
        開放使用者註冊<span class="admin-state">尚未開放</span>
      </button>
    `);

    const accounts = this.loadAccounts();
    const accountRows = accounts.map((a) => `
      <div class="admin-acct"><span>${a.account}${a.isDefault ? '（預設管理員）' : ''}${a.account === this.currentAccount ? '・目前登入' : ''}</span>
      ${a.account !== this.currentAccount && accounts.length > 1 ? `<button type="button" data-del-acct="${a.account}">刪除</button>` : ''}</div>`).join('');

    const accountFold = this.fold('管理者帳密', '可修改', `
      ${accountRows}
      <label class="admin-field" for="admin-cur-pass">目前密碼（改密碼時填）</label>
      <input id="admin-cur-pass" class="admin-input" type="password" autocomplete="current-password" placeholder="目前密碼">
      <label class="admin-field" for="admin-new-pass">新密碼（至少 6 碼）</label>
      <input id="admin-new-pass" class="admin-input" type="password" autocomplete="new-password" placeholder="新密碼">
      <button class="admin-btn small" id="admin-change-pass" type="button">更改我的密碼</button>
      <label class="admin-field" for="admin-add-account">增加管理員帳號</label>
      <input id="admin-add-account" class="admin-input" type="email" autocomplete="off" placeholder="新管理員帳號（Email）">
      <label class="admin-field" for="admin-add-pass">新管理員密碼（至少 6 碼）</label>
      <input id="admin-add-pass" class="admin-input" type="password" autocomplete="new-password" placeholder="新管理員密碼">
      <button class="admin-btn small" id="admin-add-submit" type="button">增加管理員</button>
      <div class="admin-msg" id="admin-acct-msg"></div>
      <div class="admin-note">帳密只存在這台裝置的瀏覽器裡；換裝置要用預設帳號重新登入後再設定。</div>
    `);

    this.panelEl.innerHTML = `
      <h2>管理選單</h2>
      <div class="admin-sub">點分類標題展開／收合・目前登入：${this.currentAccount}</div>
      ${jumpFolds}
      ${systemFold}
      ${registerFold}
      ${accountFold}
      <div class="admin-row">
        <button class="admin-btn" id="admin-logout" type="button">登出</button>
        <button class="admin-btn primary" id="admin-close" type="button">關閉</button>
      </div>`;

    this.panelEl.querySelectorAll<HTMLButtonElement>('.admin-fold-head').forEach((head) => {
      head.addEventListener('click', () => head.parentElement?.classList.toggle('open'));
    });
    this.panelEl.querySelectorAll<HTMLButtonElement>('[data-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.close();
        this.cb.onJump(btn.dataset.jump!, { ...this.settings });
      });
    });
    this.panelEl.querySelector('#admin-toggle-gear')?.addEventListener('click', () => {
      this.settings.loadAllGear = !this.settings.loadAllGear;
      this.saveSettings();
      this.renderMenu();
      this.reopenFold('系統開關設定');
    });
    this.panelEl.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.settings.timePreset = btn.dataset.time as AdminJumpOptions['timePreset'];
        this.saveSettings();
        this.renderMenu();
        this.reopenFold('系統開關設定');
      });
    });
    const acctMsg = (text: string, ok = false) => {
      const el = this.panelEl.querySelector<HTMLDivElement>('#admin-acct-msg');
      if (el) { el.textContent = text; el.classList.toggle('ok', ok); }
    };
    this.panelEl.querySelector('#admin-change-pass')?.addEventListener('click', () => {
      const cur = this.panelEl.querySelector<HTMLInputElement>('#admin-cur-pass')!.value;
      const next = this.panelEl.querySelector<HTMLInputElement>('#admin-new-pass')!.value;
      const list = this.loadAccounts();
      const me = list.find((a) => a.account === this.currentAccount);
      if (!me || me.hash !== hashPassword(me.account, cur)) { acctMsg('目前密碼不正確。'); return; }
      if (next.length < 6) { acctMsg('新密碼至少 6 碼。'); return; }
      me.hash = hashPassword(me.account, next);
      this.saveAccounts(list);
      acctMsg('密碼已更改，下次登入請用新密碼。', true);
    });
    this.panelEl.querySelector('#admin-add-submit')?.addEventListener('click', () => {
      const account = this.panelEl.querySelector<HTMLInputElement>('#admin-add-account')!.value.trim().toLowerCase();
      const pass = this.panelEl.querySelector<HTMLInputElement>('#admin-add-pass')!.value;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account)) { acctMsg('請輸入正確格式的管理員帳號（Email）。'); return; }
      if (pass.length < 6) { acctMsg('新管理員密碼至少 6 碼。'); return; }
      const list = this.loadAccounts();
      if (list.some((a) => a.account.toLowerCase() === account)) { acctMsg('這個帳號已經是管理員了。'); return; }
      list.push({ account, hash: hashPassword(account, pass) });
      this.saveAccounts(list);
      this.renderMenu();
      this.reopenFold('管理者帳密');
      acctMsg(`已增加管理員 ${account}。`, true);
    });
    this.panelEl.querySelectorAll<HTMLButtonElement>('[data-del-acct]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const list = this.loadAccounts().filter((a) => a.account !== btn.dataset.delAcct);
        this.saveAccounts(list);
        this.renderMenu();
        this.reopenFold('管理者帳密');
      });
    });
    this.panelEl.querySelector('#admin-logout')?.addEventListener('click', () => {
      this.currentAccount = null;
      try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
      this.renderLogin('已登出。');
    });
    this.panelEl.querySelector('#admin-close')?.addEventListener('click', () => this.close());
  }

  private reopenFold(title: string): void {
    this.panelEl.querySelectorAll<HTMLButtonElement>('.admin-fold-head').forEach((head) => {
      if (head.textContent?.includes(title)) head.parentElement?.classList.add('open');
    });
  }
}
