import { db, PAGE_SIZE, ensureProfile, history, isAdmin, listBlocked, listWorks, loadWork, recent, rollbackUser, save, unblock } from "./data.js";
import { diffWords } from "./diff.js";

const app = document.querySelector("#app");
let user = null;
let admin = false;
let dirty = 0; // 열려 있는 편집 창 수

// DB와 원문 내용은 항상 textContent로 넣는다 (innerHTML 사용 금지).
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (value !== false && value != null) el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const when = (iso) => (iso ? new Date(iso).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" }) : "");
const who = (rev) => (rev.is_ai ? "AI 초벌" : rev.author?.display_name ?? "이름 없음");

const MESSAGES = {
  login_required: "로그인이 필요합니다.",
  blocked: "이 계정은 수정이 제한되어 있습니다.",
  conflict: "그 사이에 다른 사람이 고쳤습니다. 입력한 글을 복사해 두고 새로고침한 뒤 다시 수정하세요.",
  empty: "번역문이 비어 있습니다.",
  too_long: "글이 너무 깁니다.",
  google_required: "Google 계정으로 로그인해야 수정할 수 있습니다.",
  admin_required: "관리자만 할 수 있습니다.",
  cannot_rollback_admin: "관리자 계정은 롤백할 수 없습니다.",
  rate_limited: "짧은 시간에 너무 많이 저장했습니다. 잠시 뒤 다시 시도하세요.",
};

async function login() {
  const { error } = await db.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: location.origin + location.pathname },
  });
  if (error) alert(`로그인 실패: ${error.message}`);
}

function renderAuth() {
  const box = document.querySelector("#auth");
  if (!db) return box.replaceChildren();
  if (!user) return box.replaceChildren(h("button", { onclick: login }, "Google로 로그인"));
  const name = user.user_metadata.full_name ?? user.user_metadata.name ?? user.email;
  box.replaceChildren(h("span", {}, name), h("button", { onclick: () => db.auth.signOut() }, "로그아웃"));
}

// 미리보기로 건수를 확인받은 뒤 차단 + 롤백한다.
async function rollback(author) {
  try {
    const plan = await rollbackUser(author.id, true);
    const ok = confirm(`${author.display_name} (${author.id})\n이 사용자를 차단하고 수정을 되돌립니다.\n\n` +
      `이전 판으로 복원: ${plan.restored}건\n미번역으로 비움: ${plan.cleared}건\n` +
      `남이 덧고쳐 그대로 두는 단락: ${plan.review.length}건\n\n계속할까요?`);
    if (!ok) return;
    const done = await rollbackUser(author.id, false);
    const list = done.review.map((r) => `${r.work} ${r.ref}`).join("\n");
    alert(`롤백했습니다. 복원 ${done.restored}건, 비움 ${done.cleared}건.` + (list ? `\n\n직접 확인할 단락:\n${list}` : ""));
    await render();
  } catch (error) {
    alert(MESSAGES[error.message] ?? `롤백 실패: ${error.message}`);
  }
}

function rollbackButton(rev) {
  return admin && !rev.is_ai && rev.author && rev.author.id !== user?.id
    && h("button", { class: "danger", onclick: () => rollback(rev.author) }, "차단 + 전체 롤백");
}

async function adminView() {
  if (!admin) return [h("p", {}, "관리자만 볼 수 있습니다.")];
  const blocked = await listBlocked();
  return [h("h1", {}, "차단한 사용자"),
    h("p", { class: "lead" }, "차단을 풀어도 되돌린 번역은 그대로입니다. 필요하면 단락의 이력에서 복원하세요."),
    blocked.length === 0 && h("p", {}, "차단한 사용자가 없습니다."),
    h("ul", { class: "recent" }, blocked.map((b) => h("li", {}, `${b.display_name} `, h("small", {}, b.id), " ",
      h("button", { onclick: async () => {
        try { await unblock(b.id); await render(); } catch (error) { alert(MESSAGES[error.message] ?? error.message); }
      } }, "차단 해제"))))];
}

