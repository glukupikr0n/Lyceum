// 검토 현황: 작품별 진행률과 검토를 기다리는 줄.
import { db, listWorks, progress, reviewQueue } from "./data.js";
import { h, refLabel, rowLink } from "./dom.js";
import { statusOf, when, who } from "./state.js";

const percent = (n, total) => (total ? Math.floor((n / total) * 100) : 0);

export async function reviewView() {
  const [works, stats, queue] = await Promise.all([listWorks(), progress(), db ? reviewQueue() : []]);
  const by = new Map(stats.map((s) => [s.slug, s]));
  const title = new Map(works.map((w) => [w.slug, w.title_ko]));
  const bar = (label, n, total) => h("div", { class: "progress" },
    h("span", {}, `${label} ${n}/${total} (${percent(n, total)}%)`), h("progress", { max: total || 1, value: n }));
  return [h("h1", {}, "검토 현황"),
    h("ul", { class: "recent" }, works.map((w) => {
      const s = by.get(w.slug) ?? { total: 0, translated: 0, edited: 0, reviewed: 0 };
      return h("li", {}, h("a", { href: `#/w/${encodeURIComponent(w.slug)}` }, w.title_ko),
        bar("번역", s.translated, s.total), bar("사람이 수정", s.edited, s.total), bar("검토 완료", s.reviewed, s.total));
    })),
    h("h2", {}, "검토를 기다리는 수정"),
    queue.length === 0 ? h("p", {}, "없습니다.") : h("ul", { class: "recent" }, queue.map((r) => h("li", {},
      h("a", { href: rowLink(r.work_slug, r.ref) }, `${title.get(r.work_slug) ?? r.work_slug} ${refLabel(r.ref)}`),
      h("p", { class: "body" }, r.rev.body),
      h("div", { class: "meta" }, h("span", { class: statusOf(r.rev)[1] }, statusOf(r.rev)[0]), h("span", {}, who(r.rev)),
        h("time", {}, when(r.rev.created_at))))))];
}
