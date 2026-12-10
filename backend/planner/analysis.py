from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from math import ceil, floor

from .providers import PlannerFailure, candidate_routes, forecasts, geocode, weather_point
from .risk import LEVELS, assess, exposure, weather_at
from .route import METERS_PER_MILE, Route


def analyze(trip, departure):
    with ThreadPoolExecutor(max_workers=2) as executor:
        origin, destination = executor.map(geocode, (trip["origin"], trip["destination"]))
    if origin["coordinates"] == destination["coordinates"]:
        raise PlannerFailure("Choose two different locations.", "invalid_trip", 422)
    raw = candidate_routes(origin, destination, departure)
    routes = []
    for i, candidate in enumerate(raw[:3]):
        route = Route.from_here(candidate, f"Truck route {chr(65 + i)}")
        if route.meters[-1] > 0 and not any(route.points == other.points for other in routes):
            routes.append(route)
    if not routes:
        raise PlannerFailure("HERE found no truck route for this trip.", "invalid_trip", 422)

    sampled = [route.checkpoints(trip["checkpointSpacingMi"]) for route in routes]
    points = [point for samples in sampled for point, _, _ in samples]
    if len(points) > 1200:
        raise PlannerFailure("This trip exceeds the forecast sampling limit. Try wider checkpoint spacing.", "invalid_trip", 422)
    last_arrival = departure + timedelta(seconds=max(route.seconds[-1] for route in routes))
    data = forecasts(points, last_arrival)
    cargo = trip["cargoWeightLb"]
    options, ranks = [], {}
    for i, (route, samples) in enumerate(zip(routes, sampled)):
        route_id = chr(65 + i)
        checkpoints = []
        for j, (point, seconds, mile) in enumerate(samples):
            instant = departure + timedelta(seconds=seconds)
            forecast = data[weather_point(point)]
            reading = weather_at(forecast, instant)
            checkpoints.append({
                "id": f"{route_id}-{j}", "mile": mile, "coordinates": point,
                "arrivalAt": instant.isoformat(), "timeZone": forecast["timezone"], "weather": reading,
                "cargoWeightLb": cargo, "assessment": assess(reading, cargo),
            })
        distance = route.meters[-1] / METERS_PER_MILE
        low, moderate, high, severe, blocked = exposure(checkpoints)
        average = (moderate + 2 * high + 3 * severe + 4 * blocked) / distance
        no_travel = blocked > 0 or route.restricted
        worst = max(checkpoints, key=lambda p: LEVELS.index(p["assessment"]["level"]))
        ranks[route_id] = (no_travel, severe, high, average, route.seconds[-1], route_id)
        options.append({
            "id": route_id, "name": route.name, "distanceMi": distance,
            "durationMin": round(route.seconds[-1] / 60),
            "arrivalAt": checkpoints[-1]["arrivalAt"], "arrivalTimeZone": checkpoints[-1]["timeZone"],
            "severeMiles": round(severe, 2), "highMiles": round(high, 2),
            "averageRisk": round(average, 2), "noTravel": no_travel, "truckRestriction": route.restricted,
            "geometry": route.points, "labelCoordinates": route.sample(route.meters[-1] * (0.35 + 0.17 * i))[0],
            "checkpoints": checkpoints, "highestRiskCheckpointMile": worst["mile"],
        })
    options.sort(key=lambda route: ranks[route["id"]])
    for i, option in enumerate(options, 1):
        option["rank"] = i

    best = options[0]
    recommended = None if best["noTravel"] else best["id"]
    eligible = [option for option in options if not option["noTravel"]]
    metrics = ["estimated Severe miles", "estimated High miles", "distance-weighted average risk", "estimated drive time"]
    if recommended is None:
        summary = "No route is recommended for this departure."
    elif len(eligible) == 1:
        summary = f"Route {recommended} is the only eligible option returned."
    else:
        best_rank, next_rank = (ranks[option["id"]][1:5] for option in eligible[:2])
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
            checkpoint = next(p for p in option["checkpoints"] if p["assessment"]["level"] == "no_travel")
            notes.append(f"Route {option['id']} has a No Travel checkpoint at mile {checkpoint['mile']:.1f}.")
    if len(options) < 3:
        notes.append(f"HERE returned {len(options)} distinct truck route option{'s' if len(options) != 1 else ''}.")
    return {
        "trip": trip,
        "origin": {**origin, "timeZone": data[weather_point(sampled[0][0][0])]["timezone"]},
        "destination": {**destination, "timeZone": data[weather_point(sampled[0][-1][0])]["timezone"]},
        "routes": options, "recommendedRouteId": recommended,
        "explanation": {"summary": summary, "points": notes}, "simulated": False,
    }


def corridor(result, departure):
    # Bounded forecast grid. Include cells adjoining the road and coarsen for long trips.
    geometries = [route["geometry"] for route in result["routes"]]
    step = 0.25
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
        if len(grid) <= 100:
            break
        step *= 2
    centers = [((x + 0.5) * step, (y + 0.5) * step) for x, y in sorted(grid)]
    data = forecasts(centers, departure + timedelta(hours=48))
    times = [departure + timedelta(hours=i) for i in range(49)]
    cargo = result["trip"]["cargoWeightLb"]
    cells = []
    for (x, y), point in zip(sorted(grid), centers):
        forecast = data[weather_point(point)]
        cells.append({"id": f"{x}:{y}", "bounds": [x * step, y * step, (x + 1) * step, (y + 1) * step],
                      "hourly": [assess(weather_at(forecast, instant), cargo)["level"] for instant in times]})
    return {"maxHour": 48, "cells": cells, "simulated": False}