async function worksView() {
  const works = await listWorks();
  const group = (lang, label) => {
    const items = works.filter((w) => w.lang === lang);
    return items.length > 0 && h("section", {}, h("h2", {}, label), h("ul", { class: "works" }, items.map((w) =>
      h("li", {}, h("a", { href: `#/w/${encodeURIComponent(w.slug)}` },
        h("strong", {}, w.title_ko), h("span", {}, `${w.author_ko} · `), h("i", { lang: w.lang }, w.title))))));
  };
  return [h("h1", {}, "원전을 함께 옮깁니다"),
    h("p", { class: "lead" }, "AI가 만든 초벌 번역을 누구나 읽고, 로그인하면 고칠 수 있습니다. 모든 수정은 이름과 함께 남습니다."),
    group("grc", "Ἑλληνικά — 그리스어"), group("lat", "Latina — 라틴어")];
}

function translationView(passage, refresh) {
  const box = h("div", { class: "translation" });

  function show() {
    const rev = passage.rev;
    box.replaceChildren(
      rev ? h("p", { class: "body" }, rev.body) : h("p", { class: "empty" }, "아직 번역이 없습니다."),
      rev?.notes ? h("p", { class: "notes" }, rev.notes) : "",
      h("div", { class: "meta" },
        rev && h("span", { class: rev.is_ai ? "badge ai" : "badge" }, who(rev)),
        rev?.created_at && h("time", {}, when(rev.created_at)),
        db && h("button", { onclick: () => (user ? edit() : login()) }, rev ? "수정" : "번역하기"),
        db && h("button", { onclick: showHistory }, "이력")),
    );
  }

  function edit(initial = passage.rev, comment = "") {
    const body = h("textarea", { rows: 8, required: true, "aria-label": "번역문" });
    const notes = h("textarea", { rows: 3, "aria-label": "주석" });
    const reason = h("input", { maxlength: 500, placeholder: "무엇을 왜 고쳤는지 (선택)", "aria-label": "수정 이유" });
    body.value = initial?.body ?? "";
    notes.value = initial?.notes ?? "";
    reason.value = comment;
    const submit = h("button", { type: "submit" }, "저장");
    let open = true;
    const close = () => { if (open) { open = false; dirty--; } };
    dirty++;
    box.replaceChildren(h("form", {
      onsubmit: async (event) => {
        event.preventDefault();
        submit.disabled = true;
        try {
          await save(passage.id, passage.current_revision_id, { body: body.value, notes: notes.value, comment: reason.value });
          close();
          await refresh();
        } catch (error) {
          alert(MESSAGES[error.message] ?? `저장 실패: ${error.message}`);
          submit.disabled = false;
        }
      },
    },
      h("label", {}, "번역", body), h("label", {}, "주석", notes), reason,
      h("div", { class: "meta" }, submit, h("button", { type: "button", onclick: () => { close(); show(); } }, "취소"))));
  }

  async function showHistory() {
    try {
      const revisions = await history(passage.id);
      box.replaceChildren(
        h("button", { onclick: show }, "← 현재 번역"),
        h("ol", { class: "history" }, revisions.map((rev, i) => {
          const older = revisions[i + 1];
          return h("li", {},
            h("div", { class: "meta" }, h("span", { class: rev.is_ai ? "badge ai" : "badge" }, who(rev)), h("time", {}, when(rev.created_at))),
            rev.comment && h("p", { class: "comment" }, rev.comment),
            h("p", { class: "body" }, older
              ? diffWords(older.body, rev.body).map((p) => h(p.type === "add" ? "ins" : p.type === "del" ? "del" : "span", {}, p.text))
              : rev.body),
            older && older.notes !== rev.notes && h("p", { class: "notes" }, `주석: ${rev.notes || "(삭제)"}`),
            user && rev.id !== passage.current_revision_id && h("button", { onclick: () => edit(rev, `${when(rev.created_at)} ${who(rev)} 판으로 되돌림`) }, "이 판으로 되돌리기"),
            rollbackButton(rev));
        })));
    } catch (error) {
      alert(`이력을 불러오지 못했습니다: ${error.message}`);
    }
  }

  show();
  return box;
}

