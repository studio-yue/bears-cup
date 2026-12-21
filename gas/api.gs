/**
 * ベアーズカップ 申し込みAPI（GAS ウェブアプリ）
 *
 * フロントは Content-Type: text/plain で JSON を POST する（CORS の事前リクエストを避けるため。仕様書 6.3）
 *   { action: 'tournaments' | 'me' | 'apply' | 'update' | 'cancel' | 'saveDraft' | 'entryByToken', ... }
 *
 * 返す形：{ result, message?, ... }
 *   ok            成功
 *   blocked       重複チェック①（同じLINEの申し込みに同じ選手）。errors に欄ごとのメッセージ
 *   needs_confirm 重複チェック②（選手2人＋チーム名が一致）。confirm: true で再送信すれば登録
 *   closed        申込締切・開催日を過ぎた／非公開
 *   invalid       入力エラー。errors: [{ key, message }]（key はフォームの data-key）
 *   auth          ログインが必要・URLが無効
 *   not_found     申し込みが見つからない（取り消し済みなど）
 *   busy          混み合っていてロックが取れなかった
 *   error         そのほかのエラー
 *
 * 重複チェック・定員判定・本人確認・日付の判定は、すべてここで行う（フロントの判定は入力補助）
 */

/* ── 種目 ── */
const EVENT_DEFS = [
  { key: 'wd',  name: '女子ダブルス',     players: ['女子選手1', '女子選手2'] },
  { key: 'mix', name: 'ミックスダブルス', players: ['男子選手', '女子選手'] },
];
function evByKey_(k) { return EVENT_DEFS.find(e => e.key === k) || null; }
function evByName_(n) { return EVENT_DEFS.find(e => e.name === n) || null; }

/* ── 申込一覧の列（0始まり）。setup.gs の ENTRY_HEADERS と同じ順番
   （GAS はファイルを名前順に読むので、ここでは ENTRY_HEADERS を直接使わず、load_ で一致を確かめる） ── */
const COL = {
  id: 0, at: 1, tid: 2, event: 3, team: 4, p1s: 5, p1g: 6, p2s: 7, p2g: 8, tel: 9, rank: 10,
  status: 11, waitAt: 12, fee: 13, paid: 14, feeAt: 15, dup: 16, nameDup: 17, changedAt: 18, cancelAt: 19,
  route: 20, lineName: 21, email: 22, block: 23, place: 24,
};
const COL_HEADERS = {
  id: '申込ID', at: '受付日時', tid: '開催日', event: '種目', team: 'チーム名',
  p1s: '選手1 姓', p1g: '選手1 名', p2s: '選手2 姓', p2g: '選手2 名', tel: '電話番号',
  rank: '申告ランク', status: '状態', waitAt: 'キャンセル待ち登録日時', fee: 'キャンセル料', paid: 'キャンセル料支払い済み',
  feeAt: 'キャンセル料の連絡日', dup: '重複の疑い', nameDup: '名前重複', changedAt: '最終変更日時', cancelAt: '取消日時',
  route: '申込経路', lineName: 'LINE表示名', email: 'メールアドレス', block: 'ブロック', place: '順位',
};
const ENTRY_WRITE_COLS = 25;   // 待ち順（数式の列）の手前まで（A〜Y）
const ENTRY_DATE_COLS = [COL.at, COL.tid, COL.waitAt, COL.feeAt, COL.changedAt, COL.cancelAt];
const FEE_DAYS = 7;            // キャンセル料：開催日を含めて7日以内（開催日の6日前から当日まで）の取り消し

/* 「姓 名」 */
function fullName_(s, g) { return [String(s == null ? '' : s).trim(), String(g == null ? '' : g).trim()].filter(Boolean).join(' '); }
function p1Of_(r) { return fullName_(r[COL.p1s], r[COL.p1g]); }
function p2Of_(r) { return fullName_(r[COL.p2s], r[COL.p2g]); }

const ST_OK = '参加確定', ST_WAIT = 'キャンセル待ち', ST_CANCEL = '取消';

/* 共通情報：設定タブの項目名 → APIで返す名前 */
const COMMON_KEYS = {
  org: '主催', venue: '会場名', address: '住所', venueTel: '会場電話番号',
  open: '開場時刻', reception: '受付締切時刻', format: '試合形式', fee: '参加費', feeYen: '参加費（円）',
  ball: '使用球', cancelPolicy: 'キャンセル規定', notes: '注意事項',
  entryFormUrl: 'メールの申込フォームのURL', contactFormUrl: 'お問い合わせフォームのURL',
};

/* ─────────────────────────────
   入口
───────────────────────────── */
const ACTIONS = {
  tournaments: actTournaments_,
  me: actMe_,
  apply: actApply_,
  update: actUpdate_,
  cancel: actCancel_,
  saveDraft: actSaveDraft_,
  entryByToken: actEntryByToken_,
};

function doGet() {
  return json_({ result: 'ok', service: 'bears-cup' });
}

