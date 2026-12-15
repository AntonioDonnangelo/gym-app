// Muscoli allenati: da nome esercizio a muscoli primari/secondari, e carico per muscolo.
import { norm, validSets } from './training.js';

export const MUSCLES = [
  ['chest', 'Pettorali'], ['front_delts', 'Deltoidi anteriori'], ['side_delts', 'Deltoidi laterali'],
  ['rear_delts', 'Deltoidi posteriori'], ['biceps', 'Bicipiti'], ['triceps', 'Tricipiti'], ['forearms', 'Avambracci'],
  ['traps', 'Trapezio'], ['upper_back', 'Romboidi / alta schiena'], ['lats', 'Dorsali'], ['lower_back', 'Lombari'],
  ['abs', 'Addominali'], ['obliques', 'Obliqui'], ['glutes', 'Glutei'], ['quads', 'Quadricipiti'],
  ['hamstrings', 'Femorali'], ['adductors', 'Adduttori'], ['calves', 'Polpacci'],
];
export const MUSCLE_LABEL = Object.fromEntries(MUSCLES);
export const MUSCLE_IDS = MUSCLES.map(m => m[0]);

// Regole in ordine: vince la prima che corrisponde (le più specifiche prima).
// [espressione sul nome, primari, secondari]
const RULES = [
  [/stacco rumeno|rumeno|\brdl\b|romanian|gambe tese|stiff|good ?morning/, ['hamstrings', 'glutes'], ['lower_back', 'adductors', 'forearms']],
  [/stacco|deadlift|sumo/, ['glutes', 'lower_back'], ['hamstrings', 'quads', 'adductors', 'traps', 'forearms']],
  [/hip thrust|ponte|glute bridge|bridge/, ['glutes'], ['hamstrings', 'adductors']],
  [/kick ?back.*(glute|cavo)|slanci|abductor|abdutt|abduz/, ['glutes'], []],
  [/adductor|addutt|adduz/, ['adductors'], []],
  [/swing/, ['glutes', 'hamstrings'], ['lower_back', 'forearms']],
  [/iperestensio|hyperext|back ext|estensioni lomb|lombari/, ['lower_back'], ['glutes', 'hamstrings']],
  [/front squat|squat frontale|goblet/, ['quads'], ['glutes', 'abs', 'upper_back']],
  [/bulgar|split squat|affond|lunge|step ?up|pistol/, ['quads', 'glutes'], ['adductors', 'hamstrings']],
  [/pressa|leg press|hack|pendulum|belt squat/, ['quads', 'glutes'], ['adductors', 'hamstrings']],
  [/squat/, ['quads', 'glutes'], ['adductors', 'hamstrings', 'lower_back']],
  [/leg ext|estension.*gamb|leg extension/, ['quads'], []],
  [/leg curl|curl.*femor|femoral|nordic/, ['hamstrings'], ['calves']],
  [/calf|polpacc|calf raise|tibial/, ['calves'], []],
  [/pullover/, ['lats'], ['chest', 'triceps']],
  [/face ?pull|alzate post|reverse (fly|pec)|rear delt|croci (invers|post)|aperture post/, ['rear_delts'], ['upper_back', 'traps']],
  [/scrollat|shrug/, ['traps'], ['forearms']],
  [/tirat|upright row/, ['side_delts', 'traps'], ['front_delts', 'biceps']],
  [/croci|fly|pec ?deck|cable cross|crossover|butterfly/, ['chest'], ['front_delts']],
  [/panca inclin|inclin|incline/, ['chest', 'front_delts'], ['triceps']],
  [/close grip|presa stretta|jm press/, ['triceps'], ['chest', 'front_delts']],
  [/panca|bench|chest press|distension.*(petto|panca)|floor press|svend/, ['chest'], ['front_delts', 'triceps']],
  [/\bdip|parallele/, ['chest', 'triceps'], ['front_delts']],
  [/piegament|push ?up|flession/, ['chest'], ['triceps', 'front_delts', 'abs']],
  [/trazion|pull ?up|chin ?up|lat ?machine|pulldown|lat pull/, ['lats'], ['biceps', 'upper_back', 'rear_delts', 'forearms']],
  [/rematore|pulley|row|t ?bar|seal row|pendlay|vogatore|low row/, ['lats', 'upper_back'], ['biceps', 'rear_delts', 'forearms', 'lower_back']],
  [/alzate lat|lateral|laterali/, ['side_delts'], ['traps']],
  [/alzate front|front raise|frontali/, ['front_delts'], ['chest']],
  [/military|lento|shoulder press|overhead|\bohp\b|arnold|spinte|push press|distension.*(spall|manubri)/, ['front_delts'], ['side_delts', 'triceps', 'traps']],
  [/martello|hammer|curl invers|reverse curl/, ['biceps', 'forearms'], []],
  [/polsi|wrist|farmer|presa|grip/, ['forearms'], ['traps']],
  [/pushdown|push ?down|french|skull|tricip|kick ?back|estension|overhead ext|triceps/, ['triceps'], []],
  [/curl/, ['biceps'], ['forearms']],
  [/russian|obliq|side bend|woodchop|pallof|twist|plank lat|side plank/, ['obliques'], ['abs']],
  [/plank|crunch|addom|sit ?up|leg raise|alzate gamb|ab ?wheel|rollout|hollow|v ?up|knee raise|core/, ['abs'], ['obliques']],
];

// override: { [nome normalizzato]: {primary:[], secondary:[]} } scelti dall'utente
export function musclesOf(name, override = {}) {
  const n = norm(name);
  if (!n) return null;
  if (override[n]) return { ...override[n], custom: true };
  for (const [re, primary, secondary] of RULES) if (re.test(n)) return { primary, secondary, custom: false };
  return null;
}

// Carico per muscolo di una lista di elementi della sessione.
// Primari contano 1, secondari 0,5. metric: 'sets' (serie) o 'reps' (ripetizioni).
export function muscleLoad(items, override = {}, metric = 'sets') {
  const load = Object.fromEntries(MUSCLE_IDS.map(id => [id, 0]));
  const by = Object.fromEntries(MUSCLE_IDS.map(id => [id, new Map()])); // muscolo -> esercizio -> quota
  const unknown = new Set();
  for (const it of items) {
    if (it.kind === 'cardio') continue;
    const sets = validSets(it);
    if (!sets.length) continue;
    const m = musclesOf(it.name, override);
    if (!m) { unknown.add(it.name); continue; }
    const amount = metric === 'reps' ? sets.reduce((a, s) => a + s.reps, 0) : sets.length;
    const add = (id, f) => {
      load[id] += amount * f;
      by[id].set(it.name, (by[id].get(it.name) || 0) + amount * f);
    };
    m.primary.forEach(id => add(id, 1));
    m.secondary.filter(id => !m.primary.includes(id)).forEach(id => add(id, 0.5));
  }
  return { load, by, unknown: [...unknown] };
}

// 5 livelli di intensità, dal rosa chiaro al rosso scuro
export const HEAT = ['#f6c4c0', '#f19a92', '#e8675c', '#d63a2f', '#a81e16'];
export const BASE = '#59616d';

export function heatColor(v, max) {
  if (!v || !max) return BASE;
  const i = Math.min(HEAT.length - 1, Math.floor((v / max) * HEAT.length - 1e-9));
  return HEAT[Math.max(0, i)];
}
