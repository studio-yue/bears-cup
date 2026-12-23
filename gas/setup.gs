/**
 * ベアーズカップ 申し込み台帳 ― スプレッドシートの初期設定
 *
 * 使い方（手順書 GUIDE.md の「C」）：
 *   スプレッドシートのメニュー「ベアーズカップ」→「初期設定」
 *
 * ・何度実行してもデータは消えない。足りないタブ・列だけを足し、書式・プルダウン・色分けを整え直す（仕様書 5.1.1）
 * ・見出しが想定と違う列があるタブは、壊さないようにそのタブの整備を止めて、知らせる
 * ・テスト用データはメニュー「テスト用データを入れる」「テスト用データを消す」で出し入れする（本番では入れない）
 * ・列の順番は GAS（API）と合わせてあるので、入れ替えたり消したりしない（仕様書 5.5）
 */

/* ── 列の定義（仕様書 5.2〜5.4 と同じ順番。API もこの定義を使う） ── */
const TOURNAMENT_HEADERS = [
  '開催日', '曜日', '申込締切', '締切日（自動）',
  '女子ダブルス定員', 'ミックス定員',
  '女子 参加確定', '女子 キャンセル待ち', 'ミックス 参加確定', 'ミックス キャンセル待ち',
  '会場（いつもと違う回だけ）', '公開',
];
// A〜Y は GAS が読み書きする列、Z（待ち順）は数式。ブロック・順位は運営が入れる（組み合わせ表・前回の成績に使う）
const ENTRY_HEADERS = [
  '申込ID', '受付日時', '開催日', '種目', 'チーム名', '選手1 姓', '選手1 名', '選手2 姓', '選手2 名', '電話番号',
  '申告ランク', '状態', 'キャンセル待ち登録日時', 'キャンセル料', 'キャンセル料支払い済み', 'キャンセル料の連絡日',
  '重複の疑い', '名前重複', '最終変更日時', '取消日時', '申込経路', 'LINE表示名', 'メールアドレス', 'ブロック', '順位', '待ち順',
];
const SAVED_HEADERS     = ['LINEユーザーID', '種目', 'チーム名', '選手1 姓', '選手1 名', '選手2 姓', '選手2 名', 'ランク', '電話番号', '更新日時'];
const HISTORY_HEADERS   = ['日時', '申込ID', '変更者（LINE表示名）', '項目', '変更前', '変更後'];
const PRIVATE_HEADERS   = ['申込ID', 'LINEユーザーID', '変更用トークン'];
// Webhook（join イベント）で届いたIDを記録するだけのタブ。署名を確かめられないため、設定タブへは自動で入れない
const CANDIDATE_HEADERS = ['受信日時', '種類', 'ID', 'メモ'];

const SHEET_NAMES = {
  tour: '大会', entry: '申込一覧', view: '大会別ビュー', player: '選手履歴',
  history: '変更履歴', saved: '保存内容', priv: '非公開', candidate: '通知先の候補', conf: '設定',
};
const SHEET_ORDER = ['大会', '申込一覧', '大会別ビュー', '選手履歴', '変更履歴', '保存内容', '非公開', '通知先の候補', '設定'];

const EVENTS   = ['女子ダブルス', 'ミックスダブルス'];
const RANKS    = ['A', 'B', 'C', 'D'];
// 申告ランク：1つ、または隣り合う2つ（あいだの実力の人向け）
const RANK_OPTIONS = ['A', 'AB', 'B', 'BC', 'C', 'CD', 'D'];
const STATUSES = ['参加確定', 'キャンセル待ち', '取消'];
const ROUTES   = ['LINE', 'メール', '電話・SMS', '会場'];
const NOTIFY_MODES = ['1件ずつ', '1日1回まとめて'];

/* 設定タブ：[項目, 初期値, メモ]。API は A列の項目名で値を探す。
   すでにある項目の値は上書きしない（足りない項目だけ下に足す） */
const SETTING_ROWS = [
  ['運営の通知先ID', '', 'LINEのグループID（C で始まる）。「通知先の候補」タブで、運営グループのIDか確かめてから手で貼る。自動では入りません'],
  ['新しい申し込みの通知', '1件ずつ', '1件ずつ／1日1回まとめて（変更・取り消しの通知は常に1件ずつ）'],
  ['残り枠を数で見せる基準（組）', '10', '残りがこの数以下になったら「残り◯組」と表示。多いあいだは「受付中」だけ'],
  ['サイトのURL', 'https://studio-yue.github.io/bears-cup/', 'LINEで送る変更用URLの元。本番に移るときに差し替える'],
  ['振込先（キャンセル料）', '', 'キャンセル料がかかったとき、LINEでご本人に送る振込先（銀行名・支店・種類・口座番号・名義）。セルの中で改行してよい'],
  ['キャンセル料の支払い期限（日）', '7', '取り消しの連絡・催促から何日以内に払ってもらうか。過ぎても払われていなければ、この日数おきに催促する'],
  ['キャンセル料の催促を送る時刻（時）', '10', '催促（ご本人へ）と未払いの報告（運営へ）を送る時（0〜23）'],
  ['まとめて送る時刻（時）', '20', '「1日1回まとめて」のとき、この時（0〜23）に前回からの新しい申し込みを1通にまとめて送る'],
  ['メールの申込フォームのURL', '', 'メニュー「フォームを作る」で自動で入る。サイトの「メールで申し込む」のリンク先'],
  ['お問い合わせフォームのURL', '', 'メニュー「フォームを作る」で自動で入る。サイトの「お問い合わせフォームへ」のリンク先'],
  ['', '', ''],
  ['■ 共通情報（サイトの「ベアーズカップについて」に表示）', '', ''],
  ['主催', 'ベアーズカップ運営委員会', ''],
  ['会場名', '東京武道館', ''],
  ['住所', '〒120-0005 東京都足立区綾瀬3-20-1', ''],
  ['会場電話番号', '03-5697-2111', ''],
  ['開場時刻', '9:00', ''],
  ['受付締切時刻', '9:30', ''],
  ['試合形式', '7〜9チームのリーグ戦（ランク別）', ''],
  ['参加費', '1チーム 2,400円（会場で当日払い）', 'サイトに表示する文'],
  ['参加費（円）', '2400', 'キャンセル料の計算とLINEの文面に使う数字'],
  ['使用球', 'ニッタク 3スター クリーンボール', ''],
  ['キャンセル規定', '開催日の6日前から当日まで（開催日を含めて7日以内）のキャンセルは、参加費の100%のキャンセル料がかかります', ''],
  ['注意事項', '競技場内外での事故・盗難・紛失等については一切責任を負いかねます', ''],
];

