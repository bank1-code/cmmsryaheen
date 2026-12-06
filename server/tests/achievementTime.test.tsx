import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { achievementElapsed, achievementMillis } from "../../shared/achievement";

const fixture = vi.hoisted(() => ({
  item: {
    id: 1, itemName: "مادة اختبار التوقيت", poNumber: "PR-2026-360473", quantity: 1, unit: "قطعة",
    status: "purchased", orderStatus: "purchased", submittedAt: "2026-12-06 15:27:00",
    purchasedAt: "2026-12-06 15:33:00", ticketNumbers: [], ticketEvidenceAvailable: true, issues: [],
  },
}));
vi.mock("../../client/src/lib/trpc", () => ({ trpc: { achievement: {
  purchaseItems: { useQuery: () => ({ isLoading: false, data: { items: [fixture.item], nextId: null } }) },
  purchaseItem: { useQuery: () => ({ isLoading: false, data: { item: fixture.item, events: [
    { id: "purchased", eventType: "purchased", title: "حدث شراء مؤكد", date: fixture.item.purchasedAt },
    { id: "reviewed", eventType: "review_decision", newStatus: "pending", date: "2026-12-06T18:30:00+03:00" },
  ] } }) },
} } }));
import Achievement, { ItemDetails } from "../../client/src/pages/achievement/Achievement";

const now = Date.parse("2026-12-06T16:24:00Z");
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(now)); });
afterEach(() => vi.useRealTimers());

describe(`Achievement timestamps in ${process.env.TZ || "host timezone"}`, () => {
  it.each([
    "2026-12-06 15:27:00",
    "2026-12-06T15:27:00",
    " 2026-12-06 15:27:00 ",
    "2026-12-06T15:27:00Z",
    "2026-12-06T18:27:00+03:00",
    "2026-12-06T07:27:00-08:00",
    new Date("2026-12-06T15:27:00Z"),
    Date.parse("2026-12-06T15:27:00Z"),
  ])("keeps the recorded instant and total age for %s", value => {
    expect(achievementMillis(value)).toBe(Date.parse("2026-12-06T15:27:00Z"));
    expect(achievementElapsed(value, now)).toBe(57 * 60000);
  });

  it("keeps SQL fractional seconds and mixed timestamp boundaries accurate", () => {
    expect(achievementMillis("2026-12-06 15:27:00.123456")).toBe(Date.parse("2026-12-06T15:27:00.123Z"));
    expect(achievementElapsed("2026-12-06 23:59:59.5", "2026-12-07T03:00:00.5+03:00")).toBe(1000);
  });

  it("does not invent a timestamp or negative age for missing and invalid facts", () => {
    for (const value of [null, undefined, "", "not-a-date", new Date(NaN)]) expect(achievementMillis(value)).toBeNull();
    expect(achievementElapsed("2026-12-06 17:00:00", now)).toBeNull();
  });

  it("renders the actual age and current purchase wait without adding the browser's offset", () => {
    const html = renderToStaticMarkup(<Achievement />);
    expect(html).toContain("57 دقيقة");
    expect(html).toContain("51 دقيقة");
    expect(html).not.toContain("3 ساعة");
  });

  it("renders Riyadh timeline dates and orders mixed SQL/offset events by their real instants", () => {
    const html = renderToStaticMarkup(<ItemDetails id={1} now={now} />);
    const format = new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {
      timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short",
    });
    expect(html).toContain(format.format(new Date("2026-12-06T15:27:00Z")));
    expect(html).toContain(format.format(new Date("2026-12-06T15:33:00Z")));
    const submitted = html.indexOf("أُرسل طلب الشراء للمراجعة");
    const reviewed = html.indexOf("تمت مراجعة الصنف وإرساله للمندوب");
    const purchased = html.indexOf("حدث شراء مؤكد");
    expect(submitted).toBeGreaterThanOrEqual(0);
    expect(reviewed).toBeGreaterThan(submitted);
    expect(purchased).toBeGreaterThan(reviewed);
    expect(html.match(/3 دقيقة/g)).toHaveLength(2);
  });
});
