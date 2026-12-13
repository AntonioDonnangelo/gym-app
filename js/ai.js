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

// Usata nello step 3: testo libero -> stima kcal e proteine per voce.
export async function estimateMeal(text) {
  const sys = `Sei un nutrizionista. Stima calorie e proteine del pasto descritto dall'utente (in italiano).
Se mancano le quantità usa porzioni tipiche italiane. Rispondi SOLO con JSON:
{"items":[{"name":string,"quantity":string,"kcal":number,"protein_g":number}],"total_kcal":number,"total_protein_g":number,"notes":string}`;
  const out = await chat([{ role: 'system', content: sys }, { role: 'user', content: text }], { json: true });
  return JSON.parse(out.replace(/^```(json)?|```$/g, '').trim());
}