/* テスト用の大会の目印（開催日のセルのメモ） */
const DEMO_NOTE = 'テスト用の大会（メニュー「テスト用データを消す」で消えます）';

/* テスト用（DEV_MODE）の仮のLINEユーザー。API の DEV_MODE と同じ値 */
const DEV_USER_IDS = ['dev-user-1', 'dev-user-2'];

/* 色（サイトのトークンに寄せた、シートで見やすい淡い色） */
const COLORS = {
  head:      '#1A1A1A',  // 見出し（運営が入力する列）
  headText:  '#FFFFFF',
  headAuto:  '#8A8A86',  // 見出し（自動で入る列：触らない）
  cancel:    '#EEEEEA',  // 取消
  feeDue:    '#F9D3D3',  // キャンセル料が未払い
  feeText:   '#C62828',
  cancelTxt: '#8A8A86',
  dup:       '#FDE2E2',  // 重複の疑い
  nameDup:   '#FFE9D6',  // 名前重複
  wait:      '#FFF4CC',  // キャンセル待ち
  changed:   '#E3F0FF',  // 変更あり
  inputBg:   '#FFF8E7',  // ビューの入力セル
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('ベアーズカップ')
    .addItem('申し込みを手入力で追加', 'openManualEntry')
    .addItem('メールの申込フォームの大会を今すぐ更新', 'refreshEntryFormMenu')
    .addItem('大会ごとのタブを作り直す', 'rebuildTourTabs')
    .addSeparator()
    .addItem('組み合わせの作業表を作る・最新にする', 'openBracketWork')
    .addItem('ブロック分け表・対戦表を作る（作業表のタブで）', 'makeBracketSheets')
    .addItem('ブロックの下書きを入れる（作業表のタブで）', 'draftBlocks')
    .addItem('順位を申込一覧に記録する（作業表のタブで）', 'recordBracketResults')
    .addItem('組み合わせ表（印刷用）のファイルを開く', 'openBracketFile')
    .addSeparator()
    .addItem('初期設定', 'setupSpreadsheet')
    .addItem('フォームを作る', 'setupForms')
    .addItem('LINEとの接続を許可する', 'allowLineAccess')
    .addItem('本番前の片付け', 'openGoLive')
    .addSeparator()
    .addItem('テスト用データを入れる', 'seedDemoData')
    .addItem('締切テスト用の大会を足す', 'addDeadlineTestTours')
    .addItem('組み合わせ表のテスト用データを入れる', 'seedBracketTestData')
    .addItem('テスト用データを消す', 'clearSamples')
    .addToUi();
}

