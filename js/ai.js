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

export async function chat(messages, { json = false, cfg } = {}) {
  const { baseUrl, model, apiKey } = resolve(cfg || (await getAiConfig()));
  if (!apiKey) throw new Error('Inserisci la chiave API nelle Impostazioni');
  if (!baseUrl || !model) throw new Error('Configura URL e modello nelle Impostazioni');
  const body = { model, messages, temperature: 0.2 };
  if (json) body.response_format = { type: 'json_object' };
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Errore ${res.status}: ${txt.slice(0, 200)}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? '';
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

const num = v => {
  const n = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : 0;
};

// Diario: testo libero -> voci con kcal, proteine, carboidrati e grassi.
export async function estimateMeal(text, mealType = '') {
  const sys = `Sei un nutrizionista esperto di cucina italiana. Stima i valori nutrizionali di ciò che l'utente ha mangiato.
Regole:
- Separa ogni alimento in una voce. Se manca la quantità usa una porzione tipica italiana e scrivila (es. "80 g crudi", "1 vasetto 150 g").
- Pasta, riso e cereali: se non specificato, considera il peso a crudo. Considera condimenti e olio di cottura se plausibili e indicalo.
- Usa valori medi da tabelle nutrizionali (CREA/USDA). Non inventare marche.
- I nomi delle voci in italiano.
Rispondi SOLO con JSON in questo formato:
{"items":[{"name":string,"quantity":string,"kcal":number,"protein_g":number,"carbs_g":number,"fat_g":number}],"notes":string}
In "notes" metti in una frase le ipotesi principali fatte (porzioni, condimenti).`;
  const user = mealType ? `Pasto: ${mealType}\n${text}` : text;
  const msgs = [{ role: 'system', content: sys }, { role: 'user', content: user }];
  let out;
  try {
    out = await chat(msgs, { json: true });
  } catch (e) {
    // alcuni modelli/provider non supportano response_format: riprovo senza
    if (!/Errore 4(00|22)/.test(e.message)) throw e;
    out = await chat(msgs);
  }
  const data = parseJson(out);
  const items = (Array.isArray(data.items) ? data.items : []).map(i => ({
    name: String(i.name || i.nome || 'Alimento').slice(0, 80),
    quantity: String(i.quantity || i.quantita || '').slice(0, 40),
    kcal: Math.round(num(i.kcal)),
    protein_g: num(i.protein_g), carbs_g: num(i.carbs_g), fat_g: num(i.fat_g),
  }));
  if (!items.length) throw new Error('L\'AI non ha riconosciuto alimenti: prova a descrivere meglio il pasto');
  return { items, notes: String(data.notes || '').slice(0, 300) };
}
