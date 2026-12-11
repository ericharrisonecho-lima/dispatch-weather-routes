from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from itertools import zip_longest
from math import ceil, cos, floor, radians
from time import monotonic

from django.core.cache import cache

from .demo import demo_forecasts, demo_plan
from .nws import grid_reading, grid_windows, wind_at, wind_forecasts, wind_windows

from .providers import PlannerFailure, candidate_routes, forecasts, geocode, weather_point
from .risk import LEVELS, assess, assess_wind, exposure, weather_at
from .route import METERS_PER_MILE, Route, distance


def same_path(a, b):
    if a.points == b.points:
        return True
    length = max(a.meters[-1], b.meters[-1])
    if abs(a.meters[-1] - b.meters[-1]) > max(250, 0.02 * length):
        return False
    # Measure proximity in both directions, independent of polyline alignment or speed.
    radius = 250
    longitude_scale = 111_320 * cos(radians((a.points[0][1] + a.points[-1][1]) / 2))

    def points(route):
        count = max(1, ceil(route.meters[-1] / 150))
        for i in range(count + 1):
            (lng, lat), _ = route.sample(route.meters[-1] * i / count)
            yield lng * longitude_scale, lat * 111_320

    def coverage(source, target):
        cells = {}
        for x, y in target:
            cells.setdefault((floor(x / radius), floor(y / radius)), []).append((x, y))
        within = 0
        for x, y in source:
            gx, gy = floor(x / radius), floor(y / radius)
            within += any(
                (x - u) ** 2 + (y - v) ** 2 <= radius ** 2
                for dx in (-1, 0, 1) for dy in (-1, 0, 1)
                for u, v in cells.get((gx + dx, gy + dy), ())
            )
        return within / len(source)

    first, second = list(points(a)), list(points(b))
    return coverage(first, second) >= 0.97 and coverage(second, first) >= 0.97



def truck_plan(origin_query, destination_query, departure):
    def resolve(query, field):
        try:
            return geocode(query)
        except PlannerFailure as exc:
            exc.details.setdefault("field", field)
            raise

    with ThreadPoolExecutor(max_workers=2) as executor:
        origin = executor.submit(resolve, origin_query, "origin")
        destination = executor.submit(resolve, destination_query, "destination")
        origin, destination = origin.result(), destination.result()
    if origin["coordinates"] == destination["coordinates"]:
        raise PlannerFailure("Choose two different locations.", "invalid_trip", 422)

    routes = []

    def add_routes(candidates):
        for candidate in candidates:
            route = Route.from_here(candidate, f"Truck route {chr(65 + len(routes))}")
            if route.meters[-1] > 0 and not any(same_path(route, other) for other in routes):
                routes.append(route)
                if len(routes) == 3:
                    break

    add_routes(candidate_routes(origin, destination, departure))
    if len(routes) < 3:
        try:
            shorter = candidate_routes(origin, destination, departure, routingMode="short")
        except PlannerFailure:
            if not routes:
                raise
        else:
            add_routes(shorter)
    if not routes:
        raise PlannerFailure("HERE found no truck route for this trip.", "invalid_trip", 422)
    return origin, destination, routes


def ranking_key(exposures, miles, seconds, route_id):
    _, moderate, high, severe, blocked = exposures
    average = (moderate + 2 * high + 3 * severe + 4 * blocked) / miles
    return severe, high, average, seconds, route_id


def plan_routes(trip, departure):
    simulated = trip.get("demo", False)
    if simulated:
        origin, destination, routes = demo_plan()
    else:
        inputs = (trip["origin"], trip["destination"], departure)
        key = "dispatch-roads:" + sha256(repr(inputs).encode()).hexdigest()
        origin, destination, routes = cache.get_or_set(key, lambda: truck_plan(*inputs), timeout=900)

    return origin, destination, routes


