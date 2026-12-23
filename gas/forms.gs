/**
 * 段階5：LINEを使わない申し込みと、運営の作業を助ける仕組み
 *
 *  ・メールの申込フォーム（Googleフォーム）…回答を申込一覧に転記する（仕様書 4.11）
 *  ・お問い合わせフォーム（Googleフォーム）…回答はスプレッドシートの「お問い合わせ」タブに入る（4.12）
 *  ・申し込みを手入力で追加（メニュー＋入力画面）…電話・SMS・会場・メールで受けた申し込み（5.5）
 *  ・新しい申し込みを1日1回まとめて運営に送る（設定タブで切り替え。4.14）
 *
 * フォームは メニュー「フォームを作る」で作る（何度実行しても、作り直さずに整え直すだけ）。
 * フォームのIDはスクリプト プロパティに入れる（秘密ではないが、シートを触っても壊れないように）。
 * 1時間ごとのトリガーで、フォームの「参加する大会」の選択肢を大会タブに合わせ、まとめ通知を送る。
 */

const FORM_KEYS = { entry: 'ENTRY_FORM_ID', contact: 'CONTACT_FORM_ID', items: 'ENTRY_FORM_ITEMS', version: 'ENTRY_FORM_VERSION' };
const ENTRY_FORM_VERSION = '2';   // 質問の作りを変えたら上げる（「フォームを作る」で、URLはそのまま質問だけ作り直す）
const CONTACT_SHEET = 'お問い合わせ';
const TRIGGER_FNS = ['onEntryFormSubmit', 'onContactFormSubmit', 'hourlyJob', 'onSheetEdit'];
// ランクの選択肢（メールフォーム・手入力）。先頭の英字が値になる
const RANK_CHOICES = ['A', 'AB（AとBのあいだ）', 'B', 'BC（BとCのあいだ）', 'C', 'CD（CとDのあいだ）', 'D'];

