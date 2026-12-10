import json
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen

from django.core.cache import cache


class PlannerFailure(Exception):
    def __init__(self, message, code="unavailable", status=503):
        super().__init__(message)
        self.code = code
        self.status = status


def request_json(url, params, provider):
    try:
        with urlopen(f"{url}?{urlencode(params, doseq=True)}", timeout=7) as response:
            return json.load(response)
    except HTTPError as exc:
        # Never log request URLs: HERE authenticates with a query parameter.
        reason = "rejected credentials or app permissions" if exc.code in (401, 403) else "request failed"
        raise PlannerFailure(f"{provider} {reason} (HTTP {exc.code}).") from None
    except (URLError, TimeoutError, ValueError):
        raise PlannerFailure(f"{provider} could not return data. Try again shortly.") from None


def here(url, params):
    key = os.environ.get("HERE_API_KEY", "").strip()
    if not key:
        raise PlannerFailure("HERE_API_KEY is missing from the Django deployment.")
    return request_json(url, {**params, "apiKey": key}, "HERE")


def geocode(query):
    key = f"dispatch-geocode:{query.casefold()}"
    if result := cache.get(key):
        return result
    data = here("https://geocode.search.hereapi.com/v1/geocode", {"q": query, "limit": 1, "lang": "en-US"})
    if not data.get("items"):
        raise PlannerFailure(f"HERE could not find “{query}”. Try adding a state or country.", "unsupported_location", 422)
    place = data["items"][0]
    position = place["position"]
    result = {"name": place["title"], "coordinates": (position["lng"], position["lat"])}
    cache.set(key, result, 3600)
    return result


def candidate_routes(origin, destination, departure, **options):
    def location(place):
        lng, lat = place["coordinates"]
        return f"{lat},{lng}"

    return here("https://router.hereapi.com/v8/routes", {
        "origin": location(origin),
        "destination": location(destination),
        "transportMode": "truck",
        "routingMode": "fast",
        "departureTime": departure.isoformat(),
        "alternatives": 2,
        "return": "polyline,summary,routeLabels",
        "spans": "length,duration,dynamicSpeedInfo",
        "lang": "en-US",
        **options,
    }).get("routes", [])


def weather_point(point):
    lng, lat = point
    return round(lng, 3), round(lat, 3)


def forecasts(points, until):
    today = datetime.now(timezone.utc).date()
    days = (until.date() - today).days + 2
    if days > 16:
        raise PlannerFailure("Choose an earlier departure so Open-Meteo can cover the whole forecast.", "invalid_trip", 422)
    day_count = max(days, 2)
    unique = list(dict.fromkeys(map(weather_point, points)))
    keys = {point: f"dispatch-forecast:{today}:{day_count}:{point}" for point in unique}
    found = cache.get_many(keys.values())
    missing = [point for point in unique if keys[point] not in found]

    def fetch(batch):
        data = request_json("https://api.open-meteo.com/v1/forecast", {
            "longitude": ",".join(str(lng) for lng, _ in batch),
            "latitude": ",".join(str(lat) for _, lat in batch),
            "hourly": "wind_speed_10m,rain,showers,snowfall",
            "wind_speed_unit": "mph",
            "timeformat": "unixtime",
            "timezone": "auto",
            "forecast_days": day_count,
            "past_days": 1,
        }, "Open-Meteo")
        results = [data] if isinstance(data, dict) else data
        if len(results) != len(batch) or any("hourly" not in item for item in results):
            raise PlannerFailure("Open-Meteo returned incomplete forecast data.")
        return {keys[point]: item for point, item in zip(batch, results)}

    if missing:
        with ThreadPoolExecutor(max_workers=8) as executor:
            for items in executor.map(fetch, [missing[i:i + 32] for i in range(0, len(missing), 32)]):
                found.update(items)
                cache.set_many(items, timeout=900)
    return {point: found[key] for point, key in keys.items()}
