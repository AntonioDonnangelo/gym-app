import { all, put, remove, getSetting, setSetting, today } from '../db.js';
import { estimateMeal, getAiConfig, nutritionChat } from '../ai.js';
import { defineJob, startJob, watchJob, clearJob } from '../jobs.js';
import { MACROS, sumMacros } from '../nutrition.js';
import { weightAvg } from './body.js';
import { itemText } from '../training.js';

// Pasti (store meals): {id, date, type, text, items:[{name, quantity, kcal, protein_g, carbs_g, fat_g}],
//                       kcal, protein_g, carbs_g, fat_g, notes, createdAt}
const TYPES = ['Colazione', 'Pranzo', 'Spuntino', 'Cena'];
const FIELDS = ['kcal', 'protein_g', 'carbs_g', 'fat_g'];

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const r0 = v => Math.round(v || 0).toLocaleString('it-IT');
const shift = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('sv-SE'); };
const fmtDay = d => {
  if (d === today()) return 'Oggi';
  if (d === shift(today(), -1)) return 'Ieri';
  return new Date(d + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
};
const guessType = () => {
  const h = new Date().getHours();
  return h < 11 ? 'Colazione' : h < 15 ? 'Pranzo' : h < 18.5 ? 'Spuntino' : 'Cena';
};
const parseNum = v => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : 0; };

let day = null; // giorno visualizzato (resta tra un render e l'altro)

// --- Analisi AI del diario ---
const NEXT = { Colazione: 'la colazione', Pranzo: 'pranzo', Spuntino: 'lo spuntino', Cena: 'cena' };
const questions = () => [
  'Come ho mangiato oggi finora?',
  `Cosa mi consigli per ${NEXT[guessType()]}?`,
  'Com\'è andata questa settimana?',
];
const r1 = v => Math.round((v || 0) * 10) / 10;
const macroLine = t => `${Math.round(t.kcal)} kcal, P ${r1(t.protein_g)} g, C ${r1(t.carbs_g)} g, G ${r1(t.fat_g)} g`;

// Dati per l'AI: profilo e obiettivi, oggi pasto per pasto, ultimi 7 giorni, allenamenti e peso.
async function diaryContext(meals, profile, viewed) {
  const [workouts, body] = await Promise.all([all('workouts'), all('bodyEntries')]);
  const now = new Date();
  const L = [`ORA ATTUALE: ${now.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })}, ore ${now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`];
  const p = [];
  if (profile.sex) p.push(profile.sex === 'F' ? 'donna' : 'uomo');
  if (profile.birthYear) p.push(`${now.getFullYear() - profile.birthYear} anni`);
  if (profile.height) p.push(`${profile.height} cm`);
  const w7 = weightAvg(body, 7, 0), w28 = weightAvg(body, 7, 21);
  if (w7) p.push(`peso medio 7 gg ${r1(w7)} kg${w28 ? ` (3 settimane prima ${r1(w28)} kg)` : ''}`);
  const bf = body.filter(b => b.bodyFat).at(-1);
  if (bf) p.push(`grasso ${r1(bf.bodyFat)}%`);
  L.push(`PROFILO: ${p.join(', ') || 'non compilato'}. Obiettivo: ricomposizione corporea.`);
  const tg = MACROS.filter(m => profile[m.target]).map(m => `${m.label.toLowerCase()} ${profile[m.target]} ${m.unit}`);
  L.push(`OBIETTIVI GIORNALIERI: ${tg.join(', ') || 'non impostati'}`);

  const dayBlock = d => {
    const ms = meals.filter(m => m.date === d).sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type));
    if (!ms.length) return '  nessun pasto registrato';
    return TYPES.filter(t => ms.some(m => m.type === t)).map(t => {
      const list = ms.filter(m => m.type === t), items = list.flatMap(m => m.items || []);
      return `  ${t} (${macroLine(sumMacros(list))}): ${items.map(i => [i.quantity, i.name].filter(Boolean).join(' ')).join(', ')}`;
    }).join('\n') + `\n  TOTALE: ${macroLine(sumMacros(ms))}`;
  };
  L.push(`\nOGGI (${today()}), pasti registrati finora:\n${dayBlock(today())}`);
  if (viewed && viewed !== today()) L.push(`\nGIORNO APERTO NEL DIARIO (${viewed}):\n${dayBlock(viewed)}`);

  const days = Array.from({ length: 7 }, (_, i) => shift(today(), -i - 1)).reverse();
  L.push('\nULTIMI 7 GIORNI (escluso oggi):');
  for (const d of days) {
    const ms = meals.filter(m => m.date === d);
    const wd = new Date(d + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'short' });
    L.push(ms.length ? `${d} ${wd}: ${macroLine(sumMacros(ms))}\n${dayBlock(d).split('\n').slice(0, -1).join('\n')}` : `${d} ${wd}: non registrato`);
  }

  const wk = workouts.filter(w => w.date >= shift(today(), -7)).sort((a, b) => a.date.localeCompare(b.date));
  L.push(`\nALLENAMENTI ULTIMI 7 GIORNI: ${wk.length ? '' : 'nessuno registrato'}`);
  for (const w of wk) {
    const items = (w.items || []).map(it => it.name).filter(Boolean);
    L.push(`${w.date}${w.date === today() ? ' (OGGI)' : ''}: ${[w.title, w.duration && `${w.duration} min`].filter(Boolean).join(', ')}${items.length ? ` - ${items.slice(0, 8).join(', ')}` : ''}`);
  }
  return L.join('\n').slice(0, 12000);
}