def road_option(route, index, departure, zone="UTC"):
    return {
        "id": chr(65 + index), "name": route.name,
        "distanceMi": route.meters[-1] / METERS_PER_MILE,
        "durationMin": round(route.seconds[-1] / 60),
        "arrivalAt": (departure + timedelta(seconds=route.seconds[-1])).isoformat(),
        "arrivalTimeZone": zone, "truckRestriction": route.restricted,
        "geometry": route.points,
        "labelCoordinates": route.sample(route.meters[-1] * (0.35 + 0.17 * index))[0],
    }


def planned_checkpoint(route_id, index, point, mile, instant, zone, cargo):
    return {
        "id": f"{route_id}-{index}", "mile": mile, "coordinates": point,
        "arrivalAt": instant.isoformat(), "timeZone": zone, "cargoWeightLb": cargo,
        "source": "unavailable", "weather": None, "assessment": None,
    }


def road_options(trip, departure):
    origin, destination, routes = plan_routes(trip, departure)
    demo = trip.get("demo", False)
    origin_zone = "America/Chicago" if demo else "UTC"
    destination_zone = "America/Indiana/Indianapolis" if demo else "UTC"
    options = []
    for index, route in enumerate(routes):
        route_id = chr(65 + index)
        checkpoints = [
            planned_checkpoint(route_id, j, point, mile, departure + timedelta(seconds=seconds),
                               "UTC", trip["cargoWeightLb"])
            for j, (point, seconds, mile) in enumerate(route.checkpoints(trip["checkpointSpacingMi"]))
        ]
        options.append({
            **road_option(route, index, departure, destination_zone),
            "rank": index + 1, "severeMiles": None, "noTravel": route.restricted, "weatherUnavailable": True,
            "checkpointCount": len(checkpoints), "fullWeatherCount": 0, "windOnlyCount": 0,
            "checkpoints": checkpoints, "highestRiskCheckpointMile": None,
        })
    return {
        "trip": trip, "origin": {**origin, "timeZone": origin_zone},
        "destination": {**destination, "timeZone": destination_zone},
        "routes": options, "recommendedRouteId": None,
        "explanation": {"summary": "", "points": []}, "simulated": demo,
    }