function doPost(e) {
  let body;
  try {
    const raw = (e && e.postData && e.postData.contents) || '';
    if (raw.length > 20000) return json_({ result: 'error', message: '送信内容が大きすぎます。' });
    body = JSON.parse(raw || '{}');
  } catch (err) {
    return json_({ result: 'error', message: '送信内容を読み取れませんでした。' });
  }

  // LINE の Webhook（同じURLに届く）
  if (body && Array.isArray(body.events) && 'destination' in body) return handleWebhook_(body);

  try {
    const fn = ACTIONS[body && body.action];
    if (!fn) return json_({ result: 'error', message: '不明な操作です。' });
    const t0 = Date.now();
    const out = fn(body);
    if (body.debug === true) out._ms = Date.now() - t0;   // 調べるとき用：GASの中でかかった時間
    return json_(out);
  } catch (err) {
    if (err instanceof ApiError) return json_(err.payload);
    console.error(err && err.stack ? err.stack : err);
    const out = { result: 'error', message: '処理中にエラーが起きました。時間をおいて、もう一度お試しください。' };
    if (body && body.debug === true) out._error = String(err && err.message || err).slice(0, 300);   // 調べるとき用
    return json_(out);
  }
}

class ApiError extends Error {
  constructor(payload) { super(payload.message || payload.result); this.payload = payload; }
}
function fail_(result, message, extra) {
  throw new ApiError(Object.assign({ result, message }, extra || {}));
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ─────────────────────────────
   操作
───────────────────────────── */

/* 大会一覧（ログイン不要）。個人情報・正確な申込数は返さない */
function actTournaments_(body, ctxIn) {
  const ctx = ctxIn || load_();
  const today = todayKey_();
  return {
    result: 'ok',
    today,
    tournaments: visibleTournaments_(ctx, today).map(t => publicTournament_(ctx, t, today)),
    common: commonInfo_(ctx.conf),
  };
}

/* 自分の申し込みと保存内容 */
function actMe_(body) {
  return meFor_(auth_(body));
}

function meFor_(user, ctxIn) {
  const ctx = ctxIn || load_();
  const today = todayKey_();
  const visible = visibleTournaments_(ctx, today).map(t => t.id);
  const entries = {};
  ctx.entries
    .filter(x => x.status !== ST_CANCEL && visible.includes(x.tid) && ownerId_(ctx, x.id) === user.id)
    .sort((a, b) => a.row - b.row)
    .forEach(x => { (entries[x.tid] = entries[x.tid] || []).push(entryView_(ctx, x)); });
  return { result: 'ok', user: { name: user.name }, entries, saved: savedOf_(ctx, user.id) };
}

/* 変更用URL（?edit=トークン）から開いたとき：その申し込みと大会 */
function actEntryByToken_(body) {
  const ctx = load_();
  const { entry } = own_(ctx, body, '', null);
  if (entry.status === ST_CANCEL) fail_('not_found', 'この申し込みは取り消されています。');
  const today = todayKey_();
  const t = ctx.tourById(entry.tid);
  if (!t || today > t.id) fail_('closed', 'この大会は終了しました。');
  return { result: 'ok', tournament: publicTournament_(ctx, t, today), entry: entryView_(ctx, entry) };
}

/* 申し込み */
function actApply_(body) {
  const user = auth_(body);   // LINE の検証（通信）はロックの外で行う
  const done = withLock_(() => {
    const ctx = load_();
    const today = todayKey_();
    const t = ctx.tourById(String(body.tid || ''));
    if (!t || !t.public || today > t.id) fail_('closed', 'この大会は申し込みを受け付けていません。');
    if (today > t.deadlineKey) fail_('closed', '申込締切を過ぎたため、申し込みできません。');

    const d = validate_(body, true);
    const dup = dupCheck_(ctx, t, d, user.id, null);
    if (dup.suspects.length && body.confirm !== true) return needsConfirm_(dup.suspects);

    const c = counts_(ctx, t.id, d.ev.key, null);
    const waiting = freeOf_(t, d.ev.key, c) === 0;
    const now = new Date();
    const id = nextId_(ctx);
    const token = newToken_();

    const row = new Array(ENTRY_WRITE_COLS).fill('');
    row[COL.id] = id;
    row[COL.at] = now;
    row[COL.tid] = t.date;
    row[COL.event] = d.ev.name;
    putEntry_(row, d);
    row[COL.status] = waiting ? ST_WAIT : ST_OK;
    row[COL.waitAt] = waiting ? now : '';
    row[COL.paid] = false;
    row[COL.dup] = dup.suspects.length > 0;
    row[COL.nameDup] = dup.nameDups.length > 0;
    row[COL.route] = 'LINE';
    row[COL.lineName] = user.name;
    ctx.entrySh.getRange(ctx.entryLast + 1, 1, 1, ENTRY_WRITE_COLS).setValues([row]);
    flagNameDups_(ctx, dup.nameDups);
    ctx.privSh.getRange(ctx.privLast + 1, 1, 1, 3).setValues([[id, user.id, token]]);
    SpreadsheetApp.flush();

    const waitNo = waiting ? c.waiting + 1 : 0;
    return {
      response: { result: 'ok', id, status: waiting ? 'waiting' : 'confirmed', waitNo },
      notice: {
        kind: 'applied', ctx, t, user, id, token, d, waitNo, dup,
        counts: { confirmed: c.confirmed + (waiting ? 0 : 1), waiting: c.waiting + (waiting ? 1 : 0), cap: t.caps[d.ev.key] },
      },
    };
  });
  return withSnapshot_(finish_(done), body, user);
}

/* 変更（LINEログイン または 変更用トークン） */
function actUpdate_(body) {
  const user = body.editToken ? null : auth_(body);
  const done = withLock_(() => {
    const ctx = load_();
    const { entry, owner } = own_(ctx, body, String(body.id || ''), user);
    if (entry.status === ST_CANCEL) fail_('not_found', 'この申し込みは取り消されています。');
    const today = todayKey_();
    const t = ctx.tourById(entry.tid);
    if (!t || !t.public || today > t.deadlineKey) fail_('closed', '申込締切を過ぎたため、内容の変更はできません。');

    const d = validate_(body, false);
    const dup = dupCheck_(ctx, t, d, owner.userId, entry.id);
    if (dup.suspects.length && body.confirm !== true) return needsConfirm_(dup.suspects);

    const r = entry.r;
    const before = { event: r[COL.event], team: r[COL.team], p1: p1Of_(r), p2: p2Of_(r), rank: r[COL.rank], tel: r[COL.tel] };
    const after = { event: d.ev.name, team: d.team, p1: d.p1, p2: d.p2, rank: d.rank, tel: d.tel };
    const labels = { event: '種目', team: 'チーム名', p1: '選手1', p2: '選手2', rank: '申告ランク', tel: '電話番号' };
    const changes = Object.keys(after)
      .filter(k => String(before[k]).trim() !== String(after[k]))
      .map(k => ({ key: k, label: labels[k], before: String(before[k]), after: String(after[k]) }));

    let status = entry.status;
    let waitAt = r[COL.waitAt];
    let waitNo = 0;
    let freedOld = null;   // 種目を変えて元の種目の参加確定が空いたとき：その種目のキャンセル待ち1番目
    const now = new Date();
    const eventChanged = !entry.ev || entry.ev.key !== d.ev.key;
    if (eventChanged) {
      // 元の種目の枠を空けて、新しい種目の枠で判定する（自分は新しい種目の数に入っていない）
      const c = counts_(ctx, t.id, d.ev.key, entry.id);
      const waiting = freeOf_(t, d.ev.key, c) === 0;
      status = waiting ? ST_WAIT : ST_OK;
      waitAt = waiting ? now : '';
      waitNo = waiting ? c.waiting + 1 : 0;
      if (entry.status === ST_OK && entry.ev) freedOld = waitList_(ctx, t.id, entry.ev.key, entry.id)[0] || null;
    } else if (status === ST_WAIT) {
      waitNo = waitList_(ctx, t.id, d.ev.key, null).findIndex(x => x.id === entry.id) + 1;
    }

    if (!changes.length) {
      return { response: { result: 'ok', id: entry.id, status: status === ST_WAIT ? 'waiting' : 'confirmed', waitNo, unchanged: true } };
    }

    // 隣り合う列はまとめて書く（D〜K：種目〜申告ランク、L〜M：状態・待ち登録日時、Q〜S：重複・最終変更日時）
    const row = entry.row;
    const vals = new Array(ENTRY_WRITE_COLS).fill('');
    putEntry_(vals, d);
    ctx.entrySh.getRange(row, COL.event + 1, 1, COL.rank - COL.event + 1).setValues([vals.slice(COL.event, COL.rank + 1)]);
    ctx.entrySh.getRange(row, COL.status + 1, 1, 2).setValues([[status, waitAt]]);
    ctx.entrySh.getRange(row, COL.dup + 1, 1, 3).setValues([[
      r[COL.dup] === true || dup.suspects.length > 0,
      r[COL.nameDup] === true || dup.nameDups.length > 0,
      now,
    ]]);
    flagNameDups_(ctx, dup.nameDups);

    const who = changerName_(entry, user, body);
    const statusChange = status !== entry.status ? [{ label: '状態', before: entry.status, after: status }] : [];
    addHistory_(ctx, entry.id, who, [...changes, ...statusChange], now);
    SpreadsheetApp.flush();

    return {
      response: { result: 'ok', id: entry.id, status: status === ST_WAIT ? 'waiting' : 'confirmed', waitNo },
      notice: { kind: 'updated', ctx, t, entry, owner, who, d, changes, status, waitNo, freedOld, user },
    };
  });
  return withSnapshot_(finish_(done), body, user);
}

/* 取り消し（LINEログイン または 変更用トークン）。開催日当日まで */
function actCancel_(body) {
  const user = body.editToken ? null : auth_(body);
  const done = withLock_(() => {
    const ctx = load_();
    const { entry, owner } = own_(ctx, body, String(body.id || ''), user);
    if (entry.status === ST_CANCEL) fail_('not_found', 'この申し込みは、すでに取り消されています。');
    const today = todayKey_();
    const t = ctx.tourById(entry.tid);
    if (!t || today > t.id) fail_('closed', '開催日を過ぎたため、取り消しはできません。');

    const fee = entry.status === ST_OK && today >= t.feeFromKey;   // 開催日を含めて7日以内の、参加確定の取り消し
    const now = new Date();
    const set = (col, v) => ctx.entrySh.getRange(entry.row, col + 1).setValue(v);
    set(COL.status, ST_CANCEL);
    set(COL.cancelAt, now);
    if (fee) { set(COL.fee, 'あり'); set(COL.feeAt, now); }

    const who = changerName_(entry, user, body);
    addHistory_(ctx, entry.id, who, [{ label: '状態', before: entry.status, after: ST_CANCEL }], now);
    SpreadsheetApp.flush();

    // 参加確定の取り消しで、その種目にキャンセル待ちがいれば繰り上げの候補
    const promote = entry.status === ST_OK && entry.ev ? (waitList_(ctx, t.id, entry.ev.key, entry.id)[0] || null) : null;
    const feeYen = feeYen_(ctx.conf);
    return {
      response: { result: 'ok', id: entry.id, fee, feeYen: fee ? feeYen : 0 },
      notice: { kind: 'cancelled', ctx, t, entry, owner, prevStatus: entry.status, fee, feeYen, promote, user, now },
    };
  });
  return withSnapshot_(finish_(done), body, user);
}

/* 自動入力用の保存内容（種目ごとに1件） */
function actSaveDraft_(body) {
  const user = auth_(body);
  const d = validate_(body, false);
  return withLock_(() => {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = ss.getSheetByName('保存内容');
    const last = lastRowOf_(sh);
    const rows = last > 1 ? sh.getRange(2, 1, last - 1, 2).getValues() : [];
    const i = rows.findIndex(r => String(r[0]) === user.id && String(r[1]) === d.ev.name);
    const at = i >= 0 ? i + 2 : last + 1;
    sh.getRange(at, 1, 1, 10).setValues([[user.id, d.ev.name, d.team, d.p1s, d.p1g, d.p2s, d.p2g, d.rank, d.tel, new Date()]]);
    return { result: 'ok' };
  });
}

/* 成功したときは、最新の大会一覧・自分の申し込みを同封する（フロントが読み込み直す往復を省いて、待ち時間を短くする） */
function withSnapshot_(res, body, user) {
  if (res.result !== 'ok') return res;
  try {
    const ctx = load_();   // 書き込んだあとの状態を1回だけ読み直して、両方に使う
    const snap = { tournaments: actTournaments_(null, ctx) };
    if (user) snap.me = meFor_(user, ctx);
    if (body.editToken) {
      try { snap.byToken = actEntryByToken_({ editToken: body.editToken }); }
      catch (err) { if (err instanceof ApiError) snap.byToken = err.payload; else throw err; }
    }
    res.snapshot = snap;
  } catch (err) {
    console.error('最新の状態を同封できませんでした', err && err.stack ? err.stack : err);   // フロントが読み込み直す
  }
  return res;
}

/* ロックの外で通知を送ってから、応答を返す（通知に失敗しても申し込みは取り消さない） */
function finish_(done) {
  if (done.notice) {
    try { sendNotices_(done.notice); } catch (err) { console.error('通知の送信に失敗', err && err.stack ? err.stack : err); }
  }
  return done.response || done;
}

/* ─────────────────────────────
   本人確認
───────────────────────────── */

/* LINE の IDトークンを検証して、ユーザーID（sub）と表示名を取り出す。フロントから来たユーザーIDは信用しない
   DEV_MODE（スクリプト プロパティ）が true のあいだだけ、仮ユーザー（dev-user-1／2）を受け付ける。本番では入れない */
function auth_(body) {
  const props = PropertiesService.getScriptProperties();
  if (body.devUser) {
    if (props.getProperty('DEV_MODE') === 'true' && DEV_USER_IDS.includes(String(body.devUser))) {
      return { id: String(body.devUser), name: 'テストユーザー' + String(body.devUser).slice(-1), dev: true };
    }
    fail_('auth', 'LINEでログインしてください。');
  }
  if (!body.idToken) fail_('auth', 'LINEでログインしてください。');
  const channelId = props.getProperty('LINE_LOGIN_CHANNEL_ID');
  if (!channelId) fail_('error', 'LINEログインの設定がまだ終わっていません。');
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post',
    payload: { id_token: String(body.idToken), client_id: channelId },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) fail_('auth', 'ログインの有効期限が切れました。もう一度LINEでログインしてください。');
  const p = JSON.parse(res.getContentText());
  if (!p.sub) fail_('auth', 'もう一度LINEでログインしてください。');
  return { id: p.sub, name: p.name || '' };
}

