/* ベアーズカップ 申し込みサイトの設定
   ここに書くのは公開されても問題ない値だけ（リポジトリは誰でも見られる）。
   LINEのチャネルアクセストークン・シークレットなどの秘密の値は、絶対にここに書かない（GASのスクリプト プロパティに入れる）。
   本番に移るときは、GAS_URL と LIFF_ID を本番の値に差し替える */
window.BEARS_CONFIG = {
  // GASのウェブアプリのURL（テスト用。「デプロイを管理」で新バージョンにしても変わらない）
  GAS_URL: 'https://script.google.com/macros/s/AKfycbytmmbvwmuL5GoSoEz2uBsM09u5_TmUDQ38AywJpv40wtg-6MgO7qLFVtza_5yAfH6uOQ/exec',

  // LIFF ID（テスト用。段階4でつなぐ）
  LIFF_ID: '2013229809-HNzKbwps',

  // 公式アカウントの友だち追加URL（テスト用）
  FRIEND_URL: 'https://lin.ee/uW4GUPBI',

  // Googleフォーム（段階5で作る）。空のあいだは「準備中」と表示する
  ENTRY_FORM_URL: '',     // LINEを持っていない人の申し込み
  CONTACT_FORM_URL: '',   // お問い合わせ
};
