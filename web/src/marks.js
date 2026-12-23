// 읽던 자리(이 브라우저)와 책갈피(계정. DB가 없으면 이 브라우저). 둘 다 본인만 본다.
import { db, listMarks, listWorks, setMark } from "./data.js";
import { h, rowLink } from "./dom.js";
import { explain } from "./messages.js";
import { state } from "./state.js";

const PLACE = "lyceum.place";

// 작품 화면(.rows[data-slug])을 내려 읽으면 맨 위에 보이는 줄을 기억한다.
let timer = 0;
window.addEventListener("scroll", () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const list = document.querySelector(".rows[data-slug]");
    if (!list || window.scrollY === 0) return;
    const row = [...list.querySelectorAll("article[data-ref]")].find((a) => a.getBoundingClientRect().bottom > 40);
    if (row) localStorage.setItem(PLACE, JSON.stringify({ slug: list.dataset.slug, ref: row.dataset.ref }));
  }, 300);
}, { passive: true });

export function resumeLink(works) {
  try {
    const { slug, ref } = JSON.parse(localStorage.getItem(PLACE));
    const work = works.find((w) => w.slug === slug);
    return work && typeof ref === "string" && h("p", { class: "resume" }, h("a", { href: rowLink(slug, ref) }, `이어 읽기: ${work.title_ko} ${ref}`));
  } catch {
    return null; // 저장한 것이 없거나 깨진 값
  }
}

export const canMark = () => !db || Boolean(state.user);

// marks: 지금 책갈피 목록 (listMarks). 줄마다의 ☆ 단추.
export function starButton(slug, p, marks) {
  if (!canMark()) return null;
  let on = marks.some((m) => m.slug === slug && m.ref === p.ref);
  const button = h("button", { type: "button", class: "talk" });
  const paint = () => {
    button.textContent = on ? "★" : "☆";
    button.classList.toggle("has", on);
    button.setAttribute("aria-label", on ? "책갈피 빼기" : "책갈피 넣기");
    button.setAttribute("aria-pressed", String(on));
  };
  button.addEventListener("click", async () => {
    try {
      await setMark({ slug, ref: p.ref, id: p.id }, !on, "");
      on = !on;
      paint();
    } catch (error) {
      alert(explain(error, "책갈피를 저장하지 못했습니다"));
    }
  });
  paint();
  return button;
}

export async function marksView() {
  if (!canMark()) return [h("h1", {}, "책갈피"), h("p", {}, "로그인하면 책갈피를 쓸 수 있습니다.")];
  const [marks, works] = await Promise.all([listMarks(), listWorks()]);
  const title = new Map(works.map((w) => [w.slug, w.title_ko]));
  const act = async (action) => {
    try {
      await action();
    } catch (error) {
      alert(explain(error));
    }
  };
  return [h("h1", {}, "책갈피"),
    h("p", { class: "lead" }, db ? "책갈피와 메모는 본인만 볼 수 있습니다." : "읽기 전용 미리보기입니다. 책갈피는 이 브라우저에만 저장됩니다."),
    marks.length === 0 ? h("p", {}, "아직 없습니다. 본문 줄의 ☆를 누르세요.") : h("ul", { class: "recent" }, marks.map((m) => {
      const memo = h("input", { maxlength: 500, placeholder: "메모", "aria-label": `${m.ref} 메모` });
      memo.value = m.memo;
      const saved = h("small", { role: "status" });
      return h("li", {},
        h("a", { href: rowLink(m.slug, m.ref) }, `${title.get(m.slug) ?? m.slug} ${m.ref}`),
        h("form", {
          class: "inline",
          onsubmit: (event) => { event.preventDefault(); act(async () => { await setMark(m, true, memo.value); saved.textContent = "저장했습니다."; }); },
        }, memo, h("button", { type: "submit" }, "메모 저장"),
        h("button", { type: "button", onclick: () => act(async () => { await setMark(m, false, ""); await state.render(); }) }, "빼기"), saved));
    }))];
}
