from datetime import datetime, timedelta, timezone
from email.message import Message
from urllib.error import HTTPError
from unittest.mock import patch

from django.core.cache import cache
from django.test import SimpleTestCase

from .analysis import corridor
from .demo import demo_plan
from .nws import grid_reading, wind_forecasts
from .providers import WEATHER_COOLDOWN_KEY, weather_point


class CorridorFallbackTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.departure = (datetime.now(timezone.utc) + timedelta(days=1)).replace(
            hour=14, minute=0, second=0, microsecond=0,
        )
        _, _, routes = demo_plan()
        self.result = {
            "trip": {"cargoWeightLb": 30_001},
            "routes": [{"geometry": route.points} for route in routes],
        }
        self.period = {
            "startTime": self.departure.isoformat(),
            "endTime": (self.departure + timedelta(hours=1)).isoformat(),
            "windSpeed": "40 to 46 mph",
        }

    def test_open_meteo_429_returns_labeled_bounded_nws_overlay(self):
        headers = Message()
        headers["Retry-After"] = "90"
        throttled = HTTPError("https://api.open-meteo.com", 429, "Too Many Requests", headers, None)
        with (patch("planner.providers.urlopen", side_effect=throttled),
              patch("planner.nws._periods", return_value=[self.period]) as nws):
            result = corridor(self.result, self.departure)
        self.assertTrue(cache.get(WEATHER_COOLDOWN_KEY))
        self.assertEqual(result["source"], "nws_wind")
        self.assertFalse(result["simulated"])
        self.assertGreater(nws.call_count, 0)
        self.assertLessEqual(nws.call_count, 12)
        for cell in result["cells"]:
            self.assertEqual(cell["hourly"], ["no_travel", *([None] * 48)])

    def test_partial_primary_forecast_keeps_covered_cells(self):
        def forecast(points, until, **options):
            first = self.departure
            return {weather_point(points[0]): {"hourly": {
                "time": [(first + timedelta(hours=i)).timestamp() for i in range(49)],
                "wind_speed_10m": [20] * 49, "rain": [0] * 49, "snowfall": [0] * 49,
                "showers": [0] * 49,
            }}}

        with (patch("planner.analysis.forecasts", side_effect=forecast),
              patch("planner.analysis.wind_forecasts") as nws):
            result = corridor(self.result, self.departure)
        nws.assert_not_called()
        self.assertEqual(result["source"], "open_meteo")
        self.assertEqual(sum(cell["hourly"][0] == "low" for cell in result["cells"]), 1)
        self.assertTrue(any(cell["hourly"][0] is None for cell in result["cells"]))

    def test_wind_period_uses_upper_sustained_speed_and_hour_boundaries(self):
        times = [self.departure, self.departure + timedelta(hours=1)]
        with patch("planner.nws._periods", return_value=[self.period]):
            self.assertEqual(wind_forecasts([(-90, 39)], times, 30_000), [["severe", None]])


    def test_nonzero_or_missing_accumulation_stays_unavailable(self):
        start = self.departure - timedelta(hours=1)
        end = self.departure + timedelta(hours=5)
        wind = [(start, end, 32.18688)]
        dry = [(start, end, 0)]
        for rain, snow in [([(start, end, 3)], dry), (dry, []), (dry, [(start, end, 3)])]:
            with self.subTest(rain=rain, snow=snow):
                reading, _ = grid_reading((wind, rain, snow, "UTC"), self.departure)
                self.assertEqual(reading["windMph"], 20)
                self.assertIsNone(reading["rainInPerHr"])
                self.assertIsNone(reading["snowInPerHr"])
