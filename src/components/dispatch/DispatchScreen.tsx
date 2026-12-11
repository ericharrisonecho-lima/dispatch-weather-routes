import { useMutation, useQuery } from "@tanstack/react-query";
import { ClientOnly } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, Compass } from "lucide-react";
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { zonedToUtcIso } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
  PlannerError,
  RISK_LEVELS,
  planner,
  type Checkpoint,
  type LocationChoices,
  type RiskLevel,
  type RouteAnalysis,
  type TripRequest,
} from "@/planner";

import type { MapCell } from "./MapCanvas";
import {
  BriefingView,
  CheckpointView,
  PlannerView,
  RouteView,
  WeatherView,
  MapWeatherLegend,
  type TripForm,
} from "./views";

// MapLibre needs the browser, so it loads on the client only.
const MapCanvas = lazy(() => import("./MapCanvas"));

type View = "planner" | "briefing" | "route" | "checkpoint" | "weather";

const DEPARTURE_ZONE = "America/Chicago";
const NO_ROUTES: RouteAnalysis["routes"] = [];
const NO_CHECKPOINTS: Checkpoint[] = [];

const SAMPLE_TRIP: TripForm = {
  origin: "St. Louis, MO",
  destination: "Indianapolis, IN",
  date: "2026-12-11",
  time: "08:00",
  timeZone: DEPARTURE_ZONE,
  cargoWeightLb: "32000",
  spacing: 25,
};

function exampleTrip(): TripForm {
  if (planner.mode === "sample") return SAMPLE_TRIP;
  const tomorrow = new Date(Date.now() + 86_400_000);
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: DEPARTURE_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(tomorrow);
  return { ...SAMPLE_TRIP, date };
}

const TABS: { view: View; label: string }[] = [
  { view: "planner", label: "Trip" },
  { view: "briefing", label: "Briefing" },
  { view: "route", label: "Route" },
  { view: "weather", label: "Weather" },
];

