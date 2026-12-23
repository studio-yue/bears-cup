/**
 * 本番前の片付け（メニュー。持ち主だけ）
 *
 * テストに使ったスプレッドシートを、そのまま本番にするための片付け。
 *  ・残す大会を選んでもらい、それ以外の大会と、その申し込み・変更履歴・組み合わせ表のタブを消す
 *  ・LINEから来た申し込みは、残す大会のものでも消す
 *    （テスト用の公式アカウントのユーザーIDは、本番のアカウントでは使えないため。手入力・メールの申し込みは残す）
 *  ・保存内容・通知先の候補・お問い合わせ（タブとフォームの回答）は全部消す
 *  ・設定タブの「運営の通知先ID」を空にする（テスト用のグループに通知が行かないように）
 * スクリプト プロパティ（トークン・DEV_MODE）は触らない（ガイドの手順で、目で見て変える）
 */

function openGoLive() {
  if (!ownerOnly_()) return;
  let ctx;
  try { ctx = load_(); } catch (err) { return alert_(err instanceof ApiError ? err.payload.message : 'シートを読み込めませんでした。'); }
  const today = todayKey_();
  const tour = ctx.tourSh;
  const last = lastRowOf_(tour);
  const notes = last > 1 ? tour.getRange(2, 1, last - 1, 1).getNotes() : [];
  const demo = {};
  if (last > 1) tour.getRange(2, 1, last - 1, 1).getValues().forEach((r, i) => { if (r[0] instanceof Date && notes[i][0] === DEMO_NOTE) demo[dateKey_(r[0])] = true; });
  const items = ctx.tours.map(t => {
    const list = ctx.entries.filter(x => x.tid === t.id);
    const line = list.filter(x => isLineEntry_(ctx, x)).length;
    return {
      id: t.id, label: dateJa_(t.date) + (t.public ? '' : '（非公開）') + (demo[t.id] ? '（テスト用）' : ''),
      total: list.length, line, keep: !demo[t.id] && t.id >= today && list.length - line > 0,
    };
  });
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const html = `<!DOCTYPE html><html><head><base target="_top"><style>
  body{font-family:sans-serif;font-size:14px;color:#1a1a1a;margin:0;padding:4px 2px}
  .t{display:flex;gap:8px;align-items:flex-start;padding:8px;border-bottom:1px solid #eee}
  .t small{color:#8a8a86;display:block}
  .warn{background:#fde2e2;padding:8px;border-radius:6px;font-size:13px}
  ul{margin:6px 0;padding-left:20px;font-size:13px}
  button{margin-top:14px;padding:10px 16px;font-size:14px;font-weight:bold;border:0;border-radius:6px;background:#c62828;color:#fff;cursor:pointer}
  button[disabled]{opacity:.5}.sub{background:#eee;color:#1a1a1a;font-weight:normal}
  #msg{margin-top:12px;white-space:pre-wrap}
</style></head><body>
  <p><b>残す大会</b>にチェックを入れてください。チェックのない大会は、申し込みごと消えます。</p>
  ${items.map(x => `<label class="t"><input type="checkbox" value="${esc(x.id)}"${x.keep ? ' checked' : ''}><span>${esc(x.label)}<small>申し込み ${x.total}件（うちLINEから ${x.line}件）</small></span></label>`).join('') || '<p>大会がありません。</p>'}
  <p>ほかに消すもの：</p>
  <ul>
    <li>LINEから来た申し込み（残す大会のものも。テスト用の公式アカウントのものなので）</li>
    <li>保存内容・通知先の候補・お問い合わせ（タブとフォームの回答）</li>
    <li>設定タブの「運営の通知先ID」（テスト用グループに通知が行かないように）</li>
  </ul>
  <p class="warn">元に戻せません。心配なときは、先に「ファイル」→「コピーを作成」で控えを作ってください。</p>
  <button id="go">片付ける</button>
  <button class="sub" onclick="google.script.host.close()">やめる</button>
  <div id="msg"></div>
<script>
  const go = document.getElementById('go'), msg = document.getElementById('msg');
  go.onclick = () => {
    const keep = [...document.querySelectorAll('input[type=checkbox]:checked')].map(x => x.value);
    if (!confirm('残す大会：' + (keep.length ? keep.join('、') : 'なし') + '\\nこれで片付けます。よろしいですか？')) return;
    go.disabled = true; msg.textContent = '片付けています…';
    google.script.run.withSuccessHandler(r => { msg.textContent = r; })
      .withFailureHandler(e => { go.disabled = false; msg.textContent = '失敗しました：' + (e && e.message ? e.message : e); })
      .goLiveCleanup(keep);
  };
</script></body></html>`;
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(480).setHeight(560), '本番前の片付け');
}

