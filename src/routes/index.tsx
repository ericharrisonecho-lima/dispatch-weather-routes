import { createFileRoute } from "@tanstack/react-router";

import { DispatchScreen } from "@/components/dispatch/DispatchScreen";

const title = "Dispatch — weather-aware truck routing";
const description =
  "Plan a truck trip, compare routes by weather risk and inspect every checkpoint on one map.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: DispatchScreen,
});
