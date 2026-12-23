/**
 * 組み合わせ表（ブロック分け・対戦表）
 *
 * 流れ（運営）：
 *  1. メニュー「組み合わせの作業表を作る・最新にする」… 大会と種目を選ぶと「組合せ 12/28 ミックス」タブができる
 *     参加確定のチームが並ぶ（チーム名・姓・姓・申告ランク・前回の大会と前回のブロック-順位）
 *     運営は「ブロック」「番号」を入れる（番号は空欄なら自動で振る）。もう一度実行しても、入れた内容は残る（申込IDで照合）
 *  2. 作業表のタブを開いて、メニュー「ブロック分け表・対戦表を作る」
 *     … 「ブロック分け 12/28 ミックス」タブと、ブロックごとの「対戦表 12/28 ミックスW-1」タブ（本部提出用）ができる
 *       ブロックは申込一覧の「ブロック」列にも書く
 *  3. 大会のあと、作業表の「順位」を入れて、メニュー「順位を申込一覧に記録する」
 *     … 申込一覧の「ブロック」「順位」列に書く（次の大会の作業表の「前回のブロック-順位」に出る）
 *
 * ・作業表に申込IDのない行を足しても（当日の飛び入りなど）、その行は残り、組み合わせ表にも出る（申込一覧には書かない）
 * ・印刷用のタブ（ブロック分け・対戦表）は、別のファイル「ベアーズカップ 組み合わせ表（印刷用）」に作る（初回に自動で作る）
 *   一度作ったあとは、作業表を手で直すと5分ごとの自動処理で作り直す（bracketAutoJob）
 *   開催日から7日たつと1時間ごとの処理で片付ける。作業表は消さない
 * ・試合順は、7・8・9組はこれまでの対戦表と同じ順番。それ以外の組数は自動で作る（2コートで同時に回せる順・
 *   （ ）は審判：そのとき試合をしていないチーム）
 */

const BK_WORK_META = 'bc_bracket_work';
const BK_PRINT_META = 'bc_bracket_print';
const BK_SHORT = { wd: '女子', mix: 'ミックス' };            // タブ名に使う種目の短い名前
const BK_LABEL = { wd: '女子W-', mix: 'ミックスW-' };        // 対戦表の左上（例：ミックスW-1）
const BK_MAX = 12;                                            // 1ブロックの最大の組数
const BK_RULE = '試合得点→勝(〇)＝２点、棄権勝(W/O→W)＝２点　　敗(×)＝1点、棄権負(W/O→L)＝0点';

/* 作業表の列（1始まり）。A〜D は運営が入力する */
const BK_HEAD_ROW = 5;
const BK_COLS = ['ブロック', '番号', '順位', '対戦表の名前', 'チーム名', '申告ランク', '前回の大会', '前回のブロック-順位', '申込経路', '受付日時', '申込ID'];
const BK = { block: 0, no: 1, place: 2, label: 3, team: 4, rank: 5, prevDate: 6, prevResult: 7, route: 8, at: 9, id: 10 };
const BK_COURT_CELL = 'E3';   // 1ブロック目のコート番号

/* これまでの対戦表の試合順（（ ）は審判） */
const MATCH_ORDERS = {
  7: '2-7(4) 3-6(1) 4-5(2) 1-7(3) 2-5(6) 3-4(7) 1-6(2) 5-7(4) 2-3(6) 1-5(7) 4-6(2) 3-7(5) 1-4(6) 3-5(7) 2-6(4) 1-3(5) 2-4(1) 6-7(3) 1-2(5) 4-7(3) 5-6(1)',
  8: '1-8(3) 2-7(5) 3-6(1) 4-5(8) 1-7(2) 6-8(4) 2-5(6) 3-4(7) 1-6(8) 5-7(3) 4-8(1) 2-3(5) 1-5(7) 4-6(2) 3-7(4) 2-8(6) 1-4(2) 3-5(7) 2-6(1) 7-8(5) 1-3(8) 2-4(6) 5-8(3) 6-7(4) 1-2(7) 3-8(5) 4-7(2) 5-6(3)',
  9: '2-9(5) 3-8(6) 4-7(9) 5-6(2) 1-9(8) 2-7(4) 3-6(1) 4-5(7) 1-8(3) 7-9(6) 2-5(1) 3-4(8) 1-7(2) 6-8(3) 5-9(7) 2-3(4) 1-6(9) 5-7(2) 4-8(6) 3-9(7) 1-5(8) 4-6(9) 3-7(5) 2-8(6) 1-4(9) 3-5(8) 2-6(1) 8-9(4) 1-3(5) 2-4(7) 6-9(1) 7-8(3) 1-2(5) 4-9(3) 5-8(2) 6-7(4)',
};

/* ─────────────────────────────
   試合順
───────────────────────────── */
function parseOrder_(s) {
  const out = [];
  const re = /(\d+)-(\d+)\((\d+)\)/g;
  let m;
  while ((m = re.exec(s))) out.push({ a: Number(m[1]), b: Number(m[2]), ref: Number(m[3]) });
  return out;
}

function matchOrder_(n) {
  return MATCH_ORDERS[n] ? parseOrder_(MATCH_ORDERS[n]) : generateOrder_(n);
}

/* 総当たりの試合順を作る：2コートで同時にできる2試合ずつ。続けて試合にならないように、休みの長いチームから。
   審判は、その2試合に出ていないチームから、審判の少ない順に。
   組み方によっては最後に同時にできない試合が残るので、並べ方を少しずつ変えて何度か試し、いちばん良いものを使う
   （毎回同じ結果になるように、乱数の種は固定） */
function generateOrder_(n) {
  let best = null;
  let seed = 1;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let tryNo = 0; tryNo < 300; tryNo++) {
    const r = orderOnce_(n, tryNo === 0 ? () => 0 : rand);
    if (!best || r.bad < best.bad) best = r;
    if (best.bad === 0) break;
  }
  return best.order;
}

