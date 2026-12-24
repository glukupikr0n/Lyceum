// 핵심어 색인: 한 표제어가 나오는 모든 줄과 그 번역을 나란히 보아 번역어가 흔들리는 곳을 찾는다.
import { allRows, concordance, listWorks } from "./data.js";
import { h, refLabel, rowLink } from "./dom.js";
import { fold } from "./search.js";

// 먼저 보여 줄 낱말. 다른 표제어는 검색창에 적는다.
const KEYWORDS = ["ἀρετή", "σοφία", "σοφός", "ψυχή", "θεός", "δαίμων", "δαιμόνιον", "δίκαιος", "νόμος", "ἀληθής", "φιλοσοφέω", "πόλις", "θάνατος", "ἀγαθός"];

// 표기집 화면(glossary.js)의 한 부분. query가 있으면 그 표제어가 나오는 줄을 보여 준다.
export async function concordanceSection(query) {
  const works = await listWorks();
  const input = h("input", { placeholder: "표제어 (악센트 없이 가능, 예: αρετη)", "aria-label": "표제어", maxlength: 80 });
  input.value = query;
  const link = (lemma) => h("a", { href: `#/terms/${encodeURIComponent(lemma)}`, lang: "grc" }, lemma);
  const head = [h("h2", {}, "핵심어"),
    h("p", { class: "notes" }, "표제어가 나오는 줄과 번역을 나란히 보아 번역어가 흔들리는 곳을 찾습니다."),
    h("form", { class: "jump", onsubmit: (event) => { event.preventDefault(); location.hash = `#/terms/${encodeURIComponent(input.value.trim())}`; } },
      input, h("button", { type: "submit" }, "찾기")),
    h("p", { class: "links" }, KEYWORDS.map(link))];
  if (!query) return head;

  const indexes = await Promise.all([...new Set(works.map((w) => w.lang))].map(concordance));
  let lemma, entry;
  for (const index of indexes) {
    lemma = Object.keys(index ?? {}).find((key) => fold(key) === fold(query));
    if (lemma) { entry = index[lemma]; break; }
  }
  if (!entry) return [...head, h("p", {}, "이 표제어는 본문에 없습니다.")];

  const bySlug = new Map();
  for (const slug of new Set(entry.rows.map(([slug]) => slug))) {
    const { work, rows } = await allRows(slug);
    bySlug.set(slug, { work, rows: new Map(rows.map((r) => [r.ref, r])) });
  }
  return [...head,
    h("h3", { lang: "grc" }, lemma),
    h("p", { class: "lead" }, `${entry.total}곳${entry.total > entry.rows.length ? ` (앞의 ${entry.rows.length}곳)` : ""}. 형태 분석에 따른 것이라 틀릴 수 있습니다.`),
    h("table", { class: "list" }, h("tbody", {}, entry.rows.map(([slug, ref]) => {
      const { work, rows } = bySlug.get(slug);
      const row = rows.get(ref);
      return h("tr", {},
        h("td", {}, h("a", { href: rowLink(slug, ref) }, refLabel(ref))),
        h("td", { class: "original", lang: work.lang }, row?.text ?? ""),
        h("td", {}, row?.rev?.body ?? "—"));
    })))];
}
