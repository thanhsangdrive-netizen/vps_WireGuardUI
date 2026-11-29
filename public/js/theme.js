// Apply the saved theme before first paint (classic script: CSP forbids inline scripts).
try {
  var t = localStorage.getItem('wgui-theme');
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
} catch (e) { /* storage unavailable */ }
