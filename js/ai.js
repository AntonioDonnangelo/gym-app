// Stima nutrizionale con modelli open gratuiti via API compatibili OpenAI.
// La chiave è dell'utente e resta solo sul dispositivo (IndexedDB).
import { getSetting } from './db.js';

export const PROVIDERS = {
  groq: {
    label: 'Groq (gratuito, veloce)',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    defaultModel: 'llama-3.3-70b-versatile',
  },
  openrouter: {
    label: 'OpenRouter (modelli :free)',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
  },
  gemini: {
    label: 'Google Gemini (piano gratuito)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-2.5-flash',
  },
  custom: { label: 'Altro (compatibile OpenAI)', baseUrl: '', keyUrl: '', defaultModel: '' },
};

export async function getAiConfig() {
  return getSetting('ai', { provider: 'groq', apiKey: '', model: '', baseUrl: '' });
}

function resolve(cfg) {
  const p = PROVIDERS[cfg.provider] || PROVIDERS.custom;
  return {
    baseUrl: (cfg.baseUrl || p.baseUrl).replace(/\/$/, ''),
    model: cfg.model || p.defaultModel,
    apiKey: cfg.apiKey,
  };
}

// Modelli di riserva (stesso provider) se il modello scelto è sovraccarico o ha finito la quota gratuita.
// Uso gli alias "latest" di Google, che puntano sempre a un modello attivo.
const BACKUP_MODELS = {
  gemini: ['gemini-flash-lite-latest', 'gemini-flash-latest'],
  groq: ['llama-3.1-8b-instant'],
};
const wait = ms => new Promise(r => setTimeout(r, ms));

// Messaggio breve in italiano al posto del JSON di errore del provider
function friendlyError(status, txt) {
  const msg = {
    400: 'Richiesta non accettata dal modello: controlla il nome del modello nelle Impostazioni',
    401: 'Chiave API non valida: controllala nelle Impostazioni',
    403: 'Chiave API non autorizzata per questo modello: controllala nelle Impostazioni',
    404: 'Modello non trovato: controlla il nome del modello nelle Impostazioni',
    429: 'Limite gratuito dell\'AI raggiunto per ora, riprova tra un minuto',
  }[status] || (status >= 500 ? 'Il servizio AI è sovraccarico in questo momento, riprova tra poco' : `Errore del servizio AI (${status})`);
  const e = new Error(msg);
  e.status = status;
  e.detail = String(txt || '').slice(0, 300);
  return e;
}

// Quanto "ragionamento" chiedere al modello. Due modalità:
// - 'fast' (stime, lettura allenamento, carichi): ragionamento al minimo, risposta molto più rapida.
// - 'deep' (coach, allenamento suggerito): ragionamento predefinito del modello, chiedendo anche il
//   riassunto dei "pensieri" da mostrare mentre lavora.
// Restituisce varianti del corpo della richiesta da provare in ordine: se il modello ne rifiuta una (400)
// passo alla successiva; l'ultima è sempre senza parametri extra.
function variantsFor(provider, model, think) {
  if (provider !== 'gemini' && !/gemini/i.test(model)) return [{}];
  if (think === 'deep') return [{ extra_body: { google: { thinking_config: { include_thoughts: true } } } }, {}];
  if (/gemini-2\.5-pro/i.test(model)) return [{ reasoning_effort: 'low' }, {}];
  if (/gemini-2\.5/i.test(model)) return [{ reasoning_effort: 'none' }, {}];
  return [{ reasoning_effort: 'minimal' }, { reasoning_effort: 'low' }, {}];
}
const rejectedVariant = new Map(); // "modello|modalità" -> indice della prima variante ancora da provare
const TIMEOUT_MS = { fast: 45000, deep: 120000 };

