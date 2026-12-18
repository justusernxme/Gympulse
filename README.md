# GymPulse — Mobile Workout & Progression App

An installable, offline-first mobile **Progressive Web App (PWA)** built directly from your two workout plans:
1. **4-Day Upper / Lower Hypertrophy Split** (Mon Upper A, Tue Lower A, Wed Upper B, Thu Lower B)
2. **Vacation Full-Body Workout Plan** (Day A Lower & Push, Day B Full-Body Flow — 170 lb BW + 30 lb band)

## Features
- **Dual Mode Switcher:** Toggle seamlessly between **Gym Split** and **Vacation (Band)** plans.
- **Live Workout Logger:** Pre-filled with your exact PDF logged baselines, editable Weight / Reps / RIR, `+ Set` / `− Set`, coaching cue drawer, personal exercise notes, and **Screen Wake Lock**.
- **Double Progression Engine:** Automatically detects when all sets hit the top of the rep range and flags lifts **Ready +5 lb / +2.5 lb** with one-tap `Apply ↑` (RDL, Leg Extension, etc.).
- **Unilateral R/L Rep Matching:** Dedicated Right/Left rep inputs with weaker-side warning & cap reminder on Cable Lateral Raise, Reverse Pec Dec, Single-Arm Triceps, Bulgarian Split Squat, etc.
- **OHP Plateau Fix Swap:** One-tap swap between **BB Standing OHP** and a 2-week **Seated Machine / DB Press** block.
- **Deload Week Mode:** Reduces working sets by ~40% and shifts target RIR to `3–4 RIR`.
- **Built-in Timers & Audio Cues:**
  - Floating **Rest Timer** bar (auto-starts on set check-off using each lift's exact rest target) with `−15s` / `+30s` / Pause / Skip.
  - **HIIT Walk / Sprint Interval Timer** (5 rounds × 1m 30s walk / 30s sprint = 10 min) inside Upper A, Upper B, and Timers & Guide.
  - **Tempo Eccentric Pacer** (`3-0-1`, `3-1-1`, `2-2-1`) and **30s Hold Timer** for Dead Bug / Hollow Body Hold.
- **Progress & Volume Analytics:** Weekly muscle-group set tracker (**10–16 hard weekly sets** optimal band), Double Progression ready queue, inline SVG Estimated-1RM strength curve, and expandable history log.
- **Offline & Private:** Saves everything in `localStorage` with JSON Export / Import backup and Service Worker offline caching.

## How to Run Locally
Because ES modules and Service Workers require `http://` or `https://` (not `file://`), run the included zero-dependency PowerShell server:

```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```

Then open `http://localhost:8080` in Chrome or Edge.

## Deploy on GitHub Pages (Free HTTPS + Phone Install)

All asset paths are relative and `.nojekyll` is included, so GymPulse works directly at `https://<your-username>.github.io/<repo-name>/`.

### Option A: Upload via Browser (no Git needed)
1. Create a new **public** repository on GitHub (e.g., `gympulse`).
2. Click **Add file → Upload files** and upload all files & folders from this directory (`index.html`, `manifest.json`, `sw.js`, `.nojekyll`, `css/`, `js/`, `icons/`).
3. Click **Commit changes**.
4. Go to **Settings → Pages**.
5. Under **Build and deployment**, set **Source** to **Deploy from a branch**, select **`main`** and **`/ (root)`**, then click **Save**.
6. After ~1 minute, open your live URL: `https://<your-username>.github.io/gympulse/`.

### Option B: Push with Git CLI
```powershell
git init
git add .
git commit -m "Initial commit: GymPulse PWA"
git branch -M main
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```
Then enable **Settings → Pages → Branch: `main` / `(root)`**.

## Install on Your Phone
Open your GitHub Pages HTTPS URL on your phone:
- **iPhone (Safari):** Tap **Share → Add to Home Screen**
- **Android (Chrome):** Tap **Menu (⋮) → Install App**