/* ─────────────────────────────
   初期設定（何度実行しても壊れない）
───────────────────────────── */
function setupSpreadsheet() {
  if (!ownerOnly_()) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetLocale('ja_JP');
  ss.setSpreadsheetTimeZone('Asia/Tokyo');

  const created = [];
  const sh = {};
  SHEET_ORDER.forEach(name => {
    let s = ss.getSheetByName(name);
    if (!s) { s = ss.insertSheet(name); created.push(name); }
    sh[name] = s;
  });
  const isNew = name => created.includes(name);

  const problems = [
    ...buildTournaments_(sh['大会'], isNew('大会')),
    ...buildEntries_(sh['申込一覧'], isNew('申込一覧')),
    ...buildView_(sh['大会別ビュー'], isNew('大会別ビュー')),
    ...buildPlayer_(sh['選手履歴'], isNew('選手履歴')),
    ...buildSimple_(sh['保存内容'], SAVED_HEADERS, [160, 120, 140, 70, 70, 70, 70, 60, 130, 150], isNew('保存内容')),
    ...buildSimple_(sh['変更履歴'], HISTORY_HEADERS, [150, 90, 150, 100, 180, 180], isNew('変更履歴')),
    ...buildSimple_(sh['非公開'], PRIVATE_HEADERS, [90, 260, 300], isNew('非公開')),
    ...buildSimple_(sh['通知先の候補'], CANDIDATE_HEADERS, [150, 90, 320, 360], isNew('通知先の候補')),
    ...buildSettings_(sh['設定'], isNew('設定')),
  ];

  // 日付・日時の表示形式
  sh['保存内容'].getRange('J2:J').setNumberFormat('yyyy/mm/dd hh:mm');
  sh['保存内容'].getRange('I2:I').setNumberFormat('@');
  sh['変更履歴'].getRange('A2:A').setNumberFormat('yyyy/mm/dd hh:mm');
  sh['通知先の候補'].getRange('A2:A').setNumberFormat('yyyy/mm/dd hh:mm');
  sh['通知先の候補'].getRange('A1').setNote(
    '公式アカウントがグループに招待されたときに届いたIDの記録です。\n' +
    '偽の通知がまぎれている可能性があるので、日時が招待した時刻と合っているか確かめてから、' +
    '「設定」タブの「運営の通知先ID」に手で貼ってください。');

  // 最初からある空のシート（シート1）を消す
  ss.getSheets().forEach(s => {
    if (/^(シート|Sheet)\d+$/.test(s.getName()) && s.getLastRow() === 0 && s.getLastColumn() === 0
        && ss.getSheets().length > 1) ss.deleteSheet(s);
  });

  // 並び順（非表示にする前に並べる）
  SHEET_ORDER.forEach((name, i) => { ss.setActiveSheet(sh[name]); ss.moveActiveSheet(i + 1); });

  // 触らないタブ：保護（警告のみ）。保存内容・非公開は非表示
  protectSheet_(sh['保存内容'], 'GASが使うデータ。手で編集しない');
  protectSheet_(sh['非公開'], 'LINEユーザーID・変更用トークン。手で編集しない');
  protectSheet_(sh['変更履歴'], '変更の記録。手で編集しない');
  protectSheet_(sh['通知先の候補'], 'Webhookで届いたIDの記録。手で編集しない');
  sh['保存内容'].hideSheet();
  sh['非公開'].hideSheet();

  syncTourTabsQuiet_();   // 大会ごとのタブ（表示用）
  ss.setActiveSheet(sh['大会']);
  try { onOpen(); } catch (e) { /* エディタから実行したとき */ }

  const lines = ['初期設定が終わりました。'];
  if (created.length) lines.push('', '作ったタブ：' + created.join('、'));
  if (problems.length) {
    lines.push('', '⚠ 見出しが想定と違う列があったため、次のタブは整備を止めました（データはそのままです）：', ...problems);
  }
  if (!problems.length && isNew('申込一覧')) {
    lines.push('', 'テスト用のデータは、メニュー「ベアーズカップ」→「テスト用データを入れる」で入れられます（本番では入れません）。');
  }
  alert_(lines.join('\n'));
}

/* ── 大会 ── */
function buildTournaments_(sh, isNew) {
  const p = ensureHeaders_(sh, TOURNAMENT_HEADERS);
  if (p.length) return p;
  styleHeader_(sh, TOURNAMENT_HEADERS.length, [1, 3, 5, 6, 11, 12]);

  // 自動で入る列（1行目の数式が下まで計算する）
  sh.getRange('B1').setFormula('={"曜日"; ARRAYFORMULA(IF(A2:A="",, TEXT(A2:A, "ddd")))}');
  sh.getRange('D1').setFormula('={"締切日（自動）"; ARRAYFORMULA(IF(A2:A="",, IF(C2:C="", A2:A-7, C2:C)))}');
  const count = (col, label, ev, st) =>
    sh.getRange(col + '1').setFormula(
      `={"${label}"; ARRAYFORMULA(IF(A2:A="",, COUNTIFS(申込一覧!C:C, A2:A, 申込一覧!D:D, "${ev}", 申込一覧!L:L, "${st}")))}`);
  count('G', '女子 参加確定', '女子ダブルス', '参加確定');
  count('H', '女子 キャンセル待ち', '女子ダブルス', 'キャンセル待ち');
  count('I', 'ミックス 参加確定', 'ミックスダブルス', '参加確定');
  count('J', 'ミックス キャンセル待ち', 'ミックスダブルス', 'キャンセル待ち');

  sh.getRange('A2:A').setNumberFormat('yyyy/mm/dd');
  sh.getRange('C2:D').setNumberFormat('yyyy/mm/dd');
  sh.getRange('E2:F').setNumberFormat('0');
  // チェックボックスは入力規則で付ける（insertCheckboxes は空のセルに FALSE を入れて、最終行がずれるため）
  sh.getRange('L2:L').setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  sh.getRange('A2:A').setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false)
    .setHelpText('開催日を日付で入力（例：2026/11/30）').build());
  sh.getRange('C2:C').setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false)
    .setHelpText('空欄なら開催日の7日前になります').build());
  sh.getRange('E2:F').setDataValidation(SpreadsheetApp.newDataValidation().requireNumberGreaterThanOrEqualTo(0)
    .setAllowInvalid(false).setHelpText('定員（組数）を数字で入力').build());

  if (isNew) widths_(sh, [100, 50, 100, 110, 120, 100, 110, 130, 120, 140, 200, 60]);
  sh.setFrozenRows(1);
  sh.getRange('A1').setNote('大会ID＝開催日。1行＝1大会。行を足すとサイトに大会が出る（公開にチェックがあるとき）');
  protectRange_(sh, 'B1:B', '自動で計算する列');
  protectRange_(sh, 'D1:D', '自動で計算する列');
  protectRange_(sh, 'G1:J', '自動で計算する列');
  return [];
}

