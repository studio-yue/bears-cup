/**
 * GAS のコード（gas/*.gs）を、スプレッドシートの代わりの「メモリ上の表」で動かして確かめるテスト
 * 実行：node test/run.js
 * 本物の Google のサービスには一切つながらない
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

/* ── Google のサービスの代わり ── */
function makeSheet(name) {
  const data = [];   // data[r][c]（0始まり）
  const sh = {
    name, data, hidden: false,
    getDeveloperMetadata: () => [],
    getName: () => name,
    getLastRow: () => { for (let r = data.length - 1; r >= 0; r--) if ((data[r] || []).some(v => v !== '' && v != null)) return r + 1; return 0; },
    getLastColumn: () => Math.max(0, ...data.map(r => (r || []).length)),
    getMaxColumns: () => 26,
    deleteRow: r => {
      data.splice(r - 1, 1);
      const moved = {};
      Object.entries(sh.notes).forEach(([k, v]) => { const [rr, cc] = k.split(',').map(Number); if (rr !== r) moved[`${rr > r ? rr - 1 : rr},${cc}`] = v; });
      sh.notes = moved;
    },
    deleteRows: (r, k) => { for (let i = 0; i < k; i++) sh.deleteRow(r); },
    notes: {},
    getDataRange: () => makeRange(sh, 1, 1, Math.max(sh.getLastRow(), 1), Math.max(sh.getLastColumn(), 1)),
    getRange: (a, b, c, d) => {
      if (typeof a === 'string') {
        const m = /^([A-Z]+)(\d+)/.exec(a);
        const col = m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
        return makeRange(sh, Number(m[2]), col, 1, 1);
      }
      return makeRange(sh, a, b, c || 1, d || 1);
    },
  };
  return sh;
}
function makeRange(sh, row, col, nr, nc) {
  const get = (r, c) => { const v = (sh.data[r] || [])[c]; return v === undefined || v === null ? '' : v; };
  const r = {
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => get(row - 1 + i, col - 1 + j))),
    getDisplayValues: () => r.getValues().map(rr => rr.map(v => (v instanceof Date ? v.toISOString() : String(v)))),
    getValue: () => get(row - 1, col - 1),
    setValues: vals => { vals.forEach((rr, i) => rr.forEach((v, j) => { (sh.data[row - 1 + i] = sh.data[row - 1 + i] || [])[col - 1 + j] = v; })); return r; },
    setNumberFormat: () => r,
    setValue: v => { (sh.data[row - 1] = sh.data[row - 1] || [])[col - 1] = v; return r; },
    setNotes: ns => { ns.forEach((rr, i) => rr.forEach((v, j) => { sh.notes[`${row + i},${col + j}`] = v; })); return r; },
    getNotes: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => sh.notes[`${row + i},${col + j}`] || '')),
  };
  return r;
}

let SHEETS_REF = null;
function sheetValues(a1, render) {
  const m = /^'(.+)'!A1:([A-Z]+)$/.exec(a1);
  const sh = SHEETS_REF[m[1]];
  if (!sh) throw new Error('Unable to parse range: ' + a1);
  const nc = m[2].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const rows = sh.data.slice(0, sh.getLastRow()).map(r => {
    const out = (r || []).slice(0, nc).map(v => (v && typeof v.getTime === 'function'
      ? (render === 'FORMATTED_VALUE' ? v.toISOString() : (v.getTime() + 9 * 3600e3) / 864e5 + 25569)
      : v === '' || v === undefined || v === null ? undefined : v));
    while (out.length && out[out.length - 1] === undefined) out.pop();   // 本物と同じく、行の末尾の空欄は返さない
    return out.map(v => (v === undefined ? '' : v));
  });
  return rows.length ? rows : undefined;
}

function makeGlobals() {
  const sheets = {};
  const props = {};
  const logs = [];
  const fetches = [];
  const ss = {
    getId: () => 'test-sheet',
    getSheetByName: n => sheets[n] || null,
    getSheets: () => Object.values(sheets),
  };
  const tzParts = d => {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' });
    const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
    const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', hour: 'numeric', hourCycle: 'h23' }).format(d));
    return { y: p.year, M: p.month, d: p.day, H: h, m: d.getUTCMinutes(), u: { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[p.weekday] };
  };
  const g = {
    console: { log: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push('ERROR ' + a.join(' ')) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, getActive: () => ss, flush: () => {}, getUi: () => { throw new Error('no ui'); } },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props) }) },
    Utilities: {
      getUuid: () => require('crypto').randomUUID(),
      formatDate: (d, tz, fmt) => {
        const p = tzParts(d);
        const pad = s => String(s).padStart(2, '0');
        return fmt.replace('yyyy', p.y).replace('MM', pad(p.M)).replace('dd', pad(p.d)).replace(/^u$/, String(p.u))
          .replace(/\bH\b/, String(p.H)).replace('mm', pad(p.m))
          .replace(/M(?=月)/, p.M).replace(/d(?=日)/, p.d);
      },
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ text: s, setMimeType() { return this; } }) },
    // Sheets API（まとめて読む）の代わり。日付はシリアル値（日本時間）で返す
    Sheets: { Spreadsheets: { Values: {
      batchGet: (id, opt) => ({ valueRanges: opt.ranges.map(r => ({ values: sheetValues(r, opt.valueRenderOption) })) }),
      get: (id, r, opt) => ({ values: sheetValues(r, opt.valueRenderOption) }),
    } } },
    UrlFetchApp: { fetch: (url, opt) => { fetches.push({ url, opt }); return { getResponseCode: () => 200, getContentText: () => '{}' }; } },
    Logger: { log: () => {} },
  };
  SHEETS_REF = sheets;
  return { g, sheets, props, logs, fetches };
}

