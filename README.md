# Palestra (gym-app)

Webapp personale (PWA) per ricomposizione corporea, calorie/proteine con stima AI e allenamento con coach AI.

**App:** https://antoniodonnangelo.github.io/gym-app/

- Nessun build: HTML, CSS e JavaScript (moduli ES) statici.
- Dati salvati solo sul dispositivo (IndexedDB). Backup/ripristino JSON da Impostazioni.
- Stima pasti con modelli open gratuiti via API compatibili OpenAI (Groq, OpenRouter, Gemini). La chiave la inserisci nell'app e resta sul dispositivo.
- Pubblicata con GitHub Pages tramite `.github/workflows/pages.yml` a ogni push su `main`.

## Installare sul telefono
Apri il link, poi: iPhone (Safari) → Condividi → *Aggiungi a Home*; Android (Chrome) → menu → *Installa app*.

## Struttura
```
index.html, manifest.webmanifest, sw.js   shell PWA e offline
css/style.css
js/app.js          router e barra di navigazione
js/db.js           archivio locale: settings, bodyEntries, meals, workouts
js/ai.js           provider AI, estimateMeal(), parseWorkout(), suggestLoad(), trainingFeedback()
js/training.js     calcoli allenamento (serie, 1RM stimato, passo)
js/nutrition.js    totali macro e calcolo obiettivi (ricomposizione)
js/views/*.js      una schermata per sezione
```

## Sviluppo locale
`python3 -m http.server` nella cartella e apri http://localhost:8000.
Quando cambi file dell'app, incrementa `CACHE` in `sw.js` così i telefoni scaricano la nuova versione.

## Roadmap
1. ✅ Base PWA + hosting
2. ✅ Corpo: peso, misure, % grasso, grafici
3. ✅ Diario: descrizione pasto → stima AI di kcal, proteine, carboidrati e grassi (correggibile), obiettivi per ricomposizione
4. ✅ Allenamento: sessioni con esercizi, attrezzo/macchinario, serie × ripetizioni × kg, RPE, cardio (distanza, tempo, passo), qualità della sessione; progressi per esercizio (1RM stimato, carico max, volume); AI per decidere se aumentare il carico e feedback generale
