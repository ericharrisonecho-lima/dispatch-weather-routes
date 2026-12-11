import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from urllib.error import URLError
from urllib.request import Request, urlopen

from django.core.cache import cache

from .risk import assess_wind

BASE_URL = "https://api.weather.gov"
GRID_PATH = re.compile(r"https://api\.weather\.gov/gridpoints/[A-Z]{3}/-?\d+,-?\d+/forecast/hourly")
WIND_SPEED = re.compile(r"(\d+)\s*(?:to\s*(\d+)\s*)?mph", re.IGNORECASE)


def _get(url):
    request = Request(url, headers={
        "Accept": "application/geo+json",
        "User-Agent": "Spotter Dispatch Assessment (spotter-dispatch-api.onrender.com)",
    })
    with urlopen(request, timeout=7) as response:
        return json.load(response)["properties"]


def _periods(point):
    lng, lat = point
    key = f"dispatch-nws-point:{lat:.4f}:{lng:.4f}"
    url = cache.get(key)
    if not url:
        url = _get(f"{BASE_URL}/points/{lat:.4f},{lng:.4f}")["forecastHourly"]
        if not isinstance(url, str) or not GRID_PATH.fullmatch(url):
            return []
        cache.set(key, url, timeout=86400)
    forecast_key = f"dispatch-nws-hourly:{url}"
    periods = cache.get(forecast_key)
    if periods is None:
        periods = _get(f"{url}?units=us")["periods"]
        if periods:
            cache.set(forecast_key, periods, timeout=900)
    return periods


def _window(point):
    try:
        return [
            (datetime.fromisoformat(period["startTime"]), datetime.fromisoformat(period["endTime"]),
             int(speed.group(2) or speed.group(1)))
            for period in _periods(point)
            if (speed := WIND_SPEED.fullmatch(period.get("windSpeed") or ""))
        ]
    except (URLError, TimeoutError, OSError, TypeError, ValueError, KeyError):
        return []


def wind_at(window, instant):
    return next((mph for starts, ends, mph in window if starts <= instant < ends), None)


def wind_windows(points):
    with ThreadPoolExecutor(max_workers=12) as executor:
        return dict(zip(points, executor.map(_window, points)))


def wind_forecasts(points, times, cargo):
    """Return only the wind component of dispatch risk using NWS hourly periods."""
    windows = wind_windows(points)
    return [
        [assess_wind(speed, cargo)["level"] if (speed := wind_at(windows[point], instant)) is not None else None
         for instant in times]
        for point in points
    ]
