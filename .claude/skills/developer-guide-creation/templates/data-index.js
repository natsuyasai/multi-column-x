// 全ページ共通のデータ初期化 + 全ページ横断検索用の見出し索引（MCX_DATA.index）。
// 各ページが最初に読み込む（common.js も未読込なら動的に読み込む）。
window.MCX_DATA = window.MCX_DATA || { flows: {}, catalogs: {}, details: {} };
window.MCX_DATA.index = window.MCX_DATA.index || [];

// 見出し索引: { page: "react", id: "overview", title: "見出しテキスト", level: 2 } を追記する
// <mcx-index:begin> build-index.mjs が生成（手で編集しない）
window.MCX_DATA.index.push();
// <mcx-index:end>
