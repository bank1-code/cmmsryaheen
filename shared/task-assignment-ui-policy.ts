/**
 * New maintenance tasks use the existing named-technician workflow.
 * The team module is being retired; saved assignments keep their original APIs
 * until their callers and database dependencies have been removed together.
 */
export const SHOW_DIRECT_NAMED_TASK_ASSIGNMENT = true;

export type TaskAssignmentUiMode = "name" | "team";

export function initialTaskAssignmentUiMode(): TaskAssignmentUiMode {
  return SHOW_DIRECT_NAMED_TASK_ASSIGNMENT ? "name" : "team";
}

export function showNamedAssignmentEditor(mode: TaskAssignmentUiMode, hasNamedAssignment: boolean) {
  return hasNamedAssignment || (SHOW_DIRECT_NAMED_TASK_ASSIGNMENT && mode === "name");
}
