// Collects every sentence the app says, cut into the units the voice pack records.
// Run: node tools/voices/collect.js  ->  tools/voices/catalog.json
// It drives the app in a headless browser for girl/boy, male/female pet and every animal,
// sweeps all topic generators at every level, and walks the main screens and care scenes.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(__dirname, 'catalog.json');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html';
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); r.end(d) }) }).listen(8766);

const COLLECT = () => { document.addEventListener('DOMContentLoaded', () => { window.__col = []; window.say = p => { window.__col.push(p) } }) };

// everything the engine can say, straight from the generators (no clicking needed)
const SWEEP = (N) => {
  const out = []; const add = p => p && out.push(p);
  const he = t => t ? [[t, 'he']] : null;
  const ans = s => { const a = s.a; if (s.type === 'frac') return fracW(a.n, a.d); if (s.type === 'mixed') return mixedW(a.w, a.n, a.d); if (s.type === 'divrem') return `${a.q}, שארית ${a.r}`;
    if (s.type === 'choice') { const o = s.opts.find(o => o.v === a); return o ? (o.s || sp(o.d)) : '' } if (s.type === 'order') return a.join(a.every(x => x.length === 1) ? '' : ' '); if (s.type === 'tap') { const t = s.tokens.find(t => t.ok); return t ? sp(t.t) : '' } return String(a) };
  const all = TOPICS.concat(EN_TOPICS).concat(['care-feed', 'care-bath', 'care-walk', 'care-play', 'care-sleep'].map(id => TOPIC[id]));
  for (const T of all) for (let l = 0; l < 3; l++) for (let i = 0; i < N; i++) {
    let it; try { it = T.gen(l) } catch (e) { continue }
    if (it.story) add([[it.storyLang === 'en' ? it.story : sp(it.story), it.storyLang || 'he']]);
    it.steps.forEach(s => {
      add(s.parts || he(s.q.s));
      (s.hints || []).forEach(h => add(h.parts || he(h.s || sp(h.d))));
      if (s.ok) add(s.ok.parts || he(s.ok.s));
      const en_ = s.type === 'order' || (s.type === 'choice' && /class="en/.test((s.opts.find(o => o.v === s.a) || {}).d || ''));
      add(en_ ? [['התשובה היא', 'he'], [ans(s), 'en']] : he(`התשובה היא ${ans(s)}.`));
    });
    if (it.end) add(it.end.parts || he(it.end.s));
  }
  for (let i = 0; i < 80; i++) { add(he(praise())); add(he(praiseHelp())) }
  ['נכון!', 'יופי!', 'מצוין!', 'עלית שלב!', 'נסו שוב, לאט.', 'הנה התשובה. כתבו אותה ונמשיך.'].forEach(t => add(he(t)));
  // letters and words
  for (const l of ORDER) { const [w] = WORD[l]; add([[`${l}.`, 'en'], [`${l}, as in ${w}.`, 'en']]); add([[`${l.toUpperCase()}. ${l}. ${l}, as in ${w}.`, 'en']]); add([[l, 'en']]); add([[l.toUpperCase(), 'en']]); if (TIP[l]) add(he(tipSpoken(l))) }
  for (const [w] of WORDS) { add([[w, 'en']]); add([[[...w].join('. ') + '.', 'en']]) }
  for (const d of DIG) add([[d[0], 'en'], [d[2] + '.', 'en'], [d[0].split('').join('. ') + '.', 'en']]);
  for (const x of EN_BATH.concat(EN_WALK)) add([[x[0], 'en'], [x[0][0] + '.', 'en'], [x[0].split('').join('. ') + '.', 'en']]);
  for (let n = 0; n <= 20; n++) add([[NUMW[n], 'en'], [NUMW[n].split('').join('. ') + '.', 'en']]);
  add([[DAYS.join(', '), 'en']]); DAYS.forEach(d => add([[d, 'en']]));
  return out;
};

// screens and their spoken lines, by calling the render functions directly
const SCREENS = () => {
  const out = []; const real = window.say; window.say = p => out.push(p);
  try {
    renderKid(); renderVoice(); renderPetPick(); renderPetPick(true); renderName(S.pet.type);
    for (let i = 0; i < 25; i++) renderHome();
    renderHome('x'); document.getElementById('feed').click(); S.treats = 0; document.getElementById('feed').click();
    for (let i = 0; i < 12; i++) { S.treats = 5; document.getElementById('feed').click() }
    renderTimesMenu(); renderShvilim(); renderEnglish(); const e0 = S.earned; TRICKS.forEach(t => { S.earned = Math.max(0, t.at - 1); renderTricks(); out.push([[`${t.n}!`, 'he']]) }); S.earned = 999; renderTricks(); S.earned = e0;
    for (let n = 2; n <= 10; n++) { renderDemo(n); for (let i = 0; i < 10; i++) document.getElementById('hop').click() }
    for (let i = 0; i < 40; i++) renderBreak(() => {});
    renderEnd({ kind: 'times', arg: 3, treats: 1 }); renderEnd({ kind: 'times', arg: 3, treats: 6 });
    // care room: every need and every thank-you
    const saveCare = S.care; S.care = {}; METERS.forEach(m => { S.care = {}; METERS.forEach(x => S.care[x[0]] = { v: x[0] === m[0] ? 0 : 5, t: Date.now() }); renderCare() });
    S.care = {}; METERS.forEach(x => S.care[x[0]] = { v: 5, t: Date.now() }); renderCare(); CARE.forEach(c => renderCare(c.id)); S.care = saveCare;
    // voice preview, parent test sentence
    out.push([['שָׁלוֹם! כָּכָה נִשְׁמָע הַקּוֹל הַזֶּה.', 'he'], ['Hello! This is my voice.', 'en']]);
    out.push([[`שָׁלוֹם! 7 כָּפוּל 8 זֶה 56. ${K('הִרְוַחְתְּ', 'הִרְוַחְתָּ')} שְׁלוֹשָׁה חֲטִיפִים. ${K('בּוֹאִי', 'בּוֹא')} נִלְמַד יַחַד!`, 'he']], [['b, as in ball. d, as in dog.', 'en']]);
    out.push([['אֵיךְ נִקְרָא לֶחָבֵר הֶחָדָשׁ?', 'he']], [['אֵיךְ נִקְרָא לַחֲבֵרָה הַחֲדָשָׁה?', 'he']]);
  } finally { window.say = real }
  return out;
};

async function answerLoop(p, stopSel, maxSteps = 400) {
  for (let g = 0; g < maxSteps; g++) {
    if (await p.$(stopSel)) return true;
    if (await p.$('#did')) { await p.click('#did'); await p.waitForTimeout(600); continue }
    const nx = await p.$('#after:not([hidden]) #nx'); if (nx) { await nx.click(); await p.waitForTimeout(150); continue }
    if (await p.$('#serve:not([disabled])')) { const f = await p.evaluate(() => window.__feed); await p.click('#jf'); await p.click('#serve'); await p.click('#undo');
      for (let i = 0; i < f.needF; i++) await p.click('#jf'); for (let i = 0; i < f.needV; i++) await p.click('#jv'); await p.waitForTimeout(500); await p.click('#serve'); await p.waitForTimeout(300); continue }
    const st = await p.evaluate(() => { const pn = document.getElementById('panel'); const s = pn && !pn.hidden && document.getElementById('aq') && !pn.querySelector('.okmsg') ? window.__astep : (document.getElementById('msg') && window.__step);
      return s ? { type: s.type, a: s.a, sh: s._sh, opts: s.opts && s.opts.map(o => o.v), tokens: s.tokens && s.tokens.map(t => t.ok), scene: !!(pn && !pn.hidden) } : null });
    if (st) {
      const pad = st.scene ? '#spad' : '#pad';
      if (st.type === 'choice') { const w = st.opts.find(v => v !== st.a); if (w !== undefined && g % 2 === 0) { await p.click(`.copt[data-v="${w}"]`); await p.waitForTimeout(1500) } await p.click(`.copt[data-v="${st.a}"]`) }
      else if (st.type === 'tap') { for (let i = 0; i < st.tokens.length; i++) if (st.tokens[i]) await p.click(`.tok[data-i="${i}"]`) }
      else if (st.type === 'order') { const used = new Set(); for (const t of st.a) { const i = st.sh.findIndex((x, j) => x === t && !used.has(j)); used.add(i); await p.click(`.otok[data-i="${i}"]`) } }
      else { const fields = st.type === 'num' ? ['v'] : st.type === 'frac' ? ['n', 'd'] : st.type === 'mixed' ? ['w', 'n', 'd'] : ['q', 'r']; const val = k => st.type === 'num' ? st.a : st.a[k];
        if (g % 2 === 0) { for (const k of fields) { await p.click(`.fb[data-k="${k}"]`); for (const d of String(k === 'd' ? val(k) : val(k) + 1)) await p.click(`${pad} button[data-d="${d}"]`) } await p.click(`${pad} .go`); await p.waitForTimeout(300)
          if (g % 4 === 0) { for (const k of fields) { await p.click(`.fb[data-k="${k}"]`); for (const d of String(k === 'd' ? val(k) : val(k) + 2)) await p.click(`${pad} button[data-d="${d}"]`) } await p.click(`${pad} .go`); await p.waitForTimeout(300) } }
        for (const k of fields) { await p.click(`.fb[data-k="${k}"]`); for (const d of String(val(k))) await p.click(`${pad} button[data-d="${d}"]`) } await p.click(`${pad} .go`) }
      await p.waitForTimeout(1300); continue
    }
    if (await p.$('.sprite.inbath .dirt:not(.gone)') && await p.$('#panel[hidden]')) { await p.click('.sprite.inbath .dirt:not(.gone)'); await p.waitForTimeout(400); continue }
    const tw = await p.$('#towel:not([hidden])'); if (tw) { await tw.click(); continue }
    // times-table items (own screen)
    if (await p.$('#ans')) { const eq = await p.$$eval('.eq span', s => s.map(x => x.textContent)); const k = +eq[0], n = +eq[2];
      if (g % 3 === 0) { await p.click('#pad button[data-d="1"]'); await p.click('#pad .go'); await p.waitForTimeout(200); await p.click('#pad button[data-d="1"]'); await p.click('#pad .go'); await p.waitForTimeout(200);
        for (let r = 0; r < k; r++) { await p.click('.arow.next'); await p.waitForTimeout(60) } }
      for (const d of String(k * n)) await p.click(`#pad button[data-d="${d}"]`); await p.click('#pad .go'); await p.waitForTimeout(400); continue }
    // letters / words items
    if (await p.$('.lopt:not(.nope)')) { const o = await p.$$('.lopt:not(.nope)'); await o[0].click(); await p.waitForTimeout(1900); continue }
    if (await p.$('.tile:not(.used)')) { const t = await p.$$('.tile:not(.used)'); await t[g % t.length].click(); await p.waitForTimeout(120); continue }
    await p.waitForTimeout(250);
  }
  return false;
}

(async () => {
  const b = await chromium.launch(); const all = [];
  const combos = []; for (const kid of ['f', 'm']) for (const pg of ['m', 'f']) for (const type of ['dog', 'cat', 'rabbit', 'horse', 'parrot']) combos.push({ kid, pg, type });
  for (const c of combos) {
    const p = await b.newPage({ viewport: { width: 420, height: 900 } }); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(COLLECT);
    await p.addInitScript(c => { localStorage.setItem('pet-tutor-v1', JSON.stringify({ kid: c.kid, voice: { g: 'f' }, pet: { type: c.type, g: c.pg, name: 'שוקו' }, treats: 9, earned: 200 })) }, c);
    await p.goto('http://localhost:8766/', { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(300);
    all.push(...await p.evaluate(SWEEP, c.type === 'dog' ? 60 : 12));
    all.push(...await p.evaluate(SCREENS));
    // the slow walk through sessions and scenes: twice is enough (girl + male pet, boy + female pet)
    if (!process.argv.includes('--quick') && ((c.kid === 'f' && c.pg === 'm' && c.type === 'dog') || (c.kid === 'm' && c.pg === 'f' && c.type === 'cat'))) {
      // a times session, a letters session, and every care scene, with mistakes on purpose
      await p.evaluate(() => runSession('times', 7)); await answerLoop(p, '#again', 200);
      await p.evaluate(() => runSession('abc')); await answerLoop(p, '#again', 200);
      for (const id of ['walk', 'feed', 'bath', 'play', 'sleep']) for (const l of [0, 2]) {
        await p.evaluate(([id, l]) => { tstat('care-' + id).lvl = l; window.__astep = null; renderCare(); const r = SCENES[id](); if (r && r.catch) r.catch(() => {}) }, [id, l]);
        await answerLoop(p, '.cares', 300);
      }
    }
    all.push(...await p.evaluate(() => window.__col || []));
    if (errs.length) console.log('page errors', c, errs.slice(0, 3));
    await p.close(); process.stdout.write('.');
  }
  // turn sentences into units, inside the app so the cutting matches playback exactly
  const p = await b.newPage(); await p.goto('http://localhost:8766/', { waitUntil: 'domcontentloaded' });
  const cat = await p.evaluate(parts => {
    const he = new Map(), en = new Map();
    for (const ps of parts) for (const [t, l] of ps) { if (!t) continue; for (const sen of vpSentences(t, l)) for (const u of vpUnits(sen, l)) (l === 'en' ? en : he).set(u.k, u.t) }
    // every number clip and every name, with the one-letter Hebrew prefixes
    Object.entries(HE_NUM).forEach(([k, t]) => he.set('N:' + k, t));
    const names = [...new Set(Object.values(PETS).flatMap(p => p.names).concat(NAMES_F, NAMES_M))];
    for (const n of names) for (const pre of ['', 'ל', 'ו', 'ב', 'מ', 'ש', 'ה', 'כ']) he.set('P:' + pre + n, pre + n);
    for (let n = 0; n <= 20; n++) en.set('EN:' + n, EN_NUM(n));
    const vars = PEOPLE.map(p => p[0]).concat(ELDERS.map(p => p[0]), MEALF, DRINKS, SWEETS, PLACES.flat(), DAYS, FOODS.map(f => f[0]));
    vars.forEach(v => en.set('EP:' + v, v));
    for (const k of [...he.keys()]) if (k.startsWith('P:') && !names.some(n => k.endsWith(n))) he.delete(k); // a custom pet name is never recorded
    return { he: [...he].map(([k, t]) => ({ k, t })), en: [...en].map(([k, t]) => ({ k, t })) };
  }, all);
  if (process.argv.includes('--quick') && fs.existsSync(OUT)) { // keep what the full walk found, drop what is no longer said
    const old = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    for (const l of ['he', 'en']) { const have = new Set(cat[l].map(x => x.k)); for (const x of old[l]) if (!have.has(x.k) && !/[A-Za-z]{2,}[a-z]{3,}[A-Z]?[a-z]+[A-Z]/.test(x.t) && !/^התשובה היא .*[A-Za-z]/.test(x.t)) cat[l].push(x) } }
  const chars = l => cat[l].reduce((s, x) => s + x.t.length, 0);
  fs.writeFileSync(OUT, JSON.stringify(cat, null, 1));
  console.log(`\nHebrew units: ${cat.he.length} (${chars('he')} chars), English units: ${cat.en.length} (${chars('en')} chars) -> ${OUT}`);
  await b.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1) });