/* ─────────────────────────────
   メニュー：フォームを作る
───────────────────────────── */
function setupForms() {
  if (!ownerOnly_()) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('申込一覧')) return alert_('先にメニュー「初期設定」を実行してください。');
  const props = PropertiesService.getScriptProperties();

  const contact = openForm_(props.getProperty(FORM_KEYS.contact)) || createContactForm_(ss);
  props.setProperty(FORM_KEYS.contact, contact.getId());
  let entry = openForm_(props.getProperty(FORM_KEYS.entry));
  if (!entry) entry = createEntryForm_(contact);
  else if (props.getProperty(FORM_KEYS.version) !== ENTRY_FORM_VERSION) buildEntryItems_(entry, contact);   // 古い作りのフォーム
  props.setProperty(FORM_KEYS.entry, entry.getId());
  [entry, contact].forEach(publish_);
  applyDoneMessages_(entry, contact);

  // トリガーは毎回作り直す（同じものが増えないように、先に消す）
  ScriptApp.getProjectTriggers()
    .filter(t => TRIGGER_FNS.includes(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onEntryFormSubmit').forForm(entry).onFormSubmit().create();
  ScriptApp.newTrigger('onContactFormSubmit').forForm(contact).onFormSubmit().create();
  ScriptApp.newTrigger('hourlyJob').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('onSheetEdit').forSpreadsheet(ss).onEdit().create();   // 運営がシートで「取消」にしたとき

  // サイトのボタンのリンク先（APIが設定タブから読んで返す）
  setSetting_('メールの申込フォームのURL', entry.getPublishedUrl());
  setSetting_('お問い合わせフォームのURL', contact.getPublishedUrl());

  const open = refreshEntryForm_();
  alert_([
    'フォームを用意しました。',
    '',
    '・メールの申込フォーム：' + entry.getPublishedUrl(),
    '・お問い合わせフォーム：' + contact.getPublishedUrl(),
    '',
    open ? `メールの申込フォームで選べる大会：${open}件` : '⚠ いま受付中の大会がないため、メールの申込フォームは「受付停止」にしています（大会を足すと、1時間以内に自動で受付を始めます）。',
    '',
    'このあと、手順書（GUIDE.md）の I-3 で「回答のコピーを送る」設定をオンにしてください。',
  ].join('\n'));
}

/* 送信後の画面の文。フォームにはボタンを置けないので、サイトのURL（設定タブ）を書いてリンクにする。
   「フォームを作る」を実行するたびに入れ直す（サイトのURLを本番に変えたときも、これで追いつく） */
function applyDoneMessages_(entry, contact) {
  const site = confOnly_()['サイトのURL'] || 'https://studio-yue.github.io/bears-cup/';
  const back = `\n\n▼ベアーズカップのサイトに戻る\n${site}`;
  entry.setConfirmationMessage('お申し込みを受け付けました。入力したメールアドレスに申込内容の控えをお送りします。\n定員を超えていた場合は、キャンセル待ちとして運営からご連絡します。' + back);
  contact.setConfirmationMessage('お問い合わせを受け付けました。運営からメールでお返事します。' + back);
}

function openForm_(id) {
  if (!id) return null;
  try { return FormApp.openById(id); } catch (e) { return null; }
}

/* 新しく作ったフォームは「公開」しないと回答できないことがあるため、公開にする（その仕組みがない環境では何もしない） */
function publish_(form) {
  try { if (typeof form.setPublished === 'function' && !form.isPublished()) form.setPublished(true); } catch (e) { /* 古い環境 */ }
}

function collectEmail_(form) {
  try { form.setEmailCollectionType(FormApp.EmailCollectionType.RESPONDER_INPUT); }
  catch (e) { form.setCollectEmail(true); }
}

/* ── メールの申込フォーム ── */
function createEntryForm_(contact) {
  const form = FormApp.create('ベアーズカップ 参加申込フォーム（メール）');
  collectEmail_(form);
  form.setAllowResponseEdits(false);
  form.setLimitOneResponsePerUser(false);
  form.setShowLinkToRespondAgain(true);
  form.setProgressBar(false);
  buildEntryItems_(form, contact);
  return form;
}

/* 説明と質問を作る（すでにある質問は消して作り直す。URL・回答の記録はそのまま） */
function buildEntryItems_(form, contact) {
  form.setDescription([
    'LINEをお持ちでない方の参加申込フォームです。',
    'ダブルスは、ペアのどちらか1名（代表者）がお申し込みください。',
    '',
    '送信後、入力したメールアドレスに申込内容の控えが届きます。',
    '定員を超えた場合はキャンセル待ちでの受付となり、運営からご連絡します。',
    '申し込み後の変更・取り消しは、お問い合わせフォームからご連絡ください。',
    contact.getPublishedUrl(),
  ].join('\n'));
  form.getItems().forEach(it => form.deleteItem(it));

  const items = {};
  const tour = form.addListItem().setTitle('参加する大会').setHelpText('受付中の大会から選んでください').setRequired(true);
  tour.setChoiceValues(['（受付中の大会はありません）']);   // 選択肢は refreshEntryForm_ で入れ直す
  items.tour = tour.getId();

  items.event = form.addMultipleChoiceItem().setTitle('出場種目').setRequired(true)
    .setChoiceValues(EVENT_DEFS.map(e => e.name)).getId();

  const text = (title, help, max) => {
    const it = form.addTextItem().setTitle(title).setRequired(true);
    if (help) it.setHelpText(help);
    if (max) it.setValidation(FormApp.createTextValidation().requireTextLengthLessThanOrEqualTo(max)
      .setHelpText(`${max}文字以内で入力してください`).build());
    return it.getId();
  };
  items.team = text('チーム名', '出場ペアとしてのチーム名を1つ（例：チーム卓球）', 40);
  items.p1s = text('選手1の姓', '女子ダブルスは女子選手1、ミックスダブルスは男子選手（例：卓球）', 20);
  items.p1g = text('選手1の名', '（例：太郎）', 20);
  items.p2s = text('選手2の姓', '女子ダブルスは女子選手2、ミックスダブルスは女子選手（例：卓球）', 20);
  items.p2g = text('選手2の名', '（例：花子）', 20);
  items.rank = form.addMultipleChoiceItem().setTitle('ランク').setRequired(true)
    .setHelpText('A：上級者 〜 D：初心者（目安）の自己申告です。あいだの場合は「AB」などを選んでください。これまでの成績などから、運営がランクを調整して対戦を組む場合があります')
    .setChoiceValues(RANK_CHOICES).getId();
  const tel = form.addTextItem().setTitle('代表者の電話番号').setRequired(true).setHelpText('ハイフンはあってもなくても大丈夫です');
  tel.setValidation(FormApp.createTextValidation()
    .requireTextMatchesPattern('^[-－ー‐ 　()（）]*([0-9０-９][-－ー‐ 　()（）]*){10,11}$')
    .setHelpText('電話番号は10〜11桁の数字で入力してください').build());
  items.tel = tel.getId();

  items.agreeFee = form.addCheckboxItem().setTitle('参加費・キャンセル料').setRequired(true)
    .setHelpText('参加費は1チームにつき2,400円です。当日会場でお支払いください。開催日の6日前から当日まで（開催日を含めて7日以内）のキャンセルは、参加費の100%のキャンセル料がかかります。')
    .setChoiceValues(['確認しました']).getId();
  items.agreePrivacy = form.addCheckboxItem().setTitle('個人情報の取り扱い').setRequired(true)
    .setHelpText([
      '取得する情報：チーム名、選手のお名前、ランク、代表者の電話番号、メールアドレス',
      '利用目的：大会の受付・組み合わせの作成・当日の運営、申込内容の確認や変更のご連絡、緊急時のご連絡',
      '第三者への提供：法令に基づく場合を除き、ご本人の同意なく第三者に提供しません',
      '管理：ベアーズカップ運営委員会の担当者のみが確認できる形で管理します',
    ].join('\n'))
    .setChoiceValues(['個人情報の取り扱いに同意します']).getId();

  // 質問の文言を運営が直しても転記が壊れないように、項目はIDで覚えておく
  const props = PropertiesService.getScriptProperties();
  props.setProperty(FORM_KEYS.items, JSON.stringify(items));
  props.setProperty(FORM_KEYS.version, ENTRY_FORM_VERSION);
}

/* ── お問い合わせフォーム（回答はこのスプレッドシートの「お問い合わせ」タブに入る） ── */
function createContactForm_(ss) {
  const form = FormApp.create('ベアーズカップ お問い合わせ');
  form.setDescription('大会内容に関するご質問・メールで申し込んだ方の変更や取り消しは、こちらからご連絡ください。運営からメールでお返事します。');
  collectEmail_(form);
  form.addMultipleChoiceItem().setTitle('カテゴリ').setRequired(true).setChoiceValues(['大会について', 'その他']);
  form.addParagraphTextItem().setTitle('お問い合わせ内容').setRequired(true)
    .setHelpText('メールで申し込んだ方の変更・取り消しは、開催日・チーム名・代表者のお名前も書いてください');

  const before = ss.getSheets().map(s => s.getSheetId());
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  SpreadsheetApp.flush();
  const made = ss.getSheets().find(s => !before.includes(s.getSheetId()));
  if (made && !ss.getSheetByName(CONTACT_SHEET)) made.setName(CONTACT_SHEET);
  return form;
}

/* ─────────────────────────────
   メールの申込フォーム：選択肢の更新と、回答の転記
───────────────────────────── */

/* 「参加する大会」の選択肢を、受付中（公開・締切前）の大会に合わせる。なければフォームを受付停止に。戻り値：選べる大会の数 */
function refreshEntryForm_() {
  const form = openForm_(PropertiesService.getScriptProperties().getProperty(FORM_KEYS.entry));
  const items = entryFormItems_();
  if (!form || !items) return 0;
  const ctx = load_();
  const today = todayKey_();
  const labels = visibleTournaments_(ctx, today).filter(t => today <= t.deadlineKey).map(t => dateJa_(t.date));

  const item = form.getItemById(items.tour);
  if (!item) return 0;
  const list = item.asListItem();
  if (labels.length) {
    const now = list.getChoices().map(c => c.getValue());
    if (now.join('|') !== labels.join('|')) list.setChoiceValues(labels);
  }
  const accepting = labels.length > 0;
  if (form.isAcceptingResponses() !== accepting) {
    form.setAcceptingResponses(accepting);
    if (!accepting) form.setCustomClosedFormMessage('現在、申し込みを受け付けている大会はありません。次の大会の受付開始までお待ちください。');
  }
  return labels.length;
}

function entryFormItems_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(FORM_KEYS.items) || 'null'); } catch (e) { return null; }
}