/* LINEから来た申し込み（非公開タブにLINEのユーザーIDがある） */
function isLineEntry_(ctx, x) {
  const o = ctx.owners[x.id];
  return !!(o && o.userId) || String(x.r[COL.route]).trim() === 'LINE';
}

/* 入力画面から呼ばれる。keep：残す大会の 'yyyy-MM-dd' */
function goLiveCleanup(keep) {
  if (!ownerOnly_()) return 'このメニューは、スプレッドシートの持ち主だけが使えます。';
  const keepSet = {};
  (keep || []).forEach(k => { keepSet[String(k)] = true; });
  return withLock_(() => {
    const ctx = load_();
    const ss = ctx.ss;
    const gone = {};
    ctx.entries.forEach(x => {
      if (!keepSet[x.tid] || isLineEntry_(ctx, x) || x.id.indexOf('TEST-') === 0) gone[x.id] = true;
    });
    const n = { entries: Object.keys(gone).length, tours: 0 };

    // 申込一覧・非公開・変更履歴
    const ent = ctx.entrySh;
    const eLast = lastRowOf_(ent);
    if (eLast > 1) deleteRowsWhere_(ent, ent.getRange(2, 1, eLast - 1, 1).getValues().map(r => !!gone[String(r[0]).trim()]));
    const priv = ctx.privSh;
    const pLast = lastRowOf_(priv);
    if (pLast > 1) deleteRowsWhere_(priv, priv.getRange(2, 1, pLast - 1, 2).getValues().map(r => !!gone[String(r[0]).trim()] || String(r[1]).trim() !== ''));
    const hist = ctx.histSh;
    const hLast = hist ? lastRowOf_(hist, 2) : 1;
    if (hLast > 1) deleteRowsWhere_(hist, hist.getRange(2, 2, hLast - 1, 1).getValues().map(r => !!gone[String(r[0]).trim()]));

    // 保存内容・通知先の候補・お問い合わせ：見出しだけ残す
    ['保存内容', '通知先の候補', CONTACT_SHEET].forEach(name => {
      const sh = ss.getSheetByName(name);
      if (sh && sh.getLastRow() > 1) sh.deleteRows(2, sh.getLastRow() - 1);
    });
    const props = PropertiesService.getScriptProperties();
    [FORM_KEYS.entry, FORM_KEYS.contact].forEach(k => {
      const f = openForm_(props.getProperty(k));
      if (f) f.deleteAllResponses();
    });

    // 大会
    const tour = ctx.tourSh;
    const tLast = lastRowOf_(tour);
    const removed = {};
    if (tLast > 1) {
      const flags = tour.getRange(2, 1, tLast - 1, 1).getValues().map(r => {
        const del = !(r[0] instanceof Date) ? false : !keepSet[dateKey_(r[0])];
        if (del) { removed[dateKey_(r[0])] = true; n.tours++; }
        return del;
      });
      deleteRowsWhere_(tour, flags);
    }

    // 組み合わせ表のタブ（消した大会のもの）と、自動の作り直しの印
    [ss, bracketFile_(false)].filter(Boolean).forEach(f => {
      [BK_WORK_META, BK_PRINT_META].forEach(k => Object.entries(bracketSheetsAll_(f, k)).forEach(([v, list]) => {
        if (removed[v.split('|')[0]]) list.forEach(sh => f.deleteSheet(sh));
      }));
    });
    Object.keys(props.getProperties()).forEach(k => {
      if ((k.indexOf(BK_DIRTY) === 0 || k.indexOf(BK_PRINTED) === 0) && removed[k.split('|')[1]]) props.deleteProperty(k);
    });
    ['DIGEST_UNSENT', 'DIGEST_AT', 'DIGEST_DAY', 'FEE_REMIND_DAY'].forEach(k => props.deleteProperty(k));

    setSetting_('運営の通知先ID', '');
    syncTourTabsQuiet_();
    return `片付けました。\n・消した申し込み：${n.entries}件\n・消した大会：${n.tours}件\n・保存内容・通知先の候補・お問い合わせ・運営の通知先ID を空にしました\n\n「閉じる」で閉じてください。続きはガイドの N の手順へ。`;
  });
}