/* 申し込みの持ち主か確かめる。変更用トークンがあればトークンで、なければ LINE のユーザーIDで */
function own_(ctx, body, id, user) {
  if (body.editToken) {
    const o = ctx.ownerByToken(String(body.editToken));
    if (!o || (id && o.id !== id)) fail_('auth', 'このURLは使えません。LINEに届いた最新のURLから開いてください。');
    id = o.id;
  } else if (!user) {
    fail_('auth', 'LINEでログインしてください。');
  }
  const entry = ctx.entries.find(x => x.id === id);
  const owner = ctx.owners[id];
  if (!entry || !owner || (!body.editToken && owner.userId !== user.id)) fail_('not_found', '申し込みが見つかりませんでした。');
  return { entry, owner };
}

function changerName_(entry, user, body) {
  if (user) return user.name || '(表示名なし)';
  const name = String(entry.r[COL.lineName] || '').trim();
  return (name || '(表示名なし)') + (body.editToken ? '（変更用URL）' : '');
}

/* ─────────────────────────────
   入力チェック（仕様書 4.4.1。フロントと同じ判定）
───────────────────────────── */
function validate_(body, isNew) {
  const ev = evByKey_(body.event);
  const d = {
    ev,
    team: clean_(body.team),
    p1s: clean_(body.p1s), p1g: clean_(body.p1g),
    p2s: clean_(body.p2s), p2g: clean_(body.p2g),
    rank: rankOf_(body.rank),
    tel: telDigits_(body.tel),
  };
  d.p1 = fullName_(d.p1s, d.p1g);
  d.p2 = fullName_(d.p2s, d.p2g);
  const errors = [];
  const add = (key, message) => errors.push({ key, message });
  const [l1, l2] = ev ? ev.players : ['選手1', '選手2'];
  const name = (key, label, s, g) => {
    if (!s && !g) return add(key, `${label}のお名前を入力してください`);
    if (!s) return add(key, `${label}の姓を入力してください`);
    if (!g) return add(key, `${label}の名を入力してください`);
    if (s.length > 20 || g.length > 20) return add(key, '姓・名は、それぞれ20文字以内で入力してください');
    return true;
  };

  if (!ev) add('event', '出場種目を選んでください');
  if (!d.team) add('team', 'チーム名を入力してください');
  else if (d.team.length > 40) add('team', 'チーム名は40文字以内で入力してください');
  const ok1 = name('p1', l1, d.p1s, d.p1g) === true;
  if (name('p2', l2, d.p2s, d.p2g) === true && ok1 && normKey_(d.p1) === normKey_(d.p2)) add('p2', `${l1}と同じお名前になっています`);
  if (!RANK_OPTIONS.includes(d.rank)) add('rank', clean_(body.rank) ? 'ランクは1つ、または隣り合う2つを選んでください' : 'ランクを選んでください');
  if (!clean_(body.tel)) add('tel', '代表者の電話番号を入力してください');
  else if (!/^\d{10,11}$/.test(d.tel)) add('tel', '電話番号は10〜11桁の数字で入力してください');
  if (isNew) {
    if (body.agreeFee !== true) add('agreeFee', '参加費・キャンセル料の内容を確認して、チェックを入れてください');
    if (body.agreePrivacy !== true) add('agreePrivacy', '個人情報の取り扱いを確認して、チェックを入れてください');
  }
  if (errors.length) fail_('invalid', `入力内容をご確認ください（${errors.length}か所）`, { errors });
  return d;
}