/* ── 申込一覧 ── */
function buildEntries_(sh, isNew) {
  const p = ensureHeaders_(sh, ENTRY_HEADERS);
  if (p.length) return p;
  // 運営が手で変えてよい列：状態・キャンセル料・支払い済み・ブロック・順位
  styleHeader_(sh, ENTRY_HEADERS.length, [12, 14, 15, 24, 25]);
  sh.getRange('Z1').setFormula(
    '={"待ち順"; ARRAYFORMULA(IF(L2:L<>"キャンセル待ち",, ' +
    'COUNTIFS(C2:C, C2:C, D2:D, D2:D, L2:L, "キャンセル待ち", M2:M, "<"&M2:M) + 1))}');

  sh.getRange('B2:B').setNumberFormat('yyyy/mm/dd hh:mm');
  sh.getRange('C2:C').setNumberFormat('yyyy/mm/dd');
  sh.getRange('J2:J').setNumberFormat('@');  // 電話番号の先頭の0が消えないように文字列
  sh.getRange('M2:M').setNumberFormat('yyyy/mm/dd hh:mm');
  sh.getRange('P2:P').setNumberFormat('yyyy/mm/dd hh:mm');
  sh.getRange('S2:T').setNumberFormat('yyyy/mm/dd hh:mm');
  sh.getRange('N2:N').setFontColor(COLORS.feeText).setFontWeight('bold');   // キャンセル料「あり」を目立たせる

  const list = (range, values, help) => sh.getRange(range).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(values, true).setAllowInvalid(false).setHelpText(help).build());
  list('D2:D', EVENTS, '種目');
  list('K2:K', RANK_OPTIONS, '参加者が申告したランク（AB は A と B のあいだ）');
  list('L2:L', STATUSES, '繰り上げるときは「参加確定」に変えて、ご本人に連絡。「取消」にすると、キャンセル料の判定と通知が自動で行われます');
  list('N2:N', ['あり'], '開催日を含めて7日以内に参加確定を取り消した行（自動で入ります）');
  list('U2:U', ROUTES, '申し込みの経路');
  const check = range => sh.getRange(range).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  check('O2:O');
  check('Q2:R');
  sh.getRange('O1').setNote('キャンセル料の入金を確かめたらチェック。チェックがないあいだは、7日おきにご本人へ催促が自動で届き、運営にも報告が届きます');

  // 色分け（上のルールほど優先）
  const body = sh.getRange('A2:Z');
  const rule = (formula, bg, color) => {
    const b = SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(formula).setBackground(bg);
    if (color) b.setFontColor(color);
    return b.setRanges([body]).build();
  };
  sh.setConditionalFormatRules([
    rule('=AND($N2="あり", $O2<>TRUE)', COLORS.feeDue),
    rule('=$L2="取消"', COLORS.cancel, COLORS.cancelTxt),
    rule('=$Q2=TRUE', COLORS.dup),
    rule('=$R2=TRUE', COLORS.nameDup),
    rule('=$L2="キャンセル待ち"', COLORS.wait),
    rule('=$S2<>""', COLORS.changed),
  ]);

  if (isNew) widths_(sh, [80, 120, 90, 120, 130, 70, 70, 70, 70, 110, 70, 100, 130, 80, 90, 120, 80, 70, 120, 120, 80, 120, 200, 60, 50, 60]);
  sh.setFrozenRows(1);
  sh.setFrozenColumns(1);
  sh.getRange('A1').setNote('行の特定は申込IDで行うので、並べ替えや絞り込みをしても大丈夫。列の順番は変えない');
  protectRange_(sh, 'Z1:Z', '自動で計算する列');
  return [];
}

/* ── 大会別ビュー：開催日・種目・状態を選ぶと一覧が出る ── */
function buildView_(sh, isNew) {
  // 選んでいる値（黄色のセル）は残して、数式だけ作り直す
  const keep = isNew ? null : sh.getRange('B1:B3').getValues();
  sh.clear();
  sh.getRange('A1:A3').setValues([['開催日'], ['種目'], ['状態']]).setFontWeight('bold');
  const tours = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('大会');
  sh.getRange('B1').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(tours.getRange('A2:A'), true).build()).setNumberFormat('yyyy/mm/dd');
  sh.getRange('B2').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['すべて', ...EVENTS], true).build());
  sh.getRange('B3').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['取消以外', 'すべて', ...STATUSES], true).build());
  sh.getRange('B1:B3').setValues(keep && keep[1][0] ? keep : [[keep ? keep[0][0] : ''], ['すべて'], ['取消以外']]);
  sh.getRange('B1:B3').setBackground(COLORS.inputBg);
  sh.getRange('C1').setValue('← 黄色のセルを選ぶと、下に一覧が出ます').setFontColor(COLORS.headAuto);

  // 集計
  sh.getRange('D1:D3').setValues([['参加確定'], ['キャンセル待ち'], ['定員']]).setFontWeight('bold');
  const evCond = 'IF($B$2="すべて", 申込一覧!D2:D<>"", 申込一覧!D2:D=$B$2)';
  sh.getRange('E1').setFormula(`=IF($B$1="",, IFERROR(SUM(FILTER(--(申込一覧!L2:L="参加確定"), 申込一覧!C2:C=$B$1, ${evCond})), 0))`);
  sh.getRange('E2').setFormula(`=IF($B$1="",, IFERROR(SUM(FILTER(--(申込一覧!L2:L="キャンセル待ち"), 申込一覧!C2:C=$B$1, ${evCond})), 0))`);
  sh.getRange('E3').setFormula('=IF($B$1="",, IFERROR(' +
    'IF($B$2="女子ダブルス", VLOOKUP($B$1, 大会!A:F, 5, FALSE), ' +
    'IF($B$2="ミックスダブルス", VLOOKUP($B$1, 大会!A:F, 6, FALSE), ' +
    'VLOOKUP($B$1, 大会!A:F, 5, FALSE) + VLOOKUP($B$1, 大会!A:F, 6, FALSE)))))');

  const cols = ['申込ID', '受付日時', '種目', 'チーム名', '選手1 姓', '選手1 名', '選手2 姓', '選手2 名', '申告ランク', '状態', '待ち順', '電話番号', '重複の疑い', '名前重複', '申込経路', 'キャンセル料'];
  sh.getRange(5, 1, 1, cols.length).setValues([cols]);
  styleHeader_(sh, cols.length, cols.map((_, i) => i + 1), 5);
  // 申込一覧の列：A=申込ID … Z=待ち順（setup.gs の ENTRY_HEADERS）
  const pick = 'ARRAYFORMULA({申込一覧!A2:A, 申込一覧!B2:B, 申込一覧!D2:D, 申込一覧!E2:E, 申込一覧!F2:F, 申込一覧!G2:G, 申込一覧!H2:H, 申込一覧!I2:I, ' +
    '申込一覧!K2:K, 申込一覧!L2:L, 申込一覧!Z2:Z, 申込一覧!J2:J, 申込一覧!Q2:Q, 申込一覧!R2:R, 申込一覧!U2:U, 申込一覧!N2:N})';
  const stCond = 'IF($B$3="すべて", 申込一覧!A2:A<>"", IF($B$3="取消以外", 申込一覧!L2:L<>"取消", 申込一覧!L2:L=$B$3))';
  sh.getRange('A6').setFormula(
    `=IF($B$1="", "開催日を選んでください", IFERROR(SORT(FILTER(${pick}, 申込一覧!C2:C=$B$1, ${evCond}, ${stCond}), 3, TRUE, 10, FALSE, 2, TRUE), "該当する申し込みはありません"))`);
  sh.getRange('B6:B').setNumberFormat('yyyy/mm/dd hh:mm');
  sh.getRange('L6:L').setNumberFormat('@');
  widths_(sh, [80, 120, 120, 130, 70, 70, 70, 70, 70, 100, 60, 110, 80, 70, 80, 80]);
  sh.setFrozenRows(5);
  return [];
}

