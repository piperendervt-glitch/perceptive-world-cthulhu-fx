# render3d — 3D 描画層（板ポリ + 直交カメラ）

目的: 描画をゲームロジックから切り離し、Three.js による 3D 描画へ差し替えるための層。
板ポリ（PlaneGeometry）＋ OrthographicCamera で既存のドット絵の見た目を保ったまま、
ライティング・霧・被写界深度などを 3D 側で扱えるようにする。
共存方針: 既存の 2D 版（`stacks.html` / `*-fx.html` / `stacks-assoc.html`）は現行のまま残し、
3D 版は別エントリとして並走させる。ロジックは共有し、描画層だけを差し替える。
等価性検証: 決定論的リプレイを持つ `*-gen.html` 系（`tools/engine.js` の mulberry32・`?seed=`）を
基準に、同一シード・同一操作列で 2D 版と 3D 版の状態遷移が一致することを確認する（見た目は別、状態は同一）。
依存は npm を使わず `vendor/` に vendored（バージョン・sha256・取得元は `vendor/VENDORED.md`）。
現時点は足場のみでコードはなく、既存のビルド・テストからは参照されない。