def analyze(trip, departure):
    simulated = trip.get("demo", False)
    origin, destination, routes = plan_routes(trip, departure)
    sampled = [route.checkpoints(trip["checkpointSpacingMi"]) for route in routes]
    points = [point for samples in sampled for point, _, _ in samples]
    if len(points) > 1200:
        raise PlannerFailure("This trip exceeds the forecast sampling limit. Try wider checkpoint spacing.", "invalid_trip", 422)
    last_arrival = departure + timedelta(seconds=max(route.seconds[-1] for route in routes))
    forecast_deadline = monotonic() + 22
    if simulated:
        data = demo_forecasts(points, departure, last_arrival)
    else:
        try:
            data = forecasts(points, last_arrival, allow_partial=True)
        except PlannerFailure:
            data = {}

    def zone(point):
        return data.get(weather_point(point), {}).get("timezone") or "UTC"

    cargo = trip["cargoWeightLb"]
    checkpoints_by_route = []
    fallback_by_route = []
    missing_by_route = []
    for i, samples in enumerate(sampled):
        route_id = chr(65 + i)
        checkpoints, missing = [], []
        for j, (point, seconds, mile) in enumerate(samples):
            instant = departure + timedelta(seconds=seconds)
            checkpoint = planned_checkpoint(route_id, j, point, mile, instant, zone(point), cargo)
            checkpoints.append(checkpoint)
            try:
                reading = weather_at(data[weather_point(point)], instant)
            except (PlannerFailure, KeyError, TypeError, ValueError, IndexError):
                missing.append((checkpoint, instant))
            else:
                checkpoint.pop("source")
                checkpoint.update(weather=reading, assessment=assess(reading, cargo))
        checkpoints_by_route.append(checkpoints)
        # Start a bounded fallback with checkpoints across every route.
        eligible_missing = []
        if not simulated and last_arrival <= datetime.now(timezone.utc) + timedelta(days=7):
            for waypoint, instant in missing:
                lng, lat = waypoint["coordinates"]
                if -125 <= lng <= -66 and 24 <= lat <= 50:
                    eligible_missing.append((waypoint, instant))
        indices = {round(fraction * (len(eligible_missing) - 1))
                   for fraction in (0, 0.25, 0.5, 0.75, 1)} if eligible_missing else set()
        fallback_by_route.append([eligible_missing[index] for index in sorted(indices)])
        missing_by_route.append(eligible_missing)

    anchors = list(dict.fromkeys(
        weather_point(checkpoint["coordinates"])
        for fallback in fallback_by_route for checkpoint, _ in fallback
    ))[:12]
    all_missing = [
        weather_point(entry[0]["coordinates"])
        for group in zip_longest(*missing_by_route) for entry in group if entry is not None
    ]
    grid = {}
    if all_missing:
        grid = grid_windows([*anchors, *all_missing], deadline=min(forecast_deadline, monotonic() + 14))
    windows = wind_windows(anchors, deadline=forecast_deadline) if anchors and not grid else {}

    options, ranks = [], {}
    for i, (route, samples, checkpoints, fallback) in enumerate(zip(routes, sampled, checkpoints_by_route, missing_by_route if grid else fallback_by_route)):
        route_id = chr(65 + i)
        wind_only_count = 0
        for checkpoint, instant in fallback:
            key = weather_point(checkpoint["coordinates"])
            result = grid_reading(grid.get(key), instant)
            if result:
                reading, local_zone = result
                checkpoint["timeZone"] = local_zone
                if reading["rainInPerHr"] is not None:
                    checkpoint.update(source="nws_grid", weather=reading, assessment=assess(reading, cargo))
                    continue
                speed = reading["windMph"]
            else:
                speed = wind_at(windows.get(key, ()), instant)
            if speed is not None:
                checkpoint.update(
                    source="nws_wind", assessment=assess_wind(speed, cargo),
                    weather={"windMph": speed, "rainInPerHr": None, "snowInPerHr": None},
                )
                wind_only_count += 1
        full = [point for point in checkpoints if point["assessment"] is not None
                and point.get("source") != "nws_wind"]
        miles = route.meters[-1] / METERS_PER_MILE
        incomplete = len(full) != len(samples)
        no_travel = route.restricted or any(p["assessment"] and p["assessment"]["level"] == "no_travel" for p in checkpoints)
        metrics = None if incomplete else ranking_key(exposure(full), miles, route.seconds[-1], route_id)
        worst = max(full, key=lambda p: LEVELS.index(p["assessment"]["level"]), default=None)
        ranks[route_id] = (no_travel, incomplete, *(metrics or (0, 0, 0, route.seconds[-1], route_id)))
        options.append({
            **road_option(route, i, departure, checkpoints[-1]["timeZone"]),
            "severeMiles": round(metrics[0], 2) if metrics else None,
            "highMiles": round(metrics[1], 2) if metrics else None,
            "averageRisk": round(metrics[2], 2) if metrics else None,
            "weatherUnavailable": incomplete, "checkpointCount": len(samples),
            "fullWeatherCount": len(full), "windOnlyCount": wind_only_count,
            "noTravel": no_travel,
            "riskSegments": route.risk_segments(samples, full),
            "checkpoints": checkpoints, "highestRiskCheckpointMile": worst["mile"] if worst else None,
        })
    options.sort(key=lambda route: ranks[route["id"]])
    for i, option in enumerate(options, 1):
        option["rank"] = i

    eligible = [option for option in options if not option["noTravel"]]
    incomplete = any(option["weatherUnavailable"] for option in eligible)
    recommended = eligible[0]["id"] if eligible and not incomplete else None
    metrics = ["estimated Severe miles", "estimated High miles", "distance-weighted average risk", "estimated drive time"]
    if not eligible:
        summary = "No recommended route. Every option has a No Travel checkpoint or a critical truck restriction."
    elif incomplete:
        summary = "No recommended route. Forecast coverage is incomplete for the available options."
    elif len(eligible) == 1:
        summary = f"Route {recommended} is the only eligible option returned."
    else:
        best_rank, next_rank = (ranks[option["id"]][2:6] for option in eligible[:2])
        deciding_metric = next((label for label, a, b in zip(metrics, best_rank, next_rank) if a != b), None)
        summary = (
            f"Route {recommended} ranks first by {deciding_metric}."
            if deciding_metric else f"The leading routes tie on the ranking criteria. Route {recommended} is shown first."
        )
    notes = []
    for option in options:
        if option["truckRestriction"]:
            notes.append(f"Route {option['id']} has a critical truck routing notice from HERE.")
        elif option["noTravel"]:
            checkpoint = next(p for p in option["checkpoints"] if p["assessment"] and p["assessment"]["level"] == "no_travel")
            source = " based on the NWS wind forecast" if checkpoint.get("source") == "nws_wind" else ""
            notes.append(f"Route {option['id']} has a No Travel checkpoint at mile {checkpoint['mile']:.1f}{source}.")
    return {
        "trip": trip,
        "origin": {**origin, "timeZone": checkpoints_by_route[0][0]["timeZone"]},
        "destination": {**destination, "timeZone": checkpoints_by_route[0][-1]["timeZone"]},
        "routes": options, "recommendedRouteId": recommended,
        "explanation": {"summary": summary, "points": notes}, "simulated": simulated,
    }


