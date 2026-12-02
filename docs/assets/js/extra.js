// Redirect logo click to GitHub
document.addEventListener("DOMContentLoaded", function() {
  var logo = document.querySelector(".md-header__button.md-logo");
  if (logo) {
    logo.setAttribute("href", "https://github.com/caramelworks/framework");
  }
});