function orderOnce_(n, rand) {
  const left = [];
  for (let a = 1; a <= n; a++) for (let b = a + 1; b <= n; b++) left.push([a, b]);
  const last = Array(n + 1).fill(0);   // 最後に試合をした枠
  const refs = Array(n + 1).fill(0);
  const order = [];
  let bad = 0;
  for (let slot = 1; left.length; slot++) {
    const pick = [];
    for (let court = 0; court < 2; court++) {
      const busy = pick.reduce((s, m) => s.concat(m), []);
      let best = -1, bestScore = -Infinity;
      left.forEach((m, i) => {
        if (busy.includes(m[0]) || busy.includes(m[1])) return;
        const score = m.reduce((s, t) => s + (last[t] && last[t] === slot - 1 ? -100 : slot - last[t]), 0) + rand() * 1.5;
        if (score > bestScore) { best = i; bestScore = score; }
      });
      if (best < 0) break;
      pick.push(left.splice(best, 1)[0]);
    }
    if (n >= 4 && pick.length < 2 && left.length) bad += 1000;   // 途中で1試合だけの枠ができた
    const playing = pick.reduce((s, m) => s.concat(m), []);
    playing.forEach(t => { if (last[t] && last[t] === slot - 1) bad++; });   // 続けて試合
    const free = [];
    for (let t = 1; t <= n; t++) if (!playing.includes(t)) free.push(t);
    pick.forEach(m => {
      free.sort((x, y) => refs[x] - refs[y] || x - y);
      const ref = free.shift() || 0;
      if (ref) refs[ref]++;
      order.push({ a: m[0], b: m[1], ref });
      last[m[0]] = last[m[1]] = slot;
    });
  }
  return { order, bad };
}

/* 「7組　2－7（4）　3－6（1）…」を、1行 perLine 試合ずつに分けた文字の配列 */
function orderLines_(n, order, perLine = 9) {
  const items = order.map(m => `${m.a}－${m.b}${m.ref ? `（${m.ref}）` : ''}`);
  const lines = [];
  for (let i = 0; i < items.length; i += perLine) lines.push(items.slice(i, i + perLine).join('　'));
  return lines.map((l, i) => (i === 0 ? `${n}組　　${l}` : `　　　　${l}`));
}

/* ─────────────────────────────
   作業表の中身（シートに触らない部分）
───────────────────────────── */
const RANK_SORT = ['A', 'AB', 'B', 'BC', 'C', 'CD', 'D'];

/* 申込一覧から、その大会・種目の参加確定のチーム（作業表の行の形） */
function bracketRowsFor_(ctx, tid, evKey) {
  const me = ctx.entries.filter(x => x.tid === tid && x.ev && x.ev.key === evKey && x.status === ST_OK);
  const past = ctx.entries.filter(x => x.tid && x.tid < tid && x.ev && x.ev.key === evKey && x.status === ST_OK)
    .sort((a, b) => (a.tid < b.tid ? 1 : a.tid > b.tid ? -1 : 0));   // 新しい大会から
  return me.map(x => {
    const r = x.r;
    const key = pairKey_(p1Of_(r), p2Of_(r));
    const prev = past.find(p => pairKey_(p1Of_(p.r), p2Of_(p.r)) === key);
    let prevDate = '', prevResult = '';
    if (prev) {
      const [y, m, d] = prev.tid.split('-').map(Number);
      prevDate = (tid.slice(0, 4) === String(y) ? '' : `${y}/`) + `${m}/${d}`;
      const b = String(prev.r[COL.block]).trim(), p = String(prev.r[COL.place]).trim();
      prevResult = b || p ? `${b}-${p}` : '記録なし';
    }
    const row = Array(BK_COLS.length).fill('');
    row[BK.label] = [String(r[COL.p1s]).trim(), String(r[COL.p2s]).trim()].filter(Boolean).join('・');
    row[BK.team] = String(r[COL.team]);
    row[BK.rank] = String(r[COL.rank]);
    row[BK.prevDate] = prevDate;
    row[BK.prevResult] = prevResult;
    row[BK.route] = String(r[COL.route]);
    row[BK.at] = r[COL.at];
    row[BK.id] = x.id;
    return row;
  });
}

/* 今の作業表の行 old と、申込一覧から作った行 fresh をまとめる
   ・申込IDが同じ行は、運営の入力（ブロック・番号・順位・対戦表の名前）を残す
   ・申込IDのない行（運営が足した行）はそのまま残す
   ・参加確定でなくなった申し込みの行は消す（removed に入れて知らせる） */
function mergeWork_(old, fresh) {
  const byId = {};
  old.forEach(r => { const id = String(r[BK.id]).trim(); if (id) byId[id] = r; });
  const freshIds = {};
  const rows = fresh.map(r => {
    const id = String(r[BK.id]);
    freshIds[id] = true;
    const o = byId[id];
    if (!o) return r.slice();
    const out = r.slice();
    [BK.block, BK.no, BK.place].forEach(c => { out[c] = o[c]; });
    if (String(o[BK.label]).trim()) out[BK.label] = o[BK.label];
    return out;
  });
  const manual = old.filter(r => !String(r[BK.id]).trim() && (String(r[BK.label]).trim() || String(r[BK.team]).trim()));
  const removed = old.filter(r => { const id = String(r[BK.id]).trim(); return id && !freshIds[id]; });
  return { rows: sortWork_(rows.concat(manual)), removed };
}

/* ブロック → 番号 → 申告ランク → 受付順（ブロックが空の行は下に） */
function sortWork_(rows) {
  const num = v => { const n = bkNum_(v); return n || 1e9; };
  const rk = v => { const i = RANK_SORT.indexOf(String(v).trim()); return i < 0 ? 99 : i; };
  const at = v => (v instanceof Date ? v.getTime() : 9e15);
  return rows.slice().sort((a, b) =>
    num(a[BK.block]) - num(b[BK.block]) || num(a[BK.no]) - num(b[BK.no]) ||
    rk(a[BK.rank]) - rk(b[BK.rank]) || at(a[BK.at]) - at(b[BK.at]));
}

/* 「1」「１」「W-1」「1ブロック」→ 1。数がなければ 0 */
function bkNum_(v) {
  const m = /\d+/.exec(nfkc_(v));
  return m ? Number(m[0]) : 0;
}

/* 作業表の行 → ブロックごとの組。番号が空欄の行には、空いている小さい番号を振る（rows の番号も書き換える）
   返す形：{ blocks: [{ no, size, slots: [行 or null] }], errors: [], unassigned: [行] } */
