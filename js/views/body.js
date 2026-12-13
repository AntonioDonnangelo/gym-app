import { all, put, remove, getSetting, today } from '../db.js';
import { lineChart, movingAverage } from '../chart.js';

// Campi di una misurazione (bodyEntries: una per data)
export const MEASURES = [
  { key: 'waist', label: 'Vita (ombelico)' },
  { key: 'chest', label: 'Petto' },
  { key: 'hips', label: 'Fianchi' },
  { key: 'arm', label: 'Braccio (contratto)' },
  { key: 'thigh', label: 'Coscia' },
  { key: 'calf', label: 'Polpaccio' },
  { key: 'neck', label: 'Collo' },
];
const NUM_FIELDS = ['weight', 'bodyFat', ...MEASURES.map(m => m.key)];

// Metriche disponibili nel grafico
const METRICS = [
  { key: 'weight', label: 'Peso', unit: 'kg', get: e => e.weight },
  { key: 'bodyFat', label: '% grasso', unit: '%', get: e => e.bodyFat },
  { key: 'lean', label: 'Massa magra', unit: 'kg', get: e => (e.weight && e.bodyFat ? e.weight * (1 - e.bodyFat / 100) : null) },
  { key: 'fat', label: 'Massa grassa', unit: 'kg', get: e => (e.weight && e.bodyFat ? (e.weight * e.bodyFat) / 100 : null) },
  ...MEASURES.map(m => ({ key: m.key, label: m.label.replace(/ \(.*/, ''), unit: 'cm', get: e => e[m.key] })),
];
const RANGES = [['30', '1M'], ['90', '3M'], ['180', '6M'], ['365', '1A'], ['0', 'Tutto']];

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, d = 1) => (v == null ? '—' : (Math.round(v * 10 ** d) / 10 ** d).toLocaleString('it-IT'));
const signed = (v, unit) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmt(Math.abs(v))} ${unit}`);
const fmtDate = d => new Date(d + 'T00:00:00').toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d.toLocaleDateString('sv-SE'); };

// Stima % grasso con il metodo US Navy (cm)
export function navyBodyFat({ sex, height, waist, neck, hips }) {
  if (!height || !waist || !neck) return null;
  let bf;
  if (sex === 'M') {
    if (waist <= neck) return null;
    bf = 495 / (1.0324 - 0.19077 * Math.log10(waist - neck) + 0.15456 * Math.log10(height)) - 450;
  } else if (sex === 'F') {
    if (!hips || waist + hips <= neck) return null;
    bf = 495 / (1.29579 - 0.35004 * Math.log10(waist + hips - neck) + 0.221 * Math.log10(height)) - 450;
  } else return null;
  return bf > 2 && bf < 70 ? Math.round(bf * 10) / 10 : null;
}

// Media del peso negli ultimi `days` giorni che terminano `offset` giorni fa
export function weightAvg(entries, days = 7, offset = 0) {
  const from = daysAgo(offset + days - 1), to = daysAgo(offset);
  const w = entries.filter(e => e.weight && e.date >= from && e.date <= to).map(e => e.weight);
  return w.length ? w.reduce((a, b) => a + b, 0) / w.length : null;
}

let ui = { metric: 'weight', range: '90', showAll: false };

export default {
  title: 'Corpo',
  async render(el) {
    const [entries, profile] = await Promise.all([all('bodyEntries'), getSetting('profile', {})]);
    let editing = null; // record in modifica

    el.innerHTML = `
      <form class="card" id="f-body" autocomplete="off">
        <h2 id="f-title">Nuova misurazione</h2>
        <div class="grid2">
          <div><label>Data</label><input name="date" type="date" required></div>
          <div><label>Peso (kg)</label><input name="weight" type="number" step="0.05" min="20" max="400" inputmode="decimal"></div>
        </div>
        <label>% massa grassa <span class="muted small">(opzionale)</span></label>
        <div class="inline">
          <input name="bodyFat" type="number" step="0.1" min="2" max="70" inputmode="decimal">
          <button type="button" id="b-navy" title="Stima con il metodo US Navy da vita, collo (e fianchi) e altezza">Stima</button>
        </div>
        <div class="msg small" id="m-navy"></div>
        <details id="d-measures">
          <summary>Misure (cm)</summary>
          <div class="grid2">${MEASURES.map(m => `<div><label>${m.label}</label>
            <input name="${m.key}" type="number" step="0.1" min="5" max="300" inputmode="decimal"></div>`).join('')}</div>
        </details>
        <label>Note</label><input name="note" maxlength="200" placeholder="es. a digiuno, dopo il bagno">
        <div class="row"><button class="primary">Salva</button><button type="button" id="b-cancel" hidden>Annulla</button></div>
        <div class="msg" id="m-body"></div>
      </form>
      <div id="summary"></div>
      <div class="card" id="c-chart">
        <h2>Andamento</h2>
        <div class="row tight">
          <select id="s-metric" aria-label="Metrica"></select>
          <div class="seg" id="s-range">${RANGES.map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`).join('')}</div>
        </div>
        <div id="chart"></div>
      </div>
      <div class="card"><h2>Storico</h2><div id="history"></div></div>`;

    const $ = s => el.querySelector(s);
    const form = $('#f-body');
    const say = (id, text, ok = true) => { const m = $(id); m.textContent = text; m.className = 'msg ' + (ok ? 'ok' : 'err'); };

    const fillForm = rec => {
      editing = rec;
      form.reset();
      form.date.value = rec?.date || today();
      for (const k of NUM_FIELDS) form[k].value = rec?.[k] ?? '';
      form.note.value = rec?.note ?? '';
      $('#f-title').textContent = rec ? 'Modifica misurazione' : 'Nuova misurazione';
      $('#b-cancel').hidden = !rec;
      $('#d-measures').open = !!rec && MEASURES.some(m => rec[m.key]);
      $('#m-navy').textContent = '';
    };

    const readForm = () => {
      const rec = { date: form.date.value };
      if (form.note.value.trim()) rec.note = form.note.value.trim();
      for (const k of NUM_FIELDS) {
        const v = parseFloat(form[k].value.replace(',', '.'));
        if (!Number.isNaN(v)) rec[k] = v;
      }
      return rec;
    };

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const rec = readForm();
      if (!NUM_FIELDS.some(k => rec[k] != null)) return say('#m-body', 'Inserisci almeno un valore', false);
      // una misurazione per data: se la data esiste già, aggiorno quella
      const sameDay = entries.find(x => x.date === rec.date && x.id !== editing?.id);
      if (sameDay && !editing) {
        Object.assign(rec, { ...sameDay, ...rec });
      } else if (sameDay && editing) {
        if (!confirm(`Esiste già una misurazione del ${fmtDate(rec.date)}. Sostituirla?`)) return;
        await remove('bodyEntries', sameDay.id);
      }
      if (editing) rec.id = editing.id;
      else if (sameDay) rec.id = sameDay.id;
      await put('bodyEntries', rec);
      const msg = editing || sameDay ? 'Misurazione aggiornata' : 'Salvato';
      await this.render(el);
      say('#m-body', msg);
    });

    $('#b-cancel').addEventListener('click', () => fillForm(null));

    $('#b-navy').addEventListener('click', () => {
      const r = readForm();
      // usa le misure della data, altrimenti le ultime registrate
      const lastWith = k => r[k] ?? [...entries].reverse().find(x => x[k])?.[k];
      const bf = navyBodyFat({ sex: profile.sex, height: profile.height, waist: lastWith('waist'), neck: lastWith('neck'), hips: lastWith('hips') });
      if (bf == null) {
        const need = profile.sex === 'F' ? 'vita, collo e fianchi' : 'vita e collo';
        say('#m-navy', `Servono sesso e altezza (in Impostazioni) e le misure ${need}.`, false);
        $('#d-measures').open = true;
        return;
      }
      form.bodyFat.value = bf;
      say('#m-navy', `Stima US Navy: ${fmt(bf)}% (indicativa, ±3-4%)`);
    });

    // --- Riepilogo ---
    const weights = entries.filter(e => e.weight);
    const last = weights.at(-1);
    const avg7 = weightAvg(entries, 7, 0), avgPrev = weightAvg(entries, 7, 7);
    const avg30ago = weightAvg(entries, 7, 28);
    const lastBf = [...entries].reverse().find(e => e.bodyFat && e.weight);
    const firstWaist = entries.find(e => e.waist), lastWaist = [...entries].reverse().find(e => e.waist);
    if (entries.length) {
      $('#summary').innerHTML = `<div class="card"><h2>Riepilogo</h2><div class="grid2">
        <div class="stat"><div class="v">${last ? fmt(last.weight) + ' kg' : '—'}</div><div class="l">ultimo peso${last ? ' · ' + esc(last.date.split('-').reverse().slice(0, 2).join('/')) : ''}</div></div>
        <div class="stat"><div class="v">${avg7 ? fmt(avg7) + ' kg' : '—'}</div><div class="l">media 7 giorni</div></div>
        <div class="stat"><div class="v">${avg7 && avgPrev ? signed(avg7 - avgPrev, 'kg') : '—'}</div><div class="l">vs settimana prima</div></div>
        <div class="stat"><div class="v">${avg7 && avg30ago ? signed(avg7 - avg30ago, 'kg') : '—'}</div><div class="l">in 4 settimane</div></div>
        ${lastBf ? `<div class="stat"><div class="v">${fmt(lastBf.weight * (1 - lastBf.bodyFat / 100))} kg</div><div class="l">massa magra · ${fmt(lastBf.bodyFat)}% grasso</div></div>` : ''}
        ${lastWaist ? `<div class="stat"><div class="v">${fmt(lastWaist.waist)} cm</div><div class="l">vita${firstWaist !== lastWaist ? ' · ' + signed(lastWaist.waist - firstWaist.waist, 'cm') + ' dall\'inizio' : ''}</div></div>` : ''}
      </div>${profile.targetWeight && avg7 ? `<p class="muted small">Obiettivo ${fmt(profile.targetWeight)} kg: mancano ${fmt(Math.abs(avg7 - profile.targetWeight))} kg.</p>` : ''}</div>`;
    }

    // --- Grafico ---
    const available = METRICS.filter(m => entries.some(e => m.get(e) != null));
    if (!available.length) $('#c-chart').hidden = true;
    if (!available.some(m => m.key === ui.metric)) ui.metric = available[0]?.key;
    $('#s-metric').innerHTML = available.map(m => `<option value="${m.key}" ${m.key === ui.metric ? 'selected' : ''}>${m.label}</option>`).join('');

    const drawChart = () => {
      const m = METRICS.find(x => x.key === ui.metric);
      if (!m) return;
      el.querySelectorAll('#s-range button').forEach(b => b.classList.toggle('active', b.dataset.v === ui.range));
      const series = entries.map(e => ({ date: e.date, value: m.get(e) })).filter(p => p.value != null);
      // media mobile calcolata su tutti i dati, poi tagliata sul periodo
      const avg = m.key === 'weight' ? movingAverage(series, 7) : null;
      const from = ui.range === '0' ? '' : daysAgo(Number(ui.range));
      const cut = arr => arr.filter(p => p.date >= from);
      lineChart($('#chart'), {
        points: cut(series),
        avg: avg && series.length > 2 ? cut(avg) : null,
        unit: m.unit,
        target: m.key === 'weight' ? profile.targetWeight ?? null : null,
      });
    };
    $('#s-metric').addEventListener('change', e => { ui.metric = e.target.value; drawChart(); });
    $('#s-range').addEventListener('click', e => { const v = e.target.dataset?.v; if (v) { ui.range = v; drawChart(); } });
    const card = $('#c-chart');
    let lastW = 0;
    const ro = new ResizeObserver(() => {
      if (!card.isConnected) return ro.disconnect();
      if (available.length && card.clientWidth !== lastW) { lastW = card.clientWidth; drawChart(); }
    });
    ro.observe(card);

    // --- Storico ---
    const list = [...entries].reverse();
    const shown = ui.showAll ? list : list.slice(0, 20);
    $('#history').innerHTML = list.length
      ? `<ul class="hist">${shown.map(e => `<li>
          <div class="h-main">
            <div><strong>${fmtDate(e.date)}</strong></div>
            <div>${[e.weight && `${fmt(e.weight, 2)} kg`, e.bodyFat && `${fmt(e.bodyFat)}% grasso`].filter(Boolean).join(' · ') || '<span class="muted">solo misure</span>'}</div>
            ${MEASURES.some(m => e[m.key]) ? `<div class="muted small">${MEASURES.filter(m => e[m.key]).map(m => `${m.label.replace(/ \(.*/, '')} ${fmt(e[m.key])}`).join(' · ')}</div>` : ''}
            ${e.note ? `<div class="muted small">${esc(e.note)}</div>` : ''}
          </div>
          <div class="h-act">
            <button type="button" data-edit="${esc(e.id)}" aria-label="Modifica">✏️</button>
            <button type="button" data-del="${esc(e.id)}" aria-label="Elimina">🗑️</button>
          </div></li>`).join('')}</ul>
        ${list.length > shown.length ? `<div class="row"><button type="button" id="b-all">Mostra tutte (${list.length})</button></div>` : ''}`
      : '<p class="muted">Ancora nessuna misurazione. Pesati possibilmente al mattino, a digiuno, dopo il bagno: la media dei 7 giorni farà il resto.</p>';

    $('#history').addEventListener('click', async e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'b-all') { ui.showAll = true; return this.render(el); }
      const rec = entries.find(x => x.id === (b.dataset.edit || b.dataset.del));
      if (!rec) return;
      if (b.dataset.edit) { fillForm(rec); form.scrollIntoView({ behavior: 'smooth' }); }
      else if (confirm(`Eliminare la misurazione del ${fmtDate(rec.date)}?`)) { await remove('bodyEntries', rec.id); this.render(el); }
    });

    fillForm(null);
  },
};
