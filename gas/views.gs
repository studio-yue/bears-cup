/**
 * 大会ごとのタブ（表示用）
 *
 * 「大会」タブにある大会ごとに、「12/28（月）」のようなタブを作り、その大会の申し込みを
 * 種目 → 状態（参加確定 → キャンセル待ち）→ 受付順・待ち順に並べて見せる。
 *
 * ・中身は数式で「申込一覧」から読むだけ（台帳は申込一覧の1つのまま。GASの読み書きは変えない）
 *   状態の変更（繰り上げ・取消）・キャンセル料の支払い済み・ブロック・順位の入力は「申込一覧」で行う
 * ・1時間ごとのトリガー（hourlyJob）で、新しい大会のタブを足し、終わった大会（開催日から7日過ぎ）や
 *   「大会」タブから消した大会のタブを片付ける。表示用なので、消してもデータは消えない
 * ・メニュー「大会ごとのタブを作り直す」で、すぐに作り直せる
 * ・どのタブが表示用かは、シートに付けた目印（デベロッパー メタデータ）で見分ける。運営がタブ名を変えても大丈夫
 */

const VIEW_META = 'bc_tour_view';
const VIEW_KEEP_DAYS = 7;   // 開催日からこの日数が過ぎたら、タブを片付ける

/* メニュー：大会ごとのタブを作り直す（表示用のタブを全部消して、作り直す） */
function rebuildTourTabs() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('大会') || !ss.getSheetByName('申込一覧')) return alert_('先にメニュー「初期設定」を実行してください。');
  const active = ss.getActiveSheet();
  Object.values(tourViews_(ss)).forEach(s => ss.deleteSheet(s));
  const r = syncTourTabs_();
  if (active && tourViewKey_(active) === null) { try { ss.setActiveSheet(active); } catch (e) { /* 消したタブだった */ } }
  alert_(r.keys.length
    ? `大会ごとのタブを作り直しました：${r.names.join('、')}\n\n表示用のタブです。状態の変更（繰り上げなど）は「申込一覧」で行ってください。`
    : `タブを作る大会がありません（開催日が${VIEW_KEEP_DAYS}日以上前の大会は作りません）。`);
}

/* 足りないタブを足し、いらなくなったタブを消して、並べ直す。hourlyJob からも呼ぶ */
function syncTourTabs_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tour = ss.getSheetByName('大会');
  const entry = ss.getSheetByName('申込一覧');
  if (!tour || !entry) return { keys: [], names: [] };

  const limit = dateKey_(new Date(Date.now() - VIEW_KEEP_DAYS * 864e5));
  const last = lastRowOf_(tour);
  const dates = {};
  if (last > 1) {
    tour.getRange(2, 1, last - 1, 1).getValues().forEach(r => {
      if (r[0] instanceof Date && dateKey_(r[0]) >= limit) dates[dateKey_(r[0])] = r[0];
    });
  }

  const views = tourViews_(ss);
  Object.keys(views).forEach(k => { if (!dates[k]) { ss.deleteSheet(views[k]); delete views[k]; } });
  const keys = Object.keys(dates).sort();
  keys.forEach(k => { if (!views[k]) views[k] = buildTourTab_(ss, k, dates[k]); });

  // 「申込一覧」のすぐ右に、日付の近い順に並べる（並べ替えで選んでいるタブが変わらないように、あとで戻す）
  const changed = keys.some((k, i) => views[k].getIndex() !== entry.getIndex() + 1 + i);
  if (changed) {
    let active = null;
    try { active = ss.getActiveSheet(); } catch (e) { /* トリガーから */ }
    keys.forEach((k, i) => { ss.setActiveSheet(views[k]); ss.moveActiveSheet(entry.getIndex() + 1 + i); });
    if (active) { try { ss.setActiveSheet(active); } catch (e) { /* 消したタブ */ } }
  }
  return { keys, names: keys.map(k => views[k].getName()) };
}

/* ほかの操作のあとに呼ぶ（失敗しても、その操作は止めない） */
function syncTourTabsQuiet_() {
  try { syncTourTabs_(); } catch (err) { console.error('大会ごとのタブの更新に失敗', err && err.stack ? err.stack : err); }
}

/* 表示用のタブ：{ 'yyyy-MM-dd': シート } */
function tourViews_(ss) {
  const out = {};
  ss.getSheets().forEach(s => { const k = tourViewKey_(s); if (k) out[k] = s; });
  return out;
}
function tourViewKey_(sh) {
  const m = sh.getDeveloperMetadata().find(d => d.getKey() === VIEW_META);
  return m ? m.getValue() : null;
}