/* ── 選手履歴：名前を入れると過去の出場が出る（ランク調整の参考） ── */
function buildPlayer_(sh, isNew) {
  const keep = isNew ? '' : sh.getRange('B1').getValue();
  sh.clear();
  sh.getRange('A1').setValue('選手名').setFontWeight('bold');
  sh.getRange('B1').setValue(keep).setBackground(COLORS.inputBg);
  sh.getRange('C1').setValue('← 名前（姓と名）を入れると、その選手の出場記録が出ます（空白・全角半角・大文字小文字は区別しない）').setFontColor(COLORS.headAuto);
  const cols = ['開催日', '種目', 'チーム名', '選手1 姓', '選手1 名', '選手2 姓', '選手2 名', '申告ランク', 'ブロック', '順位', '状態'];
  sh.getRange(3, 1, 1, cols.length).setValues([cols]);
  styleHeader_(sh, cols.length, cols.map((_, i) => i + 1), 3);
  const norm = r => `LOWER(REGEXREPLACE(${r}, "[\\s　]", ""))`;
  const key = norm('$B$1');
  sh.getRange('A4').setFormula(
    `=IF($B$1="",, IFERROR(SORT(FILTER(ARRAYFORMULA({申込一覧!C2:C, 申込一覧!D2:D, 申込一覧!E2:E, 申込一覧!F2:F, 申込一覧!G2:G, 申込一覧!H2:H, 申込一覧!I2:I, 申込一覧!K2:K, 申込一覧!X2:X, 申込一覧!Y2:Y, 申込一覧!L2:L}), ` +
    `ARRAYFORMULA((${norm('申込一覧!F2:F&申込一覧!G2:G')}=${key}) + (${norm('申込一覧!H2:H&申込一覧!I2:I')}=${key}))), 1, FALSE), "出場記録はありません"))`);
  sh.getRange('A4:A').setNumberFormat('yyyy/mm/dd');
  widths_(sh, [100, 120, 130, 70, 70, 70, 70, 70, 70, 60, 100]);
  sh.setFrozenRows(3);
  return [];
}

/* ── 設定：足りない項目だけを足す（値は上書きしない） ── */
function buildSettings_(sh, isNew) {
  const p = ensureHeaders_(sh, ['項目', '値', 'メモ']);
  if (p.length) return p;
  styleHeader_(sh, 3, [1, 2, 3]);

  const last = sh.getLastRow();
  const have = last > 1 ? sh.getRange(2, 1, last - 1, 1).getDisplayValues().map(r => r[0].trim()) : [];
  const add = SETTING_ROWS.filter(r => (r[0] === '' ? isNew : !have.includes(r[0])));
  if (add.length) {
    const start = sh.getLastRow() + 1;
    const range = sh.getRange(start, 1, add.length, 3);
    range.setNumberFormat('@');   // 「9:00」「03-…」が時刻や日付に変わらないように文字列で入れる
    range.setValues(add);
  }

  // 見た目と入力規則（項目の場所を探して付ける）
  const rows = sh.getRange(1, 1, sh.getLastRow(), 1).getDisplayValues().map(r => r[0]);
  rows.forEach((v, i) => { if (v.startsWith('■')) sh.getRange(i + 1, 1).setFontWeight('bold'); });
  const rowOf = key => rows.indexOf(key) + 1;
  if (rowOf('新しい申し込みの通知')) {
    sh.getRange(rowOf('新しい申し込みの通知'), 2).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(NOTIFY_MODES, true).build());
  }
  if (isNew) widths_(sh, [320, 420, 420]);
  sh.getRange('C2:C').setFontColor(COLORS.headAuto).setWrap(true);
  sh.setFrozenRows(1);
  return [];
}

function buildSimple_(sh, headers, w, isNew) {
  const p = ensureHeaders_(sh, headers);
  if (p.length) return p;
  styleHeader_(sh, headers.length, []);
  if (isNew) widths_(sh, w);
  sh.setFrozenRows(1);
  return [];
}

