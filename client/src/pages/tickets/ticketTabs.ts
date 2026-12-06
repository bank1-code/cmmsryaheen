import { APP_ROLE } from "@shared/roles";

export const TICKET_LIST_TAB = {
  ALL: "all",
  CONSTRUCTION: "construction",
} as const;

export type TicketListTab = (typeof TICKET_LIST_TAB)[keyof typeof TICKET_LIST_TAB];

// Historical URL values are recognized only to normalize old links. Retired
// construction accounts receive no business access from this navigation helper.
export function canSeeAllTicketsTab(role?: string | null): boolean {
  return role !== APP_ROLE.CONSTRUCTION_PROCUREMENT_MANAGER;
}

export function canSeeConstructionTicketsTab(role?: string | null): boolean {
  return false;
}

export function resolveTicketListTab(
  role: string | null | undefined,
  requestedTab: string | null | undefined,
): TicketListTab {
  return TICKET_LIST_TAB.ALL;
}

export function ticketListUrl(tab: TicketListTab): string {
  return "/tickets";
}
export function ticketInboxUrl(tab: TicketListTab): string {
  return "/tickets/inbox";
}
