from bisect import bisect_left, bisect_right

from .providers import PlannerFailure

LEVELS = ("low", "moderate", "high", "severe", "no_travel")
DECISIONS = ("Low forecast risk", "Use caution", "Expect hazardous conditions",
             "Consider a lower-risk route or a later departure", "Do not travel")


def weather_at(forecast, instant):
    hourly = forecast["hourly"]
    stamp = instant.timestamp()
    hour = bisect_left(hourly["time"], stamp)
    if hour >= len(hourly["time"]) or stamp < hourly["time"][0]:
        raise PlannerFailure("The forecast does not cover the planned arrival time.", "invalid_trip", 422)
    wind = hourly["wind_speed_10m"][hour]
    rain, showers, snow = (hourly[field][hour] for field in ("rain", "showers", "snowfall"))
    if None in (wind, rain, showers, snow):
        raise PlannerFailure("Open-Meteo has an incomplete forecast along this trip.")
    if hourly["time"][hour] != stamp:
        previous = hourly["wind_speed_10m"][hour - 1]
        if previous is None:
            raise PlannerFailure("Open-Meteo has an incomplete wind forecast along this trip.")
        fraction = (stamp - hourly["time"][hour - 1]) / (hourly["time"][hour] - hourly["time"][hour - 1])
        wind = previous + fraction * (wind - previous)
    # Rain, showers and snow values are totals over the preceding hour.
    return {"windMph": wind, "rainInPerHr": (rain + showers) / 25.4, "snowInPerHr": snow / 2.54}


def wind_risk(wind, cargo):
    wind_level = bisect_right((25, 35, 45, 55), wind)
    wind_reason = f"{wind:.1f} mph sustained wind."
    if 45 <= wind < 55 and cargo > 30_000:
        wind_level = 4
        wind_reason = "Wind from 45 to below 55 mph with cargo over 30,000 lb."
    elif 35 <= wind < 45 and cargo > 40_000:
        wind_level = 3
        wind_reason = "Wind from 35 to below 45 mph with cargo over 40,000 lb."
    return wind_level, wind_reason


def assess_wind(wind, cargo):
    level, reason = wind_risk(wind, cargo)
    return {"level": LEVELS[level], "factor": "wind", "reason": reason,
            "decision": DECISIONS[level] if level else "Wind is below the moderate threshold"}


def assess(reading, cargo):
    wind, rain, snow = (reading[k] for k in ("windMph", "rainInPerHr", "snowInPerHr"))
    wind_level, wind_reason = wind_risk(wind, cargo)
    level, factor, reason = max([
        (wind_level, "wind", wind_reason),
        (4 if rain > 1 else bisect_right((0.10, 0.25, 0.50), rain), "rain", f"{rain:.2f} in/hr rain."),
        (4 if snow > 3 else bisect_right((0.5, 1, 2), snow), "snow", f"{snow:.2f} in/hr snowfall."),
    ], key=lambda item: item[0])
    return {"level": LEVELS[level], "factor": factor if level else "none",
            "decision": DECISIONS[level], "reason": reason if level else "Wind, rain and snow are below the moderate thresholds."}


def exposure(checkpoints):
    miles = [0.0] * len(LEVELS)
    for left, right in zip(checkpoints, checkpoints[1:]):
        half = (right["mile"] - left["mile"]) / 2
        for point in (left, right):
            miles[LEVELS.index(point["assessment"]["level"])] += half
    return miles
