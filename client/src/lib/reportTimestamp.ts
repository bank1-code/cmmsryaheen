import { parseExternalTimestamp } from "@shared/externalMaintenanceReturnTime";

/** Calendar dates of stored UTC events must use the same zone as their timeline. */
export function createReportDateFormatter(language: "ar" | "en" | "ur", missing = "—") {
  const locale = language === "ar" ? "ar-SA" : language === "ur" ? "ur-PK" : "en-US";
  const formatter = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Riyadh", calendar: "gregory", dateStyle: "medium",
  });
  return (value: Date | string | null | undefined): string => {
    if (value == null || value === "") return missing;
    const date = parseExternalTimestamp(value);
    return date ? formatter.format(date) : missing;
  };
}

/** Display stored UTC instants in the report's Riyadh calendar; never alter filters. */
export function createReportTimestampFormatter(
  language: "ar" | "en" | "ur",
  timeStyle: "short" | "medium" = "short",
  missing = "—",
) {
  const locale = language === "ar" ? "ar-SA" : language === "ur" ? "ur-PK" : "en-US";
  const formatter = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Riyadh", calendar: "gregory", numberingSystem: "latn", dateStyle: "medium", timeStyle,
  });
  return (value: Date | string | null | undefined): string => {
    if (value == null || value === "") return missing;
    const date = parseExternalTimestamp(value);
    return date ? formatter.format(date) : missing;
  };
}