/* ─────────────────────────────
   テスト用データ（本番では実行しない）
   日付は「今日」を基準に作る：
     ・受付中の大会（3週間後）…女子は定員3で満員＋キャンセル待ち、ミックスは残り10組
     ・受付終了の大会（4日後）…締切を過ぎていて、取り消し（キャンセル料あり／なし）を試せる
   仮のLINEユーザー dev-user-1 / dev-user-2 の申し込みを含む（DEV_MODE で使う）
───────────────────────────── */
function seedDemoData() {
  if (!ownerOnly_()) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tour = ss.getSheetByName('大会');
  const entry = ss.getSheetByName('申込一覧');
  if (!tour || !entry) return alert_('先にメニュー「初期設定」を実行してください。');
  if (findRowsByPrefix_(entry, 'TEST-').length) return alert_('テスト用データはすでに入っています。入れ直すときは、先に「テスト用データを消す」を実行してください。');

  const now = new Date();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = n => new Date(base.getTime() + n * 864e5);
  const at = (n, h, m) => new Date(base.getTime() + n * 864e5 + (h * 60 + m) * 60e3);
  const open = day(21);    // 受付中
  const closed = day(4);   // 受付終了（締切は3日前）

  const tourDates = tourDateKeys_(tour);
  if ([open, closed].some(d => tourDates.includes(dateKey_(d)))) {
    return alert_('テスト用の大会と同じ日付の大会がすでにあるため、中止しました。');
  }
  const tRow = lastRowOf_(tour) + 1;
  tour.getRange(tRow, 1, 2, 1).setValues([[open], [closed]]);
  tour.getRange(tRow, 5, 2, 2).setValues([[3, 12], [1, 72]]);
  tour.getRange(tRow, 12, 2, 1).setValues([[true], [true]]);
  // テスト用の大会の目印：開催日のセルのメモ（「テスト用データを消す」はこのメモで見分ける）
  tour.getRange(tRow, 1, 2, 1).setNotes([[DEMO_NOTE], [DEMO_NOTE]]);

  // 申込ID, 受付日時, 開催日, 種目, チーム名, 選手1 姓・名, 選手2 姓・名, 電話番号, 申告ランク, 状態, 待ち登録日時,
  // キャンセル料, 支払い済み, 連絡日, 重複の疑い, 名前重複, 最終変更日時, 取消日時, 経路, LINE表示名, メール, ブロック, 順位
  const W = '女子ダブルス', M = 'ミックスダブルス';
  const r = (id, a, t, ev, team, n1, n2, tel, rank, st, waitAt, changed, cancel, route, line, fee) => {
    const [s1, g1] = n1.split(' '), [s2, g2] = n2.split(' ');
    return [id, a, t, ev, team, s1, g1, s2, g2, tel, rank, st, waitAt, fee ? 'あり' : '', false, fee ? cancel : '',
      false, false, changed, cancel, route, line, '', '', ''];
  };
  const rows = [
    r('TEST-001', at(-6, 10, 12), open,   W, 'チームたなか',   '田中 由美', '伊藤 恵',   '09011110001', 'B',  '参加確定',       '',             '',            '', 'LINE',      'テストユーザー1'),
    r('TEST-002', at(-5, 21, 40), open,   W, 'ベアーズA',      '高橋 美咲', '山田 花子', '09011110002', 'BC', '参加確定',       '',             '',            '', 'LINE',      'テストユーザー2'),
    r('TEST-003', at(-4, 9, 5),   open,   W, 'ラリーズ',       '中村 早苗', '森 由紀',   '09011110003', 'C',  '参加確定',       '',             '',            '', '電話・SMS', ''),
    r('TEST-004', at(-3, 18, 0),  open,   W, 'ピンポンズ',     '小林 真理', '佐藤 恵子', '09011110004', 'D',  'キャンセル待ち', at(-3, 18, 0),  '',            '', 'メール',    ''),
    r('TEST-005', at(-6, 11, 30), open,   M, 'スマッシュ兄妹', '鈴木 一郎', '鈴木 和子', '09011110005', 'A',  '参加確定',       '',             at(-2, 8, 15), '', 'LINE',      'テストユーザー1'),
    r('TEST-006', at(-2, 20, 10), open,   M, 'やまもと',       '山本 健',   '山本 久美', '09011110006', 'AB', '参加確定',       '',             '',            '', 'LINE',      'テストユーザー2'),
    r('TEST-007', at(-20, 9, 0),  closed, W, 'チームたなか',   '田中 由美', '伊藤 恵',   '09011110001', 'B',  '参加確定',       '',             '',            '', 'LINE',      'テストユーザー1'),
    r('TEST-008', at(-15, 19, 0), closed, W, 'たなか2',        '田中 洋子', '吉田 幸',   '09011110001', 'C',  'キャンセル待ち', at(-15, 19, 0), '',            '', 'LINE',      'テストユーザー1'),
    r('TEST-009', at(-18, 12, 0), closed, M, 'サーブ隊',       '渡辺 修',   '渡辺 文',   '09011110009', 'C',  '取消',           '',             '',            at(-1, 9, 0), 'LINE', 'テストユーザー1', true),
  ];
  entry.getRange(lastRowOf_(entry) + 1, 1, rows.length, rows[0].length).setValues(rows);

  const owner = { 'TEST-001': 0, 'TEST-002': 1, 'TEST-005': 0, 'TEST-006': 1, 'TEST-007': 0, 'TEST-008': 0, 'TEST-009': 0 };
  const priv = ss.getSheetByName('非公開');
  const privRows = Object.keys(owner).map(id => [id, DEV_USER_IDS[owner[id]], Utilities.getUuid()]);
  priv.getRange(lastRowOf_(priv) + 1, 1, privRows.length, 3).setValues(privRows);

  const saved = ss.getSheetByName('保存内容');
  saved.getRange(lastRowOf_(saved) + 1, 1, 1, 10)
    .setValues([[DEV_USER_IDS[0], W, 'チームたなか', '田中', '由美', '伊藤', '恵', 'B', '09011110001', at(-6, 10, 13)]]);

  syncTourTabsQuiet_();
  ss.getSheetByName('大会別ビュー').getRange('B1').setValue(open);
  ss.getSheetByName('選手履歴').getRange('B1').setValue('田中由美');
  alert_('テスト用データを入れました。\n' +
    `・受付中の大会：${dateKey_(open)}（女子は満員・キャンセル待ちあり、ミックスは残り10組）\n` +
    `・受付終了の大会：${dateKey_(closed)}（取り消しのテスト用）`);
}

