import { all, getSetting, today } from '../db.js';

export default {
  title: 'Oggi',
  async render(el) {
    const [profile, body, meals] = await Promise.all([
      getSetting('profile', {}),
      all('bodyEntries'),
      all('meals'),
    ]);
    const last = body.filter(b => b.weight).at(-1);
    const todayMeals = meals.filter(m => m.date === today());
    const kcal = todayMeals.reduce((s, m) => s + (m.kcal || 0), 0);
    const prot = todayMeals.reduce((s, m) => s + (m.protein_g || 0), 0);
    const fmt = (v, t) => (t ? `${Math.round(v)} / ${t}` : Math.round(v));

    el.innerHTML = `
      ${profile.name ? '' : `<div class="card"><h2>Benvenuto 👋</h2>
        <p class="muted">Parti dalle <a href="#/impostazioni">Impostazioni</a>: profilo, obiettivi e chiave AI per la stima dei pasti.</p></div>`}
      <div class="card">
        <h2>Oggi</h2>
        <div class="grid2">
          <div class="stat"><div class="v">${fmt(kcal, profile.kcalTarget)}</div><div class="l">kcal</div></div>
          <div class="stat"><div class="v">${fmt(prot, profile.proteinTarget)}</div><div class="l">proteine (g)</div></div>
        </div>
      </div>
      <div class="card">
        <h2>Corpo</h2>
        <div class="grid2">
          <div class="stat"><div class="v">${last ? last.weight + ' kg' : '—'}</div><div class="l">ultimo peso${last ? ' · ' + last.date : ''}</div></div>
          <div class="stat"><div class="v">${last?.bodyFat ? last.bodyFat + '%' : '—'}</div><div class="l">massa grassa</div></div>
        </div>
      </div>`;
  },
};
