// Translation logic without React or the DOM, so the tests can run it in Node.
//
//   const { t, tServer, raw } = createTranslator(dict, serverDict, lang);
//
// English text is the key: a missing translation shows the English. Server messages may carry
// values: keys like 'Client "{name}" created' in serverDict match by pattern and keep the value.

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** Replace {name} placeholders with values. */
export const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m)) : s);

export function createTranslator(dict = {}, serverDict = {}, lang = 'en') {
  /** The translated text with its placeholders still in it. */
  const raw = (str) => (has(dict, str) ? dict[str] : str);

  const t = (str, vars) => fill(raw(str), vars);

  let patterns = null;
  function compilePatterns() {
    patterns = [];
    for (const [key, value] of Object.entries(serverDict)) {
      if (!/\{\w+\}/.test(key)) continue;
      const names = [];
      const src = key
        .replace(/[.*+?^$()|[\]\\]/g, '\\$&')
        .replace(/\\?\{(\w+)\\?\}/g, (_m, k) => { names.push(k); return '(.+?)'; });
      patterns.push({ re: new RegExp(`^${src}$`, 's'), names, value });
    }
  }

  /** Translate a message produced by the server (error, warning, audit log entry). */
  const tServer = (msg) => {
    const m = String(msg ?? '');
    if (lang === 'en' || !m) return m;
    if (has(dict, m)) return dict[m];
    if (!patterns) compilePatterns();
    for (const p of patterns) {
      const hit = p.re.exec(m);
      if (hit) {
        const vars = {};
        p.names.forEach((n, i) => { vars[n] = hit[i + 1]; });
        return fill(p.value, vars);
      }
    }
    return m;
  };

  return { t, tServer, raw };
}
