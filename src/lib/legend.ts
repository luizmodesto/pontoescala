import type { ShiftBlock } from "@/db/schema";
import { parseTimeToMinutes } from "./timezone";

export type ShiftCode =
  | "bege"
  | "verde"
  | "azul_inf"
  | "amarelo"
  | "castanho"
  | "descanso"
  | "ferias"
  | "personalizado"
  | "pendente";

export type DayStatus = "trabalho" | "descanso" | "ferias" | "pendente";

export interface LegendEntry {
  code: ShiftCode;
  name: string;
  shortLabel: string;
  dayStatus: DayStatus;
  blocks: ShiftBlock[];
  hex: string;
  textHex: string;
  borderHex: string;
  /** Reference RGB sampled under neutral daylight for Lab matching */
  refRgb: [number, number, number];
  description: string;
}

export const DEFAULT_WEEKLY_37H_NOTE =
  "Para acertarem as 37h/semana, as ajudantes de ação direta fazem menos 6 minutos cada dia.";

export const LEGEND_ENTRIES: LegendEntry[] = [
  {
    code: "bege",
    name: "Bege",
    shortLabel: "08:30–17:30",
    dayStatus: "trabalho",
    blocks: [
      { start: "08:30", end: "12:30" },
      { start: "14:00", end: "17:30" },
    ],
    hex: "#E6C7B2",
    textHex: "#4A2E1B",
    borderHex: "#C99F82",
    refRgb: [224, 192, 168],
    description: "08:30–12:30 e 14:00–17:30",
  },
  {
    code: "verde",
    name: "Verde",
    shortLabel: "08:00–18:30",
    dayStatus: "trabalho",
    blocks: [
      { start: "08:00", end: "12:30" },
      { start: "15:30", end: "18:30" },
    ],
    hex: "#6F9F4E",
    textHex: "#FFFFFF",
    borderHex: "#557D3A",
    refRgb: [110, 152, 74],
    description: "08:00–12:30 e 15:30–18:30",
  },
  {
    code: "azul_inf",
    name: "Azul (INF.)",
    shortLabel: "07:00–17:00",
    dayStatus: "trabalho",
    blocks: [
      { start: "07:00", end: "12:30" },
      { start: "14:30", end: "17:00" },
    ],
    hex: "#2B678C",
    textHex: "#FFFFFF",
    borderHex: "#1E4B68",
    refRgb: [40, 100, 138],
    description: "07:00–12:30 e 14:30–17:00 (INF.)",
  },
  {
    code: "amarelo",
    name: "Amarelo",
    shortLabel: "07:00–15:30",
    dayStatus: "trabalho",
    blocks: [
      { start: "07:00", end: "12:30" },
      { start: "13:30", end: "15:30" },
    ],
    hex: "#F2E23C",
    textHex: "#423A00",
    borderHex: "#C7B61A",
    refRgb: [238, 224, 52],
    description: "07:00–12:30 e 13:30–15:30",
  },
  {
    code: "castanho",
    name: "Castanho",
    shortLabel: "08:00–17:00",
    dayStatus: "trabalho",
    blocks: [
      { start: "08:00", end: "12:30" },
      { start: "13:30", end: "17:00" },
    ],
    hex: "#8A4624",
    textHex: "#FFFFFF",
    borderHex: "#663218",
    refRgb: [138, 70, 36],
    description: "08:00–12:30 e 13:30–17:00",
  },
  {
    code: "descanso",
    name: "Verde-claro (Descanso)",
    shortLabel: "Descanso",
    dayStatus: "descanso",
    blocks: [],
    hex: "#C5D0BA",
    textHex: "#2F3D24",
    borderHex: "#9EAE8E",
    refRgb: [192, 204, 182],
    description: "Dia de descanso semanal",
  },
  {
    code: "ferias",
    name: "Roxo (Férias)",
    shortLabel: "Férias",
    dayStatus: "ferias",
    blocks: [],
    hex: "#8467A3",
    textHex: "#FFFFFF",
    borderHex: "#654B82",
    refRgb: [132, 102, 162],
    description: "Férias",
  },
];

export const EXTRA_LEGEND_ENTRIES: Record<"personalizado" | "pendente", LegendEntry> = {
  personalizado: {
    code: "personalizado",
    name: "Personalizado",
    shortLabel: "Manual",
    dayStatus: "trabalho",
    blocks: [
      { start: "09:00", end: "13:00" },
      { start: "14:00", end: "17:30" },
    ],
    hex: "#E2E8F0",
    textHex: "#1E293B",
    borderHex: "#94A3B8",
    refRgb: [226, 232, 240],
    description: "Horário definido manualmente",
  },
  pendente: {
    code: "pendente",
    name: "Por confirmar",
    shortLabel: "Pendente",
    dayStatus: "pendente",
    blocks: [],
    hex: "#FEF3C7",
    textHex: "#92400E",
    borderHex: "#F59E0B",
    refRgb: [254, 243, 199],
    description: "Célula ilegível ou cor ambígua — requer revisão",
  },
};

