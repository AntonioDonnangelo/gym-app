import { all, put, remove, getSetting, setSetting, today } from '../db.js';
import { getAiConfig, suggestLoad, trainingFeedback, parseWorkout, suggestWorkout } from '../ai.js';
import { defineJob, startJob, watchJob, clearJob } from '../jobs.js';
import { lineChart } from '../chart.js';
import { weightAvg } from './body.js';
import { sumMacros } from '../nutrition.js';
import { MUSCLES, MUSCLE_LABEL, musclesOf, muscleLoad } from '../muscles.js';
import { loadMapHtml, focusHtml } from '../bodymap.js';
import {
  EXERCISES, EQUIPMENT, CARDIO, FEEL, FEEL_LABEL, exKey, kg, validSets, strengthStats, setsText,
  parseTime, fmtTime, usesPace, pace, speed, fmtPace, cardioText, historyOf, sessionLine, sessionVolume,
  fromAi, parseWorkoutLocal, itemText, norm, matchKnown,
} from '../training.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = v => (Math.round((v || 0) * 10) / 10).toLocaleString('it-IT');
const num = v => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : 0; };
const shift = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('sv-SE'); };
const fmtDay = d => {
  if (d === today()) return 'Oggi';
  if (d === shift(today(), -1)) return 'Ieri';
  return new Date(d + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
};
const aiErr = e => e.message;

const newStrength = (name = '', equipment = '') => ({ kind: 'strength', name, equipment, note: '', sets: [{ reps: 0, weight: 0, rpe: 0 }] });
const newCardio = () => ({ kind: 'cardio', name: 'Corsa', distance: 0, seconds: 0, hr: 0, note: '' });
const emptyDraft = () => ({ date: today(), title: '', duration: 0, rpe: 0, feel: 0, sleep: 0, notes: '', items: [] });

let ui = { tab: 'sessione', ex: null, metric: null, range: '90', showAll: false, flash: null, mPeriod: '7', mMetric: 'sets', sFocus: 'auto', sDur: '60' };
let draft = null; // sessione in compilazione (salvata anche nelle impostazioni, così non si perde chiudendo l'app)
let saveTimer = null;
const persistDraft = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => setSetting('workoutDraft', draft), 400); };

const STRENGTH_METRICS = [
  { key: 'e1rm', label: '1RM stimato', unit: 'kg', get: s => s.e1rm },
  { key: 'top', label: 'Carico max', unit: 'kg', get: s => s.top },
  { key: 'volume', label: 'Volume', unit: 'kg', get: s => s.volume },
  { key: 'reps', label: 'Ripetizioni', unit: 'rip.', get: s => s.reps },
];
const CARDIO_METRICS = [
  { key: 'pace', label: 'Passo', unit: 'min/km', get: it => pace(it), fmt: fmtPace },
  { key: 'speed', label: 'Velocità', unit: 'km/h', get: it => speed(it) },
  { key: 'distance', label: 'Distanza', unit: 'km', get: it => it.distance },
  { key: 'time', label: 'Durata', unit: 'min', get: it => it.seconds / 60 },
];
const RANGES = [['30', '1M'], ['90', '3M'], ['180', '6M'], ['365', '1A'], ['0', 'Tutto']];

// Copia gli esercizi di una sessione passata nella sessione in corso (carichi e ripetizioni dell'ultima volta)
async function repeatInto(w) {
  if (draft.id) draft = emptyDraft(); // se stavo modificando una sessione salvata, ne inizio una nuova
  if (!draft.title && w.title) draft.title = w.title;
  for (const it of w.items || []) {
    const copy = it.kind === 'cardio'
      ? { ...it, note: '' }
      : { kind: 'strength', name: it.name, equipment: it.equipment || '', note: '', sets: validSets(it).map(x => ({ reps: x.reps, weight: x.weight || 0, rpe: 0 })) };
    if (copy.kind !== 'cardio' && !copy.sets.length) copy.sets.push({ reps: 0, weight: 0, rpe: 0 });
    const empty = draft.items.findIndex(x => exKey(x) === exKey(copy) && (x.kind === 'cardio' ? !x.distance && !x.seconds : !validSets(x).length));
    if (empty >= 0) draft.items[empty] = copy;
    else if (!draft.items.some(x => exKey(x) === exKey(copy))) draft.items.push(copy);
  }
  await setSetting('workoutDraft', draft);
  ui.tab = 'sessione';
  ui.flash = { text: `Copiato "${w.title || fmtDay(w.date)}": aggiorna carichi e ripetizioni di oggi, poi salva.` };
}

// Contesto per il coach AI: allenamenti recenti + corpo + alimentazione
async function coachContext(workouts, { session = null } = {}) {
  const [profile, body, meals] = await Promise.all([getSetting('profile', {}), all('bodyEntries'), all('meals')]);
  const lines = ['OBIETTIVO: ricomposizione corporea.'];
  const p = [];
  if (profile.sex) p.push(profile.sex === 'F' ? 'donna' : 'uomo');
  if (profile.birthYear) p.push(`${new Date().getFullYear() - profile.birthYear} anni`);
  if (profile.height) p.push(`${profile.height} cm`);
  if (p.length) lines.push(`PROFILO: ${p.join(', ')}`);

  const a7 = weightAvg(body, 7, 0), a28 = weightAvg(body, 7, 21);
  const lastBf = body.filter(b => b.bodyFat).at(-1);
  const waist = body.filter(b => b.waist && b.date >= shift(today(), -35));
  const b = [];
  if (a7) b.push(`peso medio ultimi 7 gg ${n1(a7)} kg`);
  if (a7 && a28) b.push(`3 settimane prima ${n1(a28)} kg`);
  if (lastBf) b.push(`grasso ${n1(lastBf.bodyFat)}% (${lastBf.date})`);
  if (waist.length > 1) b.push(`vita da ${n1(waist[0].waist)} a ${n1(waist.at(-1).waist)} cm in ${waist.length} misure`);
  lines.push(`CORPO: ${b.join('; ') || 'nessun dato'}`);

  const days = Array.from({ length: 7 }, (_, i) => shift(today(), -i - 1));
  const logged = days.map(d => sumMacros(meals.filter(m => m.date === d))).filter(x => x.kcal > 0);
  if (logged.length) {
    const avg = k => Math.round(logged.reduce((s, x) => s + x[k], 0) / logged.length);
    lines.push(`ALIMENTAZIONE (media di ${logged.length} giorni registrati su 7): ${avg('kcal')} kcal${profile.kcalTarget ? ` (obiettivo ${profile.kcalTarget})` : ''}, proteine ${avg('protein_g')} g${profile.proteinTarget ? ` (obiettivo ${profile.proteinTarget})` : ''}`);
  } else lines.push('ALIMENTAZIONE: non registrata negli ultimi 7 giorni');

  const from = shift(today(), -28);
  const recent = workouts.filter(w => w.date >= from && w.id !== session?.id).slice(-16);
  if (session) {
    lines.push(`\nSESSIONE DA VALUTARE:\n${sessionLine(session)}`);
    const prev = (session.items || []).filter(i => i.kind !== 'cardio').map(i => {
      const h = historyOf(workouts, exKey(i), session.id).filter(x => x.date <= session.date).slice(0, 3);
      return h.length ? `  - ${i.name}: ${h.map(x => `${x.date} ${setsText(x.item)}`).join(' | ')}` : '';
    }).filter(Boolean);
    if (prev.length) lines.push(`PRECEDENTI DEGLI STESSI ESERCIZI:\n${prev.join('\n')}`);
  } else {
    lines.push(`\nALLENAMENTI ULTIME 4 SETTIMANE (${recent.length} sessioni):\n${recent.map(sessionLine).join('\n') || 'nessuno'}`);
  }
  return lines.join('\n').slice(0, 9000);
}

