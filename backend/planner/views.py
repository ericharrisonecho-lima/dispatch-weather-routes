import json
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from math import isfinite
from time import perf_counter

from django.core.cache import cache
from django.http import JsonResponse
from django.views.decorators.http import require_POST

from .analysis import analyze, corridor, road_options
from .providers import PlannerFailure


def parse_trip(request):
    error = PlannerFailure("Enter both locations, a departure with a time zone, a nonnegative cargo weight, and valid checkpoint spacing.",
                           "invalid_trip", 400)
    try:
        if len(request.body) > 4096:
            raise error
        raw = json.loads(request.body)
        departure = datetime.fromisoformat(raw["departureAt"])
        origin, destination = raw["origin"].strip(), raw["destination"].strip()
        cargo, interval = raw["cargoWeightLb"], raw["checkpointSpacingMi"]
        demo = raw.get("demo", False)
        if (not departure.tzinfo or not 0 < len(origin) <= 160 or not 0 < len(destination) <= 160
            or type(cargo) not in (int, float) or not isfinite(cargo) or cargo < 0
            or type(demo) is not bool or type(interval) is not int or interval not in (10, 25, 50)):
            raise error
        departure = departure.astimezone(timezone.utc)
    except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
        raise error from None
    now = datetime.now(timezone.utc)
    if not now - timedelta(minutes=5) <= departure <= now + timedelta(days=13):
        raise PlannerFailure("Choose a departure between now and 13 days ahead so the forecast covers the trip.", "invalid_trip", 422)
    return {"origin": origin, "destination": destination, "departureAt": departure.isoformat(),
            "cargoWeightLb": cargo, "checkpointSpacingMi": interval, "demo": demo}, departure


def planner_response(request, stage):
    started = perf_counter()
    try:
        trip, departure = parse_trip(request)
        key = "dispatch-trip:" + sha256(json.dumps(trip, sort_keys=True).encode()).hexdigest()
        if stage == "roads":
            result = road_options(trip, departure)
        elif stage == "corridor":
            corridor_key = key + ":corridor"
            result = cache.get(corridor_key)
            if result is None:
                result = corridor(road_options(trip, departure), departure)
                partial = any(None in cell["hourly"] for cell in result["cells"])
                timeout = 120 if result["source"] == "nws_wind" or partial else 900
                cache.set(corridor_key, result, timeout=timeout)
        else:
            result = cache.get(key)
            if result is None:
                result = analyze(trip, departure)
                if not any(route["weatherUnavailable"] for route in result["routes"]):
                    cache.set(key, result, timeout=900)
        response = JsonResponse(result)
        response["Server-Timing"] = f"{stage};dur={(perf_counter() - started) * 1000:.1f}"
        return response
    except PlannerFailure as exc:
        return JsonResponse({"code": exc.code, "message": str(exc), **exc.details}, status=exc.status)
    except (KeyError, TypeError, ValueError, IndexError, StopIteration):
        return JsonResponse({"code": "unavailable", "message": "A provider returned unexpected routing or forecast data."}, status=502)


@require_POST
def route_options(request):
    return planner_response(request, stage="roads")


@require_POST
def route_analyses(request):
    return planner_response(request, stage="analysis")


@require_POST
def corridor_weather(request):
    return planner_response(request, stage="corridor")