/* メニュー：メールの申込フォームの大会を今すぐ更新（ふだんは1時間ごとに自動） */
function refreshEntryFormMenu() {
  if (!PropertiesService.getScriptProperties().getProperty(FORM_KEYS.entry)) return alert_('先にメニュー「フォームを作る」を実行してください。');
  const n = refreshEntryForm_();
  alert_(n ? `メールの申込フォームを更新しました（選べる大会：${n}件）。` : 'いま受付中の大会がないため、メールの申込フォームを「受付停止」にしました。');
}

/* トリガー：メールの申込フォームに回答が届いたとき */
function onEntryFormSubmit(e) {
  let a = null;
  try {
    a = entryAnswers_(e.response);
    addOfflineEntry_(a, false);
  } catch (err) {
    console.error('メールの申し込みを転記できませんでした', err && err.stack ? err.stack : err);
    const why = err instanceof ApiError ? err.payload.message : '処理中のエラー';
    try {
      pushToAdmin_(confOnly_(), [
        '【運営】⚠ メールの申し込みを申込一覧に入れられませんでした', '',
        `理由：${why}`,
        a ? `内容：${a.tourLabel || '大会不明'}・${a.eventName || ''}・チーム「${a.team || ''}」（${a.email || 'メールアドレス不明'}）` : '',
        '', 'メールの申込フォームの「回答」を確認して、メニュー「申し込みを手入力で追加」から入れてください。',
      ].filter(l => l !== null).join('\n'));
    } catch (e2) { console.error(e2); }
  }
}

