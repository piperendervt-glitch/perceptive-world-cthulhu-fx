# Vendored: three.js

3D 描画層で使う three.js を、npm を介さずリリース成果物のまま同梱する。
npm を使わない理由: `.npmrc` の `ignore-scripts=true` 方針と、サプライチェーン
経路の最小化（依存ツリー・インストールスクリプトを一切持ち込まない）。

## バージョン

| 項目 | 値 |
|---|---|
| バージョン | **r185** |
| リリース日 | 2026-07-01 (UTC) |
| 取得日 | 2026-08-02 (UTC) |
| ライセンス | MIT（`SPDX-License-Identifier: MIT` / Copyright 2010-2026 Three.js Authors） |
| リリースページ | https://github.com/mrdoob/three.js/releases/tag/r185 |

## ファイルと sha256

いずれも タグ `r185` の `build/` をそのまま取得したもので、**改変していない**。

| ファイル | 取得元 URL | サイズ | sha256 |
|---|---|---|---|
| `three.module.js` | https://raw.githubusercontent.com/mrdoob/three.js/r185/build/three.module.js | 650153 | `bbf5ed13fe4373f5bd38b14ea8e62e9f157327da5638edc6d3863e08b167c9c7` |
| `three.core.js` | https://raw.githubusercontent.com/mrdoob/three.js/r185/build/three.core.js | 1443056 | `3718df126d69c125362a03340913204470d8c50238605150e57f808840fb7759` |

### なぜ three.core.js も置くのか

three.js r167 以降、`build/three.module.js` は**自己完結していない**。先頭で
`import { ... } from './three.core.js'` を行う薄い層（レンダラ等）になっており、
コア（Vector3 / Matrix4 / BufferGeometry 等）は隣の `three.core.js` にある。
`three.module.js` 単体では import の解決に失敗するため、同じディレクトリに
両方を置く必要がある。両ファイルは常に**同一リビジョンで揃える**こと。

## 検証（更新時は毎回これを通す）

```bash
cd "$(git rev-parse --show-toplevel)"
sha256sum render3d/vendor/three.module.js render3d/vendor/three.core.js   # 上表と一致すること
grep -c $'\r' render3d/vendor/three.module.js render3d/vendor/three.core.js  # どちらも 0（CRLF なし）
grep -n "REVISION = " render3d/vendor/three.core.js                        # '185' であること
```

取得時に以下も確認済み:
- 不可視 Unicode（ゼロ幅・双方向制御文字・制御文字）の混入 0 件
- 両ファイルとも改行は LF のみ（`.gitattributes` で `render3d/vendor/*.js text eol=lf` を固定）

## 更新手順

1. https://github.com/mrdoob/three.js/releases で最新の安定版タグを確認
2. `build/three.module.js` と `build/three.core.js` を**同じタグから**取得して差し替え
3. 本ファイルのバージョン・取得日・sha256・URL を更新
4. 上の「検証」を通してからコミットする
