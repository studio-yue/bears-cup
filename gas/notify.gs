/**
 * LINE への通知（仕様書 4.14）と Webhook
 *
 * ・スクリプト プロパティ LINE_CHANNEL_ACCESS_TOKEN が入るまでは送らず、文面をログ（実行数）に残すだけ
 * ・送信に失敗しても、申し込み・変更・取り消しは取り消さない
 * ・仮ユーザー（DEV_MODE の dev-user-*）には送らない
 * ・設定タブ「新しい申し込みの通知」が「1日1回まとめて」なら、運営向け③は送らず、まとめ通知（forms.gs）に任せる
 *   （変更・取り消しの通知は常に1件ずつ）
 */

/* 見落としやすい案内（繰り上げなど）の上に入れる区切り線 */
const LINE_RULE = '∘₊✦──────✦₊∘';

function sendNotices_(n) {
  if (n.kind === 'applied') return noticeApplied_(n);
  if (n.kind === 'updated') return noticeUpdated_(n);
  if (n.kind === 'cancelled') return noticeCancelled_(n);
  if (n.kind === 'offline') return noticeOffline_(n);
}

/* ── 申し込み：参加者向け①／②、運営向け③ ── */
function noticeApplied_({ ctx, t, user, id, token, d, waitNo, dup, counts }) {
  const c = ctx.conf;
  const body = detailLines_(t, d.ev.name, d.team, d.p1, d.p2, d.rank, d.tel);
  const text = waitNo
    ? [
        '【ベアーズカップ】キャンセル待ちで受け付けました', '',
        `現在、キャンセル待ちの${waitNo}番目です。`,
        '取り消しが出て繰り上がった場合は、運営からご連絡します。', '',
        ...body, '',
        '▼申込内容の確認・変更・取り消し（キャンセル待ちの順番もこちらで確認できます）',
        editUrl_(c, token),
      ]
    : [
        '【ベアーズカップ】お申し込みを受け付けました', '',
        ...body, '',
        `当日は${c['開場時刻'] || '9:00'}開場です。${c['受付締切時刻'] || '9:30'}までに受付をお済ませください。`,
        `参加費（1チーム${yen_(feeYen_(c))}）は当日会場でお支払いください。`, '',
        '▼申込内容の確認・変更・取り消し',
        editUrl_(c, token), '',
        `※申込締切（${mdJa_(t.deadline)}）を過ぎると、内容の変更はできません。取り消しは開催日当日までできますが、${mdJa_(t.feeFrom)}以降の取り消しはキャンセル料（${yen_(feeYen_(c))}）がかかります。`,
      ];
  const sent = pushToUser_(user.id, user.dev, text.join('\n'));

  if (isDigestMode_(c)) {   // 1日1回まとめて送る設定のとき
    if (sent === 'failed') rememberUnsent_(id);
    return;
  }
  pushToAdmin_(c, adminNewText_({ t, id, d, waitNo, dup, counts, extra: userSendNote_(sent) }));
}

/* ── LINE 以外（メールフォーム・手入力）の申し込み：運営向け③だけ ── */
function noticeOffline_({ ctx, t, id, d, waitNo, dup, counts, warns, route }) {
  const c = ctx.conf;
  const extra = (warns || []).map(w => `⚠ ${w}`);
  if (route === 'メール' && waitNo) {
    extra.push('⚠ メールでの申し込みのため、キャンセル待ちになったことはご本人に届いていません。ご連絡をお願いします。');
  }
  // 問題があるときは、まとめる設定でもすぐに送る
  if (isDigestMode_(c) && !extra.length) return;
  pushToAdmin_(c, adminNewText_({ t, id, d, waitNo, dup, counts, route, extra: extra.length ? ['', ...extra] : [] }));
}

/* 運営向け③の文面 */
function adminNewText_({ t, id, d, waitNo, dup, counts, route, extra }) {
  const warn = [];
  if (dup.suspects.length) {
    warn.push(`⚠ 重複の疑いあり（チーム「${dup.suspects[0].r[COL.team]}」と同じ内容）`);
  }
  if (dup.nameDups.length) {
    const x = dup.nameDups[0];
    warn.push(`⚠ 名前重複あり（チーム「${x.r[COL.team]}」${p1Of_(x.r)}・${p2Of_(x.r)}）`);
  }
  return [
    '【運営】新しい申し込みがありました', '',
    `${mdJa_(t.date)}・${d.ev.name}　${waitNo ? `キャンセル待ち${waitNo}番目` : '参加確定'}`,
    `チーム：${d.team}（申込ID ${id}）`,
    `選手：${d.p1}・${d.p2}`,
    `ランク：${d.rank}`,
    ...(route ? [`申込経路：${route}`] : []),
    ...warn,
    '',
    `現在：参加確定 ${counts.confirmed}／${counts.cap}組、キャンセル待ち ${counts.waiting}組`,
    ...(extra || []),
  ].join('\n');
}

