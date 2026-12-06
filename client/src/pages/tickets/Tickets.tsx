import { ItPurchaseNeedsPanel } from "./ItTeamPanel";
import { useEffect } from "react";
import { useLocation, useSearch } from "wouter";
import GeneralTicketsList from "@/pages/tickets/GeneralTicketsList";

export default function Tickets() {
  const [, setLocation] = useLocation();
  const search = useSearch();
  useEffect(() => {
    if (new URLSearchParams(search).get("tab")) setLocation("/tickets");
  }, [search, setLocation]);

  return (
    <div className="space-y-5">
      <ItPurchaseNeedsPanel />
      <GeneralTicketsList />
    </div>
  );
}