export function getLegendEntry(code: string): LegendEntry {
  const found = LEGEND_ENTRIES.find((e) => e.code === code);
  if (found) return found;
  if (code === "personalizado") return EXTRA_LEGEND_ENTRIES.personalizado;
  return EXTRA_LEGEND_ENTRIES.pendente;
}

export function formatBlocksPt(blocks: ShiftBlock[]): string {
  if (!blocks || blocks.length === 0) return "Sem horário";
  return blocks.map((b) => `${b.start}–${b.end}`).join(" e ");
}

export function getPlannedMinutesForBlocks(blocks: ShiftBlock[]): number {
  return blocks.reduce((acc, b) => {
    const start = parseTimeToMinutes(b.start);
    const end = parseTimeToMinutes(b.end);
    return acc + Math.max(0, end - start);
  }, 0);
}

/**
 * Convert sRGB [0..255] to CIE Lab for perceptually uniform color matching
 * under variable smartphone lighting.
 */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const toLinear = (c: number) => {
    const v = Math.max(0, Math.min(255, c)) / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const rl = toLinear(r);
  const gl = toLinear(g);
  const bl = toLinear(b);

  // D65 illuminant
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175) / 1.0;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function deltaE(lab1: [number, number, number], lab2: [number, number, number]): number {
  // Slightly downweight L* (brightness) relative to a*/b* (hue & chroma)
  // so smartphone shadows and uneven paper lighting do not flip hue classes.
  const dL = (lab1[0] - lab2[0]) * 0.65;
  const da = lab1[1] - lab2[1];
  const db = lab1[2] - lab2[2];
  return Math.sqrt(dL * dL + da * da + db * db);
}

export interface ColorClassificationResult {
  shiftCode: ShiftCode;
  dayStatus: DayStatus;
  blocks: ShiftBlock[];
  confidence: number; // 0..1
  ambiguous: boolean;
  reason?: string;
  nearestDistance: number;
  secondNearestCode?: ShiftCode;
}

/**
 * Classifies a sampled RGB cell color against the legend palette (optionally
 * white-balanced using the detected paper white RGB).
 * Flags ambiguous cells when distance is high or when top-2 candidates are close
 * (e.g. Bege vs Verde-claro under warm/dim lighting).
 */
export function classifyCellRgb(
  rgb: [number, number, number],
  paperWhiteRgb?: [number, number, number],
  customPalette?: Array<{ code: ShiftCode; refRgb: [number, number, number] }>
): ColorClassificationResult {
  let [r, g, b] = rgb;
  if (paperWhiteRgb) {
    const [wr, wg, wb] = paperWhiteRgb;
    if (wr > 80 && wg > 80 && wb > 80) {
      r = Math.min(255, (r / wr) * 245);
      g = Math.min(255, (g / wg) * 245);
      b = Math.min(255, (b / wb) * 245);
    }
  }

  const sampleLab = rgbToLab(r, g, b);
  const palette = customPalette
    ? customPalette.map((p) => ({
        entry: getLegendEntry(p.code),
        lab: rgbToLab(p.refRgb[0], p.refRgb[1], p.refRgb[2]),
      }))
    : LEGEND_ENTRIES.map((entry) => ({
        entry,
        lab: rgbToLab(entry.refRgb[0], entry.refRgb[1], entry.refRgb[2]),
      }));

  const scored = palette
    .map((item) => ({
      entry: item.entry,
      dist: deltaE(sampleLab, item.lab),
    }))
    .sort((a, bItem) => a.dist - bItem.dist);

  const best = scored[0];
  const second = scored[1];
  const gap = second ? second.dist - best.dist : 999;

  // Ambiguous if too far from any legend color OR very close between two similar colors
  const tooFar = best.dist > 30;
  const tooCloseToSecond = gap < 6 && best.dist > 5;
  const ambiguous = tooFar || tooCloseToSecond;

  const confidence = Math.max(
    0.05,
    Math.min(1, 1 - best.dist / 50 - (gap < 8 ? (8 - gap) * 0.05 : 0))
  );

  if (tooFar) {
    return {
      shiftCode: "pendente",
      dayStatus: "pendente",
      blocks: [],
      confidence,
      ambiguous: true,
      reason: `Cor pouco nítida ou fora da legenda (mais próxima: ${best.entry.name}).`,
      nearestDistance: best.dist,
      secondNearestCode: second?.entry.code,
    };
  }

  return {
    shiftCode: best.entry.code,
    dayStatus: best.entry.dayStatus,
    blocks: best.entry.blocks.map((blk) => ({ ...blk })),
    confidence,
    ambiguous,
    reason: tooCloseToSecond
      ? `Cor ambígua entre ${best.entry.name} e ${second?.entry.name}. Confirme manualmente.`
      : undefined,
    nearestDistance: best.dist,
    secondNearestCode: second?.entry.code,
  };
}