/* ── GAS のファイルを読み込む ── */
const env = makeGlobals();
const ctx = vm.createContext(env.g);
const gasDir = path.join(__dirname, '..', 'gas');
const src = fs.readdirSync(gasDir).filter(f => f.endsWith('.gs')).sort().map(f => fs.readFileSync(path.join(gasDir, f), 'utf8')).join('\n');
vm.runInContext(src + '\n;globalThis.__ = { ENTRY_HEADERS, TOURNAMENT_HEADERS, PRIVATE_HEADERS, SAVED_HEADERS, HISTORY_HEADERS, CANDIDATE_HEADERS, doPost, seedDemoData, clearSamples, addDeadlineTestTours, addManualEntry, sendDigestIfDue_, splitMessage_, sendFeeRemindersIfDue_, onSheetEdit, matchOrder_, generateOrder_, orderLines_, bracketRowsFor_, mergeWork_, assignBlocks_, load_, BK, draftBlocks_, bracketTestRows_, goLiveCleanup };', ctx);
const G = ctx.__;
const CtxDate = vm.runInContext('Date', ctx);   // GAS 側の Date（instanceof を合わせるため）

/* 初期設定の代わり：見出しだけ作る */
const mk = (name, headers) => { const s = makeSheet(name); s.data[0] = headers.slice(); env.sheets[name] = s; return s; };
mk('大会', G.TOURNAMENT_HEADERS);
mk('申込一覧', G.ENTRY_HEADERS);
mk('非公開', G.PRIVATE_HEADERS);
mk('保存内容', G.SAVED_HEADERS);
mk('変更履歴', G.HISTORY_HEADERS);
mk('通知先の候補', G.CANDIDATE_HEADERS);
mk('大会別ビュー', ['']);
mk('選手履歴', ['']);
const conf = mk('設定', ['項目', '値', 'メモ']);
conf.data.push(['残り枠を数で見せる基準（組）', '10'], ['サイトのURL', 'https://example.test/'], ['参加費（円）', '2400'], ['開場時刻', '9:00'], ['受付締切時刻', '9:30']);

G.seedDemoData();
// 締切日（自動）は数式なので、テストでは手で入れる（開催日の7日前）
env.sheets['大会'].data.slice(1).forEach(r => { r[3] = new CtxDate(r[0].getTime() - 7 * 864e5); });

/* 表の行を、配列を作り直さずに消す（モックの表は最初の配列を見続けるため） */
const dropRows = (sh, pred) => { for (let i = sh.data.length - 1; i >= 1; i--) if (sh.data[i] && pred(sh.data[i])) sh.data.splice(i, 1); };
const call = body => JSON.parse(G.doPost({ postData: { contents: JSON.stringify(body) } }).text);
const entries = () => env.sheets['申込一覧'].data.slice(1);
const rowOf = id => entries().find(r => r[0] === id);

/* ── テスト ── */
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('✓', name); };

const list = call({ action: 'tournaments' });
const open = list.tournaments.find(t => t.status === 'open');
const closed = list.tournaments.find(t => t.status === 'closed');
const dev = { devUser: 'dev-user-1' };
/* 「姓 名」を姓と名に分けて送る（テストを読みやすくするため、p1・p2 に「姓 名」で書く） */
const names = o => {
  const out = Object.assign({}, o);
  ['p1', 'p2'].forEach(k => {
    if (!(k in out)) return;
    const [sei, ...mei] = String(out[k]).trim().split(/[\s　]+/);
    out[k + 's'] = sei || '';
    out[k + 'g'] = mei.join(' ');
    delete out[k];
  });
  return out;
};
const form = (o = {}) => names(Object.assign({ event: 'mix', team: 'テスト組', p1: '新井 一', p2: '新井 二', rank: 'B', tel: '090-1234-5678', agreeFee: true, agreePrivacy: true }, o));

test('大会一覧：受付中と受付終了、残り枠は基準以下だけ数を返す', () => {
  assert.strictEqual(list.result, 'ok');
  assert.strictEqual(open.status, 'open');
  assert.strictEqual(closed.status, 'closed');
  assert.strictEqual(open.events[0].state, 'full');            // 女子：定員3・確定3・待ち1
  assert.deepStrictEqual([open.events[1].state, open.events[1].left], ['few', 10]);   // ミックス：定員12・確定2
  assert.ok(!('left' in closed.events[1]));
  assert.ok(!JSON.stringify(list).includes('090'), '電話番号を含めない');
});

test('DEV_MODE がないと仮ユーザーは拒否', () => {
  assert.strictEqual(call(Object.assign({ action: 'me' }, dev)).result, 'auth');
  env.props.DEV_MODE = 'true';
  assert.strictEqual(call(Object.assign({ action: 'me' }, dev)).result, 'ok');
});

test('IDトークンなし・知らない仮ユーザーは拒否', () => {
  assert.strictEqual(call({ action: 'me' }).result, 'auth');
  assert.strictEqual(call({ action: 'me', devUser: 'U1234' }).result, 'auth');
});

