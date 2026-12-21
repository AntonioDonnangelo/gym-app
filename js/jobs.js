// Lavori AI che continuano anche se cambi scheda, cambi app o blocchi lo schermo.
// Ogni lavoro ha una chiave (es. "meal-estimate"): la vista lo avvia e, quando viene ridisegnata,
// lo ritrova (in corso o finito) e mostra il risultato. I lavori sono salvati in localStorage, così se il
// telefono chiude la pagina mentre è in background, alla riapertura ripartono da soli.
// La logica vera di ogni tipo di lavoro è registrata con defineJob dal modulo della vista.

const STORE = 'aiJobs';
const runners = {};          // tipo -> async (args, progress) => risultato
const jobs = new Map();      // chiave -> { kind, args, state: 'running'|'done'|'error', result, error, progress, listeners }

const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
function persist() {
  const out = {};
  for (const [key, j] of jobs) out[key] = { kind: j.kind, args: j.args, state: j.state, result: j.result, error: j.error };
  try { localStorage.setItem(STORE, JSON.stringify(out)); } catch { /* spazio pieno: pazienza */ }
}
const emit = j => [...j.listeners.values()].forEach(f => { try { f(j); } catch (e) { console.error(e); } });

export function defineJob(kind, fn) { runners[kind] = fn; }

function run(key, j) {
  j.state = 'running'; j.progress = null; j.error = null;
  persist();
  runners[j.kind](j.args, p => { j.progress = p; emit(j); })
    .then(r => { j.state = 'done'; j.result = r; })
    .catch(e => { j.state = 'error'; j.error = { message: String(e?.message || e), status: e?.status }; })
    .finally(() => { persist(); emit(j); });
}

// Avvia un lavoro; se ce n'è già uno in corso con la stessa chiave, restituisce quello.
export function startJob(key, kind, args) {
  const old = jobs.get(key);
  if (old?.state === 'running') return old;
  const j = { kind, args, listeners: old?.listeners || new Map() };
  jobs.set(key, j);
  run(key, j);
  return j;
}

export const getJob = key => jobs.get(key) || null;

// Il risultato è stato mostrato all'utente: il lavoro si può dimenticare.
export function clearJob(key) {
  const j = jobs.get(key);
  if (j?.state === 'running') return;
  jobs.delete(key);
  persist();
}

// Segue un lavoro finché l'elemento della vista è nella pagina (usa un elemento che viene ricreato a ogni
// render, così i vecchi render smettono da soli di ricevere aggiornamenti). cb(job) a ogni aggiornamento,
// e subito con lo stato attuale. Un elemento segue un lavoro una volta sola. Restituisce il lavoro (o null).
export function watchJob(key, el, cb) {
  const j = jobs.get(key);
  if (!j) return null;
  const f = job => {
    if (!el.isConnected || job.state !== 'running') j.listeners.delete(el);
    if (el.isConnected) cb(job);
  };
  j.listeners.set(el, f);
  f(j);
  return j;
}

// All'avvio dell'app: riprende i lavori che erano in corso quando la pagina è stata chiusa
// e ricarica quelli finiti ma non ancora visti.
export function resumeJobs() {
  for (const [key, d] of Object.entries(load())) {
    if (!runners[d.kind]) continue;
    const j = { ...d, listeners: new Map() };
    jobs.set(key, j);
    if (d.state === 'running') run(key, j);
  }
  persist();
}