/* ── 変更：参加者向け③、運営向け① ── */
function noticeUpdated_({ ctx, t, entry, owner, who, d, changes, status, waitNo, freedOld, user }) {
  const c = ctx.conf;
  const evLine = `種目：${d.ev.name}${status === ST_WAIT ? `（キャンセル待ち${waitNo}番目）` : ''}`;
  const body = detailLines_(t, d.ev.name, d.team, d.p1, d.p2, d.rank, d.tel).map(l => (l.startsWith('種目：') ? evLine : l));
  const sent = pushToUser_(owner.userId, user && user.dev, [
    '【ベアーズカップ】申込内容を変更しました', '',
    '変更後の内容は次のとおりです。', '',
    ...body, '',
    '▼申込内容の確認・変更・取り消し',
    editUrl_(c, owner.token),
  ].join('\n'));

  const extra = [];
  if (freedOld) {
    extra.push('', LINE_RULE, `種目の変更で「${entry.ev.name}」の参加確定が1組空きました。`,
      'キャンセル待ちの繰り上げができます。',
      `繰り上げの候補：キャンセル待ち1番目 ${freedOld.r[COL.team]}（代表 ${freedOld.r[COL.tel]}）`,
      'スプレッドシートで状態を「参加確定」に変えて、ご本人に連絡してください。');
  }
  pushToAdmin_(c, [
    '【運営】申込内容の変更がありました', '',
    `${mdJa_(t.date)}・${d.ev.name}`,
    `チーム：${d.team}（申込ID ${entry.id}）`,
    `変更した人：${who}`, '',
    ...changes.map(x => `・${x.label}：${x.before} → ${x.after}`),
    ...(status !== entry.status ? [`・状態：${entry.status} → ${status}${status === ST_WAIT ? `（${waitNo}番目）` : ''}`] : []),
    ...extra,
    ...userSendNote_(sent),
  ].join('\n'));
}

/* ── 取り消し：参加者向け④、運営向け② ──
   キャンセル料がかかるときは、本人に振込先と支払い期限を送る（LINEで申し込んだ人だけ）
   bySheet：運営がシートで状態を「取消」にしたとき */
function noticeCancelled_({ ctx, t, entry, owner, prevStatus, fee, feeYen, promote, user, now, bySheet }) {
  const c = ctx.conf;
  const r = entry.r;
  const evName = entry.ev ? entry.ev.name : String(r[COL.event]);
  const due = feeDueDate_(c, now || new Date());
  const lineUser = owner && owner.userId ? owner.userId : '';
  const sent = lineUser ? pushToUser_(lineUser, user && user.dev, [
    '【ベアーズカップ】お申し込みを取り消しました', '',
    `日程：${dateJa_(t.date)}`,
    `種目：${evName}`,
    `チーム：${r[COL.team]}`,
    ...(fee ? ['', ...feeRequestLines_(c, feeYen, due, `開催日の6日前（${mdJa_(t.feeFrom)}）以降の取り消しのため、`)] : []),
    '', 'またのご参加をお待ちしています。',
  ].join('\n')) : 'none';

  const feeNote = !fee ? []
    : !lineUser ? ['', `開催日の6日前（${mdJa_(t.feeFrom)}）以降の取り消しのため、キャンセル料（${yen_(feeYen)}）がかかります。`,
      'LINEで申し込んでいない方なので、ご本人への連絡（振込先・期限）をお願いします。']
    : sent === 'sent' || sent === 'dev' ? ['', `開催日の6日前（${mdJa_(t.feeFrom)}）以降の取り消しのため、キャンセル料（${yen_(feeYen)}）がかかります。`,
      `ご本人にLINEで振込先をお送りしました（期限：${mdJa_(due)}）。`,
      '入金を確かめたら、申込一覧の「キャンセル料支払い済み」にチェックを入れてください。']
    : ['', `開催日の6日前（${mdJa_(t.feeFrom)}）以降の取り消しのため、キャンセル料（${yen_(feeYen)}）がかかります。`,
      '⚠ ご本人にLINEを送れませんでした。振込先の連絡をお願いします。'];
  const noBank = fee && !bankOf_(c) ? ['⚠ 設定タブの「振込先（キャンセル料）」が空のため、振込先を送れていません。'] : [];

  pushToAdmin_(c, [
    '【運営】申し込みの取り消しがありました', '',
    `${mdJa_(t.date)}・${evName}`,
    `チーム：${r[COL.team]}（申込ID ${entry.id}・代表 ${r[COL.tel]}）`,
    `状態：${prevStatus}`,
    ...(bySheet ? ['（スプレッドシートで「取消」に変更されました）'] : []),
    ...feeNote,
    ...noBank,
    ...(promote ? ['', LINE_RULE, 'キャンセル待ちの繰り上げができます。',
      `繰り上げの候補：キャンセル待ち1番目 ${promote.r[COL.team]}（代表 ${promote.r[COL.tel]}）`,
      'スプレッドシートで状態を「参加確定」に変えて、ご本人に連絡してください。'] : []),
    ...(fee || sent === 'none' ? [] : userSendNote_(sent)),
  ].join('\n'));
}