test('自分の申し込み：取消は出さない、待ち順と保存内容', () => {
  const me = call(Object.assign({ action: 'me' }, dev));
  assert.deepStrictEqual(me.entries[open.id].map(e => e.id), ['TEST-001', 'TEST-005']);
  assert.deepStrictEqual(me.entries[closed.id].map(e => [e.id, e.status, e.waitNo]), [['TEST-007', 'confirmed', 0], ['TEST-008', 'waiting', 1]]);
  assert.strictEqual(me.saved.wd.team, 'チームたなか');
});

test('入力エラー：未入力・同じ名前・電話番号・同意', () => {
  const r = call(Object.assign({ action: 'apply', tid: open.id }, dev, form({ team: ' ', p2: '新井　一', tel: '123', agreeFee: false })));
  assert.strictEqual(r.result, 'invalid');
  assert.deepStrictEqual(r.errors.map(e => e.key), ['team', 'p2', 'tel', 'agreeFee']);
  assert.strictEqual(r.errors[1].message, '男子選手と同じお名前になっています');
});

test('申し込み：正規化して参加確定、申込IDと非公開', () => {
  const r = call(Object.assign({ action: 'apply', tid: open.id }, dev, form({ team: 'ＡＢＣ　 チーム', tel: '０９０−1234−5678' })));
  assert.deepStrictEqual([r.result, r.id, r.status], ['ok', 'A0001', 'confirmed']);
  // 最新の大会一覧と自分の申し込みが同封される（フロントの読み込み直しを省く）
  assert.strictEqual(r.snapshot.tournaments.result, 'ok');
  assert.ok(r.snapshot.me.entries[open.id].some(e => e.id === 'A0001'));
  const row = rowOf('A0001');
  assert.strictEqual(row[4], 'ABC チーム');
  assert.strictEqual(row[9], '09012345678');
  assert.strictEqual([row[5], row[6], row[7], row[8]].join('/'), '新井/一/新井/二');
  assert.strictEqual(env.sheets['非公開'].data.find(x => x[0] === 'A0001')[1], 'dev-user-1');
  assert.ok(env.logs.some(l => l.includes('新しい申し込みがありました') && l.includes('参加確定 3／12組')));
});

test('重複①：同じLINEで同じ選手は送信不可', () => {
  const r = call(Object.assign({ action: 'apply', tid: open.id }, dev, form({ event: 'wd', team: '別', p1: '田中 由美', p2: '誰か 他' })));
  assert.strictEqual(r.result, 'blocked');
  assert.strictEqual(JSON.stringify(r.errors), JSON.stringify([{ key: 'p1', message: '田中 由美さんは、この大会に申込済みです' }]));
});

test('重複②：選手2人＋チーム名一致は確認 → confirm で登録・フラグ', () => {
  const body = Object.assign({ action: 'apply', tid: open.id }, dev, form({ event: 'wd', team: 'ベアーズａ', p1: '山田 花子', p2: '高橋 美咲' }));
  const r = call(body);
  assert.strictEqual(r.result, 'needs_confirm');
  assert.ok(r.lines[0].startsWith('チーム「ベアーズA」（高橋 美咲・山田 花子）'));
  assert.ok(!JSON.stringify(r).includes('0901'), '他人の電話番号を返さない');
  const r2 = call(Object.assign({ confirm: true }, body));
  assert.deepStrictEqual([r2.result, r2.status, r2.waitNo], ['ok', 'waiting', 2]);   // 女子は満員 → キャンセル待ち2番目
  assert.strictEqual(rowOf(r2.id)[16], true);
});

test('重複③：同じ選手名が別チーム → 名前重複（両方の行）', () => {
  const r = call(Object.assign({ action: 'apply', tid: open.id }, { devUser: 'dev-user-2' }, form({ team: 'やまだ', p1: '中村 早苗', p2: '別の 人' })));
  assert.strictEqual(r.result, 'ok');
  assert.strictEqual(rowOf(r.id)[17], true);
  assert.strictEqual(rowOf('TEST-003')[17], true);
});

test('締切後：申し込み・変更は closed、取り消しはキャンセル料あり', () => {
  assert.strictEqual(call(Object.assign({ action: 'apply', tid: closed.id }, dev, form())).result, 'closed');
  assert.strictEqual(call(Object.assign({ action: 'update', id: 'TEST-007' }, dev, form({ event: 'wd' }))).result, 'closed');
  const r = call(Object.assign({ action: 'cancel', id: 'TEST-007' }, dev));
  assert.deepStrictEqual([r.result, r.fee, r.feeYen], ['ok', true, 2400]);
  assert.deepStrictEqual([rowOf('TEST-007')[11], rowOf('TEST-007')[13]], ['取消', 'あり']);
  assert.ok(env.logs.some(l => l.includes('繰り上げの候補：キャンセル待ち1番目 たなか2')));
});

test('締切後：キャンセル待ちの取り消しはキャンセル料なし', () => {
  const r = call(Object.assign({ action: 'cancel', id: 'TEST-008' }, dev));
  assert.deepStrictEqual([r.result, r.fee], ['ok', false]);
  assert.strictEqual(rowOf('TEST-008')[13], '');
  assert.strictEqual(call(Object.assign({ action: 'cancel', id: 'TEST-008' }, dev)).result, 'not_found');
});

test('他人の申し込みは変更・取り消しできない', () => {
  assert.strictEqual(call(Object.assign({ action: 'cancel', id: 'TEST-002' }, dev)).result, 'not_found');
});