/* メニュー：締切テスト用の大会を足す（本番では実行しない）
   ・締切が今日の大会（開催日＝7日後）…今日は申し込める。明日0時に受付終了になり、取り消しにキャンセル料がかかる
     女子は定員2（2組目までは参加確定、3組目からキャンセル待ちを試せる）
   ・開催日が今日の大会…今日は「受付終了」で出て、明日0時にサイトから消える
   テスト用の目印（メモ）を付けるので、「テスト用データを消す」で消える */
function addDeadlineTestTours() {
  if (!ownerOnly_()) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tour = ss.getSheetByName('大会');
  if (!tour) return alert_('先にメニュー「初期設定」を実行してください。');
  const now = new Date();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plan = [
    { date: new Date(base.getTime() + 7 * 864e5), caps: [2, 72], label: '締切が今日の大会' },
    { date: base, caps: [72, 72], label: '開催日が今日の大会' },
  ];
  const have = tourDateKeys_(tour);
  const add = plan.filter(p => !have.includes(dateKey_(p.date)));
  const skipped = plan.filter(p => have.includes(dateKey_(p.date)));
  if (add.length) {
    const row = lastRowOf_(tour) + 1;
    tour.getRange(row, 1, add.length, 1).setValues(add.map(p => [p.date]));
    tour.getRange(row, 5, add.length, 2).setValues(add.map(p => p.caps));
    tour.getRange(row, 12, add.length, 1).setValues(add.map(() => [true]));
    tour.getRange(row, 1, add.length, 1).setNotes(add.map(() => [DEMO_NOTE]));
    syncTourTabsQuiet_();
  }
  alert_([
    add.length ? '大会を足しました：' : '足した大会はありません。',
    ...add.map(p => `・${p.label}：${dateKey_(p.date)}`),
    ...skipped.map(p => `（${p.label} ${dateKey_(p.date)} は、同じ日付の大会がすでにあるので足していません）`),
    '',
    '終わったら「テスト用データを消す」で消せます。',
  ].join('\n'));
}

/* メニュー：テスト用データを消す
   ・申込IDが TEST- で始まる行
   ・テスト用の大会（メモ付き）への申し込み
   ・仮ユーザー（dev-user-1／2）が DEV_MODE で申し込んだ行（非公開タブで持ち主を見る）
   ・テスト用の大会・仮ユーザーの保存内容 */
function clearSamples() {
  if (!ownerOnly_()) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ids = new Set();
  const priv = ss.getSheetByName('非公開');
  if (priv && lastRowOf_(priv) > 1) {
    priv.getRange(2, 1, lastRowOf_(priv) - 1, 2).getValues().forEach(r => {
      const id = String(r[0]);
      if (id.startsWith('TEST-') || DEV_USER_IDS.includes(String(r[1]))) ids.add(id);
    });
  }
  // テスト用の大会（メモ付き）への申し込みも消す（本物のLINEで試した申し込みなど）
  const tourSh = ss.getSheetByName('大会');
  const tLast = tourSh ? lastRowOf_(tourSh) : 1;
  if (tLast > 1) {
    const tNotes = tourSh.getRange(2, 1, tLast - 1, 1).getNotes();
    const demoKeys = {};
    tourSh.getRange(2, 1, tLast - 1, 1).getValues().forEach((r, i) => { if (r[0] instanceof Date && tNotes[i][0] === DEMO_NOTE) demoKeys[dateKey_(r[0])] = true; });
    const ent = ss.getSheetByName('申込一覧');
    const eLast = ent ? lastRowOf_(ent) : 1;
    if (eLast > 1) {
      ent.getRange(2, 1, eLast - 1, 3).getValues().forEach(r => {
        if (r[2] instanceof Date && demoKeys[dateKey_(r[2])]) ids.add(String(r[0]));
      });
    }
  }
  ['申込一覧', '非公開', '変更履歴'].forEach(name => {
    const sh = ss.getSheetByName(name);
    if (!sh || lastRowOf_(sh) < 2) return;
    const col = name === '変更履歴' ? 2 : 1;   // 変更履歴は B列が申込ID
    const last = lastRowOf_(sh, col);
    if (last < 2) return;
    const vals = sh.getRange(2, col, last - 1, 1).getValues();
    deleteRowsWhere_(sh, vals.map(v => { const id = String(v[0]); return id.startsWith('TEST-') || ids.has(id); }));
  });

  const saved = ss.getSheetByName('保存内容');
  if (saved && lastRowOf_(saved) > 1) {
    const ids = saved.getRange(2, 1, lastRowOf_(saved) - 1, 1).getValues();
    for (let i = ids.length - 1; i >= 0; i--) if (DEV_USER_IDS.includes(String(ids[i][0]))) saved.deleteRow(i + 2);
  }

  const tour = ss.getSheetByName('大会');
  const last = tour ? lastRowOf_(tour) : 1;
  if (last > 1) {
    const notes = tour.getRange(2, 1, last - 1, 1).getNotes();
    const dates = tour.getRange(2, 1, last - 1, 1).getValues();
    const gone = {};
    notes.forEach((n, i) => { if (n[0] === DEMO_NOTE && dates[i][0] instanceof Date) gone[dateKey_(dates[i][0])] = true; });
    deleteRowsWhere_(tour, notes.map(n => n[0] === DEMO_NOTE));
    // テスト用の大会の組み合わせ表のタブも消す
    if (typeof bracketSheetsAll_ === 'function' && ss.getSheets) {
      [ss, bracketFile_(false)].filter(Boolean).forEach(f => {
        [BK_WORK_META, BK_PRINT_META].forEach(k => Object.entries(bracketSheetsAll_(f, k)).forEach(([v, list]) => {
          if (gone[v.split('|')[0]]) list.forEach(sh => f.deleteSheet(sh));
        }));
      });
    }
  }
  syncTourTabsQuiet_();
  alert_('テスト用のデータ（申し込み・大会・保存内容）を消しました。');
}

