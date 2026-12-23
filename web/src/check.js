// 용어 점검: 표기집의 "피할 표기"가 남아 있는 줄을 모아 보여 준다. 자동으로 바꾸지 않는다.
import { allRows, listGlossary, listWorks } from "./data.js";
import { h, refLabel, rowLink } from "./dom.js";

export const variants = (term) => (term.avoid ?? "").split(",").map((v) => v.trim()).filter((v) => v && v !== term.korean);

// 바른 표기를 먼저 지워, "아킬"을 피하라고 했을 때 "아킬레우스"가 걸리지 않게 한다.
export const misused = (body, term) => variants(term).filter((v) => body.split(term.korean).join(" ").includes(v));

// 작품이 늘어도 느려지지 않도록 한 번에 한 작품만 읽는다.
export async function checkView() {
  const [terms, works] = await Promise.all([listGlossary(), listWorks()]);
  const results = h("div", {});
  const pick = h("select", { "aria-label": "점검할 작품" }, works.map((w) => h("option", { value: w.slug }, w.title_ko)));

  async function run() {
    const work = works.find((w) => w.slug === pick.value);
    if (!work) return;
    const wanted = terms.filter((t) => t.lang === work.lang && variants(t).length > 0);
    const found = [];
    for (const row of wanted.length > 0 ? (await allRows(work.slug)).rows : []) {
      for (const term of wanted) {
        const bad = row.rev ? misused(row.rev.body, term) : [];
        if (bad.length > 0) found.push({ row, term, bad });
      }
    }
    results.replaceChildren(
      h("p", { class: "lead" }, wanted.length === 0 ? "점검하려면 표기집 항목에 피할 표기를 적으세요." : `피할 표기가 들어 있는 줄 ${found.length}곳`),
      h("ul", { class: "recent" }, found.map((f) => h("li", {},
        h("a", { href: rowLink(work.slug, f.row.ref) }, `${work.title_ko} ${refLabel(f.row.ref)}`),
        h("p", { class: "body" }, f.row.rev.body),
        h("p", { class: "notes" }, `${f.bad.join(", ")} → ${f.term.korean} (${f.term.term})`)))));
  }

  const show = () => run().catch((error) => results.replaceChildren(h("p", { class: "error" }, `오류: ${error.message}`)));
  pick.addEventListener("change", show);
  await show();
  return [h("p", {}, h("a", { href: "#/glossary" }, "← 표기집")), h("h1", {}, "용어 점검"),
    h("p", {}, "자동으로 바꾸지 않습니다. 줄을 열어 문맥을 보고 고치세요. ", pick), results];
}
