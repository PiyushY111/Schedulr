/* eslint-disable */
(function () {
  try {
    var storedTheme = localStorage.getItem('theme');
    var isDark =
      storedTheme === 'dark' ||
      (!storedTheme && window.matchMedia('(prefers-color-scheme: dark)').matches) ||
      (storedTheme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  } catch (_e) {
    // localStorage may fail
  }
})();