def corridor_grid(geometries, step, limit):
    # Include cells adjoining the road and coarsen for long trips.
    while True:
        grid = set()
        for geometry in geometries:
            for a, b in zip(geometry, geometry[1:]):
                steps = max(1, ceil(max(abs(b[0] - a[0]), abs(b[1] - a[1])) / (step / 2)))
                for i in range(steps + 1):
                    x, y = (floor((u + (v - u) * i / steps) / step) for u, v in zip(a, b))
                    for dx, dy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
                        if -180 <= (x + dx) * step < 180 and -90 <= (y + dy) * step < 90:
                            grid.add((x + dx, y + dy))
        if len(grid) <= limit:
            cells = sorted(grid)
            centers = [((x + 0.5) * step, (y + 0.5) * step) for x, y in cells]
            return step, cells, centers
        step *= 2


def corridor(result, departure):
    geometries = [route["geometry"] for route in result["routes"]]
    step, grid, centers = corridor_grid(geometries, 0.25, 100)
    times = [departure + timedelta(hours=i) for i in range(49)]
    cargo = result["trip"]["cargoWeightLb"]
    simulated = result["trip"].get("demo", False)
    source = "demo" if simulated else "open_meteo"
    try:
        data = demo_forecasts(centers, departure, times[-1]) if simulated else forecasts(
            centers, times[-1], allow_partial=True,
        )
    except PlannerFailure:
        data = {}

    def risk_at(point, instant):
        try:
            return assess(weather_at(data[weather_point(point)], instant), cargo)["level"]
        except (PlannerFailure, KeyError, TypeError, ValueError, IndexError):
            return None

    hourly = [[risk_at(point, instant) for instant in times] for point in centers]
    if not simulated and not any(risk is not None for levels in hourly for risk in levels):
        # NWS uses a point lookup and forecast request per cell, so use a bounded, coarser grid.
        step, grid, centers = corridor_grid(geometries, 0.75, 12)
        hourly = wind_forecasts(centers, times, cargo)
        source = "nws_wind"

    if not any(risk is not None for levels in hourly for risk in levels):
        raise PlannerFailure(
            "Corridor forecast is temporarily unavailable. You can keep your routes and retry the forecast here.",
            "forecast_unavailable",
        )

    cells = [
        {"id": f"{x}:{y}", "bounds": [x * step, y * step, (x + 1) * step, (y + 1) * step], "hourly": levels}
        for (x, y), levels in zip(grid, hourly)
    ]
    return {"maxHour": 48, "cells": cells, "simulated": simulated, "source": source}
