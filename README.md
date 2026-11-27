# LifeOS

**LifeOS** è una web app PWA personale (*Next.js 15 App Router, TypeScript strict mode, Tailwind CSS v4, Supabase, Google Calendar API, Open-Meteo API e Perplexity: Decider V1.3 via OpenRouter*) progettata per ottimizzare l'allenamento verso una **mezza maratona sub-2h (passo obiettivo ~5:25 min/km)**.

Ogni giorno LifeOS unifica:
- **Biometria** (sonno, battito a riposo, HRV, peso, carico allenamenti da Android Health Connect)
- **Nutrizione & Idratazione** (kcal, macronutrienti, acqua e blocco digestivo post-pasto di 90 minuti)
- **Meteo locale** (Milano — Città Studi via Open-Meteo API)
- **Agenda reale** (Google Calendar OAuth2)

per generare un verdetto giornaliero sicuro (`GREEN` / `YELLOW` / `RED`), adattare i target nutrizionali alla corsa prevista e bloccare direttamente gli slot approvati su Google Calendar.

---

## Architettura del Decision Engine

1. **Scoring Deterministico** (`src/lib/decision-engine/scoring.ts`):
   - **Readiness Score (0–100)**: confronta sonno e RHR odierni con la media mobile a 14 giorni, applicando una penalità di `-15` punti in caso di fatica acuta il giorno precedente (`> 12 km` o `training_load_au > 600`).
   - **ACWR (Acute:Chronic Workload Ratio)**: rapporto tra carico acuto (ultimi 7 giorni) e carico cronico settimanale medio (ultimi 28 giorni / 4).
   - **Hard Guardrails**: `acwr > 1.35` o `readinessScore < 50` bloccano l'intensità a `REST_OR_RECOVERY`; `readinessScore >= 75` e `0.8 <= acwr <= 1.2` sbloccano `QUALITY_RUN`; negli altri casi imposta `EASY_RUN`.
   - **Bilancio Nutrizionale**: `baseKcal = weightKg * 31` + stima consumo corsa (`weightKg * plannedKm * 1.03`), proteine `1.8 g/kg`, grassi `0.8 g/kg`, carboidrati dalle kcal residue e blocco digestivo di `90 min` dall'ultimo pasto.
2. **Slot Finder + Meteo** (`src/lib/decision-engine/slotFinder.ts`, `weather.ts`):
   - Cerca finestre libere >= **75 minuti** tra `07:00` e `21:30` (`Europe/Rome`), rispettando il blocco digestivo, evitando le fasce pasti `12:30–13:30` e `20:00–21:00` salvo assenza di alternative, e penalizzando pioggia > 60% o ore notturne.
3. **Decision Synthesizer** (`src/lib/decision-engine/synthesizer.ts`):
   - Usa **`perplexity/decider-v1.3:free`** su OpenRouter (`temperature: 0.1`), rimuove eventuali blocchi `<think>...</think>` e fence Markdown, valida con Zod (`DailyPlanOutputSchema`), esegue **1 retry automatico** con il dettaglio dell'errore Zod in caso di output malformato, applica guardrail deterministici e scatta automaticamente su `buildDeterministicFallbackPlan()` in caso di HTTP `429` o offline.

Per i dettagli completi di dominio e schema database vedi [SPEC.md](./SPEC.md).

---

## Setup `.env.local`

Copia il template nella root del progetto:

```bash
cp .env.example .env.local
```

Compila le variabili in `.env.local`:

```env
# Supabase (Progetto LifeOS: https://cntzfteenuneddpcobnt.supabase.co)
NEXT_PUBLIC_SUPABASE_URL=https://cntzfteenuneddpcobnt.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_...
SUPABASE_SERVICE_ROLE_KEY=eyJ...

# Chiave segreta condivisa per il bridge Android Health Connect
HEALTH_SYNC_API_KEY=genera-una-chiave-casuale-lunga

# Google Calendar OAuth2
GOOGLE_CLIENT_ID=...apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
GOOGLE_REDIRECT_URI=http://localhost:3000/api/auth/google/callback
OAUTH_COOKIE_SECRET=chiave-hex-64-caratteri-opzionale

# OpenRouter / Perplexity Decider V1.3 (free)
OPENROUTER_API_KEY=sk-or-v1-...
DECISION_MODEL=perplexity/decider-v1.3:free
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1

# App & Posizione (Milano - Città Studi)
NEXT_PUBLIC_APP_URL=http://localhost:3000
DEFAULT_LATITUDE=45.4781
DEFAULT_LONGITUDE=9.2277
USER_TIMEZONE=Europe/Rome
```