/* ランク：「A」「a」「AB」「B・A」「A〜B」→ 並べて「A」「AB」。隣り合わない・3つ以上は、そのまま返して入力エラーにする */
function rankOf_(v) {
  const letters = [...new Set(nfkc_(v).toUpperCase().replace(/[^A-D]/g, '').split(''))].sort();
  return letters.join('');
}

/* 入力内容を申込一覧の1行（配列）に入れる */
function putEntry_(row, d) {
  row[COL.event] = d.ev.name;
  row[COL.team] = d.team;
  row[COL.p1s] = d.p1s;
  row[COL.p1g] = d.p1g;
  row[COL.p2s] = d.p2s;
  row[COL.p2g] = d.p2g;
  row[COL.tel] = d.tel;
  row[COL.rank] = d.rank;
}

/* ─────────────────────────────
   重複チェック（仕様書 4.5）。同じ大会の、取消以外の申し込みと比べる
   ① 同じLINEアカウントの申し込みに同じ選手 → blocked（送信不可）
   ② 選手2人（順不同）＋チーム名が一致 → suspects（確認ダイアログ。送信されたら「重複の疑い」）
   ③ ②以外で同じ選手名が別のチームに → nameDups（送信は止めず「名前重複」）
───────────────────────────── */
function dupCheck_(ctx, t, d, userId, selfId) {
  const others = ctx.entries.filter(x => x.tid === t.id && x.status !== ST_CANCEL && x.id !== selfId);
  const names = [normKey_(d.p1), normKey_(d.p2)];
  const namesOf = x => [normKey_(p1Of_(x.r)), normKey_(p2Of_(x.r))];

  const errors = [];
  if (userId) {
    others.filter(x => ownerId_(ctx, x.id) === userId).forEach(x => {
      ['p1', 'p2'].forEach((k, i) => {
        if (namesOf(x).includes(names[i]) && !errors.some(e => e.key === k)) {
          errors.push({ key: k, message: `${d[k]}さんは、この大会に申込済みです` });
        }
      });
    });
  }
  if (errors.length) fail_('blocked', errors.map(e => e.message).join('\n'), { errors });

  const pair = pairKey_(d.p1, d.p2);
  const team = normKey_(d.team);
  const suspects = others.filter(x => pairKey_(p1Of_(x.r), p2Of_(x.r)) === pair && normKey_(x.r[COL.team]) === team);
  const nameDups = others.filter(x => !suspects.includes(x) && namesOf(x).some(n => names.includes(n)));
  return { suspects, nameDups };
}