function assignBlocks_(rows) {
  const groups = {};
  const unassigned = [];
  const errors = [];
  rows.forEach(r => {
    if (!String(r[BK.label]).trim() && !String(r[BK.team]).trim()) return;
    const b = bkNum_(r[BK.block]);
    if (!b) { unassigned.push(r); return; }
    (groups[b] = groups[b] || []).push(r);
  });
  const blocks = Object.keys(groups).map(Number).sort((a, b) => a - b).map(b => {
    const list = groups[b];
    const used = {};
    list.forEach(r => {
      const n = bkNum_(r[BK.no]);
      if (!n) return;
      if (used[n]) errors.push(`${b}ブロックの番号${n}が2つあります（${used[n][BK.label]}／${r[BK.label]}）`);
      else used[n] = r;
    });
    let next = 1;
    list.forEach(r => {
      if (bkNum_(r[BK.no])) return;
      while (used[next]) next++;
      r[BK.no] = next;
      used[next] = r;
    });
    const size = Math.max(list.length, ...Object.keys(used).map(Number));
    if (size > BK_MAX) errors.push(`${b}ブロックが${size}組になっています（1ブロック${BK_MAX}組まで）`);
    const slots = [];
    for (let i = 1; i <= size; i++) slots.push(used[i] || null);
    return { no: b, size, slots };
  });
  return { blocks, errors, unassigned };
}

