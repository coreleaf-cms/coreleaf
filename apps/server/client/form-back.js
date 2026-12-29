// The core's page for a public form it refused (ADR 0040): its link goes
// back in the browser's history, which keeps what the visitor wrote; without
// a page to go back to, it follows its address, the form's page.
const link = document.querySelector("[data-cms-back]");
if (link !== null && window.history.length > 1) {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    window.history.back();
  });
}