/* ─────────────────────────────
   共通の部品
───────────────────────────── */

/* flags[i] が true の行（2行目から）を消す。続いている行はまとめて消す（1行ずつより速い） */
function deleteRowsWhere_(sh, flags) {
  for (let i = flags.length - 1; i >= 0; i--) {
    if (!flags[i]) continue;
    let j = i;
    while (j > 0 && flags[j - 1]) j--;
    sh.deleteRows(j + 2, i - j + 1);
    i = j;
  }
}

/* 見出しをそろえる。空のセルには見出しを入れ、違う見出しが入っていたら問題として返す（上書きしない） */
function ensureHeaders_(sh, headers, row = 1) {
  if (sh.getMaxColumns() < headers.length) sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
  const cur = sh.getRange(row, 1, 1, headers.length).getDisplayValues()[0];
  const problems = [];
  headers.forEach((h, i) => {
    const c = String(cur[i]).trim();
    if (c === '') sh.getRange(row, i + 1).setValue(h);
    else if (c !== h) problems.push(`・「${sh.getName()}」${colLetter_(i + 1)}列：「${c}」になっています（本来は「${h}」）`);
  });
  return problems;
}

// editableCols：運営が入力する列（1始まり）。それ以外は「自動・GASが入れる列」として薄い色の見出しにする
function styleHeader_(sh, n, editableCols, row = 1) {
  sh.getRange(row, 1, 1, n).setFontWeight('bold').setFontColor(COLORS.headText).setBackground(COLORS.headAuto)
    .setVerticalAlignment('middle').setWrap(true);
  editableCols.forEach(c => sh.getRange(row, c).setBackground(COLORS.head));
  sh.setRowHeight(row, 36);
}

/* 範囲の保護（警告のみ）。何度実行しても同じ保護が増えないように、同じ範囲の保護を消してから付ける */
function protectRange_(sh, a1, desc) {
  const target = sh.getRange(a1).getA1Notation();
  sh.getProtections(SpreadsheetApp.ProtectionType.RANGE)
    .filter(p => p.getRange().getA1Notation() === target)
    .forEach(p => p.remove());
  sh.getRange(a1).protect().setDescription(desc).setWarningOnly(true);
}

function protectSheet_(sh, desc) {
  if (sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) return;
  sh.protect().setDescription(desc).setWarningOnly(true);
}

/* A列（または col 列）に値がある最後の行。チェックボックスや数式の列に左右されない */
function lastRowOf_(sh, col = 1) {
  const n = sh.getLastRow();
  if (n < 2) return 1;
  const vals = sh.getRange(2, col, n - 1, 1).getValues();
  for (let i = vals.length - 1; i >= 0; i--) if (vals[i][0] !== '' && vals[i][0] !== null) return i + 2;
  return 1;
}

function findRowsByPrefix_(sh, prefix, col = 1) {
  const last = lastRowOf_(sh, col);
  if (last < 2) return [];
  return sh.getRange(2, col, last - 1, 1).getValues()
    .map((r, i) => (String(r[0]).startsWith(prefix) ? i + 2 : 0))
    .filter(Boolean);
}

function tourDateKeys_(tour) {
  const last = lastRowOf_(tour);
  if (last < 2) return [];
  return tour.getRange(2, 1, last - 1, 1).getValues().map(r => (r[0] instanceof Date ? dateKey_(r[0]) : ''));
}

/* 日付 → 'yyyy-MM-dd'（日本時間） */
function dateKey_(d) {
  return Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd');
}

function colLetter_(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function widths_(sh, w) {
  w.forEach((px, i) => sh.setColumnWidth(i + 1, px));
}

/* 初期設定・フォーム・LINE・テスト用データのメニューは、スプレッドシートの持ち主だけ
   （ほかの編集者が押すと、トリガーがその人の名前で二重にでき、通知が2回届くなどのため） */
function ownerOnly_() {
  try {
    if (typeof Session === 'undefined') return true;
    const owner = SpreadsheetApp.getActiveSpreadsheet().getOwner();
    const me = Session.getEffectiveUser().getEmail();
    if (!owner || !me || owner.getEmail() === me) return true;
  } catch (e) {
    return true;   // 確かめられないときは止めない
  }
  alert_('このメニューは、スプレッドシートの持ち主だけが使えます。');
  return false;
}

function alert_(msg) {
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { Logger.log(msg); }
}
