// 작품 정리(관리자): 한국어 제목·저자 이름, 저자와 작품의 순서, 태그. 주소: #/catalog
// 고친 것은 DB(work_info, author_info)에 저장하므로 원문을 다시 올려도 남는다.
import { parseTags } from "./catalog.js";
import { db, listWorks, saveAuthorName, saveWorkMeta, setAuthorOrder, setWorkOrder } from "./data.js";
import { h } from "./dom.js";
import { explain } from "./messages.js";
import { state } from "./state.js";

export async function catalogView() {
  const head = [h("h1", {}, "작품 정리")];
  if (db && !state.admin) return [...head, h("p", {}, "관리자만 볼 수 있습니다.")];
  const works = await listWorks();
  const authors = [...Map.groupBy(works, (w) => w.author)].map(([author, items]) => ({ author, items }));
  const status = h("p", { class: "lead", role: "status" }, db ? "바꾸면 바로 저장합니다. 태그는 쉼표로 나눠 적습니다." : "읽기 전용 미리보기라 저장되지 않습니다.");
  const save = async (action, done) => {
    if (!db) return;
    try {
      await action();
      status.textContent = done;
    } catch (error) {
      status.textContent = `저장하지 못했습니다: ${explain(error)}`;
    }
  };

  // 위·아래 버튼: 배열과 화면을 함께 바꾸고 새 차례를 저장한다.
  const movers = (list, item, box, element, order, name) => {
    const move = (step) => {
      const from = list.indexOf(item);
      const to = from + step;
      if (to < 0 || to >= list.length) return;
      [list[from], list[to]] = [list[to], list[from]];
      box.insertBefore(element, step < 0 ? element.previousElementSibling : element.nextElementSibling.nextElementSibling);
      element.querySelector(step < 0 ? ".up" : ".down").focus();
      save(order, `${name}의 순서를 저장했습니다.`);
    };
    return h("span", { class: "movers" },
      h("button", { type: "button", class: "up", "aria-label": `${name} 위로`, onclick: () => move(-1) }, "▲"),
      h("button", { type: "button", class: "down", "aria-label": `${name} 아래로`, onclick: () => move(1) }, "▼"));
  };

  const list = h("div", {});
  for (const entry of authors) {
    const shelf = h("ul", { class: "shelf" });
    for (const work of entry.items) {
      const title = h("input", { value: work.title_ko, required: true, maxlength: 100, "aria-label": `${work.title} 한국어 제목` });
      const tags = h("input", { value: work.tags.join(", "), placeholder: "태그 (예: 윤리학, 대화편)", maxlength: 300, "aria-label": `${work.title_ko} 태그` });
      const row = h("li", {});
      row.append(
        movers(entry.items, work, shelf, row, () => setWorkOrder(entry.items.map((w) => w.slug)), work.title_ko),
        h("form", { class: "catalog-form", onsubmit: (event) => {
          event.preventDefault();
          // 저장소의 제목 그대로면 비워 둔다. 저장소에서 고치면 따라간다.
          const value = title.value.trim();
          save(() => saveWorkMeta(work.slug, value === work.title_source ? "" : value, parseTags(tags.value)), `${value}: 저장했습니다.`);
        } }, title, tags, h("button", { type: "submit" }, "저장")),
        h("small", { lang: work.lang }, work.title));
      shelf.append(row);
    }
    const first = entry.items[0];
    const name = h("input", { value: first.author_ko, required: true, maxlength: 60, "aria-label": `${entry.author} 한국어 이름` });
    const details = h("details", { class: "author" });
    details.append(
      h("summary", {}, h("strong", {}, first.author_ko), " ", h("i", { lang: first.lang }, entry.author), h("small", {}, `${entry.items.length}편`)),
      h("form", { class: "catalog-form", onsubmit: (event) => {
        event.preventDefault();
        const value = name.value.trim();
        save(() => saveAuthorName(entry.author, value === first.author_source ? "" : value), `${value}: 저장했습니다.`);
      } }, h("label", {}, "저자 이름 ", name), h("button", { type: "submit" }, "저장")),
      shelf);
    const box = h("div", { class: "catalog-author" });
    box.append(movers(authors, entry, list, box, () => setAuthorOrder(authors.map((a) => a.author)), first.author_ko), details);
    list.append(box);
  }
  return [...head, status, list];
}
