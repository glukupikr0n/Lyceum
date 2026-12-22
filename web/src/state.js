// 화면들이 함께 쓰는 상태. 권한 판단에는 쓰지 않는다(권한은 DB가 검사한다).
export const state = {
  user: null,     // 로그인한 사용자
  admin: false,   // 관리자 버튼을 보일지
  dirty: 0,       // 열려 있는 편집 창 수. 0보다 크면 화면을 다시 그리지 않는다.
  render: () => {}, // main.js가 채운다
};

export const when = (iso) => (iso ? new Date(iso).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" }) : "");
export const who = (rev) => (rev.is_ai ? "AI 초벌" : rev.author?.display_name ?? "이름 없음");
