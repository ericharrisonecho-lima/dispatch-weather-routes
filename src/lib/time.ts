const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const ZONE_LABEL: Record<string, string> = {
  "America/Chicago": "CT",
  "America/Indiana/Indianapolis": "ET",
  "America/New_York": "ET",
  "America/Denver": "MT",
  "America/Phoenix": "MST",
  "America/Los_Angeles": "PT",
};

export function zoneLabel(timeZone: string, utcMs: number): string {
  return (
    ZONE_LABEL[timeZone] ??
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    })
      .formatToParts(utcMs)
      .find((part) => part.type === "timeZoneName")?.value ??
    timeZone
  );
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: string;
}

function wallClock(utcMs: number, timeZone: string): WallClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
  }).formatToParts(new Date(utcMs));
  const read = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    year: Number(read("year")),
    month: Number(read("month")),
    day: Number(read("day")),
    hour: Number(read("hour")) % 24,
    minute: Number(read("minute")),
    weekday: read("weekday"),
  };
}

/** "10:45 AM CT" - built by hand so server and browser render the same text. */
export function formatClock(iso: string, timeZone: string): string {
  const { hour, minute } = wallClock(Date.parse(iso), timeZone);
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"} ${zoneLabel(timeZone, Date.parse(iso))}`;
}

/** "Fri, Dec 11" */
export function formatDay(iso: string, timeZone: string): string {
  const { weekday, month, day } = wallClock(Date.parse(iso), timeZone);
  return `${weekday}, ${MONTHS[month - 1] ?? ""} ${day}`;
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** Turns a wall-clock date ("2026-12-11") and time ("08:00") in a zone into a UTC ISO string. */
export function zonedToUtcIso(date: string, time: string, timeZone: string): string | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{2}):(\d{2})/.exec(time);
  if (!dateMatch || !timeMatch) return null;
  const guess = Date.UTC(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
  );
  if (Number.isNaN(guess)) return null;
  const wall = wallClock(guess, timeZone);
  const offset = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute) - guess;
  return new Date(guess - offset).toISOString();
}