/* ─────────────────────────────
   メニュー：組み合わせの作業表を作る・最新にする
───────────────────────────── */
function openBracketWork() {
  let tours;
  try {
    const ctx = load_();
    const limit = dateKey_(new Date(Date.now() - 30 * 864e5));
    tours = ctx.tours.filter(t => t.id >= limit).map(t => ({ id: t.id, label: dateJa_(t.date) }));
  } catch (err) {
    return alert_(err instanceof ApiError ? err.payload.message : '大会を読み込めませんでした。');
  }
  if (!tours.length) return alert_('作業表を作れる大会がありません（開催日が30日以内の大会だけ選べます）。');
  const today = todayKey_();
  const pre = (tours.find(t => t.id >= today) || tours[tours.length - 1]).id;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const html = `<!DOCTYPE html><html><head><base target="_top"><style>
  body{font-family:sans-serif;font-size:14px;margin:0;padding:4px 2px;color:#1a1a1a}
  label{display:block;margin:12px 0 4px;font-weight:bold}
  select{width:100%;font-size:14px;padding:6px}
  .radio{display:flex;gap:16px}.radio label{font-weight:normal;margin:0;display:flex;gap:4px;align-items:center}
  button{margin-top:18px;padding:10px 16px;font-size:14px;font-weight:bold;border:0;border-radius:6px;background:#1a1a1a;color:#fff;cursor:pointer}
  button[disabled]{opacity:.5}.sub{background:#eee;color:#1a1a1a;font-weight:normal}
  #msg{margin-top:12px;padding:8px;border-radius:6px;display:none;white-space:pre-wrap}
  #msg.ok{display:block;background:#e7f6ec}#msg.ng{display:block;background:#fde2e2}
  .hint{color:#8a8a86;font-size:12px}
</style></head><body>
  <label>大会</label><select id="tid">${tours.map(t => `<option value="${esc(t.id)}"${t.id === pre ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
  <label>種目</label><div class="radio">
    ${EVENT_DEFS.map((e, i) => `<label><input type="radio" name="ev" value="${e.key}"${i === EVENT_DEFS.length - 1 ? ' checked' : ''}>${esc(e.name)}</label>`).join('')}
  </div>
  <p class="hint">すでに作業表があるときは、申し込みの変更を取り込んで最新にします。入力したブロック・番号・順位はそのまま残ります。</p>
  <button id="go">作る・最新にする</button>
  <button class="sub" onclick="google.script.host.close()">閉じる</button>
  <div id="msg"></div>
<script>
  const go = document.getElementById('go'), msg = document.getElementById('msg');
  go.onclick = () => {
    go.disabled = true; msg.className = '';
    const ev = document.querySelector('input[name=ev]:checked').value;
    google.script.run.withSuccessHandler(r => {
      go.disabled = false;
      msg.className = r.result === 'ok' ? 'ok' : 'ng'; msg.textContent = r.message;
    }).withFailureHandler(e => {
      go.disabled = false; msg.className = 'ng'; msg.textContent = '作れませんでした：' + (e && e.message ? e.message : e);
    }).makeBracketWork(document.getElementById('tid').value, ev);
  };
</script></body></html>`;
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(420).setHeight(330), '組み合わせの作業表を作る・最新にする');
}

/* 入力画面から呼ばれる */
function makeBracketWork(tid, evKey) {
  try {
    const ev = evByKey_(evKey);
    const ctx = load_();
    const t = ctx.tourById(tid);
    if (!t || !ev) return { result: 'error', message: '大会または種目が見つかりません。' };
    const ss = ctx.ss;
    let sh = bracketSheets_(ss, BK_WORK_META)[`${tid}|${evKey}`];
    const isNew = !sh;
    if (isNew) sh = buildWorkSheet_(ss, t, ev);
    const old = readWork_(sh);
    const { rows, removed } = mergeWork_(old, bracketRowsFor_(ctx, tid, evKey));
    writeWork_(sh, rows, old.length);
    markBracketDirty_(sh);
    ss.setActiveSheet(sh);
    const lines = [`「${sh.getName()}」を${isNew ? '作りました' : '最新にしました'}（${rows.length}組）。`];
    if (removed.length) lines.push(`参加確定でなくなったため外した行：${removed.map(r => `${r[BK.label]}（${r[BK.team]}）`).join('、')}`);
    lines.push('ブロックと番号を入れたら、このタブを開いたまま、メニュー「ブロック分け表・対戦表を作る」を押してください。');
    return { result: 'ok', message: lines.join('\n') };
  } catch (err) {
    if (err instanceof ApiError) return err.payload;
    console.error(err && err.stack ? err.stack : err);
    return { result: 'error', message: '作業表を作れませんでした：' + (err && err.message ? err.message : err) };
  }
}

function buildWorkSheet_(ss, t, ev) {
  const [, m, d] = t.id.split('-').map(Number);
  let name = `組合せ ${m}/${d} ${BK_SHORT[ev.key]}`;
  while (ss.getSheetByName(name)) name += '（2）';
  const sh = ss.insertSheet(name, ss.getSheets().length);
  sh.addDeveloperMetadata(BK_WORK_META, `${t.id}|${ev.key}`);
  sh.setTabColor('#4A7C59');
  sh.getRange('A1').setValue(`${dateJa_(t.date)}　${ev.name}　組み合わせの作業表`).setFontWeight('bold').setFontSize(14);
  sh.getRange('A2').setValue('黒い見出しの列（ブロック・番号・順位・対戦表の名前）を入力します。番号は空欄なら自動で振ります。チームを足すときは、いちばん下の行に書けば組み合わせ表に出ます（申込一覧には入りません）。選手が変わったときは「対戦表の名前」を消してから最新にすると入り直します。')
    .setFontColor(COLORS.headAuto);
  sh.getRange('D3').setValue('1ブロック目のコート番号').setHorizontalAlignment('right');
  sh.getRange(BK_COURT_CELL).setValue(1).setBackground(COLORS.inputBg).setHorizontalAlignment('left');
  sh.getRange(BK_HEAD_ROW, 1, 1, BK_COLS.length).setValues([BK_COLS]);
  styleHeader_(sh, BK_COLS.length, [1, 2, 3, 4], BK_HEAD_ROW);
  widths_(sh, [70, 50, 50, 130, 150, 80, 80, 110, 80, 130, 90]);
  sh.setFrozenRows(BK_HEAD_ROW);
  return sh;
}

function readWork_(sh) {
  const last = sh.getLastRow();
  if (last <= BK_HEAD_ROW) return [];
  return sh.getRange(BK_HEAD_ROW + 1, 1, last - BK_HEAD_ROW, BK_COLS.length).getValues()
    .filter(r => r.some(v => v !== '' && v !== null));
}

function writeWork_(sh, rows, oldCount) {
  const top = BK_HEAD_ROW + 1;
  const clear = Math.max(oldCount, sh.getLastRow() - BK_HEAD_ROW, 1);
  sh.getRange(top, 1, clear, BK_COLS.length).clearContent();
  if (rows.length) sh.getRange(top, 1, rows.length, BK_COLS.length).setValues(rows);
  const n = Math.max(rows.length + 20, 40);
  sh.getRange(top, 1, n, 4).setBackground(COLORS.inputBg);
  sh.getRange(top, BK.at + 1, n, 1).setNumberFormat('yyyy/mm/dd hh:mm');
  sh.getRange(top, 1, n, 3).setHorizontalAlignment('center');
}

/* ─────────────────────────────
   メニュー：ブロック分け表・対戦表を作る（作業表のタブで）
   一度作ったあとは、作業表を手で直すと、5分ごとの自動処理（bracketAutoJob）が作り直す
───────────────────────────── */
function makeBracketSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const work = ss.getActiveSheet();
  const key = metaOf_(work, BK_WORK_META);
  if (!key) return alert_('組み合わせの作業表のタブ（「組合せ 12/28 ミックス」のような名前）を開いてから、もう一度押してください。');
  const r = buildPrints_(ss, work, key, true);
  if (r.error) return alert_(r.error);
  ensureBracketTrigger_();
  PropertiesService.getScriptProperties().setProperty(BK_PRINTED + key, '1');
  ss.setActiveSheet(work);
  const lines = [`ブロック分け表と、${r.blocks}ブロック分の対戦表を、別のファイル「${r.fileName}」に作りました。`,
    'このあと作業表を直すと、5分ほどで自動で作り直されます（すぐ反映したいときは、もう一度このメニューを押してください）。'];
  if (r.unassigned.length) lines.push(`⚠ ブロックが空欄のため、表に入れていないチーム：${r.unassigned.join('、')}`);
  lines.push(`申込一覧のブロック列も更新しました（${r.saved}件）。`);
  showBracketLink_(lines, r.url);
}

const BK_ROLE_META = 'bc_bracket_role';   // 印刷用のタブの役目：group（ブロック分け）／block:3（3ブロックの対戦表）
const BK_DIRTY = 'BKD|';                  // スクリプト プロパティ：作業表が手で直された（値は時刻）
const BK_PRINTED = 'BKP|';                // スクリプト プロパティ：一度表を作った作業表（自動の作り直しの対象）

/* 作業表から、印刷用のファイルのタブを作る・作り直す。
   manual：メニューから（作業表を番号つきで並べ直す）。自動のときは、入力中の人の邪魔をしないよう、空欄だった番号のセルだけ書く
   タブは消さずに中身を書き直す（別のタブで開いている人の画面が消えないように）。いらなくなったブロックのタブだけ消す */
function buildPrints_(ss, work, key, manual) {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(manual ? 60000 : 1000)) return { error: 'ほかの作り直しの途中です。少し待ってから、もう一度押してください。' };
  try {
    PropertiesService.getScriptProperties().deleteProperty(BK_DIRTY + key);
    const [tid, evKey] = key.split('|');
    const ev = evByKey_(evKey);
    const idx = readWorkIdx_(work);
    const rows = idx.map(x => x.vals);
    const before = rows.map(r => r[BK.no]);
    const { blocks, errors, unassigned } = assignBlocks_(rows);
    const out = bracketFile_(true);
    if (manual) shareWithEditors_(ss, out);
    const mine = () => (bracketSheetsAll_(out, BK_PRINT_META)[key] || []);
    if (errors.length || !blocks.length) {
      const why = errors.length ? errors : ['ブロックが1つも入っていません'];
      const g = mine().find(s => metaOf_(s, BK_ROLE_META) === 'group');
      if (g) g.getRange('A1').setValue(`⚠ 作業表に誤りがあるため、作り直しを止めています（下は前の内容）：${why.join('／')}`).setFontColor('#C62828');
      return { error: errors.length
        ? '作れませんでした。作業表を直してから、もう一度押してください。\n\n・' + errors.join('\n・')
        : 'ブロックが1つも入っていません。作業表の「ブロック」列に 1, 2, 3 … を入れてください。' };
    }

    if (manual) writeWork_(work, sortWork_(rows), rows.length);
    else idx.forEach((x, i) => { if (before[i] !== rows[i][BK.no]) work.getRange(x.row, BK.no + 1).setValue(rows[i][BK.no]); });

    const court0 = bkNum_(work.getRange(BK_COURT_CELL).getValue()) || 1;
    const [y, m, d] = tid.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d, 3));   // 日本時間の正午

    (bracketSheetsAll_(ss, BK_PRINT_META)[key] || []).forEach(s => ss.deleteSheet(s));   // 前の版でこのファイルに作ったタブ
    const have = {};
    mine().forEach(s => { const role = metaOf_(s, BK_ROLE_META); if (role && !have[role]) have[role] = s; else out.deleteSheet(s); });

    const want = [{ role: 'group', name: `ブロック分け ${m}/${d} ${BK_SHORT[evKey]}` }]
      .concat(blocks.map(b => ({ role: `block:${b.no}`, name: `対戦表 ${m}/${d} ${BK_LABEL[evKey]}${b.no}`, b })));
    // この大会・種目のタブの位置：使い方のタブと、日付の早い大会のタブの次
    const start = out.getSheets().filter(s => { const v = metaOf_(s, BK_PRINT_META); return !v || v < key; }).length;
    const sheets = want.map((w, i) => {
      let sh = have[w.role];
      delete have[w.role];
      if (sh) {
        resetSheet_(sh);
        if (sh.getName() !== w.name && !out.getSheetByName(w.name)) sh.setName(w.name);
      } else {
        let nm = w.name;
        while (out.getSheetByName(nm)) nm += '（2）';
        sh = out.insertSheet(nm, Math.min(start + i, out.getSheets().length));
        sh.addDeveloperMetadata(BK_PRINT_META, key);
        sh.addDeveloperMetadata(BK_ROLE_META, w.role);
        sh.setTabColor('#A3C4AE');
      }
      return sh;
    });
    Object.values(have).forEach(s => out.deleteSheet(s));   // なくなったブロック
    sheets.forEach((sh, i) => {
      if (sh.getIndex() !== start + i + 1) { out.setActiveSheet(sh); out.moveActiveSheet(start + i + 1); }
    });

    drawGrouping_(sheets[0], date, ev, blocks, court0);
    blocks.forEach((b, i) => drawBlock_(sheets[i + 1], evKey, b, court0));
    const saved = writeResults_(work);
    return {
      blocks: blocks.length, saved, fileName: out.getName(),
      unassigned: unassigned.map(r => r[BK.label] || r[BK.team]),
      url: `${out.getUrl()}#gid=${sheets[0].getSheetId()}`,
    };
  } finally {
    lock.releaseLock();
  }
}

