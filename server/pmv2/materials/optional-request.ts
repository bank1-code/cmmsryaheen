import { and, desc, eq } from "drizzle-orm";
import { pmv2ItemActions } from "../../../drizzle/schema";

/** Per-request provenance survives reactivation; no global decision cache. */
export async function isCatalogOptionalRequest(db: any, taskItemId: number, requestItemId: number): Promise<boolean> {
  const rows = await db.select({ note: pmv2ItemActions.note }).from(pmv2ItemActions)
    .where(and(eq(pmv2ItemActions.taskItemId, taskItemId), eq(pmv2ItemActions.action, "material_route_decision")))
    .orderBy(desc(pmv2ItemActions.id));
  for (const row of rows) {
    let note;
    try { note = JSON.parse(row.note); } catch { continue; }
    if (note?.version === 1 && Number(note.materialRequestItemId ?? note.physicalRequestItemId) === requestItemId)
      return note.catalogOptional === true;
  }
  return false;
}