/* フォームの回答 → 申し込みの内容 */
function entryAnswers_(response) {
  const items = entryFormItems_() || {};
  const byId = {};
  response.getItemResponses().forEach(r => { byId[r.getItem().getId()] = r.getResponse(); });
  const one = k => { const v = byId[items[k]]; return Array.isArray(v) ? v.join('') : v == null ? '' : String(v); };
  const tourLabel = one('tour');
  const m = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(tourLabel);
  const ev = evByName_(one('event').trim());
  return {
    tid: m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '',
    tourLabel,
    event: ev ? ev.key : '',
    eventName: one('event'),
    team: one('team'), p1s: one('p1s'), p1g: one('p1g'), p2s: one('p2s'), p2g: one('p2g'),
    rank: (/^[A-D]+/.exec(one('rank').trim()) || [''])[0], tel: one('tel'),
    email: String(response.getRespondentEmail() || '').trim(),
    route: 'メール',
  };
}

/* ─────────────────────────────
   LINE 以外の申し込みを申込一覧に入れる（メールフォーム・手入力で共通）
   ・定員の判定は LINE と同じ（空きがなければキャンセル待ち）
   ・重複チェックは①②③すべてフラグを付けるだけ（その場で確認できないため。仕様書 4.11・5.5）
   strict：true なら入力エラーで止める（手入力）。false なら問題があっても入れて、運営に知らせる（メールフォーム）
───────────────────────────── */
function addOfflineEntry_(x, strict) {
  const done = withLock_(() => {
    const ctx = load_();
    const today = todayKey_();
    const t = ctx.tourById(String(x.tid || ''));
    if (!t) fail_('closed', 'その開催日の大会が「大会」タブにありません。');
    if (today > t.id) fail_('closed', '開催日を過ぎた大会には追加できません。');

    const warns = [];
    if (x.route === 'メール') {
      if (today > t.deadlineKey) warns.push('申込締切のあとに届いた申し込みです。受け付けるか確かめてください');
      if (!t.public) warns.push('「公開」を外している大会への申し込みです');
    }
    let d;
    // 手入力：LINEなどで集めた申し込みは電話番号や名が分からないことがあるので、空欄でも入れる（あとで分かったら申込一覧で直す）
    const blank = {};
    if (strict) {
      if (!clean_(x.tel)) { blank.tel = true; warns.push('電話番号なし（分かったら申込一覧で入れてください）'); }
      ['p1g', 'p2g'].forEach(k => { if (clean_(x[k + '']) === '' && clean_(x[k.slice(0, 2) + 's'])) blank[k] = true; });
      if (blank.p1g || blank.p2g) warns.push('名なし（分かったら申込一覧で入れてください）');
      x = Object.assign({}, x, blank.tel ? { tel: '0000000000' } : {}, blank.p1g ? { p1g: '名1' } : {}, blank.p2g ? { p2g: '名2' } : {});
    }
    try {
      d = validate_(x, false);
      if (blank.tel) d.tel = '';
      if (blank.p1g) { d.p1g = ''; d.p1 = d.p1s; }
      if (blank.p2g) { d.p2g = ''; d.p2 = d.p2s; }
    } catch (err) {
      if (strict || !(err instanceof ApiError) || err.payload.result !== 'invalid') throw err;
      // メールフォームは送り直してもらえないので、そのまま入れて運営に確かめてもらう
      d = {
        ev: evByKey_(x.event), team: clean_(x.team), rank: rankOf_(x.rank), tel: telDigits_(x.tel),
        p1s: clean_(x.p1s), p1g: clean_(x.p1g), p2s: clean_(x.p2s), p2g: clean_(x.p2g),
      };
      d.p1 = fullName_(d.p1s, d.p1g);
      d.p2 = fullName_(d.p2s, d.p2g);
      if (!d.ev) fail_('invalid', '出場種目が読み取れませんでした。');
      warns.push('入力内容に問題があります：' + err.payload.errors.map(e => e.message).join('／'));
    }

    // ①：同じ大会に同じ選手がいれば、確認できないので「名前重複」として知らせる（dupCheck_ の③に入る）
    const dup = dupCheck_(ctx, t, d, null, null);
    const c = counts_(ctx, t.id, d.ev.key, null);
    const waiting = freeOf_(t, d.ev.key, c) === 0;
    const now = new Date();
    const id = nextId_(ctx);

    const row = new Array(ENTRY_WRITE_COLS).fill('');
    row[COL.id] = id;
    row[COL.at] = now;
    row[COL.tid] = t.date;
    row[COL.event] = d.ev.name;
    putEntry_(row, d);
    row[COL.status] = waiting ? ST_WAIT : ST_OK;
    row[COL.paid] = false;
    row[COL.waitAt] = waiting ? now : '';
    row[COL.dup] = dup.suspects.length > 0;
    row[COL.nameDup] = dup.nameDups.length > 0;
    row[COL.route] = ROUTES.includes(x.route) ? x.route : '';
    row[COL.email] = String(x.email || '').trim().slice(0, 200);
    ctx.entrySh.getRange(ctx.entryLast + 1, 1, 1, ENTRY_WRITE_COLS).setValues([row]);
    flagNameDups_(ctx, dup.nameDups);
    SpreadsheetApp.flush();

    const waitNo = waiting ? c.waiting + 1 : 0;
    return {
      response: { result: 'ok', id, status: waiting ? 'waiting' : 'confirmed', waitNo, warns, dup: dup.suspects.length > 0, nameDup: dup.nameDups.length > 0 },
      notice: {
        kind: 'offline', ctx, t, id, d, waitNo, dup, warns, route: x.route,
        counts: { confirmed: c.confirmed + (waiting ? 0 : 1), waiting: c.waiting + (waiting ? 1 : 0), cap: t.caps[d.ev.key] },
      },
    };
  });
  return finish_(done);
}