/* タブの中身・書式・結合・行の高さ・列の幅を最初の状態に戻す */
function resetSheet_(sh) {
  const nr = sh.getMaxRows(), nc = sh.getMaxColumns();
  sh.getRange(1, 1, nr, nc).breakApart();
  sh.clear();
  sh.setRowHeights(1, nr, 21);
  sh.setColumnWidths(1, nc, 100);
}

/* 作業表が手で直された（onSheetEdit から）。一度表を作った作業表だけ、自動の作り直しの印を付ける */
function markBracketDirty_(sheet) {
  const key = metaOf_(sheet, BK_WORK_META);
  if (!key) return;
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(BK_PRINTED + key)) props.setProperty(BK_DIRTY + key, String(Date.now()));
}

/* 5分ごとのトリガー：直されてから1分以上たった作業表の表を作り直す（入力の途中で何度も作り直さないように） */
function bracketAutoJob() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const keys = Object.keys(all).filter(k => k.indexOf(BK_DIRTY) === 0 && Date.now() - Number(all[k]) >= 60e3);
  if (!keys.length) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const works = bracketSheets_(ss, BK_WORK_META);
  keys.forEach(k => {
    const key = k.slice(BK_DIRTY.length);
    const work = works[key];
    if (!work) { props.deleteProperty(k); props.deleteProperty(BK_PRINTED + key); return; }   // 作業表を消した
    try {
      const r = buildPrints_(ss, work, key, false);
      if (r.error) console.log('組み合わせ表の自動の作り直しを止めました', key, r.error);
    } catch (err) {
      console.error('組み合わせ表の自動の作り直しに失敗', key, err && err.stack ? err.stack : err);
    }
  });
}

function ensureBracketTrigger_() {
  if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'bracketAutoJob')) return;
  ScriptApp.newTrigger('bracketAutoJob').timeBased().everyMinutes(5).create();
}

/* 作業表の行と、シートの行番号 */
function readWorkIdx_(sh) {
  const last = sh.getLastRow();
  if (last <= BK_HEAD_ROW) return [];
  return sh.getRange(BK_HEAD_ROW + 1, 1, last - BK_HEAD_ROW, BK_COLS.length).getValues()
    .map((vals, i) => ({ row: BK_HEAD_ROW + 1 + i, vals }))
    .filter(x => x.vals.some(v => v !== '' && v !== null));
}

/* 印刷用のファイル（なければ作る）。ファイルのIDはスクリプト プロパティに覚える */
const BK_FILE_PROP = 'BRACKET_FILE_ID';
function bracketFile_(create) {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(BK_FILE_PROP);
  if (id) {
    try { return SpreadsheetApp.openById(id); } catch (e) { /* 消された・開けない → 作り直す */ }
  }
  if (!create) return null;
  const f = SpreadsheetApp.create('ベアーズカップ 組み合わせ表（印刷用）');
  f.setSpreadsheetLocale('ja_JP');
  f.setSpreadsheetTimeZone('Asia/Tokyo');
  const first = f.getSheets()[0].setName('使い方');
  first.getRange(1, 1, 6, 1).setValues([
    ['ベアーズカップ 組み合わせ表（印刷用）'],
    ['このファイルは、申込のスプレッドシートのメニュー「ブロック分け表・対戦表を作る」で自動で作られます。'],
    ['ブロックや番号を直すときは、申込のスプレッドシートの作業表（「組合せ 12/28 ミックス」のタブ）で直して、もう一度「ブロック分け表・対戦表を作る」を押してください（ここのタブが作り直されます）。'],
    ['開催日から7日たった大会のタブは、自動で消えます。'],
    ['このファイルはゴミ箱に入れないでください（入れてしまったときは、ゴミ箱から戻してください）。'],
    ['印刷：対戦表のタブを開いて、ファイル → 印刷 →「横向き」「幅に合わせる」'],
  ]);
  first.getRange('A1').setFontWeight('bold').setFontSize(14);
  first.setColumnWidth(1, 900);
  first.getRange('A2:A6').setWrap(true);
  props.setProperty(BK_FILE_PROP, f.getId());
  return f;
}

