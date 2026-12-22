// 밝게/어둡게 전환. "자동"은 기기 설정을 따른다. 선택은 이 브라우저에만 저장한다.
const NEXT = { auto: "light", light: "dark", dark: "auto" };
const LABEL = { auto: "화면: 자동", light: "화면: 밝게", dark: "화면: 어둡게" };

export function setupTheme(button) {
  let theme = localStorage.getItem("lyceum.theme");
  if (!(theme in NEXT)) theme = "auto";
  const apply = () => {
    document.documentElement.dataset.theme = theme;
    button.textContent = LABEL[theme];
  };
  button.addEventListener("click", () => {
    theme = NEXT[theme];
    localStorage.setItem("lyceum.theme", theme);
    apply();
  });
  apply();
}
