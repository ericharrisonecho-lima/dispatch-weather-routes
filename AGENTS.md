<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- All routing and weather data goes through `src/planner` (`planner` in `index.ts`, typed by `PlannerApi` in `types.ts`); components never import fixtures or an adapter directly. Why: an external REST API replaces the mock by swapping one adapter.
- `src/planner/mock-adapter.ts` and `fixtures.ts` stay deterministic: no randomness, clock reads or network. Why: demo decisions must be repeatable.
- Travel decision thresholds live only in `src/planner/rules.ts` (`assessRisk`), covered by `src/test/planner.test.ts`. Why: one source for risk levels across checkpoints, route totals and the weather overlay.
- The map is one MapLibre instance in `src/components/dispatch/MapCanvas.tsx`, lazy-loaded behind `ClientOnly`; views change its props, never remount it. Basemap is OpenFreeMap (keyless). Why: no paid map APIs, and view changes must not reset the map.
- Map canvas colors are hex in `src/components/dispatch/map-theme.ts` mirroring the tokens in `src/styles.css`. Why: WebGL layers cannot read CSS variables.
- No backend, accounts, secrets or analytics in this project unless the user asks. Why: frontend-only assessment scaffold.