function loadContext(it, hist) {
  const lines = [`ESERCIZIO: ${it.name}${it.equipment ? ` (attrezzo: ${it.equipment})` : ''}`, 'Ultime sessioni (dalla più recente):'];
  for (const h of hist.slice(0, 6)) {
    lines.push(`- ${h.date}: ${setsText(h.item)}${h.item.note ? ` [nota: ${h.item.note}]` : ''}${h.w.feel ? ` [sensazioni ${FEEL_LABEL[h.w.feel - 1].toLowerCase()}]` : ''}`);
  }
  const cur = validSets(it);
  if (cur.length) lines.push(`Serie già fatte OGGI: ${setsText(it)}`);
  return lines.join('\n');
}

// Ragionamento del coach: testo dei "pensieri" del modello (riassunto), con **grassetto** come titoletti.
const thoughtText = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
const thoughtsHtml = t => t ? `<details class="thoughts"><summary>🧠 Come ci ha ragionato</summary><div class="thinking">${thoughtText(t)}</div></details>` : '';
// Mostra in "out" il lavoro AI in corso: i pensieri del modello se ci sono, altrimenti un messaggio d'attesa.
function showThinking(out, label, waitText, th) {
  out.hidden = false;
  if (!th) { out.className = 'ai-out small muted'; out.textContent = waitText; return; }
  let box = out.querySelector('.thinking.live');
  if (!box) {
    out.className = 'ai-out small';
    out.innerHTML = `<div class="muted">🧠 ${esc(label)}</div><div class="thinking live"></div>`;
    box = out.querySelector('.thinking');
  }
  box.innerHTML = thoughtText(th);
  box.scrollTop = box.scrollHeight;
}

// Lavori AI del coach: proseguono anche se cambi scheda o blocchi lo schermo (vedi jobs.js) e salvano da soli il risultato.
const JOB_COACH = 'coach', JOB_SUGGEST = 'workout-suggest', JOB_SFB = 'session-feedback';
defineJob(JOB_COACH, async (_, progress) => {
  const workouts = await all('workouts');
  const f = { ...(await trainingFeedback(await coachContext(workouts), 'generale', progress)), at: today() };
  await setSetting('trainingFeedback', f);
  return f;
});
defineJob(JOB_SFB, async ({ id }, progress) => {
  const workouts = await all('workouts');
  const w = workouts.find(x => x.id === id);
  if (!w) throw new Error('Sessione non trovata');
  const f = { ...(await trainingFeedback(await coachContext(workouts, { session: w }), 'sessione', progress)), at: today() };
  await put('workouts', { ...w, aiFeedback: f });
  return f;
});
defineJob(JOB_SUGGEST, async ({ request }, progress) => {
  const [workouts, override] = await Promise.all([all('workouts'), getSetting('exerciseMuscles', {})]);
  const plan = await suggestWorkout(await suggestContext(workouts, override || {}), request, progress);
  await setSetting('workoutSuggestion', { at: today(), request, plan });
  return plan;
});