/* ②の確認ダイアログ用。他人の申し込みなので、チーム名・選手名・受付日だけを返す */
function needsConfirm_(suspects) {
  const matches = suspects.map(x => ({
    team: String(x.r[COL.team]),
    p1: p1Of_(x.r),
    p2: p2Of_(x.r),
    at: x.r[COL.at] instanceof Date ? mdJa_(x.r[COL.at]) : '',
  }));
  return {
    response: {
      result: 'needs_confirm',
      message: 'すでに同じチームの申し込みがあります',
      matches,
      lines: matches.map(m => `チーム「${m.team}」（${m.p1}・${m.p2}）${m.at ? m.at + 'に' : ''}受付済み`),
    },
  };
}

/* ③：相手の行にも「名前重複」を付けて、運営が両方を見比べられるようにする */
function flagNameDups_(ctx, list) {
  list.forEach(x => { if (x.r[COL.nameDup] !== true) ctx.entrySh.getRange(x.row, COL.nameDup + 1).setValue(true); });
}

/* ─────────────────────────────
   定員とキャンセル待ち（仕様書 4.10）
───────────────────────────── */
function counts_(ctx, tid, evKey, excludeId) {
  let confirmed = 0, waiting = 0;
  ctx.entries.forEach(x => {
    if (x.tid !== tid || !x.ev || x.ev.key !== evKey || x.id === excludeId) return;
    if (x.status === ST_OK) confirmed++;
    else if (x.status === ST_WAIT) waiting++;
  });
  return { confirmed, waiting };
}