test('変更：種目を満員の女子へ → キャンセル待ち最後尾、履歴、繰り上げ候補なし', () => {
  const r = call(Object.assign({ action: 'update', id: 'A0001' }, dev, form({ event: 'wd', team: 'ABC チーム', p2: '新井 三' })));
  assert.deepStrictEqual([r.result, r.status, r.waitNo], ['ok', 'waiting', 3]);
  const hist = env.sheets['変更履歴'].data.filter(x => x[1] === 'A0001').map(x => x[3]);
  assert.deepStrictEqual(hist, ['種目', '選手2', '状態']);
  assert.ok(rowOf('A0001')[18] instanceof CtxDate);
});

test('変更：内容が同じなら unchanged', () => {
  const r = call(Object.assign({ action: 'update', id: 'A0001' }, dev, form({ event: 'wd', team: 'ABC チーム', p2: '新井 三' })));
  assert.strictEqual(r.unchanged, true);
});

test('変更用トークン：本人確認なしで変更・取り消し、違うIDは拒否', () => {
  const token = env.sheets['非公開'].data.find(x => x[0] === 'A0001')[2];
  const v = call({ action: 'entryByToken', editToken: token });
  assert.deepStrictEqual([v.result, v.entry.id, v.entry.waitNo], ['ok', 'A0001', 3]);
  assert.strictEqual(call({ action: 'cancel', editToken: token, id: 'TEST-001' }).result, 'auth');
  assert.strictEqual(call({ action: 'cancel', editToken: 'nope' }).result, 'auth');
  const c = call({ action: 'cancel', editToken: token });
  assert.strictEqual(c.result, 'ok');
  assert.strictEqual(c.snapshot.byToken.result, 'not_found');   // 取り消したので、変更用URLはもう使えない
  assert.ok(!c.snapshot.me);                                     // トークンだけのときは、LINEの申し込み一覧は返さない
  assert.ok(env.sheets['変更履歴'].data.some(x => x[1] === 'A0001' && String(x[2]).includes('（変更用URL）')));
});

test('キャンセル待ちの番号は取り消しで繰り上がる', () => {
  const me = call(Object.assign({ action: 'me' }, dev));
  const w = me.entries[open.id].filter(e => e.status === 'waiting').map(e => e.waitNo);
  assert.deepStrictEqual(w, [2]);   // TEST-004 が1番目、②で登録した分が2番目（A0001 は取り消し済み）
});

test('保存内容：種目ごとに上書き', () => {
  assert.strictEqual(call(Object.assign({ action: 'saveDraft' }, dev, form({ event: 'wd', team: '新しい名前' }))).result, 'ok');
  const me = call(Object.assign({ action: 'me' }, dev));
  assert.strictEqual(me.saved.wd.team, '新しい名前');
  assert.strictEqual(env.sheets['保存内容'].data.filter(x => x[0] === 'dev-user-1').length, 1);
});

test('定員ちょうどで次がキャンセル待ちになる（ミックス残り枠を埋める）', () => {
  let last;
  for (let i = 0; i < 9; i++) last = call(Object.assign({ action: 'apply', tid: open.id }, { devUser: 'dev-user-2' }, form({ team: 'うめ' + i, p1: 'ア 太' + i, p2: 'イ 花' + i })));
  assert.strictEqual(last.status, 'confirmed');
  const t = call({ action: 'tournaments' }).tournaments.find(x => x.id === open.id);
  assert.strictEqual(t.events[1].state, 'full');
  const next = call(Object.assign({ action: 'apply', tid: open.id }, { devUser: 'dev-user-2' }, form({ team: 'あふれ', p1: 'ウ 太', p2: 'エ 花' })));
  assert.deepStrictEqual([next.status, next.waitNo], ['waiting', 1]);
});

test('Webhook：join のグループIDは候補に記録するだけ（設定は変えない）', () => {
  const gid = 'C' + '0123456789abcdef'.repeat(2);
  G.doPost({ postData: { contents: JSON.stringify({ destination: 'Uxxx', events: [{ type: 'join', source: { type: 'group', groupId: gid } }] }) } });
  assert.strictEqual(env.sheets['通知先の候補'].data[1][2], gid);
  assert.ok(!conf.data.some(r => r[1] === gid));
});

test('不明な操作・壊れた送信', () => {
  assert.strictEqual(call({ action: 'drop' }).result, 'error');
  assert.strictEqual(JSON.parse(G.doPost({ postData: { contents: '{' } }).text).result, 'error');
});

