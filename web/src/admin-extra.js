// 관리 화면의 두 부분: 새 작품 요청, 복원한 기록을 계정에 잇기.
import { addWorkRequest, deleteWorkRequest, linkRestored, listWorkRequests, restoredAuthors } from "./data.js";
import { h } from "./dom.js";
import { explain } from "./messages.js";
import { state, when } from "./state.js";

const STATUS = { pending: "대기", done: "완료", failed: "실패" };

// Scaife·Perseus 주소, GitHub의 XML 주소, URN 어느 것을 붙여 넣어도 URN을 뽑는다.
export function parseSource(text) {
  const file = /(tlg\w+|phi\w+|stoa\w+)\.\w+\.[\w-]+(?=\.xml)/.exec(text)?.[0];
  const urn = /urn:cts:(?:greekLit|latinLit):[\w-]+\.[\w-]+\.[\w-]+/.exec(text)?.[0]
    ?? (file && `urn:cts:${file.startsWith("phi") ? "latinLit" : "greekLit"}:${file}`);
  if (!urn) return null;
  const latin = urn.includes(":latinLit:");
  const first1k = /First1KGreek|1st1K|\.opp-/i.test(text);
  return {
    urn,
    lang: latin ? "lat" : "grc",
    repo: first1k ? "OpenGreekAndLatin/First1KGreek" : latin ? "PerseusDL/canonical-latinLit" : "PerseusDL/canonical-greekLit",
  };
}

const run = async (action) => {
  try {
    await action();
    await state.render();
  } catch (error) {
    alert(error.message.includes("violates check") ? "입력한 값의 모양이 올바르지 않습니다. slug는 영문 소문자·숫자·하이픈입니다." : explain(error));
  }
};

export async function workRequests() {
  const rows = await listWorkRequests();
  const field = (name, label, extra = {}) => h("label", {}, label, h("input", { name, required: true, maxlength: 100, ...extra }));
  const found = h("p", { class: "notes", role: "status" }, "주소를 넣으면 저장소와 URN을 알아냅니다.");
  const source = h("input", { name: "source", required: true, placeholder: "예: urn:cts:greekLit:tlg0059.tlg003.perseus-grc2 또는 Scaife 주소" });
  source.addEventListener("input", () => {
    const parsed = parseSource(source.value);
    found.textContent = parsed ? `${parsed.repo} · ${parsed.urn}` : "URN을 찾지 못했습니다.";
  });
  const form = h("form", {
    class: "add",
    onsubmit: (event) => {
      event.preventDefault();
      const parsed = parseSource(source.value);
      if (!parsed) return alert("URN을 찾지 못했습니다.");
      const v = (name) => form.elements[name].value.trim();
      run(() => addWorkRequest({
        p_slug: v("slug"), p_repo: parsed.repo, p_urn: parsed.urn, p_lang: parsed.lang, p_author: v("author"),
        p_author_ko: v("author_ko"), p_title: v("title"), p_title_ko: v("title_ko"), p_meter: form.elements.meter.checked,
      }));
    },
  },
  h("label", {}, "원문 주소 또는 URN (Perseus, First1KGreek)", source), found,
  field("slug", "slug (주소에 쓸 영문 이름)", { pattern: "[a-z0-9][a-z0-9-]*", placeholder: "crito" }),
  field("title_ko", "한국어 제목"), field("author_ko", "저자 (한국어)"), field("title", "원어 제목"), field("author", "저자 (원어)"),
  h("label", { class: "check" }, h("input", { type: "checkbox", name: "meter" }), "헥사메터 운율 분석"),
  h("button", { type: "submit" }, "추가 요청"));
  return h("section", {}, h("h2", {}, "작품 추가"),
    h("p", { class: "notes" }, "요청은 6시간마다 처리됩니다. 바로 하려면 GitHub Actions의 \"Add requested works\"를 실행하세요. AI 초벌은 따로 실행합니다."),
    form,
    h("ul", { class: "recent" }, rows.map((r) => h("li", {},
      h("div", { class: "meta" }, h("strong", {}, `${r.author_ko} ${r.title_ko}`), h("span", { class: "badge" }, STATUS[r.status]),
        h("time", {}, when(r.created_at)), h("button", { type: "button", onclick: () => run(() => deleteWorkRequest(r.id)) }, "지우기")),
      h("p", { class: "notes" }, `${r.urn}${r.message ? ` — ${r.message}` : ""}`)))));
}

export async function restoredLinks(members) {
  const restored = await restoredAuthors();
  if (restored.length === 0) return null;
  return h("section", {}, h("h2", {}, "이전 기록 연결"),
    h("p", { class: "notes" }, "백업에서 되살린 글입니다. 이메일로 본인임을 확인한 계정에만 연결하세요."),
    h("ul", { class: "recent" }, restored.map((r) => {
      const pick = h("select", { "aria-label": `${r.name}의 새 계정` }, h("option", { value: "" }, "계정 선택"),
        members.map((m) => h("option", { value: m.id }, `${m.display_name} ${m.email ?? ""}`)));
      return h("li", {}, h("strong", {}, r.name), ` ${r.items}건 `, pick,
        h("button", { type: "button", onclick: () => {
          if (pick.value && confirm("이 계정에 연결할까요? 되돌릴 수 없습니다.")) run(() => linkRestored(r.old_id, pick.value));
        } }, "연결"));
    })));
}