/* 空き枠＝定員 − 参加確定 − キャンセル待ち（キャンセル待ちがいるあいだは、空いた枠を繰り上げ用に確保する） */
function freeOf_(t, evKey, c) {
  return Math.max((t.caps[evKey] || 0) - c.confirmed - c.waiting, 0);
}

/* キャンセル待ちの並び（キャンセル待ち登録日時の古い順。空欄なら受付日時） */
function waitList_(ctx, tid, evKey, excludeId) {
  const key = x => (x.r[COL.waitAt] instanceof Date ? x.r[COL.waitAt].getTime()
    : x.r[COL.at] instanceof Date ? x.r[COL.at].getTime() : Number.MAX_SAFE_INTEGER);
  return ctx.entries
    .filter(x => x.tid === tid && x.ev && x.ev.key === evKey && x.status === ST_WAIT && x.id !== excludeId)
    .sort((a, b) => key(a) - key(b) || a.row - b.row);
}

/* ─────────────────────────────
   シートの読み込み
───────────────────────────── */
function load_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const id = ss.getId();

  // シートの読み込みは Sheets API でまとめて行う（SpreadsheetApp で1タブずつ読むと、1回ごとに0.2秒ほどかかるため）
  let data, confVals;
  try {
    data = Sheets.Spreadsheets.Values.batchGet(id, {
      ranges: ["'大会'!A1:L", "'申込一覧'!A1:Y", "'非公開'!A1:C", "'保存内容'!A1:I"],
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'SERIAL_NUMBER',
    }).valueRanges.map(v => v.values || []);
    // 設定は「9:00」などを表示どおりの文字で読む
    confVals = Sheets.Spreadsheets.Values.get(id, "'設定'!A1:B", { valueRenderOption: 'FORMATTED_VALUE' }).values || [];
  } catch (err) {
    console.error('シートを読めませんでした', err && err.message);
    fail_('error', 'スプレッドシートの初期設定がまだです。');
  }
  const [tourVals, entryVals, privVals, savedVals] = data;

  checkColumns_(entryVals[0] || []);
  const tours = readTournaments_(tourVals.map(r => fromApi_(r, TOURNAMENT_HEADERS.length, [0, 2, 3])));
  const entries = readEntries_(entryVals.map(r => fromApi_(r, ENTRY_WRITE_COLS, ENTRY_DATE_COLS)));
  const owners = {};
  const byToken = {};
  privVals.slice(1).forEach(r => {
    const pid = String(r[0] == null ? '' : r[0]).trim();
    if (!pid) return;
    const o = { id: pid, userId: String(r[1] == null ? '' : r[1]).trim(), token: String(r[2] == null ? '' : r[2]).trim() };
    owners[pid] = o;
    if (o.token) byToken[o.token] = o;
  });
  const conf = {};
  confVals.slice(1).forEach(r => {
    const k = String(r[0] || '').trim();
    if (k && !(k in conf)) conf[k] = String(r[1] || '').trim();
  });

  // 書き込みに使うシートは、使うときに取りに行く
  const sheets = {};
  const sheet = name => sheets[name] || (sheets[name] = ss.getSheetByName(name));
  return {
    ss, conf, tours, entries, owners,
    // 最後の行（追記する位置）。読み込んだデータから求めて、シートに聞きに行く回数を減らす
    entryLast: entries.reduce((m, x) => Math.max(m, x.row), 1),
    privLast: Math.max(privVals.length, 1),
    savedRows: savedVals.slice(1).map(r => fromApi_(r, 9, [])),
    get tourSh() { return sheet('大会'); },
    get entrySh() { return sheet('申込一覧'); },
    get privSh() { return sheet('非公開'); },
    get savedSh() { return sheet('保存内容'); },
    get histSh() { return sheet('変更履歴'); },
    tourById: tid => tours.find(t => t.id === tid) || null,
    ownerByToken: tok => (tok && Object.prototype.hasOwnProperty.call(byToken, tok) ? byToken[tok] : null),
  };
}

