// Archivio locale (IndexedDB). Tutti i dati restano sul dispositivo.
// Store pronti per i prossimi step:
//   settings     chiave/valore (profilo, obiettivi, configurazione AI)
//   bodyEntries  peso, % grasso, misure (uno per data)            -> step 2
//   meals        pasti del diario con stima kcal/proteine         -> step 3
//   workouts     sessioni di allenamento con esercizi/carichi     -> step 4

const DB_NAME = 'palestra';
const DB_VERSION = 1;
export const STORES = ['bodyEntries', 'meals', 'workouts'];

let dbPromise;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          const s = db.createObjectStore(name, { keyPath: 'id' });
          s.createIndex('date', 'date');
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const result = fn(t.objectStore(store));
    t.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
    t.onerror = () => reject(t.error);
  });
}

export const newId = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// Data locale in formato YYYY-MM-DD
export const today = () => new Date().toLocaleDateString('sv-SE');

// --- Impostazioni ---
export const getSetting = (key, fallback = null) =>
  tx('settings', 'readonly', s => s.get(key)).then(v => v ?? fallback);
export const setSetting = (key, value) => tx('settings', 'readwrite', s => s.put(value, key));

// --- Record generici (bodyEntries, meals, workouts) ---
export const put = (store, record) =>
  tx(store, 'readwrite', s => s.put({ id: newId(), date: today(), ...record }));
export const remove = (store, id) => tx(store, 'readwrite', s => s.delete(id));
export const all = async store => {
  const rows = await tx(store, 'readonly', s => s.getAll());
  return rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
};
export const byDate = (store, date) =>
  tx(store, 'readonly', s => s.index('date').getAll(date));

// --- Backup ---
export async function exportAll() {
  const settingsKeys = await tx('settings', 'readonly', s => s.getAllKeys());
  const settings = {};
  for (const k of settingsKeys) settings[k] = await getSetting(k);
  delete settings.ai; // la chiave API non finisce nei backup
  delete settings.workoutDraft; // bozza della sessione in corso
  const data = { app: 'palestra', version: DB_VERSION, exportedAt: new Date().toISOString(), settings };
  for (const name of STORES) data[name] = await all(name);
  return data;
}

export async function importAll(data) {
  if (data?.app !== 'palestra') throw new Error('File di backup non valido');
  for (const [k, v] of Object.entries(data.settings || {})) await setSetting(k, v);
  for (const name of STORES) for (const r of data[name] || []) await put(name, r);
}

export async function wipeAll() {
  for (const name of ['settings', ...STORES]) await tx(name, 'readwrite', s => s.clear());
}
