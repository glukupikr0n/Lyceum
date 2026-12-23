// 내 기여: 내가 고친 줄이 지금 어떤 상태인지.
import { listWorks, myLines } from "./data.js";
import { h, refLabel, rowLink } from "./dom.js";
import { state, when } from "./state.js";

const GROUPS = { waiting: "검토 대기", changed: "남이 다시 고침", done: "검토 완료" };

export async function mineView() {
  if (!state.user) return [h("h1", {}, "내 기여"), h("p", {}, "로그인하면 볼 수 있습니다.")];
  const [lines, works] = await Promise.all([myLines(), listWorks()]);
  const title = new Map(works.map((w) => [w.slug, w.title_ko]));
  return [h("h1", {}, "내 기여"),
    h("p", { class: "lead" }, `고친 줄 ${lines.length}개 (최근 500개까지)`),
    ...Object.entries(GROUPS).map(([key, name]) => {
      const items = lines.filter((l) => l.state === key);
      return h("section", {}, h("h2", {}, `${name} (${items.length})`),
        h("ul", { class: "recent" }, items.map((l) => h("li", {},
          h("a", { href: rowLink(l.work_slug, l.ref) }, `${title.get(l.work_slug) ?? l.work_slug} ${refLabel(l.ref)}`),
          h("p", { class: "body" }, l.body ?? "(지금은 번역이 없습니다)"),
          h("div", { class: "meta" }, h("time", {}, when(l.at)))))));
    })];
}
