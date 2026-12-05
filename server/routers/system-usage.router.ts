import { router, systemUsageRecordProcedure } from "../_core/trpc";
import { adminOwnerProcedure } from "./_shared/procedures";
import { systemUsageRecordInput, systemUsageSummaryInput, systemUsageTimelineInput } from "../../shared/system-usage";
import { recordSystemUsageEvents, readSystemUsageSummary, readSystemUsageTimeline } from "../services/system-usage";

export type SystemUsageRouterPort = {
  record: typeof recordSystemUsageEvents;
  summary: typeof readSystemUsageSummary;
  timeline: typeof readSystemUsageTimeline;
};
/** Exact recorder capability is separate from the administrative report capability. */
export function createSystemUsageRouter(port: SystemUsageRouterPort) {
  return router({
    record: systemUsageRecordProcedure.input(systemUsageRecordInput).mutation(({ ctx, input }) =>
      port.record(ctx.authenticatedUser ?? ctx.user, input)),
    summary: adminOwnerProcedure.input(systemUsageSummaryInput).query(({ ctx, input }) =>
      port.summary(ctx.authenticatedUser ?? ctx.user, input)),
    timeline: adminOwnerProcedure.input(systemUsageTimelineInput).query(({ ctx, input }) =>
      port.timeline(ctx.authenticatedUser ?? ctx.user, input)),
  });
}
export const systemUsageRouter = createSystemUsageRouter({ record: recordSystemUsageEvents, summary: readSystemUsageSummary, timeline: readSystemUsageTimeline });
