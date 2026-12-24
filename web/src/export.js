// 내보내기: 인쇄용 화면(브라우저의 "PDF로 저장")과 EPUB. 모두 브라우저 안에서 만든다.
import { allRows } from "./data.js";
import { continuesRef, h, refLabel } from "./dom.js";
import { orderedSections } from "./sections.js";
import { speakerName } from "./speakers.js";

const statusNote = (rev) => (!rev ? "" : rev.reviewed_at ? "" : rev.is_ai ? "AI 초벌(검토 전)" : "검토 전");

export async function printView(slug) {
  const { work, rows } = await allRows(slug);
  return [
    h("div", { class: "toolbar no-print" },
      h("a", { href: `#/w/${encodeURIComponent(slug)}` }, "← 본문"),
      h("button", { type: "button", onclick: () => window.print() }, "인쇄 / PDF로 저장")),
    h("h1", {}, work.title_ko),
    h("p", { class: "lead" }, `${work.author_ko} · ${work.author}, ${work.title} · 원문 ${work.license} · 번역 CC BY-SA 4.0`),
    h("table", { class: "print" }, h("tbody", {}, rows.map((r) => h("tr", {},
      h("td", { class: "ref" }, continuesRef(r.ref) ? "" : refLabel(r.ref)),
      h("td", { lang: work.lang, class: "original" }, r.speaker && h("b", {}, `${r.speaker} `), r.text),
      h("td", { class: "body" }, r.speaker && h("b", {}, `${speakerName(work.slug, r.speaker)}: `), r.rev?.body ?? "", statusNote(r.rev) && h("small", {}, ` [${statusNote(r.rev)}]`)))))),
  ];
}

// ---------- EPUB (압축하지 않는 ZIP) ----------
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes) => (bytes.reduce((c, b) => CRC[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

function record(size, fields) {
  const view = new DataView(new ArrayBuffer(size));
  let at = 0;
  for (const [bytes, value] of fields) {
    if (bytes === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += bytes;
  }
  return new Uint8Array(view.buffer);
}

export function zip(files) {
  const encoder = new TextEncoder();
  const parts = [], directory = [];
  let offset = 0;
  for (const [name, text] of files) {
    const path = encoder.encode(name), data = encoder.encode(text), crc = crc32(data);
    // 0x0800: 파일 이름이 UTF-8. 날짜 0x21은 1980-01-01.
    const common = [[2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0x21], [4, crc], [4, data.length], [4, data.length], [2, path.length], [2, 0]];
    parts.push(record(30, [[4, 0x04034b50], ...common]), path, data);
    directory.push(record(46, [[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), path);
    offset += 30 + path.length + data.length;
  }
  const size = directory.reduce((n, part) => n + part.length, 0);
  const end = record(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]]);
  return [...parts, ...directory, end];
}

// XML에 넣을 글자: 특수 문자를 바꾸고, XML이 허용하지 않는 제어 문자는 뺀다.
const xml = (text) => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const page = (title, body) => `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="ko"><head><title>${xml(title)}</title></head><body>${body}</body></html>`;

// sections: 목차 [{ref, title}] (sections.js). 있으면 EPUB의 차례가 된다.
export function epubFiles(work, rows, sections = []) {
  const title = `${work.author_ko} ${work.title_ko}`;
  const heads = new Map(sections.map((s, i) => [s.ref, { ...s, id: `s${i + 1}` }]));
  const head = (r) => (heads.has(r.ref) ? `<h2 id="${heads.get(r.ref).id}">${xml(heads.get(r.ref).title)}</h2>` : "");
  const toc = [...heads.values()].map((s) => `<li><a href="text.xhtml#${s.id}">${xml(s.title)}</a></li>`).join("");
  const body = rows.map((r) => `${head(r)}<div><p><small>${xml(continuesRef(r.ref) ? "" : refLabel(r.ref))}</small> ${r.speaker ? `<b>${xml(r.speaker)}</b> ` : ""}<span xml:lang="${xml(work.lang)}">${xml(r.text)}</span></p>` +
    (r.rev ? `<p>${r.speaker ? `<b>${xml(speakerName(work.slug, r.speaker))}:</b> ` : ""}${xml(r.rev.body)}${statusNote(r.rev) ? ` <small>[${statusNote(r.rev)}]</small>` : ""}</p>` : "") + "</div>").join("\n");
  const credit = `<p><small>원문: ${xml(work.source_url)} (${xml(work.license)}). 번역: Lykeion 참여자, CC BY-SA 4.0.</small></p>`;
  return [
    ["mimetype", "application/epub+zip"],
    ["META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ["OEBPS/content.opf", `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${xml(work.urn)}</dc:identifier><dc:title>${xml(title)}</dc:title><dc:language>ko</dc:language><meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="text" href="text.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="text"/></spine></package>`],
    ["OEBPS/nav.xhtml", page(title, `<nav epub:type="toc"><ol><li><a href="text.xhtml">${xml(title)}</a></li>${toc}</ol></nav>`)],
    ["OEBPS/text.xhtml", page(title, `<h1>${xml(title)}</h1>${credit}\n${body}`)],
  ];
}

export async function downloadEpub(slug) {
  const { work, rows } = await allRows(slug);
  const blob = new Blob(zip(epubFiles(work, rows, await orderedSections(slug, rows))), { type: "application/epub+zip" });
  const link = h("a", { href: URL.createObjectURL(blob), download: `${slug}.epub` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
