"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ZoomIn, ZoomOut, RotateCcw, Move, Magnet } from "lucide-react";
import {
  detectVerticalDividersInStrip,
  extractWarpedQuadStrip,
  moveWholeQuad,
  quadPointAt,
  snapCornerToBlackLines,
  updateQuadCorner,
  type QuadCornerKey,
  type RowSelectionQuad,
} from "@/lib/quad-row-reader";
import { estimatePaperWhiteRgb, type SimpleRgbaImage } from "@/lib/schedule-parser";

interface ManualQuadPreviewProps {
  /** Clean rotated upright source canvas (without overlays) */
  sourceCanvas: HTMLCanvasElement | null;
  quad: RowSelectionQuad;
  onChangeQuad: (next: RowSelectionQuad) => void;
  daysStartU: number;
  onChangeDaysStartU: (u: number) => void;
  daysEndU: number;
  onChangeDaysEndU: (u: number) => void;
  startDay: number;
  endDay: number;
  onChangeStartDay: (d: number) => void;
  onChangeEndDay: (d: number) => void;
  daysInMonth: number;
  onResetAuto: () => void;
  onDividersComputed?: (dividersU: number[]) => void;
}

type DragMode =
  | { type: "corner"; corner: QuadCornerKey }
  | { type: "move"; lastX: number; lastY: number }
  | { type: "daysStart" }
  | null;