/* ─────────────────────────────
   メニュー：申し込みを手入力で追加（電話・SMS・会場・メール）
───────────────────────────── */
function openManualEntry() {
  let tours;
  try {
    const ctx = load_();
    const today = todayKey_();
    tours = visibleTournaments_(ctx, today).concat(ctx.tours.filter(t => !t.public && today <= t.id))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map(t => ({ id: t.id, label: dateJa_(t.date) + (today > t.deadlineKey ? '（受付終了）' : '') + (t.public ? '' : '（非公開）') }));
  } catch (err) {
    return alert_(err instanceof ApiError ? err.payload.message : '大会を読み込めませんでした。');
  }
  if (!tours.length) return alert_('開催日が今日以降の大会がありません。先に「大会」タブに大会を足してください。');
  const html = HtmlService.createHtmlOutput(manualEntryHtml_(tours)).setWidth(460).setHeight(640);
  SpreadsheetApp.getUi().showModalDialog(html, '申し込みを手入力で追加');
}

/* 入力画面から呼ばれる */
function addManualEntry(form) {
  try {
    const r = addOfflineEntry_(Object.assign({}, form, { email: String(form.email || '').trim() }), true);
    const st = r.status === 'waiting' ? `キャンセル待ち${r.waitNo}番目` : '参加確定';
    const notes = [];
    if (r.dup) notes.push('同じ選手2人＋チーム名の申し込みがすでにあります（重複の疑い）');
    if (r.nameDup) notes.push('同じ選手名が別のチームにもいます（名前重複）');
    return { result: 'ok', message: `申込ID ${r.id} で登録しました（${st}）。`, notes: notes.concat(r.warns || []) };
  } catch (err) {
    if (err instanceof ApiError) return err.payload;
    console.error(err && err.stack ? err.stack : err);
    return { result: 'error', message: '登録できませんでした。時間をおいて、もう一度お試しください。' };
  }
}

