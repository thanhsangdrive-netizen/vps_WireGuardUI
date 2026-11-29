// Apply the saved theme before first paint (classic script: the CSP forbids inline scripts).
(function () {
  var t = 'system';
  try { t = localStorage.getItem('wgui-theme') || 'system'; } catch (e) { /* storage unavailable */ }
  var dark = t === 'dark' || (t !== 'light' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
})();
