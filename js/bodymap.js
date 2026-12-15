// Figura del corpo (fronte e retro) in SVG, con i muscoli colorabili.
// Si disegna solo la metà sinistra (x < 100) e la si specchia.
import { BASE, MUSCLE_LABEL, muscleLoad, musclesOf, heatColor, HEAT, MUSCLES } from './muscles.js';

const INK = '#0b0d10';

// Sagoma di mezzo corpo, uguale davanti e dietro
const SILHOUETTE = `M100,54 L91,56 Q84,62 74,64 Q58,66 50,78 Q45,88 45,104 Q43,122 41,138 Q38,150 37,160
  Q34,180 31,204 Q27,210 24,222 Q24,234 28,238 Q32,236 34,226 Q36,232 38,232 Q40,218 41,206 Q46,186 50,166
  Q54,150 57,134 Q58,124 60,112 Q62,130 63,148 Q63,164 61,178 Q57,196 58,214 Q57,250 61,282 Q63,292 63,302
  Q60,322 64,346 Q67,364 69,378 Q62,388 66,392 L88,392 Q90,386 86,378 Q85,360 87,340 Q90,318 88,302
  Q90,290 92,280 Q96,252 97,230 L100,228 Z`;
const HEAD = `M100,6 Q84,6 83,26 Q83,40 89,47 Q92,54 100,55 Z`;

// [muscolo, path] per la metà sinistra
const FRONT = [
  ['traps', 'M91,58 Q84,63 74,66 L86,70 Q91,66 92,60 Z'],
  ['side_delts', 'M68,66 Q54,68 49,82 Q46,94 48,106 Q52,96 56,86 Q60,74 68,66 Z'],
  ['front_delts', 'M74,67 Q64,68 58,80 Q53,92 51,106 Q60,100 66,90 Q72,80 76,71 Z'],
  ['chest', 'M98,72 L80,71 Q70,78 66,92 Q65,104 72,110 Q86,116 98,110 Z'],
  ['biceps', 'M56,108 Q50,112 48,124 Q46,138 47,150 Q53,146 56,136 Q59,122 58,110 Z'],
  ['forearms', 'M46,156 Q40,166 37,182 Q34,196 33,206 L39,207 Q43,192 47,178 Q51,166 51,152 Z'],
  ['obliques', 'M85,116 Q74,116 68,114 Q66,132 66,150 Q66,170 70,184 Q78,194 86,200 Q84,160 85,116 Z'],
  ['abs', 'M88,116 L98,116 L98,134 L88,134 Z M88,137 L98,137 L98,154 L88,154 Z M88,157 L98,157 L98,174 L88,174 Z M88,177 L98,177 L98,206 Q92,202 88,196 Z'],
  ['quads', 'M80,208 Q66,206 62,218 Q59,242 62,264 Q65,280 71,290 Q74,262 75,240 Q77,222 80,208 Z M84,210 Q78,226 77,246 Q76,268 74,290 Q80,294 84,286 Q86,272 90,252 Q92,228 84,210 Z'],
  ['adductors', 'M97,226 Q92,222 89,232 Q87,248 90,266 Q94,250 97,236 Z'],
  ['calves', 'M68,304 Q62,318 64,336 Q66,350 71,358 Q74,338 74,320 Q73,308 68,304 Z M84,304 Q88,318 86,336 Q85,348 82,356 Q78,338 78,320 Q79,308 84,304 Z'],
];
const BACK = [
  ['traps', 'M100,50 L91,57 Q84,62 74,65 Q84,72 90,84 Q95,104 100,132 Z'],
  ['side_delts', 'M68,66 Q54,68 49,82 Q46,94 48,106 Q52,96 56,86 Q60,74 68,66 Z'],
  ['rear_delts', 'M74,67 Q64,68 58,80 Q53,92 51,106 Q62,100 70,90 Q76,82 78,72 Z'],
  ['upper_back', 'M88,84 Q80,76 76,78 Q70,86 68,98 Q76,104 88,106 Q93,100 92,92 Z'],
  ['lats', 'M93,110 Q80,110 68,104 Q64,118 64,136 Q66,156 74,168 Q84,176 94,176 Q91,146 93,110 Z'],
  ['lower_back', 'M99,138 L96,140 Q92,160 92,180 Q93,192 99,196 Z'],
  ['triceps', 'M58,108 Q51,110 48,122 Q46,138 47,152 Q53,148 56,138 Q59,124 58,110 Z'],
  ['forearms', 'M46,156 Q40,166 37,182 Q34,196 33,206 L39,207 Q43,192 47,178 Q51,166 51,152 Z'],
  ['glutes', 'M98,198 Q84,192 70,196 Q60,206 60,222 Q62,236 72,242 Q88,246 98,238 Z'],
  ['hamstrings', 'M74,248 Q64,248 62,262 Q62,280 68,294 L76,294 Q78,276 80,256 Z M84,250 Q94,250 95,262 Q94,280 88,294 L81,294 Q81,272 84,250 Z'],
  ['adductors', 'M97,242 Q92,248 92,258 Q94,266 96,270 Q98,256 97,242 Z'],
  ['calves', 'M75,300 Q65,304 63,320 Q63,338 70,352 Q75,346 76,332 Q77,314 75,300 Z M78,300 Q88,304 88,320 Q88,338 83,352 Q79,346 78,332 Q77,314 78,300 Z'],
];