test('手入力：定員どおりに登録、重複はフラグだけ、入力エラーは止める、メールアドレスはV列', () => {
  const tid = open.id;
  const bad = G.addManualEntry(names({ tid, route: '電話・SMS', event: 'wd', team: '', p1: 'あ い', p2: 'あ い', rank: 'B', tel: '1' }));
  assert.strictEqual(bad.result, 'invalid');
  assert.strictEqual(bad.errors.map(e => e.key).join(), 'team,p2,tel');
  const noMei = G.addManualEntry(names({ tid, route: '電話・SMS', event: 'wd', team: 'x', p1: 'あ', p2: 'う え', rank: 'AC', tel: '0312345678' }));
  assert.strictEqual(noMei.errors.map(e => e.message).join('/'), 'ランクは1つ、または隣り合う2つを選んでください');
  // 電話番号・名が分からなくても入る（知らせだけ）。同じ姓どうしでも「同じお名前」にならない
  const loose = G.addManualEntry(names({ tid, route: '電話・SMS', event: 'mix', team: '個人', p1: '鹿俣', p2: '鹿俣', rank: 'B', tel: '' }));
  assert.strictEqual(loose.result, 'ok', JSON.stringify(loose));
  assert.ok(loose.notes.some(n => n.includes('電話番号なし')) && loose.notes.some(n => n.includes('名なし')));
  const lrow = rowOf(/申込ID (A\d+)/.exec(loose.message)[1]);
  assert.strictEqual(JSON.stringify([lrow[5], lrow[6], lrow[7], lrow[8], lrow[9]]), JSON.stringify(['鹿俣', '', '鹿俣', '', '']));
  dropRows(env.sheets['申込一覧'], x => x === lrow);
  // 女子は満員 → キャンセル待ち。TEST-002 と同じ選手＋チーム名 → 重複の疑い（止めない）
  const before = env.logs.length;
  const r = G.addManualEntry(names({ tid, route: 'メール', event: 'wd', team: 'ベアーズA', p1: '山田 花子', p2: '高橋 美咲', rank: 'c', tel: '03-1234-5678', email: 'a@example.com' }));
  assert.strictEqual(r.result, 'ok', JSON.stringify(r));
  assert.ok(/キャンセル待ち\d番目/.test(r.message));
  assert.ok(r.notes.some(n => n.includes('重複の疑い')));
  const id = /申込ID (A\d+)/.exec(r.message)[1];
  const row = rowOf(id);
  assert.strictEqual(JSON.stringify([row[10], row[11], row[16], row[20], row[21], row[22]]), JSON.stringify(['C', 'キャンセル待ち', true, 'メール', '', 'a@example.com']));
  assert.ok(!env.sheets['非公開'].data.some(x => x[0] === id), 'LINEの持ち主はいない');
  const notice = env.logs.slice(before).join('\n');
  assert.ok(notice.includes('申込経路：メール') && notice.includes('ご本人に届いていません'), notice);
  // 開催日を過ぎた・ない大会
  assert.strictEqual(G.addManualEntry(names({ tid: '2000-01-01', route: '会場', event: 'wd', team: 'x', p1: 'a b', p2: 'c d', rank: 'A', tel: '0312345678' })).result, 'closed');
  env.sheets['申込一覧'].deleteRow(env.sheets['申込一覧'].data.findIndex(x => x[0] === id) + 1);   // 後のテストのために消す
});

test('まとめ通知：設定がまとめてのときは1件ずつ送らず、決めた時刻に1通にまとめる', () => {
  conf.data.push(['新しい申し込みの通知', '1日1回まとめて'], ['まとめて送る時刻（時）', '20']);
  env.props.DIGEST_AT = String(Date.now() - 60e3);
  const before = env.logs.length;
  const r = call(Object.assign({ action: 'apply', tid: open.id }, { devUser: 'dev-user-2' }, form({ team: 'まとめ組', p1: 'まとめ 一', p2: 'まとめ 二' })));
  assert.strictEqual(r.result, 'ok');
  assert.ok(!env.logs.slice(before).some(l => l.includes('新しい申し込みがありました')), '1件ずつは送らない');
  // 20時台でなければ送らない
  const at = h => new CtxDate(Date.UTC(2030, 0, 1, h - 9, 30));   // 日本時間 h時30分
  env.props.DIGEST_AT = String(Date.now() - 60e3);
  assert.strictEqual(G.sendDigestIfDue_(at(19)), false);
  // 20時台：前回（DIGEST_AT）から今までの申し込みをまとめる
  const shifted = at(20);
  assert.strictEqual(G.sendDigestIfDue_(shifted), true);
  const sent = env.logs.slice(before).find(l => l.includes('新しい申し込み（まとめ）'));
  assert.ok(sent && sent.includes('まとめ組') && sent.includes('現在：参加確定'), sent);
  // 同じ日はもう送らない
  assert.strictEqual(G.sendDigestIfDue_(new CtxDate(shifted.getTime() + 600e3)), false);
  dropRows(conf, x => x[0] === '新しい申し込みの通知' || x[0] === 'まとめて送る時刻（時）');
});

test('ランク：隣り合う2つまで（並びは直す）', () => {
  const r = call(Object.assign({ action: 'apply', tid: open.id }, { devUser: 'dev-user-2' }, form({ team: 'ランク組', p1: 'ら 一', p2: 'ら 二', rank: 'ba' })));
  assert.strictEqual(r.result, 'ok');
  assert.strictEqual(rowOf(r.id)[10], 'AB');
  assert.ok(r.snapshot.me.entries[open.id].some(e => e.id === r.id && e.rank === 'AB' && e.p1 === 'ら 一' && e.p1s === 'ら'));
  ['AC', 'ABC', 'E'].forEach(rank => {
    const bad = call(Object.assign({ action: 'apply', tid: open.id }, { devUser: 'dev-user-2' }, form({ team: 'だめ', p1: 'だ 一', p2: 'だ 二', rank })));
    assert.strictEqual(bad.result, 'invalid', rank);
  });
});

