import { serve } from "inngest/next";

import { inngest } from "@/server/inngest/client";

export const { GET, POST, PUT } = serve({
  client: inngest,
  // TODO(#42): Register ingestFile here when the ingestion job is implemented.
  functions: [],
});