function manualEntryHtml_(tours) {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`;
  return `<!DOCTYPE html><html><head><base target="_top"><style>
  body{font-family:sans-serif;font-size:14px;margin:0;padding:4px 2px;color:#1a1a1a}
  label{display:block;margin:10px 0 4px;font-weight:bold}
  input,select{width:100%;box-sizing:border-box;font-size:14px;padding:6px}
  .row{display:flex;gap:12px}.row>div{flex:1}
  .radio{display:flex;gap:14px;flex-wrap:wrap}.radio label{font-weight:normal;margin:0;display:flex;gap:4px;align-items:center}
  .radio input{width:auto}
  .err{color:#c0392b;font-size:12px;min-height:0}
  #msg{margin-top:12px;padding:8px;border-radius:6px;display:none;white-space:pre-wrap}
  #msg.ok{display:block;background:#e7f6ec}#msg.ng{display:block;background:#fde2e2}
  button{margin-top:14px;padding:10px 16px;font-size:14px;font-weight:bold;border:0;border-radius:6px;background:#1a1a1a;color:#fff;cursor:pointer}
  button[disabled]{opacity:.5}
  .sub{background:#eee;color:#1a1a1a;font-weight:normal}
  .hint{color:#8a8a86;font-size:12px}
</style></head><body>
<form id="f" autocomplete="off">
  <label>大会</label><select name="tid">${tours.map(t => opt(t.id, t.label)).join('')}</select>
  <label>申込経路</label><div class="radio">
    ${['電話・SMS', '会場', 'メール'].map((r, i) => `<label><input type="radio" name="route" value="${r}"${i === 0 ? ' checked' : ''}>${r}</label>`).join('')}
  </div>
  <label>出場種目</label><div class="radio">
    ${EVENT_DEFS.map(e => `<label><input type="radio" name="event" value="${e.key}">${e.name}</label>`).join('')}
  </div><div class="err" data-err="event"></div>
  <label>チーム名</label><input name="team"><div class="err" data-err="team"></div>
  <label id="l1">選手1</label>
  <div class="row"><div><input name="p1s" placeholder="姓"></div><div><input name="p1g" placeholder="名（分からなければ空欄）"></div></div>
  <div class="err" data-err="p1"></div>
  <label id="l2">選手2</label>
  <div class="row"><div><input name="p2s" placeholder="姓"></div><div><input name="p2g" placeholder="名（分からなければ空欄）"></div></div>
  <div class="err" data-err="p2"></div>
  <label>ランク</label><div class="radio">
    ${RANK_OPTIONS.map(r => `<label><input type="radio" name="rank" value="${r}">${r}</label>`).join('')}
  </div><div class="err" data-err="rank"></div>
  <label>代表者の電話番号 <span class="hint">（分からなければ空欄で可）</span></label><input name="tel" inputmode="tel"><div class="err" data-err="tel"></div>
  <label>メールアドレス <span class="hint">（メールで受けたときだけ。なくても可）</span></label><input name="email" type="email">
  <p class="hint">定員を超えていれば、自動でキャンセル待ちになります。重複はフラグを付けるだけで、登録は止めません。</p>
  <button type="submit" id="go">登録する</button>
  <button type="button" class="sub" onclick="google.script.host.close()">閉じる</button>
</form>
<div id="msg"></div>
<script>
  const f = document.getElementById('f'), msg = document.getElementById('msg'), go = document.getElementById('go');
  const labels = ${JSON.stringify(Object.fromEntries(EVENT_DEFS.map(e => [e.key, e.players])))};
  f.addEventListener('change', e => {
    if (e.target.name !== 'event') return;
    const p = labels[e.target.value] || ['選手1', '選手2'];
    document.getElementById('l1').textContent = p[0]; document.getElementById('l2').textContent = p[1];
  });
  const val = n => { const el = f.elements[n]; return el ? (el.value || '') : ''; };
  f.addEventListener('submit', e => {
    e.preventDefault();
    document.querySelectorAll('[data-err]').forEach(x => x.textContent = '');
    msg.className = ''; go.disabled = true; go.textContent = '登録しています…';
    const data = {};
    ['tid', 'route', 'event', 'team', 'p1s', 'p1g', 'p2s', 'p2g', 'rank', 'tel', 'email'].forEach(n => data[n] = val(n));
    google.script.run.withSuccessHandler(r => {
      go.disabled = false; go.textContent = '登録する';
      if (r.result === 'ok') {
        msg.className = 'ok';
        msg.textContent = r.message + (r.notes && r.notes.length ? '\\n⚠ ' + r.notes.join('\\n⚠ ') : '') + '\\n続けて入力できます。';
        ['team', 'p1s', 'p1g', 'p2s', 'p2g', 'tel', 'email'].forEach(n => f.elements[n].value = '');
        f.querySelectorAll('input[name=rank]').forEach(x => x.checked = false);
      } else {
        (r.errors || []).forEach(x => { const el = document.querySelector('[data-err="' + x.key + '"]'); if (el) el.textContent = x.message; });
        msg.className = 'ng'; msg.textContent = r.message || '登録できませんでした。';
      }
    }).withFailureHandler(err => {
      go.disabled = false; go.textContent = '登録する';
      msg.className = 'ng'; msg.textContent = '登録できませんでした：' + (err && err.message ? err.message : err);
    }).addManualEntry(data);
  });
</script></body></html>`;
}

/* ─────────────────────────────
   お問い合わせ：届いたことだけを運営グループに知らせる（内容はシートで見る）
───────────────────────────── */
function onContactFormSubmit(e) {
  try {
    let cat = '';
    e.response.getItemResponses().forEach(r => { if (r.getItem().getTitle() === 'カテゴリ') cat = String(r.getResponse()); });
    pushToAdmin_(confOnly_(), [
      '【運営】お問い合わせが届きました', '',
      `カテゴリ：${cat || '－'}`,
      `スプレッドシートの「${CONTACT_SHEET}」タブで内容を確認して、メールでお返事してください。`,
    ].join('\n'));
  } catch (err) {
    console.error('お問い合わせの通知に失敗', err && err.stack ? err.stack : err);
  }
}

/* ─────────────────────────────
   1時間ごと：フォームの大会の更新と、まとめ通知
───────────────────────────── */
function hourlyJob() {
  try { refreshEntryForm_(); } catch (err) { console.error('フォームの更新に失敗', err && err.stack ? err.stack : err); }
  syncTourTabsQuiet_();
  try { cleanBracketPrints_(); } catch (err) { console.error('組み合わせ表の片付けに失敗', err && err.stack ? err.stack : err); }
  try { sendFeeRemindersIfDue_(new Date()); } catch (err) { console.error('キャンセル料の催促に失敗', err && err.stack ? err.stack : err); }
  try { sendDigestIfDue_(new Date()); } catch (err) { console.error('まとめ通知に失敗', err && err.stack ? err.stack : err); }
}

function isDigestMode_(conf) {
  return String(conf['新しい申し込みの通知'] || '').trim() === '1日1回まとめて';
}

/* まとめ通知に書き添える「確認メッセージを送れなかった申込ID」を覚えておく */
function rememberUnsent_(id) {
  const props = PropertiesService.getScriptProperties();
  const list = String(props.getProperty('DIGEST_UNSENT') || '').split(',').filter(Boolean);
  if (!list.includes(id)) list.push(id);
  props.setProperty('DIGEST_UNSENT', list.slice(-200).join(','));
}

/* 設定の時刻（時）になったら、前回から今までの新しい申し込みを1通にまとめて送る */
function sendDigestIfDue_(now) {
  const conf = confOnly_();
  if (!isDigestMode_(conf)) return false;
  const hour = Math.min(Math.max(parseInt(String(conf['まとめて送る時刻（時）'] || '20'), 10) || 20, 0), 23);
  const props = PropertiesService.getScriptProperties();
  const today = dateKey_(now);
  if (Number(Utilities.formatDate(now, 'Asia/Tokyo', 'H')) !== hour || props.getProperty('DIGEST_DAY') === today) return false;

  const since = Number(props.getProperty('DIGEST_AT')) || now.getTime() - 864e5;
  const ctx = load_();
  const text = digestText_(ctx, since, now, String(props.getProperty('DIGEST_UNSENT') || '').split(',').filter(Boolean));
  if (text) splitMessage_(text).forEach(part => pushToAdmin_(ctx.conf, part));
  props.setProperty('DIGEST_AT', String(now.getTime()));
  props.setProperty('DIGEST_DAY', today);
  props.deleteProperty('DIGEST_UNSENT');
  return !!text;
}

/* まとめ通知の文面。新しい申し込みがなければ空文字 */
function digestText_(ctx, since, now, unsent) {
  const fresh = ctx.entries.filter(x => x.r[COL.at] instanceof Date && x.r[COL.at].getTime() > since && x.r[COL.at].getTime() <= now.getTime());
  if (!fresh.length) return '';
  const groups = {};
  fresh.forEach(x => { const k = `${x.tid}|${x.ev ? x.ev.key : String(x.r[COL.event])}`; (groups[k] = groups[k] || []).push(x); });
  const fmt = d => Utilities.formatDate(d, 'Asia/Tokyo', 'M月d日 H:mm');
  const lines = [
    '【運営】新しい申し込み（まとめ）', '',
    `${fmt(new Date(since))}〜${fmt(now)}：${fresh.length}件`,
  ];
  Object.keys(groups).sort().forEach(k => {
    const list = groups[k].sort((a, b) => a.row - b.row);
    const x0 = list[0];
    const t = ctx.tourById(x0.tid);
    const evName = x0.ev ? x0.ev.name : String(x0.r[COL.event]);
    lines.push('', `■ ${t ? mdJa_(t.date) : x0.tid}・${evName}`);
    list.forEach(x => {
      const r = x.r;
      let st = x.status;
      if (x.status === ST_WAIT && x.ev) st = `キャンセル待ち${waitList_(ctx, x.tid, x.ev.key, null).findIndex(w => w.id === x.id) + 1}番目`;
      if (x.status === ST_CANCEL) st = '取消済み';
      const route = String(r[COL.route]) && String(r[COL.route]) !== 'LINE' ? `・${r[COL.route]}` : '';
      const flags = [r[COL.dup] === true ? '⚠重複の疑い' : '', r[COL.nameDup] === true ? '⚠名前重複' : '', unsent.includes(x.id) ? '⚠確認メッセージ未送信' : '']
        .filter(Boolean).join(' ');
      lines.push(`・${r[COL.team]}（${x.id}${route}）${st}`);
      lines.push(`　${p1Of_(r)}・${p2Of_(r)}／ランク${r[COL.rank]}${flags ? '　' + flags : ''}`);
    });
    if (t && x0.ev) {
      const c = counts_(ctx, t.id, x0.ev.key, null);
      lines.push(`現在：参加確定 ${c.confirmed}／${t.caps[x0.ev.key]}組、キャンセル待ち ${c.waiting}組`);
    }
  });
  if (unsent.some(id => fresh.some(x => x.id === id))) {
    lines.push('', '⚠確認メッセージ未送信：公式アカウントを友だち追加していない可能性があります');
  }
  return lines.join('\n');
}

/* LINE の1吹き出しは5,000文字まで。行の切れ目で分ける */
function splitMessage_(text, max = 4800) {
  const out = [];
  let cur = '';
  text.split('\n').forEach(line => {
    if (cur && (cur + '\n' + line).length > max) { out.push(cur); cur = line; }
    else cur = cur ? cur + '\n' + line : line;
  });
  if (cur) out.push(cur);
  return out;
}

/* ─────────────────────────────
   部品
───────────────────────────── */

/* 設定タブだけを読む（大会・申込一覧を読まなくてよいとき） */
function confOnly_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('設定');
  const conf = {};
  if (!sh || sh.getLastRow() < 2) return conf;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues().forEach(r => {
    const k = String(r[0] || '').trim();
    if (k && !(k in conf)) conf[k] = String(r[1] || '').trim();
  });
  return conf;
}

/* 設定タブの項目に値を入れる（項目がなければ下に足す） */
function setSetting_(key, value) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('設定');
  if (!sh) return;
  const last = sh.getLastRow();
  const keys = last > 1 ? sh.getRange(2, 1, last - 1, 1).getDisplayValues().map(r => r[0].trim()) : [];
  const i = keys.indexOf(key);
  const row = i >= 0 ? i + 2 : last + 1;
  sh.getRange(row, 1, 1, 2).setNumberFormat('@').setValues([[key, value]]);
}
