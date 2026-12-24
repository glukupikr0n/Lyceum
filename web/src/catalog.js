// 작품 목록에 관리자가 고친 제목·저자 이름·순서·태그를 입힌다. DB를 모르는 순수한 함수.
// info: work_info 행(slug, title_ko, tags, position), authors: author_info 행(author, name_ko, position).
const LAST = Number.MAX_SAFE_INTEGER; // 순서를 정하지 않은 것은 뒤에

export function arrange(works, info = [], authors = []) {
  const bySlug = new Map(info.map((r) => [r.slug, r]));
  const byAuthor = new Map(authors.map((r) => [r.author, r]));
  return works.map((w) => {
    const mine = bySlug.get(w.slug);
    const author = byAuthor.get(w.author);
    return { ...w,
      title_ko: mine?.title_ko || w.title_ko,
      author_ko: author?.name_ko || w.author_ko,
      title_source: w.title_ko,
      author_source: w.author_ko,
      tags: mine?.tags ?? [],
      work_position: mine?.position ?? LAST,
      author_position: author?.position ?? LAST };
  }).sort((a, b) => a.author_position - b.author_position || a.author_ko.localeCompare(b.author_ko, "ko")
    || a.work_position - b.work_position); // 나머지는 원래 차례(안정 정렬)
}

// 태그마다 작품 수. 많이 쓴 것부터.
export function tagCounts(works) {
  const counts = new Map();
  for (const tag of works.flatMap((w) => w.tags ?? [])) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].sort(([a, m], [b, n]) => n - m || a.localeCompare(b, "ko"));
}

export const parseTags = (text) => [...new Set(text.split(",").map((t) => t.trim()).filter(Boolean))];