// Separa i "pensieri" dalla risposta. Gemini (compatibilità OpenAI) li mette nel testo tra <thought>…</thought>,
// altri provider in un campo a parte (reasoning_content / reasoning).
function splitThoughts(raw) {
  let thought = '', answer = '', rest = raw;
  for (;;) {
    const a = rest.indexOf('<thought>');
    if (a < 0) { answer += rest; break; }
    answer += rest.slice(0, a);
    const b = rest.indexOf('</thought>', a);
    if (b < 0) { thought += rest.slice(a + 9); break; }
    thought += rest.slice(a + 9, b) + '\n';
    rest = rest.slice(b + 10);
  }
  return { thought: thought.trim(), answer: answer.trim() };
}

// Legge una risposta in streaming (SSE) e chiama onText(risposta, pensieri) con il testo accumulato finora.
// onData() a ogni pezzo ricevuto (serve a capire se la connessione è ancora viva).
async function readStream(res, onText, onData) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', raw = '', extra = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    onData();
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const payload = t.slice(5).trim();
      if (payload === '[DONE]') continue;
      let delta;
      try { delta = JSON.parse(payload).choices?.[0]?.delta; } catch { continue; } // riga di servizio
      if (!delta) continue;
      const r = delta.reasoning_content || delta.reasoning;
      if (typeof r === 'string') extra += r;
      if (typeof delta.content === 'string') {
        // alcuni provider marcano i pezzi di ragionamento invece di usare i tag
        if (delta.extra_content?.google?.thought) extra += delta.content; else raw += delta.content;
      }
      if (onText) {
        const sp = splitThoughts(raw);
        onText(sp.answer, (extra + '\n' + sp.thought).trim());
      }
    }
  }
  const sp = splitThoughts(raw);
  return { text: sp.answer, thoughts: (extra + '\n' + sp.thought).trim() };
}

// --- App in secondo piano ---
// Sul telefono, quando cambi app, il sistema sospende la pagina e spesso chiude le connessioni aperte:
// la richiesta all'AI muore senza errore o con "Failed to fetch". Tengo traccia di quando la pagina
// torna visibile per far ripartire da sola la richiesta, invece di lasciarla bloccata.
const hasDoc = typeof document !== 'undefined';
const isHidden = () => hasDoc && document.visibilityState === 'hidden';
const whenVisible = () => isHidden()
  ? new Promise(r => { const f = () => { if (!isHidden()) { document.removeEventListener('visibilitychange', f); r(); } }; document.addEventListener('visibilitychange', f); })
  : Promise.resolve();
const STALE_MS = 6000;  // tornato nell'app: se in questo tempo non arriva niente, la connessione è morta
const MAX_RESUMES = 3;