async function workView(slug, page) {
  const { work, passages, total } = await loadWork(slug, page);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (n, label) => (n >= 1 && n <= pages ? h("a", { href: `#/w/${encodeURIComponent(slug)}/${n}` }, label) : h("span"));
  const pager = () => h("div", { class: "pager" }, link(page - 1, "← 앞"), h("span", {}, `${page} / ${pages}`), link(page + 1, "뒤 →"));
  return [
    h("h1", {}, work.title_ko),
    h("p", { class: "lead" }, `${work.author_ko} · `, h("i", { lang: work.lang }, `${work.author}, ${work.title}`), " · ",
      /^https?:\/\//.test(work.source_url) ? h("a", { href: work.source_url, rel: "noopener", target: "_blank" }, "원본") : "",
      ` · ${work.license}`),
    pager(),
    passages.map((p) => h("article", { id: `p${p.seq}` },
      h("span", { class: "ref" }, p.ref),
      h("p", { class: "original", lang: work.lang }, p.text),
      translationView(p, render))),
    pager(),
  ];
}

async function recentView() {
  if (!db) return [h("p", {}, "DB가 연결되어야 수정 기록을 볼 수 있습니다.")];
  const rows = await recent();
  return [h("h1", {}, "최근 수정"), rows.length === 0 && h("p", {}, "아직 수정이 없습니다."),
    h("ul", { class: "recent" }, rows.map((r) => {
      const { work, ref, seq } = r.passage;
      return h("li", {},
        h("a", { href: `#/w/${encodeURIComponent(work.slug)}/${Math.ceil(seq / PAGE_SIZE)}` }, `${work.title_ko} ${ref}`),
        h("div", { class: "meta" }, h("span", { class: "badge" }, who(r)), h("time", {}, when(r.created_at))),
        r.comment && h("p", { class: "comment" }, r.comment),
        rollbackButton(r));
    }))];
}

let ticket = 0;
async function render() {
  const mine = ++ticket;
  const [, route, slug, page] = location.hash.split("/");
  try {
    const view = route === "w" && slug ? await workView(decodeURIComponent(slug), Math.max(1, Number(page) || 1))
      : route === "recent" ? await recentView() : route === "admin" ? await adminView() : await worksView();
    if (mine !== ticket) return; // 늦게 도착한 이전 화면은 버린다
    dirty = 0;
    app.replaceChildren(...view.flat().filter(Boolean));
  } catch (error) {
    if (mine === ticket) app.replaceChildren(h("p", { class: "error" }, `오류: ${error.message}`));
  }
}

if (!db) {
  const banner = document.querySelector("#banner");
  banner.hidden = false;
  banner.textContent = "읽기 전용 미리보기입니다. Supabase를 연결하면 로그인과 수정이 켜집니다.";
}
window.addEventListener("hashchange", () => { window.scrollTo(0, 0); render(); });
window.addEventListener("beforeunload", (event) => { if (dirty > 0) event.preventDefault(); });

if (db) {
  db.auth.onAuthStateChange((_event, session) => {
    const next = session?.user ?? null;
    const changed = next?.id !== user?.id;
    user = next;
    renderAuth();
    if (changed) {
      admin = false;
      document.querySelector("#admin-link").hidden = true;
    }
    // 콜백 안에서 바로 호출하면 supabase-js가 교착될 수 있어 미룬다.
    if (changed && user) setTimeout(async () => {
      try {
        await ensureProfile();
        admin = await isAdmin(); // 화면 표시용. 권한은 DB가 다시 검사한다.
        document.querySelector("#admin-link").hidden = !admin;
        if (admin && dirty === 0) render();
      } catch (error) {
        console.warn(error.message);
      }
    });
    // 토큰 갱신 때는 다시 그리지 않는다. 편집 중인 글이 사라지지 않게 한다.
    if (changed && dirty === 0) render();
  });
}
renderAuth();
render();
