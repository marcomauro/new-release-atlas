import React from "react";
import { INK, PAPER, MUTED, ACCENT, gColor } from "../theme.js";

// Touch picking prototypes for the dense genre clusters on phones. At the
// whole-map zoom a node is ~5 px wide and its neighbour ~6 px away, while a
// fingertip covers ~44 px: a tap lands on dozens of tracks at once. Three
// alternative ways to disambiguate, switchable for comparison:
//   zoom  — A: a tap in a dense spot zooms there; once tracks are far enough
//               apart, a tap picks the nearest one (finger-sized tolerance)
//   fan   — B: a tap opens the nearest tracks as a radial fan with names
//   loupe — C: press and hold shows a magnifier above the finger; slide to
//               aim, lift to pick
//   off   — the current behaviour, for comparison
export const TAP_MODES = [
  { id: "off", short: "Now", hint: "Current behaviour: tap must hit the 5 px dot" },
  { id: "zoom", short: "A · Zoom", hint: "Tap a cluster to zoom in, then tap a track" },
  { id: "fan", short: "B · Fan", hint: "Tap a cluster: nearby tracks fan out, pick one" },
  { id: "loupe", short: "C · Loupe", hint: "Press and hold, slide to aim, lift to pick" },
];

export function TapModeSwitch({ mode, setMode, top }) {
  const cur = TAP_MODES.find((m) => m.id === mode) || TAP_MODES[0];
  return (
    <div
      style={{
        position: "absolute", top, left: 10, right: 10, zIndex: 6,
        display: "flex", flexDirection: "column", alignItems: "center", gap: 4,
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          display: "flex", gap: 2, padding: 2, borderRadius: 999,
          background: "rgba(43,39,36,0.9)", pointerEvents: "auto",
          boxShadow: "0 4px 14px rgba(0,0,0,0.18)",
        }}
      >
        {TAP_MODES.map((m) => (
          <button
            key={m.id}
            onClick={() => setMode(m.id)}
            style={{
              border: "none", borderRadius: 999, padding: "6px 10px",
              font: "500 12px Inter, system-ui, sans-serif", cursor: "pointer",
              background: m.id === mode ? PAPER : "transparent",
              color: m.id === mode ? INK : PAPER,
            }}
          >
            {m.short}
          </button>
        ))}
      </div>
      <div
        style={{
          font: "11px Inter, system-ui, sans-serif", color: INK,
          background: "rgba(244,241,234,0.85)", padding: "2px 8px", borderRadius: 6,
        }}
      >
        {cur.hint}
      </div>
    </div>
  );
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// B — fan. `fan` = { x, y, items: [{ d, sx, sy }] } in screen px: the tap
// point and each candidate's real position on the map. The candidates open
// in two curved columns, ( ), around the (clamped) tap point: those lying
// left of the finger go left, the others right, each column ordered by real
// height, so the leader lines back to the map barely cross. Labels point
// outward, which keeps a 390 px phone wide enough for both sides.
export function FanPicker({ fan, dims, onPick, onClose }) {
  const GAP = 42, COL = 40, LABEL_W = 118;
  const byX = [...fan.items].sort((a, b) => a.sx - b.sx);
  const half = Math.floor(byX.length / 2);
  const cols = [byX.slice(0, half), byX.slice(half)].map((c) => c.sort((a, b) => a.sy - b.sy));
  const rows = Math.max(cols[0].length, cols[1].length);
  const minX = COL + 17 + 6 + LABEL_W + 8, maxX = dims.w - minX;
  const cx = minX <= maxX ? clamp(fan.x, minX, maxX) : dims.w / 2;
  const halfH = ((rows - 1) * GAP) / 2 + 17;
  const cy = clamp(fan.y, 150 + halfH, dims.h - 110 - halfH);
  const placed = [];
  cols.forEach((c, side) => {
    c.forEach((it, j) => {
      const rel = c.length > 1 ? (j / (c.length - 1)) * 2 - 1 : 0; // -1..1
      const dx = COL + 16 * (1 - rel * rel);                         // ( ) curve
      placed.push({ ...it, px: cx + (side ? dx : -dx), py: cy + (j - (c.length - 1) / 2) * GAP, right: side === 1 });
    });
  });
  return (
    <div
      onClick={onClose}
      style={{ position: "absolute", inset: 0, zIndex: 7, background: "rgba(244,241,234,0.62)", animation: "mnFanIn .16s ease-out" }}
    >
      <style>{`@keyframes mnFanIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes mnFanItem { from { transform: translate(var(--fx), var(--fy)) scale(.3); opacity: 0 } to { transform: none; opacity: 1 } }`}</style>
      <svg width={dims.w} height={dims.h} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
        <circle cx={fan.x} cy={fan.y} r={22} fill="none" stroke={MUTED} strokeDasharray="3 3" />
        {placed.map((p) => (
          <g key={p.d.id}>
            <line x1={p.sx} y1={p.sy} x2={p.px} y2={p.py} stroke={INK} strokeOpacity={0.35} strokeWidth={1} />
            <circle cx={p.sx} cy={p.sy} r={3.5} fill={gColor(p.d.genre)} stroke={INK} strokeWidth={1} />
          </g>
        ))}
      </svg>
      {placed.map((p, i) => (
        <button
          key={p.d.id}
          onClick={(e) => { e.stopPropagation(); onPick(p.d); }}
          style={{
            position: "absolute", left: p.px - 17, top: p.py - 17, height: 34,
            display: "flex", flexDirection: p.right ? "row" : "row-reverse", alignItems: "center", gap: 6,
            border: "none", background: "transparent", padding: 0, cursor: "pointer",
            transformOrigin: p.right ? "17px 17px" : `calc(100% - 17px) 17px`,
            ...(p.right ? {} : { left: "auto", right: dims.w - p.px - 17 }),
            "--fx": `${cx - p.px}px`, "--fy": `${cy - p.py}px`,
            animation: `mnFanItem .22s ${i * 0.02}s ease-out both`,
          }}
        >
          <span
            style={{
              width: 34, height: 34, flex: "0 0 34px", borderRadius: "50%",
              background: gColor(p.d.genre), border: `2px solid ${PAPER}`,
              boxShadow: "0 2px 8px rgba(0,0,0,0.22)",
            }}
          />
          <span
            style={{
              maxWidth: LABEL_W, textAlign: p.right ? "left" : "right",
              background: "rgba(244,241,234,0.94)", borderRadius: 6, padding: "2px 6px",
              lineHeight: 1.15, boxShadow: "0 1px 4px rgba(0,0,0,0.08)",
            }}
          >
            <span style={{ display: "block", font: "500 12px Spectral, Georgia, serif", color: INK, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {p.d.title}
            </span>
            <span style={{ display: "block", font: "10.5px Inter, system-ui, sans-serif", color: MUTED, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {p.d.artist}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

// C — loupe chrome. The magnified map itself is painted imperatively into
// `canvasRef` (canvasMap.renderLoupe) and the box is moved through `boxRef`
// on every touchmove, so React only mounts it once.
export const LOUPE_SIZE = 150;
export function Loupe({ boxRef, canvasRef, labelRef }) {
  return (
    <div
      ref={boxRef}
      style={{
        position: "absolute", left: 0, top: 0, zIndex: 7, display: "none",
        width: LOUPE_SIZE, pointerEvents: "none",
      }}
    >
      <div
        style={{
          width: LOUPE_SIZE, height: LOUPE_SIZE, borderRadius: "50%", overflow: "hidden",
          border: `3px solid ${INK}`, background: PAPER, position: "relative",
          boxShadow: "0 8px 24px rgba(0,0,0,0.28)",
        }}
      >
        <canvas ref={canvasRef} style={{ width: LOUPE_SIZE, height: LOUPE_SIZE, display: "block" }} />
        {/* crosshair: the point under the fingertip */}
        <div style={{ position: "absolute", left: "50%", top: "50%", width: 14, height: 14, marginLeft: -7, marginTop: -7, borderRadius: "50%", border: `1.5px solid ${ACCENT}` }} />
      </div>
      <div
        ref={labelRef}
        style={{
          marginTop: 6, textAlign: "center", font: "500 12px Spectral, Georgia, serif", color: INK,
          background: "rgba(244,241,234,0.95)", borderRadius: 6, padding: "2px 6px",
          whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
        }}
      />
    </div>
  );
}
