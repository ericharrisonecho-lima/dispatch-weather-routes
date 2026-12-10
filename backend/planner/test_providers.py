import json
from datetime import datetime, timedelta, timezone
from email.message import Message
from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError

from django.core.cache import cache
from django.test import SimpleTestCase

from .providers import PlannerFailure, forecasts, request_json


class ForecastProviderTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_retries_a_short_throttle_once(self):
        headers = Message()
        headers["Retry-After"] = "1"
        throttled = HTTPError("https://example.com", 429, "Too Many Requests", headers, None)
        with (patch("planner.providers.urlopen", side_effect=[throttled, BytesIO(b'{"hourly": {}}')]) as open_url,
              patch("planner.providers.sleep") as sleep):
            self.assertEqual(request_json("https://example.com", {}, "Open-Meteo"), {"hourly": {}})
        self.assertEqual(open_url.call_count, 2)
        sleep.assert_called_once_with(1)

    def test_honors_a_longer_limit_across_requests(self):
        headers = Message()
        headers["Retry-After"] = "90"
        throttled = HTTPError("https://example.com", 429, "Too Many Requests", headers, None)
        with patch("planner.providers.urlopen", side_effect=throttled) as open_url:
            for _ in range(2):
                with self.assertRaises(PlannerFailure) as error:
                    request_json("https://example.com", {}, "Open-Meteo")
                self.assertEqual(error.exception.status, 429)
        open_url.assert_called_once()

    def test_reuses_a_forecast_for_a_different_horizon_it_already_covers(self):
        now = datetime.now(timezone.utc)
        point = (-87.63, 41.88)
        response = {"hourly": {"time": [int((now + timedelta(days=5)).timestamp())]}}
        with patch("planner.providers.urlopen", return_value=BytesIO(json.dumps(response).encode())) as open_url:
            forecasts([point], now + timedelta(days=3))
            forecasts([point], now + timedelta(days=1))
            open_url.assert_called_once()
