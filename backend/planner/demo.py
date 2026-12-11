from datetime import timedelta
from itertools import accumulate

from .providers import weather_point
from .route import METERS_PER_MILE, Route


def demo_plan():
    start = {"name": "St. Louis, MO", "coordinates": (-90.2, 38.63)}
    finish = {"name": "Indianapolis, IN", "coordinates": (-86.16, 39.77)}
    routes = []
    for name, band, miles, minutes in (
        ("Direct corridor", 39.2, (40, 160, 40), (40, 155, 40)),
        ("Southern bypass", 38.2, (55, 160, 65), (65, 165, 65)),
        ("Northern bypass", 40.4, (70, 160, 65), (75, 165, 65)),
    ):
        points = [start["coordinates"], (-89.6, band), (-86.8, band), finish["coordinates"]]
        routes.append(Route(points, list(accumulate((v * METERS_PER_MILE for v in miles), initial=0)),
                            list(accumulate((v * 60 for v in minutes), initial=0)), name, False))
    return start, finish, routes


def demo_forecasts(points, departure, until):
    start = departure.replace(minute=0, second=0, microsecond=0)
    count = (until - start) // timedelta(hours=1) + 2
    hours = [int((start + timedelta(hours=i)).timestamp()) for i in range(count)]
    result = {}
    for point in points:
        _, lat = point
        wind = 58 if lat >= 40.1 else 46 if 38.95 <= lat <= 39.5 else 18
        result[weather_point(point)] = {
            "timezone": "America/Chicago" if point[0] < -87.5 else "America/Indiana/Indianapolis",
            "hourly": {
                "time": hours, "wind_speed_10m": [wind if i < 8 else (40 if lat < 38.8 else 22) for i in range(count)],
                "rain": [0] * count, "showers": [0] * count, "snowfall": [0] * count,
            },
        }
    return result
