from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from itertools import accumulate
from math import asin, cos, radians, sin, sqrt

from flexpolyline import decode

METERS_PER_MILE = 1609.344


def distance(a, b):
    lon1, lat1 = map(radians, a)
    lon2, lat2 = map(radians, b)
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 12_742_000 * asin(sqrt(min(1, h)))


@dataclass
class Route:
    points: list
    meters: list
    seconds: list
    name: str
    restricted: bool

    @classmethod
    def from_here(cls, route, fallback_name):
        labels = [label.get("name", {}).get("value") for label in route.get("routeLabels", [])]
        points, lengths, times = [], [], []
        restricted = False
        for section in route["sections"]:
            coords = [(lng, lat) for lat, lng, *_ in decode(section["polyline"])]
            if len(coords) < 2:
                continue
            summary = section["summary"]
            edges = [distance(a, b) for a, b in zip(coords, coords[1:])]
            spans = section.get("spans", [])
            valid = spans and spans[0]["offset"] == 0 and all(
                "length" in span and "duration" in span for span in spans
            )
            if not valid:
                spans = [{"offset": 0, **summary}]
            segment_lengths, segment_times = [], []
            for i, span in enumerate(spans):
                stop = spans[i + 1]["offset"] if i + 1 < len(spans) else len(edges)
                window = edges[span["offset"]:stop]
                total = sum(window)
                if not total:
                    continue
                segment_lengths.extend(span["length"] * edge / total for edge in window)
                segment_times.extend(span["duration"] * edge / total for edge in window)
            if len(segment_lengths) != len(edges) or not sum(segment_lengths) or not sum(segment_times):
                if not sum(edges):
                    continue
                segment_lengths = edges
                segment_times = edges
            length_scale = summary["length"] / sum(segment_lengths)
            time_scale = summary["duration"] / sum(segment_times)
            if points and coords[0] != points[-1]:
                lengths.append(0)
                times.append(0)
            points.extend(coords[1:] if points and coords[0] == points[-1] else coords)
            lengths.extend(length * length_scale for length in segment_lengths)
            times.extend(seconds * time_scale for seconds in segment_times)
            restricted |= any(notice.get("severity") == "critical" for notice in section.get("notices", []))
        return cls(points, list(accumulate(lengths, initial=0)), list(accumulate(times, initial=0)),
                   " / ".join(filter(None, labels)) or fallback_name, restricted)

    def sample(self, meters):
        if meters >= self.meters[-1]:
            return self.points[-1], self.seconds[-1]
        i = bisect_right(self.meters, meters) - 1
        fraction = (meters - self.meters[i]) / (self.meters[i + 1] - self.meters[i])
        a, b = self.points[i:i + 2]
        point = tuple(start + fraction * (end - start) for start, end in zip(a, b))
        seconds = self.seconds[i] + fraction * (self.seconds[i + 1] - self.seconds[i])
        return point, seconds

    def checkpoints(self, spacing_mi):
        end = self.meters[-1]
        step = spacing_mi * METERS_PER_MILE
        count = int(end // step)
        checkpoints = [
            (*self.sample(i * step), i * spacing_mi)
            for i in range(count + 1) if i * step < end - 0.01
        ]
        return [*checkpoints, (*self.sample(end), end / METERS_PER_MILE)]


    def risk_segments(self, samples, checkpoints):
        # Match the half-distance attribution used by exposure().
        known = {point["mile"]: point["assessment"]["level"] for point in checkpoints}
        distances = [mile * METERS_PER_MILE for _, _, mile in samples]
        boundaries = [0, *((a + b) / 2 for a, b in zip(distances, distances[1:])), self.meters[-1]]
        bands = []
        for i, (_, _, mile) in enumerate(samples):
            level = known.get(mile)
            if bands and bands[-1][2] == level:
                bands[-1] = (bands[-1][0], boundaries[i + 1], level)
            else:
                bands.append((boundaries[i], boundaries[i + 1], level))
        return [{
            "level": level,
            "geometry": [self.sample(start)[0],
                         *self.points[bisect_right(self.meters, start):bisect_left(self.meters, end)],
                         self.sample(end)[0]],
        } for start, end, level in bands]
