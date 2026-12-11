import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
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


GRID_DATA_PATH = re.compile(r"https://api\.weather\.gov/gridpoints/[A-Z]{3}/-?\d+,-?\d+")
INTERVAL = re.compile(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?")


def _layer(grid, name, unit):
    layer = grid.get(name, {})
    if layer.get("uom") != unit:
        return []
    values = []
    for entry in layer.get("values", []):
        start, _, duration = entry["validTime"].partition("/")
        span = INTERVAL.fullmatch(duration)
        value = entry.get("value")
        if not span or not isinstance(value, (int, float)) or not 0 <= value < float("inf"):
            continue
        start = datetime.fromisoformat(start)
        days, hours, minutes = (int(part or 0) for part in span.groups())
        values.append((start, start + timedelta(days=days, hours=hours, minutes=minutes), value))
    return values


def _grid_window(point):
    lng, lat = point
    try:
        key = f"dispatch-nws-grid-point:{lat:.4f}:{lng:.4f}"
        reference = cache.get(key)
        if reference is None:
            metadata = _get(f"{BASE_URL}/points/{lat:.4f},{lng:.4f}")
            url = metadata["forecastGridData"]
            if not isinstance(url, str) or not GRID_DATA_PATH.fullmatch(url):
                return None
            reference = (url, metadata.get("timeZone") or "UTC")
            cache.set(key, reference, timeout=86400)
        url, zone = reference
        key = f"dispatch-nws-grid:{url}"
        result = cache.get(key)
        if result is None:
            grid = _get(url)
            result = (
                _layer(grid, "windSpeed", "wmoUnit:km_h-1"),
                _layer(grid, "quantitativePrecipitation", "wmoUnit:mm"),
                _layer(grid, "snowfallAmount", "wmoUnit:mm"),
            )
            if result[0]:
                cache.set(key, result, timeout=900)
        return (*result, zone)
    except (URLError, TimeoutError, OSError, TypeError, ValueError, KeyError):
        return None


def grid_windows(points):
    with ThreadPoolExecutor(max_workers=12) as executor:
        return dict(zip(points, executor.map(_grid_window, points)))


def grid_reading(window, instant):
    if window is None:
        return None
    wind, rain, snow, zone = window
    speed = wind_at(wind, instant)
    if speed is None:
        return None
    reading_time = instant
    if instant.minute == instant.second == instant.microsecond == 0:
        reading_time -= timedelta(microseconds=1)
    rain_mm, snow_mm = wind_at(rain, reading_time), wind_at(snow, reading_time)
    # A zero accumulation explicitly covers its whole period. Nonzero multi-hour
    # accumulations cannot establish the assessment's hourly rate.
    dry = rain_mm == 0 and snow_mm == 0
    return ({
        "windMph": speed / 1.609344,
        "rainInPerHr": 0 if dry else None,
        "snowInPerHr": 0 if dry else None,
    }, zone)