/* キャンセル料のお願いの文（取り消しの通知・催促で共通） */
function feeRequestLines_(c, feeYen, due, reason) {
  const bank = bankOf_(c);
  return [
    `${reason}キャンセル料（${yen_(feeYen)}）がかかります。`,
    ...(bank
      ? [`${mdJa_(due)}までに、下記へお振り込みください。`, '', bank, '',
         '銀行振込以外にご希望のお支払い方法があれば、このトークでお知らせください。']
      : ['お支払い方法は運営からご連絡します。']),
  ];
}

function bankOf_(c) { return String(c['振込先（キャンセル料）'] || '').trim(); }
function feeDays_(c) { return Math.max(parseInt(String(c['キャンセル料の支払い期限（日）'] || '7'), 10) || 7, 1); }
function feeDueDate_(c, from) { return new Date(from.getTime() + feeDays_(c) * 864e5); }

/* ── 文面の部品 ── */
function detailLines_(t, evName, team, p1, p2, rank, tel) {
  return [
    `日程：${dateJa_(t.date)}`,
    `種目：${evName}`,
    `チーム：${team}`,
    `選手：${p1}・${p2}`,
    `ランク：${rank}`,
    `代表者の電話番号：${tel}`,
  ];
}

function editUrl_(conf, token) {
  const base = conf['サイトのURL'] || 'https://studio-yue.github.io/bears-cup/';
  return `${base}${base.includes('?') ? '&' : '?'}edit=${encodeURIComponent(token)}`;
}

function yen_(n) { return Number(n).toLocaleString('ja-JP') + '円'; }

/* 本人に送れなかったとき、運営向けに書き添える */
function userSendNote_(sent) {
  if (sent === 'sent') return [];
  if (sent === 'dev') return ['', '（テスト用の仮ユーザーのため、本人への確認メッセージは送っていません）'];
  if (sent === 'off') return [];
  return ['', '⚠ ご本人に確認メッセージを送れませんでした（公式アカウントを友だち追加していない可能性があります）'];
}

/* ─────────────────────────────
   送信
   戻り値：'sent' 送れた／'failed' 送れなかった／'dev' 仮ユーザー／'off' LINE未設定
───────────────────────────── */
function pushToUser_(userId, isDev, text) {
  if (isDev || /^dev-user-/.test(String(userId))) { logMessage_('参加者（仮ユーザー）', text); return 'dev'; }
  return pushLine_(userId, text, '参加者');
}

function pushToAdmin_(conf, text) {
  const to = conf['運営の通知先ID'] || '';
  if (!to) { logMessage_('運営（通知先IDが未設定）', text); return 'off'; }
  return pushLine_(to, text, '運営');
}

function pushLine_(to, text, label) {
  const token = PropertiesService.getScriptProperties().getProperty('LINE_CHANNEL_ACCESS_TOKEN');
  if (!token || !to) { logMessage_(label + '（LINE未設定）', text); return 'off'; }
  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ to, messages: [{ type: 'text', text: text.slice(0, 5000) }] }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 200) return 'sent';
  console.error(`LINEの送信に失敗（${label}）`, res.getResponseCode(), res.getContentText());
  return 'failed';
}

function logMessage_(label, text) {
  console.log(`[送るはずだったLINE → ${label}]\n${text}`);
}

/* ─────────────────────────────
   Webhook（LINE から届くイベント）
   GAS では X-Line-Signature を読めず、本物のLINEから届いたか確かめられない。
   そのため、グループに招待されたとき（join）のグループIDを「通知先の候補」タブに記録するだけにする。
   設定タブの「運営の通知先ID」には自動で入れない（Yue が確かめてから手で貼る）
───────────────────────────── */
function handleWebhook_(body) {
  try {
    const joins = body.events.filter(ev =>
      ev && ev.type === 'join' && ev.source && ev.source.type === 'group' && /^C[0-9a-f]{32}$/.test(String(ev.source.groupId)));
    if (joins.length) {
      const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('通知先の候補');
      const last = sh ? lastRowOf_(sh) : 0;
      if (sh && last < 200) {   // いたずらで大量に送られても、記録が増えすぎないように
        const rows = joins.slice(0, 5).map(ev => [new Date(), 'グループ', ev.source.groupId, 'join イベント（未確認。招待した時刻と合っているか確かめる）']);
        sh.getRange(last + 1, 1, rows.length, 4).setValues(rows);
      }
    }
  } catch (err) {
    console.error('Webhook の処理に失敗', err && err.stack ? err.stack : err);
  }
  return ContentService.createTextOutput('ok');
}

/**
 * メニュー「LINEとの接続を許可する」。
 * 外部（LINE）へ通信する権限を一度だけ許可してもらうための関数。
 * LINE の公開されている設定情報を読みに行くだけで、トークンなどは送らない。
 */
function allowLineAccess() {
  if (!ownerOnly_()) return;
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post', payload: { id_token: 'check', client_id: '0' }, muteHttpExceptions: true,
  });
  const ok = res.getResponseCode() > 0;
  SpreadsheetApp.getUi().alert(ok ? 'LINEとの接続が許可されました。' : 'LINEにつながりませんでした。時間をおいて、もう一度お試しください。');
}
