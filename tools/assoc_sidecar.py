#!/usr/bin/env python3
# tools/assoc_sidecar.py — 連想デモのサイドカー判定サーバ（Demo 2）
#
# ゲーム（stacks-assoc.html）の判定モードを「LLM」にすると、バッチ毎にここへ
# POST /judge が飛ぶ。サイドカーはローカル Ollama に問い合わせ、連想エッジを1本返す。
# ゲーム側は検証層（語の実在・スポットの実在・重複・予算）を通してから世界へ適用する。
#
# 使い方:
#   python3 tools/assoc_sidecar.py --model qwen2.5:7b        # 既定ポート 8787
#   python3 tools/assoc_sidecar.py --mock                    # Ollama不要の決定論モック（テスト用）
#
# 依存: 標準ライブラリのみ。Ollama は http://localhost:11434 を想定（--ollama で変更可）。
# セキュリティ: 127.0.0.1 のみで listen。CORS は file:// からの利用のため * を返す
# （ローカル閉域・個人開発用途の割り切り。外部公開しないこと）。

import argparse
import json
import re
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ARGS = None

PROMPT = """あなたはクトゥルフ神話風探索ゲームの「連想判定者」です。
プレイヤーが発見した語のリストから、意味的に繋がりの強い2語を選び、
その連想が最も深く関係する場所を1つ選んでください。

# 発見済みの語
{found}

# 焦点語（プレイヤーがいま追いかけている語。可能ならこれを含む組を優先）
{focus}

# 場所の一覧（id: 名前）
{spots}

# すでに結ばれた組（これらは選ばない）
{fired}

# 直前に却下された組（同じ組を再提案してはいけない。別の組を選ぶこと）
{rejected}

# 出力形式（JSONのみ。他のテキストは一切出力しない）
{{"a": "語1", "b": "語2", "target": "場所id", "note": "その場所で何かが変わる気配を30字以内の不穏な一文で"}}

制約: a と b は発見済みの語のリストにある文字列そのものから選ぶ。
場所の名前（司書の机・破れた頁など）は語ではない——a や b に使ってはいけない。
target は場所idの一覧から選ぶ。良い連想が無ければ {{"a": null}} とだけ出力する。
"""


def judge_mock(payload):
    """決定論モック: 未結の発見語ペアの先頭を返す（テスト・Ollama不在時の動作確認用）"""
    found = payload.get("found", [])
    fired = {tuple(sorted(p)) for p in payload.get("fired", [])}
    spots = payload.get("spots", {})
    for i in range(len(found)):
        for j in range(i + 1, len(found)):
            if tuple(sorted((found[i], found[j]))) in fired:
                continue
            target = next(iter(spots), None)
            if target is None:
                return {"a": None}
            return {"a": found[i], "b": found[j], "target": target,
                    "note": "空気が、わずかに変質した。（モック判定）"}
    return {"a": None}


def judge_llm(payload):
    found = payload.get("found", [])
    if len(found) < 2:
        return {"a": None}
    spots = payload.get("spots", {})
    prompt = PROMPT.format(
        found="、".join(found),
        focus=payload.get("focusWord") or "（なし）",
        spots="\n".join(f"{k}: {v}" for k, v in spots.items()),
        fired="\n".join("・".join(p) for p in payload.get("fired", [])) or "（なし）",
        rejected="\n".join("・".join(p) for p in payload.get("rejectedRecent", [])) or "（なし）",
    )
    body = json.dumps({
        "model": ARGS.model,
        "prompt": prompt,
        "format": "json",
        "stream": False,
        "options": {"temperature": 0, "num_predict": 200},
    }).encode("utf-8")
    req = urllib.request.Request(
        ARGS.ollama.rstrip("/") + "/api/generate",
        data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=ARGS.timeout) as r:
        res = json.loads(r.read().decode("utf-8"))
    out = json.loads(res.get("response", "{}"))
    # note の簡易サニタイズ（改行除去・長さ制限）。内容の検証はゲーム側の検証層が行う
    if isinstance(out.get("note"), str):
        out["note"] = re.sub(r"\s+", " ", out["note"]).strip()[:40]
    return out


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(200, {})

    def do_GET(self):
        if self.path == "/health":
            self._send(200, {"ok": True, "mode": "mock" if ARGS.mock else "llm",
                             "model": None if ARGS.mock else ARGS.model})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/judge":
            self._send(404, {"error": "not found"})
            return
        try:
            n = int(self.headers.get("Content-Length", 0))
            payload = json.loads(self.rfile.read(n).decode("utf-8"))
            out = judge_mock(payload) if ARGS.mock else judge_llm(payload)
            self._send(200, {"edge": out})
        except Exception as e:  # 失敗はゲーム側でスタブへ劣化するので詳細を返すだけ
            self._send(500, {"error": str(e)})

    def log_message(self, fmt, *args):
        print("[sidecar]", fmt % args)


def main():
    global ARGS
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--model", default="qwen2.5:7b")
    ap.add_argument("--ollama", default="http://localhost:11434")
    ap.add_argument("--timeout", type=float, default=20.0)
    ap.add_argument("--mock", action="store_true", help="Ollama不要の決定論モック")
    ARGS = ap.parse_args()
    srv = ThreadingHTTPServer(("127.0.0.1", ARGS.port), Handler)
    print(f"[sidecar] listening on http://127.0.0.1:{ARGS.port} "
          f"({'mock' if ARGS.mock else 'model=' + ARGS.model})")
    srv.serve_forever()


if __name__ == "__main__":
    main()
