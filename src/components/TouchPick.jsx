import React from "react";
import { INK, PAPER, MUTED, ACCENT, gColor } from "../theme.js";

// Touch picking for the dense genre clusters on phones. At the whole-map
// zoom a track is ~5 px wide and its neighbour ~6 px away, while a fingertip
// covers ~44 px: a tap lands on dozens of tracks at once. ZOOM + FAN: a tap
// in a crowded spot brings the camera closer, then fans the nearest tracks
// out with their names; a precise tap on a lone disc picks it directly.
// (The logic lives in MusicNetwork; these are the presentational parts.)
export const TAP_MODES = [
  { id: "off", short: "Now", hint: "Current behaviour: the tap must hit the 5 px dot" },
  { id: "combo", short: "Zoom + Fan", hint: "Tap: zoom in + pick from the fan · ＋ closer, then tap a dot" },
];

// Prototype-only switch to compare the new behaviour with the current one.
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
              border: "none", borderRadius: 999, padding: "6px 12px",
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
const ITEM = 34;     // disc diameter of a fan entry (finger-sized)
const GAP = 42;      // vertical step between entries
const COL = 40;      // horizontal distance of each column from the centre
const LABEL_W = 118; // max label width: two columns fit a 360 px phone
const FAN_RING = 46; // dashed ring: the area the fan gathered (= FAN_REACH)

// The fan. `fan` = { x, y, items: [{ d, sx, sy }], more } in screen px: the
// tapped point and each candidate's real position on the map. Entries open
// in two curved columns, ( ), around the (clamped) tapped point: tracks
// lying left of it go left, the others right, each column ordered by real
// height, so the leader lines back to the map barely cross. Labels point
// outward. Each entry flies out of its real dot, so the eye can follow
// which dot became which entry. The centre button leaves the fan for a
// closer map, where a dot can be tapped directly.
//
// The layer itself lets every touch through (pointer-events: none) except
// on its buttons: a pan or pinch on the map still works and closes the fan.
export function FanPicker({ fan, dims, onPick, onZoomIn }) {
  const byX = [...fan.items].sort((a, b) => a.sx - b.sx);
  const half = Math.floor(byX.length / 2);
  const cols = [byX.slice(0, half), byX.slice(half)].map((c) => c.sort((a, b) => a.sy - b.sy));
  const rows = Math.max(cols[0].length, cols[1].length);
  const minX = COL + ITEM / 2 + 6 + LABEL_W + 8, maxX = dims.w - minX;
  const cx = minX <= maxX ? clamp(fan.x, minX, maxX) : dims.w / 2;
  const halfH = ((rows - 1) * GAP) / 2 + ITEM / 2;
  const cy = clamp(fan.y, 150 + halfH, dims.h - 110 - halfH);
  const placed = [];
  cols.forEach((c, side) => {
    c.forEach((it, j) => {
      const rel = c.length > 1 ? (j / (c.length - 1)) * 2 - 1 : 0; // -1..1
      const dx = COL + 16 * (1 - rel * rel);                         // ( ) curve
      placed.push({ ...it, px: cx + (side ? dx : -dx), py: cy + (j - (c.length - 1) / 2) * GAP, right: side === 1 });
    });
  });
  const R = ITEM / 2;
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 7, pointerEvents: "none" }}>
      <style>{`
        @keyframes mnFanIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes mnFanItem { from { transform: translate(var(--fx), var(--fy)) scale(.25); opacity: 0 } to { transform: none; opacity: 1 } }
        @media (prefers-reduced-motion: reduce) { .mn-fan * { animation: none !important } }
      `}</style>
      <div className="mn-fan" style={{ position: "absolute", inset: 0 }}>
        {/* soft veil: the map stays visible (and touchable) behind */}
        <div style={{ position: "absolute", inset: 0, background: "rgba(244,241,234,0.55)", animation: "mnFanIn .16s ease-out" }} />
        <svg width={dims.w} height={dims.h} style={{ position: "absolute", inset: 0, animation: "mnFanIn .2s ease-out" }}>
          <circle cx={fan.x} cy={fan.y} r={FAN_RING} fill="none" stroke={MUTED} strokeDasharray="3 3" />
          {placed.map((p) => (
            <g key={p.d.id}>
              <line x1={p.sx} y1={p.sy} x2={p.px} y2={p.py} stroke={INK} strokeOpacity={0.35} strokeWidth={1} />
              <circle cx={p.sx} cy={p.sy} r={4} fill={gColor(p.d.genre)} stroke={INK} strokeWidth={1.2} />
            </g>
          ))}
        </svg>
        {placed.map((p, i) => (
          <button
            key={p.d.id}
            aria-label={`${p.d.title} — ${p.d.artist}`}
            onClick={() => onPick(p.d)}
            style={{
              position: "absolute", top: p.py - R, height: ITEM,
              ...(p.right ? { left: p.px - R } : { right: dims.w - p.px - R }),
              display: "flex", flexDirection: p.right ? "row" : "row-reverse", alignItems: "center", gap: 6,
              border: "none", background: "transparent", padding: 0, cursor: "pointer",
              pointerEvents: "auto", WebkitTapHighlightColor: "transparent",
              transformOrigin: p.right ? `${R}px ${R}px` : `calc(100% - ${R}px) ${R}px`,
              "--fx": `${p.sx - p.px}px`, "--fy": `${p.sy - p.py}px`,
              animation: `mnFanItem .24s ${i * 0.018}s cubic-bezier(.2,.8,.3,1) both`,
            }}
          >
            <span
              style={{
                width: ITEM, height: ITEM, flex: `0 0 ${ITEM}px`, borderRadius: "50%",
                background: gColor(p.d.genre), border: `2px solid ${PAPER}`,
                boxShadow: "0 2px 8px rgba(0,0,0,0.22)",
              }}
            />
            <span
              style={{
                maxWidth: LABEL_W, textAlign: p.right ? "left" : "right",
                background: "rgba(244,241,234,0.96)", borderRadius: 6, padding: "2px 6px",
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
        {fan.more && (
          <button
            aria-label="Zoom in closer"
            onClick={onZoomIn}
            style={{
              position: "absolute", left: cx - 20, top: cy - 20, width: 40, height: 40,
              borderRadius: "50%", border: `1.5px solid ${INK}`, background: PAPER, color: INK,
              font: "500 22px/1 Inter, system-ui, sans-serif", cursor: "pointer",
              pointerEvents: "auto", boxShadow: "0 2px 10px rgba(0,0,0,0.18)",
              display: "flex", alignItems: "center", justifyContent: "center", padding: 0,
              animation: "mnFanIn .2s .08s ease-out both", WebkitTapHighlightColor: "transparent",
            }}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <circle cx="7.5" cy="7.5" r="5.5" fill="none" stroke={ACCENT} strokeWidth="2" />
              <path d="M12 12l4.5 4.5M7.5 5v5M5 7.5h5" stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