/* Sheets API の1行 → SpreadsheetApp の getValues と同じ形（長さをそろえ、日付の列は Date に） */
function fromApi_(row, n, dateCols) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = row[i];
    out.push(v === undefined || v === null ? '' : dateCols.includes(i) && typeof v === 'number' ? serialToDate_(v) : v);
  }
  return out;
}

/* スプレッドシートの日付のシリアル値（日本時間）→ Date */
function serialToDate_(serial) {
  return new Date(Math.round((serial - 25569) * 864e5) - 9 * 3600e3);
}

/* 申込一覧の見出しが想定どおりか（列の入れ替えで別の列に書き込まないように） */
function checkColumns_(head) {
  const bad = Object.keys(COL).filter(k => String(head[COL[k]]).trim() !== COL_HEADERS[k] || ENTRY_HEADERS[COL[k]] !== COL_HEADERS[k]);
  if (bad.length) {
    console.error('申込一覧の列が想定と違います', bad.map(k => `${k}: ${head[COL[k]]}`));
    fail_('error', '申し込みを受け付けられない状態です。運営にお問い合わせください。');
  }
}

/* 大会タブの値（見出し行を含む）→ 大会の一覧 */
function readTournaments_(vals) {
  const seen = {};
  return vals.slice(1)
    .filter(r => r[0] instanceof Date)
    .map(r => {
      const date = r[0];
      const deadline = r[3] instanceof Date ? r[3] : r[2] instanceof Date ? r[2] : new Date(date.getTime() - 7 * 864e5);
      return {
        id: dateKey_(date), date, deadline, deadlineKey: dateKey_(deadline),
        feeFrom: new Date(date.getTime() - (FEE_DAYS - 1) * 864e5),
        feeFromKey: dateKey_(new Date(date.getTime() - (FEE_DAYS - 1) * 864e5)),
        caps: { wd: Number(r[4]) || 0, mix: Number(r[5]) || 0 },
        venue: String(r[10] || '').trim(),
        public: r[11] === true,
      };
    })
    .filter(t => (seen[t.id] ? false : (seen[t.id] = true)))   // 同じ日付が2行あれば上の行を使う
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/* 申込一覧の値（見出し行を含む）→ 申し込みの一覧。row はシートの行番号 */
function readEntries_(vals) {
  return vals.slice(1)
    .map((r, i) => ({
      row: i + 2,
      r: r.slice(0, ENTRY_WRITE_COLS),
      id: String(r[COL.id]).trim(),
      tid: toDateKey_(r[COL.tid]),
      ev: evByName_(String(r[COL.event]).trim()),
      status: String(r[COL.status]).trim(),
    }))
    .filter(x => x.id);
}

function savedOf_(ctx, userId) {
  const out = {};
  ctx.savedRows.forEach(r => {
    if (String(r[0]) !== userId) return;
    const ev = evByName_(String(r[1]));
    if (ev) out[ev.key] = { team: String(r[2]), p1s: String(r[3]), p1g: String(r[4]), p2s: String(r[5]), p2g: String(r[6]), rank: String(r[7]), tel: String(r[8]) };
  });
  return out;
}

function addHistory_(ctx, id, who, changes, now) {
  if (!changes.length) return;
  const rows = changes.map(c => [now, id, who, c.label, c.before, c.after]);
  const sh = ctx.histSh;   // 変更履歴には数式やチェックボックスがないので getLastRow で足りる
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 6).setValues(rows);
}

/* ─────────────────────────────
   返す形
───────────────────────────── */
function visibleTournaments_(ctx, today) {
  return ctx.tours.filter(t => t.public && today <= t.id);   // 開催日の翌日0時からサイトに出さない
}