export function DispatchScreen() {
  const [view, setView] = useState<View>("planner");
  const [form, setForm] = useState<TripForm>(SAMPLE_TRIP);
  useEffect(() => {
    if (planner.mode === "live")
      setForm((value) => (value === SAMPLE_TRIP ? exampleTrip() : value));
  }, []);
  const [formError, setFormError] = useState<string | null>(null);
  const [locationChoices, setLocationChoices] = useState<LocationChoices | null>(null);
  const [analysis, setAnalysis] = useState<RouteAnalysis | null>(null);
  const [checkingWeather, setCheckingWeather] = useState(false);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [checkpointMile, setCheckpointMile] = useState<number | null>(null);
  const [weatherHour, setWeatherHour] = useState(0);
  const [sheetExpanded, setSheetExpanded] = useState(false);

  const analyze = useMutation({
    mutationFn: async ({ trip, retry }: { trip: TripRequest; retry?: boolean }) => {
      if (!retry && planner.getRoadOptions) {
        let roads: RouteAnalysis | undefined;
        try {
          roads = await planner.getRoadOptions(trip);
        } catch (error) {
          // The analysis endpoint is also usable during a backend rollout.
          if (!(error instanceof PlannerError) || error.code !== "unavailable") throw error;
        }
        if (roads) {
          setAnalysis(roads);
          setSelectedRouteId(roads.routes[0]?.id ?? null);
          setCheckpointMile(null);
          setWeatherHour(0);
          setCheckingWeather(true);
          setView("briefing");
        }
      }
      return planner.analyzeRoutes(trip);
    },
    onSuccess: (result) => {
      setAnalysis(result);
      setSelectedRouteId(
        (current) => result.recommendedRouteId ?? current ?? result.routes[0]?.id ?? null,
      );
      setCheckpointMile(null);
      setWeatherHour(0);
      setFormError(null);
      setView("briefing");
    },
    onSettled: () => setCheckingWeather(false),
    onError: (error) => {
      if (error instanceof PlannerError && error.locationChoices) {
        setLocationChoices(error.locationChoices);
        setView("planner");
        return;
      }
      setFormError(
        error instanceof PlannerError
          ? error.message
          : "Routes couldn't be analyzed. Please try again.",
      );
    },
  });

  // Fetched once per submitted trip; the hour slider then reads it locally.
  const submittedTrip = analysis?.trip ?? null;
  const corridor = useQuery({
    queryKey: ["corridor-weather", analyze.submittedAt, submittedTrip],
    queryFn: () => {
      if (!submittedTrip) throw new PlannerError("invalid_trip", "Analyze a trip first.");
      return planner.getCorridorWeather(submittedTrip);
    },
    enabled: submittedTrip !== null && view === "weather" && !checkingWeather,
    staleTime: Infinity,
    retry: false,
  });

  const routes = analysis?.routes ?? NO_ROUTES;
  const selectedRoute = routes.find((r) => r.id === selectedRouteId) ?? null;
  const selectedCheckpoint =
    selectedRoute?.checkpoints.find((c) => c.mile === checkpointMile) ?? null;
  const showCheckpoints = view === "briefing" || view === "route" || view === "checkpoint";

  const cells = useMemo<MapCell[] | null>(() => {
    if (view !== "weather" || !corridor.data) return null;
    return corridor.data.cells.flatMap((cell) => {
      const level = cell.hourly[weatherHour];
      return level ? [{ id: cell.id, bounds: cell.bounds, level }] : [];
    });
  }, [view, corridor.data, weatherHour]);

  const cellCounts = useMemo(() => {
    if (!cells) return null;
    const counts = Object.fromEntries(RISK_LEVELS.map((level) => [level, 0])) as Record<
      RiskLevel,
      number
    >;
    for (const cell of cells) counts[cell.level] += 1;
    return counts;
  }, [cells]);

  const submitTrip = () => {
    const departureAt = zonedToUtcIso(form.date, form.time, form.timeZone);
    const cargoWeightLb = Number(form.cargoWeightLb);
    if (!departureAt) {
      setFormError("Enter a valid departure date and time.");
      return;
    }
    if (!form.cargoWeightLb.trim() || !Number.isFinite(cargoWeightLb) || cargoWeightLb < 0) {
      setFormError("Enter a cargo weight of 0 lb or more.");
      return;
    }
    setFormError(null);
    setLocationChoices(null);
    analyze.mutate({
      trip: {
        origin: form.origin,
        destination: form.destination,
        departureAt,
        cargoWeightLb,
        checkpointSpacingMi: form.spacing,
        demo: form.demo ?? false,
      },
    });
  };

  const selectRoute = (routeId: string) => {
    setSelectedRouteId(routeId);
    setCheckpointMile(null);
    if (view === "checkpoint") setView("route");
  };

  const openCheckpoint = (mile: number) => {
    setCheckpointMile(mile);
    setView("checkpoint");
  };

  const goTo = (next: View) => {
    if (next !== "checkpoint") setCheckpointMile(null);
    setView(next);
  };

  const showLegend = !!analysis && view !== "planner" && view !== "checkpoint" && !checkingWeather;
  const sheetHeight = sheetExpanded ? (view === "planner" ? "84dvh" : "63dvh") : "46dvh";
  const sheetRef = useRef<HTMLElement>(null);
  const activeTab: View = view === "checkpoint" ? "route" : view;

  // Each view starts at its top, whatever the previous one was scrolled to.
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [view, checkpointMile]);

  return (
    <main
      style={{ "--sheet-height": sheetHeight } as CSSProperties}
      className="relative h-dvh w-full overflow-hidden bg-map"
    >
      <ClientOnly fallback={<div className="absolute inset-0 bg-map" />}>
        <Suspense fallback={<div className="absolute inset-0 bg-map" />}>
          <MapCanvas
            origin={analysis?.origin ?? null}
            destination={analysis?.destination ?? null}
            routes={routes}
            selectedRouteId={selectedRouteId}
            onSelectRoute={selectRoute}
            checkpoints={
              showCheckpoints && selectedRoute ? selectedRoute.checkpoints : NO_CHECKPOINTS
            }
            selectedCheckpointMile={checkpointMile}
            onSelectCheckpoint={openCheckpoint}
            cells={cells}
            riskRoute={showCheckpoints ? selectedRoute : null}
            sheetRef={sheetRef}
            sheetHeight={sheetHeight}
            tripKey={analysis ? JSON.stringify(analysis.trip) : null}
          />
        </Suspense>
      </ClientOnly>

      <header className="pointer-events-none absolute top-3 left-3 z-10 flex items-center gap-2 md:top-4 md:left-4">
        <h1 className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-border bg-card py-1.5 pr-3 pl-2 text-sm font-semibold tracking-tight shadow-panel">
          <Compass aria-hidden className="size-4 text-primary" strokeWidth={2.25} />
          Dispatch
        </h1>
        {planner.mode === "sample" ? (
          <p className="pointer-events-auto rounded-full border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground shadow-panel">
            Sample data
          </p>
        ) : null}
      </header>

      {showLegend && analysis ? (
        <MapWeatherLegend
          analysis={analysis}
          corridor={view === "weather"}
          hour={weatherHour}
          windOnly={corridor.data?.source === "nws_wind"}
          onArrival={() => goTo("route")}
          onCorridor={() => goTo("weather")}
        />
      ) : null}
      <section
        ref={sheetRef}
        aria-label="Trip panel"
        className={cn(
          "absolute inset-x-0 bottom-0 z-20 flex flex-col rounded-t-3xl border border-border bg-card shadow-panel transition-[height] duration-200",
          "h-[var(--sheet-height)]",
          "md:inset-x-auto md:bottom-4 md:left-4 md:h-auto md:max-h-[calc(100dvh-5.5rem)] md:w-96 md:rounded-2xl",
        )}
      >
        <button
          type="button"
          aria-expanded={sheetExpanded}
          aria-label={sheetExpanded ? "Collapse panel" : "Expand panel"}
          onClick={() => setSheetExpanded((open) => !open)}
          className="flex h-7 w-full shrink-0 cursor-pointer items-center justify-center rounded-t-3xl text-muted-foreground focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 md:hidden"
        >
          {sheetExpanded ? (
            <ChevronDown aria-hidden className="size-5" />
          ) : (
            <ChevronUp aria-hidden className="size-5" />
          )}
        </button>
        <nav aria-label="Views" className="shrink-0 px-3 pb-2 md:pt-3">
          <ul className="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1">
            {TABS.map((tab) => {
              const active = tab.view === activeTab;
              const disabled =
                (tab.view !== "planner" && !analysis) ||
                (analyze.isPending && tab.view !== "briefing");
              return (
                <li key={tab.view}>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-current={active ? "page" : undefined}
                    onClick={() => goTo(tab.view)}
                    className={cn(
                      "w-full cursor-pointer rounded-md py-1.5 text-xs font-medium focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-45",
                      active
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tab.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4">
          {view === "planner" || !analysis || !selectedRoute ? (
            <PlannerView
              form={form}
              onChange={(patch) => {
                if (
                  patch.origin !== undefined ||
                  patch.destination !== undefined ||
                  patch.demo !== undefined
                ) {
                  setLocationChoices(null);
                }
                setForm((current) => ({ ...current, ...patch }));
              }}
              locationChoices={locationChoices}
              onSubmit={submitTrip}
              onUseSample={() => {
                setLocationChoices(null);
                setForm(exampleTrip());
                setFormError(null);
              }}
              onToggleDemo={() => {
                setLocationChoices(null);
                setForm(
                  form.demo
                    ? exampleTrip()
                    : { ...exampleTrip(), cargoWeightLb: "30000", demo: true },
                );
                setFormError(null);
              }}
              error={formError}
              pending={analyze.isPending}
            />
          ) : view === "briefing" ? (
            <BriefingView
              analysis={analysis}
              selectedRouteId={selectedRoute.id}
              onSelectRoute={selectRoute}
              onOpenRoute={() => goTo("route")}
              onOpenWeather={() => goTo("weather")}
              onEditTrip={() => {
                setFormError(null);
                goTo("planner");
              }}
              checkingWeather={checkingWeather}
              onInspectCheckpoint={(routeId, mile) => {
                setSelectedRouteId(routeId);
                openCheckpoint(mile);
              }}
              onRetryWeather={() => {
                setFormError(null);
                analyze.mutate({ trip: analysis.trip, retry: true });
              }}
              retrying={analyze.isPending}
              retryError={formError}
            />
          ) : view === "weather" ? (
            <WeatherView
              analysis={analysis}
              hour={weatherHour}
              maxHour={corridor.data?.maxHour ?? 48}
              onHourChange={setWeatherHour}
              counts={cellCounts}
              windOnly={corridor.data?.source === "nws_wind"}
              missingCells={corridor.data ? corridor.data.cells.length - (cells?.length ?? 0) : 0}
              loading={corridor.isFetching}
              error={corridor.error?.message ?? null}
              onRetry={() => void corridor.refetch()}
              onBack={() => goTo("briefing")}
            />
          ) : view === "checkpoint" && selectedCheckpoint ? (
            <CheckpointView
              route={selectedRoute}
              checkpoint={selectedCheckpoint}
              onBack={() => goTo("route")}
              onEditTrip={() => goTo("planner")}
            />
          ) : (
            <RouteView
              route={selectedRoute}
              spacing={analysis.trip.checkpointSpacingMi}
              departureAt={analysis.trip.departureAt}
              onBack={() => goTo("briefing")}
              onOpenCheckpoint={openCheckpoint}
              onEditTrip={() => goTo("planner")}
            />
          )}
        </div>
      </section>
    </main>
  );
}
