// 원문에 적힌 화자 표시(ΣΩ., Χορός 등)를 우리말 이름으로 바꾼다. 같은 약자도 작품마다 다른 사람일 수 있다.
import table from "./speakers.json";

export const speakerName = (slug, mark) => table.works[slug]?.[mark] ?? table.names[mark] ?? mark;
