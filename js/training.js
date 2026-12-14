// Calcoli e testi per la sezione Allenamento.
//
// Sessione (store workouts):
// {id, date, title, duration (min), rpe (1-10), feel (1-5), sleep (ore), notes, createdAt, aiFeedback?,
//  items: [
//    {kind:'strength', name, equipment, note, sets:[{reps, weight, rpe}]},
//    {kind:'cardio',   name, distance (km), seconds, hr, note}
//  ]}

export const EXERCISES = [
  'Panca piana', 'Panca inclinata', 'Chest press', 'Croci ai cavi', 'Dip', 'Piegamenti',
  'Squat', 'Front squat', 'Leg press', 'Affondi', 'Bulgarian split squat', 'Hack squat',
  'Leg extension', 'Leg curl', 'Stacco da terra', 'Stacco rumeno', 'Hip thrust', 'Calf raise',
  'Trazioni', 'Lat machine', 'Pulley basso', 'Rematore con bilanciere', 'Rematore con manubrio', 'Face pull',
  'Military press', 'Lento avanti con manubri', 'Alzate laterali', 'Shoulder press',
  'Curl con bilanciere', 'Curl con manubri', 'Curl ai cavi', 'Pushdown ai cavi', 'French press', 'Plank', 'Crunch ai cavi',
];
export const EQUIPMENT = ['Bilanciere', 'Manubri', 'Macchina', 'Cavi', 'Multipower', 'Corpo libero', 'Kettlebell', 'Elastici', 'Bilanciere EZ'];
export const CARDIO = ['Corsa', 'Tapis roulant', 'Camminata', 'Bici', 'Cyclette', 'Ellittica', 'Vogatore', 'Nuoto', 'Altro'];
const PACE_TYPES = ['Corsa', 'Tapis roulant', 'Camminata', 'Nuoto'];
export const FEEL = ['😫', '😕', '😐', '🙂', '💪'];
export const FEEL_LABEL = ['Pessimo', 'Così così', 'Normale', 'Bene', 'Al top'];

export const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
export const exKey = it => (it.kind === 'cardio' ? `cardio|${norm(it.name)}` : `${norm(it.name)}|${norm(it.equipment)}`);

const n1 = v => (Math.round(v * 10) / 10).toLocaleString('it-IT');
export const kg = v => n1(v || 0);

// 1RM stimato (Epley); sopra le 12 ripetizioni la stima è poco affidabile
export const e1rm = s => (s.weight > 0 && s.reps > 0 ? s.weight * (1 + Math.min(s.reps, 12) / 30) : 0);
export const validSets = it => (it.sets || []).filter(s => s.reps > 0);

export function strengthStats(it) {
  const sets = validSets(it);
  return {
    sets: sets.length,
    reps: sets.reduce((a, s) => a + s.reps, 0),
    volume: sets.reduce((a, s) => a + s.reps * (s.weight || 0), 0),
    top: Math.max(0, ...sets.map(s => s.weight || 0)),
    e1rm: Math.max(0, ...sets.map(e1rm)),
    rpe: Math.max(0, ...sets.map(s => s.rpe || 0)),
  };
}

// "8/8/7 × 60 kg" oppure "8×60 · 6×65" se i carichi cambiano
export function setsText(it) {
  const sets = validSets(it);
  if (!sets.length) return 'nessuna serie';
  const ws = [...new Set(sets.map(s => s.weight || 0))];
  let t;
  if (ws.length === 1) t = `${sets.map(s => s.reps).join('/')} ${ws[0] ? `× ${kg(ws[0])} kg` : 'rip.'}`;
  else t = sets.map(s => `${s.reps}×${kg(s.weight)}`).join(' · ') + ' kg';
  const rpe = sets.filter(s => s.rpe).map(s => s.rpe);
  if (rpe.length) t += ` · RPE ${rpe.join('/')}`;
  return t;
}

// --- Cardio ---
export function parseTime(text) {
  const p = String(text || '').trim().replace(',', '.').split(/[:.']/).map(x => parseInt(x, 10));
  if (!p.length || p.some(x => !Number.isFinite(x) || x < 0)) return 0;
  if (p.length === 1) return p[0] * 60;
  if (p.length === 2) return p[0] * 60 + p[1];
  return p[0] * 3600 + p[1] * 60 + p[2];
}
export function fmtTime(sec) {
  if (!sec) return '';
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
export const usesPace = name => PACE_TYPES.includes(name);
// passo in minuti decimali per km (Nuoto: per 100 m)
export function pace(it) {
  if (!it.distance || !it.seconds) return 0;
  return it.name === 'Nuoto' ? it.seconds / 60 / (it.distance * 10) : it.seconds / 60 / it.distance;
}
export const speed = it => (it.distance && it.seconds ? it.distance / (it.seconds / 3600) : 0);
export const fmtPace = min => (min ? fmtTime(min * 60) : '—');

export function cardioText(it) {
  const parts = [];
  if (it.distance) parts.push(`${n1(it.distance)} km`);
  if (it.seconds) parts.push(fmtTime(it.seconds));
  if (it.distance && it.seconds) {
    parts.push(usesPace(it.name) ? `${fmtPace(pace(it))} ${it.name === 'Nuoto' ? '/100 m' : '/km'}` : `${n1(speed(it))} km/h`);
  }
  if (it.hr) parts.push(`FC ${it.hr}`);
  return parts.join(' · ') || '—';
}

export const itemText = it => (it.kind === 'cardio' ? `${it.name}: ${cardioText(it)}` :
  `${it.name}${it.equipment ? ` (${it.equipment})` : ''}: ${setsText(it)}`);

// Storico di un esercizio: [{date, id, item, w}] dal più recente
export function historyOf(workouts, key, excludeId = null) {
  const out = [];
  for (const w of workouts) {
    if (w.id === excludeId) continue;
    for (const it of w.items || []) if (exKey(it) === key) out.push({ date: w.date, id: w.id, item: it, w });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.w.createdAt || '').localeCompare(a.w.createdAt || '')));
}

export function sessionLine(w) {
  const q = [
    w.title, w.duration && `${w.duration} min`, w.rpe && `RPE sessione ${w.rpe}`,
    w.feel && `sensazioni ${FEEL_LABEL[w.feel - 1].toLowerCase()}`, w.sleep && `sonno ${n1(w.sleep)} h`,
  ].filter(Boolean).join(', ');
  return `${w.date}${q ? ` (${q})` : ''}\n${(w.items || []).map(it => `  - ${itemText(it)}${it.note ? ` [nota: ${it.note}]` : ''}`).join('\n')}${w.notes ? `\n  Note: ${w.notes}` : ''}`;
}

export const sessionVolume = w =>
  (w.items || []).filter(i => i.kind !== 'cardio').reduce((a, i) => a + strengthStats(i).volume, 0);
