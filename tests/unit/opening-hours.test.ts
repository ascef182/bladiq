import { describe, expect, test } from "vitest";
import { summarizeOpeningHours, weekdayInTimezone } from "@/lib/booking/opening-hours";

const now = new Date("2026-12-14T15:00:00Z"); // segunda-feira

describe("horário de funcionamento a partir da agenda da equipe", () => {
  test("junta a equipe: abre no primeiro horário e fecha no último", () => {
    const week = summarizeOpeningHours(
      [
        { weekday: 1, startTime: "10:00", endTime: "19:00", validFrom: null, validUntil: null },
        { weekday: 1, startTime: "09:00", endTime: "17:00", validFrom: null, validUntil: null },
      ],
      now,
    );
    expect(week).toHaveLength(7);
    expect(week[1]).toEqual({ weekday: 1, hours: { start: "09:00", end: "19:00" } });
    expect(week[0]).toEqual({ weekday: 0, hours: null });
  });

  test("ignora horários que ainda não valem ou já venceram", () => {
    const week = summarizeOpeningHours(
      [
        { weekday: 1, startTime: "06:00", endTime: "23:00", validFrom: new Date("2027-01-01Z"), validUntil: null },
        { weekday: 1, startTime: "07:00", endTime: "22:00", validFrom: null, validUntil: new Date("2026-01-01Z") },
      ],
      now,
    );
    expect(week[1]?.hours).toBeNull();
  });

  test("o dia de hoje é o do fuso do salão, não o do servidor", () => {
    // 01:00 UTC de terça ainda é segunda em São Paulo.
    expect(weekdayInTimezone(new Date("2026-12-15T01:00:00Z"), "America/Sao_Paulo")).toBe(1);
  });
});