const feedbackHtml = f => `
  ${f.summary ? `<p style="margin-top:0">${esc(f.summary)}</p>` : ''}
  ${[['👍 Punti di forza', f.good], ['🔧 Da migliorare', f.improve], ['➡️ Prossimi passi', f.next]].filter(([, l]) => l?.length)
    .map(([t, l]) => `<div class="fb"><strong>${t}</strong><ul>${l.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}`;

const DECISION = { aumenta: ['⬆️ Aumenta', 'up'], mantieni: ['➡️ Mantieni', 'same'], riduci: ['⬇️ Riduci', 'down'] };

export default {
  title: 'Allenamento',
  async render(el) {
    const [workouts, ai, override] = await Promise.all([all('workouts'), getAiConfig(), getSetting('exerciseMuscles', {})]);
    if (!draft) draft = (await getSetting('workoutDraft')) || emptyDraft();
    if (!draft.id && !draft.items.length && draft.date < today()) draft.date = today();

    el.innerHTML = `
      <div class="seg tabs" id="tabs">${[['sessione', 'Sessione'], ['storico', 'Storico'], ['progressi', 'Progressi'], ['ai', '✨ AI']]
        .map(([k, l]) => `<button type="button" data-tab="${k}" class="${ui.tab === k ? 'active' : ''}">${l}</button>`).join('')}</div>
      <div id="pane"></div>
      <datalist id="dl-ex">${[...new Set([...workouts.flatMap(w => (w.items || []).filter(i => i.kind !== 'cardio').map(i => i.name)), ...EXERCISES])]
        .map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      <datalist id="dl-eq">${[...new Set([...workouts.flatMap(w => (w.items || []).map(i => i.equipment).filter(Boolean)), ...EQUIPMENT])]
        .map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      <datalist id="dl-title">${[...new Set(workouts.map(w => w.title).filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;

    el.querySelector('#tabs').addEventListener('click', e => {
      const t = e.target.closest('[data-tab]')?.dataset.tab;
      if (t && t !== ui.tab) { ui.tab = t; this.render(el); }
    });
    const pane = el.querySelector('#pane');
    const ctx = { el, pane, workouts, ai, override: override || {}, rerender: () => this.render(el) };
    if (ui.tab === 'storico') return renderHistory(ctx);
    if (ui.tab === 'progressi') return renderProgress(ctx);
    if (ui.tab === 'ai') return renderAi(ctx);
    return renderSession(ctx);
  },
};

// ---------------- Sessione (inserimento / modifica) ----------------
function renderSession({ pane, workouts, ai, override, rerender }) {
  const d = draft;
  pane.innerHTML = `
    <form class="card" id="f-w" autocomplete="off" novalidate>
      <h2>${d.id ? `Modifica sessione · ${esc(fmtDay(d.date))}` : 'Nuova sessione'}</h2>
      <div class="grid2">
        <div><label>Data</label><input type="date" name="date" value="${d.date}" max="${today()}" required></div>
        <div><label>Nome (opz.)</label><input name="title" list="dl-title" value="${esc(d.title)}" placeholder="es. Push, Gambe"></div>
      </div>
      <div class="quick">
        <label for="q-text">Scrivi cosa hai fatto</label>
        <textarea id="q-text" maxlength="1500" rows="3" placeholder="es. lat machine 3x12 29kg&#10;panca piana bilanciere 4x8 60kg, ultima a cedimento&#10;corsa 5 km 27:30"></textarea>
        <div class="row tight mt6"><button type="button" class="primary" id="q-go">${ai.apiKey ? '✨ Aggiungi con AI' : 'Aggiungi'}</button></div>
        <div class="msg" id="m-q"></div>
      </div>
      <div id="items"></div>
      <div class="row">
        <button type="button" id="add-ex">+ Esercizio</button>
        <button type="button" id="add-cardio">+ Cardio</button>
      </div>
      ${ai.apiKey ? '' : '<p class="small muted">Per i suggerimenti AI sui carichi aggiungi una chiave gratuita nelle <a href="#/impostazioni">Impostazioni</a>.</p>'}

      <h3>Qualità dell'allenamento</h3>
      <label>Sensazioni</label>
      <div class="feel" id="feel">${FEEL.map((f, i) => `<button type="button" data-feel="${i + 1}" class="${d.feel === i + 1 ? 'active' : ''}" title="${FEEL_LABEL[i]}" aria-label="${FEEL_LABEL[i]}">${f}</button>`).join('')}</div>
      <div class="grid3">
        <div><label>Fatica (RPE)</label><select name="rpe"><option value="0">—</option>${Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}" ${d.rpe === i + 1 ? 'selected' : ''}>${i + 1}${i === 9 ? ' max' : ''}</option>`).join('')}</select></div>
        <div><label>Durata (min)</label><input name="duration" type="number" min="0" step="any" inputmode="numeric" value="${d.duration || ''}"></div>
        <div><label>Sonno (ore)</label><input name="sleep" type="number" min="0" max="16" step="any" inputmode="decimal" value="${d.sleep || ''}"></div>
      </div>
      <label>Note</label>
      <textarea name="notes" maxlength="1000" placeholder="es. poca energia, dolore alla spalla, ottimo pump…">${esc(d.notes)}</textarea>
      <div class="row">
        <button class="primary" id="w-save">Salva sessione</button>
        <button type="button" id="w-reset">${d.id ? 'Annulla modifica' : 'Svuota'}</button>
      </div>
      <div class="msg" id="m-w"></div>
    </form>
    ${recentHtml(workouts)}`;

  const $ = s => pane.querySelector(s);
  const form = $('#f-w');
  const say = (t, ok = true) => { const m = $('#m-w'); m.textContent = t; m.className = 'msg ' + (ok ? 'ok' : 'err'); };
  if (ui.flash) { $('#m-q').textContent = ui.flash.text; $('#m-q').className = 'msg ok'; ui.flash = null; }
  $('#d-recent')?.addEventListener('click', async e => {
    const id = e.target.closest('[data-repeat]')?.dataset.repeat;
    const w = id && workouts.find(x => x.id === id);
    if (!w) return;
    await repeatInto(w);
    rerender();
  });
  const prevOf = it => (it.kind === 'cardio' || !it.name.trim() ? [] : historyOf(workouts, exKey(it), d.id));

  const prevHtml = it => {
    const h = prevOf(it);
    if (it.kind === 'cardio' || !it.name.trim()) return '';
    if (!h.length) return '<span class="muted">Prima volta per questo esercizio con questo attrezzo.</span>';
    const last = h[0];
    return `<span>Ultima volta (${esc(fmtDay(last.date))}): <strong>${esc(setsText(last.item))}</strong></span>
      <span class="row tight"><button type="button" data-act="copy">Copia serie</button>
      <button type="button" data-act="ai" ${ai.apiKey ? '' : 'disabled'}>✨ Aumento il carico?</button></span>`;
  };

  const strengthHtml = (it, i) => `
    <div class="ex" data-i="${i}">
      <div class="inline"><input data-f="name" list="dl-ex" value="${esc(it.name)}" placeholder="Esercizio" aria-label="Esercizio">
        <button type="button" data-act="rm" aria-label="Rimuovi esercizio">✕</button></div>
      <div class="inline mt6"><input data-f="equipment" list="dl-eq" value="${esc(it.equipment)}" placeholder="Attrezzo o macchinario (es. Bilanciere, Leg press 45°)" aria-label="Attrezzo o macchinario">
        <button type="button" data-act="muscles" title="Muscoli coinvolti" aria-label="Muscoli coinvolti">💪</button></div>
      <div class="focus-box" hidden></div>
      <div class="prev small">${prevHtml(it)}</div>
      <div class="ai-out" hidden></div>
      <div class="sets">
        <div class="set-h small muted"><span>#</span><span>Rip.</span><span>Kg</span><span>RPE</span><span></span></div>
        ${it.sets.map((s, j) => `<div class="set" data-s="${j}"><span class="muted">${j + 1}</span>
          <input data-sf="reps" type="number" min="0" step="1" inputmode="numeric" value="${s.reps || ''}" aria-label="Ripetizioni serie ${j + 1}">
          <input data-sf="weight" type="number" min="0" step="any" inputmode="decimal" value="${s.weight || ''}" placeholder="0" aria-label="Kg serie ${j + 1}">
          <input data-sf="rpe" type="number" min="1" max="10" step="any" inputmode="decimal" value="${s.rpe || ''}" placeholder="—" aria-label="RPE serie ${j + 1}">
          <button type="button" data-act="rm-set" aria-label="Rimuovi serie">✕</button></div>`).join('')}
      </div>
      <div class="row tight mt6"><button type="button" data-act="add-set">+ Serie</button>
        <input data-f="note" value="${esc(it.note)}" placeholder="Nota (opz.)" aria-label="Nota esercizio"></div>
    </div>`;

  const cardioHtml = (it, i) => `
    <div class="ex cardio" data-i="${i}">
      <div class="inline"><select data-f="name" aria-label="Attività">${CARDIO.map(c => `<option ${c === it.name ? 'selected' : ''}>${c}</option>`).join('')}</select>
        <button type="button" data-act="rm" aria-label="Rimuovi attività">✕</button></div>
      <div class="grid3">
        <div><label>Distanza (km)</label><input data-f="distance" type="number" min="0" step="any" inputmode="decimal" value="${it.distance || ''}"></div>
        <div><label>Tempo (mm:ss)</label><input data-f="time" inputmode="numeric" value="${fmtTime(it.seconds)}" placeholder="es. 27:30"></div>
        <div><label>FC media</label><input data-f="hr" type="number" min="0" step="any" inputmode="numeric" value="${it.hr || ''}" placeholder="opz."></div>
      </div>
      <div class="small muted pace mt6">${it.distance && it.seconds ? esc(cardioText(it)) : ''}</div>
      <input data-f="note" value="${esc(it.note)}" placeholder="Nota (es. ripetute 6×400 m, salita 5%)" aria-label="Nota attività" class="mt6">
    </div>`;

  const drawItems = () => {
    $('#items').innerHTML = d.items.map((it, i) => (it.kind === 'cardio' ? cardioHtml : strengthHtml)(it, i)).join('')
      || '<p class="muted small">Aggiungi gli esercizi man mano che li fai: la bozza resta salvata anche se chiudi l\'app.</p>';
  };
  drawItems();

  const itemOf = t => { const b = t.closest('.ex'); return b ? [d.items[Number(b.dataset.i)], b] : [null, null]; };

  $('#items').addEventListener('input', e => {
    const [it, box] = itemOf(e.target);
    if (!it) return;
    const sf = e.target.dataset.sf, f = e.target.dataset.f;
    if (sf) it.sets[Number(e.target.closest('.set').dataset.s)][sf] = num(e.target.value);
    else if (f === 'time') it.seconds = parseTime(e.target.value);
    else if (f === 'distance' || f === 'hr') it[f] = num(e.target.value);
    else if (f) it[f] = e.target.value;
    if (it.kind === 'cardio') box.querySelector('.pace').textContent = it.distance && it.seconds ? cardioText(it) : '';
    persistDraft();
  });
  $('#items').addEventListener('change', e => {
    const [it, box] = itemOf(e.target);
    if (!it) return;
    const f = e.target.dataset.f;
    if (it.kind !== 'cardio' && (f === 'name' || f === 'equipment')) {
      box.querySelector('.prev').innerHTML = prevHtml(it);
      box.querySelector('.ai-out').hidden = true;
      const fb = box.querySelector('.focus-box');
      if (!fb.hidden && it.name.trim()) fb.innerHTML = focusHtml(it.name, override);
    }
    if (it.kind === 'cardio' && f === 'name') { it.name = e.target.value; box.querySelector('.pace').textContent = it.distance && it.seconds ? cardioText(it) : ''; }
    if (f === 'time' && it.seconds) e.target.value = fmtTime(it.seconds);
    persistDraft();
  });
  $('#items').addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const [it, box] = itemOf(b);
    const i = d.items.indexOf(it);
    const act = b.dataset.act;
    if (act === 'rm') {
      if (it.kind === 'cardio' || !validSets(it).length || confirm(`Rimuovere ${it.name || 'l\'esercizio'}?`)) d.items.splice(i, 1);
    } else if (act === 'rm-set') {
      it.sets.splice(Number(b.closest('.set').dataset.s), 1);
      if (!it.sets.length) it.sets.push({ reps: 0, weight: 0, rpe: 0 });
    } else if (act === 'add-set') {
      const last = it.sets.at(-1) || {};
      it.sets.push({ reps: last.reps || 0, weight: last.weight || 0, rpe: 0 });
    } else if (act === 'copy') {
      const last = prevOf(it)[0];
      if (last) it.sets = validSets(last.item).map(s => ({ reps: s.reps, weight: s.weight || 0, rpe: 0 }));
    } else if (act === 'ai') {
      const out = box.querySelector('.ai-out');
      b.disabled = true; b.textContent = 'Ci penso…';
      out.hidden = false; out.className = 'ai-out small muted'; out.textContent = 'Analizzo le ultime sessioni…';
      try {
        const r = await suggestLoad(loadContext(it, prevOf(it)));
        const [label, cls] = DECISION[r.decision];
        out.className = `ai-out ${cls}`;
        out.innerHTML = `<div><strong>${label}</strong>${r.weight ? ` · <strong>${kg(r.weight)} kg</strong>` : ''}${r.sets ? ` · ${r.sets} serie` : ''}${r.reps ? ` × ${esc(r.reps)} rip.` : ''}</div>
          <div class="small">${esc(r.reason)}</div>
          ${r.weight ? '<button type="button" data-act="apply" class="mt6">Usa questo carico</button>' : ''}`;
        out.dataset.weight = r.weight;
      } catch (err) {
        out.className = 'ai-out small err'; out.textContent = aiErr(err);
      } finally {
        b.disabled = false; b.textContent = '✨ Aumento il carico?';
      }
      return;
    } else if (act === 'muscles') {
      const fb = box.querySelector('.focus-box');
      fb.hidden = !fb.hidden;
      if (!fb.hidden) fb.innerHTML = it.name.trim() ? focusHtml(it.name, override) : '<p class="small muted" style="margin:0">Scrivi prima il nome dell\'esercizio.</p>';
      return;
    } else if (act === 'apply') {
      const w = num(box.querySelector('.ai-out').dataset.weight);
      const last = prevOf(it)[0];
      const base = validSets(it).length ? it.sets : last ? validSets(last.item) : it.sets;
      it.sets = base.map(s => ({ reps: s.reps || 0, weight: w, rpe: 0 }));
    } else return;
    persistDraft();
    drawItems();
  });

  // --- Inserimento da testo libero ---
  const known = [];
  for (const w of [...workouts].reverse()) for (const it of w.items || []) {
    if (it.kind !== 'cardio' && !known.some(k => exKey({ ...k, kind: 'strength' }) === exKey(it))) known.push({ name: it.name, equipment: it.equipment || '' });
  }
  const qsay = (t, ok = true) => { const m = $('#m-q'); m.textContent = t; m.className = 'msg ' + (ok ? 'ok' : 'err'); };
  const addParsed = list => {
    for (const it of list) {
      if (it.kind !== 'cardio' && !it.sets.length) it.sets.push({ reps: 0, weight: 0, rpe: 0 });
      // se l'esercizio è già nella sessione ma ancora vuoto, lo riempio invece di duplicarlo
      const empty = d.items.findIndex(x => exKey(x) === exKey(it) && (x.kind === 'cardio' ? !x.distance && !x.seconds : !validSets(x).length));
      if (empty >= 0) d.items[empty] = it; else d.items.push(it);
    }
    persistDraft(); drawItems();
  };
  $('#q-go').addEventListener('click', async () => {
    const text = $('#q-text').value.trim();
    if (!text) return qsay('Scrivi prima gli esercizi, es. "lat machine 3x12 29kg"', false);
    const b = $('#q-go');
    let list = [], note = '';
    if (ai.apiKey) {
      b.disabled = true; b.textContent = 'Interpreto…'; qsay('');
      try {
        list = fromAi(await parseWorkout(text, known, CARDIO), known);
      } catch (err) {
        list = parseWorkoutLocal(text, known);
        note = ` (${aiErr(err)}: ho usato il riconoscimento semplice, controlla bene i numeri.)`;
      } finally {
        b.disabled = false; b.textContent = '✨ Aggiungi con AI';
      }
    } else list = parseWorkoutLocal(text, known);
    if (!list.length) {
      return qsay(ai.apiKey ? `Non ho riconosciuto esercizi, prova a riscriverlo.${note}`
        : 'Non ho riconosciuto il formato. Usa una riga per esercizio, es. "lat machine 3x12 29kg", oppure aggiungi una chiave AI nelle Impostazioni per scrivere liberamente.', false);
    }
    addParsed(list);
    $('#q-text').value = '';
    qsay(`Aggiunto: ${list.map(itemText).join(' · ')}. Controlla qui sotto e salva.${note}`);
  });

  $('#add-ex').addEventListener('click', () => {
    d.items.push(newStrength());
    persistDraft(); drawItems();
    $('#items .ex:last-child input')?.focus();
  });
  $('#add-cardio').addEventListener('click', () => {
    d.items.push(newCardio());
    persistDraft(); drawItems();
  });
  $('#feel').addEventListener('click', e => {
    const v = Number(e.target.closest('[data-feel]')?.dataset.feel);
    if (!v) return;
    d.feel = d.feel === v ? 0 : v;
    $('#feel').querySelectorAll('button').forEach(x => x.classList.toggle('active', Number(x.dataset.feel) === d.feel));
    persistDraft();
  });
  const onField = e => {
    const n = e.target.name;
    if (!n) return;
    d[n] = ['rpe', 'duration', 'sleep'].includes(n) ? num(e.target.value) : e.target.value;
    persistDraft();
  };
  // su iPhone il selettore della data può segnalare solo "change"
  form.addEventListener('input', onField);
  form.addEventListener('change', onField);
  $('#w-reset').addEventListener('click', async () => {
    if (!d.id && d.items.length && !confirm('Svuotare la sessione in corso?')) return;
    draft = emptyDraft();
    await setSetting('workoutDraft', null);
    rerender();
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#w-save');
    const txt = v => String(v ?? '').trim();
    try {
      const date = form.date.value || d.date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return say('Scegli la data della sessione', false);
      if (date > today()) return say('La data non può essere nel futuro', false);
      const items = d.items.map(it => (it.kind === 'cardio'
        ? { ...it, note: txt(it.note) }
        : { ...it, name: txt(it.name), equipment: txt(it.equipment), note: txt(it.note), sets: validSets(it) }))
        .filter(it => (it.kind === 'cardio' ? it.distance || it.seconds : it.name && it.sets.length));
      if (!items.length) return say('Aggiungi almeno un esercizio con le ripetizioni, o un\'attività cardio con distanza o tempo', false);
      const skipped = d.items.length - items.length;
      btn.disabled = true;
      const rec = { ...d, date, title: txt(form.title.value), notes: txt(form.notes.value), items, createdAt: d.createdAt || new Date().toISOString() };
      if (!rec.id) delete rec.id;
      await put('workouts', rec);
      clearTimeout(saveTimer);
      draft = emptyDraft();
      await setSetting('workoutDraft', null);
      ui.tab = 'storico';
      ui.flash = { date, text: `Sessione del ${fmtDay(date).toLowerCase()} salvata${skipped ? ` (${skipped} esercizi vuoti ignorati)` : ''} ✓` };
      rerender();
    } catch (err) {
      btn.disabled = false;
      say(`Salvataggio non riuscito: ${err.message || err}`, false);
    }
  });
}

// Allenamenti recenti da ripetere (uno per combinazione di esercizi)
function recentHtml(workouts) {
  const seen = new Set();
  const recent = [...workouts].reverse().filter(w => {
    const k = (w.items || []).map(exKey).sort().join('|');
    if (!k || seen.has(k)) return false;
    seen.add(k); return true;
  }).slice(0, 8);
  if (!recent.length) return '';
  return `<details class="card" id="d-recent" ${draft.items.length ? '' : 'open'}><summary>Ripeti un allenamento precedente</summary>
    <ul class="hist" style="margin-top:8px">${recent.map(w => `<li><div class="h-main">
      <div><strong>${esc(w.title || fmtDay(w.date))}</strong>${w.title ? ` <span class="small muted">${esc(fmtDay(w.date))}</span>` : ''}</div>
      <div class="small muted">${esc((w.items || []).map(i => i.name).join(', '))}</div></div>
      <div class="h-act"><button type="button" data-repeat="${esc(w.id)}">↻ Ripeti</button></div></li>`).join('')}</ul></details>`;
}

// ---------------- Storico ----------------
function renderHistory({ pane, workouts, ai, override, rerender }) {
  const list = [...workouts].reverse();
  const weekAgo = shift(today(), -6), w2 = shift(today(), -13);
  const thisW = workouts.filter(w => w.date >= weekAgo), prevW = workouts.filter(w => w.date >= w2 && w.date < weekAgo);
  const km = ws => ws.flatMap(w => w.items || []).filter(i => i.kind === 'cardio').reduce((a, i) => a + (i.distance || 0), 0);
  const vol = ws => ws.reduce((a, w) => a + sessionVolume(w), 0);
  const delta = (a, b) => (b ? ` · ${a >= b ? '+' : '−'}${Math.round(Math.abs(a / b - 1) * 100)}% vs sett. prima` : '');

  const flash = ui.flash; ui.flash = null;
  pane.innerHTML = `
    ${flash ? `<div class="card msg ok" id="flash">${esc(flash.text)}</div>` : ''}
    <div class="card"><h2>Ultimi 7 giorni</h2><div class="grid3">
      <div class="stat"><div class="v">${thisW.length}</div><div class="l">sessioni</div></div>
      <div class="stat"><div class="v">${n1(vol(thisW) / 1000)} t</div><div class="l">volume pesi${delta(vol(thisW), vol(prevW))}</div></div>
      <div class="stat"><div class="v">${n1(km(thisW))}</div><div class="l">km cardio</div></div>
    </div></div>
    ${workouts.length ? `<div class="card"><h2>💪 Muscoli allenati</h2>
      <div class="row tight">
        <div class="seg" id="mp-seg">${[['7', '7 giorni'], ['30', '30 giorni'], ['last', 'Ultima']].map(([v, l]) => `<button type="button" data-v="${v}" class="${ui.mPeriod === v ? 'active' : ''}">${l}</button>`).join('')}</div>
        <div class="seg" id="mm-seg">${[['sets', 'Serie'], ['reps', 'Ripetizioni']].map(([v, l]) => `<button type="button" data-v="${v}" class="${ui.mMetric === v ? 'active' : ''}">${l}</button>`).join('')}</div>
      </div>
      <div id="mmap"></div></div>` : ''}
    ${list.length ? '' : '<div class="card"><p class="muted" style="margin:0">Nessuna sessione registrata. Inizia dalla scheda <strong>Sessione</strong>.</p></div>'}
    <div id="sessions">${list.slice(0, ui.showAll ? undefined : 20).map(w => `
      <div class="card ${flash?.date === w.date ? 'just' : ''}" data-id="${esc(w.id)}">
        <h2 class="meal-h"><span>${esc(fmtDay(w.date))}${w.title ? ` · ${esc(w.title)}` : ''}</span>
          <span class="small muted">${[w.feel && FEEL[w.feel - 1], w.rpe && `RPE ${w.rpe}`, w.duration && `${w.duration}′`].filter(Boolean).join(' · ')}</span></h2>
        ${(w.items || []).map(it => `<div class="meal-item"><span>${esc(it.name)}${it.equipment ? ` <span class="muted small">${esc(it.equipment)}</span>` : ''}</span>
          <span class="small">${esc(it.kind === 'cardio' ? cardioText(it) : setsText(it))}</span></div>`).join('')}
        ${w.notes ? `<p class="small muted">${esc(w.notes)}</p>` : ''}
        <div class="ai-out" ${w.aiFeedback ? '' : 'hidden'}>${w.aiFeedback ? thoughtsHtml(w.aiFeedback.thoughts) + feedbackHtml(w.aiFeedback) : ''}</div>
        <div class="smap mt6" hidden></div>
        <div class="row tight mt6">
          <button type="button" data-act="fb" ${ai.apiKey ? '' : 'disabled'}>✨ ${w.aiFeedback ? 'Rifai feedback' : 'Feedback AI'}</button>
          <button type="button" data-act="repeat" title="Ripeti questo allenamento">↻ Ripeti</button>
          <button type="button" data-act="map" title="Muscoli allenati" aria-label="Muscoli allenati">💪</button>
          <button type="button" data-act="edit" aria-label="Modifica">✏️</button>
          <button type="button" data-act="del" aria-label="Elimina">🗑️</button>
        </div>
      </div>`).join('')}</div>
    ${list.length > 20 && !ui.showAll ? '<button type="button" id="more">Mostra tutte</button>' : ''}`;

  if (flash?.date) pane.querySelector('.card.just')?.scrollIntoView({ block: 'center' });
  const drawMap = () => {
    const box = pane.querySelector('#mmap');
    if (!box) return;
    let items, opts = { metric: ui.mMetric };
    if (ui.mPeriod === 'last') {
      const last = workouts.reduce((a, w) => (!a || w.date >= a.date ? w : a), null);
      items = last?.items || [];
    }
    else {
      const from = shift(today(), -(Number(ui.mPeriod) - 1));
      items = workouts.filter(w => w.date >= from).flatMap(w => w.items || []);
      opts = { ...opts, weekly: true, weeks: Number(ui.mPeriod) / 7 };
    }
    box.innerHTML = loadMapHtml(items, override, opts);
  };
  drawMap();
  for (const [id, key] of [['#mp-seg', 'mPeriod'], ['#mm-seg', 'mMetric']]) {
    pane.querySelector(id)?.addEventListener('click', e => {
      const v = e.target.closest('[data-v]')?.dataset.v;
      if (!v) return;
      ui[key] = v;
      e.currentTarget.querySelectorAll('button').forEach(x => x.classList.toggle('active', x.dataset.v === v));
      drawMap();
    });
  }
  pane.querySelector('#more')?.addEventListener('click', () => { ui.showAll = true; rerender(); });
  pane.querySelector('#sessions').addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    const card = b?.closest('[data-id]');
    const w = card && workouts.find(x => x.id === card.dataset.id);
    if (!w) return;
    if (b.dataset.act === 'map') {
      const m = card.querySelector('.smap');
      m.hidden = !m.hidden;
      if (!m.hidden) m.innerHTML = loadMapHtml(w.items || [], override, { metric: ui.mMetric });
    } else if (b.dataset.act === 'repeat') {
      await repeatInto(w);
      rerender();
    } else if (b.dataset.act === 'edit') {
      if (draft.items.length && !draft.id && !confirm('Hai una sessione in corso non salvata: sostituirla con quella da modificare?')) return;
      draft = structuredClone(w);
      delete draft.aiFeedback;
      draft.items.forEach(it => { if (it.kind !== 'cardio' && !it.sets.length) it.sets.push({ reps: 0, weight: 0, rpe: 0 }); });
      await setSetting('workoutDraft', draft);
      ui.tab = 'sessione';
      rerender();
    } else if (b.dataset.act === 'del') {
      if (!confirm(`Eliminare la sessione del ${w.date}?`)) return;
      await remove('workouts', w.id);
      rerender();
    } else if (b.dataset.act === 'fb') {
      startJob(`${JOB_SFB}:${w.id}`, JOB_SFB, { id: w.id });
      watchSessionFb(card, w);
    }
  });
  // feedback di sessione in corso o finiti mentre eri altrove
  const watchSessionFb = (card, w) => watchJob(`${JOB_SFB}:${w.id}`, card, j => {
    const b = card.querySelector('[data-act="fb"]'), out = card.querySelector('.ai-out');
    if (j.state === 'running') {
      b.disabled = true; b.textContent = 'Analizzo…';
      showThinking(out, 'Il coach sta ragionando…', 'Il coach sta guardando la sessione… (puoi cambiare scheda o bloccare lo schermo)', j.progress);
      return;
    }
    clearJob(`${JOB_SFB}:${w.id}`);
    b.disabled = false; b.textContent = '✨ Rifai feedback';
    if (j.state === 'error') { out.className = 'ai-out small err'; out.textContent = j.error.message; return; }
    w.aiFeedback = j.result;
    out.className = 'ai-out'; out.innerHTML = thoughtsHtml(j.result.thoughts) + feedbackHtml(j.result);
  });
  pane.querySelectorAll('#sessions [data-id]').forEach(card => {
    const w = workouts.find(x => x.id === card.dataset.id);
    if (w) watchSessionFb(card, w);
  });
}

// ---------------- AI: allenamento suggerito + coach ----------------
const FOCUS = [['auto', 'Decidi tu'], ['Push (petto, spalle, tricipiti)', 'Push'], ['Pull (schiena, bicipiti)', 'Pull'],
  ['Gambe', 'Gambe'], ['Upper body', 'Upper'], ['Full body', 'Full body'], ['Petto', 'Petto'], ['Schiena', 'Schiena'],
  ['Spalle', 'Spalle'], ['Braccia', 'Braccia']];
const DURATIONS = ['45', '60', '75', '90'];

// Esercizi già usati (nome + attrezzo), dal più recente
function knownExercises(workouts) {
  const known = [];
  for (const w of [...workouts].reverse()) for (const it of w.items || []) {
    if (it.kind !== 'cardio' && !known.some(k => exKey({ ...k, kind: 'strength' }) === exKey(it))) known.push({ name: it.name, equipment: it.equipment || '' });
  }
  return known;
}

// Dati per il suggerimento: muscoli (ultima volta e serie della settimana) + storico per esercizio + contesto del coach
async function suggestContext(workouts, override) {
  const t = today();
  const days = d => Math.round((new Date(t + 'T12:00:00') - new Date(d + 'T12:00:00')) / 864e5);
  const lines = [`OGGI: ${new Date(t + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })}`];
  const last = workouts.filter(w => w.date <= t).at(-1);
  if (last) lines.push(`Ultimo allenamento: ${['oggi', 'ieri'][days(last.date)] || `${days(last.date)} giorni fa`}`);
  const from7 = shift(t, -6);
  const sessions7 = workouts.filter(w => w.date >= from7).length;
  lines.push(`Sessioni negli ultimi 7 giorni: ${sessions7}`);

  // ultima volta per muscolo (come primario) e serie negli ultimi 7 giorni
  const { load } = muscleLoad(workouts.filter(w => w.date >= from7).flatMap(w => w.items || []), override, 'sets');
  const lastHit = {};
  for (const w of workouts) for (const it of w.items || []) {
    if (it.kind === 'cardio' || !validSets(it).length) continue;
    for (const id of musclesOf(it.name, override)?.primary || []) if (!lastHit[id] || w.date > lastHit[id]) lastHit[id] = w.date;
  }
  lines.push('\nMUSCOLI (ultima volta allenati come primari · serie negli ultimi 7 giorni, secondari contano 0,5):');
  for (const [id, label] of MUSCLES) {
    lines.push(`- ${label}: ${lastHit[id] ? `${days(lastHit[id])} gg fa` : 'mai registrato'} · ${n1(load[id])} serie`);
  }

  // storico degli esercizi usati nelle ultime 8 settimane
  const from56 = shift(t, -56);
  const ex = knownExercises(workouts.filter(w => w.date >= from56)).slice(0, 30);
  if (ex.length) {
    lines.push('\nESERCIZI DELL\'UTENTE (nome | attrezzo: ultime volte, dalla più recente):');
    for (const k of ex) {
      const h = historyOf(workouts, exKey({ ...k, kind: 'strength' })).slice(0, 3);
      lines.push(`- ${k.name} | ${k.equipment || '-'}: ${h.map(x => `${x.date} ${setsText(x.item)}${x.item.note ? ` [${x.item.note}]` : ''}`).join(' ; ')}`);
    }
  }
  return `${lines.join('\n')}\n\n${await coachContext(workouts)}`.slice(0, 16000);
}

// Converte la proposta in elementi della sessione (serie già impostate con carico e ripetizioni minime del range)
function planToItems(plan, known) {
  return plan.items.map(x => {
    const m = matchKnown(x.name, x.equipment, known);
    const reps = parseInt(String(x.reps).match(/\d+/)?.[0] || '0', 10);
    const note = [x.reps && `obiettivo ${x.reps} rip.`, x.rpe && `RPE ${n1(x.rpe)}`, x.rest && `rec. ${x.rest}`, x.note].filter(Boolean).join(' · ');
    return {
      kind: 'strength', name: m.name, equipment: m.equipment, note: note.slice(0, 200),
      sets: Array.from({ length: Math.max(1, x.sets || 3) }, () => ({ reps, weight: x.weight || 0, rpe: 0 })),
    };
  });
}

const planHtml = (plan, workouts, known) => `
  <h3 style="margin-top:0">${esc(plan.title)}</h3>
  ${plan.reason ? `<p class="small" style="margin-top:0">${esc(plan.reason)}</p>` : ''}
  ${plan.items.map(x => {
    const m = matchKnown(x.name, x.equipment, known);
    const prev = historyOf(workouts, exKey({ ...m, kind: 'strength' }))[0];
    return `<div class="meal-item" style="display:block">
      <div><strong>${esc(m.name)}</strong>${m.equipment ? ` <span class="muted small">${esc(m.equipment)}</span>` : ''}</div>
      <div><strong>${x.sets || '?'} × ${esc(x.reps || '?')}</strong>${x.weight ? ` · <strong>${kg(x.weight)} kg</strong>` : ''}${x.rpe ? ` · RPE ${n1(x.rpe)}` : ''}${x.rest ? ` · rec. ${esc(x.rest)}` : ''}</div>
      ${x.note ? `<div class="small muted">${esc(x.note)}</div>` : ''}
      <div class="small muted">${prev ? `Ultima volta (${esc(fmtDay(prev.date))}): ${esc(setsText(prev.item))}` : 'Nuovo esercizio'}</div>
    </div>`;
  }).join('')}
  ${plan.notes ? `<p class="small mt6">💡 ${esc(plan.notes)}</p>` : ''}`;

async function renderAi({ pane, workouts, ai, override, rerender }) {
  const [saved, sug] = await Promise.all([getSetting('trainingFeedback'), getSetting('workoutSuggestion')]);
  const known = knownExercises(workouts);
  pane.innerHTML = `
    <div class="card">
      <h2>✨ Suggerisci allenamento</h2>
      <p class="small muted" style="margin-top:0">Propone esercizi, serie, ripetizioni e carichi per oggi in base a quello che hai fatto (muscoli già allenati, ultime prestazioni, recupero).</p>
      <label>Cosa vuoi allenare?</label>
      <div class="chips" id="s-focus" style="margin-top:4px">${FOCUS.map(([v, l]) => `<button type="button" data-v="${esc(v)}" class="${ui.sFocus === v ? 'primary' : ''}">${l}</button>`).join('')}</div>
      <label class="mt6">Tempo a disposizione</label>
      <div class="seg" id="s-dur">${DURATIONS.map(v => `<button type="button" data-v="${v}" class="${ui.sDur === v ? 'active' : ''}">${v} min</button>`).join('')}</div>
      <label class="mt6">Note (opz.)</label>
      <input id="s-note" maxlength="200" placeholder="es. palestra affollata, niente panca; spalla un po' dolorante">
      <button type="button" class="primary mt6" id="s-go" ${ai.apiKey ? '' : 'disabled'}>✨ Suggerisci allenamento</button>
      ${ai.apiKey ? '' : '<p class="small muted">Serve una chiave AI gratuita nelle <a href="#/impostazioni">Impostazioni</a>.</p>'}
      <div class="ai-out" id="s-out" ${sug ? '' : 'hidden'}>${sug ? `<p class="small muted" style="margin-top:0">Proposta di ${esc(fmtDay(sug.at).toLowerCase())}</p>${thoughtsHtml(sug.plan.thoughts)}${planHtml(sug.plan, workouts, known)}` : ''}</div>
      <div class="row" id="s-act" ${sug ? '' : 'hidden'}><button type="button" class="primary" id="s-use">Inizia questa sessione</button></div>
      <div class="msg" id="s-msg"></div>
    </div>
    <div class="card">
      <h2>✨ Coach AI</h2>
      <p class="small muted" style="margin-top:0">Analizza le ultime 4 settimane di allenamento insieme a peso, misure e alimentazione.</p>
      <div class="ai-out" id="fb-out" ${saved ? '' : 'hidden'}>${saved ? `<p class="small muted">Ultima analisi: ${esc(fmtDay(saved.at).toLowerCase())}</p>${thoughtsHtml(saved.thoughts)}${feedbackHtml(saved)}` : ''}</div>
      <button type="button" class="primary mt6" id="fb-go" ${ai.apiKey && workouts.length ? '' : 'disabled'}>${saved ? 'Aggiorna analisi' : 'Analizza il mio allenamento'}</button>
    </div>`;

  const $ = s => pane.querySelector(s);
  let plan = sug?.plan || null;
  $('#s-focus').addEventListener('click', e => {
    const v = e.target.closest('[data-v]')?.dataset.v;
    if (!v) return;
    ui.sFocus = v;
    $('#s-focus').querySelectorAll('button').forEach(b => b.classList.toggle('primary', b.dataset.v === v));
  });
  $('#s-dur').addEventListener('click', e => {
    const v = e.target.closest('[data-v]')?.dataset.v;
    if (!v) return;
    ui.sDur = v;
    $('#s-dur').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.v === v));
  });
  const showSuggest = j => {
    const b = $('#s-go'), out = $('#s-out');
    if (j.state === 'running') {
      b.disabled = true; b.textContent = 'Ci penso…';
      $('#s-act').hidden = true; $('#s-msg').textContent = '';
      showThinking(out, 'Sto ragionando sul tuo allenamento di oggi…', 'Guardo i tuoi ultimi allenamenti… (puoi cambiare scheda o bloccare lo schermo)', j.progress);
      return;
    }
    clearJob(JOB_SUGGEST);
    b.disabled = !ai.apiKey; b.textContent = '✨ Suggerisci allenamento';
    if (j.state === 'error') { out.className = 'ai-out small err'; out.textContent = j.error.message; return; }
    plan = j.result;
    out.className = 'ai-out'; out.innerHTML = thoughtsHtml(plan.thoughts) + planHtml(plan, workouts, known);
    $('#s-act').hidden = false;
  };
  $('#s-go').addEventListener('click', () => {
    const note = $('#s-note').value.trim();
    const request = [ui.sFocus === 'auto' ? 'scegli tu cosa allenare in base al recupero dei muscoli' : `allenare ${ui.sFocus}`,
      `durata circa ${ui.sDur} minuti`, note && `note: ${note}`].filter(Boolean).join('; ');
    startJob(JOB_SUGGEST, JOB_SUGGEST, { request });
    watchJob(JOB_SUGGEST, $('#s-go'), showSuggest);
  });
  watchJob(JOB_SUGGEST, $('#s-go'), showSuggest);
  $('#s-use').addEventListener('click', async () => {
    if (!plan) return;
    if (draft.id || draft.items.some(it => (it.kind === 'cardio' ? it.distance || it.seconds : validSets(it).length))) {
      if (!confirm('Sostituire la sessione in corso con quella suggerita?')) return;
    }
    draft = { ...emptyDraft(), title: plan.title, items: planToItems(plan, known) };
    await setSetting('workoutDraft', draft);
    ui.tab = 'sessione';
    ui.flash = { text: 'Sessione suggerita caricata: serie impostate con il carico consigliato e le ripetizioni minime del range. Aggiorna con quello che fai davvero, poi salva.' };
    rerender();
  });

  const showCoach = j => {
    const b = $('#fb-go'), out = $('#fb-out');
    if (j.state === 'running') {
      b.disabled = true; b.textContent = 'Analizzo…';
      showThinking(out, 'Il coach sta ragionando sui tuoi dati…', 'Il coach sta guardando i tuoi dati… (puoi cambiare scheda o bloccare lo schermo)', j.progress);
      return;
    }
    clearJob(JOB_COACH);
    b.disabled = false; b.textContent = 'Aggiorna analisi';
    if (j.state === 'error') { out.className = 'ai-out small err'; out.textContent = j.error.message; return; }
    const f = j.result;
    out.className = 'ai-out'; out.innerHTML = `<p class="small muted">Ultima analisi: oggi</p>${thoughtsHtml(f.thoughts)}${feedbackHtml(f)}`;
  };
  $('#fb-go')?.addEventListener('click', () => {
    startJob(JOB_COACH, JOB_COACH, {});
    watchJob(JOB_COACH, $('#fb-go'), showCoach);
  });
  if ($('#fb-go')) watchJob(JOB_COACH, $('#fb-go'), showCoach);
}

// ---------------- Progressi ----------------
async function renderProgress({ pane, workouts, ai, override }) {
  // esercizi e attività, dal più recente
  const opts = new Map();
  for (const w of [...workouts].reverse()) for (const it of w.items || []) {
    const k = exKey(it);
    if (!opts.has(k)) opts.set(k, { key: k, it, label: it.kind === 'cardio' ? `🏃 ${it.name}` : `${it.name}${it.equipment ? ` · ${it.equipment}` : ''}` });
  }
  if (!opts.has(ui.ex)) ui.ex = opts.keys().next().value || null;
  const sel = opts.get(ui.ex);
  const isCardio = sel?.it.kind === 'cardio';
  const metrics = isCardio ? CARDIO_METRICS.filter(m => m.key !== (usesPace(sel.it.name) ? 'speed' : 'pace')) : STRENGTH_METRICS;
  if (!metrics.some(m => m.key === ui.metric)) ui.metric = metrics[0].key;
  const metric = metrics.find(m => m.key === ui.metric);
  pane.innerHTML = `
    <div class="card">
      <h2>Andamento per esercizio</h2>
      ${sel ? `
        <select id="ex-sel" aria-label="Esercizio">${[...opts.values()].map(o => `<option value="${esc(o.key)}" ${o.key === ui.ex ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
        <div class="row tight mt6">
          <div class="seg" id="m-seg">${metrics.map(m => `<button type="button" data-m="${m.key}" class="${m.key === ui.metric ? 'active' : ''}">${m.label}</button>`).join('')}</div>
          <div class="seg" id="r-seg">${RANGES.map(([v, l]) => `<button type="button" data-r="${v}" class="${v === ui.range ? 'active' : ''}">${l}</button>`).join('')}</div>
        </div>
        <div id="stats" class="grid3 mt6"></div>
        <div id="chart" class="mt6"></div>
        <ul class="hist mt6" id="ex-hist"></ul>
        ${isCardio ? '' : `<h3>💪 Muscoli coinvolti</h3><div id="focus"></div>
        <details id="m-edit"><summary>Correggi i muscoli</summary><div id="m-pick"></div></details>`}`
      : '<p class="muted small" style="margin:0">Registra qualche sessione per vedere i progressi.</p>'}
    </div>`;

  const $ = s => pane.querySelector(s);
  if (!sel) return;

  const redraw = () => renderProgress({ pane, workouts, ai, override });
  $('#ex-sel').addEventListener('change', e => { ui.ex = e.target.value; redraw(); });
  $('#m-seg').addEventListener('click', e => { const m = e.target.closest('[data-m]')?.dataset.m; if (m) { ui.metric = m; redraw(); } });
  $('#r-seg').addEventListener('click', e => { const r = e.target.closest('[data-r]')?.dataset.r; if (r) { ui.range = r; redraw(); } });

  const hist = historyOf(workouts, ui.ex); // dal più recente
  const value = h => (isCardio ? metric.get(h.item) : metric.get(strengthStats(h.item)));
  const from = ui.range === '0' ? '' : shift(today(), -Number(ui.range));
  const byDate = new Map();
  for (const h of [...hist].reverse()) {
    if (h.date < from) continue;
    const v = value(h);
    if (!v) continue;
    const better = metric.key === 'pace' ? Math.min : Math.max;
    byDate.set(h.date, byDate.has(h.date) ? better(byDate.get(h.date), v) : v);
  }
  const points = [...byDate].map(([date, v]) => ({ date, value: v }));
  const fmt = metric.fmt || n1;
  lineChart($('#chart'), { points, avg: null, unit: metric.unit, fmt });
  if (metric.key === 'pace' && points.length > 1) $('#chart').insertAdjacentHTML('beforeend', '<p class="small muted" style="margin:4px 0 0">Passo: più in basso = più veloce.</p>');

  if (isCardio) {
    const done = hist.filter(h => h.item.distance && h.item.seconds);
    const best = done.length ? (usesPace(sel.it.name) ? done.reduce((a, b) => (pace(b.item) < pace(a.item) ? b : a)) : done.reduce((a, b) => (speed(b.item) > speed(a.item) ? b : a))) : null;
    $('#stats').innerHTML = `
      <div class="stat"><div class="v">${hist.length}</div><div class="l">uscite</div></div>
      <div class="stat"><div class="v">${n1(hist.reduce((a, h) => a + (h.item.distance || 0), 0))}</div><div class="l">km totali</div></div>
      <div class="stat"><div class="v">${best ? (usesPace(sel.it.name) ? fmtPace(pace(best.item)) : n1(speed(best.item))) : '—'}</div><div class="l">${usesPace(sel.it.name) ? 'miglior passo' : 'miglior km/h'}</div></div>`;
  } else {
    const st = hist.map(h => ({ h, s: strengthStats(h.item) }));
    const pr = st.reduce((a, b) => (b.s.e1rm > (a?.s.e1rm || 0) ? b : a), null);
    const top = Math.max(0, ...st.map(x => x.s.top));
    $('#stats').innerHTML = `
      <div class="stat"><div class="v">${pr?.s.e1rm ? kg(pr.s.e1rm) : '—'}</div><div class="l">1RM stimato record${pr?.s.e1rm ? ` · ${pr.h.date.split('-').reverse().slice(0, 2).join('/')}` : ''}</div></div>
      <div class="stat"><div class="v">${top ? kg(top) : '—'}</div><div class="l">carico max (kg)</div></div>
      <div class="stat"><div class="v">${hist.length}</div><div class="l">sessioni</div></div>`;
  }
  if (!isCardio) drawFocus(pane, sel.it.name, override);
  $('#ex-hist').innerHTML = hist.slice(0, 12).map(h => `<li><div class="h-main">
      <div>${esc(isCardio ? cardioText(h.item) : setsText(h.item))}</div>
      <div class="small muted">${esc(fmtDay(h.date))}${h.w.title ? ` · ${esc(h.w.title)}` : ''}${!isCardio && strengthStats(h.item).e1rm ? ` · 1RM stim. ${kg(strengthStats(h.item).e1rm)} kg` : ''}${h.item.note ? ` · ${esc(h.item.note)}` : ''}</div>
    </div></li>`).join('');
}

// Focus muscoli di un esercizio + scelta manuale (salvata per nome esercizio)
function drawFocus(pane, name, override) {
  const key = norm(name);
  const draw = () => {
    pane.querySelector('#focus').innerHTML = focusHtml(name, override);
    const m = musclesOf(name, override) || { primary: [], secondary: [] };
    pane.querySelector('#m-pick').innerHTML = `
      <p class="small muted">Vale per "${esc(name)}" in tutta l'app (mappe e riepiloghi).</p>
      <div class="mpick"><span></span><span class="h">Primario</span><span class="h">Secondario</span>
        ${MUSCLES.map(([id, label]) => `<label><span>${label}</span>
          <input type="checkbox" data-p="${id}" ${m.primary.includes(id) ? 'checked' : ''} aria-label="${label} primario">
          <input type="checkbox" data-s="${id}" ${m.secondary.includes(id) && !m.primary.includes(id) ? 'checked' : ''} aria-label="${label} secondario"></label>`).join('')}
      </div>
      <div class="row"><button type="button" class="primary" id="mp-save">Salva muscoli</button>
        ${override[key] ? '<button type="button" id="mp-auto">Torna automatico</button>' : ''}</div>
      <div class="msg" id="mp-msg"></div>`;
  };
  draw();
  const box = pane.querySelector('#m-pick');
  box.addEventListener('change', e => {
    // un muscolo è primario oppure secondario, non entrambi
    const t = e.target;
    if (!t.checked) return;
    const other = t.dataset.p ? box.querySelector(`[data-s="${t.dataset.p}"]`) : box.querySelector(`[data-p="${t.dataset.s}"]`);
    if (other) other.checked = false;
  });
  box.addEventListener('click', async e => {
    if (e.target.id === 'mp-save') {
      const primary = [...box.querySelectorAll('[data-p]:checked')].map(x => x.dataset.p);
      const secondary = [...box.querySelectorAll('[data-s]:checked')].map(x => x.dataset.s);
      if (!primary.length) {
        const m = box.querySelector('#mp-msg'); m.textContent = 'Scegli almeno un muscolo primario'; m.className = 'msg err';
        return;
      }
      override[key] = { primary, secondary };
    } else if (e.target.id === 'mp-auto') delete override[key];
    else return;
    await setSetting('exerciseMuscles', override);
    draw();
    const m = box.querySelector('#mp-msg'); m.textContent = 'Salvato ✓'; m.className = 'msg ok';
  });
}

// Riepilogo per la Home
export function weekSummary(workouts) {
  const from = shift(today(), -6);
  const ws = workouts.filter(w => w.date >= from);
  return { count: ws.length, last: workouts.at(-1) || null };
}
