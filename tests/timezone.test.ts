import { describe, expect, it } from "vitest";
import {
  formatDatePt,
  formatTimeLisbon,
  lisbonLocalToUtc,
} from "@/lib/timezone";

describe("Fuso horário Europe/Lisbon e mudanças da hora", () => {
  it("converte hora de inverno (WET = UTC+0) em dezembro de 2026", () => {
    const utc = lisbonLocalToUtc("2026-12-10", "08:30");
    expect(utc.toISOString()).toBe("2026-12-10T08:30:00.000Z");
    expect(formatTimeLisbon(utc)).toBe("08:30");
    expect(formatDatePt("2026-12-10")).toBe("10/12/2026");
  });

  it("converte hora de verão (WEST = UTC+1) em julho de 2026", () => {
    const utc = lisbonLocalToUtc("2026-07-15", "08:30");
    expect(utc.toISOString()).toBe("2026-07-15T07:30:00.000Z");
    expect(formatTimeLisbon(utc)).toBe("08:30");
  });

  it("respeita as transições DST de março e outubro em Portugal", () => {
    // 2026-03-29: clocks jump from 01:00 WET to 02:00 WEST
    const beforeSpring = lisbonLocalToUtc("2026-03-28", "09:00");
    const afterSpring = lisbonLocalToUtc("2026-03-30", "09:00");
    expect(beforeSpring.toISOString()).toBe("2026-03-28T09:00:00.000Z");
    expect(afterSpring.toISOString()).toBe("2026-03-30T08:00:00.000Z");

    // 2026-10-25: clocks fall back from 02:00 WEST to 01:00 WET
    const beforeAutumn = lisbonLocalToUtc("2026-10-24", "09:00");
    const afterAutumn = lisbonLocalToUtc("2026-10-26", "09:00");
    expect(beforeAutumn.toISOString()).toBe("2026-10-24T08:00:00.000Z");
    expect(afterAutumn.toISOString()).toBe("2026-10-26T09:00:00.000Z");
  });
});