test('キャンセル料：振込先と期限を本人に送り、運営がシートで取消にしても同じく判定・通知', () => {
  conf.data.push(['振込先（キャンセル料）', 'テスト銀行 本店 普通 1234567 ベアーズカップ'], ['キャンセル料の支払い期限（日）', '7']);
  // 開催日まで7日を切っている大会（受付終了）のミックスに、手入力で参加確定を1組
  const m = G.addManualEntry(names({ tid: closed.id, route: '電話・SMS', event: 'mix', team: 'シート組', p1: 'し 一', p2: 'し 二', rank: 'C', tel: '0312345678' }));
  assert.strictEqual(m.result, 'ok', JSON.stringify(m));
  const id = /申込ID (A\d+)/.exec(m.message)[1];
  const sh = env.sheets['申込一覧'];
  const rowNo = sh.data.findIndex(x => x[0] === id) + 1;
  sh.data[rowNo - 1][11] = '取消';   // 運営が手で変えた
  const before = env.logs.length;
  const range = { getSheet: () => ({ getName: () => '申込一覧' }), getNumRows: () => 1, getNumColumns: () => 1, getColumn: () => 12, getRow: () => rowNo };
  G.onSheetEdit({ range, value: '取消', oldValue: '参加確定' });
  const row = rowOf(id);
  assert.strictEqual(row[13], 'あり');
  assert.ok(row[15] instanceof CtxDate && row[19] instanceof CtxDate, '連絡日・取消日時');
  const admin = env.logs.slice(before).join('\n');
  assert.ok(admin.includes('スプレッドシートで「取消」に変更') && admin.includes('LINEで申し込んでいない方'), admin);

  // LINEの申し込み（dev-user-1・参加確定）を本人が取り消す → 振込先と期限
  const a = call(Object.assign({ action: 'apply', tid: open.id }, dev, form({ team: '料金組', p1: 'りょ 一', p2: 'りょ 二' })));
  assert.strictEqual(a.result, 'ok');
  const cnl = call(Object.assign({ action: 'cancel', id: a.id }, dev));
  assert.strictEqual(cnl.fee, false, '開催日まで7日より前は無料');

  // 催促：期限（7日）を過ぎたら、本人（ここではLINEなし）と運営へ。支払い済みにすると止まる
  row[15] = new CtxDate(Date.now() - 8 * 864e5);
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  conf.data.push(['キャンセル料の催促を送る時刻（時）', String(hour)]);
  delete env.props.FEE_REMIND_DAY;
  const b2 = env.logs.length;
  assert.strictEqual(G.sendFeeRemindersIfDue_(new CtxDate()), 1);
  const rep = env.logs.slice(b2).join('\n');
  assert.ok(rep.includes('未払い') && rep.includes(id) && rep.includes('ご本人への連絡をお願いします'), rep);
  assert.ok(Date.now() - rowOf(id)[15].getTime() < 60e3, '連絡日を今にする');
  assert.strictEqual(G.sendFeeRemindersIfDue_(new CtxDate()), 0, '同じ日は1回だけ');
  row[15] = new CtxDate(Date.now() - 8 * 864e5);
  row[14] = true;   // 支払い済み
  delete env.props.FEE_REMIND_DAY;
  assert.strictEqual(G.sendFeeRemindersIfDue_(new CtxDate()), 0, '支払い済みは催促しない');
  dropRows(conf, x => ['振込先（キャンセル料）', 'キャンセル料の支払い期限（日）', 'キャンセル料の催促を送る時刻（時）'].includes(x[0]));
  sh.deleteRow(sh.data.findIndex(x => x[0] === id) + 1);
  dropRows(env.sheets['変更履歴'], x => x[1] === id);
});

test('キャンセル料：LINEの人には振込先・期限・ほかの支払い方法の案内が届く', () => {
  conf.data.push(['振込先（キャンセル料）', 'テスト銀行 本店 普通 1234567']);
  const before = env.logs.length;
  // TEST-007 は締切後の参加確定だが、前のテストで取り消し済み。dev-user-1 で受付終了の大会のミックスに新しく作る
  const sh = env.sheets['申込一覧'];
  const m = G.addManualEntry(names({ tid: closed.id, route: 'LINE', event: 'mix', team: 'ライン組', p1: 'ら 太', p2: 'ら 花', rank: 'C', tel: '0312345678' }));
  const id = /申込ID (A\d+)/.exec(m.message)[1];
  env.sheets['非公開'].data.push([id, 'dev-user-1', 'tok-' + id]);
  const r = call(Object.assign({ action: 'cancel', id }, dev));
  assert.strictEqual(r.fee, true);
  const user = env.logs.slice(before).find(l => l.includes('参加者') && l.includes('お申し込みを取り消しました'));
  assert.ok(user && user.includes('テスト銀行') && user.includes('までに、下記へお振り込みください') && user.includes('銀行振込以外'), user);
  dropRows(conf, x => x[0] === '振込先（キャンセル料）');
  sh.deleteRow(sh.data.findIndex(x => x[0] === id) + 1);
  dropRows(env.sheets['非公開'], x => x[0] === id);
  dropRows(env.sheets['変更履歴'], x => x[1] === id);
});

test('長い通知は5,000文字以内に分ける', () => {
  const parts = G.splitMessage_(Array.from({ length: 300 }, (_, i) => '行' + i + 'あ'.repeat(40)).join('\n'));
  assert.ok(parts.length > 1 && parts.every(p => p.length <= 4800));
});

