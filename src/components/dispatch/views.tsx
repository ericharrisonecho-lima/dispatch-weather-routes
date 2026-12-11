import { ArrowLeft, ArrowRight, CloudSun, FlaskConical, Pencil, X } from "lucide-react";
import type { FormEvent, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatClock, formatDay, formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
  RISK_LABEL,
  RISK_LEVELS,
  planner,
  type Checkpoint,
  type CheckpointSpacingMi,
  type LocationChoices,
  type RiskLevel,
  type RouteAnalysis,
  type RouteOption,
} from "@/planner";

import { RiskBadge, RiskMark, RouteBadge } from "./risk-ui";

const number = new Intl.NumberFormat("en-US");

function ViewHeading({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
      <h2 className="min-w-0 truncate text-base font-semibold tracking-tight">{children}</h2>
      {aside}
    </div>
  );
}

function EditTripButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={onClick}
      className="shrink-0 text-primary"
    >
      <Pencil aria-hidden />
      Edit trip
    </Button>
  );
}

function BackButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="-ml-1 inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-sm font-medium text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <ArrowLeft aria-hidden className="size-4" />
      {children}
    </button>
  );
}

/* ───────────────────────── 1. Trip Planner ───────────────────────── */

export interface TripForm {
  origin: string;
  destination: string;
  date: string;
  time: string;
  timeZone: string;
  cargoWeightLb: string;
  spacing: CheckpointSpacingMi;
  demo?: boolean;
}

const DEPARTURE_ZONES = [
  ["America/New_York", "Eastern"],
  ["America/Chicago", "Central"],
  ["America/Denver", "Mountain"],
  ["America/Phoenix", "Arizona"],
  ["America/Los_Angeles", "Pacific"],
  ["UTC", "UTC"],
] as const;

const SPACING_OPTIONS: CheckpointSpacingMi[] = [10, 25, 50];

