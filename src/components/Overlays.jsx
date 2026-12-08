import React from "react";
import { GENRE_LABEL } from "../playlist.js";
import { INK, MUTED, PAPER, gColor } from "../theme.js";

// Small always-on overlays around the map: usage hints (desktop only),
// credits, and the hover tooltip.

export function MapHints() {
  return (
    <div
      style={{
        position: "absolute",
        bottom: 24,
        left: 32,
        zIndex: 10,
        fontSize: 11,
        color: MUTED,
        lineHeight: 1.6,
      }}
    >
      Click a node to isolate its links · drag to reposition
      <br />
      scroll to zoom · clusters are the inferred genres
    </div>
  );
}

// Credits — bottom-right, discreet. On mobile they're hidden while the player
// is active or the chat is open, so they don't overlap the bottom bar.
export function Credits({ isMobile }) {
  return (
    <div
      style={{
        position: "absolute",
        bottom: `calc(8px + env(safe-area-inset-bottom))`,
        right: isMobile ? 12 : 32,
        zIndex: 10,
        fontSize: 10.5,
        color: MUTED,
        textAlign: "right",
        lineHeight: 1.5,
        pointerEvents: "auto",
      }}
    >
      by Marco Mauro ·{" "}
      <a
        href="https://github.com/marcomauro/new-release-atlas"
        target="_blank"
        rel="noopener noreferrer"
        style={{ color: INK, textDecoration: "none", borderBottom: `1px solid ${MUTED}` }}
      >
        source on GitHub
      </a>
      <br />
      built with Claude by Anthropic
    </div>
  );
}

// Dark tooltip with title/artist/genre for the hovered node (desktop only).
export function HoverCard({ track }) {
  return (
    <div
      style={{
        position: "absolute",
        bottom: 24,
        right: 28,
        zIndex: 15,
        background: "rgba(43,39,36,0.92)",
        color: PAPER,
        padding: "8px 14px",
        borderRadius: 2,
        fontSize: 12,
        maxWidth: 260,
      }}
    >
      <span style={{ fontFamily: "'Spectral', serif", fontWeight: 500 }}>
        {track.title}
      </span>
      <span style={{ opacity: 0.7 }}> — {track.artist}</span>
      <span
        style={{
          display: "block",
          marginTop: 2,
          fontSize: 10,
          color: gColor(track.genre),
        }}
      >
        ● {GENRE_LABEL[track.genre] || track.genre}
      </span>
    </div>
  );
}

// Mobile: the selected track while its detail sheet is closed. Closing the
// sheet only hides it — the selection (halo, neighbours, labels) stays on the
// map, and this pill above the Playlist launcher brings the sheet back (tap)
// or clears the selection (✕).
export function SelectedPill({ track, onOpen, onClear, bottom }) {
  return (
    <div
      style={{
        position: "absolute", left: "50%", transform: "translateX(-50%)",
        bottom: `calc(${bottom}px + env(safe-area-inset-bottom))`, zIndex: 31,
        display: "flex", alignItems: "center", maxWidth: "88vw",
        background: "rgba(255,255,255,0.9)", backdropFilter: "blur(8px)",
        border: `1px solid ${MUTED}`, borderRadius: 22,
        boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
      }}
    >
      <button
        onClick={onOpen}
        aria-label={`Show details: ${track.title} — ${track.artist}`}
        style={{
          display: "flex", alignItems: "center", gap: 8, minWidth: 0, minHeight: 44,
          border: "none", background: "transparent", cursor: "pointer",
          padding: "0 4px 0 14px", color: INK, WebkitTapHighlightColor: "transparent",
        }}
      >
        <span style={{ width: 10, height: 10, flex: "0 0 10px", borderRadius: "50%", background: gColor(track.genre), boxShadow: "0 0 0 2px rgba(31,182,232,0.55)" }} />
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "'Spectral', Georgia, serif", fontSize: 14 }}>
          {track.title}
          <span style={{ color: MUTED }}> — {track.artist}</span>
        </span>
        <span aria-hidden="true" style={{ flex: "0 0 auto", color: MUTED, fontSize: 12 }}>▴</span>
      </button>
      <button
        onClick={onClear}
        aria-label="Clear selection"
        style={{
          flex: "0 0 44px", width: 44, height: 44, border: "none", background: "transparent",
          color: MUTED, fontSize: 18, cursor: "pointer", WebkitTapHighlightColor: "transparent",
        }}
      >
        ×
      </button>
    </div>
  );
}