### 1. Ottenere la API Key gratuita su OpenRouter (`perplexity/decider-v1.3:free`)
1. Accedi o registrati su [openrouter.ai](https://openrouter.ai/).
2. Vai su **Keys** ([openrouter.ai/settings/keys](https://openrouter.ai/settings/keys)) e clicca **Create Key**.
3. Copia la chiave `sk-or-v1-...` in `OPENROUTER_API_KEY` dentro `.env.local`.
4. Assicurati che `DECISION_MODEL=perplexity/decider-v1.3:free` e `OPENROUTER_BASE_URL=https://openrouter.ai/api/v1` siano impostati.

### 2. Configurare Google Cloud OAuth2 per Google Calendar
1. Apri [Google Cloud Console](https://console.cloud.google.com/) e crea o seleziona un progetto.
2. Abilita **Google Calendar API** da *API e servizi -> Libreria*.
3. Configura la **Schermata consenso OAuth** (tipo *External*, aggiungi la tua email tra i *Test users* e gli scope `.../auth/calendar.events` e `.../auth/calendar.readonly`).
4. Crea nuove credenziali **ID client OAuth -> Applicazione web**:
   - **Origini JavaScript autorizzate**: `http://localhost:3000`
   - **URI di reindirizzamento autorizzati**: `http://localhost:3000/api/auth/google/callback`
5. Copia Client ID e Client Secret in `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`.

### 3. Configurare Supabase
1. Nel progetto Supabase **LifeOS** (`https://cntzfteenuneddpcobnt.supabase.co`), apri **Project Settings -> API**.
2. Copia **Project URL**, **Publishable / anon key** e **service_role secret** in `.env.local`.
3. La migrazione SQL si trova in `supabase/migrations/20261127000000_init_lifeos.sql` (già applicata sul progetto `LifeOS`).

---

## Avvio Locale & Seed Dati

```bash
# 1. Installa le dipendenze
npm install

# 2. Popola gli ultimi 28 giorni con dati fisiologici realistici (incluso calo sonno di test)
npm run seed:health

# 3. Avvia l'app in sviluppo
npm run dev
```

Apri [http://localhost:3000](http://localhost:3000) nel browser.

### Comandi di verifica
```bash
npm run typecheck   # npx tsc --noEmit
npm run lint        # next lint
npm run test        # vitest run
npm run build       # next build
```

### Installazione come PWA
- **Android (Chrome)**: apri l'URL dell'app (locale su LAN/HTTPS o deploy su Vercel) -> menu `⋮` -> **Installa app / Aggiungi a schermata Home**.
- **iOS (Safari)**: apri l'URL -> icona **Condividi** -> **Aggiungi alla schermata Home**.

---

## Test API Sync (`POST /api/sync/health`) & Specifica Android Health Connect

Il bridge Android (Tasker, MacroDroid, Shortcut HTTP o app companion Health Connect) deve inviare un `POST` autenticato con `Authorization: Bearer <HEALTH_SYNC_API_KEY>` e `Content-Type: application/json`.

### Comando `curl` pronto per il test locale

```bash
curl -X POST http://localhost:3000/api/sync/health \
  -H "Authorization: Bearer YOUR_HEALTH_SYNC_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "date": "2026-11-27",
    "sleep": {
      "totalMinutes": 438,
      "deepMinutes": 92,
      "remMinutes": 98,
      "efficiencyScore": 91.5
    },
    "heart": {
      "restingHr": 50,
      "hrvRmssd": 64.2
    },
    "workouts": [
      {
        "type": "RUNNING",
        "durationMin": 46,
        "distanceKm": 8.4,
        "avgHr": 152,
        "perceivedExertion": 6,
        "timestamp": "2026-11-27T07:30:00+01:00"
      }
    ],
    "nutrition": {
      "caloriesKcal": 1450,
      "carbsG": 185,
      "proteinG": 92,
      "fatG": 38,
      "waterMl": 1800,
      "lastMealTimestamp": "2026-11-27T13:05:00+01:00"
    },
    "body": {
      "weightKg": 71.5
    }
  }'
```

### Specifica Payload JSON (`HealthSyncPayload`)

| Campo | Tipo | Vincoli | Descrizione |
| :--- | :--- | :--- | :--- |
| `date` | `string` | `YYYY-MM-DD` | Data locale (`Europe/Rome`) su cui eseguire l'upsert idempotente |
| `sleep.totalMinutes` | `integer` | `0–1440` | Durata totale del sonno in minuti |
| `sleep.deepMinutes` | `integer` | `0–1440` | Minuti di sonno profondo |
| `sleep.remMinutes` | `integer` | `0–1440` | Minuti di sonno REM |
| `sleep.efficiencyScore` | `number` | `0–100` | Efficienza del sonno (%) |
| `heart.restingHr` | `integer` | `25–200` | Frequenza cardiaca a riposo (bpm) |
| `heart.hrvRmssd` | `number \| null` | `0–300` | Variabilità cardiaca RMSSD (ms), oppure `null` |
| `workouts` | `array` | `[]` se riposo | Lista allenamenti: `{ type, durationMin, distanceKm, avgHr, perceivedExertion (0–10), timestamp (ISO-8601 con offset) }` |
| `nutrition.caloriesKcal` | `integer` | `0–15000` | Calorie assunte nella giornata |
| `nutrition.carbsG` | `number` | `0–2000` | Carboidrati assunti (g) |
| `nutrition.proteinG` | `number` | `0–1000` | Proteine assunte (g) |
| `nutrition.fatG` | `number` | `0–1000` | Grassi assunti (g) |
| `nutrition.waterMl` | `integer` | `0–20000` | Acqua assunta (ml) |
| `nutrition.lastMealTimestamp` | `string \| null` | ISO-8601 con offset | Orario ultimo pasto per calcolare il blocco digestivo di 90 min |
| `body.weightKg` | `number` | `30–250` | Peso corporeo attuale (kg) |