test('組み合わせ表：試合順（7・8・9組はこれまでの順、ほかは自動）は総当たり・同時の2試合は別チーム・審判は休みのチーム', () => {
  for (let k = 2; k <= 12; k++) {
    const o = G.matchOrder_(k);
    const seen = new Set(o.map(m => [Math.min(m.a, m.b), Math.max(m.a, m.b)].join('-')));
    assert.strictEqual(o.length, k * (k - 1) / 2, k + '組の試合数');
    assert.strictEqual(seen.size, o.length, k + '組に同じ対戦');
    if (k < 4) o.forEach(m => assert.ok(![m.a, m.b].includes(m.ref), `${k}組：審判が試合中`));
    for (let i = 0; k >= 4 && i + 1 < o.length; i += 2) {
      const play = [o[i].a, o[i].b, o[i + 1].a, o[i + 1].b];
      assert.strictEqual(new Set(play).size, 4, `${k}組 ${i}番目：同時の2試合に同じチーム`);
      [o[i], o[i + 1]].forEach(m => { if (m.ref) assert.ok(!play.includes(m.ref), `${k}組：審判が試合中`); });
    }
    if (k >= 6) assert.ok(o.every(m => m.ref), k + '組：審判がいない試合');
  }
  assert.ok(G.orderLines_(7, G.matchOrder_(7))[0].startsWith('7組　　2－7（4）　3－6（1）'));
});

test('組み合わせ表：作業表の行（前回のブロック-順位）・入力は残す・ブロックと番号の振り分け', () => {
  const ent = env.sheets['申込一覧'];
  const mkRow = (id, tid, p1s, p2s, st, block, place, rank, g1 = '一', g2 = '花') => {
    const r = Array(G.ENTRY_HEADERS.length).fill('');
    const [y, m, d] = tid.split('-').map(Number);
    Object.assign(r, { 0: id, 1: new CtxDate(Date.UTC(y, m - 1, d - 10)), 2: new CtxDate(Date.UTC(y, m - 1, d, -9 + 12)), 3: 'ミックスダブルス', 4: 'くま', 5: p1s, 6: g1, 7: p2s, 8: g2, 9: '09011112222', 10: rank, 11: st, 20: 'LINE', 23: block, 24: place });
    ent.data.push(r);
  };
  mkRow('BK-1', '2030-01-10', '熊田', '森', '参加確定', 3, 2, 'B');
  mkRow('BK-2', '2030-02-10', '森', '熊田', '参加確定', '', '', 'BC', '花', '一');   // 前回と同じペア（順番違い）
  mkRow('BK-3', '2030-02-10', '鈴木', '佐藤', '参加確定', '', '', 'A');
  mkRow('BK-4', '2030-02-10', '取消', '太郎', '取消', '', '', 'A');
  const ctx2 = G.load_();
  const rows = G.bracketRowsFor_(ctx2, '2030-02-10', 'mix');
  const B = G.BK;
  assert.strictEqual(rows.length, 2);
  const kuma = rows.find(r => r[B.id] === 'BK-2');
  assert.strictEqual(kuma[B.label], '森・熊田');
  assert.strictEqual(kuma[B.prevDate], '1/10');
  assert.strictEqual(kuma[B.prevResult], '3-2');
  assert.strictEqual(rows.find(r => r[B.id] === 'BK-3')[B.prevDate], '');

  // 1回目：ランク順（A → BC）
  let m = G.mergeWork_([], rows);
  assert.strictEqual(m.rows.map(r => r[B.id]).join(), 'BK-3,BK-2');
  // 運営が入力 → 最新にしても残る。手で足した行も残る。参加確定でなくなった行は外す
  m.rows[0][B.block] = 1; m.rows[1][B.block] = '１'; m.rows[1][B.no] = 2; m.rows[1][B.label] = '森・熊田（兄）';
  const manual = Array(rows[0].length).fill(''); manual[B.block] = 1; manual[B.label] = '飛び入り・組'; manual[B.team] = '当日';
  const ghost = rows[0].slice(); ghost[B.id] = 'BK-9';
  m = G.mergeWork_(m.rows.concat([manual, ghost]), rows);
  assert.strictEqual(m.removed.map(r => r[B.id]).join(), 'BK-9');
  assert.strictEqual(m.rows.find(r => r[B.id] === 'BK-2')[B.label], '森・熊田（兄）');
  const a = G.assignBlocks_(m.rows);
  assert.strictEqual(a.errors.length, 0);
  assert.strictEqual(a.blocks.length, 1);
  assert.strictEqual(a.blocks[0].size, 3);
  assert.strictEqual(a.blocks[0].slots.map(s => s[B.label]).join(), '鈴木・佐藤,森・熊田（兄）,飛び入り・組');   // 空欄は 1, 3 を振る
  // 番号の重なりはエラー、ブロック空欄は知らせる
  const dup = m.rows.map(r => r.slice()); dup[0][B.no] = 2; dup[1][B.no] = 2; dup[2][B.block] = '';
  const a2 = G.assignBlocks_(dup);
  assert.ok(a2.errors[0].includes('1ブロックの番号2が2つ'));
  assert.strictEqual(a2.unassigned.length, 1);
  dropRows(ent, r => String(r[0]).startsWith('BK-'));
});

