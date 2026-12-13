import { getSetting, setSetting, exportAll, importAll, wipeAll, all } from '../db.js';
import { PROVIDERS, getAiConfig, testConnection } from '../ai.js';
import { ACTIVITY, recompTargets } from '../nutrition.js';
import { weightAvg } from './body.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export default {
  title: 'Impostazioni',
  async render(el) {
    const p = await getSetting('profile', {});
    const ai = await getAiConfig();

    el.innerHTML = `
      <form class="card" id="f-profile">
        <h2>Profilo e obiettivi</h2>
        <label>Nome</label><input name="name" value="${esc(p.name)}">
        <div class="grid2">
          <div><label>Sesso</label><select name="sex">
            <option value="">—</option>
            <option value="M" ${p.sex === 'M' ? 'selected' : ''}>Uomo</option>
            <option value="F" ${p.sex === 'F' ? 'selected' : ''}>Donna</option></select></div>
          <div><label>Anno di nascita</label><input name="birthYear" type="number" inputmode="numeric" value="${esc(p.birthYear)}"></div>
          <div><label>Altezza (cm)</label><input name="height" type="number" inputmode="decimal" value="${esc(p.height)}"></div>
          <div><label>Peso obiettivo (kg)</label><input name="targetWeight" type="number" step="0.1" inputmode="decimal" value="${esc(p.targetWeight)}"></div>
        </div>
        <label>Livello di attività</label>
        <select name="activity">${ACTIVITY.map(a => `<option value="${a.v}" ${Number(p.activity || 1.375) === a.v ? 'selected' : ''}>${a.label}</option>`).join('')}</select>
        <h2 style="margin-top:16px">Obiettivi giornalieri</h2>
        <div class="grid2">
          <div><label>Calorie (kcal)</label><input name="kcalTarget" type="number" inputmode="numeric" value="${esc(p.kcalTarget)}"></div>
          <div><label>Proteine (g)</label><input name="proteinTarget" type="number" inputmode="numeric" value="${esc(p.proteinTarget)}"></div>
          <div><label>Carboidrati (g)</label><input name="carbsTarget" type="number" inputmode="numeric" value="${esc(p.carbsTarget)}"></div>
          <div><label>Grassi (g)</label><input name="fatTarget" type="number" inputmode="numeric" value="${esc(p.fatTarget)}"></div>
        </div>
        <div class="row"><button type="button" id="b-calc">Calcola per ricomposizione</button></div>
        <div class="msg small" id="m-calc"></div>
        <div class="row"><button class="primary">Salva</button></div>
        <div class="msg" id="m-profile"></div>
      </form>

      <form class="card" id="f-ai">
        <h2>AI: stima pasti e coach allenamento</h2>
        <p class="muted small">Modelli open gratuiti. Crea una chiave gratuita dal provider: resta solo su questo dispositivo.</p>
        <label>Provider</label>
        <select name="provider">${Object.entries(PROVIDERS)
          .map(([k, v]) => `<option value="${k}" ${ai.provider === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select>
        <p class="small" id="key-link"></p>
        <label>Chiave API</label><input name="apiKey" type="password" autocomplete="off" value="${esc(ai.apiKey)}">
        <label>Modello <span class="muted small">(vuoto = predefinito)</span></label><input name="model" id="ai-model" value="${esc(ai.model)}">
        <div id="custom-url"><label>URL base API</label><input name="baseUrl" placeholder="https://…/v1" value="${esc(ai.baseUrl)}"></div>
        <div class="row"><button class="primary">Salva</button><button type="button" id="ai-test">Prova connessione</button></div>
        <div class="msg" id="m-ai"></div>
      </form>

      <div class="card">
        <h2>Dati</h2>
        <p class="muted small">I dati sono salvati solo su questo dispositivo. Esporta un backup ogni tanto.</p>
        <div class="row">
          <button id="b-export">Esporta backup</button>
          <label class="btn" style="margin:0">Importa<input type="file" id="b-import" accept="application/json" hidden></label>
          <button class="danger" id="b-wipe">Cancella tutto</button>
        </div>
        <div class="msg" id="m-data"></div>
      </div>
      <p class="muted small" style="text-align:center">Palestra · v0.3</p>`;

    const $ = s => el.querySelector(s);
    const say = (id, text, ok = true) => { const m = $(id); m.textContent = text; m.className = 'msg ' + (ok ? 'ok' : 'err'); };
    const formObj = f => Object.fromEntries(new FormData(f));

    $('#f-profile').addEventListener('submit', async e => {
      e.preventDefault();
      const d = formObj(e.target);
      for (const k of ['birthYear', 'height', 'targetWeight', 'activity', 'kcalTarget', 'proteinTarget', 'carbsTarget', 'fatTarget']) d[k] = d[k] ? Number(d[k]) : null;
      await setSetting('profile', d);
      say('#m-profile', 'Salvato');
    });

    $('#b-calc').addEventListener('click', async () => {
      const f = $('#f-profile');
      const body = await all('bodyEntries');
      const weight = weightAvg(body, 7, 0) ?? body.filter(b => b.weight).at(-1)?.weight;
      const bf = [...body].reverse().find(b => b.bodyFat)?.bodyFat;
      const t = recompTargets({
        sex: f.sex.value, birthYear: Number(f.birthYear.value), height: Number(f.height.value),
        weight, bodyFat: bf, activity: Number(f.activity.value),
      });
      if (!t) return say('#m-calc', 'Servono sesso, anno di nascita, altezza e almeno un peso registrato in Corpo.', false);
      for (const k of ['kcalTarget', 'proteinTarget', 'carbsTarget', 'fatTarget']) f[k].value = t[k];
      say('#m-calc', `Fabbisogno stimato ~${t.tdee} kcal (peso ${Math.round(weight * 10) / 10} kg${bf ? `, ${bf}% grasso` : ''}). `
        + 'Obiettivo: leggero deficit (−12%) e proteine alte. Controlla e premi Salva; aggiusta dopo 2-3 settimane in base al peso medio.');
    });

    const aiForm = $('#f-ai');
    const syncProvider = () => {
      const prov = PROVIDERS[aiForm.provider.value];
      $('#custom-url').hidden = aiForm.provider.value !== 'custom';
      $('#ai-model').placeholder = prov.defaultModel;
      $('#key-link').innerHTML = prov.keyUrl ? `<a href="${prov.keyUrl}" target="_blank" rel="noopener">Ottieni una chiave gratuita →</a>` : '';
    };
    aiForm.provider.addEventListener('change', syncProvider);
    syncProvider();

    aiForm.addEventListener('submit', async e => {
      e.preventDefault();
      await setSetting('ai', formObj(aiForm));
      say('#m-ai', 'Salvato');
    });
    $('#ai-test').addEventListener('click', async () => {
      say('#m-ai', 'Provo…');
      try {
        const out = await testConnection(formObj(aiForm));
        say('#m-ai', `Funziona ✓ (risposta: "${out.slice(0, 40)}")`);
      } catch (err) {
        say('#m-ai', err.message, false);
      }
    });

    $('#b-export').addEventListener('click', async () => {
      const data = await exportAll();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = `palestra-backup-${data.exportedAt.slice(0, 10)}.json`;
      a.click();
      say('#m-data', 'Backup esportato (la chiave API non è inclusa)');
    });
    $('#b-import').addEventListener('change', async e => {
      try {
        await importAll(JSON.parse(await e.target.files[0].text()));
        say('#m-data', 'Backup importato');
      } catch (err) { say('#m-data', err.message, false); }
    });
    $('#b-wipe').addEventListener('click', async () => {
      if (!confirm('Cancellare tutti i dati su questo dispositivo?')) return;
      await wipeAll();
      location.hash = '#/home';
    });
  },
};
