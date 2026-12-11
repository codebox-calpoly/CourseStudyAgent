import { serve } from "inngest/next";

import { inngest } from "@/server/inngest/client";
import { ingestFile } from "@/server/jobs/ingestFile";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [ingestFile],
});
