"""Beta Code <-> 유니코드 그리스어 (Morpheus와 LSJ 원본이 쓰는 표기)."""
import re
import unicodedata

LETTERS = dict(zip("abgdezhqiklmncoprstufxyw", "αβγδεζηθικλμνξοπρστυφχψω"))
LETTERS["v"] = "ϝ"
MARKS = {")": "\u0313", "(": "\u0314", "/": "\u0301", "\\": "\u0300", "=": "\u0342",
         "|": "\u0345", "+": "\u0308", "_": "\u0304", "^": "\u0306"}
REV_LETTERS = {v: k for k, v in LETTERS.items()} | {"ς": "s"}
REV_MARKS = {v: k for k, v in MARKS.items()}
APOSTROPHES = "'ʼ’᾽᾿"


def to_unicode(beta):
    def convert(match):
        star, before, letter, after = match.groups()
        char = LETTERS[letter.lower()]
        if star:
            char = char.upper()
        return char + "".join(MARKS[m] for m in before + after)

    text = re.sub(r"(\*?)([()/\\=|+]*)([a-zA-Z])([()/\\=|+_^]*)", 
                  lambda m: convert(m) if m.group(3).lower() in LETTERS else m.group(0), beta)
    text = re.sub(r"σ(?![\w\u0300-\u036f'ʼ’-])", "ς", text)
    return unicodedata.normalize("NFC", text)


def from_unicode(word):
    out = []
    for char in unicodedata.normalize("NFD", word):
        if char in APOSTROPHES:
            out.append("'")
        elif char.lower() in REV_LETTERS:
            letter = REV_LETTERS[char.lower()]
            out.append("*" + letter if char.isupper() else letter)
        elif char in REV_MARKS:
            out.append(REV_MARKS[char])
    beta = "".join(out)
    # 대문자는 *)/a 처럼 부호가 글자 앞에 온다.
    return re.sub(r"\*([a-z])([()/\\=+]+)", r"*\2\1", beta)
