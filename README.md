# Dispatch · Weather-Aware Truck Routing

Dispatch compares truck routes against forecast weather at the truck’s planned
arrival time at each checkpoint. Built for the Spotter full-stack assessment.

- [Open the hosted app](https://spotter-dispatch-routes.lovable.app)
- [Check backend health](https://spotter-dispatch-api.onrender.com/api/health/)

## Reviewer walkthrough

1. Enter **Denver, CO → Cheyenne, WY**, choose tomorrow at **8:00 AM Mountain**,
   set cargo to **32,000 lb**, and select **10 miles**. Analyze the trip.
2. Select an alternative on the map or in the briefing. Open a checkpoint to
   see its ETA, weather, and risk rule. In **Corridor forecast**, scrub from
   departure to **+48 h**. Live forecasts and recommendations can change.
3. Use **Trip → Load risk demo** for the controlled **St. Louis → Indianapolis**
   case. At **30,000 lb** and **25 miles**, Route B adds 60 minutes and avoids
   175 Severe miles compared with Route A. Edit the load to **30,001 lb** and
   analyze again to see the no-recommendation state. The app labels demo data.

## How it works

| Area | Implementation |
| --- | --- |
| Frontend | React, TypeScript, TanStack Start, and MapLibre. `src/components/dispatch` contains the trip, briefing, route, checkpoint, and weather views. `src/planner` owns the API contract. |
| Routing | Django on Render geocodes with HERE, deduplicates near-identical alternatives, and requests a bounded fallback when HERE initially returns fewer than three distinct routes. |
| Checkpoints | `backend/planner/route.py` samples the actual road path at 10, 25, or 50 miles, including both endpoints. HERE span durations determine elapsed time and checkpoint ETA. |
| Weather | Open-Meteo supplies hourly forecasts. A bounded US National Weather Service fallback uses grid readings for verified dry periods and labels wind-only data when precipitation cannot be resolved. |
| Recommendation | `backend/planner/risk.py` applies the assessment thresholds and strict load cutoffs. The analysis excludes No Travel routes and compares eligible routes by Severe miles, High miles, distance-weighted average risk, then drive time. |
| Heatmap | The API returns corridor cells for 49 hourly positions. Moving the slider updates the map from cached client data. Checkpoint risk still uses each checkpoint’s own passage time. |

Severe and High miles are estimated between checkpoints. At shared precipitation
thresholds the higher risk band applies. A trip may have fewer than three
distinct provider routes. If the forecast is incomplete, the app preserves all
planned checkpoints and withholds a recommendation when it cannot fairly
compare eligible routes. Cargo weight is used by the weather rules. Vehicle
dimensions and gross vehicle weight are outside the input model.

## Run locally

The frontend can run against the hosted API. To run the simulated frontend
without an API connection:

```sh
npm install
VITE_PLANNER_MODE=sample npm run dev
npm test
npm run build
```

For a live local backend, use Python 3.12 and set the following in your shell or
hosting environment.

| Variable | Use |
| --- | --- |
| `DJANGO_SECRET_KEY` | Django secret for the running environment |
| `HERE_API_KEY` | HERE geocoding and truck routing credential |
| `CORS_ALLOWED_ORIGINS` | Comma-separated frontend origins, for example `http://localhost:5173` |
| `OPEN_METEO_API_KEY` | Optional subscription credential for the dedicated forecast endpoint |

```sh
cd backend
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python manage.py test planner
python manage.py runserver
```

From the repository root, run
`VITE_PLANNER_API_URL=http://localhost:8000 npm run dev` to use local Django.
Keep provider keys in the backend environment.

Map tiles by [OpenFreeMap](https://openfreemap.org/) with OpenStreetMap data.
Forecasts from [Open-Meteo](https://open-meteo.com/) and the
[National Weather Service](https://www.weather.gov/).