test('組み合わせ表：ブロックの下書き（空欄だけ・ランク順・端数は前に寄せる）とテスト用データ', () => {
  const B = G.BK;
  const mkW = (rank, block) => { const r = Array(11).fill(''); r[B.label] = 'x・' + rank; r[B.rank] = rank; r[B.block] = block; return r; };
  const ws = [mkW('D', ''), mkW('A', ''), mkW('B', 1)].concat(Array.from({ length: 16 }, () => mkW('C', '')));
  assert.strictEqual(G.draftBlocks_(ws, 8), 18);
  assert.strictEqual(ws[1][B.block], 2, 'A が最初（既にある1の次から）');
  const sizes = {}; ws.forEach(r => { sizes[r[B.block]] = (sizes[r[B.block]] || 0) + 1; });
  assert.deepStrictEqual(JSON.stringify(sizes), JSON.stringify({ 1: 1, 2: 9, 3: 9 }), '18組を8ずつ→端数2は寄せて9・9');
  const rows = G.bracketTestRows_(new CtxDate(2030, 0, 1), new CtxDate(2030, 0, 29));
  assert.strictEqual(rows.length, 40 + 64 + 25);
  assert.ok(rows.every(r => r.length === 25 && /^TEST-B\d{3}$/.test(r[0]) && /^0\d{10}$/.test(r[9])));
  assert.strictEqual(rows.filter(r => r[3] === 'ミックスダブルス' && r[11] === '参加確定' && r[2].getDate() === 29).length, 60);
  assert.strictEqual(rows.filter(r => r[3] === '女子ダブルス' && r[11] === '参加確定').length, 24);
});

test('締切テスト用の大会：締切が今日（受付中）と開催日が今日（受付終了）', () => {
  G.addDeadlineTestTours();
  const tour = env.sheets['大会'];
  tour.data.slice(1).forEach(r => { if (!r[3]) r[3] = new CtxDate(r[0].getTime() - 7 * 864e5); });
  const l = call({ action: 'tournaments' });
  const today = l.today;
  const t7 = l.tournaments.find(t => t.deadline === today);
  const t0 = l.tournaments.find(t => t.id === today);
  assert.ok(t7 && t7.status === 'open', '締切が今日は受付中');
  assert.ok(t0 && t0.status === 'closed', '開催日が今日は受付終了で出る');
  G.addDeadlineTestTours();   // 2回目は足さない
  assert.strictEqual(tour.data.slice(1).filter(r => r[0] && [t7.id, t0.id].includes(r[0].toISOString && new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(r[0]))).length, 2);
});

test('テスト用データを消す：TEST- と仮ユーザーの申し込み・テスト用の大会が消える（本物の大会は残る）', () => {
  const tour = env.sheets['大会'];
  tour.data.splice(1, 0, [new CtxDate(2027, 2, 1), '', '', '', 72, 72]);   // 本物の大会（メモなし）を先頭に
  tour.notes = Object.fromEntries(Object.entries(tour.notes).map(([k, v]) => { const [rr, cc] = k.split(',').map(Number); return [`${rr + 1},${cc}`, v]; }));
  G.clearSamples();
  assert.strictEqual(tour.getLastRow(), 2, '本物の大会が消えた／テスト用が残った');
  tour.data.splice(1, 1);
  ['申込一覧', '非公開', '変更履歴', '保存内容', '大会'].forEach(name => {
    assert.strictEqual(env.sheets[name].getLastRow(), 1, name + ' に行が残っている');
  });
});

test('本番前の片付け：残す大会の手入力だけ残り、LINEの申し込み・ほかの大会・保存内容・通知先IDが消える', () => {
  const tour = env.sheets['大会'], ent = env.sheets['申込一覧'], priv = env.sheets['非公開'];
  tour.data.push([new CtxDate(Date.UTC(2031, 0, 5, 3)), '', '', new CtxDate(Date.UTC(2030, 11, 29, 3)), 72, 72]);
  tour.data.push([new CtxDate(Date.UTC(2031, 1, 5, 3)), '', '', new CtxDate(Date.UTC(2031, 0, 29, 3)), 72, 72]);
  const mk = (id, y, m, d, route) => { const r = Array(G.ENTRY_HEADERS.length).fill(''); Object.assign(r, { 0: id, 1: new CtxDate(), 2: new CtxDate(Date.UTC(y, m - 1, d, 3)), 3: 'ミックスダブルス', 4: 't', 5: 'a', 7: 'b', 10: 'B', 11: '参加確定', 20: route }); ent.data.push(r); };
  mk('A0101', 2031, 1, 5, '電話・SMS');
  mk('A0102', 2031, 1, 5, 'LINE');
  mk('A0103', 2031, 2, 5, '会場');
  priv.data.push(['A0102', 'Uxxxx', 'tok']);
  env.sheets['保存内容'].data.push(['Uxxxx', 'ミックスダブルス']);
  env.sheets['設定'].data.push(['運営の通知先ID', 'Cabc']);
  const msg = G.goLiveCleanup(['2031-01-05']);
  assert.ok(msg.includes('消した申し込み：2件') && msg.includes('消した大会：1件'), msg);
  assert.deepStrictEqual(ent.data.slice(1).map(r => r[0]).join(), 'A0101');
  assert.strictEqual(priv.getLastRow(), 1);
  assert.strictEqual(env.sheets['保存内容'].getLastRow(), 1);
  assert.strictEqual(tour.getLastRow(), 2);
  assert.strictEqual(env.sheets['設定'].data.find(r => r[0] === '運営の通知先ID')[1], '');
  dropRows(ent, () => true); dropRows(tour, () => true);
});

console.log(`\n${n} 件すべて成功`);
if (process.env.SHOW_LOGS) console.log(env.logs.filter(l => l.startsWith("[送る")).slice(0, 4).join("\n\n"));
