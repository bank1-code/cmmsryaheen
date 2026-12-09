import { describe, expect, it } from "vitest";
import {
  SHOW_DIRECT_NAMED_TASK_ASSIGNMENT,
  initialTaskAssignmentUiMode,
  showNamedAssignmentEditor,
} from "../../shared/task-assignment-ui-policy";

describe("direct task assignment UI policy", () => {
  it("starts maintenance tasks with named technicians", () => {
    expect(SHOW_DIRECT_NAMED_TASK_ASSIGNMENT).toBe(true);
    expect(initialTaskAssignmentUiMode()).toBe("name");
    expect(showNamedAssignmentEditor("team", false)).toBe(false);
    expect(showNamedAssignmentEditor("name", false)).toBe(true);
  });

  it("keeps the existing named-assignment editor available for saved records", () => {
    expect(showNamedAssignmentEditor("team", true)).toBe(true);
  });
});
