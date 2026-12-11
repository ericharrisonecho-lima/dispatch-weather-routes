import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from functools import partial
from time import monotonic
from urllib.error import URLError
from urllib.request import Request, urlopen

from django.core.cache import cache

from .risk import assess_wind

BASE_URL = "https://api.weather.gov"
GRID_PATH = re.compile(r"https://api\.weather\.gov/gridpoints/[A-Z]{3}/-?\d+,-?\d+/forecast/hourly")
WIND_SPEED = re.compile(r"(\d+)\s*(?:to\s*(\d+)\s*)?mph", re.IGNORECASE)


def _get(url, *, deadline=None):
    request = Request(url, headers={
        "Accept": "application/geo+json",
        "User-Agent": "Spotter Dispatch Assessment (spotter-dispatch-api.onrender.com)",
    })
    timeout = 7 if deadline is None else min(7, deadline - monotonic())
    if timeout <= 0:
        raise TimeoutError
    with urlopen(request, timeout=timeout) as response:
        return json.load(response)["properties"]


def _periods(point, *, deadline=None):
    lng, lat = point
    key = f"dispatch-nws-point:{lat:.4f}:{lng:.4f}"
    url = cache.get(key)
    if not url:
        url = _get(f"{BASE_URL}/points/{lat:.4f},{lng:.4f}", deadline=deadline)["forecastHourly"]
        if not isinstance(url, str) or not GRID_PATH.fullmatch(url):
            return []
        cache.set(key, url, timeout=86400)
    forecast_key = f"dispatch-nws-hourly:{url}"
    periods = cache.get(forecast_key)
    if periods is None:
        periods = _get(f"{url}?units=us", deadline=deadline)["periods"]
        if periods:
            cache.set(forecast_key, periods, timeout=900)
    return periods


def _window(point, *, deadline=None):
    try:
        return [
            (datetime.fromisoformat(period["startTime"]), datetime.fromisoformat(period["endTime"]),
             int(speed.group(2) or speed.group(1)))
            for period in _periods(point, deadline=deadline)
            if (speed := WIND_SPEED.fullmatch(period.get("windSpeed") or ""))
        ]
    except (URLError, TimeoutError, OSError, TypeError, ValueError, KeyError):
        return []


def wind_at(window, instant):
    return next((mph for starts, ends, mph in window if starts <= instant < ends), None)


def wind_windows(points, *, deadline=None):
    with ThreadPoolExecutor(max_workers=12) as executor:
        return dict(zip(points, executor.map(partial(_window, deadline=deadline), points)))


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


def _grid_reference_key(point):
    lng, lat = point
    return f"dispatch-nws-grid-point:{lat:.4f}:{lng:.4f}"


def _grid_window(point, *, deadline):
    lng, lat = point
    try:
        key = _grid_reference_key(point)
        reference = cache.get(key)
        if reference is None:
            metadata = _get(f"{BASE_URL}/points/{lat:.4f},{lng:.4f}", deadline=deadline)
            url = metadata["forecastGridData"]
            if not isinstance(url, str) or not GRID_DATA_PATH.fullmatch(url):
                return None
            reference = (url, metadata.get("timeZone") or "UTC")
            cache.set(key, reference, timeout=86400)
        url, zone = reference
        key = f"dispatch-nws-grid:{url}"
        result = cache.get(key)
        if result is None:
            # Nearby requested coordinates can share a forecast grid. Only one
            # worker should fetch an uncached grid at a time.
            lock = key + ":fetch"
            if not cache.add(lock, True, timeout=8):
                return None
            try:
                result = cache.get(key)
                if result is None:
                    grid = _get(url, deadline=deadline)
                    result = (
                        _layer(grid, "windSpeed", "wmoUnit:km_h-1"),
                        _layer(grid, "quantitativePrecipitation", "wmoUnit:mm"),
                        _layer(grid, "snowfallAmount", "wmoUnit:mm"),
                    )
                    if result[0]:
                        cache.set(key, result, timeout=900)
            finally:
                cache.delete(lock)
        return (*result, zone)
    except (URLError, TimeoutError, OSError, TypeError, ValueError, KeyError):
        return None


def cached_grid_window(point):
    reference = cache.get(_grid_reference_key(point))
    if reference is None:
        return None
    url, zone = reference
    grid = cache.get(f"dispatch-nws-grid:{url}")
    return (*grid, zone) if grid is not None else None


def grid_windows(points, *, deadline):
    windows = {}
    uncached = []
    for point in dict.fromkeys(points):
        window = cached_grid_window(point)
        if window is None:
            uncached.append(point)
        else:
            windows[point] = window

    # Limit fresh lookups per analysis. Cached points don't consume this budget,
    # so a retry can add coverage for later checkpoints on longer trips.
    batch = uncached[:48]
    if batch and monotonic() < deadline:
        with ThreadPoolExecutor(max_workers=12) as executor:
            lookups = executor.map(partial(_grid_window, deadline=deadline), batch)
            for point, window in zip(batch, lookups):
                if window is not None:
                    windows[point] = window
        for point in batch:
            if point not in windows and (window := cached_grid_window(point)) is not None:
                windows[point] = window
    return windows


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