/* 申込のスプレッドシートの持ち主・編集者が、印刷用のファイルも開けるようにする（足りない人だけ足す） */
function shareWithEditors_(ss, f) {
  try {
    const have = {};
    f.getEditors().concat([f.getOwner()]).filter(Boolean).forEach(u => { have[u.getEmail()] = true; });
    const want = ss.getEditors().concat([ss.getOwner()]).filter(Boolean).map(u => u.getEmail()).filter(e => e && !have[e]);
    if (want.length) f.addEditors(want);
  } catch (err) {
    console.error('印刷用のファイルの共有に失敗', err && err.message);
  }
}

/* メッセージと「開く」ボタンの画面（アラートにはリンクを置けないため） */
function showBracketLink_(lines, url) {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const html = `<!DOCTYPE html><html><head><base target="_top"><style>
  body{font-family:sans-serif;font-size:14px;color:#1a1a1a;margin:0;padding:4px 2px}
  p{margin:0 0 10px;white-space:pre-wrap}
  a.btn{display:inline-block;margin-top:6px;padding:10px 16px;font-weight:bold;border-radius:6px;background:#1a1a1a;color:#fff;text-decoration:none}
  button{margin-left:8px;padding:10px 16px;font-size:14px;border:0;border-radius:6px;background:#eee;cursor:pointer}
</style></head><body>
  ${lines.map(l => `<p>${esc(l)}</p>`).join('')}
  <a class="btn" href="${esc(url)}" target="_blank" rel="noopener" onclick="setTimeout(function(){google.script.host.close()},300)">組み合わせ表を開く（新しいタブ）</a>
  <button onclick="google.script.host.close()">閉じる</button>
</body></html>`;
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(460).setHeight(300), '組み合わせ表');
}

/* メニュー：組み合わせ表（印刷用）のファイルを開く */
function openBracketFile() {
  const f = bracketFile_(false);
  if (!f) return alert_('まだ組み合わせ表を作っていません。作業表のタブで「ブロック分け表・対戦表を作る」を押すと、ファイルができます。');
  showBracketLink_(['組み合わせ表（印刷用）のファイルを開きます。'], f.getUrl());
}

function courtsOf_(court0, block) {
  const c = court0 + (block - 1) * 2;
  return `${c}・${c + 1}`;
}