export function PlannerView({
  form,
  onChange,
  locationChoices,
  onSubmit,
  onUseSample,
  onToggleDemo,
  error,
  pending,
}: {
  form: TripForm;
  onChange: (patch: Partial<TripForm>) => void;
  locationChoices: LocationChoices | null;
  onSubmit: () => void;
  onUseSample: () => void;
  onToggleDemo: () => void;
  error: string | null;
  pending: boolean;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <form onSubmit={submit} className="space-y-3.5" aria-labelledby="planner-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="planner-heading" className="text-base font-semibold tracking-tight">
          Trip Planner
        </h2>
        {planner.mode === "live" ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onToggleDemo}
            disabled={pending}
          >
            {form.demo ? "Back to live trip" : "Load risk demo"}
          </Button>
        ) : null}
      </div>
      {form.demo ? (
        <p role="note" className="rounded-lg bg-muted p-2.5 text-sm">
          <strong>Controlled weather demo.</strong> Analyze at 30,000 lb, then edit the cargo weight
          to 30,001 lb and reanalyze to see how 46 mph wind changes eligibility.
        </p>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="trip-origin">From</Label>
        <Input
          id="trip-origin"
          required
          autoComplete="off"
          readOnly={form.demo}
          value={form.origin}
          onChange={(e) => onChange({ origin: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="trip-destination">To</Label>
        <Input
          id="trip-destination"
          required
          autoComplete="off"
          readOnly={form.demo}
          value={form.destination}
          onChange={(e) => onChange({ destination: e.target.value })}
        />
      </div>
      {locationChoices ? (
        <fieldset className="space-y-1.5 rounded-lg border border-border p-2.5">
          <legend className="px-1 text-sm font-medium">
            Choose your {locationChoices.field === "origin" ? "origin" : "destination"}
          </legend>
          {locationChoices.choices.map((choice) => (
            <Button
              key={choice}
              type="button"
              variant="outline"
              size="sm"
              className="w-full justify-start"
              onClick={() => onChange({ [locationChoices.field]: choice })}
            >
              {choice}
            </Button>
          ))}
        </fieldset>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="trip-date">Departure date</Label>
          <Input
            id="trip-date"
            type="date"
            required
            value={form.date}
            onChange={(e) => onChange({ date: e.target.value })}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="trip-time">
            Departure time{planner.mode === "sample" ? " (CT)" : ""}
          </Label>
          <Input
            id="trip-time"
            type="time"
            required
            value={form.time}
            onChange={(e) => onChange({ time: e.target.value })}
          />
        </div>
      </div>
      {planner.mode === "live" ? (
        <div className="space-y-1.5">
          <Label htmlFor="trip-zone">Departure time zone</Label>
          <select
            id="trip-zone"
            value={form.timeZone}
            onChange={(event) => onChange({ timeZone: event.target.value })}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            {DEPARTURE_ZONES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="trip-cargo">Cargo weight (lb)</Label>
        <Input
          id="trip-cargo"
          type="number"
          inputMode="numeric"
          min={planner.mode === "live" ? 0 : 1}
          step={1}
          required
          value={form.cargoWeightLb}
          onChange={(e) => onChange({ cargoWeightLb: e.target.value })}
        />
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-sm leading-none font-medium">Checkpoint every</legend>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
          {SPACING_OPTIONS.map((miles) => (
            <label key={miles} className="cursor-pointer">
              <input
                type="radio"
                name="trip-spacing"
                value={miles}
                checked={form.spacing === miles}
                onChange={() => onChange({ spacing: miles })}
                className="peer sr-only"
              />
              <span className="block rounded-md py-1.5 text-center text-sm font-medium text-muted-foreground peer-checked:bg-card peer-checked:text-foreground peer-checked:shadow-xs peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50">
                {miles} miles
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {error ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-no-travel/25 bg-no-travel-soft p-3 text-sm"
        >
          <p>{error}</p>
          <Button type="button" variant="outline" size="sm" onClick={onUseSample}>
            {planner.mode === "sample" ? "Use sample trip" : "Use example trip"}
          </Button>
        </div>
      ) : null}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Analyzing…" : "Analyze routes"}
      </Button>
    </form>
  );
}

/* ───────────────────────── 2. Dispatch Briefing ───────────────────────── */

function routeEta(route: RouteOption, departureAt: string) {
  const zone = route.arrivalTimeZone;
  const clock = formatClock(route.arrivalAt, zone);
  const day = formatDay(route.arrivalAt, zone);
  return day === formatDay(departureAt, zone) ? clock : `${day}, ${clock}`;
}

function SevereSummary({ route }: { route: RouteOption }) {
  if (route.truckRestriction) return <span className="text-no-travel">Truck restriction</span>;
  if (route.noTravel) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-no-travel">
        <X aria-hidden className="size-4" strokeWidth={3.25} />
        No Travel
      </span>
    );
  }
  if (route.windOnlyCount)
    return <span className="font-medium">Wind forecast · {route.windOnlyCount} checkpoints</span>;
  if (route.weatherUnavailable)
    return (
      <span className="font-medium">
        {route.fullWeatherCount ? "Partial forecast" : "Weather unavailable"}
      </span>
    );
  return (
    <span>
      {route.severeMiles} Severe mi
      {route.highMiles != null ? ` · ${route.highMiles} High mi` : ""}
    </span>
  );
}

export function TripSummary({ analysis }: { analysis: RouteAnalysis }) {
  const { trip, origin, destination } = analysis;
  return (
    <p className="text-xs text-muted-foreground">
      {origin.name} to {destination.name} · {formatDay(trip.departureAt, origin.timeZone)},{" "}
      {formatClock(trip.departureAt, origin.timeZone)} · {number.format(trip.cargoWeightLb)} lb ·
      every {trip.checkpointSpacingMi} mi
    </p>
  );
}

export function BriefingView({
  analysis,
  selectedRouteId,
  onSelectRoute,
  onOpenRoute,
  onOpenWeather,
  onEditTrip,
  checkingWeather,
  onInspectCheckpoint,
  onRetryWeather,
  retrying,
  retryError,
}: {
  analysis: RouteAnalysis;
  selectedRouteId: string;
  onSelectRoute: (routeId: string) => void;
  onOpenRoute: () => void;
  onOpenWeather: () => void;
  onEditTrip: () => void;
  checkingWeather: boolean;
  onInspectCheckpoint: (id: string, mile: number) => void;
  onRetryWeather: () => void;
  retrying: boolean;
  retryError: string | null;
}) {
  const selected = analysis.routes.find((r) => r.id === selectedRouteId);
  const missingWeather =
    analysis.routes.some((route) => route.weatherUnavailable) ||
    Boolean(retryError && !analysis.recommendedRouteId);
  const hasWind = analysis.routes.some((route) => route.windOnlyCount);
  const best = analysis.routes.find((route) => route.id === analysis.recommendedRouteId);
  const faster =
    best &&
    analysis.routes
      .filter(
        (route) =>
          !route.noTravel && route.durationMin < best.durationMin && route.severeMiles != null,
      )
      .sort((a, b) => a.durationMin - b.durationMin)[0];
  const avoided = (faster?.severeMiles ?? 0) - (best?.severeMiles ?? 0);
  const tradeoff =
    best && faster && avoided > 0
      ? { minutes: best.durationMin - faster.durationMin, avoided, faster }
      : null;
  const evidence = tradeoff?.faster.checkpoints.find(
    (point) => point.assessment?.level === "severe",
  );
  return (
    <div className="space-y-3">
      <ViewHeading aside={<EditTripButton onClick={onEditTrip} />}>Dispatch Briefing</ViewHeading>
      <TripSummary analysis={analysis} />
      {analysis.simulated ? (
        <p role="note" className="flex gap-2 rounded-lg bg-muted p-2.5 text-xs text-foreground">
          <FlaskConical aria-hidden className="mt-px size-4 shrink-0 text-muted-foreground" />
          <span>
            <strong className="font-semibold">
              {analysis.trip.demo ? "Controlled weather demo." : "Simulated data."}
            </strong>{" "}
            {analysis.trip.demo
              ? "These sample routes use the same risk and ranking rules as a live trip."
              : "Routes, times and weather are samples."}
          </span>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {analysis.routes.length} {analysis.simulated ? "sample" : "truck"}{" "}
        {analysis.routes.length === 1 ? "route" : "routes"} available
      </p>
      {checkingWeather ? (
        <p role="status" className="rounded-lg bg-muted p-3 text-sm">
          Checking weather…
        </p>
      ) : null}
      {missingWeather && !checkingWeather ? (
        <div
          role="status"
          className="space-y-2 rounded-lg border border-border bg-muted p-3 text-sm"
        >
          <p>
            {hasWind
              ? "Full weather coverage is limited. NWS wind forecasts are available at selected checkpoints."
              : "Full weather coverage is unavailable. Route distances and ETAs are available."}
          </p>
          {retryError ? <p>{retryError}</p> : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onRetryWeather}
            disabled={retrying}
          >
            {retrying ? "Retrying weather…" : "Retry full forecast"}
          </Button>
        </div>
      ) : null}
      <ul className="space-y-2" aria-label="Route options">
        {analysis.routes.map((route) => {
          const active = route.id === selectedRouteId;
          return (
            <li key={route.id}>
              <button
                type="button"
                aria-pressed={active}
                aria-label={`Route ${route.id} ${route.name}`}
                onClick={() => onSelectRoute(route.id)}
                className={cn(
                  "grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-xl border p-3 text-left transition-colors focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50",
                  active ? "border-primary bg-accent" : "border-border bg-card hover:bg-muted",
                )}
              >
                <RouteBadge id={route.id} active={active} className="row-span-2 mt-0.5" />
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-semibold">{route.name}</span>
                  {route.id === analysis.recommendedRouteId ? (
                    <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
                      Recommended
                    </span>
                  ) : null}
                </span>
                <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {formatDuration(route.durationMin)}
                  </span>
                  <span>ETA {routeEta(route, analysis.trip.departureAt)}</span>
                  <span>{reading.format(route.distanceMi)} mi</span>
                  {checkingWeather ? null : <SevereSummary route={route} />}
                  {!checkingWeather &&
                  route.weatherUnavailable &&
                  (route.noTravel || route.truckRestriction) ? (
                    <span>Weather unavailable</span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!checkingWeather ? (
        <section aria-labelledby="briefing-why" className="space-y-1.5">
          <h3
            id="briefing-why"
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            Why this order
          </h3>
          {tradeoff ? (
            <p className="text-sm font-semibold">
              Route {best?.id} adds {tradeoff.minutes} min and avoids{" "}
              {reading.format(tradeoff.avoided)} Severe mi vs Route {tradeoff.faster.id}.
            </p>
          ) : null}
          {tradeoff && evidence ? (
            <button
              type="button"
              className="text-sm font-medium text-primary underline"
              onClick={() => onInspectCheckpoint(tradeoff.faster.id, evidence.mile)}
            >
              See Route {tradeoff.faster.id} forecast at mile {reading.format(evidence.mile)}
            </button>
          ) : null}
          <p className="text-sm">
            {analysis.explanation.summary || "No recommendation available."}
          </p>
          <ul className="list-disc space-y-1 pl-4 text-sm text-muted-foreground">
            {analysis.explanation.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <Button
          type="button"
          onClick={onOpenRoute}
          disabled={!selected || checkingWeather}
          className="min-w-0"
        >
          <span className="truncate">Route {selectedRouteId} details</span>
          <ArrowRight aria-hidden />
        </Button>
        <Button type="button" variant="outline" onClick={onOpenWeather} disabled={checkingWeather}>
          <CloudSun aria-hidden />
          Weather
        </Button>
      </div>
    </div>
  );
}

/* ───────────────────────── 3. Route Detail ───────────────────────── */

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-semibold">{children}</dd>
    </div>
  );
}

export function RouteView({
  route,
  spacing,
  departureAt,
  onBack,
  onOpenCheckpoint,
  onEditTrip,
}: {
  route: RouteOption;
  spacing: CheckpointSpacingMi;
  departureAt: string;
  onBack: () => void;
  onOpenCheckpoint: (mile: number) => void;
  onEditTrip: () => void;
}) {
  const highest = route.checkpoints.find((c) => c.mile === route.highestRiskCheckpointMile);
  return (
    <div className="space-y-3">
      <BackButton onClick={onBack}>Briefing</BackButton>
      <ViewHeading aside={<EditTripButton onClick={onEditTrip} />}>
        <span className="inline-flex items-center gap-2">
          <RouteBadge id={route.id} active />
          Route {route.id} · {route.name}
        </span>
      </ViewHeading>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl bg-muted p-3">
        <Stat label="ETA">{routeEta(route, departureAt)}</Stat>
        <Stat label="Duration">{formatDuration(route.durationMin)}</Stat>
        <Stat label="Distance">{reading.format(route.distanceMi)} mi</Stat>
        <Stat label="Exposure">
          <SevereSummary route={route} />
        </Stat>
      </dl>
      {route.weatherUnavailable ? (
        <p className="rounded-lg bg-muted p-2.5 text-sm">
          Full forecast at {route.fullWeatherCount ?? route.checkpoints.length} of{" "}
          {route.checkpointCount} checkpoints.
          {route.windOnlyCount ? ` NWS wind-only forecast at ${route.windOnlyCount} more.` : ""}
        </p>
      ) : null}
      {highest?.assessment ? (
        <section
          aria-labelledby="route-highest"
          className={cn(
            "space-y-1.5 rounded-xl border p-3",
            highest.assessment.level === "no_travel"
              ? "border-no-travel/25 bg-no-travel-soft"
              : "border-border",
          )}
        >
          <h3
            id="route-highest"
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            Highest-risk checkpoint
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            Mile {reading.format(highest.mile)} · {formatClock(highest.arrivalAt, highest.timeZone)}
            <RiskBadge level={highest.assessment.level} />
          </div>
          <p className="text-sm">{highest.assessment.decision}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenCheckpoint(highest.mile)}
          >
            Open mile {reading.format(highest.mile)}
          </Button>
        </section>
      ) : null}
      <section aria-labelledby="route-checkpoints" className="space-y-1.5">
        <h3
          id="route-checkpoints"
          className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
        >
          {route.checkpoints.length} checkpoints · every {spacing} mi
        </h3>
        {route.checkpoints.length ? (
          <ol className="divide-y divide-border rounded-xl border border-border">
            {route.checkpoints.map((checkpoint) => (
              <li key={checkpoint.id}>
                <button
                  type="button"
                  onClick={() => onOpenCheckpoint(checkpoint.mile)}
                  className="grid w-full cursor-pointer grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                >
                  <span className="font-semibold">Mile {reading.format(checkpoint.mile)}</span>
                  <span className="truncate text-muted-foreground">
                    {formatClock(checkpoint.arrivalAt, checkpoint.timeZone)}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                    {checkpoint.assessment ? (
                      <>
                        <RiskMark level={checkpoint.assessment.level} />
                        {RISK_LABEL[checkpoint.assessment.level]}
                        {checkpoint.source === "nws_wind" ? " wind" : ""}
                      </>
                    ) : (
                      <span className="text-muted-foreground">Weather unavailable</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        ) : null}
      </section>
    </div>
  );
}

/* ───────────────────────── 4. Checkpoint Detail ───────────────────────── */

const reading = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function CheckpointView({
  route,
  checkpoint,
  onBack,
  onEditTrip,
}: {
  route: RouteOption;
  checkpoint: Checkpoint;
  onBack: () => void;
  onEditTrip: () => void;
}) {
  const { weather, assessment } = checkpoint;
  const windOnly = checkpoint.source === "nws_wind";
  return (
    <div className="space-y-3">
      <BackButton onClick={onBack}>Route {route.id}</BackButton>
      <ViewHeading aside={<EditTripButton onClick={onEditTrip} />}>
        Checkpoint · Mile {reading.format(checkpoint.mile)}
      </ViewHeading>
      <p className="text-sm text-muted-foreground">
        Route {route.id} {route.name} · arrives{" "}
        <span className="font-medium text-foreground">
          {formatClock(checkpoint.arrivalAt, checkpoint.timeZone)}
        </span>
        , {formatDay(checkpoint.arrivalAt, checkpoint.timeZone)}
      </p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl bg-muted p-3">
        <Stat label="Sustained wind">
          {weather ? `${reading.format(weather.windMph)} mph` : "Unavailable"}
        </Stat>
        <Stat label="Rain">
          {weather?.rainInPerHr == null
            ? "Unavailable"
            : `${reading.format(weather.rainInPerHr)} in/hr`}
        </Stat>
        <Stat label="Snowfall">
          {weather?.snowInPerHr == null
            ? "Unavailable"
            : `${reading.format(weather.snowInPerHr)} in/hr`}
        </Stat>
        <Stat label="Cargo">{number.format(checkpoint.cargoWeightLb)} lb</Stat>
      </dl>
      {checkpoint.source === "nws_grid" ? (
        <p className="text-sm text-muted-foreground">
          National Weather Service grid forecast. No rain or snow is forecast for this period.
        </p>
      ) : null}
      {windOnly ? (
        <p className="text-sm text-muted-foreground">
          NWS wind forecast for this checkpoint. Rain and snow are unavailable.
        </p>
      ) : null}
      {assessment ? (
        <section
          aria-labelledby="checkpoint-decision"
          className={cn(
            "space-y-1.5 rounded-xl border p-3",
            assessment.level === "no_travel"
              ? "border-no-travel/25 bg-no-travel-soft"
              : "border-border",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <h3
              id="checkpoint-decision"
              className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
            >
              {windOnly ? "Wind risk" : "Decision"}
            </h3>
            <RiskBadge level={assessment.level} />
          </div>
          <p className="text-sm font-semibold">{assessment.decision}</p>
          <p className="text-sm text-muted-foreground">{assessment.reason}</p>
        </section>
      ) : (
        <p className="rounded-lg bg-muted p-2.5 text-sm">
          Weather unavailable at this checkpoint’s planned arrival.
        </p>
      )}
    </div>
  );
}

/* ───────────────────────── 5. Corridor Weather ───────────────────────── */

export function MapWeatherLegend({
  analysis,
  corridor,
  hour,
  windOnly,
  onArrival,
  onCorridor,
}: {
  analysis: RouteAnalysis;
  corridor: boolean;
  hour: number;
  windOnly: boolean;
  onArrival: () => void;
  onCorridor: () => void;
}) {
  const at = new Date(Date.parse(analysis.trip.departureAt) + hour * 3_600_000).toISOString();
  const zone = analysis.origin.timeZone;
  return (
    <aside
      aria-label="Map weather modes and risk legend"
      className="absolute inset-x-2 bottom-[calc(var(--sheet-height)+0.4rem)] z-10 mx-auto w-fit max-w-[calc(100%-1rem)] rounded-xl border border-border bg-card px-2 py-1.5 shadow-panel md:inset-x-auto md:right-4 md:bottom-8 md:mr-14"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex gap-0.5 rounded-md bg-muted p-0.5">
          <button
            type="button"
            aria-pressed={!corridor}
            onClick={onArrival}
            className={cn(
              "rounded px-2 py-1 text-[11px] font-semibold",
              !corridor && "bg-card shadow-xs",
            )}
          >
            Risk at arrival
          </button>
          <button
            type="button"
            aria-pressed={corridor}
            onClick={onCorridor}
            className={cn(
              "rounded px-2 py-1 text-[11px] font-semibold",
              corridor && "bg-card shadow-xs",
            )}
          >
            Corridor forecast
          </button>
        </div>
        <p className="text-[11px] text-muted-foreground tabular-nums">
          {corridor
            ? `${formatDay(at, zone)} · ${formatClock(at, zone)}`
            : "At each checkpoint ETA"}
        </p>
      </div>
      {corridor && windOnly ? (
        <p className="text-[11px] font-semibold">NWS · wind risk only</p>
      ) : null}
      <ul className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5" aria-label="Risk levels">
        {RISK_LEVELS.map((level) => (
          <li key={level} className="inline-flex items-center gap-1 text-[10px] font-medium">
            <RiskMark level={level} className={level === "no_travel" ? "size-3" : undefined} />
            {RISK_LABEL[level]}
          </li>
        ))}
      </ul>
    </aside>
  );
}

export function WeatherView({
  analysis,
  hour,
  maxHour,
  onHourChange,
  counts,
  windOnly,
  missingCells,
  loading,
  error,
  onRetry,
  onBack,
}: {
  analysis: RouteAnalysis;
  hour: number;
  maxHour: number;
  onHourChange: (hour: number) => void;
  counts: Record<RiskLevel, number> | null;
  windOnly: boolean;
  missingCells: number;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onBack: () => void;
}) {
  return (
    <div className="space-y-3">
      <BackButton onClick={onBack}>Briefing</BackButton>
      <ViewHeading>Corridor forecast</ViewHeading>
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading corridor forecast…
        </p>
      ) : null}
      {error ? (
        <div
          role={counts ? "status" : "alert"}
          className="space-y-2 rounded-lg border border-border p-2 text-sm"
        >
          <p>{error}</p>
          <Button type="button" variant="outline" size="sm" onClick={onRetry} disabled={loading}>
            Retry forecast
          </Button>
        </div>
      ) : null}
      {windOnly ? (
        <p className="rounded-lg bg-muted p-2.5 text-sm">
          Showing wind risk from the National Weather Service. Rain and snow risk are unavailable in
          this view.
        </p>
      ) : null}
      {counts ? (
        <>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="weather-hour">Hours after departure</Label>
              <output htmlFor="weather-hour" className="text-sm font-semibold tabular-nums">
                +{hour} h
              </output>
            </div>
            <input
              id="weather-hour"
              type="range"
              min={0}
              max={maxHour}
              step={1}
              value={hour}
              disabled={!counts}
              onChange={(e) => onHourChange(Number(e.target.value))}
              className="h-6 w-full cursor-pointer accent-primary"
            />
            <div
              aria-hidden
              className="flex justify-between text-[11px] text-muted-foreground tabular-nums"
            >
              <span>0</span>
              <span>12</span>
              <span>24</span>
              <span>36</span>
              <span>{maxHour}</span>
            </div>
          </div>
          <section aria-labelledby="weather-legend" className="space-y-1.5">
            <h3
              id="weather-legend"
              className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
            >
              Forecast coverage
            </h3>
            {missingCells > 0 ? (
              <p className="text-xs text-muted-foreground">
                {missingCells} {missingCells === 1 ? "cell has" : "cells have"} no forecast for this
                hour.
              </p>
            ) : null}
            <ul className="divide-y divide-border rounded-xl border border-border text-sm">
              {RISK_LEVELS.map((level) => (
                <li key={level} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="flex size-4 items-center justify-center">
                    <RiskMark
                      level={level}
                      className={level === "no_travel" ? undefined : "size-3 rounded-[3px]"}
                    />
                  </span>
                  <span className="flex-1 font-medium">{RISK_LABEL[level]}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {loading || !counts ? "…" : `${counts[level]} cells`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <p className="text-xs text-muted-foreground">
            {analysis.simulated
              ? "Simulated corridor weather."
              : windOnly
                ? "NWS hourly wind forecast."
                : "Open-Meteo forecast for the selected hour."}{" "}
            Route rankings use weather at each checkpoint’s ETA.
          </p>
        </>
      ) : null}
    </div>
  );
}
