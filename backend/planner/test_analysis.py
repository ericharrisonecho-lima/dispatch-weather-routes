from datetime import datetime, timedelta, timezone
from email.message import Message
from urllib.error import HTTPError
from unittest.mock import patch

from django.core.cache import cache
from django.test import SimpleTestCase
from flexpolyline import encode

from .analysis import analyze, corridor, ranking_key, same_path, truck_plan
from .providers import WEATHER_COOLDOWN_KEY, PlannerFailure, weather_point
from .risk import assess, weather_at
from .route import METERS_PER_MILE, Route


class AnalysisTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        grid = patch("planner.analysis.grid_windows", return_value={})
        grid.start()
        self.addCleanup(grid.stop)

    def test_threshold_boundaries(self):
        def risk(wind=0, cargo=0, rain=0, snow=0):
            return assess({"windMph": wind, "rainInPerHr": rain, "snowInPerHr": snow}, cargo)["level"]
        self.assertEqual(risk(24.99), "low")
        self.assertEqual(risk(25), "moderate")
        self.assertEqual(risk(35, 40_000), "high")
        self.assertEqual(risk(35, 40_001), "severe")
        self.assertEqual(risk(46, 30_000), "severe")
        self.assertEqual(risk(46, 30_001), "no_travel")
        self.assertEqual(risk(55), "no_travel")
        self.assertEqual(risk(rain=0.25), "high")
        self.assertEqual(risk(rain=1, snow=3), "severe")
        self.assertEqual(risk(snow=3.01), "no_travel")
        self.assertEqual(risk(rain=1.01), "no_travel")
        for rain, snow, expected in (
            (0.099, 0.499, "low"),
            (0.10, 0.50, "moderate"),
            (0.25, 1, "high"),
            (0.50, 2, "severe"),
            (1, 3, "severe"),
            (1, 3.01, "no_travel"),
            (1.01, 3, "no_travel"),
        ):
            with self.subTest(rain=rain, snow=snow):
                self.assertEqual(risk(rain=rain, snow=snow), expected)

    def test_forecast_uses_precipitation_interval_and_interpolates_wind(self):
        instant = datetime(2026, 12, 11, 10, 30, tzinfo=timezone.utc)
        hours = [int((instant + timedelta(minutes=offset)).timestamp()) for offset in (-30, 30)]
        forecast = {"hourly": {"time": hours, "wind_speed_10m": [20, 40], "rain": [0, 12.7],
                              "showers": [0, 0], "snowfall": [0, 2.54]}}
        self.assertEqual(weather_at(forecast, instant), {"windMph": 30, "rainInPerHr": 0.5, "snowInPerHr": 1})

    def test_trip_and_corridor_contract(self):
        instant = datetime(2026, 12, 11, 10, tzinfo=timezone.utc)
        trip = {"origin": "Start", "destination": "End", "departureAt": instant.isoformat(),
                "cargoWeightLb": 32_000, "checkpointSpacingMi": 25}
        coordinates = [(38.0, -90.0), (38.0, -89.7), (38.0, -89.0)]
        section = {"polyline": encode(coordinates), "summary": {"length": 50 * METERS_PER_MILE, "duration": 3600},
                   "spans": [{"offset": 0, "length": 25 * METERS_PER_MILE, "duration": 2400},
                             {"offset": 1, "length": 25 * METERS_PER_MILE, "duration": 1200}]}
        forecasts = self.forecasts(instant)
        places = [{"name": name, "coordinates": point}
                  for name, point in [("Start", (-90, 38)), ("End", (-89, 38))]]

        def weather(points, until, **options):
            return {weather_point(point): forecasts for point in points}

        with (patch("planner.analysis.geocode", side_effect=places),
              patch("planner.analysis.candidate_routes", return_value=[{"sections": [section]}]),
              patch("planner.analysis.forecasts", side_effect=weather)):
            trip_result = analyze(trip, instant)
            weather_result = corridor(trip_result, instant)
        self.assertEqual(trip_result["recommendedRouteId"], "A")
        checkpoints = trip_result["routes"][0]["checkpoints"]
        self.assertEqual([p["mile"] for p in checkpoints], [0, 25, 50])
        self.assertEqual(checkpoints[1]["arrivalAt"], (instant + timedelta(minutes=40)).isoformat())
        self.assertEqual(checkpoints[-1]["arrivalAt"], (instant + timedelta(hours=1)).isoformat())
        self.assertTrue(weather_result["cells"])
        self.assertTrue(all(len(cell["hourly"]) == 49 for cell in weather_result["cells"]))

    def test_checkpoint_spacing_and_forecast_hour_boundary(self):
        origin = datetime(2026, 12, 11, 10, 50, tzinfo=timezone.utc)
        section = {
            "polyline": encode([(38, -90), (38, -89.7), (38, -89)]),
            "summary": {"length": 53 * METERS_PER_MILE, "duration": 4080},
            "spans": [
                {"offset": 0, "length": 20 * METERS_PER_MILE, "duration": 2100},
                {"offset": 1, "length": 33 * METERS_PER_MILE, "duration": 1980},
            ],
        }
        route = Route.from_here({"sections": [section]}, "Test")
        for spacing, expected in ((10, [0, 10, 20, 30, 40, 50, 53]),
                                  (25, [0, 25, 50, 53]), (50, [0, 50, 53])):
            with self.subTest(spacing=spacing):
                samples = route.checkpoints(spacing)
                self.assertEqual([mile for _, _, mile in samples], expected)
                self.assertEqual(samples[-1][1], 4080)
        _, checkpoint_seconds, _ = route.checkpoints(10)[1]
        self.assertEqual(checkpoint_seconds, 1050)
        eta = origin + timedelta(seconds=checkpoint_seconds)
        self.assertEqual(eta.minute, 7)
        forecast = self.forecasts(origin.replace(minute=0))
        forecast["hourly"]["rain"][:3] = [0, 0, 12.7]
        self.assertEqual(weather_at(forecast, eta)["rainInPerHr"], 0.5)

    def test_ranking_prioritizes_severe_high_average_and_time_in_order(self):
        comparisons = (
            ((0, 0, 100, 0, 0), (99, 0, 0, 1, 0)),
            ((0, 100, 0, 0, 0), (99, 0, 1, 0, 0)),
            ((100, 0, 0, 0, 0), (99, 1, 0, 0, 0)),
        )
        for winner, loser in comparisons:
            self.assertLess(ranking_key(winner, 100, 7200, "B"), ranking_key(loser, 100, 3600, "A"))
        self.assertLess(ranking_key(winner, 100, 3600, "B"), ranking_key(winner, 100, 7200, "A"))

    def test_fallback_is_bounded_and_deduplicates_resampled_paths(self):
        a = self.candidate([(38, -90), (38, -89)])
        a_resampled = self.candidate([(38, -90), (38, -89.5), (38, -89)])
        b = self.candidate([(38, -90), (38.3, -89.5), (38, -89)])
        c = self.candidate([(38, -90), (37.7, -89.5), (38, -89)])
        departure = datetime.now(timezone.utc)
        for fallback, count in (([a_resampled, c], 3), ([a_resampled], 2), (PlannerFailure("HERE unavailable"), 2)):
            with (self.subTest(fallback=fallback),
                  patch("planner.analysis.geocode", side_effect=self.places()),
                  patch("planner.analysis.candidate_routes", side_effect=[[a, b], fallback]) as request):
                self.assertEqual(len(truck_plan("Start", "End", departure)[2]), count)
                self.assertEqual(request.call_count, 2)
                self.assertEqual(request.call_args.kwargs, {"routingMode": "short"})
        with (patch("planner.analysis.geocode", side_effect=self.places()),
              patch("planner.analysis.candidate_routes", return_value=[a, b, c]) as request):
            self.assertEqual(len(truck_plan("Start", "End", departure)[2]), 3)
            request.assert_called_once()

    def test_controlled_demo_and_all_blocked_outcome(self):
        departure = datetime.now(timezone.utc) + timedelta(hours=1)
        trip = {**self.trip(departure), "demo": True, "cargoWeightLb": 30_000}
        for spacing in (10, 25, 50):
            with self.subTest(spacing=spacing):
                trip["checkpointSpacingMi"] = spacing
                result = analyze(trip, departure)
                routes = {route["id"]: route for route in result["routes"]}
                self.assertTrue(result["simulated"])
                self.assertEqual(result["recommendedRouteId"], "B")
                self.assertGreater(routes["B"]["durationMin"], routes["A"]["durationMin"])
                self.assertGreater(routes["A"]["severeMiles"], 0)
                self.assertFalse(routes["A"]["noTravel"])
                heavier = analyze({**trip, "cargoWeightLb": 30_001}, departure)
                self.assertTrue(next(r for r in heavier["routes"] if r["id"] == "A")["noTravel"])
        self.assertTrue(corridor(result, departure)["simulated"])
        with patch("planner.analysis.weather_at", return_value={"windMph": 58, "rainInPerHr": 0, "snowInPerHr": 0}):
            blocked = analyze(trip, departure)
        self.assertIsNone(blocked["recommendedRouteId"])
        self.assertTrue(all(r["noTravel"] for r in blocked["routes"]))
        self.assertIn("No recommended route", blocked["explanation"]["summary"])

    def test_weather_failures_preserve_truck_routes_and_retry_same_trip(self):
        departure = (datetime.now(timezone.utc) + timedelta(hours=1)).replace(minute=0, second=0, microsecond=0)
        trip = self.trip(departure)
        candidate = self.candidate([(38, -90), (38, -89)])
        headers = Message()
        headers["Retry-After"] = "90"
        throttled = HTTPError("https://example.com", 429, "Too Many Requests", headers, None)
        for failure in (throttled, TimeoutError()):
            with self.subTest(failure=failure):
                cache.clear()
                with (patch("planner.analysis.geocode", side_effect=self.places()),
                      patch("planner.analysis.candidate_routes", side_effect=[[candidate], []]) as here,
                      patch("planner.providers.urlopen", side_effect=failure),
                      patch("planner.analysis.wind_windows", return_value={})):
                    response = self.client.post("/api/route-analyses/", trip, content_type="application/json")
                self.assertEqual(response.status_code, 200)
                incomplete = response.json()
                self.assertIsNone(incomplete["recommendedRouteId"])
                route = incomplete["routes"][0]
                self.assertTrue(route["weatherUnavailable"])
                self.assertIsNone(route["severeMiles"])
                self.assertTrue(route["geometry"])
                self.assertEqual(route["durationMin"], 60)
                self.assertEqual(route["arrivalAt"], (departure + timedelta(hours=1)).isoformat())
                self.assertEqual(here.call_count, 2)
                cache.delete(WEATHER_COOLDOWN_KEY)

                def weather(points, until, **options):
                    return {weather_point(point): self.forecasts(departure) for point in points}

                with (patch("planner.analysis.candidate_routes") as here,
                      patch("planner.analysis.forecasts", side_effect=weather)):
                    response = self.client.post("/api/route-analyses/", trip, content_type="application/json")
                here.assert_not_called()
                self.assertEqual(response.status_code, 200)
                restored = response.json()
                self.assertEqual(restored["recommendedRouteId"], "A")
                self.assertEqual(restored["routes"][0]["geometry"], route["geometry"])
                self.assertFalse(restored["routes"][0]["weatherUnavailable"])

    def test_incomplete_competing_route_withholds_recommendation(self):
        departure = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
        a = self.candidate([(38, -90), (38, -89.5), (38, -89)])
        b = self.candidate([(38, -90), (38.3, -89.5), (38, -89)])

        def weather(points, until, **options):
            return {weather_point(point): self.forecasts(departure) for point in points if point[1] < 38.2}

        with (patch("planner.analysis.geocode", side_effect=self.places()),
              patch("planner.analysis.candidate_routes", side_effect=[[a, b], []]),
              patch("planner.analysis.forecasts", side_effect=weather),
              patch("planner.analysis.wind_windows", return_value={})):
            result = analyze(self.trip(departure), departure)
        self.assertIsNone(result["recommendedRouteId"])
        self.assertEqual([r["weatherUnavailable"] for r in result["routes"]], [False, True])
        checkpoints = result["routes"][1]["checkpoints"]
        self.assertEqual([point["mile"] for point in checkpoints[:-1]], [0, 25])
        self.assertAlmostEqual(checkpoints[-1]["mile"], 50)
        self.assertIsNone(checkpoints[1]["weather"])
        self.assertIsNone(checkpoints[1]["assessment"])

    def test_road_response_precedes_weather_and_reuses_the_routing_plan(self):
        departure = (datetime.now(timezone.utc) + timedelta(hours=1)).replace(minute=0, second=0, microsecond=0)
        trip = self.trip(departure)
        candidate = self.candidate([(38, -90), (38, -89)])
        with (patch("planner.analysis.geocode", side_effect=self.places()),
              patch("planner.analysis.candidate_routes", side_effect=[[candidate], []]) as here,
              patch("planner.analysis.forecasts") as forecast):
            response = self.client.post("/api/route-options/", trip, content_type="application/json")
            self.assertEqual(response.status_code, 200)
            self.assertIn("roads;dur=", response.headers["Server-Timing"])
            self.assertEqual(response.json()["routes"][0]["durationMin"], 60)
            self.assertIsNone(response.json()["recommendedRouteId"])
            forecast.assert_not_called()
            forecast.side_effect = lambda points, until, **options: {
                weather_point(point): self.forecasts(departure) for point in points
            }
            full = self.client.post("/api/route-analyses/", trip, content_type="application/json")
        self.assertEqual(full.json()["recommendedRouteId"], "A")
        self.assertEqual(full.json()["routes"][0]["geometry"], response.json()["routes"][0]["geometry"])
        self.assertEqual(here.call_count, 2)
        forecast.assert_called_once()

    def test_risk_segments_cover_the_same_bands_as_exposure(self):
        route = Route.from_here(self.candidate([(38, -90), (38, -89)]), "Route")
        samples = route.checkpoints(25)
        checkpoints = [
            {"mile": 0, "assessment": {"level": "low"}},
            {"mile": 50, "assessment": {"level": "severe"}},
        ]
        segments = route.risk_segments(samples, checkpoints)
        self.assertEqual([segment["level"] for segment in segments], ["low", None, "severe"])
        for mile, left, right in zip((12.5, 37.5), segments, segments[1:]):
            point = route.sample(mile * METERS_PER_MILE)[0]
            self.assertEqual(left["geometry"][-1], point)
            self.assertEqual(right["geometry"][0], point)

    def test_controlled_corridor_changes_over_the_forecast_horizon(self):
        departure = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
        trip = {**self.trip(departure), "demo": True}
        weather = corridor(analyze(trip, departure), departure)
        self.assertTrue(any(cell["hourly"][0] != cell["hourly"][48] for cell in weather["cells"]))

    def test_wind_fallback_recovers_exact_checkpoints_without_ranking(self):
        departure = datetime.now(timezone.utc) + timedelta(hours=1)
        trip = self.trip(departure)
        a = self.candidate([(38, -90), (38, -89.5), (38, -89)])
        b = self.candidate([(38, -90), (38.3, -89.5), (38, -89)])

        def nws(points, **kwargs):
            return {point: [(departure, departure + timedelta(hours=2), 46 if point[1] > 38.2 else 20)]
                    for point in points}

        with (patch("planner.analysis.geocode", side_effect=self.places()),
              patch("planner.analysis.candidate_routes", side_effect=[[a, b], []]),
              patch("planner.analysis.forecasts", return_value={}),
              patch("planner.analysis.wind_windows", side_effect=nws) as wind):
            result = analyze({**trip, "cargoWeightLb": 30_001}, departure)
        self.assertEqual(len(wind.call_args.args[0]), 4)
        self.assertIsNone(result["recommendedRouteId"])
        routes = {r["id"]: r for r in result["routes"]}
        self.assertTrue(routes["B"]["noTravel"])
        for route in routes.values():
            self.assertIsNone(route["severeMiles"])
            self.assertEqual(route["fullWeatherCount"], 0)
            self.assertEqual(route["windOnlyCount"], 3)
            self.assertTrue(all(segment["level"] is None for segment in route["riskSegments"]))
            self.assertTrue(all(p["weather"]["rainInPerHr"] is None for p in route["checkpoints"]))
        self.assertIn("NWS wind", " ".join(result["explanation"]["points"]))

    def test_long_route_keeps_every_planned_checkpoint_with_wind_only_fallback(self):
        departure = datetime.now(timezone.utc) + timedelta(hours=1)
        candidate = self.candidate([(34, -118), (39, -86)])
        candidate["sections"][0]["summary"] = {"length": 2069.68 * METERS_PER_MILE, "duration": 110_280}

        def wind(points, **kwargs):
            window = [(departure, departure + timedelta(days=2), 20)]
            return {point: window for point in points}

        for spacing, count in ((10, 208), (25, 84), (50, 43)):
            with (self.subTest(spacing=spacing),
                  patch("planner.analysis.geocode", side_effect=self.places()),
                  patch("planner.analysis.candidate_routes", side_effect=[[candidate], []]),
                  patch("planner.analysis.forecasts", return_value={}),
                  patch("planner.analysis.wind_windows", side_effect=wind)):
                cache.clear()
                trip = {**self.trip(departure), "checkpointSpacingMi": spacing}
                roads = self.client.post("/api/route-options/", trip, content_type="application/json").json()["routes"][0]
                ranked = analyze(trip, departure)["routes"][0]
                self.assertEqual(ranked["checkpointCount"], count)
                self.assertEqual(ranked["windOnlyCount"], 5)
                self.assertEqual([p["mile"] for p in ranked["checkpoints"][:-1]],
                                 list(range(0, 2070, spacing)))
                self.assertAlmostEqual(ranked["checkpoints"][-1]["mile"], 2069.68)
                self.assertEqual(sum(p["source"] == "unavailable" for p in ranked["checkpoints"]), count - 5)
                self.assertTrue(all(p["assessment"] is None for p in roads["checkpoints"]))
                self.assertEqual([p["arrivalAt"] for p in ranked["checkpoints"]],
                                 [p["arrivalAt"] for p in roads["checkpoints"]])

    def test_nws_dry_grid_can_score_every_checkpoint(self):
        departure = (datetime.now(timezone.utc) + timedelta(hours=2)).replace(minute=0, second=0, microsecond=0)
        candidate = self.candidate([(38, -90), (38, -89)])
        start, end = departure - timedelta(hours=1), departure + timedelta(hours=2)

        def windows(points, **kwargs):
            return {point: ([(start, end, 32.18688)], [(start, end, 0)], [(start, end, 0)], "America/Chicago")
                    for point in points}

        with (patch("planner.analysis.geocode", side_effect=self.places()),
              patch("planner.analysis.candidate_routes", side_effect=[[candidate], []]),
              patch("planner.analysis.forecasts", return_value={}),
              patch("planner.analysis.grid_windows", side_effect=windows)):
            result = analyze(self.trip(departure), departure)
        self.assertEqual(result["recommendedRouteId"], "A")
        route = result["routes"][0]
        self.assertEqual(route["fullWeatherCount"], 3)
        self.assertEqual(route["arrivalTimeZone"], "America/Chicago")
        self.assertTrue(all(p["source"] == "nws_grid" for p in route["checkpoints"]))

    def test_dense_trip_retains_full_grid_coverage_above_twelve_points(self):
        departure = datetime.now(timezone.utc) + timedelta(hours=2)
        raw = [
            self.candidate([(38, -90), (lat, -89.5), (38, -89)])
            for lat in (38, 38.2, 38.4)
        ]
        for candidate in raw:
            candidate["sections"][0]["summary"]["length"] = 101 * METERS_PER_MILE
        window = [(departure - timedelta(hours=1), departure + timedelta(hours=2), 0)]
        points_by_spacing = []
        for spacing in (10, 25, 50):
            def windows(points, *, deadline):
                unique = set(points)
                points_by_spacing.append(len(unique))
                return {point: (window, window, window, "America/Chicago") for point in unique}

            with (patch("planner.analysis.geocode", side_effect=self.places()),
                  patch("planner.analysis.candidate_routes", return_value=raw),
                  patch("planner.analysis.forecasts", return_value={}),
                  patch("planner.analysis.grid_windows", side_effect=windows),
                  patch("planner.analysis.wind_windows") as wind):
                result = analyze({**self.trip(departure), "checkpointSpacingMi": spacing}, departure)
            self.assertEqual(result["recommendedRouteId"], "A")
            self.assertTrue(all(route["fullWeatherCount"] == route["checkpointCount"] for route in result["routes"]))
            wind.assert_not_called()
        self.assertGreater(points_by_spacing[0], 12)
        self.assertLessEqual(points_by_spacing[-1], 12)

    def test_overlap_dedup_accepts_short_deviations_but_keeps_real_alternatives(self):
        main = self.candidate([(38, -90), (38, -89)])
        detour = self.candidate([(38, -90), (38, -89.9),
                                  (38.006, -89.895), (38, -89.89), (38, -89)])
        alternative = self.candidate([(38, -90), (38.2, -89.5), (38, -89)])
        route = Route.from_here(main, "Main")
        self.assertTrue(same_path(route, Route.from_here(detour, "Minor deviation")))
        self.assertFalse(same_path(route, Route.from_here(alternative, "Alternate")))

    @staticmethod
    def candidate(coordinates):
        return {"sections": [{
            "polyline": encode(coordinates),
            "summary": {"length": 50 * METERS_PER_MILE, "duration": 3600},
        }]}

    @staticmethod
    def places():
        return [{"name": "Start", "coordinates": (-90, 38)}, {"name": "End", "coordinates": (-89, 38)}]

    @staticmethod
    def trip(departure):
        return {"origin": "Start", "destination": "End", "departureAt": departure.isoformat(),
                "cargoWeightLb": 30_000, "checkpointSpacingMi": 25}

    @staticmethod
    def forecasts(instant):
        return {"timezone": "America/Chicago", "hourly": {
            "time": [int((instant + timedelta(hours=i)).timestamp()) for i in range(50)],
            "wind_speed_10m": [20] * 50, "rain": [0] * 50, "showers": [0] * 50, "snowfall": [0] * 50,
        }}
