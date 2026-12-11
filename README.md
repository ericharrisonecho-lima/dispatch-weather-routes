# Dispatch Weather Routes

Initialize a React + TypeScript frontend called Dispatch for a weather-aware truck routing assessment. One map-first screen with five working views. Match the style of a quiet navigation app: ivory road basemap, blue rivers, subtle parks, crisp small road and city labels, charcoal Inter typography, cobalt primary actions, maroon X for No Travel. Small top-left Dispatch compass wordmark. On desktop a compact white floating panel near bottom left and zoom controls bottom right; on mobile a rounded expandable bottom sheet and a visible map. No landing page or dashboard. 
1. Trip Planner: From St. Louis, MO, To Indianapolis, IN, Dec 11 2026 8:00 AM CT, 32,000 lb; checkpoint choice 10/25/50 miles (default 25). Analyze routes.
2. Dispatch Briefing: distinct selectable routes, three cards and an explanation. Sample B via Champaign 5h20m ETA 2:20 PM ET 0 Severe mi, A I-70 direct 4h10m ETA 1:10 PM ET 25 Severe mi, C via Bloomington 5h40m ETA 2:40 PM ET No Travel. Warn about simulated data. Use different symbols for endpoints and route names.
3. Route Detail: selecting a card highlights that route. Show ETA, duration, checkpoints in order, highest-risk checkpoint action.
4. Checkpoint Detail: show mile, arrival time, wind/rain/snow/cargo and decision; Route C mile 175 10:45 AM CT has 46 mph sustained wind, 0.04 in/hr rain, 0 snowfall. Wind 45 to <55 mph and cargo strictly above 30,000 lb triggers No Travel. Return to route, allow editing trip.
5. Corridor Weather: map overlay of colored cells near the routes, legend Low/Moderate/High/Severe/No Travel, 0–48 hourly slider from departure; scrub updates locally and does not change submitted trip ranking. 
Use typed local fixture data and a small clear sample-data indicator. Unsupported cities in sample mode should show a useful message. Keep the same map instance, labels/buttons accessible, form and sheet functional at phone + desktop widths. Centralize API access in a planner module with data types and an explicit mock adapter so an external Django REST API can replace it. Keep the React scaffold at repository root. Initialization only. Do not provision Supabase, Lovable Cloud backend, AI agents, accounts, secret keys or paid APIs, or publish. Keep demo decisions deterministic, no analytics or extra product features. Check build and navigation.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/fa26a81d-a88c-460d-b6f1-f9b07ab7462d).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Live routing API

Django runs from `backend/` on Render. Set `HERE_API_KEY` in the backend
environment. For local Django development, also set `DJANGO_SECRET_KEY` to a
local development value and use `CORS_ALLOWED_ORIGINS` for the frontend origin.
If you already have an Open-Meteo subscription, set `OPEN_METEO_API_KEY` on
Django to use its dedicated forecast endpoint.

```sh
cd backend
python -m pip install -r requirements.txt
python manage.py test planner
python manage.py runserver
```

The frontend uses the deployed Render API by default. For local Django, set
`VITE_PLANNER_API_URL=http://localhost:8000` before starting Vite. Set
`VITE_PLANNER_MODE=sample` to run the original simulated prototype.

Django asks HERE for up to three truck routes and samples the road geometry at
the selected spacing. Passage times use HERE span durations where available.
Cargo weight applies to weather risk. Vehicle dimensions and gross vehicle
weight are outside the input model. Forecast wind is interpolated between hours.
Rain and snow use the forecast interval covering each passage time. Shared
internal rain and snowfall thresholds go to the higher band. Miles and average
risk are estimated between checkpoints. The app keeps the checkpoint schedule
when forecasts are unavailable and withholds a recommendation when eligible
routes lack full weather coverage.

The US NWS grid fallback can score checkpoints where the forecast grid confirms
zero precipitation and provides wind. Fresh lookups are bounded per analysis,
and repeated requests can reuse cached grid data. Unresolved precipitation
stays unavailable. Wind-only readings are labeled and can flag a No Travel
condition, but they cannot establish route exposure totals. The corridor overlay
samples up to 100 cells across 49 hourly positions, with a labeled NWS wind
overlay when full forecast data is unavailable.