/* 残りが基準以下のときだけ数を返す。それより多いときは「受付中」だけ（画面に出さない数を通信にも乗せない） */
function publicTournament_(ctx, t, today) {
  const few = Number(ctx.conf['残り枠を数で見せる基準（組）']) || 10;
  const closed = today > t.deadlineKey;
  return {
    id: t.id,
    dateJa: dateJa_(t.date),
    wd: weekdayEn_(t.date),
    deadline: t.deadlineKey,
    deadlineJa: dateJa_(t.deadline),
    feeFrom: t.feeFromKey,            // この日からの取り消しはキャンセル料がかかる（参加確定のとき）
    feeFromJa: mdJa_(t.feeFrom),
    feeNow: today >= t.feeFromKey,
    status: closed ? 'closed' : 'open',
    venue: t.venue,
    events: EVENT_DEFS.map(ev => {
      const base = { key: ev.key, name: ev.name, players: ev.players };
      if (closed) return Object.assign(base, { state: 'closed' });
      const left = freeOf_(t, ev.key, counts_(ctx, t.id, ev.key, null));
      // 定員（cap）は残りが少ないときだけ返す（カードの残り枠のバーに使う）
      if (left === 0) return Object.assign(base, { state: 'full', cap: t.caps[ev.key] });
      if (left <= few) return Object.assign(base, { state: 'few', left, cap: t.caps[ev.key] });
      return Object.assign(base, { state: 'open' });
    }),
  };
}

function entryView_(ctx, x) {
  const r = x.r;
  const waiting = x.status === ST_WAIT;
  return {
    id: x.id,
    tid: x.tid,
    event: x.ev ? x.ev.key : '',
    eventName: x.ev ? x.ev.name : String(r[COL.event]),
    team: String(r[COL.team]),
    p1s: String(r[COL.p1s]), p1g: String(r[COL.p1g]),
    p2s: String(r[COL.p2s]), p2g: String(r[COL.p2g]),
    p1: p1Of_(r),
    p2: p2Of_(r),
    rank: String(r[COL.rank]),
    tel: String(r[COL.tel]),
    status: waiting ? 'waiting' : 'confirmed',
    waitNo: waiting && x.ev ? waitList_(ctx, x.tid, x.ev.key, null).findIndex(w => w.id === x.id) + 1 : 0,
    changed: r[COL.changedAt] instanceof Date,
  };
}

function commonInfo_(conf) {
  const out = {};
  Object.keys(COMMON_KEYS).forEach(k => { out[k] = conf[COMMON_KEYS[k]] || ''; });
  return out;
}

function feeYen_(conf) {
  return Number(String(conf['参加費（円）'] || '').replace(/[^\d]/g, '')) || 2400;
}

/* ─────────────────────────────
   部品
───────────────────────────── */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) fail_('busy', '混み合っています。少し時間をおいて、もう一度お試しください。');
  try { return fn(); } finally { lock.releaseLock(); }
}

/* 申込ID：A0001 から順番。申込一覧と非公開の両方を見て、いちばん大きい番号の次（行を消されても重ならない） */
function nextId_(ctx) {
  let max = 0;
  const scan = id => { const m = /^A(\d+)$/.exec(id); if (m) max = Math.max(max, Number(m[1])); };
  ctx.entries.forEach(x => scan(x.id));
  Object.keys(ctx.owners).forEach(scan);
  return 'A' + String(max + 1).padStart(4, '0');
}

function newToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function ownerId_(ctx, id) {
  return ctx.owners[id] ? ctx.owners[id].userId : '';
}

/* 正規化（仕様書 4.4）：NFKC で全角英数字・全角スペースを半角に、連続スペースを1つに、前後の空白を削除 */
function nfkc_(s) {
  s = s == null ? '' : String(s);
  try { return s.normalize('NFKC'); } catch (e) {
    return s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
  }
}
function clean_(s) { return nfkc_(s).replace(/\s+/g, ' ').trim(); }
/* 照合用：スペースを無視し、大文字小文字を区別しない */
function normKey_(s) { return nfkc_(s).replace(/\s+/g, '').toLowerCase(); }
function telDigits_(s) { return nfkc_(s).replace(/\D/g, ''); }
function pairKey_(a, b) { return [normKey_(a), normKey_(b)].sort().join('|'); }

function todayKey_() { return dateKey_(new Date()); }

/* シートの開催日（日付、または 2026/11/30 のような文字）→ 'yyyy-MM-dd' */
function toDateKey_(v) {
  if (v instanceof Date) return dateKey_(v);
  const m = /^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/.exec(String(v).trim());
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

const WEEK_JA = ['日', '月', '火', '水', '木', '金', '土'];
const WEEK_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
function weekIndex_(d) { return Number(Utilities.formatDate(d, 'Asia/Tokyo', 'u')) % 7; }   // 0=日
function weekdayEn_(d) { return WEEK_EN[weekIndex_(d)]; }
/* 2026年11月30日（月）。祝日の表示（月・祝）は要確認のため、まだ付けない */
function dateJa_(d) {
  return Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy年M月d日') + `（${WEEK_JA[weekIndex_(d)]}）`;
}
function mdJa_(d) { return Utilities.formatDate(d, 'Asia/Tokyo', 'M月d日'); }
