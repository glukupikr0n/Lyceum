"""OpenAI(그리고 비교용 Gemini)를 SDK 없이 부르는 HTTP 요청. translate.py와 compare.py가 같이 쓴다.

결과와 로그는 공개될 수 있으므로 API 오류는 상태 코드만 적는다 (본문에는 키 조각이 섞일 수 있다).
"""
import json
import os
import time
import urllib.error
import urllib.request

WAITS = (20, 60, 120)  # 일시 오류(과부하·속도 제한) 뒤 다시 시도하기까지의 초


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


def ask(model, system, schema, content):
    """답(JSON 문자열)과 응답 전체를 돌려준다. 답이 끝까지 오지 않았으면 RuntimeError."""
    data = post("https://api.openai.com/v1/chat/completions", {"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"}, {
        "model": model,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": content}],
        "response_format": {"type": "json_schema", "json_schema": {"name": "translations", "strict": True, "schema": schema}},
    })
    choice = data["choices"][0]
    text = choice["message"].get("content")
    if choice["finish_reason"] != "stop" or not text:
        raise RuntimeError(f"중단: {choice['finish_reason']}")
    return text, data
