// Grafico a linee in SVG, senza librerie (funziona offline).
// lineChart(container, { points: [{date, value}], avg: [{date, value}]|null, unit, target, avgLabel })
//  - points: misurazioni (punti)
//  - avg: media mobile (linea); se assente la linea unisce i punti
//  - target: valore obiettivo (linea tratteggiata), opzionale
//  - fmt: formattazione dei valori (default numero con 1 decimale), es. passo 5:30

const NS = 'http://www.w3.org/2000/svg';
const DAY = 86400000;
const t = d => Date.parse(d + 'T00:00:00');
const fmtDate = d => { const [y, m, g] = d.split('-'); return `${g}/${m}/${y.slice(2)}`; };
const fmtNum = v => (Math.round(v * 10) / 10).toLocaleString('it-IT');

function niceTicks(min, max, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(s => s * mag).find(s => s >= raw);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return ticks;
}

function el(name, attrs = {}, parent) {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  parent?.appendChild(n);
  return n;
}

export function lineChart(container, opts) {
  container.innerHTML = '';
  container.classList.add('chart');
  const { points, avg, unit = '', target = null, avgLabel = 'Media 7 giorni', fmt = fmtNum } = opts;
  if (!points.length) {
    container.innerHTML = '<p class="muted small">Nessun dato in questo periodo.</p>';
    return;
  }
  const W = Math.max(container.clientWidth, 260);
  const H = 220;
  const pad = { l: 40, r: 12, t: 12, b: 26 };
  const line = avg || points;
  const values = [...points, ...(avg || [])].map(p => p.value);
  if (target != null) values.push(target);
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const y0 = ticks[0], y1 = ticks.at(-1);
  const x0 = t(points[0].date), x1 = Math.max(t(points.at(-1).date), x0 + DAY);
  const X = d => pad.l + ((t(d) - x0) / (x1 - x0)) * (W - pad.l - pad.r);
  const Y = v => pad.t + (1 - (v - y0) / (y1 - y0)) * (H - pad.t - pad.b);

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img',
    'aria-label': `Grafico: ${points.length} misurazioni` }, container);

  // griglia e asse Y
  for (const v of ticks) {
    el('line', { x1: pad.l, x2: W - pad.r, y1: Y(v), y2: Y(v), class: 'grid' }, svg);
    el('text', { x: pad.l - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'axis' }, svg).textContent = fmt(v);
  }
  // asse X: 2-4 date
  const nX = Math.min(4, points.length);
  const seen = new Set();
  for (let i = 0; i < nX; i++) {
    const p = points[Math.round((i * (points.length - 1)) / Math.max(nX - 1, 1))];
    if (seen.has(p.date)) continue;
    seen.add(p.date);
    const anchor = i === 0 ? 'start' : i === nX - 1 ? 'end' : 'middle';
    el('text', { x: X(p.date), y: H - 6, 'text-anchor': anchor, class: 'axis' }, svg).textContent = fmtDate(p.date);
  }
  // obiettivo
  if (target != null) {
    el('line', { x1: pad.l, x2: W - pad.r, y1: Y(target), y2: Y(target), class: 'target' }, svg);
    el('text', { x: W - pad.r, y: Y(target) - 5, 'text-anchor': 'end', class: 'axis' }, svg).textContent = `obiettivo ${fmt(target)}`;
  }
  // linea
  if (line.length > 1) {
    el('path', { d: line.map((p, i) => `${i ? 'L' : 'M'}${X(p.date).toFixed(1)},${Y(p.value).toFixed(1)}`).join(''),
      class: 'series' }, svg);
  }
  // punti
  for (const p of points) el('circle', { cx: X(p.date), cy: Y(p.value), r: avg ? 3 : 4, class: avg ? 'dot raw' : 'dot' }, svg);

  // hover: mirino + tooltip sul punto più vicino
  const cross = el('line', { y1: pad.t, y2: H - pad.b, class: 'cross', visibility: 'hidden' }, svg);
  const hi = el('circle', { r: 5, class: 'dot hi', visibility: 'hidden' }, svg);
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  container.appendChild(tip);
  const avgBy = new Map((avg || []).map(p => [p.date, p.value]));

  const show = clientX => {
    const r = svg.getBoundingClientRect();
    const mx = ((clientX - r.left) / r.width) * W;
    let best = points[0];
    for (const p of points) if (Math.abs(X(p.date) - mx) < Math.abs(X(best.date) - mx)) best = p;
    const x = X(best.date);
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
    hi.setAttribute('cx', x); hi.setAttribute('cy', Y(best.value)); hi.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const v = document.createElement('strong');
    v.textContent = `${fmt(best.value)} ${unit}`;
    const d = document.createElement('span');
    d.textContent = ' · ' + fmtDate(best.date);
    tip.append(v, d);
    if (avgBy.has(best.date)) {
      const a = document.createElement('div');
      a.className = 'muted';
      a.textContent = `${avgLabel}: ${fmt(avgBy.get(best.date))} ${unit}`;
      tip.append(a);
    }
    tip.hidden = false;
    const left = (x / W) * r.width;
    tip.style.left = Math.min(Math.max(left - tip.offsetWidth / 2, 0), r.width - tip.offsetWidth) + 'px';
  };
  const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); hi.setAttribute('visibility', 'hidden'); };
  svg.addEventListener('pointermove', e => show(e.clientX));
  svg.addEventListener('pointerdown', e => show(e.clientX));
  svg.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });

  // legenda solo se ci sono due elementi (punti + media)
  if (avg) {
    const lg = document.createElement('div');
    lg.className = 'legend small muted';
    lg.innerHTML = '<span><i class="k-dot"></i>Misurazioni</span><span><i class="k-line"></i></span>';
    lg.lastChild.append(avgLabel);
    container.appendChild(lg);
  }
}

// Media mobile su finestra temporale (default 7 giorni, inclusi quelli senza misura)
export function movingAverage(points, days = 7) {
  return points.map((p, i) => {
    const from = t(p.date) - (days - 1) * DAY;
    let s = 0, n = 0;
    for (let j = i; j >= 0 && t(points[j].date) >= from; j--) { s += points[j].value; n++; }
    return { date: p.date, value: s / n };
  });
}
