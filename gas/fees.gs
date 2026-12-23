/**
 * キャンセル料
 *
 *  ・開催日を含めて7日以内（開催日の6日前から当日まで）に、参加確定を取り消すとキャンセル料がかかる（api.gs の FEE_DAYS）
 *  ・取り消したとき：本人に振込先と支払い期限をLINEで送る（notify.gs の noticeCancelled_）
 *  ・運営がシートで状態を「取消」に変えたときも同じ（onSheetEdit。インストール型のトリガー）
 *  ・「キャンセル料支払い済み」にチェックがないまま期限（設定タブ・初期値7日）を過ぎたら、
 *    本人に催促を送り、運営グループに未払いを報告する。その後も期限の日数おきにくり返す（hourlyJob から）
 *  ・LINEで申し込んでいない人（メール・手入力）は、運営グループに知らせて、運営から連絡してもらう
 */

/* トリガー：シートが手で編集されたとき（GAS が書き込んだときは呼ばれない） */
function onSheetEdit(e) {
  try {
    const range = e && e.range;
    if (!range) return;
    if (range.getSheet().getName() !== '申込一覧') {
      try { markBracketDirty_(range.getSheet()); } catch (err) { console.error('組み合わせ表の印に失敗', err); }   // 組み合わせの作業表
      return;
    }
    if (range.getNumRows() !== 1 || range.getNumColumns() !== 1) return;   // 複数のセルの貼り付けは対象外（前の値が分からないため）
    if (range.getColumn() !== COL.status + 1 || range.getRow() < 2) return;
    if (String(e.value || '') !== ST_CANCEL || String(e.oldValue || '') === ST_CANCEL) return;
    cancelBySheet_(range.getRow(), String(e.oldValue || ''));
  } catch (err) {
    console.error('シートでの取消の処理に失敗', err && err.stack ? err.stack : err);
  }
}

/* 運営がシートで「取消」にした行：取消日時・キャンセル料・変更履歴を入れて、本人と運営に知らせる */
function cancelBySheet_(row, prevStatus) {
  const done = withLock_(() => {
    const ctx = load_();
    const entry = ctx.entries.find(x => x.row === row);
    if (!entry || entry.status !== ST_CANCEL) return {};   // 読み直したら取消でなかった（すぐに戻したなど）
    const t = ctx.tourById(entry.tid);
    if (!t) return {};
    const today = todayKey_();
    const now = new Date();
    const set = (col, v) => ctx.entrySh.getRange(row, col + 1).setValue(v);
    if (!(entry.r[COL.cancelAt] instanceof Date)) set(COL.cancelAt, now);
    // 開催日を過ぎてからの「取消」（あとから台帳を整えたときなど）は、キャンセル料を自動で付けない
    const fee = prevStatus === ST_OK && today >= t.feeFromKey && today <= t.id && String(entry.r[COL.fee]).trim() !== 'あり';
    if (fee) { set(COL.fee, 'あり'); set(COL.feeAt, now); }
    addHistory_(ctx, entry.id, '運営（シートで変更）', [{ label: '状態', before: prevStatus || '（空欄）', after: ST_CANCEL }], now);
    SpreadsheetApp.flush();
    const promote = prevStatus === ST_OK && entry.ev ? (waitList_(ctx, t.id, entry.ev.key, entry.id)[0] || null) : null;
    return {
      notice: {
        kind: 'cancelled', ctx, t, entry, owner: ctx.owners[entry.id] || null, prevStatus: prevStatus || '（空欄）',
        fee, feeYen: feeYen_(ctx.conf), promote, user: null, now, bySheet: true,
      },
    };
  });
  finish_(done);
}

/* 催促：設定の時刻（時）に1日1回。期限を過ぎて未払いの行に、本人へ催促・運営へ報告 */
function sendFeeRemindersIfDue_(now) {
  const conf = confOnly_();
  const hour = Math.min(Math.max(parseInt(String(conf['キャンセル料の催促を送る時刻（時）'] || '10'), 10), 0), 23);
  const props = PropertiesService.getScriptProperties();
  const today = dateKey_(now);
  if (Number(Utilities.formatDate(now, 'Asia/Tokyo', 'H')) !== (isNaN(hour) ? 10 : hour) || props.getProperty('FEE_REMIND_DAY') === today) return 0;
  props.setProperty('FEE_REMIND_DAY', today);

  const ctx = load_();
  const c = ctx.conf;
  const days = feeDays_(c);
  const feeYen = feeYen_(c);
  const due = ctx.entries.filter(x =>
    x.status === ST_CANCEL && String(x.r[COL.fee]).trim() === 'あり' && x.r[COL.paid] !== true &&
    x.r[COL.feeAt] instanceof Date && dateKey_(new Date(x.r[COL.feeAt].getTime() + days * 864e5)) <= today);
  if (!due.length) return 0;

  const lines = ['【運営】キャンセル料が未払いの申し込みがあります', ''];
  due.forEach(x => {
    const r = x.r;
    const t = ctx.tourById(x.tid);
    const evName = x.ev ? x.ev.name : String(r[COL.event]);
    const owner = ctx.owners[x.id];
    let sent = 'none';
    if (owner && owner.userId) {
      sent = pushToUser_(owner.userId, false, [
        '【ベアーズカップ】キャンセル料のお支払いのお願い', '',
        `${t ? dateJa_(t.date) : x.tid}の大会（${evName}・チーム「${r[COL.team]}」）のキャンセル料のお支払いが、まだ確認できていません。`, '',
        ...feeRequestLines_(c, feeYen, feeDueDate_(c, now), ''),
        '', 'すでにお支払いいただいている場合は、行き違いですので、このメッセージは気にしないでください。',
      ].join('\n'));
    }
    ctx.entrySh.getRange(x.row, COL.feeAt + 1).setValue(now);   // 次の催促は、ここから数える

    const since = r[COL.cancelAt] instanceof Date ? Math.floor((now.getTime() - r[COL.cancelAt].getTime()) / 864e5) : null;
    const how = sent === 'sent' ? 'ご本人に催促を送りました'
      : sent === 'dev' ? '（テスト用の仮ユーザーのため、催促は送っていません）'
      : sent === 'none' ? 'LINEで申し込んでいない方です。ご本人への連絡をお願いします'
      : sent === 'off' ? 'LINEが未設定のため、催促を送れていません'
      : '⚠ 催促を送れませんでした。ご本人への連絡をお願いします';
    lines.push(`・${t ? mdJa_(t.date) : x.tid}・${evName}　${r[COL.team]}（${x.id}・代表 ${r[COL.tel]}）`);
    lines.push(`　${since !== null ? `取り消しから${since}日。` : ''}${how}`);
  });
  lines.push('', '入金を確かめたら、申込一覧の「キャンセル料支払い済み」にチェックを入れてください（チェックが入ると催促は止まります）。');
  SpreadsheetApp.flush();
  splitMessage_(lines.join('\n')).forEach(part => pushToAdmin_(c, part));
  return due.length;
}
