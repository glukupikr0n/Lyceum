// 문단 단위 보기: 번역문을 절(17a …)이나 장 단위의 문단으로 이어 보여 준다. 고치는 화면이 아니다.
import { allRows } from "./data.js";
import { h, rowLink } from "./dom.js";
import { orderedSections } from "./sections.js";
import { speakerName } from "./speakers.js";

export async function flowView(slug) {
  const { work, rows } = await allRows(slug);
  const groups = [];
  for (const row of rows) {
    // Bekker 번호는 5행마다 바뀌므로 문단은 쪽·단(1094a)으로 묶는다.
    const place = row.ref.split("#")[0].replace(/^(\d+[ab])\d+$/, "$1");
    if (groups.at(-1)?.place !== place) groups.push({ place, rows: [] });
    groups.at(-1).rows.push(row);
  }
  const done = rows.filter((r) => r.rev).length;
  const sections = await orderedSections(slug, rows);
  // 그 문단에서 시작하는 목차 제목
  const titles = (g) => sections.filter((s) => g.rows.some((r) => r.ref === s.ref)).map((s) => h("h3", {}, s.title));
  const article = h("div", { class: "flow" }, groups.map((g) => {
    const translated = g.rows.some((r) => r.rev);
    return h("section", {}, titles(g),
      h("h2", {}, h("a", { href: rowLink(slug, g.rows[0].ref) }, g.place)),
      h("p", { class: "original", lang: work.lang }, g.rows.map((r) => (r.speaker ? `${r.speaker} ${r.text}` : r.text)).join(" ")),
      // 번역이 빠진 줄이 있으면 …로 표시해 이어진 글로 오해하지 않게 한다.
      translated ? h("p", {}, g.rows.map((r) => `${r.speaker ? `${speakerName(slug, r.speaker)}: ` : ""}${r.rev?.body ?? "…"}`).join(" ")) : h("p", { class: "missing" }, "(아직 번역이 없습니다)"));
  }));
  const toggle = h("button", { type: "button", "aria-pressed": "false" }, "원문 함께");
  toggle.addEventListener("click", () => toggle.setAttribute("aria-pressed", String(article.classList.toggle("show-src"))));
  return [
    h("div", { class: "toolbar no-print" }, h("a", { href: `#/w/${encodeURIComponent(slug)}` }, "← 줄(행) 단위"), toggle),
    h("h1", {}, work.title_ko),
    h("p", { class: "lead" }, `${work.author_ko} · 번역 ${done}/${rows.length}줄 · AI 초벌과 검토 전 번역이 섞여 있을 수 있습니다.`),
    article,
  ];
}
