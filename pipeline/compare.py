"""같은 원문 몇 줄을 Claude, ChatGPT, Gemini에 번역시켜 나란히 놓는다. DB와 초벌 파일은 건드리지 않는다.

    python pipeline/compare.py apology --limit 50 --out compare.md
키: ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY (없는 회사는 건너뛴다)
모델: CLAUDE_MODEL, OPENAI_MODEL, GEMINI_MODEL 로 바꿀 수 있다.
결과와 로그는 공개될 수 있으므로 API 오류는 상태 코드만 적는다 (본문에는 키 조각이 섞일 수 있다).
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

from common import DATA, read_json
from translate import SCHEMA, SYSTEM, glossary_for

BATCH = 25
WAITS = (20, 60, 120)  # 일시 오류(과부하·속도 제한) 뒤 다시 시도하기까지의 초
SHAPE = '\n\n답은 {"translations": [{"ref": "...", "text": "...", "notes": "..."}]} 꼴의 JSON 하나로만 씁니다.'
DEFAULTS = {"claude": "claude-haiku-5-5", "openai": "gpt-6-luna", "gemini": "gemini-3.5-flash-lite"}
KEYS = {"claude": "ANTHROPIC_API_KEY", "openai": "OPENAI_API_KEY", "gemini": "GEMINI_API_KEY"}


def post(url, headers, body):
    request = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json", **headers})
    for wait in (*WAITS, None):
        try:
            with urllib.request.urlopen(request, timeout=600) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            if wait is None or error.code not in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {error.code}") from None
            print(f"HTTP {error.code}, {wait}초 뒤 다시 시도합니다.", flush=True)
            time.sleep(wait)


def ask_claude(model, content):
    import anthropic

    try:
        with anthropic.Anthropic().messages.stream(
            model=model, max_tokens=64000, system=SYSTEM,
            output_config={"format": {"type": "json_schema", "schema": SCHEMA}},
            messages=[{"role": "user", "content": content}],
        ) as stream:
            message = stream.get_final_message()
    except anthropic.APIStatusError as error:
        raise RuntimeError(f"HTTP {error.status_code}") from None
    except anthropic.APIConnectionError:
        raise RuntimeError("연결 실패") from None
    if message.stop_reason != "end_turn":
        raise RuntimeError(f"중단: {message.stop_reason}")
    text = next(b.text for b in reversed(message.content) if b.type == "text")
    return text, message.usage.input_tokens, message.usage.output_tokens


def ask_openai(model, content):
    data = post("https://api.openai.com/v1/chat/completions", {"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"}, {
        "model": model,
        "messages": [{"role": "system", "content": SYSTEM + SHAPE}, {"role": "user", "content": content}],
        "response_format": {"type": "json_schema", "json_schema": {"name": "translations", "strict": True, "schema": SCHEMA}},
    })
    choice = data["choices"][0]
    if choice["finish_reason"] != "stop":
        raise RuntimeError(f"중단: {choice['finish_reason']}")
    return choice["message"]["content"], data["usage"]["prompt_tokens"], data["usage"]["completion_tokens"]


def ask_gemini(model, content):
    data = post(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                {"x-goog-api-key": os.environ["GEMINI_API_KEY"]}, {
        "systemInstruction": {"parts": [{"text": SYSTEM + SHAPE}]},
        "contents": [{"role": "user", "parts": [{"text": content}]}],
        "generationConfig": {"responseMimeType": "application/json"},
    })
    candidate = (data.get("candidates") or [{}])[0]
    if candidate.get("finishReason") != "STOP":
        raise RuntimeError(f"중단: {candidate.get('finishReason', '답 없음')}")
    text = "".join(p.get("text", "") for p in candidate["content"]["parts"] if not p.get("thought"))
    usage = data.get("usageMetadata", {})
    output = usage.get("candidatesTokenCount", 0) + usage.get("thoughtsTokenCount", 0)
    return text, usage.get("promptTokenCount", 0), output


ASK = {"claude": ask_claude, "openai": ask_openai, "gemini": ask_gemini}


def run(name, model, work, passages):
    """한 회사의 번역. 실패해도 거기까지의 결과와 까닭을 돌려준다."""
    result = {"model": model, "texts": {}, "input": 0, "output": 0, "error": ""}
    previous = ""
    for i in range(0, len(passages), BATCH):
        batch = passages[i : i + BATCH]
        content = json.dumps({
            "author": work["author"], "work": work["title"], "language": work["lang"],
            "previous_translation_for_context": previous, "glossary": glossary_for(work["lang"]),
            "passages": [{"ref": p["ref"], "text": p["text"]} for p in batch],
        }, ensure_ascii=False)
        try:
            text, used_in, used_out = ASK[name](model, content)
            result["input"] += used_in
            result["output"] += used_out
            texts = {t["ref"]: t["text"] for t in json.loads(text)["translations"]}
        except (RuntimeError, ValueError, KeyError, TypeError, OSError) as error:
            result["error"] = str(error) if isinstance(error, RuntimeError) else type(error).__name__
            break
        result["texts"].update(texts)
        previous = "\n".join(texts.get(p["ref"], "") for p in batch[-5:]).strip()
    return result


def cell(text):
    return " ".join(text.split()).replace("|", "\\|").replace("<", "&lt;")


def report(work, passages, results):
    lines = [f"# 번역 비교: {work['title_ko']} {len(passages)}줄", "",
             "| 회사 | 모델 | 번역한 줄 | 입력 토큰 | 출력 토큰 | 오류 |", "|---|---|---|---|---|---|"]
    for name, r in results.items():
        done = sum(p["ref"] in r["texts"] for p in passages)
        lines.append(f"| {name} | {r['model']} | {done} | {r['input']} | {r['output']} | {cell(r['error'])} |")
    lines += ["", "| 줄 | 원문 | " + " | ".join(results) + " |", "|---|---|" + "---|" * len(results)]
    for p in passages:
        row = [p["ref"], p["text"], *(r["texts"].get(p["ref"], "—") for r in results.values())]
        lines.append("| " + " | ".join(map(cell, row)) + " |")
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("slug")
    parser.add_argument("--limit", type=int, default=50)
    parser.add_argument("--out", default="compare.md")
    args = parser.parse_args()

    if args.slug not in {w["slug"] for w in read_json(DATA / "index.json", [])}:
        sys.exit(f"수집되지 않은 작품입니다: {args.slug}")
    work = read_json(DATA / f"{args.slug}.json")
    passages = work["passages"][: max(1, min(args.limit, 200))]
    results = {}
    for name, key in KEYS.items():
        if not os.environ.get(key):
            print(f"{name}: {key} 가 없어 건너뜁니다.")
            continue
        model = os.environ.get(f"{name.upper()}_MODEL") or DEFAULTS[name]
        results[name] = run(name, model, work, passages)
        print(f"{name} ({model}): {len(results[name]['texts'])}줄 {results[name]['error']}")
    if not results:
        sys.exit("API 키가 하나도 없습니다.")
    with open(args.out, "w", encoding="utf-8") as file:
        file.write(report(work, passages, results))
    if not any(r["texts"] for r in results.values()):
        sys.exit("번역에 모두 실패했습니다.")


if __name__ == "__main__":
    main()
