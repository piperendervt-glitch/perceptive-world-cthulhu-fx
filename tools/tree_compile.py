#!/usr/bin/env python3
# tools/tree_compile.py — 連想ツリー YAML → JSON コンパイラ（契約検証付き）
# 使い方: python3 tools/tree_compile.py   （design/assoc-tree-stacks.yaml → .json）
# 要 pyyaml（著述側のみ。ビルド/フックは生成済みJSONを読むため依存しない）
import json, sys, yaml

SRC = 'design/assoc-tree-stacks.yaml'
DST = 'design/assoc-tree-stacks.json'

def reach(word_at, kind, spots, edges, exclude=()):
    lod = {sid: 0 for sid in spots}
    words, fired, changed = set(), set(), True
    while changed:
        changed = False
        for w, sid, d in word_at:
            if w in words or kind[w] in exclude:
                continue
            if d <= 1 + lod[sid]:
                words.add(w); changed = True
        for i, (a, b, tg, _m) in enumerate(edges):
            if i in fired or a not in words or b not in words:
                continue
            fired.add(i); lod[tg] = min(3, lod.get(tg, 0) + 1); changed = True
    return words, lod

def main():
    t = yaml.safe_load(open(SRC, encoding='utf-8'))
    spots, edges = t['spots'], t['edges']
    word_at, kind = [], {}
    for sid, sp in spots.items():
        for d, e in (sp.get('words') or {}).items():
            word_at.append((e['t'], sid, int(d))); kind[e['t']] = e['k']
    allw = [w for w, _, _ in word_at]
    errs = []
    w1, _ = reach(word_at, kind, spots, edges)
    un1 = [w for w in allw if w not in w1]
    if un1: errs.append(f'契約1 到達不能: {un1}')
    w2, _ = reach(word_at, kind, spots, edges, exclude=('d',))
    un2 = [w for w in allw if kind[w] != 'd' and w not in w2]
    if un2: errs.append(f'契約2 危険語なしで到達不能: {un2}')
    dtg = {e[2] for e in edges if kind.get(e[0]) == 'd' or kind.get(e[1]) == 'd'}
    if not {'9', 'A', 'B'} <= dtg: errs.append(f'契約3 危険近道不足: {dtg}')
    # 契約5: req 構文（flag:|clue:|used: のみ）。ゲーム進行で満たせるかは実プレイ検証事項
    badreq = []
    for sid, sp in spots.items():
        for d, e in (sp.get('words') or {}).items():
            r = e.get('req')
            if r and not (isinstance(r, str) and r.split(':', 1)[0] in ('flag', 'clue', 'used') and ':' in r):
                badreq.append((e['t'], r))
    if badreq: errs.append(f'契約5 req構文不正: {badreq}')
    dup = [w for w in set(allw) if allw.count(w) > 1]
    bad = [e for e in edges if e[2] not in spots or e[0] not in allw or e[1] not in allw]
    if dup or bad: errs.append(f'契約4 重複/未知参照: {dup} {bad}')
    if errs:
        print('コンパイル失敗:'); [print(' -', e) for e in errs]; sys.exit(1)
    out = {'spots': {sid: {'words': {str(d): e for d, e in (sp.get('words') or {}).items()}}
                     for sid, sp in spots.items()},
           'edges': edges}
    open(DST, 'w', encoding='utf-8', newline='\n').write(
        json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    print(f'compiled {DST}: 語{len(allw)} エッジ{len(edges)} / 全契約合格')

if __name__ == '__main__':
    main()
