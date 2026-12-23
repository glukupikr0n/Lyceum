// 상단 드롭다운(details.dropdown): 바깥을 누르거나, Esc를 누르거나, 항목을 고르면 닫는다.
export function setupMenus() {
  const close = (except) => {
    for (const menu of document.querySelectorAll("details.dropdown[open]")) {
      if (menu !== except) menu.open = false;
    }
  };
  document.addEventListener("click", (event) => {
    const menu = event.target.closest("details.dropdown");
    const picked = menu && event.target.closest("a, button");
    close(picked ? null : menu);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const open = document.querySelector("details.dropdown[open]");
    if (!open) return;
    open.open = false;
    open.querySelector("summary").focus();
  });
}
