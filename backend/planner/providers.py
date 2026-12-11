import json
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from hashlib import sha256
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen

from django.core.cache import cache


WEATHER_COOLDOWN_KEY = "dispatch-open-meteo-cooldown"


class PlannerFailure(Exception):
    def __init__(self, message, code="unavailable", status=503, **details):
        super().__init__(message)
        self.code = code
        self.status = status
        self.details = details


def weather_rate_limit():
    return PlannerFailure(
        "The weather provider is rate-limited. Try the forecast again shortly.",
        "weather_rate_limited",
        429,
    )


def request_json(url, params, provider):
    weather = provider == "Open-Meteo"
    request_url = f"{url}?{urlencode(params, doseq=True)}"
    for attempt in range(2):
        if weather and cache.get(WEATHER_COOLDOWN_KEY):
            raise weather_rate_limit()
        try:
            with urlopen(request_url, timeout=7) as response:
                return json.load(response)
        except HTTPError as exc:
            if weather and exc.code == 429:
                retry_after = exc.headers.get("Retry-After", "")
                # Accept a short provider-specified delay. A longer limit must
                # be honored across requests rather than retried in a loop.
                seconds = int(retry_after) if retry_after.isdigit() and len(retry_after) <= 8 else None
                has_date_retry = bool(retry_after and seconds is None)
                if attempt == 0 and not has_date_retry and (seconds is None or seconds <= 2):
                    sleep(max(1, seconds or 1))
                    continue
                if has_date_retry:
                    try:
                        seconds = int((parsedate_to_datetime(retry_after) - datetime.now(timezone.utc)).total_seconds())
                    except (ValueError, TypeError, OverflowError):
                        seconds = None
                cache.set(WEATHER_COOLDOWN_KEY, True, timeout=max(60, seconds or 0))
                raise weather_rate_limit() from None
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
    key = "dispatch-geocode:" + sha256(query.casefold().encode()).hexdigest()
    if result := cache.get(key):
        return result
    qualified = "," in query or any(character.isdigit() for character in query)
    data = here("https://geocode.search.hereapi.com/v1/geocode", {
        "q": query, "limit": 1 if qualified else 5, "lang": "en-US",
    })
    if not data.get("items"):
        raise PlannerFailure(f"HERE could not find “{query}”. Try adding a state or country.", "unsupported_location", 422)
    if not qualified:
        exact = list(dict.fromkeys(item["title"] for item in data["items"]
                                  if item.get("address", {}).get("city", "").casefold() == query.casefold()))
        if len(exact) > 1:
            raise PlannerFailure("Choose a matching city.", "ambiguous_location", 422, choices=exact)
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


def forecasts(points, until, *, allow_partial=False):
    today = datetime.now(timezone.utc).date()
    days = (until.date() - today).days + 2
    if days > 16:
        raise PlannerFailure("Choose an earlier departure so Open-Meteo can cover the whole forecast.", "invalid_trip", 422)
    day_count = max(days, 2)
    unique = list(dict.fromkeys(map(weather_point, points)))
    keys = {(lng, lat): f"dispatch-forecast:{lng:.3f}:{lat:.3f}" for lng, lat in unique}
    found = cache.get_many(keys.values())
    missing = [
        point for point in unique
        if keys[point] not in found
        or found[keys[point]]["hourly"]["time"][-1] < until.timestamp()
    ]

    api_key = os.environ.get("OPEN_METEO_API_KEY", "").strip()
    url = ("https://customer-api.open-meteo.com/v1/forecast" if api_key
           else "https://api.open-meteo.com/v1/forecast")

    def fetch(batch):
        data = request_json(url, {
            **({"apikey": api_key} if api_key else {}),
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
        if not isinstance(results, list) or len(results) != len(batch):
            raise PlannerFailure("Open-Meteo returned incomplete forecast data.")
        items = {
            keys[point]: item for point, item in zip(batch, results)
            if isinstance(item, dict) and isinstance(item.get("hourly"), dict) and item["hourly"].get("time")
        }
        if not allow_partial and len(items) != len(batch):
            raise PlannerFailure("Open-Meteo returned incomplete forecast data.")
        return items

    batches = [missing[i:i + 32] for i in range(0, len(missing), 32)]
    if batches:
        with ThreadPoolExecutor(max_workers=2) as executor:
            for i in range(0, len(batches), 2):
                if allow_partial and cache.get(WEATHER_COOLDOWN_KEY):
                    break
                pending = [executor.submit(fetch, batch) for batch in batches[i:i + 2]]
                failures = 0
                for request in pending:
                    try:
                        items = request.result()
                    except PlannerFailure:
                        if not allow_partial:
                            raise
                        failures += 1
                        continue
                    found.update(items)
                    cache.set_many(items, timeout=1800)
                if failures == len(pending):
                    break
    return {point: found[key] for point, key in keys.items() if key in found}