function buildTourTab_(ss, key, date) {
  const [y, m, d] = key.split('-').map(Number);
  let name = `${m}/${d}（${WEEK_JA[weekIndex_(date)]}）`;
  if (ss.getSheetByName(name)) name += ' 大会';   // 同じ名前のタブを運営が作っていたとき
  const sh = ss.insertSheet(name);
  sh.addDeveloperMetadata(VIEW_META, key);
  sh.setTabColor(COLORS.headAuto);

  const D = `DATE(${y},${m},${d})`;
  const E = '申込一覧';
  sh.getRange('A1').setValue(`${dateJa_(date)}　ベアーズカップの申し込み`).setFontWeight('bold').setFontSize(14);

  // 集計
  sh.getRange('A3:E3').setValues([['種目', '参加確定', '定員', 'キャンセル待ち', '取消']]);
  styleHeader_(sh, 5, [], 3);
  EVENTS.forEach((ev, i) => {
    const r = 4 + i;
    const cnt = st => `=COUNTIFS(${E}!C:C, ${D}, ${E}!D:D, "${ev}", ${E}!L:L, "${st}")`;
    sh.getRange(r, 1).setValue(ev);
    sh.getRange(r, 2).setFormula(cnt('参加確定'));
    sh.getRange(r, 3).setFormula(`=IFERROR(VLOOKUP(${D}, 大会!A:F, ${i === 0 ? 5 : 6}, FALSE), "")`);
    sh.getRange(r, 4).setFormula(cnt('キャンセル待ち'));
    sh.getRange(r, 5).setFormula(cnt('取消'));
  });
  sh.getRange('A6').setValue('このタブは表示用です（自動で作り直されます）。状態の変更（繰り上げ・取消）・キャンセル料の支払い済み・ブロック・順位は「申込一覧」で入力してください。取消の申し込みはここには出しません。')
    .setFontColor(COLORS.headAuto);

  // 一覧：種目（女子 → ミックス）→ 状態（参加確定 → キャンセル待ち）→ 受付順（キャンセル待ちは待ち順）
  const cols = ['申込ID', '受付日時', '種目', 'チーム名', '選手1', '選手2', '申告ランク', '状態', '待ち順', '電話番号', '重複の疑い', '名前重複', '申込経路', 'メールアドレス'];
  const HEAD = 8;
  sh.getRange(HEAD, 1, 1, cols.length).setValues([cols]);
  styleHeader_(sh, cols.length, [], HEAD);
  // 申込一覧の列：A=申込ID … Z=待ち順（setup.gs の ENTRY_HEADERS）
  const c = l => `${E}!${l}2:${l}`;
  const fullCol = (s, g) => `TRIM(${c(s)}&" "&${c(g)})`;
  const pick = `ARRAYFORMULA({${[c('A'), c('B'), c('D'), c('E'), fullCol('F', 'G'), fullCol('H', 'I'), c('K'), c('L'), c('Z'), c('J'), c('Q'), c('R'), c('U'), c('W')].join(', ')}, ` +
    `IF(${c('D')}="${EVENTS[0]}", 1, 2), IF(${c('L')}="参加確定", 1, 2), IF(${c('L')}="キャンセル待ち", ${c('Z')}, ${c('B')})})`;
  const n = cols.length;
  sh.getRange(HEAD + 1, 1).setFormula(
    `=IFERROR(CHOOSECOLS(SORT(FILTER(${pick}, ${c('C')}=${D}, ${c('L')}<>"取消", ${c('A')}<>""), ${n + 1}, TRUE, ${n + 2}, TRUE, ${n + 3}, TRUE), ` +
    `SEQUENCE(1, ${n})), "まだ申し込みはありません")`);
  sh.getRange(`B${HEAD + 1}:B`).setNumberFormat('yyyy/mm/dd hh:mm');
  sh.getRange(`J${HEAD + 1}:J`).setNumberFormat('@');

  // 色分け（申込一覧と同じ色）
  const body = sh.getRange(`A${HEAD + 1}:N`);
  const rule = (f, bg) => SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(f).setBackground(bg).setRanges([body]).build();
  sh.setConditionalFormatRules([
    rule(`=$K${HEAD + 1}=TRUE`, COLORS.dup),
    rule(`=$L${HEAD + 1}=TRUE`, COLORS.nameDup),
    rule(`=$H${HEAD + 1}="キャンセル待ち"`, COLORS.wait),
  ]);

  widths_(sh, [80, 120, 120, 130, 110, 110, 70, 100, 60, 110, 80, 70, 80, 200]);
  sh.setFrozenRows(HEAD);
  sh.protect().setDescription('表示用のタブ。直すときは「申込一覧」で').setWarningOnly(true);
  return sh;
}
