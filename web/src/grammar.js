// 형태 분석의 문법 용어에서 문법서의 해당 절로 가는 링크.
// 그리스어: Smyth, A Greek Grammar. 라틴어: Allen & Greenough, New Latin Grammar. (Perseus에서 열린다)
// 절 번호는 두 문법서의 디지털본(alpheios-project/grammar-smyth, PerseusDL/canonical-pdlrefwk)에서 확인했다.
import { h } from "./dom.js";

const BOOKS = { grc: ["Smyth", "1999.04.0007"], lat: ["A&G", "1999.04.0001"] };
// [영어 용어, 한국어 이름, 그리스어 절, 라틴어 절]
const TOPICS = [
  ["nominative", "주격", 938, 339], ["genitive", "속격", 1289, 341], ["dative", "여격", 1450, 360],
  ["accusative", "대격", 1551, 386], ["vocative", "호격", 1283, 340], ["ablative", "탈격", null, 398],
  ["locative", "처격", null, 421], ["indicative", "직설법", 1770, 437], ["subjunctive", "접속법", 1795, 438],
  ["optative", "희구법", 1814, null], ["imperative", "명령법", 1835, 448], ["infinitive", "부정사", 1966, 451],
  ["participle", "분사", 2039, 488], ["gerund", "동명사", null, 501], ["gerundive", "동형용사", null, 503],
  ["supine", "목적분사", null, 508], ["present", "현재", 1875, 465], ["imperfect", "미완료", 1889, 465],
  ["future", "미래", 1910, 465], ["aorist", "아오리스트", 1923, null], ["perfect", "완료", 1945, 465],
  ["pluperfect", "과거완료", 1952, 465], ["middle", "중간태", 1713, null], ["passive", "수동태", 1735, null],
];

export function grammarLinks(lang, parse) {
  const words = new Set(String(parse).split(/[\s/]+/));
  const [book, id] = BOOKS[lang] ?? BOOKS.lat;
  const links = TOPICS
    .map(([word, label, grc, lat]) => [word, label, lang === "grc" ? grc : lat])
    .filter(([word, , section]) => section && words.has(word))
    .map(([, label, section]) => h("a", {
      href: `https://www.perseus.tufts.edu/hopper/text?doc=Perseus:text:${id}:smythp=${section}`,
      target: "_blank", rel: "noopener noreferrer",
    }, `${label} (${book} §${section})`));
  return links.length > 0 && h("p", { class: "links" }, "문법서: ", links);
}