export function ManualQuadPreview({
  sourceCanvas,
  quad,
  onChangeQuad,
  daysStartU,
  onChangeDaysStartU,
  daysEndU,
  onChangeDaysEndU,
  startDay,
  endDay,
  onChangeStartDay,
  onChangeEndDay,
  daysInMonth,
  onResetAuto,
  onDividersComputed,
}: ManualQuadPreviewProps) {
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const sourceRgbaRef = useRef<{ img: SimpleRgbaImage; paper: [number, number, number] } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [magnetEnabled, setMagnetEnabled] = useState(true);
  const [dragMode, setDragMode] = useState<DragMode>(null);
  const [imgSize, setImgSize] = useState({ width: 1000, height: 600 });

  // Draw the clean source photo onto the background canvas and cache RGBA for magnetic snap
  useEffect(() => {
    const canvas = bgCanvasRef.current;
    if (!canvas || !sourceCanvas) return;
    canvas.width = sourceCanvas.width;
    canvas.height = sourceCanvas.height;
    setImgSize({ width: sourceCanvas.width, height: sourceCanvas.height });
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(sourceCanvas, 0, 0);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const rgba: SimpleRgbaImage = {
      width: canvas.width,
      height: canvas.height,
      data: imgData.data,
    };
    sourceRgbaRef.current = {
      img: rgba,
      paper: estimatePaperWhiteRgb(rgba),
    };
  }, [sourceCanvas]);

  // Live magnetic vertical dividers snapped to real printed black lines!
  const activeDividersU = useMemo(() => {
    const count = Math.max(1, endDay - startDay + 1);
    const spanU = Math.max(0.02, daysEndU - daysStartU);
    const uniform = Array.from({ length: count + 1 }, (_, i) => daysStartU + (i / count) * spanU);
    if (!magnetEnabled || !sourceRgbaRef.current) return uniform;
    const strip = extractWarpedQuadStrip(sourceRgbaRef.current.img, quad, 900, 36);
    const snapped = detectVerticalDividersInStrip(
      strip,
      daysStartU,
      daysEndU,
      count,
      sourceRgbaRef.current.paper
    );
    return snapped.dividersU;
  }, [magnetEnabled, quad, daysStartU, daysEndU, startDay, endDay]);

  useEffect(() => {
    onDividersComputed?.(activeDividersU);
  }, [activeDividersU, onDividersComputed]);

  function getNormPoint(e: React.PointerEvent<Element>): { x: number; y: number } {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))),
    };
  }

  function startCornerDrag(corner: QuadCornerKey, e: React.PointerEvent<Element>) {
    e.stopPropagation();
    e.preventDefault();
    svgRef.current?.setPointerCapture(e.pointerId);
    setDragMode({ type: "corner", corner });
  }

  function startMoveDrag(e: React.PointerEvent<Element>) {
    e.stopPropagation();
    e.preventDefault();
    const pt = getNormPoint(e);
    svgRef.current?.setPointerCapture(e.pointerId);
    setDragMode({ type: "move", lastX: pt.x, lastY: pt.y });
  }

  function startSplitDrag(e: React.PointerEvent<Element>) {
    e.stopPropagation();
    e.preventDefault();
    svgRef.current?.setPointerCapture(e.pointerId);
    setDragMode({ type: "daysStart" });
  }

  function handleSvgPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!dragMode) return;
    e.preventDefault();
    const pt = getNormPoint(e);

    if (dragMode.type === "corner") {
      onChangeQuad(updateQuadCorner(quad, dragMode.corner, pt));
    } else if (dragMode.type === "move") {
      const dx = pt.x - dragMode.lastX;
      const dy = pt.y - dragMode.lastY;
      onChangeQuad(moveWholeQuad(quad, dx, dy));
      setDragMode({ type: "move", lastX: pt.x, lastY: pt.y });
    } else if (dragMode.type === "daysStart") {
      const leftX = (quad.tl.x + quad.bl.x) / 2;
      const rightX = (quad.tr.x + quad.br.x) / 2;
      const u = Math.max(
        0,
        Math.min(daysEndU - 0.08, (pt.x - leftX) / Math.max(0.05, rightX - leftX))
      );
      onChangeDaysStartU(u);
    }
  }

  function handleSvgPointerUp(e: React.PointerEvent<SVGSVGElement>) {
    if (dragMode) {
      // Magnetically snap the released corner onto the nearest printed black grid border!
      if (dragMode.type === "corner" && magnetEnabled && sourceRgbaRef.current) {
        const snappedPt = snapCornerToBlackLines(
          sourceRgbaRef.current.img,
          quad[dragMode.corner],
          14
        );
        onChangeQuad(updateQuadCorner(quad, dragMode.corner, snappedPt));
      }
      try {
        svgRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      setDragMode(null);
    }
  }

  const w = imgSize.width;
  const h = imgSize.height;
  const polyPoints = [
    `${quad.tl.x * w},${quad.tl.y * h}`,
    `${quad.tr.x * w},${quad.tr.y * h}`,
    `${quad.br.x * w},${quad.br.y * h}`,
    `${quad.bl.x * w},${quad.bl.y * h}`,
  ].join(" ");

  const count = Math.max(1, endDay - startDay + 1);
  const spanU = Math.max(0.02, daysEndU - daysStartU);
  const dividerLines: Array<{
    key: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    labelX?: number;
    labelY?: number;
    dayNum?: number;
  }> = [];

  for (let i = 0; i <= count; i++) {
    const u = activeDividersU[i] ?? daysStartU + (i / count) * spanU;
    const pTop = quadPointAt(quad, u, 0);
    const pBot = quadPointAt(quad, u, 1);
    const item: (typeof dividerLines)[number] = {
      key: i,
      x1: pTop.x * w,
      y1: pTop.y * h,
      x2: pBot.x * w,
      y2: pBot.y * h,
    };
    if (i < count) {
      const uNext = activeDividersU[i + 1] ?? daysStartU + ((i + 1) / count) * spanU;
      const uMid = (u + uNext) / 2;
      const pLabel = quadPointAt(quad, uMid, 0);
      item.labelX = pLabel.x * w;
      item.labelY = Math.max(12, pLabel.y * h - 6);
      item.dayNum = startDay + i;
    }
    dividerLines.push(item);
  }

  const splitTop = quadPointAt(quad, daysStartU, 0);
  const splitBot = quadPointAt(quad, daysStartU, 1);
  const splitMid = quadPointAt(quad, daysStartU, 0.5);
  const handleR = Math.max(8, Math.round(w / 95));
  const hitR = Math.max(22, Math.round(w / 36));
  const fontSize = Math.max(10, Math.round(w / 95));

  const corners: Array<{ key: QuadCornerKey; label: string; pt: { x: number; y: number } }> = [
    { key: "tl", label: "Canto superior esquerdo", pt: quad.tl },
    { key: "tr", label: "Canto superior direito", pt: quad.tr },
    { key: "br", label: "Canto inferior direito", pt: quad.br },
    { key: "bl", label: "Canto inferior esquerdo", pt: quad.bl },
  ];

  return (
    <div className="space-y-3">
      {/* Zoom & Reset toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.5) * 10) / 10))}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-[10px] border border-[#D8E2E8] bg-white hover:bg-[#F4F7F8]"
            aria-label="Reduzir ampliação"
          >
            <ZoomOut className="h-4 w-4 text-[#15354A]" />
          </button>
          <span className="px-2 font-bold text-[#15354A] tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.5) * 10) / 10))}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-[10px] border border-[#D8E2E8] bg-white hover:bg-[#F4F7F8]"
            aria-label="Ampliar imagem"
          >
            <ZoomIn className="h-4 w-4 text-[#15354A]" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMagnetEnabled((m) => !m)}
            className={`inline-flex items-center gap-1.5 min-h-[40px] rounded-[10px] border px-3 font-semibold transition ${
              magnetEnabled
                ? "bg-[#E7F3EF] border-[#08736B] text-[#08736B]"
                : "bg-white border-[#D8E2E8] text-[#4D6371]"
            }`}
          >
            <Magnet className="h-3.5 w-3.5" />
            Íman às linhas pretas: {magnetEnabled ? "Ativo" : "Desligado"}
          </button>

          <button
            type="button"
            onClick={() => {
              if (!sourceRgbaRef.current) return;
              const img = sourceRgbaRef.current.img;
              onChangeQuad({
                tl: snapCornerToBlackLines(img, quad.tl, 16),
                tr: snapCornerToBlackLines(img, quad.tr, 16),
                br: snapCornerToBlackLines(img, quad.br, 16),
                bl: snapCornerToBlackLines(img, quad.bl, 16),
              });
            }}
            className="inline-flex items-center gap-1.5 min-h-[40px] rounded-[10px] border border-[#0284C7] bg-[#E7F3EF]/50 hover:bg-[#E7F3EF] px-3 font-semibold text-[#15354A]"
          >
            Encaixar 4 cantos agora
          </button>

          <button
            type="button"
            onClick={onResetAuto}
            className="inline-flex items-center gap-1.5 min-h-[40px] rounded-[10px] border border-[#D8E2E8] bg-white hover:bg-[#F4F7F8] px-3 font-semibold text-[#15354A]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Repor seleção automática
          </button>
        </div>
      </div>

      <p className="text-xs text-[#4D6371] flex items-center gap-1.5">
        <Move className="h-4 w-4 text-[#0284C7] shrink-0" />
        <span>
          <strong>Seleção vetorial ativa:</strong> arraste qualquer uma das{" "}
          <strong>4 pontas azuis</strong> de forma independente para acompanhar a inclinação da
          folha, arraste o <strong>interior azul</strong> para mover a faixa toda, ou o{" "}
          <strong>ponto verde</strong> para separar o nome do Dia {startDay}.
        </span>
      </p>

      {/* Scrollable zoomable container with clean photo canvas + interactive SVG vector overlay */}
      <div className="overflow-auto border-2 border-[#0284C7]/50 rounded-[12px] bg-[#F4F7F8] max-h-[65vh]">
        <div
          className="relative"
          style={{ width: `${zoom * 100}%`, minWidth: "100%" }}
        >
          <canvas
            ref={bgCanvasRef}
            className="w-full h-auto block select-none pointer-events-none"
          />

          <svg
            ref={svgRef}
            viewBox={`0 0 ${w} ${h}`}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerCancel={handleSvgPointerUp}
            className="absolute inset-0 w-full h-full select-none"
            style={{ touchAction: dragMode ? "none" : "pan-x pan-y" }}
          >
            {/* Translucent blue vector polygon — drag interior to move whole selection */}
            <polygon
              points={polyPoints}
              fill="rgba(37, 150, 220, 0.28)"
              stroke="#0284C7"
              strokeWidth={Math.max(2.5, w / 420)}
              onPointerDown={startMoveDrag}
              style={{ cursor: dragMode?.type === "move" ? "grabbing" : "move", touchAction: "none" }}
            />

            {/* Thin vertical day dividers & day numbers */}
            {dividerLines.map((ln) => (
              <g key={ln.key} className="pointer-events-none">
                <line
                  x1={ln.x1}
                  y1={ln.y1}
                  x2={ln.x2}
                  y2={ln.y2}
                  stroke="rgba(21, 53, 74, 0.65)"
                  strokeWidth={1.2}
                />
                {ln.dayNum !== undefined && ln.labelX !== undefined && ln.labelY !== undefined && (
                  <text
                    x={ln.labelX}
                    y={ln.labelY}
                    textAnchor="middle"
                    fill="#15354A"
                    fontSize={fontSize}
                    fontWeight="700"
                  >
                    {ln.dayNum}
                  </text>
                )}
              </g>
            ))}

            {/* Name vs Days vertical split line + draggable green handle */}
            {daysStartU > 0.005 && (
              <g>
                <line
                  x1={splitTop.x * w}
                  y1={splitTop.y * h}
                  x2={splitBot.x * w}
                  y2={splitBot.y * h}
                  stroke="#08736B"
                  strokeWidth={Math.max(2.5, w / 380)}
                  className="pointer-events-none"
                />
                <circle
                  cx={splitMid.x * w}
                  cy={splitMid.y * h}
                  r={hitR}
                  fill="transparent"
                  onPointerDown={startSplitDrag}
                  style={{ cursor: "ew-resize", touchAction: "none" }}
                />
                <circle
                  cx={splitMid.x * w}
                  cy={splitMid.y * h}
                  r={handleR * 0.9}
                  fill="#08736B"
                  stroke="#FFFFFF"
                  strokeWidth={2.5}
                  className="pointer-events-none"
                />
              </g>
            )}

            {/* 4 independent draggable vector corners (with large invisible touch targets) */}
            {corners.map((c) => (
              <g key={c.key}>
                <circle
                  cx={c.pt.x * w}
                  cy={c.pt.y * h}
                  r={hitR}
                  fill="transparent"
                  role="slider"
                  aria-label={c.label}
                  onPointerDown={(e) => startCornerDrag(c.key, e)}
                  style={{ cursor: "grab", touchAction: "none" }}
                />
                <circle
                  cx={c.pt.x * w}
                  cy={c.pt.y * h}
                  r={handleR}
                  fill={
                    dragMode?.type === "corner" && dragMode.corner === c.key
                      ? "#0284C7"
                      : "#FFFFFF"
                  }
                  stroke="#0284C7"
                  strokeWidth={3}
                  className="pointer-events-none"
                />
              </g>
            ))}
          </svg>
        </div>
      </div>

      {/* Manual day range & Name/Day boundary fine-tuning */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs bg-[#F4F7F8] border border-[#D8E2E8] rounded-[12px] p-3">
        <label className="space-y-1">
          <span className="font-semibold text-[#15354A]">Dia inicial</span>
          <input
            type="number"
            min={1}
            max={daysInMonth}
            value={startDay}
            onChange={(e) => {
              const v = Math.max(1, Math.min(daysInMonth, Number(e.target.value)));
              onChangeStartDay(v);
              if (v > endDay) onChangeEndDay(v);
            }}
            className="ds-input min-h-[38px] py-1 text-xs tabular-nums"
          />
        </label>
        <label className="space-y-1">
          <span className="font-semibold text-[#15354A]">Dia final</span>
          <input
            type="number"
            min={startDay}
            max={daysInMonth}
            value={endDay}
            onChange={(e) => {
              const v = Math.max(startDay, Math.min(daysInMonth, Number(e.target.value)));
              onChangeEndDay(v);
            }}
            className="ds-input min-h-[38px] py-1 text-xs tabular-nums"
          />
        </label>
        <label className="space-y-1">
          <span className="font-semibold text-[#15354A]">
            Separação Nome / Dia {startDay} ({Math.round(daysStartU * 100)}%)
          </span>
          <input
            type="range"
            min={0}
            max={50}
            value={Math.round(daysStartU * 100)}
            onChange={(e) => onChangeDaysStartU(Number(e.target.value) / 100)}
            className="w-full mt-2"
          />
        </label>
        <label className="space-y-1">
          <span className="font-semibold text-[#15354A]">
            Fim dos dias ({Math.round(daysEndU * 100)}%)
          </span>
          <input
            type="range"
            min={55}
            max={100}
            value={Math.round(daysEndU * 100)}
            onChange={(e) => onChangeDaysEndU(Number(e.target.value) / 100)}
            className="w-full mt-2"
          />
        </label>
      </div>
    </div>
  );
}