/* ブロック分け表（コート・ブロックごとに、番号順に「姓・姓」とチーム名） */
function drawGrouping_(sh, date, ev, blocks, court0) {
  const max = Math.max(...blocks.map(b => b.size));
  const nc = 2 + max;
  sh.getRange(1, 1).setValue(`${dateJa_(date)}　${ev.name}　組み合わせ表`).setFontWeight('bold').setFontSize(14);
  const head = ['', 'コート'];
  for (let i = 1; i <= max; i++) head.push(i);
  sh.getRange(2, 1, 1, nc).setValues([head]).setFontWeight('bold').setBackground('#EEEEEA');
  blocks.forEach((b, i) => {
    const r = 3 + i * 2;
    const names = ['', ''], teams = ['', ''];
    for (let j = 0; j < max; j++) {
      const s = b.slots[j];
      names.push(s ? s[BK.label] : '');
      teams.push(s ? s[BK.team] : '');
    }
    names[0] = `${b.no}ブロック`;
    names[1] = courtsOf_(court0, b.no);
    sh.getRange(r, 1, 2, nc).setValues([names, teams]);
    sh.getRange(r, 1, 2, 1).merge();
    sh.getRange(r, 2, 2, 1).merge();
    sh.getRange(r, 3, 1, max).setFontSize(12).setFontWeight('bold');
    sh.getRange(r + 1, 3, 1, max).setFontSize(10);
    sh.getRange(r, 1, 2, nc).setBorder(true, true, true, true, true, false, '#000000', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
    sh.getRange(r, 3, 1, max).setBorder(null, null, true, null, null, null, '#000000', SpreadsheetApp.BorderStyle.DOTTED);
  });
  const all = sh.getRange(2, 1, 1 + blocks.length * 2, nc);
  all.setHorizontalAlignment('center').setVerticalAlignment('middle');
  sh.getRange(2, 1, 1, nc).setBorder(true, true, true, true, true, null, '#000000', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  sh.setColumnWidth(1, 80);
  sh.setColumnWidth(2, 60);
  for (let c = 3; c <= nc; c++) sh.setColumnWidth(c, 115);
  sh.setRowHeight(2, 28);
  for (let r = 3; r < 3 + blocks.length * 2; r++) sh.setRowHeight(r, 26);
  sh.setHiddenGridlines(true);
}

/* 本部提出用の対戦表（1ブロック） */
function drawBlock_(sh, evKey, b, court0) {
  const n = b.size;
  const nc = 2 + n + 3;
  const MED = SpreadsheetApp.BorderStyle.SOLID_MEDIUM, THIN = SpreadsheetApp.BorderStyle.SOLID;
  sh.getRange('B1').setValue('本部提出用').setFontSize(14);
  sh.getRange('B2').setValue(`${courtsOf_(court0, b.no)}コート　　${BK_RULE}`).setFontSize(12);

  const head = [`${BK_LABEL[evKey]}${b.no}`, ''];
  for (let i = 1; i <= n; i++) head.push(i);
  head.push('勝-敗', '試合\n得点', '順位');
  sh.getRange(3, 1, 1, nc).setValues([head]).setFontWeight('bold');
  sh.getRange(3, 1, 1, 2).merge().setFontSize(13);
  sh.getRange(3, 1, 1, nc).setBorder(true, true, true, true, true, null, '#000000', MED);

  const top = 4;
  const body = [];
  b.slots.forEach((s, i) => {
    const r1 = [i + 1, s ? s[BK.label] : ''], r2 = ['', s ? s[BK.team] : ''];
    for (let j = 1; j <= n; j++) { r1.push(j === i + 1 ? '' : '-'); r2.push(''); }
    r1.push('', '', ''); r2.push('', '', '');
    body.push(r1, r2);
  });
  sh.getRange(top, 1, n * 2, nc).setValues(body);
  for (let i = 0; i < n; i++) {
    const r = top + i * 2;
    sh.getRange(r, 1, 2, 1).merge();
    for (let c = 3; c <= nc; c++) sh.getRange(r, c, 2, 1).merge();
    sh.getRange(r, 1, 2, nc).setBorder(true, true, true, true, true, null, '#000000', MED);
    sh.getRange(r, 2).setFontSize(12).setFontWeight('bold').setBorder(null, null, true, null, null, null, '#000000', THIN);
    sh.getRange(r + 1, 2).setFontSize(10);
    sh.getRange(r, 3 + i, 2, 1).setBackground('#9E9E9E');   // 自分どうしのマス（斜線の代わり）
  }
  sh.getRange(3, 1, 1 + n * 2, nc).setHorizontalAlignment('center').setVerticalAlignment('middle');
  sh.getRange(top, 3, n * 2, n).setFontColor('#8A8A86');

  const lines = orderLines_(n, matchOrder_(n));
  const r0 = top + n * 2 + 1;
  sh.getRange(r0, 1).setValue('試合順（ ）は審判').setFontWeight('bold');
  lines.forEach((l, i) => {
    sh.getRange(r0 + 1 + i, 1, 1, nc).merge().setValue(l).setFontSize(11).setVerticalAlignment('middle');
    sh.setRowHeight(r0 + 1 + i, 24);
  });
  sh.getRange(r0 + 1, 1, lines.length, nc).setBorder(true, true, true, true, null, null, '#000000', MED);

  sh.setColumnWidth(1, 30);
  sh.setColumnWidth(2, 130);
  for (let c = 3; c < 3 + n; c++) sh.setColumnWidth(c, 80);
  sh.setColumnWidth(3 + n, 70);
  sh.setColumnWidth(4 + n, 55);
  sh.setColumnWidth(5 + n, 55);
  sh.setRowHeight(1, 32);
  sh.setRowHeight(2, 24);
  sh.setRowHeight(3, 38);
  for (let r = top; r < top + n * 2; r++) sh.setRowHeight(r, 30);
  sh.setHiddenGridlines(true);
}

/* ─────────────────────────────
   メニュー：順位を申込一覧に記録する（作業表のタブで）
───────────────────────────── */
function recordBracketResults() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const work = ss.getActiveSheet();
  if (!metaOf_(work, BK_WORK_META)) return alert_('組み合わせの作業表のタブ（「組合せ 12/28 ミックス」のような名前）を開いてから、もう一度押してください。');
  const n = writeResults_(work);
  alert_(`申込一覧の「ブロック」「順位」列に記録しました（${n}件）。次の大会の作業表の「前回のブロック-順位」に出ます。`);
}

/* 作業表のブロック・順位を、申込一覧の X・Y 列に書く。書いた件数を返す */
function writeResults_(work) {
  const want = {};
  readWork_(work).forEach(r => {
    const id = String(r[BK.id]).trim();
    if (id) want[id] = [bkNum_(r[BK.block]) || '', bkNum_(r[BK.place]) || ''];
  });
  if (!Object.keys(want).length) return 0;
  return withLock_(() => {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('申込一覧');
    const last = lastRowOf_(sh);
    if (last < 2) return 0;
    const ids = sh.getRange(2, COL.id + 1, last - 1, 1).getValues();
    const range = sh.getRange(2, COL.block + 1, last - 1, 2);
    const vals = range.getValues();
    let count = 0;
    ids.forEach((r, i) => {
      const w = want[String(r[0]).trim()];
      if (!w) return;
      vals[i] = w;
      count++;
    });
    if (count) range.setValues(vals);
    return count;
  });
}

/* ─────────────────────────────
   目印・片付け
───────────────────────────── */
function metaOf_(sh, key) {
  const m = sh.getDeveloperMetadata().find(x => x.getKey() === key);
  return m ? m.getValue() : null;
}
/* { '大会|種目': シート }（同じ値が複数あれば最初のもの） */
function bracketSheets_(ss, key) {
  const out = {};
  ss.getSheets().forEach(s => { const v = metaOf_(s, key); if (v && !out[v]) out[v] = s; });
  return out;
}
function bracketSheetsAll_(ss, key) {
  const out = {};
  ss.getSheets().forEach(s => { const v = metaOf_(s, key); if (v) (out[v] = out[v] || []).push(s); });
  return out;
}

/* 開催日から7日すぎた大会の印刷用タブを消す（hourlyJob から） */
function cleanBracketPrints_() {
  const limit = dateKey_(new Date(Date.now() - VIEW_KEEP_DAYS * 864e5));
  [SpreadsheetApp.getActiveSpreadsheet(), bracketFile_(false)].filter(Boolean).forEach(f => {
    Object.entries(bracketSheetsAll_(f, BK_PRINT_META)).forEach(([k, list]) => {
      if (k.split('|')[0] < limit) list.forEach(s => f.deleteSheet(s));
    });
  });
}

/* ─────────────────────────────
   メニュー：ブロックの下書きを入れる（作業表のタブで）
   ブロックが空欄の行に、今の並び（ランクの高い順）で、決めた組数ずつ 1, 2, 3 … を入れる。運営はこれを直して使う
───────────────────────────── */
function draftBlocks() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const work = ss.getActiveSheet();
  if (!metaOf_(work, BK_WORK_META)) return alert_('組み合わせの作業表のタブ（「組合せ 12/28 ミックス」のような名前）を開いてから、もう一度押してください。');
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt('ブロックの下書き', '1ブロックの組数を入れてください（例：8）。\nブロックが空欄のチームだけに、ランクの高い順で入れます。', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const per = bkNum_(res.getResponseText());
  if (!per || per < 2 || per > BK_MAX) return alert_(`2〜${BK_MAX}の数を入れてください。`);
  const rows = readWork_(work);
  const n = draftBlocks_(rows, per);
  writeWork_(work, sortWork_(rows), rows.length);
  markBracketDirty_(work);
  alert_(n ? `${n}組にブロックを入れました。入れ替えたいところを直してから「ブロック分け表・対戦表を作る」を押してください。` : 'ブロックが空欄のチームはありませんでした。');
}

/* ブロックが空欄の行に、使われている一番大きいブロックの次から per 組ずつ入れる。最後の1ブロックが少なすぎるときは、前のブロックに振り分ける。入れた数を返す */
function draftBlocks_(rows, per) {
  const empty = sortWork_(rows).filter(r => !bkNum_(r[BK.block]) && (String(r[BK.label]).trim() || String(r[BK.team]).trim()));
  if (!empty.length) return 0;
  const start = Math.max(0, ...rows.map(r => bkNum_(r[BK.block]))) + 1;
  let count = Math.ceil(empty.length / per);
  if (count > 1 && empty.length % per && empty.length % per < Math.ceil(per / 2) && Math.ceil(empty.length / (count - 1)) <= BK_MAX) count--;
  const size = Math.ceil(empty.length / count);
  empty.forEach((r, i) => { r[BK.block] = start + Math.floor(i / size); });
  return empty.length;
}

/* ─────────────────────────────
   メニュー：組み合わせ表のテスト用データを入れる（本番では実行しない）
   ・10日後の大会：ミックス60組・女子24組の参加確定（＋キャンセル待ち・取消を少し）
   ・14日前の大会：ミックスの40組（上と同じペア）に、ブロック・順位を記録済み → 作業表の「前回」に出る
   申込IDは TEST-B…、大会にはテスト用のメモを付けるので、「テスト用データを消す」で消える
───────────────────────────── */
function seedBracketTestData() {
  if (!ownerOnly_()) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tour = ss.getSheetByName('大会');
  const entry = ss.getSheetByName('申込一覧');
  if (!tour || !entry) return alert_('先にメニュー「初期設定」を実行してください。');
  if (findRowsByPrefix_(entry, 'TEST-B').length) return alert_('組み合わせ表のテスト用データはすでに入っています。入れ直すときは、先に「テスト用データを消す」を実行してください。');

  const now = new Date();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const have = tourDateKeys_(tour);
  const freeDay = n => { let d; for (;; n++) { d = new Date(base.getTime() + n * 864e5); if (!have.includes(dateKey_(d))) return d; } };
  const next = freeDay(10);
  const past = freeDay(-14);
  const tRow = lastRowOf_(tour) + 1;
  tour.getRange(tRow, 1, 2, 1).setValues([[past], [next]]);
  tour.getRange(tRow, 5, 2, 2).setValues([[24, 64], [24, 64]]);
  tour.getRange(tRow, 12, 2, 1).setValues([[true], [true]]);
  tour.getRange(tRow, 1, 2, 1).setNotes([[DEMO_NOTE], [DEMO_NOTE]]);

  const rows = bracketTestRows_(past, next);
  entry.getRange(lastRowOf_(entry) + 1, 1, rows.length, rows[0].length).setValues(rows);
  syncTourTabsQuiet_();
  alert_('組み合わせ表のテスト用データを入れました。\n' +
    `・${dateJa_(next)}：ミックス60組・女子24組（参加確定）\n` +
    `・${dateJa_(past)}：ミックス40組（ブロック・順位を記録済み。作業表の「前回」に出ます）\n\n` +
    `メニュー「組み合わせの作業表を作る・最新にする」で ${dateJa_(next)} を選んでください。`);
}

/* テスト用の申込一覧の行（名前はすべて架空） */
function bracketTestRows_(past, next) {
  const SUR = ['青木', '石川', '上田', '遠藤', '大野', '加藤', '木村', '工藤', '小池', '斉藤', '坂口', '島田', '杉山', '関', '高木', '竹内',
    '千葉', '土屋', '寺田', '内藤', '中島', '西田', '野村', '橋本', '浜田', '平野', '福田', '藤井', '本田', '前川', '松尾', '三浦',
    '宮本', '村上', '望月', '森田', '安田', '矢野', '横山', '和田'];
  const MALE = ['一郎', '健太', '翔', '大輔', '誠', '拓也', '直樹', '浩', '亮', '修'];
  const FEMALE = ['花子', '美咲', '由美', '恵', '彩', '香織', '真理', '幸', '陽子', '友美', '舞', '綾'];
  const TEAMS = ['くまクラブ', 'ラリーズ', 'スマッシュ会', 'ピンポン同好会', 'みどりTTC', '水曜クラブ', '個人', 'さくら卓球', 'フォア会',
    'ドライブ', 'カットマンズ', '日曜クラブ', 'サーブ隊', '個人', 'ループ', 'あおぞら'];
  const at = (d, i) => new Date(d.getTime() - (30 - i * 0.4) * 864e5 + (i % 12) * 3600e3);
  const rankOfI = (i, n) => RANK_OPTIONS[Math.floor(((i * 37) % n) * RANK_OPTIONS.length / n)];   // 申し込み順とランクを混ぜる
  const row = (id, a, d, ev, team, s1, g1, s2, g2, rank, st, block, place) =>
    [id, a, d, ev, team, s1, g1, s2, g2, `0901234${String(id.replace(/\D/g, '')).padStart(4, '0')}`, rank, st, st === ST_WAIT ? a : '',
      '', false, '', false, false, '', st === ST_CANCEL ? a : '', 'LINE', '', '', block, place];
  const out = [];
  let no = 1;
  const id = () => `TEST-B${String(no++).padStart(3, '0')}`;
  const mixPair = i => [SUR[i % 40], MALE[(i * 7 + Math.floor(i / 40) * 3) % 10], SUR[(i * 3 + 11) % 40], FEMALE[(i * 5) % 12], TEAMS[(i * 5) % 16]];
  const wdPair = i => [SUR[(i * 7 + 3) % 40], FEMALE[(i * 3) % 12], SUR[(i * 11 + 20) % 40], FEMALE[(i * 7 + 4) % 12], TEAMS[(i * 3 + 1) % 16]];

  // 14日前の大会：ミックス40組（5ブロック×8組）。ブロック・順位つき
  for (let i = 0; i < 40; i++) {
    const [s1, g1, s2, g2, team] = mixPair(i);
    out.push(row(id(), at(past, i), past, 'ミックスダブルス', team, s1, g1, s2, g2, rankOfI(i, 60), ST_OK, Math.floor(i / 8) + 1, ((i * 3) % 8) + 1));
  }
  // 10日後の大会：ミックス60組＋キャンセル待ち2・取消2、女子24組＋取消1
  for (let i = 0; i < 64; i++) {
    const [s1, g1, s2, g2, team] = mixPair(i);
    const st = i < 60 ? (i === 13 || i === 27 ? ST_CANCEL : ST_OK) : i < 62 ? ST_WAIT : ST_OK;
    out.push(row(id(), at(next, i), next, 'ミックスダブルス', team, s1, g1, s2, g2, rankOfI(i, 60), st, '', ''));
  }
  for (let i = 0; i < 25; i++) {
    const [s1, g1, s2, g2, team] = wdPair(i);
    out.push(row(id(), at(next, i), next, '女子ダブルス', team, s1, g1, s2, g2, rankOfI(i, 25), i === 6 ? ST_CANCEL : ST_OK, '', ''));
  }
  return out;
}
