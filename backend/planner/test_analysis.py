from datetime import datetime, timedelta, timezone
from unittest import TestCase
from unittest.mock import patch

from flexpolyline import encode

from .analysis import analyze, corridor
from .providers import weather_point
from .risk import assess, weather_at
from .route import METERS_PER_MILE


class AnalysisTests(TestCase):
    def test_threshold_boundaries(self):
        def risk(wind=0, cargo=0, rain=0, snow=0):
            return assess({"windMph": wind, "rainInPerHr": rain, "snowInPerHr": snow}, cargo)["level"]
        self.assertEqual(risk(24.99), "low")
        self.assertEqual(risk(25), "moderate")
        self.assertEqual(risk(35, 40_000), "high")
        self.assertEqual(risk(35, 40_001), "severe")
        self.assertEqual(risk(45, 30_000), "severe")
        self.assertEqual(risk(45, 30_001), "no_travel")
        self.assertEqual(risk(55), "no_travel")
        self.assertEqual(risk(rain=0.25), "high")
        self.assertEqual(risk(rain=1, snow=3), "severe")
        self.assertEqual(risk(snow=3.01), "no_travel")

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

        def weather(points, until):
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

    @staticmethod
    def forecasts(instant):
        return {"timezone": "America/Chicago", "hourly": {
            "time": [int((instant + timedelta(hours=i)).timestamp()) for i in range(50)],
            "wind_speed_10m": [20] * 50, "rain": [0] * 50, "showers": [0] * 50, "snowfall": [0] * 50,
        }}
