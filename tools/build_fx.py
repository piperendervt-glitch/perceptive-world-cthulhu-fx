#!/usr/bin/env python3
# tools/build_fx.py — ベースHTML + FXアダプタ + FXコア → *-fx.html を生成
# 使い方: python3 tools/build_fx.py stacks | foghorn | all
import sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ANCHOR = "initMaps(); bindTouch(); show('title'); loop();"
TARGETS = {
    'stacks':  dict(base='stacks.html',  adapter='fx_adapter_stacks.js',  out='stacks-fx.html',
                    title=('探索主体シナリオ / SANチェックは1d100',
                           '探索主体シナリオ / SANチェックは1d100 / FX版（V:段階 B:DoF）')),
    'foghorn': dict(base='cthulhu.html', adapter='fx_adapter_foghorn.js', out='cthulhu-fx.html',
                    title=None),
    'assoc':   dict(base='stacks.html',  adapter='fx_adapter_stacks.js',  out='stacks-assoc.html',
                    extra='assoc_demo0.js', tree='design/assoc-tree-stacks.json',
                    title=('探索主体シナリオ / SANチェックは1d100',
                           '名無しの都市の写し / ＋で注視・読み方が結末を決める（V:FX B:DoF G:グラフ）')),
    # テストフィクスチャ: ツリーデータ非注入 → モジュール内蔵のミニツリーで動く
    'assoc-test': dict(base='stacks.html', adapter='fx_adapter_stacks.js', out='stacks-assoc-test.html',
                    extra='assoc_demo0.js',
                    title=('探索主体シナリオ / SANチェックは1d100',
                           '連想テストフィクスチャ（ミニツリー）')),
}
def build(name):
    t = TARGETS[name]
    base = open(os.path.join(ROOT, t['base']), encoding='utf-8').read()
    adapter = open(os.path.join(HERE, t['adapter']), encoding='utf-8').read()
    core = open(os.path.join(HERE, 'fx_core.js'), encoding='utf-8').read()
    assert ANCHOR in base, f"anchor not found in {t['base']}"
    parts = adapter + "\n" + core
    if t.get('tree'):
        tree_json = open(os.path.join(ROOT, t['tree']), encoding='utf-8').read().strip()
        parts = "const ASSOC_TREE_DATA = " + tree_json + ";\n" + parts
    if t.get('extra'):
        parts += "\n" + open(os.path.join(HERE, t['extra']), encoding='utf-8').read()
    out = base.replace(ANCHOR, parts + "\n" + ANCHOR)
    if t['title']:
        out = out.replace(t['title'][0], t['title'][1])
    open(os.path.join(ROOT, t['out']), 'w', encoding='utf-8', newline='\n').write(out)
    print(f"built {t['out']} ({len(out)} bytes)")
if __name__ == '__main__':
    which = sys.argv[1] if len(sys.argv) > 1 else 'all'
    for n in (TARGETS if which == 'all' else [which]):
        if n == 'foghorn' and not os.path.exists(os.path.join(HERE, 'fx_adapter_foghorn.js')):
            print('skip foghorn (adapter not present)'); continue
        build(n)
