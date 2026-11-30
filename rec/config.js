// どちらの One Take として動いているか（個人用 / ビジネス用）
// ビジネス用は /rec/biz/ に置き、保存先（ブラウザ内の録画・設定）の名前を分ける。
// クラウドの保存場所は共有して、無料枠の上限（9GB）を2つ合わせて守る。
// ビジネス用の録画 ID は必ず「l」で始まる（個人用の ID には「l」が使われないので混ざらない）。
const biz = /\/rec\/biz\//.test(location.pathname);

export const APP = biz
  ? { key: 'onetake-biz', db: 'onetake-biz', name: 'One Take Business', idPrefix: 'l', isMine: (id) => id.startsWith('l') }
  : { key: 'onetake', db: 'onetake', name: 'One Take', idPrefix: '', isMine: (id) => !id.startsWith('l') };

// ブラウザに保存するときの名前（例: onetake.cloud / onetake-biz.cloud）
export const k = (name) => `${APP.key}.${name}`;