async function callOnce({ baseUrl, model, apiKey, provider }, messages, { json, onText, think }) {
  const variants = variantsFor(provider, model, think);
  const gemini3 = /gemini/i.test(model) && !/gemini-[12]\./i.test(model);
  const key = `${model}|${think}`;
  let resumes = 0;
  for (let k = rejectedVariant.get(key) || 0; k < variants.length; k++) {
    // Google sconsiglia di cambiare la temperatura sui Gemini 3+ (può rallentare o far ripetere il modello)
    const body = { model, messages, ...(gemini3 ? {} : { temperature: 0.2 }), ...variants[k], stream: true };
    if (json) body.response_format = { type: 'json_object' };
    const ctrl = new AbortController();
    let why = '', wasHidden = isHidden(), lastData = Date.now(), staleTimer = null;
    const abort = reason => { if (!why) { why = reason; ctrl.abort(); } };
    let visibleAt = 0;
    // un timeout che scatta in background (o appena tornati) non è colpa del modello: riparto
    const onTimeout = () => abort(isHidden() || Date.now() - visibleAt < 3000 ? 'stale' : 'timeout');
    let timer = setTimeout(onTimeout, TIMEOUT_MS[think] || TIMEOUT_MS.fast);
    const onVis = () => {
      if (isHidden()) { wasHidden = true; return; }
      // di nuovo in primo piano: il tempo passato in background non conta per il timeout
      const back = visibleAt = Date.now();
      clearTimeout(timer);
      timer = setTimeout(onTimeout, TIMEOUT_MS[think] || TIMEOUT_MS.fast);
      clearTimeout(staleTimer);
      staleTimer = setTimeout(() => { if (lastData < back) abort('stale'); }, STALE_MS);
    };
    if (hasDoc) document.addEventListener('visibilitychange', onVis);
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      lastData = Date.now();
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        // parametro di ragionamento non accettato da questo modello: provo la variante successiva
        if (res.status === 400 && k < variants.length - 1 && /reason|think|effort|budget|level|extra_body|include|unknown|invalid/i.test(txt)) {
          rejectedVariant.set(key, k + 1);
          continue;
        }
        throw friendlyError(res.status, txt);
      }
      if (res.body && /event-stream/i.test(res.headers.get('content-type') || '')) {
        return await readStream(res, onText, () => { lastData = Date.now(); });
      }
      const data = await res.json();
      const msg = data.choices?.[0]?.message || {};
      const sp = splitThoughts(String(msg.content ?? ''));
      return { text: sp.answer, thoughts: [msg.reasoning_content || msg.reasoning || '', sp.thought].join('\n').trim() };
    } catch (e) {
      if (e.status) throw e;
      // connessione interrotta mentre l'app era in background: aspetto che torni visibile e riparto
      if ((why === 'stale' || (wasHidden && why !== 'timeout') || (wasHidden && isHidden())) && resumes < MAX_RESUMES) {
        resumes++;
        await whenVisible();
        k--; // stessa variante
        continue;
      }
      if (why === 'timeout') {
        const t = new Error('Il servizio AI non ha risposto in tempo, riprova');
        t.status = 504; // trattato come sovraccarico: passa al modello di riserva
        throw t;
      }
      throw new Error('Connessione al servizio AI non riuscita (sei offline?)');
    } finally {
      clearTimeout(timer); clearTimeout(staleTimer);
      if (hasDoc) document.removeEventListener('visibilitychange', onVis);
    }
  }
  throw new Error('Richiesta non accettata dal modello: controlla il nome del modello nelle Impostazioni');
}

// onText(risposta, pensieri): se presente, la risposta arriva in streaming e si può mostrare mentre si scrive.
// think: 'fast' | 'deep' (vedi variantsFor). full: restituisce {text, thoughts} invece del solo testo.
export async function chat(messages, { json = false, cfg, onText, think = 'fast', full = false } = {}) {
  cfg = cfg || (await getAiConfig());
  const main = { ...resolve(cfg), provider: cfg.provider };
  if (!main.apiKey) throw new Error('Inserisci la chiave API nelle Impostazioni');
  if (!main.baseUrl || !main.model) throw new Error('Configura URL e modello nelle Impostazioni');
  const models = [main.model, ...(BACKUP_MODELS[cfg.provider] || []).filter(m => m !== main.model)];
  let last;
  for (const [i, model] of models.entries()) {
    // sul modello principale riprovo una volta dopo una breve pausa (i sovraccarichi di solito durano poco)
    for (let attempt = 0; attempt < (i === 0 ? 2 : 1); attempt++) {
      let started = false;
      const cb = onText && ((t, th) => { started = true; onText(t, th); });
      try {
        const out = await callOnce({ ...main, model }, messages, { json, onText: cb, think });
        return full ? out : out.text;
      } catch (e) {
        last = e;
        const busy = e.status === 429 || e.status >= 500;
        if (!busy || started) throw e;
        if (attempt === 0 && i === 0 && e.status !== 429 && e.status !== 504) await wait(1000); else break;
      }
    }
  }
  throw last;
}

export async function testConnection(cfg) {
  const out = await chat([{ role: 'user', content: 'Rispondi solo con: ok' }], { cfg });
  return out.trim();
}

