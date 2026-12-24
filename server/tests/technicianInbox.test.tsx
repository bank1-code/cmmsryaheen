import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AssignedMaintenanceTickets from "../../client/src/pages/maintenance-teams/AssignedMaintenanceTickets";
const screen = vi.hoisted(() => ({
  role: "technician",
  search: "",
  query: vi.fn(),
}));
vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: 7, role: screen.role } }),
}));
vi.mock("wouter", () => ({
  useSearch: () => screen.search,
  useLocation: () => ["/maintenance-team-tickets", vi.fn()],
}));
vi.mock("@/contexts/LanguageContext", () => ({
  useTranslation: () => ({
    language: "ar",
    t: { nav: { notifications: "الإشعارات" }, common: { loading: "تحميل" } },
  }),
}));
vi.mock("@/pages/maintenance-teams/NamedTechnicianTickets", () => ({
  NamedTechnicianTickets: ({
    initialTicketId,
  }: {
    initialTicketId?: number;
  }) => <span>{initialTicketId ?? "none"}</span>,
}));
vi.mock("@/pages/maintenance-teams/ItTicketExecutionPage", () => ({
  default: () => null,
}));
vi.mock("@/pages/maintenance-teams/TeamTicketExecutionPage", () => ({
  default: () => null,
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    notifications: {
      summary: { useQuery: screen.query },
      markRead: { useMutation: () => ({}) },
      markAllRead: { useMutation: () => ({}) },
    },
  },
}));
const render = () => renderToStaticMarkup(<AssignedMaintenanceTickets />);
describe("technician inbox", () => {
  beforeEach(() => {
    screen.role = "technician";
    screen.search = "";
    screen.query
      .mockClear()
      .mockReturnValue({
        data: {
          unreadCount: 1,
          items: [
            {
              id: 14,
              title: "أُسندت إليك مهمة",
              message: "T-20",
              relatedTicketId: 20,
              isRead: 0,
            },
          ],
        },
      });
  });
  it("renders the bell and opens the scoped list on demand", () => {
    expect(render()).toContain("الإشعارات");
    expect(render()).not.toContain("T-20");
    screen.search = "notifications=1";
    expect(render()).toContain("T-20");
    expect(render()).toContain("تحديد الكل كمقروء");
  });
  it("passes the ticket ID to the existing protected dialog", () => {
    screen.search = "ticketId=20";
    expect(render()).toContain("<span>20</span>");
  });
  it.each(["0", "-1", "1.2", "../../12", "9007199254740992"])(
    "rejects invalid ticket %s",
    id => {
      screen.search = "ticketId=" + id;
      expect(render()).toContain("<span>none</span>");
    }
  );
  it("does not mount a technician inbox for a different role", () => {
    screen.role = "admin";
    screen.search = "notifications=1&ticketId=20";
    expect(render()).toBe('<main class="p-4"><span>none</span></main>');
    expect(screen.query).not.toHaveBeenCalled();
  });
});
