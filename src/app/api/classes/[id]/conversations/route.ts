import { createProductionHistoryHandlers } from "@/server/history/production";
export const GET = createProductionHistoryHandlers().conversations;