// Estrae il primo oggetto JSON dalla risposta (alcuni modelli aggiungono testo o ```json).
export function parseJson(text) {
  const t = String(text).replace(/```(?:json)?/gi, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('Risposta AI non valida, riprova');
  return JSON.parse(t.slice(a, b + 1));
}

// Chiamata che deve restituire JSON. Alcuni modelli/provider non supportano response_format: riprovo senza.
// opts.think 'deep' + opts.onThought(pensieri): mostra il ragionamento del modello mentre lavora.
// Restituisce il JSON; se ci sono pensieri li aggiunge in _thoughts.
async function chatJson(sys, user, { think = 'fast', onThought } = {}) {
  const msgs = [{ role: 'system', content: sys }, { role: 'user', content: user }];
  const opts = { think, full: true, onText: onThought && ((_, th) => { if (th) onThought(th); }) };
  let out;
  try {
    out = await chat(msgs, { ...opts, json: true });
  } catch (e) {
    if (e.status !== 400 && e.status !== 422) throw e;
    out = await chat(msgs, opts);
  }
  const data = parseJson(out.text);
  if (out.thoughts) data._thoughts = out.thoughts.slice(0, 6000);
  return data;
}

const num = v => {
  const n = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : 0;
};

// Nome del pasto normalizzato (Colazione/Pranzo/Spuntino/Cena) o null
export function mealName(v) {
  const t = String(v || '').toLowerCase();
  if (/colaz/.test(t)) return 'Colazione';
  if (/pranz/.test(t)) return 'Pranzo';
  if (/spunt|merend|snack/.test(t)) return 'Spuntino';
  if (/cena/.test(t)) return 'Cena';
  return null;
}

// Diario: testo libero -> voci con kcal, proteine, carboidrati e grassi.
export async function estimateMeal(text, mealType = '') {
  const sys = `Sei un nutrizionista esperto di cucina italiana. Stima i valori nutrizionali di ciò che l'utente ha mangiato.
Regole:
- Separa ogni alimento in una voce. Se manca la quantità usa una porzione tipica italiana e scrivila (es. "80 g crudi", "1 vasetto 150 g").
- Pasta, riso e cereali: se non specificato, considera il peso a crudo. Considera condimenti e olio di cottura se plausibili e indicalo.
- Usa valori medi da tabelle nutrizionali (CREA/USDA). Non inventare marche.
- I nomi delle voci in italiano.
- Se il testo indica pasti diversi (es. "colazione: …", "a pranzo …", "spuntino …", "merenda …", "cena: …"), assegna a ogni voce il suo pasto nel campo "meal" con uno di: "Colazione", "Pranzo", "Spuntino", "Cena" (merenda = "Spuntino"). Se il testo non indica il pasto, usa "meal": null.
Rispondi SOLO con JSON in questo formato:
{"items":[{"name":string,"quantity":string,"meal":string|null,"kcal":number,"protein_g":number,"carbs_g":number,"fat_g":number}],"notes":string}
In "notes" metti in una frase le ipotesi principali fatte (porzioni, condimenti).`;
  const user = mealType ? `Pasto selezionato (usalo solo per le voci senza un pasto indicato nel testo): ${mealType}\n${text}` : text;
  const data = await chatJson(sys, user);
  const items = (Array.isArray(data.items) ? data.items : []).map(i => ({
    name: String(i.name || i.nome || 'Alimento').slice(0, 80),
    quantity: String(i.quantity || i.quantita || '').slice(0, 40),
    meal: mealName(i.meal || i.pasto),
    kcal: Math.round(num(i.kcal)),
    protein_g: num(i.protein_g), carbs_g: num(i.carbs_g), fat_g: num(i.fat_g),
  }));
  if (!items.length) throw new Error('L\'AI non ha riconosciuto alimenti: prova a descrivere meglio il pasto');
  return { items, notes: String(data.notes || '').slice(0, 300) };
}

// --- Allenamento ---
const COACH = `Sei un preparatore atletico esperto di ipertrofia e ricomposizione corporea (perdere grasso mantenendo o aumentando la massa muscolare, in leggero deficit calorico).
Ragiona su progressione a doppia progressione (prima le ripetizioni nel range, poi il carico), RPE/RIR, recupero, volume settimanale per gruppo muscolare, sonno e proteine.
Sii concreto e sintetico, in italiano, dai del tu. Non inventare dati che non ci sono: se mancano informazioni dillo.`;

const strList = (v, n = 5) => (Array.isArray(v) ? v : v ? [v] : []).map(x => String(x).slice(0, 300)).filter(Boolean).slice(0, n);

// Suggerimento di carico per un esercizio, a partire dallo storico.
// Risposta: {decision: 'aumenta'|'mantieni'|'riduci', weight, reps, sets, reason}
export async function suggestLoad(context) {
  const sys = `${COACH}
Devi decidere il carico per la PROSSIMA sessione di un esercizio, guardando le ultime sessioni.
Regole indicative: se nell'ultima sessione tutte le serie hanno raggiunto il limite alto del range di ripetizioni con RPE ≤ 8 (o 2+ ripetizioni in riserva), aumenta (2,5 kg bilanciere/multipower, 1-2 kg manubri, il passo minimo della macchina). Se le ripetizioni calano molto tra le serie o RPE ≥ 9,5 con poche ripetizioni, mantieni o riduci. In deficit calorico privilegia la qualità e mantenere la forza.
Rispondi SOLO con JSON:
{"decisione":"aumenta"|"mantieni"|"riduci","carico_kg":number,"ripetizioni":string,"serie":number,"motivo":string}
"ripetizioni" è l'obiettivo, es. "8-10". "motivo": massimo 2 frasi.`;
  const d = await chatJson(sys, context);
  const dec = String(d.decisione || d.decision || '').toLowerCase();
  return {
    decision: ['aumenta', 'mantieni', 'riduci'].includes(dec) ? dec : 'mantieni',
    weight: num(d.carico_kg ?? d.weight),
    reps: String(d.ripetizioni ?? d.reps ?? '').slice(0, 20),
    sets: Math.round(num(d.serie ?? d.sets)),
    reason: String(d.motivo || d.reason || '').slice(0, 400),
  };
}

// Feedback generale sull'allenamento (con dati di corpo e alimentazione come contesto).
// Risposta: {summary, good[], improve[], next[]}
export async function trainingFeedback(context, focus = 'generale', onThought) {
  const sys = `${COACH}
Analizza i dati dell'utente e dai un feedback ${focus === 'sessione' ? "sulla sessione indicata, confrontandola con le precedenti" : 'sulle ultime settimane di allenamento'}.
Collega allenamento, andamento del corpo e alimentazione quando i dati ci sono.
Rispondi SOLO con JSON:
{"valutazione":string,"punti_forza":[string],"da_migliorare":[string],"prossimi_passi":[string]}
"valutazione": 2-3 frasi. Le liste: massimo 4 voci brevi ciascuna, con numeri concreti (carichi, serie, grammi) quando possibile.`;
  const d = await chatJson(sys, context, { think: 'deep', onThought });
  const out = {
    thoughts: d._thoughts || '',
    summary: String(d.valutazione || d.summary || '').slice(0, 800),
    good: strList(d.punti_forza || d.good),
    improve: strList(d.da_migliorare || d.improve),
    next: strList(d.prossimi_passi || d.next),
  };
  if (!out.summary && !out.good.length && !out.improve.length) throw new Error('Risposta AI vuota, riprova');
  return out;
}

// Allenamento: testo libero -> esercizi con serie/ripetizioni/kg e attività cardio.
// known: [{name, equipment}] esercizi già usati, per riusare gli stessi nomi (lo storico resta unito).
export async function parseWorkout(text, known = [], cardioTypes = []) {
  const sys = `Trasformi la descrizione di un allenamento in palestra in dati strutturati. Testo in italiano, spesso abbreviato.
Notazioni comuni: "3x12 29kg" = 3 serie da 12 ripetizioni con 29 kg; "12-10-8 a 30/35/40" = serie con carichi diversi; "4x8 @RPE8"; "corpo libero" = kg 0; "+10kg" alle trazioni = zavorra 10 kg.
Regole:
- Un elemento per esercizio. Espandi le serie: "3x12 29kg" -> 3 voci {"ripetizioni":12,"kg":29}.
- "esercizio": nome standard italiano con iniziale maiuscola (es. "Lat machine", "Panca piana", "Leg press"). Se corrisponde a uno degli esercizi già usati dall'utente, usa ESATTAMENTE quel nome e quell'attrezzo.
- "attrezzo": Bilanciere, Manubri, Macchina, Cavi, Multipower, Corpo libero, Kettlebell, oppure il macchinario specifico se indicato (es. "Leg press 45°"). Per lat machine, leg press, chest press ecc. usa "Macchina" se non specificato. Stringa vuota se non deducibile.
- Cardio (corsa, bici, tapis roulant...): tipo "cardio", "attivita" tra: ${cardioTypes.join(', ') || 'Corsa, Bici, Camminata, Altro'}; distanza in km, tempo come "mm:ss" o "h:mm:ss".
- Non inventare numeri che non ci sono: se manca un valore metti 0.
- "nota": dettagli utili non numerici (es. "presa stretta", "ultima serie a cedimento"), altrimenti "".
Rispondi SOLO con JSON:
{"items":[{"tipo":"forza","esercizio":string,"attrezzo":string,"serie":[{"ripetizioni":number,"kg":number,"rpe":number}],"nota":string} | {"tipo":"cardio","attivita":string,"distanza_km":number,"tempo":string,"fc":number,"nota":string}]}`;
  const ex = known.slice(0, 80).map(k => `${k.name}${k.equipment ? ` | ${k.equipment}` : ''}`).join('\n');
  const data = await chatJson(sys, `${ex ? `Esercizi già usati (nome | attrezzo):\n${ex}\n\n` : ''}Allenamento:\n${text}`);
  return Array.isArray(data.items) ? data.items : [];
}

// --- Analisi dell'alimentazione (domande libere sul diario) ---
// context: dati del diario in testo; history: [{role:'user'|'assistant', content}] della conversazione in corso.
// Risposta in testo semplice con un markdown minimo (elenchi "- " e **grassetto**).
export async function nutritionChat(context, history, onText) {
  const sys = `Sei un nutrizionista sportivo esperto di cucina italiana e di ricomposizione corporea (perdere grasso mantenendo o aumentando la massa muscolare, in leggero deficit calorico con proteine alte).
Rispondi alle domande dell'utente sul suo diario alimentare usando SOLO i dati qui sotto. Dai del tu, in italiano, concreto e sintetico (massimo 150 parole salvo richiesta diversa).
Regole:
- Ragiona su quanto manca agli obiettivi del giorno in base all'ora attuale e ai pasti ancora da fare; per la settimana guarda medie, costanza, giorni sopra o sotto e distribuzione delle proteine.
- Se chiede cosa mangiare, proponi 1-2 opzioni con alimenti comuni in Italia, quantità in grammi e kcal/proteine stimate, che chiudano il gap senza sforare.
- Considera l'allenamento del giorno se c'è (più carboidrati attorno all'allenamento).
- I valori del diario sono stime: non essere pignolo su differenze piccole (±5%).
- Se mancano dati (pasti non registrati, obiettivi non impostati) dillo in una frase.
- Formato: frasi brevi, elenchi con "- ", grassetto con **testo**. Niente tabelle né titoli.

DATI DELL'UTENTE
${context}`;
  const out = await chat([{ role: 'system', content: sys }, ...history.slice(-10)], { onText });
  const text = String(out || '').trim();
  if (!text) throw new Error('Risposta AI vuota, riprova');
  return text.slice(0, 4000);
}

// --- Suggerimento allenamento ---
// context: dati dell'utente in testo (storico, muscoli, corpo, alimentazione); request: cosa vuole fare oggi.
// Risposta: {title, reason, items:[{name, equipment, sets, reps, weight, rpe, rest, note}], notes}
export async function suggestWorkout(context, request, onThought) {
  const sys = `${COACH}
Devi proporre l'allenamento di OGGI, con esercizi, serie, ripetizioni e carico per ognuno, basandoti su quello che l'utente ha fatto.
Regole:
- Scegli i muscoli da allenare guardando quando sono stati allenati l'ultima volta e il volume settimanale (10-20 serie a settimana per muscolo, almeno 48 ore di recupero per un muscolo allenato pesante). Se l'utente indica cosa vuole allenare, rispettalo.
- Preferisci gli esercizi che l'utente fa già (usa ESATTAMENTE lo stesso nome e attrezzo dello storico), così può confrontare i progressi. Aggiungi esercizi nuovi solo se servono a coprire un muscolo trascurato.
- Per gli esercizi con storico, il carico segue la doppia progressione: se l'ultima volta ha chiuso tutte le serie al limite alto del range con margine, aumenta di poco (2,5 kg bilanciere, 1-2 kg manubri, il passo minimo della macchina); altrimenti stesso carico puntando a 1-2 ripetizioni in più. Per gli esercizi nuovi metti carico 0 e scrivi nella nota come sceglierlo (es. "carico con cui fai 10 ripetizioni lasciandone 2").
- Ricomposizione in deficit: volume moderato, multiarticolari pesanti 6-10 ripetizioni, complementari 10-15, RPE 7-9.
- Rispetta la durata indicata (circa 4-6 esercizi per 60 minuti).
- Se nelle note recenti ci sono dolori o fastidi, evita gli esercizi che li peggiorano e dillo.
Rispondi SOLO con JSON:
{"titolo":string,"motivo":string,"esercizi":[{"esercizio":string,"attrezzo":string,"serie":number,"ripetizioni":string,"carico_kg":number,"rpe":number,"recupero":string,"nota":string}],"consigli":string}
"titolo": breve, es. "Pull + braccia". "motivo": 1-2 frasi sul perché di questa scelta oggi. "ripetizioni": es. "8-10". "recupero": es. "2 min". "nota": breve, opzionale (es. "+1 rip. rispetto all'ultima volta"). "consigli": 1-2 frasi per la sessione (riscaldamento, cosa curare).`;
  const d = await chatJson(sys, `RICHIESTA DI OGGI: ${request}\n\n${context}`, { think: 'deep', onThought });
  const list = Array.isArray(d.esercizi) ? d.esercizi : Array.isArray(d.items) ? d.items : [];
  const items = list.map(x => ({
    name: String(x.esercizio || x.exercise || x.name || '').trim().slice(0, 60),
    equipment: String(x.attrezzo || x.equipment || '').trim().slice(0, 60),
    sets: Math.min(10, Math.round(num(x.serie ?? x.sets))),
    reps: String(x.ripetizioni ?? x.reps ?? '').slice(0, 20),
    weight: num(x.carico_kg ?? x.weight),
    rpe: num(x.rpe),
    rest: String(x.recupero ?? x.rest ?? '').slice(0, 20),
    note: String(x.nota || x.note || '').slice(0, 200),
  })).filter(x => x.name).slice(0, 10);
  if (!items.length) throw new Error('L\'AI non ha proposto esercizi, riprova');
  return {
    title: String(d.titolo || d.title || 'Allenamento suggerito').slice(0, 60),
    thoughts: d._thoughts || '',
    reason: String(d.motivo || d.reason || '').slice(0, 400),
    items,
    notes: String(d.consigli || d.notes || '').slice(0, 400),
  };
}
