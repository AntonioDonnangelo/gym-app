import { all, getSetting, today } from '../db.js';
import { weightAvg } from './body.js';
import { weekSummary } from './training.js';
import { FEEL } from '../training.js';

export default {
  title: 'Oggi',
  async render(el) {
    const [profile, body, meals, workouts] = await Promise.all([
      getSetting('profile', {}),
      all('bodyEntries'),
      all('meals'),
      all('workouts'),
    ]);
    const tw = weekSummary(workouts);
    const last = body.filter(b => b.weight).at(-1);
    const todayMeals = meals.filter(m => m.date === today());
    const kcal = todayMeals.reduce((s, m) => s + (m.kcal || 0), 0);
    const prot = todayMeals.reduce((s, m) => s + (m.protein_g || 0), 0);
    const avg7 = weightAvg(body, 7, 0), avgPrev = weightAvg(body, 7, 7);
    const r1 = v => (Math.round(v * 10) / 10).toLocaleString('it-IT');
    const delta = avg7 && avgPrev ? avg7 - avgPrev : null;
    const fmt = (v, t) => (t ? `${Math.round(v)} / ${t}` : Math.round(v));

    el.innerHTML = `
      ${profile.name ? '' : `<div class="card"><h2>Benvenuto 👋</h2>
        <p class="muted">Parti dalle <a href="#/impostazioni">Impostazioni</a>: profilo, obiettivi e chiave AI per la stima dei pasti.</p></div>`}
      <div class="card">
        <h2><a href="#/diario" style="color:inherit;text-decoration:none">Alimentazione di oggi ›</a></h2>
        <div class="grid2">
          ${[['kcal', 'kcal', profile.kcalTarget, ''], ['protein_g', 'proteine (g)', profile.proteinTarget, 'protein_g']].map(([k, l, t, cls]) => {
            const v = k === 'kcal' ? kcal : prot;
            return `<div class="stat"><div class="v">${fmt(v, t)}</div><div class="l">${l}${t ? ` · ${v <= t ? 'restano ' + Math.round(t - v) : 'oltre di ' + Math.round(v - t)}` : ''}</div>
              ${t ? `<div class="bar ${cls} ${k === 'kcal' && v > t * 1.05 ? 'over' : ''}" style="margin-top:6px"><i style="width:${Math.min(100, (v / t) * 100)}%"></i></div>` : ''}</div>`;
          }).join('')}
        </div>
        ${todayMeals.length ? '' : '<p class="small muted" style="margin-bottom:0"><a href="#/diario">Registra il primo pasto →</a></p>'}
      </div>
      <div class="card">
        <h2><a href="#/corpo" style="color:inherit;text-decoration:none">Corpo ›</a></h2>
        <div class="grid2">
          <div class="stat"><div class="v">${last ? r1(last.weight) + ' kg' : '—'}</div><div class="l">ultimo peso${last ? ' · ' + last.date.split('-').reverse().slice(0, 2).join('/') : ''}</div></div>
          <div class="stat"><div class="v">${avg7 ? r1(avg7) + ' kg' : '—'}</div><div class="l">media 7 gg${delta != null ? ` · ${delta > 0 ? '+' : delta < 0 ? '−' : '±'}${r1(Math.abs(delta))} vs sett. prima` : ''}</div></div>
        </div>
      </div>
      <div class="card">
        <h2><a href="#/allenamento" style="color:inherit;text-decoration:none">Allenamento ›</a></h2>
        <div class="grid2">
          <div class="stat"><div class="v">${tw.count}</div><div class="l">sessioni ultimi 7 gg</div></div>
          <div class="stat"><div class="v">${tw.last ? tw.last.date.split('-').reverse().slice(0, 2).join('/') : '—'}</div><div class="l">ultima${tw.last ? `${tw.last.title ? ' · ' + tw.last.title.replace(/[<>&"]/g, '') : ''}${tw.last.feel ? ' ' + FEEL[tw.last.feel - 1] : ''}` : ''}</div></div>
        </div>
      </div>`;
  },
};