// Markdown minimo della risposta: paragrafi, elenchi "- " e **grassetto**
function mdLite(text) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const out = []; let list = null;
  for (const raw of String(text).split('\n')) {
    const line = raw.trim().replace(/^#+\s*/, '');
    const li = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)/);
    if (li) { (list ||= []).push(`<li>${inline(li[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (line) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('');
}

// --- Lavori AI che proseguono anche cambiando scheda o bloccando lo schermo (vedi jobs.js) ---
const EST = 'meal-estimate', CHAT = 'nutrition-chat';
const aiMsg = err => String(err?.message || '').includes('Failed to fetch') ? 'Connessione al provider AI non riuscita (sei offline?)' : err?.message || 'Errore AI';
defineJob(EST, ({ text, type }) => estimateMeal(text, type));
defineJob(CHAT, async ({ q, day: d }, progress) => {
  const [meals, profile, saved] = await Promise.all([all('meals'), getSetting('profile', {}), getSetting('nutritionChat')]);
  const convo = saved?.date === today() ? saved.msgs || [] : [];
  convo.push({ role: 'user', content: q });
  const answer = await nutritionChat(await diaryContext(meals, profile, d), convo, t => progress(t));
  convo.push({ role: 'assistant', content: answer });
  await setSetting('nutritionChat', { date: today(), msgs: convo.slice(-20) });
  return convo.slice(-20);
});

export default {
  title: 'Diario',
  async render(el) {
    if (!day || day > today()) day = today();
    const [meals, profile, ai] = await Promise.all([all('meals'), getSetting('profile', {}), getAiConfig()]);
    const dayMeals = meals.filter(m => m.date === day).sort((a, b) =>
      TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || (a.createdAt || '').localeCompare(b.createdAt || ''));
    const tot = sumMacros(dayMeals);
    let editing = null; // pasto in modifica
    let items = [];     // voci nell'editor
    // più pasti nella stessa descrizione (es. "colazione: … cena: …"): ogni voce ha il suo pasto
    const multi = () => !editing && items.some(i => i.meal);

    el.innerHTML = `
      <div class="daynav">
        <button type="button" id="d-prev" aria-label="Giorno precedente">‹</button>
        <label class="daylabel">${esc(fmtDay(day))}<input type="date" id="d-pick" value="${day}" max="${today()}"></label>
        <button type="button" id="d-next" aria-label="Giorno successivo" ${day >= today() ? 'disabled' : ''}>›</button>
      </div>

      <div class="card" id="c-tot">
        <h2>Totale ${day === today() ? 'di oggi' : 'del giorno'}</h2>
        ${MACROS.map(m => {
          const v = tot[m.key], t = profile[m.target];
          const pct = t ? Math.min(100, (v / t) * 100) : 0;
          const over = t && m.key !== 'protein_g' && v > t * 1.05;
          return `<div class="macro">
            <div class="macro-h"><span>${m.label}</span><span><strong>${r0(v)}</strong>${t ? ` / ${r0(t)}` : ''} ${m.unit}</span></div>
            ${t ? `<div class="bar ${over ? 'over' : ''} ${m.key}"><i style="width:${pct}%"></i></div>` : ''}
          </div>`;
        }).join('')}
        ${profile.kcalTarget || profile.proteinTarget ? `<p class="small muted" style="margin-bottom:0">${[
          profile.kcalTarget && (tot.kcal <= profile.kcalTarget ? `Restano <strong>${r0(profile.kcalTarget - tot.kcal)} kcal</strong>` : `<span class="warn">${r0(tot.kcal - profile.kcalTarget)} kcal oltre l'obiettivo</span>`),
          profile.proteinTarget && (tot.protein_g < profile.proteinTarget ? `mancano <strong>${r0(profile.proteinTarget - tot.protein_g)} g di proteine</strong>` : 'proteine raggiunte ✓'),
        ].filter(Boolean).join(' · ')}</p>`
          : '<p class="small muted" style="margin-bottom:0">Imposta gli obiettivi nelle <a href="#/impostazioni">Impostazioni</a> (c\'è il calcolo automatico per la ricomposizione).</p>'}
      </div>

      <form class="card" id="f-meal" autocomplete="off">
        <h2 id="f-title">Aggiungi pasto</h2>
        <select name="type" aria-label="Tipo di pasto">${TYPES.map(t => `<option>${t}</option>`).join('')}</select>
        <label>Cosa hai mangiato?</label>
        <textarea name="text" maxlength="1000" placeholder="es. 80 g di pasta al pomodoro con parmigiano, 150 g di petto di pollo alla griglia, insalata con un cucchiaio d'olio, una mela"></textarea>
        <div class="row">
          <button type="button" class="primary" id="b-est">✨ Stima con AI</button>
          <button type="button" id="b-manual">Inserisci a mano</button>
        </div>
        ${ai.apiKey ? '' : '<p class="small muted">Per la stima AI aggiungi una chiave gratuita nelle <a href="#/impostazioni">Impostazioni</a>.</p>'}
        <div class="msg" id="m-meal"></div>
        <div id="editor" hidden>
          <p class="small muted" id="ai-notes"></p>
          <div id="items"></div>
          <div class="row tight"><button type="button" id="b-add">+ Voce</button></div>
          <div class="sum" id="sum"></div>
          <div class="row"><button class="primary">Salva pasto</button><button type="button" id="b-cancel">Annulla</button></div>
        </div>
      </form>

      <div id="meals"></div>
      <div class="card" id="c-week"></div>

      <form class="card" id="c-ask" autocomplete="off" novalidate>
        <h2>✨ Analisi dell'alimentazione</h2>
        <p class="small muted" style="margin-top:0">Chiedi all'AI come stai mangiando: usa i pasti registrati, i tuoi obiettivi e gli allenamenti.</p>
        <div id="chat" class="chat"></div>
        <div class="chips" id="chips">${questions().map(q => `<button type="button" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
        <div class="inline mt6">
          <input name="q" maxlength="500" placeholder="Fai una domanda, es. cosa mi consigli per cena?" aria-label="Domanda">
          <button class="primary" id="b-ask" aria-label="Invia">➤</button>
        </div>
        <div class="row tight mt6" id="chat-act" hidden><button type="button" id="b-new" class="small">Nuova conversazione</button></div>
        ${ai.apiKey ? '' : '<p class="small muted">Serve una chiave AI gratuita nelle <a href="#/impostazioni">Impostazioni</a>.</p>'}
      </form>`;

    const $ = s => el.querySelector(s);
    const form = $('#f-meal');
    const say = (text, ok = true) => { const m = $('#m-meal'); m.textContent = text; m.className = 'msg ' + (ok ? 'ok' : 'err'); };
    const go = d => { day = d; this.render(el); };

    // --- Navigazione tra i giorni ---
    $('#d-prev').addEventListener('click', () => go(shift(day, -1)));
    $('#d-next').addEventListener('click', () => go(shift(day, 1)));
    $('#d-pick').addEventListener('change', e => e.target.value && go(e.target.value));

    // --- Editor delle voci ---
    const drawItems = () => {
      $('#items').innerHTML = items.map((it, i) => `<div class="item" data-i="${i}">
        <div class="inline">
          <input data-f="name" value="${esc(it.name)}" placeholder="Alimento" aria-label="Alimento">
          <button type="button" data-rm="${i}" aria-label="Rimuovi voce">✕</button>
        </div>
        <div class="item-grid">
          ${multi() ? `<div class="meal-sel"><label>Pasto</label><select data-f="meal">${TYPES.map(t => `<option ${t === (it.meal || form.type.value) ? 'selected' : ''}>${t}</option>`).join('')}</select></div>` : ''}
          <div class="qty"><label>Quantità</label><input data-f="quantity" value="${esc(it.quantity)}" placeholder="es. 100 g"></div>
          ${[['kcal', 'kcal'], ['protein_g', 'Prot. g'], ['carbs_g', 'Carb. g'], ['fat_g', 'Grassi g']].map(([f, l]) =>
            `<div><label>${l}</label><input data-f="${f}" type="number" step="${f === 'kcal' ? 1 : 0.1}" min="0" inputmode="decimal" value="${it[f] ?? ''}"></div>`).join('')}
        </div></div>`).join('') || '<p class="muted small">Nessuna voce: aggiungine una.</p>';
      drawSum();
    };
    const drawSum = () => {
      const t = sumMacros(items);
      $('#sum').innerHTML = `Totale pasto: <strong>${r0(t.kcal)} kcal</strong> · P ${r0(t.protein_g)} g · C ${r0(t.carbs_g)} g · G ${r0(t.fat_g)} g`;
    };
    $('#items').addEventListener('input', e => {
      const f = e.target.dataset.f, i = e.target.closest('.item')?.dataset.i;
      if (!f || i == null) return;
      items[i][f] = FIELDS.includes(f) ? parseNum(e.target.value) : e.target.value;
      if (FIELDS.includes(f)) drawSum();
    });
    $('#items').addEventListener('click', e => {
      const rm = e.target.closest('[data-rm]');
      if (rm) { items.splice(Number(rm.dataset.rm), 1); drawItems(); }
    });
    $('#b-add').addEventListener('click', () => {
      items.push({ name: '', quantity: '', meal: multi() ? items.at(-1).meal || form.type.value : undefined, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
      drawItems();
      $('#items .item:last-child input')?.focus();
    });

    const openEditor = (list, notes = '') => {
      items = list.map(x => ({ ...x }));
      $('#ai-notes').textContent = notes;
      $('#ai-notes').hidden = !notes;
      $('#editor').hidden = false;
      drawItems();
    };
    const resetForm = () => {
      editing = null; items = [];
      form.reset();
      form.type.value = guessType();
      $('#editor').hidden = true;
      $('#f-title').textContent = 'Aggiungi pasto';
      $('#m-meal').textContent = '';
    };

    // Stima AI: gira come lavoro in background, il risultato compare qui anche se nel frattempo
    // hai cambiato scheda o bloccato lo schermo.
    const showEstimate = j => {
      const btn = $('#b-est');
      if (j.state === 'running') {
        btn.disabled = true; btn.textContent = 'Stimo…';
        form.text.value ||= j.args.text;
        say('Stima in corso: puoi cambiare scheda o bloccare lo schermo, il risultato ti aspetta qui.');
        return;
      }
      btn.disabled = false; btn.textContent = '✨ Stima con AI';
      clearJob(EST);
      if (j.state === 'error') return say(aiMsg(j.error), false);
      const res = j.result;
      editing = null;
      $('#f-title').textContent = 'Aggiungi pasto';
      form.text.value = j.args.text;
      form.type.value = j.args.type;
      // se il testo nomina più pasti, le voci senza pasto vanno in quello selezionato
      const groups = new Set(res.items.map(i => i.meal || form.type.value));
      if (groups.size < 2) res.items.forEach(i => delete i.meal);
      else res.items.forEach(i => { i.meal ||= form.type.value; });
      openEditor(res.items, res.notes ? `Ipotesi AI: ${res.notes}` : '');
      say(groups.size > 1
        ? `Ho diviso in ${groups.size} pasti (${TYPES.filter(t => groups.has(t)).join(', ')}): controlla e correggi prima di salvare.`
        : 'Stima pronta: controlla e correggi i valori prima di salvare.');
    };
    $('#b-est').addEventListener('click', () => {
      const text = form.text.value.trim();
      if (!text) return say('Descrivi prima cosa hai mangiato', false);
      startJob(EST, EST, { text, type: form.type.value });
      watchJob(EST, form, showEstimate);
    });
    $('#b-manual').addEventListener('click', () => {
      const name = form.text.value.trim().slice(0, 80);
      openEditor(items.length ? items : [{ name, quantity: '', kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }]);
    });
    $('#b-cancel').addEventListener('click', resetForm);

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const clean = items
        .map(it => ({ ...it, name: String(it.name).trim() || 'Alimento', quantity: String(it.quantity || '').trim() }))
        .filter(it => FIELDS.some(f => it[f] > 0));
      if (!clean.length) return say('Inserisci almeno una voce con dei valori', false);
      const isMulti = multi();
      // un record per pasto
      const groups = new Map();
      for (const { meal, ...it } of clean) {
        const type = (isMulti && meal) || form.type.value;
        groups.set(type, [...(groups.get(type) || []), it]);
      }
      const now = new Date().toISOString();
      for (const [type, list] of groups) {
        const t = sumMacros(list);
        const rec = {
          date: editing?.date || day,
          type,
          text: groups.size > 1 ? list.map(i => [i.quantity, i.name].filter(Boolean).join(' ')).join(', ') : form.text.value.trim(),
          items: list,
          kcal: Math.round(t.kcal),
          protein_g: Math.round(t.protein_g * 10) / 10,
          carbs_g: Math.round(t.carbs_g * 10) / 10,
          fat_g: Math.round(t.fat_g * 10) / 10,
          notes: $('#ai-notes').hidden ? '' : $('#ai-notes').textContent,
          createdAt: editing?.createdAt || now,
        };
        if (editing) rec.id = editing.id;
        await put('meals', rec);
      }
      await this.render(el);
      say(editing ? 'Pasto aggiornato' : groups.size > 1 ? `Salvati ${groups.size} pasti: ${TYPES.filter(t => groups.has(t)).join(', ')}` : 'Pasto salvato');
    });

    // --- Pasti del giorno ---
    $('#meals').innerHTML = dayMeals.length
      ? TYPES.filter(t => dayMeals.some(m => m.type === t)).map(t => {
        const ms = dayMeals.filter(m => m.type === t), st = sumMacros(ms);
        return `<div class="card"><h2 class="meal-h"><span>${t}</span><span class="muted small">${r0(st.kcal)} kcal · ${r0(st.protein_g)} g prot.</span></h2>
          <ul class="hist">${ms.map(m => `<li>
            <div class="h-main">
              ${(m.items || []).map(it => `<div class="meal-item"><span>${esc(it.name)}${it.quantity ? ` <span class="muted small">${esc(it.quantity)}</span>` : ''}</span>
                <span class="muted small">${r0(it.kcal)} kcal · ${r0(it.protein_g)} P</span></div>`).join('')}
              <div class="small muted">Totale ${r0(m.kcal)} kcal · P ${r0(m.protein_g)} · C ${r0(m.carbs_g)} · G ${r0(m.fat_g)}</div>
            </div>
            <div class="h-act">
              <button type="button" data-edit="${esc(m.id)}" aria-label="Modifica">✏️</button>
              <button type="button" data-del="${esc(m.id)}" aria-label="Elimina">🗑️</button>
            </div></li>`).join('')}</ul></div>`;
      }).join('')
      : `<div class="card"><p class="muted" style="margin:0">Nessun pasto registrato ${day === today() ? 'oggi' : 'in questo giorno'}.</p></div>`;

    $('#meals').addEventListener('click', async e => {
      const b = e.target.closest('button');
      const rec = b && meals.find(x => x.id === (b.dataset.edit || b.dataset.del));
      if (!rec) return;
      if (b.dataset.edit) {
        editing = rec;
        form.type.value = rec.type;
        form.text.value = rec.text || '';
        $('#f-title').textContent = 'Modifica pasto';
        openEditor(rec.items || [], rec.notes || '');
        say('');
        form.scrollIntoView({ behavior: 'smooth' });
      } else if (confirm(`Eliminare questo pasto (${rec.type}, ${r0(rec.kcal)} kcal)?`)) {
        await remove('meals', rec.id);
        this.render(el);
      }
    });

    // --- Pasti recenti da ripetere ---
    const seen = new Set();
    const recent = [...meals].reverse().filter(m => {
      const k = (m.items || []).map(i => i.name).join('|').toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k); return true;
    }).slice(0, 8);
    if (recent.length) {
      $('#meals').insertAdjacentHTML('beforeend', `<details class="card" id="d-recent"><summary>Ripeti un pasto recente</summary>
        <ul class="hist" style="margin-top:8px">${recent.map(m => `<li><div class="h-main">
          <div>${esc((m.items || []).map(i => i.name).join(', '))}</div>
          <div class="small muted">${esc(m.type)} · ${r0(m.kcal)} kcal · ${r0(m.protein_g)} g prot.</div></div>
          <div class="h-act"><button type="button" data-copy="${esc(m.id)}">+ Aggiungi</button></div></li>`).join('')}</ul></details>`);
      $('#d-recent').addEventListener('click', e => {
        const id = e.target.closest('[data-copy]')?.dataset.copy;
        const m = id && meals.find(x => x.id === id);
        if (!m) return;
        resetForm();
        form.type.value = guessType();
        form.text.value = m.text || '';
        openEditor(m.items || []);
        say('Pasto copiato: correggi se serve e salva.');
        form.scrollIntoView({ behavior: 'smooth' });
      });
    }

    // --- Ultimi 7 giorni ---
    const days = Array.from({ length: 7 }, (_, i) => shift(today(), -i)).reverse();
    const perDay = days.map(d => ({ d, ...sumMacros(meals.filter(m => m.date === d)) }));
    const logged = perDay.filter(x => x.kcal > 0);
    const avg = k => (logged.length ? logged.reduce((s, x) => s + x[k], 0) / logged.length : 0);
    const maxK = Math.max(profile.kcalTarget || 0, ...perDay.map(x => x.kcal), 1);
    $('#c-week').innerHTML = `<h2>Ultimi 7 giorni</h2>
      ${logged.length ? `<div class="grid2">
        <div class="stat"><div class="v">${r0(avg('kcal'))}</div><div class="l">kcal medie${profile.kcalTarget ? ` · obiettivo ${r0(profile.kcalTarget)}` : ''}</div></div>
        <div class="stat"><div class="v">${r0(avg('protein_g'))} g</div><div class="l">proteine medie${profile.proteinTarget ? ` · obiettivo ${r0(profile.proteinTarget)}` : ''}</div></div>
      </div>
      <div class="week">${perDay.map(x => `<button type="button" class="wday ${x.d === day ? 'sel' : ''}" data-d="${x.d}" title="${r0(x.kcal)} kcal">
        <span class="wbar"><i style="height:${(x.kcal / maxK) * 100}%" class="${profile.kcalTarget && x.kcal > profile.kcalTarget * 1.05 ? 'over' : ''}"></i>
        ${profile.kcalTarget ? `<b style="bottom:${(profile.kcalTarget / maxK) * 100}%"></b>` : ''}</span>
        <span class="small">${new Date(x.d + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'narrow' })}</span></button>`).join('')}</div>
      <p class="small muted" style="margin-bottom:0">Media sui ${logged.length} giorni registrati. Per la ricomposizione conta la costanza settimanale più del singolo giorno.</p>`
      : '<p class="muted small" style="margin:0">Registra qualche giorno per vedere le medie settimanali.</p>'}`;
    $('#c-week').addEventListener('click', e => { const d = e.target.closest('[data-d]')?.dataset.d; if (d) go(d); });

    // --- Analisi AI ---
    const saved = await getSetting('nutritionChat');
    let convo = saved?.date === today() ? saved.msgs || [] : []; // la conversazione dura un giorno
    const ask = $('#c-ask');
    // pendingQ: domanda in attesa di risposta; live: risposta che sta arrivando
    const drawChat = (pending = '', error = '', pendingQ = '', live = '') => {
      $('#chat').innerHTML = convo.map(m => m.role === 'user'
        ? `<div class="bubble me">${esc(m.content)}</div>`
        : `<div class="ai-out fb bubble">${mdLite(m.content)}</div>`).join('')
        + (pendingQ ? `<div class="bubble me">${esc(pendingQ)}</div>` : '')
        + (live ? `<div class="ai-out fb bubble">${mdLite(live)}</div>` : '')
        + (pending && !live ? `<div class="ai-out small muted bubble">${esc(pending)}</div>` : '')
        + (error ? `<div class="ai-out small err bubble">${esc(error)}</div>` : '');
      $('#chat-act').hidden = !convo.length;
    };
    const busy = on => {
      if (on) ask.dataset.busy = '1'; else delete ask.dataset.busy;
      ask.querySelectorAll('button').forEach(b => { b.disabled = on; });
    };
    let wasRunning = false;
    const showChat = j => {
      if (j.state === 'running') {
        busy(true); wasRunning = true;
        drawChat('Sto guardando il tuo diario…', '', j.args.q, j.progress || '');
        return;
      }
      busy(false);
      clearJob(CHAT);
      if (j.state === 'done') { convo = j.result; drawChat(); } else {
        ask.q.value ||= j.args.q;
        drawChat('', aiMsg(j.error));
      }
      if (wasRunning) $('#chat').lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    const send = q => {
      q = String(q || '').trim();
      if (!q || ask.dataset.busy) return;
      if (!ai.apiKey) return drawChat('', 'Inserisci una chiave AI gratuita nelle Impostazioni');
      ask.q.value = '';
      startJob(CHAT, CHAT, { q, day });
      watchJob(CHAT, ask, showChat);
    };
    ask.addEventListener('submit', e => { e.preventDefault(); send(ask.q.value); });
    $('#chips').addEventListener('click', e => { const q = e.target.closest('[data-q]')?.dataset.q; if (q) send(q); });
    $('#b-new').addEventListener('click', async () => { convo = []; await setSetting('nutritionChat', null); drawChat(); });
    drawChat();
    watchJob(CHAT, ask, showChat);

    resetForm();
    watchJob(EST, form, showEstimate);
  },
};
