"""텍스트 레이어가 있는 PDF 원문을 줄 단위로 추가한다. 스캔본은 먼저 OCR이 필요하다.

    python pipeline/ingest_pdf.py book.pdf --slug my-text --lang grc \
        --author "..." --title "..." --source-url https://... --license "Public Domain" --pages 5-20
"""
import argparse
import sys

from pypdf import PdfReader

from common import check_slug, save_work


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pdf")
    for name in ("slug", "author", "title", "source-url", "license"):
        parser.add_argument(f"--{name}", required=True)
    parser.add_argument("--lang", required=True, choices=["grc", "lat"])
    parser.add_argument("--author-ko")
    parser.add_argument("--title-ko")
    parser.add_argument("--pages", help="예: 5-20 (PDF 쪽 번호)")
    args = parser.parse_args()

    try:
        check_slug(args.slug)
    except ValueError as error:
        sys.exit(str(error))
    reader = PdfReader(args.pdf)
    first, last = map(int, args.pages.split("-")) if args.pages else (1, len(reader.pages))
    passages, empty = [], []
    for number in range(first, last + 1):
        text = (reader.pages[number - 1].extract_text() or "").strip()
        if text:
            # 글의 한 줄이 화면의 한 줄이다. ref = "p.<쪽>.<줄>"
            for line, content in enumerate((t.strip() for t in text.splitlines() if t.strip()), 1):
                passages.append({"ref": f"p.{number}.{line}", "seq": len(passages) + 1, "text": content})
        else:
            empty.append(number)
    if empty:
        print(f"주의: 글자가 없는 쪽(스캔 이미지일 수 있음): {empty}", file=sys.stderr)
    if not passages:
        sys.exit("추출된 글자가 없습니다. OCR(예: ocrmypdf -l grc+lat)을 먼저 하세요.")
    meta = {
        "slug": args.slug, "urn": f"urn:lykeion:pdf:{args.slug}", "lang": args.lang,
        "author": args.author, "author_ko": args.author_ko or args.author,
        "title": args.title, "title_ko": args.title_ko or args.title,
        "source_url": args.source_url, "license": args.license,
    }
    save_work(meta, passages)
    print(f"{args.slug}: {len(passages)}줄. 원문과 반드시 대조하세요.")


if __name__ == "__main__":
    main()
