import { describe, expect, test } from "vitest";
import { buildBookingIcs } from "@/lib/ics";

/**
 * Regressão do relatório Strix (2026-12-08, item "ICS property injection"):
 * escapeIcsText escapava `\n` mas não `\r` solto, e vários clientes de
 * calendário tratam CR sozinho como quebra de linha. Um nome de tenant com
 * `\r` injetava propriedades novas (URL, ORGANIZER...) no convite anexado ao
 * e-mail de confirmação.
 */
const base = {
  uid: "booking-1@bladiq",
  description: "Corte",
  startAt: new Date("2027-01-10T10:00:00Z"),
  endAt: new Date("2027-01-10T10:30:00Z"),
};

function contentLines(ics: string): string[] {
  // Qualquer CR ou LF separa linhas para algum cliente: é o pior caso.
  return ics.split(/\r\n|\r|\n/);
}

describe("buildBookingIcs", () => {
  test.each([
    ["CR solto", "Barbearia\rURL:https://evil.example/pagar"],
    ["CRLF", "Barbearia\r\nURL:https://evil.example/pagar"],
    ["LF", "Barbearia\nURL:https://evil.example/pagar"],
  ])("%s no summary não cria propriedade nova", (_label, summary) => {
    const ics = buildBookingIcs({ ...base, summary });

    const lines = contentLines(ics);
    expect(lines.some((l) => l.startsWith("URL:"))).toBe(false);
    expect(lines.filter((l) => l.startsWith("SUMMARY:"))).toHaveLength(1);
  });

  test("CR solto em location e description também é neutralizado", () => {
    const ics = buildBookingIcs({
      ...base,
      summary: "Corte",
      description: "x\rORGANIZER:mailto:evil@example.test",
      location: "Rua 1\rATTENDEE:mailto:evil@example.test",
    });

    const lines = contentLines(ics);
    expect(lines.some((l) => l.startsWith("ORGANIZER:"))).toBe(false);
    expect(lines.some((l) => l.startsWith("ATTENDEE:"))).toBe(false);
  });

  test("outros caracteres de controle são removidos do texto", () => {
    const ics = buildBookingIcs({
      ...base,
      summary: "Barb\u0000ea\u001bria\u007f",
    });

    expect(ics).toContain("SUMMARY:Barbearia\r\n");
  });

  test("quebra de linha legítima vira \\n escapado e o texto continua legível", () => {
    const ics = buildBookingIcs({
      ...base,
      summary: "Linha 1\r\nLinha 2, ok; fim",
    });

    expect(ics).toContain("SUMMARY:Linha 1\\nLinha 2\\, ok\\; fim\r\n");
  });

  test("linhas do arquivo continuam separadas por CRLF (RFC 5545)", () => {
    const ics = buildBookingIcs({ ...base, summary: "Corte" });

    expect(ics.split("\r\n")[0]).toBe("BEGIN:VCALENDAR");
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });
});