const MIRROR = 'transform="matrix(-1 0 0 1 200 0)"';

function figure(parts, colors, label) {
  const half = `<path d="${SILHOUETTE}" fill="${INK}"/>` + parts.map(([id, d]) =>
    `<path d="${d}" fill="${colors[id] || BASE}" data-m="${id}"><title>${MUSCLE_LABEL[id]}</title></path>`).join('');
  return `<svg viewBox="20 0 160 400" role="img" aria-label="${label}">
    <path d="${HEAD}" fill="${INK}"/><path d="${HEAD}" fill="${INK}" ${MIRROR}/>
    <g stroke="${INK}" stroke-width="1.6" stroke-linejoin="round">${half}<g ${MIRROR}>${half}</g></g>
  </svg>`;
}

// colors: { idMuscolo: colore }
export function bodyMap(colors = {}) {
  return `<div class="bodymap">
    <figure>${figure(FRONT, colors, 'Fronte')}<figcaption>Fronte</figcaption></figure>
    <figure>${figure(BACK, colors, 'Retro')}<figcaption>Retro</figcaption></figure>
  </div>`;
}

// ---- Blocchi pronti per le viste ----

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = v => (Math.round(v * 10) / 10).toLocaleString('it-IT');
// soglie fisse per le serie settimanali (10–20 a settimana è il range tipico per l'ipertrofia)
const WEEK_STEPS = [1, 4, 7, 10, 15];
const stepColor = v => { let i = -1; WEEK_STEPS.forEach((s, j) => { if (v >= s) i = j; }); return i < 0 ? BASE : HEAT[i]; };

// Mappa di carico per una lista di esercizi.
// opts: { metric: 'sets'|'reps', weekly: true per usare le soglie fisse settimanali }
// weeks: divide i totali per avere la media settimanale (es. 30 giorni = 30/7 settimane)
export function loadMapHtml(items, override = {}, { metric = 'sets', weekly = false, weeks = 1 } = {}) {
  const { load, by, unknown } = muscleLoad(items, override, metric);
  if (weeks > 1) for (const k in load) { load[k] /= weeks; for (const [n, v] of by[k]) by[k].set(n, v / weeks); }
  const max = Math.max(0, ...Object.values(load));
  const useSteps = weekly && metric === 'sets';
  const colors = Object.fromEntries(Object.entries(load).map(([k, v]) => [k, useSteps ? stepColor(v) : heatColor(v, max)]));
  const unit = metric === 'reps' ? 'rip.' : 'serie';
  const rows = MUSCLES.filter(([id]) => load[id] > 0).sort((a, b) => load[b[0]] - load[a[0]]);
  const legend = useSteps
    ? `<div class="heat-legend small muted"><span>1</span>${HEAT.map((c, i) => `<i style="background:${c}" title="${WEEK_STEPS[i]}+"></i>`).join('')}<span>15+ serie</span></div>`
    : `<div class="heat-legend small muted"><span>meno</span>${HEAT.map(c => `<i style="background:${c}"></i>`).join('')}<span>più ${unit}</span></div>`;
  return `${bodyMap(colors)}${max ? legend : '<p class="small muted center">Nessun esercizio di forza in questo periodo.</p>'}
    ${rows.length ? `<ul class="mlist">${rows.map(([id, label]) => {
      const v = load[id];
      const ex = [...by[id]].sort((a, b) => b[1] - a[1]).map(([n]) => n);
      const warn = useSteps ? (v < 10 ? ' low' : v > 20 ? ' high' : ' ok') : '';
      return `<li><i style="background:${colors[id]}"></i><div><div class="ml-h"><span>${label}</span>
        <strong class="${warn}">${n1(v)} ${unit}${weeks > 1 ? '/sett.' : ''}</strong></div><div class="small muted">${esc(ex.join(', '))}</div></div></li>`;
    }).join('')}</ul>` : ''}
    ${useSteps && rows.length ? '<p class="small muted">Le serie dei muscoli secondari valgono ½. Per crescere servono di solito 10–20 serie a settimana per muscolo.</p>' : ''}
    ${unknown.length ? `<p class="small muted">Non riconosciuti: ${esc(unknown.join(', '))}. Puoi indicare i muscoli in <strong>Progressi</strong> → esercizio.</p>` : ''}`;
}

// Focus di un esercizio: primari scuri, secondari chiari (come una scheda esercizio)
export function focusHtml(name, override = {}) {
  const m = musclesOf(name, override);
  if (!m) return `<p class="small muted">Non so ancora quali muscoli lavora "${esc(name)}". Indicali qui sotto.</p>`;
  const colors = {};
  m.secondary.forEach(id => { colors[id] = HEAT[1]; });
  m.primary.forEach(id => { colors[id] = HEAT[4]; });
  const lab = ids => ids.map(id => `<div>${MUSCLES.find(x => x[0] === id)[1]}</div>`).join('') || '<div class="muted">—</div>';
  return `${bodyMap(colors)}
    <div class="grid2 focus-l small"><div><div class="muted"><i style="background:${HEAT[4]}"></i>Primari</div>${lab(m.primary)}</div>
      <div><div class="muted"><i style="background:${HEAT[1]}"></i>Secondari</div>${lab(m.secondary.filter(x => !m.primary.includes(x)))}</div></div>`;
}
