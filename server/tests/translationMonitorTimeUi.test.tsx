import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../client/src/i18n/ar";
import en from "../../client/src/i18n/en";
import ur from "../../client/src/i18n/ur";

const fixture = vi.hoisted(() => ({ language: "ar", createdAt: "2026-12-06 15:07:00" as string | Date | null | undefined, writes: vi.fn() }));
const translations = { ar, en, ur };
vi.mock("../../client/src/contexts/LanguageContext", () => ({
  useTranslation: () => ({ language: fixture.language, t: translations[fixture.language as keyof typeof translations] }),
}));
vi.mock("../../client/src/lib/trpc", () => ({ trpc: { translation: {
  getStats: { useQuery: () => ({ data: { translations: { total: 1, completed: 1 } }, isLoading: false, refetch: vi.fn() }) },
  getJobs: { useQuery: () => ({ data: [{
    id: 75, entityType: "EXTERNAL_MAINTENANCE_JOB", entityId: 2670435, fieldName: "assetName",
    sourceText: "أصل اختبار", translatedText: "Test asset", sourceLang: "ar", targetLang: "en",
    status: "completed", retryCount: 0, createdAt: fixture.createdAt,
  }], isLoading: false, refetch: vi.fn() }) },
  retryFailed: { useMutation: () => ({ mutate: fixture.writes, isPending: false }) },
  manualOverride: { useMutation: () => ({ mutate: fixture.writes, isPending: false }) },
} } }));
import TranslationMonitor from "../../client/src/pages/admin/TranslationMonitor";

const locales: Record<string, string> = { ar: "ar-SA-u-ca-gregory", en: "en-US", ur: "ur-PK" };
const expectedTime = (value: string) => new Date(value).toLocaleString(locales[fixture.language], { timeZone: "Asia/Riyadh" });
const render = () => renderToStaticMarkup(<TranslationMonitor />);
beforeEach(() => { fixture.language = "ar"; fixture.createdAt = "2026-12-06 15:07:00"; fixture.writes.mockClear(); });

describe(`Translation-monitor job time in ${process.env.TZ || "host timezone"}`, () => {
  it.each(["ar", "en", "ur"])("shows the recorded UTC job at18:07 Riyadh in %s", language => {
    fixture.language = language;
    const html = render();
    expect(html).toContain("2670435");
    expect(html).toContain("assetName");
    expect(html).toContain(expectedTime("2026-12-06T15:07:00Z"));
    expect(fixture.writes).not.toHaveBeenCalled();
  });

  it.each([
    "2026-12-06T15:07:00Z",
    "2026-12-06T18:07:00+03:00",
    "2026-12-06T15:07:00.000000",
    new Date("2026-12-06T15:07:00Z"),
  ])("preserves the instant already expressed by %s", value => {
    fixture.createdAt = value;
    for (const language of ["ar", "en", "ur"]) {
      fixture.language = language;
      expect(render()).toContain(expectedTime("2026-12-06T15:07:00Z"));
    }
    expect(fixture.writes).not.toHaveBeenCalled();
  });

  it("shows the next Riyadh calendar day without shifting the stored timestamp", () => {
    fixture.createdAt = "2026-12-06 21:07:00";
    for (const language of ["ar", "en", "ur"]) {
      fixture.language = language;
      expect(render()).toContain(expectedTime("2026-12-06T21:07:00Z"));
    }
    expect(fixture.createdAt).toBe("2026-12-06 21:07:00");
    expect(fixture.writes).not.toHaveBeenCalled();
  });

  it.each([null, undefined, "", "invalid timestamp"])("keeps the job readable without inventing time for %s", value => {
    fixture.createdAt = value;
    const html = render();
    expect(html).toContain("2670435");
    expect(html).not.toContain("Invalid Date");
    expect(html).not.toContain("NaN");
    if (value) expect(html).toContain("<span>—</span>");
    expect(fixture.writes).not.toHaveBeenCalled();
  });
});
