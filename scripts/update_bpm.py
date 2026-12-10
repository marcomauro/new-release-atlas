#!/usr/bin/env python3
"""
update_bpm.py — applica all'archivio live i BPM misurati di un char.json.

I BPM "measured" sono calcolati dall'audio (anteprima Spotify di 30 s) e
valgono più di quelli "estimated". add_playlist.py non tocca i brani già in
archivio, quindi un char.json con BPM misurati per brani già caricati (una
playlist pubblicata prima della misura, o un brano riusato) passa da qui.

Uso:
    python3 scripts/update_bpm.py --char char.json [--dry-run] [--build]

Regole:
    - si considerano solo le entry di char.json con "src": "measured" e un
      "bpm" intero;
    - si aggiornano SOLO bpm e bpm_source, in ogni occorrenza di quell'id
      (tutte le playlist in cui compare): generi, mood e parametri restano;
    - "measured" vince su "estimated"; un BPM "verified" (da fonti web) non
      viene mai sovrascritto, solo segnalato se diverso;
    - un id che non è in archivio viene ignorato (lo aggiunge add_playlist.py).
    Idempotente; backup .bak dell'archivio prima di scrivere.

Exit code: 0 ok · 1 errore.
"""

import argparse
import json
import shutil
import subprocess
import sys

ARCHIVE = "data/spotify_archive_enriched.json"


def main():
    ap = argparse.ArgumentParser(description="Applica i BPM misurati all'archivio enriched.")
    ap.add_argument("--char", required=True, help="char.json con src 'measured'")
    ap.add_argument("--archive", default=ARCHIVE)
    ap.add_argument("--dry-run", action="store_true", help="solo report, non scrive nulla")
    ap.add_argument("--build", action="store_true", help="rigenera public/graph.json dopo")
    args = ap.parse_args()

    with open(args.char, encoding="utf-8") as f:
        char = json.load(f)
    with open(args.archive, encoding="utf-8") as f:
        archive = json.load(f)

    measured = {}
    for tid, c in char.items():
        if c.get("src") != "measured":
            continue
        bpm = c.get("bpm")
        if not isinstance(bpm, int) or isinstance(bpm, bool) or bpm <= 0:
            print(f"ERRORE: {tid}: src 'measured' senza un bpm intero positivo", file=sys.stderr)
            sys.exit(1)
        measured[tid] = bpm

    by_id = {}
    for t in archive["tracks_flat"]:
        by_id.setdefault(t["spotify_track_id"], []).append(t)

    changed, same, kept_verified, missing = [], 0, [], []
    for tid, bpm in measured.items():
        occ = by_id.get(tid)
        if not occ:
            missing.append(tid)
            continue
        for t in occ:
            if t.get("bpm_source") == "verified":
                if t.get("bpm") != bpm:
                    kept_verified.append((t, bpm))
                continue
            if t.get("bpm") == bpm and t.get("bpm_source") == "measured":
                same += 1
                continue
            changed.append((t, t.get("bpm"), t.get("bpm_source")))
            t["bpm"] = bpm
            t["bpm_source"] = "measured"

    print(f"BPM misurati in {args.char}: {len(measured)}")
    for t, old, old_src in changed:
        print(f"  #{t['playlist_number']} {t['primary_artist']} — {t['title']}: "
              f"{old} ({old_src}) -> {t['bpm']} (measured)")
    for t, bpm in kept_verified:
        print(f"  WARN tenuto il BPM verified di #{t['playlist_number']} {t['title']}: "
              f"{t['bpm']} (misurato {bpm})")
    if missing:
        print(f"  ignorati (non in archivio): {len(missing)}")
    print(f"occorrenze aggiornate: {len(changed)} · già allineate: {same}")

    if args.dry_run or not changed:
        if args.dry_run:
            print("--dry-run: nessuna scrittura.")
        return

    shutil.copy2(args.archive, args.archive + ".bak")
    with open(args.archive, "w", encoding="utf-8") as f:
        json.dump(archive, f, ensure_ascii=False, indent=1)
    print(f"OK  archivio aggiornato ({args.archive}; backup .bak scritto)")

    if args.build:
        subprocess.run([sys.executable, "scripts/build_graph.py"], check=True)


if __name__ == "__main__":
    main()
