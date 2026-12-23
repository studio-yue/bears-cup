/* ベアーズカップ 申し込みサイト（index.html から読み込む）
   見た目・文言・動きはモック（最初のコミットの index.html）に合わせている。
   データはGASのAPI（config.js の GAS_URL）から取得・送信する。
   重複チェック・定員判定・本人確認・日付の判定はGAS側で行い、ここでの判定は入力補助と表示だけ */
(() => {
  'use strict';
  const CONFIG = window.BEARS_CONFIG || {};

  /* ── 種目の表示用の情報（名前・選手欄のラベルはAPIから。ここは説明と入力例だけ） ── */
  const EVENT_UI = {
    wd:  { rule: '女性同士のペア', ph: [['卓球', '花子'], ['卓球', '恵子']] },
    mix: { rule: '男女のペア',     ph: [['卓球', '太郎'], ['卓球', '花子']] },
  };

  /* 大会の一覧（APIの大会一覧を、画面で使う形にしたもの） */
  let TOURNAMENTS = [];
  /* 共通情報（設定タブ）。読み込むまではモックと同じ値 */
  let COMMON = {
    venue: '東京武道館', open: '9:00', reception: '9:30', feeYen: '2400',
  };

  const RANKS = ['A', 'B', 'C', 'D'];
  const SAVE_KEYS = ['team', 'p1s', 'p1g', 'p2s', 'p2g', 'rank', 'tel'];
  const NAME_KEYS = ['p1s', 'p1g', 'p2s', 'p2g'];
  const joinName = (s, g) => [s, g].map(x => String(x || '').trim()).filter(Boolean).join(' ');

  /* テスト用の仮ログイン（?dev=1 / ?dev=2）。GASの DEV_MODE が true のときだけ通る。本番のGASでは拒否される */
  const DEV_USER = (() => {
    const q = new URLSearchParams(location.search).get('dev');
    if (q === '1' || q === '2') sessionStorage.setItem('bearsDevUser', `dev-user-${q}`);
    if (q === '0') sessionStorage.removeItem('bearsDevUser');
    return sessionStorage.getItem('bearsDevUser') || '';
  })();
  /* 変更用URL（?edit=トークン）から開いたとき */
  const EDIT_TOKEN = new URLSearchParams(location.search).get('edit') || '';

  /* 画面の状態 */
  const state = {
    linked: false,
    lineName: '',
    saved: {},       // 種目key → 保存した申込内容（team, p1s, p1g, p2s, p2g, rank, tel）。GASの「保存内容」タブ
    apps: {},        // 大会ID → このLINEからの申し込み（複数チーム可）
    formOpen: {},    // 大会ID → 「別のチームを申し込む」を開いているか
    editing: null,   // 変更中の申し込み { tid, idx }
    token: EDIT_TOKEN,   // 変更用URLのトークン（あるときは、その1件だけを変更・取り消しできる）
    tokenEntry: null,    // 変更用URLの申し込み
    loaded: false,       // 大会一覧を読み込んだか
    loadError: false,
    friend: null,        // 公式アカウントの友だちか（LIFFで確かめる。分からなければ null）
  };

  /* ── helpers ── */
  const $ = (s, el = document) => el.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fullTitle = () => 'ベアーズカップ ダブルス大会';   // 大会名は毎回同じ。大会は日付で区別する
  const dateDot = t => `${t.y}.${t.md}`;
  /* 残り枠：GASは残りが基準以下のときだけ数（left）を返す。多いときは「受付中」だけ */
  const leftOf = ev => (ev.state === 'full' ? 0 : ev.left);
  const isFew = ev => ev.state === 'few';
  const isFull = ev => ev.state === 'full';
  const dateJa = t => t.dateJa;
  const mineOf = t => (state.token ? (state.tokenEntry && state.tokenEntry.tid === t.id ? [state.tokenEntry] : []) : state.apps[t.id] || []);
  /* 受付の状態はGASが日本時間で判定した値（端末の時計がずれていても関係ない） */
  const isClosed = t => t.status === 'closed';
  /* 締切間近：申込締切まで3日以内（当日を含む）。日付はGASが返す「今日」（日本時間）で数える */
  const SOON_DAYS = 3;
  let TODAY = '';
  const daysToDeadline = t => (TODAY && t.deadlineDate ? Math.round((Date.parse(t.deadlineDate) - Date.parse(TODAY)) / 864e5) : Infinity);
  const isSoon = t => !isClosed(t) && daysToDeadline(t) >= 0 && daysToDeadline(t) <= SOON_DAYS;
  const visibleTournaments = () => TOURNAMENTS;
  const fee = () => Number(String(COMMON.feeYen || '').replace(/\D/g, '')) || 2400;
  /* 名前・チーム名の照合用：全角半角・スペース・大文字小文字の違いを吸収 */
  const norm = s => String(s || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const clean = s => String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const telDigits = s => String(s || '').normalize('NFKC').replace(/\D/g, '');

  /* APIの大会 → 画面で使う形 */
  function toTournament(a) {
    const [y, m, d] = a.id.split('-');
    return {
      id: a.id, y: Number(y), md: `${m}.${d}`, wd: a.wd,
      dateJa: a.dateJa,
      deadline: a.deadlineJa, deadlineDate: a.deadline,
      status: a.status,
      venueOverride: a.venue || '',   // 会場がいつもと違う回だけ入っている
      feeFromJa: a.feeFromJa,   // この日からの取り消しはキャンセル料がかかる（開催日を含めて7日以内）
      feeNow: !!a.feeNow,
      events: a.events.map(ev => Object.assign({}, ev, EVENT_UI[ev.key] || { rule: '', ph: [['', ''], ['', '']] })),
    };
  }
  /* APIの申し込み → 画面で使う形 */
  function toApp(e) {
    return {
      id: e.id, tid: e.tid, event: e.event, eventName: e.eventName,
      team: e.team, p1s: e.p1s, p1g: e.p1g, p2s: e.p2s, p2g: e.p2g,
      p1: joinName(e.p1s, e.p1g), p2: joinName(e.p2s, e.p2g), rank: e.rank, tel: e.tel,
      waitlist: e.status === 'waiting', waitNo: e.waitNo, changed: e.changed,
    };
  }
  const venueOf = t => t.venueOverride || COMMON.venue || '';

  /* ─────────────────────────────
     API（GASのウェブアプリ）
     CORSの事前リクエストを避けるため Content-Type: text/plain でJSONを送る（仕様書 6.3）
  ───────────────────────────── */
  async function api(action, body = {}) {
    const res = await fetch(CONFIG.GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action }, body)),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  /* 本人確認に使う値：LINEのIDトークン（段階4でつなぐ）／テスト用の仮ユーザー */
  let idToken = '';
  const creds = () => (DEV_USER ? { devUser: DEV_USER } : idToken ? { idToken } : {});

  const NET_ERROR = '通信できませんでした。電波のよい所で、もう一度お試しください。';
  function showError(message, title = 'うまくいきませんでした') {
    openDialog({ title, items: [], desc: message || NET_ERROR, ok: '閉じる' });
  }

  /* 大会一覧と、ログイン中なら自分の申し込み・保存内容を読み込み直す */
  async function loadData() {
    const [list, me, byToken] = await Promise.all([
      api('tournaments'),
      state.linked ? api('me', creds()) : null,
      state.token ? api('entryByToken', { editToken: state.token }) : null,
    ]);
    applySnapshot({ tournaments: list, me, byToken });
  }

  /* 大会一覧・自分の申し込み・変更用URLの申し込みを画面の状態に入れる
     （送信の返事に同封された最新の状態にも使う） */
  function applySnapshot({ tournaments: list, me, byToken }) {
    if (!list || list.result !== 'ok') throw new Error((list && list.message) || 'tournaments');
    TOURNAMENTS = list.tournaments.map(toTournament);
    TODAY = list.today || '';
    COMMON = Object.assign({}, COMMON, list.common || {});
    state.loaded = true;
    state.loadError = false;
    if (me) {
      if (me.result === 'ok') applyMe(me);
      else if (me.result === 'auth') { state.linked = false; state.apps = {}; }
    }
    if (byToken) applyToken(byToken);
  }

  function applyMe(me) {
    state.lineName = me.user.name || '';
    state.saved = me.saved || {};
    state.apps = {};
    Object.keys(me.entries || {}).forEach(tid => { state.apps[tid] = me.entries[tid].map(toApp); });
  }

  /* 変更用URL：その申し込みと大会を受け取る。取り消し済み・URLが無効なら案内を出して、ふつうの画面に戻す */
  let tokenNotice = '';
  function applyToken(r) {
    if (r.result === 'ok') {
      state.tokenEntry = toApp(r.entry);
      if (!TOURNAMENTS.some(t => t.id === r.tournament.id)) TOURNAMENTS.push(toTournament(r.tournament));
      return;
    }
    state.tokenEntry = null;
    tokenNotice = r.message || 'この変更用URLは使えません。';
  }

  /* ── LINEログイン（LIFF） ──
     LINEアプリの中（リッチメニューなど）で開いたときは、開いた時点でログイン済みになる。
     外のブラウザでは「LINEでログイン」で liff.login() に進み、ログインして戻ってくる */
  let liffReady = false;
  async function initLiff() {
    if (DEV_USER || !CONFIG.LIFF_ID || !window.liff) return;
    try {
      await liff.init({ liffId: CONFIG.LIFF_ID });
      liffReady = true;
      if (!liff.isLoggedIn()) return;
      idToken = liff.getIDToken() || '';
      if (idToken) state.linked = true;
      await checkFriend();
    } catch (e) {
      console.error('LIFFの初期化に失敗', e);
    }
  }

  /* 公式アカウントの友だちか。友だちでなくても申し込みは止めない（確認メッセージが届かないだけ） */
  async function checkFriend() {
    if (!liffReady || !liff.isLoggedIn()) return;
    try {
      const f = await liff.getFriendship();
      state.friend = !!f.friendFlag;
    } catch (e) {
      state.friend = null;
    }
  }

  function friendNoticeHTML() {
    if (!state.linked || state.friend !== false || !CONFIG.FRIEND_URL) return '';
    return `
      <div class="friend-note">
        <p>申し込みの確認をLINEでお送りするため、公式アカウントを友だち追加してください。</p>
        <a class="btn btn--line btn--sm" href="${esc(CONFIG.FRIEND_URL)}" target="_blank" rel="noopener">友だち追加</a>
      </div>`;
  }

  /* ログイン：LINE（LIFF）、またはテスト用の仮ユーザー */
  async function login() {
    if (!DEV_USER) {
      if (!liffReady) {
        showError('LINEのログインを準備できませんでした。電波のよい所で、ページを再読み込みしてください。', 'LINEでログイン');
        return;
      }
      // LINEアプリの中では、開き直すとログインし直せる
      if (liff.isInClient()) { location.reload(); return; }
      // ログインの有効期限が切れたときは、一度ログアウトしてからログインし直す
      if (liff.isLoggedIn()) liff.logout();
      liff.login({ redirectUri: location.href });
      return;
    }
    try {
      const me = await api('me', creds());
      if (me.result !== 'ok') return showError(me.message);
      state.linked = true;
      applyMe(me);
      renderLine();
      renderCards();
      if (currentId) refreshSheet();
    } catch (e) {
      showError(NET_ERROR);
    }
  }

  /* 送信中はボタンを押せないようにする */
  function setBusy(btn, busy, label) {
    if (!btn) return;
    if (busy) {
      btn.dataset.label = btn.textContent;
      btn.textContent = label || '送信中…';
      btn.disabled = true;
    } else {
      btn.textContent = btn.dataset.label || btn.textContent;
      btn.disabled = false;
    }
  }

  const ICON_CHECK = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

  function chipOf(t) {
    if (isClosed(t)) return '<span class="chip chip--closed">受付終了</span>';
    const n = mineOf(t).length;
    if (n) return `<span class="chip chip--done">${ICON_CHECK}申込済み${n > 1 ? ` ${n}組` : ''}</span>`;
    if (t.events.every(isFull)) return '<span class="chip chip--wait">キャンセル待ち受付中</span>';
    if (isSoon(t)) return '<span class="chip chip--soon">締切間近</span>';
    return '<span class="chip chip--open">受付中</span>';
  }

  /* ── HERO：次回大会 ── */
  function renderHeroNext() {
    if (!state.loaded) { $('#heroNext').textContent = ''; return; }
    const t = visibleTournaments()[0];
    $('#heroNext').textContent = t ? `${t.md} ${t.wd}　${fullTitle(t)}` : '次回の大会は準備中です';
  }

  /* ── LINE連携カード ── */
  function renderLine() {
    const el = $('#lineCard');
    if (!state.linked) {
      el.innerHTML = `
        <div class="line-card">
          <div>
            <p class="line-ttl">LINEでログインして申し込み</p>
            <p class="line-desc">申し込み確認と変更用URLを、LINEで個人宛にお送りします。ログイン後、各大会から申し込みできます。ご家族やお友達のチームもまとめて申し込めます。</p>
          </div>
          <button type="button" class="btn btn--line" data-action="link">LINEでログイン</button>
        </div>`;
    } else {
      el.innerHTML = `
        <div class="line-card">
          <div>
            <p class="line-status"><span class="ok">${ICON_CHECK}</span>LINEでログイン中</p>
            <p class="line-name">${esc(state.lineName)} さん</p>
            <p class="line-desc">申し込みたい大会のカードを開いて、お申し込みください。ご家族やお友達のチームも、何チームでも申し込めます。</p>
            ${friendNoticeHTML()}
          </div>
        </div>`;
    }
  }

  /* ── 大会カード ── */
  function renderCards() {
    if (state.loadError) {
      $('#cardList').innerHTML = '<p class="t-empty">大会の情報を読み込めませんでした。電波のよい所で、ページを再読み込みしてください。</p>';
      return;
    }
    if (!state.loaded) {
      $('#cardList').innerHTML = '<p class="t-empty">大会の情報を読み込んでいます…</p>';
      return;
    }
    const list = visibleTournaments();
    if (!list.length) {
      $('#cardList').innerHTML = '<p class="t-empty">現在、受付中の大会はありません。次回の大会は公式LINEでお知らせします。</p>';
      return;
    }
    $('#cardList').innerHTML = list.map(t => {
      const mine = mineOf(t);
      const closed = isClosed(t);
      // 受付終了後：申し込んだ人だけ開ける（取り消しのため）。ログイン前は申込済みか分からないので開けるようにしておく
      const disabled = closed && state.linked && !mine.length;
      const caps = t.events.map(ev => {
        const left = leftOf(ev);
        // 定員（cap）は残りが少ないときだけGASから届く
        const pct = isFull(ev) ? 100 : ev.cap ? Math.min(Math.round((ev.cap - left) / ev.cap * 100), 100) : 0;
        // 残り10組を超えているあいだは「受付中」だけ。バーも出さない
        const status = left === 0 ? '<span class="cap-left is-full">満員・キャンセル待ち</span>'
          : isFew(ev) ? `<span class="cap-left is-few">残り<b>${left}</b>組</span>`
          : '<span class="cap-left">受付中</span>';
        return `
          <div class="cap">
            <div class="cap-row">
              <span class="cap-name">${ev.name}</span>
              ${status}
            </div>
            ${left === 0 || isFew(ev) ? `<div class="cap-bar${left > 0 ? '' : ' is-full'}"><span style="width:${pct}%"></span></div>` : ''}
          </div>`;
      }).join('');

      const label = closed
          ? (!state.linked ? '申込内容の確認' : mine.length ? '申込内容の確認・取り消し' : '受付終了')
        : mine.length && state.linked ? '申込内容の確認・追加'
        : t.events.every(isFull) ? 'キャンセル待ちで申し込む'
        : '申し込む';
      const mineHTML = mine.length
        ? `<ul class="t-mine">${mine.map(a => `<li>${esc(a.team)}（${a.eventName}${a.waitlist ? `・キャンセル待ち${a.waitNo}番目` : ''}）</li>`).join('')}</ul>`
        : '';

      return `
        <article class="t-card${closed ? ' is-closed' : ''}${disabled ? ' is-disabled' : ''}" data-id="${t.id}"${disabled ? ' aria-disabled="true"' : ''}>
          <div class="t-top">
            <div>
              <span class="t-md">${t.md}</span>
              <span class="t-yw">${t.y} · ${t.wd}</span>
            </div>
            ${chipOf(t)}
          </div>
          <div>
            <h3 class="t-title">${fullTitle(t)}</h3>
            <p class="t-meta">${esc(COMMON.open)}開場　${esc(venueOf(t))}</p>
          </div>
          ${mineHTML}
          ${closed ? '' : `<div class="caps">${caps}</div>`}
          <button type="button" class="btn btn--outline btn--block t-btn"${disabled ? ' disabled' : ''}>${label}</button>
        </article>`;
    }).join('');
  }

  /* ── シート ── */
  const sheet = $('#sheet');
  const overlay = $('#sheetOverlay');
  const sheetScroll = $('#sheetScroll');
  const closeBtn = $('#sheetClose');
  let currentId = null;
  let lastFocus = null;

  function summaryHTML(a, i, closed = false) {
    return `
      <dl class="sum">
        <div><dt>チーム</dt><dd>${esc(a.team)}</dd></div>
        <div><dt>種目</dt><dd>${a.eventName}${a.waitlist ? `<span class="tag-wait">キャンセル待ち ${a.waitNo}番目</span>` : ''}</dd></div>
        <div><dt>選手</dt><dd>${esc(a.p1)}<br>${esc(a.p2)}</dd></div>
        <div><dt>ランク</dt><dd>${a.rank}</dd></div>
        <div><dt>電話番号</dt><dd>${esc(a.tel)}</dd></div>
      </dl>
      ${a.waitlist ? `<p class="wait-note">現在、キャンセル待ちの${a.waitNo}番目です。取り消しが出て繰り上がった場合は、運営からご連絡します。</p>` : ''}
      <div class="done-actions">
        ${closed
          ? `<button type="button" class="btn btn--outline btn--sm btn--block" data-action="cancel-entry" data-idx="${i}">申し込みを取り消す</button>`
          : `<p class="done-note">この日程への申し込みは完了しています</p>
        <button type="button" class="btn btn--outline btn--sm btn--block" data-action="edit" data-idx="${i}">申込内容を変更する</button>`}
      </div>`;
  }

  function doneListHTML(t) {
    const mine = mineOf(t);
    if (!mine.length) return '';
    const editing = state.editing && state.editing.tid === t.id ? state.editing.idx : -1;
    return `
      <div class="entry-done">
        <h3 class="form-ttl">申込済み（${mine.length}組）</h3>
        <ul class="entry-list">
          ${mine.map((a, i) => `
            <li class="entry-item${i === editing ? ' is-editing' : ''}" data-idx="${i}">
              ${i === editing ? formHTML(t, { mode: 'edit', idx: i, app: a }) : summaryHTML(a, i)}
            </li>`).join('')}
        </ul>
      </div>`;
  }

  /* 新規・変更で共通のフォーム。変更のときは app の内容を初期値に入れる */
  function formHTML(t, { mode = 'new', idx = -1, app = null } = {}) {
    const isEdit = mode === 'edit';
    const v = app || {};
    const opts = t.events.map(ev => {
      const left = leftOf(ev);
      // 変更時、元の種目はそのまま（自分の枠があるので満員表示にしない）
      const own = isEdit && v.event === ev.key;
      return `
        <label class="ev-opt">
          <input type="radio" name="event" value="${ev.key}"${own ? ' checked' : ''}>
          <span class="ev-box">
            <span class="ev-name">${ev.name}<span class="ev-rule">${ev.rule}</span></span>
            ${own ? `<span class="ev-sub">申込中の種目</span>`
              : left === 0 ? `<span class="ev-sub is-full">満員・キャンセル待ちで受付</span>`
              : isFew(ev) ? `<span class="ev-sub">残り${left}組</span>`
              : ''}
          </span>
        </label>`;
    }).join('');

    // ランクは1つ、または隣り合う2つ（例：AB）。選べないものはグレーにする（bindForm の rankState）
    const ranks = RANKS.map(r => `
      <label class="rank-opt">
        <input type="checkbox" name="rank" value="${r}"${String(v.rank || '').includes(r) ? ' checked' : ''}>
        <span class="rank-box">${r}</span>
      </label>`).join('');

    const head = isEdit
      ? `<h3 class="form-ttl">申込内容の変更</h3>`
      : `${mineOf(t).length ? '<h3 class="form-ttl">別のチームを申し込む</h3>' : ''}
         <p class="form-lead">出場するペアの情報を入力してください。ペアのどちらか1名（代表者）のお申し込みで大丈夫です。</p>`;

    const actions = isEdit
      ? `<div class="form-actions">
           <button type="submit" class="btn btn--grad btn--block" id="submitBtn">変更を保存する</button>
           <button type="button" class="btn btn--outline btn--block" data-action="cancel-edit">変更をやめる</button>
         </div>
         <p class="form-note">変更後の内容を、お使いのLINEにお送りします。</p>
         <div class="cancel-entry">
           <button type="button" class="text-btn text-btn--sub" data-action="cancel-entry">申し込みを取り消す</button>
         </div>`
      : `<button type="submit" class="btn btn--grad btn--block" id="submitBtn">この内容で申し込む</button>
         <p class="form-note">送信後、お使いのLINEに申し込み確認と変更用URLが届きます。</p>`;

    return `
      <form class="entry-form" id="entryForm" data-mode="${mode}" data-idx="${idx}" novalidate>
        <div class="form-head">${head}</div>
        <fieldset class="field ev-field" data-key="event">
          <legend>出場種目<span class="req">*</span></legend>
          <p class="ev-hint">1チームにつき1種目です。同じ方が両方の種目に出場することはできません</p>
          <div class="ev-opts">${opts}</div>
        </fieldset>
        <div class="autofill" id="autofill" hidden>
          <p>保存した申込内容を入力しました。変更もできます。</p>
          <button type="button" class="text-btn" id="autofillClear">入力をクリア</button>
        </div>
        <div class="field" data-key="team">
          <label for="f-team">チーム名<span class="req">*</span></label>
          <input class="input" id="f-team" name="team" type="text" placeholder="チーム卓球" value="${esc(v.team || '')}" data-save>
        </div>
        ${['p1', 'p2'].map((k, i) => `
        <div class="field" data-key="${k}">
          <label for="f-${k}s" id="l-${k}">選手${i + 1}<span class="req">*</span></label>
          <div class="name-row">
            <input class="input" id="f-${k}s" name="${k}s" type="text" placeholder="姓" aria-label="姓" value="${esc(v[k + 's'] || '')}" data-save>
            <input class="input" id="f-${k}g" name="${k}g" type="text" placeholder="名" aria-label="名" value="${esc(v[k + 'g'] || '')}" data-save>
          </div>
        </div>`).join('')}
        <fieldset class="field rank-field" data-key="rank">
          <legend>ランク<span class="req">*</span></legend>
          <p class="ev-hint">A：上級者 〜 D：初心者（目安）の自己申告です。あいだの場合は、隣り合う2つを選べます（例：AとB）。これまでの成績などから、運営がランクを調整して対戦を組む場合があります</p>
          <div class="rank-opts">${ranks}</div>
        </fieldset>
        <div class="field" data-key="tel">
          <label for="f-tel">代表者の電話番号<span class="req">*</span></label>
          <input class="input" id="f-tel" name="tel" type="tel" inputmode="tel" autocomplete="tel" placeholder="09012345678" value="${esc(v.tel || '')}" data-save>
          <p class="field-hint">当日の緊急連絡用です。ペアのどちらか1名分で大丈夫です</p>
        </div>
        ${isEdit ? '' : `
        <div class="agree">
          <div class="field agree-field" data-key="agreeFee">
            <label class="agree-item">
              <input type="checkbox" name="agreeFee">
              <span class="check-box" aria-hidden="true"></span>
              <span class="agree-text">
                <span class="agree-main">参加費は1チームにつき${fee().toLocaleString()}円です。</span>
                <span class="agree-sub">当日会場でお支払いください。開催日の6日前から当日まで（開催日を含めて7日以内）のキャンセルは、参加費の100%のキャンセル料がかかります。</span>
              </span>
            </label>
          </div>
          <div class="field agree-field" data-key="agreePrivacy">
            <label class="agree-item">
              <input type="checkbox" name="agreePrivacy">
              <span class="check-box" aria-hidden="true"></span>
              <span class="agree-text">
                <span class="agree-main"><a href="#" data-action="privacy">個人情報の取り扱い</a>に同意します。</span>
              </span>
            </label>
          </div>
        </div>`}
        <p class="form-error" role="alert" hidden></p>
        ${actions}
      </form>`;
  }

  function newEntryHTML(t) {
    // 変更用URLから開いたときは、その1件の変更・取り消しだけ（新しい申し込みはLINEでログインして行う）
    if (state.token) return '';
    // 変更中は新規フォームを出さない（フォームは1つずつ）
    if (state.editing && state.editing.tid === t.id) return '';
    // 申込済みがある場合は、まず「別のチームを申し込む」ボタンだけ出す
    if (mineOf(t).length && !state.formOpen[t.id]) {
      return `
        <div class="add-entry">
          <button type="button" class="btn btn--outline btn--block" data-action="add-entry">＋ 別のチームを申し込む</button>
          <p class="form-note">ご家族やお友達のチームも、続けて申し込めます。</p>
        </div>`;
    }
    return formHTML(t);
  }

  /* 受付終了後のシート：変更・新規はできない。取り消しだけ開催日当日までできる */
  function closedHTML(t) {
    if (!state.linked && !mineOf(t).length) {
      return `
        <div class="entry-lock">
          <div class="entry-lock-text">
            <p class="entry-lock-ttl">受付は終了しました</p>
            <p class="entry-lock-desc">申し込み済みの方は、LINEでログインすると申込内容の確認と取り消しができます。</p>
          </div>
          <button type="button" class="btn btn--line btn--block" data-action="link">LINEでログイン</button>
        </div>`;
    }
    const mine = mineOf(t);
    if (!mine.length) {
      return `
        <div class="entry-lock">
          <div class="entry-lock-text">
            <p class="entry-lock-ttl">受付は終了しました</p>
            <p class="entry-lock-desc">この大会の申し込みは締め切りました。次回の大会をお待ちください。</p>
          </div>
        </div>`;
    }
    return `
      <div class="entry-done">
        <h3 class="form-ttl">申込済み（${mine.length}組）</h3>
        <p class="closed-note">受付終了のため、申込内容の変更はできません。取り消しは開催日当日までできます。</p>
        <ul class="entry-list">
          ${mine.map((a, i) => `<li class="entry-item" data-idx="${i}">${summaryHTML(a, i, true)}</li>`).join('')}
        </ul>
      </div>`;
  }

  function entryHTML(t) {
    if (isClosed(t)) return closedHTML(t);
    if (!state.linked && !mineOf(t).length) {
      return `
        <div class="entry-lock">
          <div class="entry-lock-text">
            <p class="entry-lock-ttl">申し込みにはLINEでのログインが必要です</p>
            <p class="entry-lock-desc">申し込み確認と変更用URLをLINEでお送りするため、はじめにログインをお願いします。</p>
          </div>
          <button type="button" class="btn btn--line btn--block" data-action="link">LINEでログイン</button>
        </div>`;
    }
    return (state.token ? '' : friendNoticeHTML()) + doneListHTML(t) + newEntryHTML(t);
  }

  /* シートを開いたときに全体を描画 */
  function renderSheet() {
    const t = TOURNAMENTS.find(x => x.id === currentId);
    if (!t) return;
    sheetScroll.innerHTML = `
      <div class="sh-head">
        <p class="sh-date">${dateDot(t)}<span>${t.wd}</span></p>
        <h2 class="sh-title" id="sheetTitle">${fullTitle(t)}</h2>
        <p class="sh-deadline">${isClosed(t) ? `受付終了・申込締切：${t.deadline}` : `申込締切：${t.deadline}`}</p>
        ${t.venueOverride ? `<p class="sh-deadline">会場：${esc(t.venueOverride)}</p>` : ''}
      </div>
      <div class="sh-body">
        <div id="entryArea" class="entry-area">${entryHTML(t)}</div>
        <p class="sh-more">会場・参加費・試合形式などは<a href="#about" data-action="to-about">ベアーズカップについて</a>をご覧ください</p>
      </div>`;
    bindForm(t);
  }

  /* 申し込み・変更のあとは、変わる部分だけ差し替える。
     中身が短くなったときにスクロール位置が範囲外に残ると、iOSで白く表示されることがあるため、先に位置を範囲内に戻す */
  function refreshSheet() {
    const t = TOURNAMENTS.find(x => x.id === currentId);
    if (!t) return;
    $('#entryArea', sheet).innerHTML = entryHTML(t);
    clampScroll();
    bindForm(t);
  }

  function clampScroll() {
    const max = Math.max(sheetScroll.scrollHeight - sheetScroll.clientHeight, 0);
    sheetScroll.scrollTop = Math.min(sheetScroll.scrollTop, max);
  }

  /* 要素の位置までスクロール（描画が落ち着いた次のフレームで実行） */
  function scrollToEl(el) {
    if (!el) return;
    requestAnimationFrame(() => {
      const max = Math.max(sheetScroll.scrollHeight - sheetScroll.clientHeight, 0);
      const top = el.getBoundingClientRect().top - sheetScroll.getBoundingClientRect().top + sheetScroll.scrollTop - 24;
      sheetScroll.scrollTo({ top: Math.max(0, Math.min(top, max)), behavior: 'smooth' });
    });
  }

  /* ── 重複チェック（入力補助） ──
     ①同じLINEの申し込みに、同じ選手がすでに入っている → 送信前にその欄にエラーを出す（変更中の申し込み自身は除く）
     ②他の申し込みとの一致（確認ダイアログ）と、①の最終判定はGASが行う */
  function findOwnOverlap(t, data, skipIdx = -1) {
    const names = [norm(data.p1), norm(data.p2)];
    for (const [i, a] of mineOf(t).entries()) {
      if (i === skipIdx) continue;
      for (const n of [a.p1, a.p2]) if (names.includes(norm(n))) return n;
    }
    return null;
  }

  function bindForm(t) {
    const area = $('#entryArea', sheet);

    // 「別のチームを申し込む」
    const addBtn = $('[data-action="add-entry"]', area);
    if (addBtn) addBtn.addEventListener('click', () => {
      state.formOpen[t.id] = true;
      refreshSheet();
      scrollToEl($('#entryForm', sheet));
    });

    // 「申込内容を変更する」
    area.querySelectorAll('[data-action="edit"]').forEach(b => b.addEventListener('click', () => {
      state.editing = { tid: t.id, idx: Number(b.dataset.idx) };
      state.formOpen[t.id] = false;
      refreshSheet();
      scrollToEl($('.entry-item.is-editing', sheet));
    }));

    // 受付終了後の「申し込みを取り消す」
    area.querySelectorAll('.done-actions [data-action="cancel-entry"]').forEach(b => b.addEventListener('click', () => askCancel(t, Number(b.dataset.idx))));

    const form = $('#entryForm', sheet);
    if (!form) return;
    const isEdit = form.dataset.mode === 'edit';
    const editIdx = Number(form.dataset.idx);
    const f = form.elements;
    const btn = $('#submitBtn', form);
    const errEl = $('.form-error', form);
    const autofillEl = $('#autofill', form);
    let edited = isEdit;    // 変更時、または自分で入力・変更したら、種目を切り替えても上書きしない
    let autofilled = false;

    let submitted = false;  // 一度送信を押したあとは、入力のたびにその場で判定し直す

    const rankBoxes = () => [...form.querySelectorAll('input[name="rank"]')];
    /* ランク：1つ選ぶと、隣り合わないものはグレー。2つ選ぶと、残りはすべてグレー。選んだものをもう一度押すと解除 */
    const rankState = () => {
      const on = rankBoxes().filter(x => x.checked).map(x => RANKS.indexOf(x.value));
      rankBoxes().forEach(x => {
        const i = RANKS.indexOf(x.value);
        x.disabled = !x.checked && (on.length >= 2 || (on.length === 1 && Math.abs(on[0] - i) !== 1));
      });
    };
    const setRank = r => { rankBoxes().forEach(x => { x.checked = String(r || '').includes(x.value); }); rankState(); };
    rankState();
    const fieldOf = key => form.querySelector(`[data-key="${key}"]`);
    const KEYS = ['event', 'team', 'p1', 'p2', 'rank', 'tel', ...(isEdit ? [] : ['agreeFee', 'agreePrivacy'])];
    const TEXT_KEYS = ['team', 'p1', 'p2', 'tel'];
    const partsOf = key => [clean(f[key + 's'].value), clean(f[key + 'g'].value)];

    const labelOf = i => {
      const ev = t.events.find(e => e.key === f.event.value);
      return ev ? ev.players[i] : `選手${i + 1}`;
    };

    const valueOf = key => {
      if (key === 'agreeFee' || key === 'agreePrivacy') return f[key].checked ? 'yes' : '';
      if (key === 'rank') return rankBoxes().filter(x => x.checked).map(x => x.value).join('');
      if (key === 'p1' || key === 'p2') return joinName(...partsOf(key));   // 「姓 名」。片方だけでも入っていれば空にしない
      return key === 'event' ? f[key].value : clean(f[key].value);
    };
    const nameError = (key, i) => {
      const [sei, mei] = partsOf(key);
      if (!sei && !mei) return `${labelOf(i)}のお名前を入力してください`;
      if (!sei) return `${labelOf(i)}の姓を入力してください`;
      if (!mei) return `${labelOf(i)}の名を入力してください`;
      return '';
    };

    /* 項目ごとの判定。問題なければ空文字、問題があればメッセージを返す */
    const check = key => {
      const v = valueOf(key);
      switch (key) {
        case 'event': return v ? '' : '出場種目を選んでください';
        case 'team':  return v ? '' : 'チーム名を入力してください';
        case 'p1':    return nameError('p1', 0);
        case 'p2':
          if (nameError('p2', 1)) return nameError('p2', 1);
          if (!nameError('p1', 0) && norm(v) === norm(valueOf('p1'))) return `${labelOf(0)}と同じお名前になっています`;
          return '';
        case 'rank':  return v ? '' : 'ランクを選んでください';
        case 'tel': {
          if (!v) return '代表者の電話番号を入力してください';
          const n = telDigits(v).length;
          return n >= 10 && n <= 11 ? '' : '電話番号は10〜11桁の数字で入力してください';
        }
        case 'agreeFee':     return v ? '' : '参加費・キャンセル料の内容を確認して、チェックを入れてください';
        case 'agreePrivacy': return v ? '' : '個人情報の取り扱いを確認して、チェックを入れてください';
      }
      return '';
    };

    /* 表示の切り替え：msg が空文字なら「OK（緑のチェック）」、文字列ならエラー、null なら何も出さない */
    const show = (key, msg) => {
      const el = fieldOf(key);
      if (!el) return;
      let err = el.querySelector(':scope > .field-error');
      if (!err) {
        err = document.createElement('p');
        err.className = 'field-error';
        err.id = `err-${key}`;
        el.appendChild(err);
      }
      const isAgree = key.startsWith('agree');
      const head = isAgree ? null : el.querySelector(':scope > label, :scope > legend');
      let mark = head && head.querySelector('.ok-mark');
      if (head && !mark) {
        mark = document.createElement('span');
        mark.className = 'ok-mark';
        mark.setAttribute('aria-label', '入力済み');
        mark.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
        head.appendChild(mark);
      }
      el.classList.toggle('is-error', !!msg);
      el.classList.toggle('is-ok', msg === '');
      err.textContent = msg || '';
      err.hidden = !msg;
      const input = el.querySelector('input');
      if (input) {
        if (msg) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', err.id); }
        else { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); }
      }
    };

    /* 欄から離れたとき・選んだとき：空のままなら（送信前は）何も出さない */
    const judge = key => {
      if (!fieldOf(key)) return;
      if (!submitted && !valueOf(key)) return show(key, null);
      show(key, check(key));
    };

    const refreshSummary = () => {
      const n = form.querySelectorAll('.is-error').length;
      errEl.textContent = n ? `入力内容をご確認ください（${n}か所）` : '';
      errEl.hidden = !n;
    };

    const fillFrom = data => {
      ['team', 'tel', ...NAME_KEYS].forEach(k => { f[k].value = (data && data[k]) || ''; });
      setRank(data ? data.rank : '');
      ['team', 'p1', 'p2', 'rank', 'tel'].forEach(judge);
      refreshSummary();
    };

    const onEvent = () => {
      const ev = t.events.find(e => e.key === f.event.value);
      if (!ev) return;
      const own = isEdit && mineOf(t)[editIdx].event === ev.key;
      if (!isEdit) btn.textContent = isFull(ev) ? 'キャンセル待ちで申し込む' : 'この内容で申し込む';
      else btn.textContent = !own && isFull(ev) ? 'キャンセル待ちで変更する' : '変更を保存する';
      $('#l-p1', form).firstChild.textContent = ev.players[0];
      $('#l-p2', form).firstChild.textContent = ev.players[1];
      // 例の名前も種目に合わせる（ミックスは男性→女性の順）
      ['p1', 'p2'].forEach((k, i) => { f[k + 's'].placeholder = `姓（${ev.ph[i][0]}）`; f[k + 'g'].placeholder = `名（${ev.ph[i][1]}）`; });
      // ラベルが変わるとメッセージの文言も変わるので、表示中のものは判定し直す
      ['p1', 'p2'].forEach(k => { if (fieldOf(k).matches('.is-error, .is-ok')) judge(k); });

      // 保存した内容の自動入力（新規で、同じ種目のものだけ）
      if (edited) return;
      const saved = state.saved[ev.key];
      if (saved) {
        fillFrom(saved);
        autofilled = true;
        autofillEl.hidden = false;
      } else if (autofilled) {
        fillFrom(null);
        autofilled = false;
        autofillEl.hidden = true;
      }
    };

    if (f.event.value) onEvent();  // 変更時：元の種目に合わせて選手欄のラベルを切り替え

    $('#autofillClear', form).addEventListener('click', () => {
      fillFrom(null);
      autofilled = false;
      edited = true;
      autofillEl.hidden = true;
      f.team.focus();
    });

    // 「個人情報の取り扱い」のリンク：チェックは切り替えずに内容を表示
    const privacyLink = $('[data-action="privacy"]', form);
    if (privacyLink) privacyLink.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      openPrivacy();
    });

    const cancelEntryBtn = $('[data-action="cancel-entry"]', form);
    if (cancelEntryBtn) cancelEntryBtn.addEventListener('click', () => askCancel(t, editIdx));

    const cancelBtn = $('[data-action="cancel-edit"]', form);
    if (cancelBtn) cancelBtn.addEventListener('click', () => {
      state.editing = null;
      refreshSheet();
      scrollToEl($(`.entry-item[data-idx="${editIdx}"]`, sheet));
    });

    // 入力中：送信後、またはその欄がすでに判定済みのときだけ、その場で判定し直す（打っている途中にエラーを出さない）
    form.addEventListener('input', e => {
      if (e.target.matches('[data-save]')) edited = true;
      const key = e.target.closest('[data-key]')?.dataset.key;
      if (!key || !TEXT_KEYS.includes(key)) return;
      const el = fieldOf(key);
      if (submitted || el.matches('.is-error, .is-ok')) {
        if (!submitted && !valueOf(key)) show(key, null); else show(key, check(key));
      }
      if (key === 'p1' && fieldOf('p2').matches('.is-error, .is-ok')) judge('p2');
      refreshSummary();
    });

    // 欄から離れたとき：入力済みなら判定して、OKなら緑のチェック
    // （姓から名へ移るときは、同じ項目の中なのでまだ判定しない）
    form.addEventListener('focusout', e => {
      const fieldEl = e.target.closest('[data-key]');
      const key = fieldEl?.dataset.key;
      if (!key || !TEXT_KEYS.includes(key)) return;
      if (e.relatedTarget && fieldEl.contains(e.relatedTarget)) return;
      judge(key);
      if (key === 'p1' && valueOf('p2')) judge('p2');
      refreshSummary();
    });

    // 選ぶタイプ（種目・ランク・同意）は選んだ時点で判定
    form.addEventListener('change', e => {
      const key = e.target.closest('[data-key]')?.dataset.key;
      if (e.target.name === 'rank') { edited = true; rankState(); }
      if (e.target.name === 'event') onEvent();
      if (key && !TEXT_KEYS.includes(key)) judge(key);
      refreshSummary();
    });

    form.addEventListener('submit', e => {
      e.preventDefault();
      if (btn.disabled) return;   // 送信中の二度押し
      submitted = true;
      KEYS.forEach(k => show(k, check(k)));

      const data = {
        event: valueOf('event'),
        team: valueOf('team'),
        p1: valueOf('p1'),
        p2: valueOf('p2'),
        ...Object.fromEntries(NAME_KEYS.map(k => [k, clean(f[k].value)])),
        rank: valueOf('rank'),
        tel: valueOf('tel'),
      };

      // ①同じLINEの申し込みに同じ選手（該当する選手の欄にエラーを出す）
      if (!form.querySelector('.is-error')) {
        const dupName = findOwnOverlap(t, data, isEdit ? editIdx : -1);
        if (dupName) {
          const key = norm(dupName) === norm(data.p1) ? 'p1' : 'p2';
          show(key, `${dupName}さんは、この大会に申込済みです`);
        }
      }

      refreshSummary();
      if (focusFirstError()) return;
      send(false);
    });

    /* 最初のエラーの欄まで移動して、入力できる状態にする */
    function focusFirstError() {
      const firstErr = form.querySelector('.is-error');
      if (!firstErr) return false;
      scrollToEl(firstErr);
      const target = firstErr.querySelector('input');
      if (target) setTimeout(() => target.focus({ preventScroll: true }), 350);
      return true;
    }

    /* GASへ送信。結果に応じて、欄のエラー・確認ダイアログ・完了の処理に分ける */
    async function send(confirm) {
      const ev = t.events.find(x => x.key === f.event.value);
      const data = {
        event: valueOf('event'),
        team: valueOf('team'),
        p1: valueOf('p1'),
        p2: valueOf('p2'),
        ...Object.fromEntries(NAME_KEYS.map(k => [k, clean(f[k].value)])),
        rank: valueOf('rank'),
        tel: valueOf('tel'),
      };
      const app = isEdit ? mineOf(t)[editIdx] : null;
      const body = Object.assign({}, data, { confirm }, state.token ? { editToken: state.token } : creds());
      if (isEdit) body.id = app.id;
      else Object.assign(body, { tid: t.id, agreeFee: f.agreeFee.checked, agreePrivacy: f.agreePrivacy.checked });

      setBusy(btn, true);
      let r;
      try {
        r = await api(isEdit ? 'update' : 'apply', body);
      } catch (e) {
        setBusy(btn, false);
        return showError(NET_ERROR);
      }
      setBusy(btn, false);

      switch (r.result) {
        case 'ok':
          return isEdit ? updateEntry(t, app, data, ev, r) : submitEntry(t, data, ev, r);
        case 'needs_confirm':
          // ②他の申し込みと完全一致：送信をやめるほうを主ボタンにする
          return openDialog({
            title: 'すでに同じチームの申し込みがあります',
            items: r.lines || [],
            tone: 'warn',
            desc: 'ペアの方が先に申し込んでいるかもしれません。ダブルスはペアのどちらか1名の申し込みで大丈夫です。ペアの方にご確認ください。',
            ok: '別の申し込みとして送信する',
            cancel: '送信をやめる',
            stopFirst: true,
            onOk: () => send(true),
          });
        case 'invalid':
        case 'blocked':
          (r.errors || []).forEach(x => show(x.key, x.message));
          refreshSummary();
          if (!focusFirstError()) showError(r.message);
          return;
        case 'closed':
        case 'not_found':
          showError(r.message);
          return reload();
        case 'auth':
          // ログインの有効期限切れなど：ログインの案内に戻す
          if (!state.token) { state.linked = false; renderLine(); renderCards(); refreshSheet(); }
          return showError(r.message);
        default:   // busy / error
          return showError(r.message);
      }
    }
  }

  /* 取り消しの確認。開催日を含めて7日以内（開催日の6日前から当日まで）の参加確定はキャンセル料がかかる
     （表示は案内。キャンセル料の有無はGASが判定して台帳に記録し、振込先をLINEで送る） */
  function askCancel(t, idx) {
    const a = mineOf(t)[idx];   // 入力途中の内容ではなく、申し込み済みの内容を表示する
    const hasFee = t.feeNow && !a.waitlist;   // キャンセル待ちは参加が確定していないので、キャンセル料はかからない（運営決定）
    openDialog({
      title: 'この申し込みを取り消します。よろしいですか？',
      items: [
        `日程：${dateJa(t)}`,
        `大会：${fullTitle(t)}`,
        `種目：${a.eventName}${a.waitlist ? '（キャンセル待ち）' : ''}`,
        `チーム：${a.team}`,
        `選手：${a.p1}・${a.p2}`,
        ...(hasFee ? [{ text: `キャンセル料：${fee().toLocaleString()}円（参加費の100%）`, warn: true }] : []),
      ],
      tone: 'plain',
      desc: hasFee
        ? `開催日の6日前${t.feeFromJa ? `（${t.feeFromJa}）` : ''}以降の取り消しのため、キャンセル料がかかります。取り消したあと、LINEで振込先をお送りします。取り消した申し込みは元に戻せません。`
        : t.feeNow
          ? 'キャンセル待ちの申し込みのため、キャンセル料はかかりません。取り消した申し込みは元に戻せません。'
          : `取り消した申し込みは元に戻せません。もう一度参加する場合は、改めてお申し込みください。${t.feeFromJa ? `${t.feeFromJa}以降の取り消しは、キャンセル料（参加費の100%）がかかります。` : ''}`,
      ok: '取り消す',
      cancel: '取り消さない',
      danger: true,
      onOk: () => cancelEntry(t, idx),
    });
  }

  /* 送信のあと：大会一覧と自分の申し込みをGASから読み込み直して、カードとシートを描き直す
     （残り枠・キャンセル待ちの番号はGASが計算した値を使う） */
  async function reload(snapshot) {
    sheet.classList.add('is-busy');
    try {
      if (snapshot) applySnapshot(snapshot);   // 送信の返事に同封された最新の状態（往復が1回で済む）
      else await loadData();
    } catch (e) { /* 読み込めなければ、今の表示のまま */ }
    sheet.classList.remove('is-busy');
    renderHeroNext();
    renderCards();
    if (currentId) refreshSheet();
  }

  async function submitEntry(t, data, ev, r) {
    showToast(r.status === 'waiting' ? `キャンセル待ち${r.waitNo}番目で受け付けました` : '申し込みが完了しました');
    state.formOpen[t.id] = false;
    await reload(r.snapshot);
    scrollToEl($('.entry-done', sheet));
    // 通知が降りてきてから、保存の確認を出す
    setTimeout(() => askSave(ev, data), 420);
  }

  async function updateEntry(t, prev, data, ev, r) {
    const toWait = r.status === 'waiting' && (!prev.waitlist || prev.event !== data.event);
    showToast(r.unchanged ? '申込内容は変わっていません'
      : toWait ? `キャンセル待ち${r.waitNo}番目に変更しました` : '申込内容を変更しました');
    state.editing = null;
    await reload(r.snapshot);
    const i = mineOf(t).findIndex(a => a.id === prev.id);
    scrollToEl($(`.entry-item[data-idx="${i}"]`, sheet));
    // 自動入力の保存はLINEでログインしているときだけ（変更用URLから開いたときは聞かない）
    if (!r.unchanged && state.linked && !state.token) setTimeout(() => askSave(ev, data), 420);
  }

  /* 台帳の行は消さずに状態を「取消」にする（GAS）。本人と運営へのLINEの通知もGASが送る */
  async function cancelEntry(t, idx) {
    const app = mineOf(t)[idx];
    const body = Object.assign({ id: app.id }, state.token ? { editToken: state.token } : creds());
    sheet.classList.add('is-busy');
    let r;
    try {
      r = await api('cancel', body);
    } catch (e) {
      sheet.classList.remove('is-busy');
      return showError(NET_ERROR);
    }
    sheet.classList.remove('is-busy');
    if (r.result !== 'ok') {
      showError(r.message);
      return reload();
    }
    state.editing = null;
    if (state.token) state.tokenEntry = null;
    showToast('申し込みを取り消しました');
    await reload(r.snapshot);
    scrollToEl($('#entryArea', sheet));
  }

  /* ── 完了後：申込内容の保存を確認（保存先はGASの「保存内容」タブ。別の端末からでも使える） ── */
  function askSave(ev, data) {
    const next = Object.fromEntries(SAVE_KEYS.map(k => [k, k === 'tel' ? telDigits(data[k]) : data[k]]));
    const prev = state.saved[ev.key];
    if (prev && SAVE_KEYS.every(k => norm(prev[k]) === norm(next[k]))) return;  // 同じ内容なら聞かない
    if (dialogEl.classList.contains('is-open')) return;   // 先に別の確認（取り消しなど）を開いていたら、そちらを優先する

    openDialog({
      title: prev ? '次回の自動入力を、今回の内容に更新しますか？' : '次回、この内容を自動で入力しますか？',
      items: [
        `チーム名：${next.team}`,
        `選手：${joinName(next.p1s, next.p1g)}・${joinName(next.p2s, next.p2g)}`,
        `ランク：${next.rank}`,
        `電話番号：${next.tel}`,
      ],
      tone: 'plain',
      desc: `次に${ev.name}に申し込むとき、この内容が最初から入力された状態になります。入力したあとでも書き換えられます。今回の申し込みは、保存しなくても完了しています。`,
      ok: prev ? '更新する' : '自動で入力する',
      cancel: prev ? '更新しない' : '今回はしない',
      onOk: async () => {
        try {
          const r = await api('saveDraft', Object.assign({ event: ev.key }, next, creds()));
          if (r.result !== 'ok') return showError(r.message);
          state.saved[ev.key] = next;
          showToast(prev ? '自動入力の内容を更新しました' : '次回から自動で入力します');
        } catch (e) {
          showError(NET_ERROR);
        }
      },
    });
  }

  /* ── ダイアログ（重複の確認・保存の確認で共用） ── */
  const dialogEl = $('#confirm');
  const dialogBg = $('#confirmBackdrop');
  let dialogCb = null;

  function openDialog({ title, items = [], tone = 'plain', desc = '', ok, cancel = null, onOk, danger = false, stopFirst = false }) {
    $('#confirmTtl').textContent = title;
    const list = $('#confirmList');
    list.className = `confirm-list confirm-list--${tone}`;
    // 文字列はふつうの行、{ text, warn: true } は注意の行（キャンセル料など）
    list.innerHTML = items.map(m => typeof m === 'string' ? `<li>${esc(m)}</li>` : `<li class="is-warn">${esc(m.text)}</li>`).join('');
    list.hidden = !items.length;
    $('#confirmDesc').textContent = desc;
    $('#confirmDesc').hidden = !desc;

    const okBtn = $('#confirmOk');
    const cancelBtn = $('#confirmCancel');
    const actions = okBtn.parentElement;
    okBtn.textContent = ok;
    cancelBtn.textContent = cancel || '';
    cancelBtn.hidden = !cancel;
    // stopFirst：重複の疑いなど、やめるのが正解になりやすい場面では「やめる」を上に置いて主ボタンにする
    if (stopFirst) {
      cancelBtn.className = 'btn btn--grad btn--block';
      okBtn.className = 'btn btn--outline btn--block';
      actions.prepend(cancelBtn);
    } else {
      okBtn.className = `btn btn--block ${danger ? 'btn--danger' : 'btn--grad'}`;
      cancelBtn.className = 'btn btn--outline btn--block';
      actions.append(cancelBtn);
    }
    dialogCb = onOk || null;
    dialogBg.classList.add('is-open');
    dialogEl.classList.add('is-open');
    dialogEl.setAttribute('aria-hidden', 'false');
    // 取り消し・重複など、うっかり決定すると困る場面では「やめる」側にフォーカス
    setTimeout(() => $((danger || stopFirst) && cancel ? '#confirmCancel' : '#confirmOk').focus({ preventScroll: true }), 60);
  }

  /* 個人情報の取り扱い（文面は案。公開前に運営が確認する） */
  function openPrivacy() {
    openDialog({
      title: '個人情報の取り扱い',
      items: [
        '取得する情報：チーム名、選手のお名前、ランク、代表者の電話番号、LINEの表示名・ユーザーID',
        '利用目的：大会の受付・組み合わせの作成・当日の運営、申込内容の確認や変更のご連絡、緊急時のご連絡',
        '第三者への提供：法令に基づく場合を除き、ご本人の同意なく第三者に提供しません',
        '管理：ベアーズカップ運営委員会の担当者のみが確認できる形で管理します',
        'お問い合わせ：ページ下部のお問い合わせフォームからご連絡ください',
      ],
      tone: 'plain',
      ok: '閉じる',
    });
  }

  function closeDialog() {
    dialogBg.classList.remove('is-open');
    dialogEl.classList.remove('is-open');
    dialogEl.setAttribute('aria-hidden', 'true');
    dialogCb = null;
  }

  $('#confirmCancel').addEventListener('click', closeDialog);
  dialogBg.addEventListener('click', closeDialog);
  $('#confirmOk').addEventListener('click', () => {
    const cb = dialogCb;
    closeDialog();
    if (cb) cb();
  });

  function openSheet(id) {
    currentId = id;
    renderSheet();
    sheetScroll.scrollTop = 0;
    lastFocus = document.activeElement;
    overlay.classList.add('is-open');
    sheet.classList.add('is-open');
    sheet.setAttribute('aria-hidden', 'false');
    document.documentElement.classList.add('is-locked');
    setTimeout(() => closeBtn.focus({ preventScroll: true }), 60);
  }

  function closeSheet() {
    overlay.classList.remove('is-open');
    sheet.classList.remove('is-open');
    sheet.setAttribute('aria-hidden', 'true');
    document.documentElement.classList.remove('is-locked');
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    if (currentId) state.formOpen[currentId] = false;
    state.editing = null;
    currentId = null;
  }

  /* ── 完了の通知：上から「にょいっと」降りてきて、約3秒で上に戻る ── */
  const toast = $('#toast');
  let toastTimer = null;
  let toastOutTimer = null;
  function showToast(text) {
    $('#toastText').textContent = text;
    clearTimeout(toastTimer);
    clearTimeout(toastOutTimer);
    toast.classList.remove('is-in', 'is-out');
    void toast.offsetWidth;            // アニメーションを最初から再生し直す
    toast.classList.add('is-in');
    toastTimer = setTimeout(() => {
      toast.classList.replace('is-in', 'is-out');
      toastOutTimer = setTimeout(() => toast.classList.remove('is-out'), 450);
    }, 3000);
  }

  /* ── イベント ── */
  $('#cardList').addEventListener('click', e => {
    const card = e.target.closest('.t-card');
    if (card && !card.classList.contains('is-disabled')) openSheet(card.dataset.id);
  });

  closeBtn.addEventListener('click', closeSheet);
  sheet.addEventListener('click', e => {
    if (!e.target.closest('[data-action="to-about"]')) return;
    e.preventDefault();
    closeSheet();
    setTimeout(() => $('#about').scrollIntoView({ behavior: 'smooth' }), 320);
  });
  overlay.addEventListener('click', closeSheet);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (dialogEl.classList.contains('is-open')) return closeDialog();
    if (sheet.classList.contains('is-open')) closeSheet();
  });

  // LINEでログイン（段階4で LIFF の liff.login() につなぐ。今はテスト用の仮ユーザーだけ）
  document.addEventListener('click', e => {
    if (!e.target.closest('[data-action="link"]')) return;
    login();
  });

  // メールで申し込む・お問い合わせ：Googleフォームの URL。設定タブの値（APIの共通情報）を使い、なければ config.js。
  // どちらもなければ準備中と案内する
  const FORM_LINKS = { entryForm: ['entryFormUrl', 'ENTRY_FORM_URL'], contactForm: ['contactFormUrl', 'CONTACT_FORM_URL'] };
  const formUrl = id => {
    const [common, conf] = FORM_LINKS[id];
    const url = COMMON[common] || CONFIG[conf] || '';
    return /^https:\/\/(docs\.google\.com\/forms\/|forms\.gle\/)/.test(url) ? url : '';
  };
  function renderFormLinks() {
    Object.keys(FORM_LINKS).forEach(id => {
      const url = formUrl(id);
      document.querySelectorAll(`[data-link="${id}"]`).forEach(a => {
        a.href = url || '#';
        if (url) { a.target = '_blank'; a.rel = 'noopener'; } else { a.removeAttribute('target'); }
      });
    });
  }
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-link]');
    if (!a || !FORM_LINKS[a.dataset.link] || formUrl(a.dataset.link)) return;
    e.preventDefault();
    showError('ただいま準備中です。', a.textContent.trim());
  });

  /* ── 「ベアーズカップについて」：設定タブの共通情報で書き換える（読み込むまではHTMLに書いた値） ── */
  function renderAbout() {
    const split = v => { const m = /^(.*?)（(.*)）$/.exec(v || ''); return m ? [m[1].trim(), m[2]] : [v || '', '']; };
    const [feeMain, feeSub] = split(COMMON.fee);
    const [formatMain] = split(COMMON.format);
    const values = {
      venue: COMMON.venue, address: COMMON.address, venueTel: COMMON.venueTel && `TEL ${COMMON.venueTel}`,
      open: COMMON.open && `${COMMON.open}開場`,
      reception: COMMON.reception && `${COMMON.reception}までに受付、準備ができ次第試合開始`,
      formatMain, feeMain, feeSub, ball: COMMON.ball, notes: COMMON.notes,
    };
    document.querySelectorAll('[data-c]').forEach(el => {
      const v = values[el.dataset.c];
      if (v) el.textContent = v;
    });
    const map = $('[data-c-map]');
    if (map && COMMON.venue) map.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(COMMON.venue)}`;
    renderFormLinks();
  }

  // 友だち追加から戻ってきたら、もう一度確かめて案内を消す
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || state.friend !== false) return;
    await checkFriend();
    renderLine();
    if (currentId) refreshSheet();
  });

  /* ── init ── */
  if (DEV_USER) {
    state.linked = true;   // テストモード：LINEの中で開いたときと同じく、最初からログイン済み
    const badge = $('#devBadge');
    badge.textContent = `テストモード（${DEV_USER}）`;
    badge.hidden = false;
  }
  renderCards();
  (async () => {
    await initLiff();
    try {
      await loadData();
    } catch (e) {
      state.loadError = true;
    }
    renderHeroNext();
    renderLine();
    renderCards();
    renderAbout();
    // 変更用URLから開いたとき：その申し込みの変更フォームを開く（受付終了後は取り消しだけの一覧）
    if (state.token) {
      const a = state.tokenEntry;
      const t = a && TOURNAMENTS.find(x => x.id === a.tid);
      if (t) {
        if (!isClosed(t)) state.editing = { tid: t.id, idx: 0 };
        openSheet(t.id);
        if (!isClosed(t)) scrollToEl($('.entry-item.is-editing', sheet));
      } else if (tokenNotice) {
        showError(tokenNotice, '変更用URL');
      }
    }
  })();
})();
