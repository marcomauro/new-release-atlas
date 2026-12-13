#!/usr/bin/env python3
"""
check_artist_aliases.py — trova i nomi d'artista che probabilmente indicano
la stessa persona/progetto scritti in modi diversi (es. "Matthew Herbert" e
"Herbert"). Gli alias spezzano i conteggi: la diversità d'artista delle
playlist (src/playlist.js) e i legami "artista condiviso" del grafo vedono
due artisti diversi dove ce n'è uno solo.

Legge data/spotify_archive_enriched.json (dedup per track id) e segnala,
in ordine di affidabilità:

  1. GRAFIA   — stesso nome a meno di maiuscole, accenti, punteggiatura,
                "&"/"and", "The " iniziale (es. "Dj Foo" / "DJ Foo");
  2. CONTENUTO — un nome è contenuto a parole intere nell'altro
                ("Herbert" ⊂ "Matthew Herbert"). Forza:
                  · forte   se compaiono INSIEME sullo stesso brano (Spotify
                            accredita entrambi i nomi: quasi sempre un alias);
                  · media   se hanno collaboratori in comune;
                  · debole  altrimenti (spesso omonimi o progetti diversi);
                i nomi con suffisso d'ensemble ("Trio", "Quartet", "Big Band",
                "Orchestra"…) sono marcati come "formazione": progetti
                collegati ma di norma da NON unificare;
  3. SIMILI   — nomi quasi uguali (refusi), similarità ≥ 0.92.

Gli alias già registrati in data/artist_aliases.json (applicati da
build_graph.py) sono considerati risolti e non vengono più segnalati.

Solo report: non modifica nulla. Uso:
    python scripts/check_artist_aliases.py [archivio.json] [--all]
--all mostra anche i casi deboli (di default nascosti).
Exit 0 sempre (è un controllo informativo, non una guardia CI).
"""

import json
import re
import sys
import unicodedata
from collections import defaultdict
from difflib import SequenceMatcher
from itertools import combinations

ARCHIVE = "data/spotify_archive_enriched.json"
ALIASES = "data/artist_aliases.json"

ENSEMBLE = {
    "trio", "quartet", "quintet", "sextet", "septet", "octet", "band",
    "orchestra", "ensemble", "collective", "group", "experience", "project",
    "sound", "sounds", "allstars", "all-stars", "singers", "choir", "family",
    "unit", "players", "brothers", "sisters", "crew",
}


def fold(name: str) -> str:
    """minuscolo, senza accenti, '&' -> 'and', punteggiatura -> spazio."""
    s = unicodedata.normalize("NFKD", name)
    s = "".join(c for c in s if not unicodedata.combining(c)).casefold()
    s = s.replace("&", " and ")
    s = re.sub(r"[^\w]+", " ", s)
    return " ".join(s.split())


def spelling_key(name: str) -> str:
    s = fold(name)
    if s.startswith("the "):
        s = s[4:]
    return s.replace(" ", "")


def contains_words(short: list, long: list) -> bool:
    n = len(short)
    return any(long[i:i + n] == short for i in range(len(long) - n + 1))


def load_aliases(path: str = ALIASES) -> dict:
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f).get("aliases") or {}
    except FileNotFoundError:
        return {}


def load(path: str, aliases: dict = None):
    aliases = aliases or {}
    with open(path, encoding="utf-8") as f:
        tracks = json.load(f)["tracks_flat"]
    by_id = {}
    for t in tracks:
        tid = t["spotify_track_id"]
        if tid not in by_id:
            # stessi nomi che vedrà il grafo: alias -> canonico
            t = dict(t, artists=[aliases.get(a, a) for a in t.get("artists") or []],
                     primary_artist=aliases.get(t.get("primary_artist"), t.get("primary_artist")))
            by_id[tid] = t
    tracks_of = defaultdict(set)      # artista -> track id
    for tid, t in by_id.items():
        for a in set(t.get("artists") or []) | {t.get("primary_artist")}:
            if a:
                tracks_of[a].add(tid)
    return by_id, tracks_of


def analyse(by_id: dict, tracks_of: dict):
    names = sorted(tracks_of)
    collab = defaultdict(set)         # artista -> co-accreditati
    for t in by_id.values():
        credits = set(t.get("artists") or []) | {t.get("primary_artist")}
        credits.discard(None)
        for a in credits:
            collab[a] |= credits - {a}

    spelling = defaultdict(list)
    for a in names:
        spelling[spelling_key(a)].append(a)
    same_spelling = [sorted(v) for v in spelling.values() if len(v) > 1]

    words = {a: fold(a).split() for a in names}
    contained = []
    for a, b in combinations(names, 2):
        wa, wb = words[a], words[b]
        if wa == wb or not wa or not wb:
            continue
        short, long_ = (a, b) if len(wa) < len(wb) else (b, a)
        ws, wl = words[short], words[long_]
        # il nome corto deve avere sostanza (non "DJ", "MC", "Jr")
        if len(ws) == len(wl) or max(len(w) for w in ws) < 4:
            continue
        if not contains_words(ws, wl):
            continue
        together = len(tracks_of[short] & tracks_of[long_])
        shared = (collab[short] & collab[long_]) - {short, long_}
        if together:
            level = "forte"
        elif shared:
            level = "media"
        else:
            level = "debole"
        extra = [w for w in wl if w not in ws]
        ensemble = bool(extra) and all(w in ENSEMBLE or w == "and" for w in extra) \
            and any(w in ENSEMBLE for w in extra)
        contained.append({
            "short": short, "long": long_, "level": level, "together": together,
            "shared": sorted(shared)[:3], "ensemble": ensemble,
            "n_short": len(tracks_of[short]), "n_long": len(tracks_of[long_]),
        })

    similar = []
    keys = {a: spelling_key(a) for a in names}
    for a, b in combinations(names, 2):
        ka, kb = keys[a], keys[b]
        if ka == kb or min(len(ka), len(kb)) < 6:
            continue
        if words[a] and words[b] and (contains_words(words[a], words[b])
                                      or contains_words(words[b], words[a])):
            continue
        sm = SequenceMatcher(None, ka, kb)
        if sm.real_quick_ratio() < 0.92 or sm.quick_ratio() < 0.92:
            continue
        r = sm.ratio()
        if r >= 0.92:
            similar.append((round(r, 3), a, b))
    similar.sort(reverse=True)
    return same_spelling, contained, similar


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    show_all = "--all" in sys.argv
    aliases = load_aliases()
    by_id, tracks_of = load(args[0] if args else ARCHIVE, aliases)
    same_spelling, contained, similar = analyse(by_id, tracks_of)

    print(f"{len(by_id)} brani unici · {len(tracks_of)} nomi d'artista"
          f" · {len(aliases)} alias già risolti ({ALIASES})\n")

    print(f"1. GRAFIA DIVERSA, STESSO NOME ({len(same_spelling)})")
    for group in same_spelling:
        print("   " + "  =  ".join(f"{a} ({len(tracks_of[a])})" for a in group))
    if not same_spelling:
        print("   nessuno")

    order = {"forte": 0, "media": 1, "debole": 2}
    contained.sort(key=lambda c: (c["ensemble"], order[c["level"]], -c["together"],
                                  -(c["n_short"] + c["n_long"])))
    aliases = [c for c in contained if not c["ensemble"]]
    ensembles = [c for c in contained if c["ensemble"]]
    shown = [c for c in aliases if show_all or c["level"] != "debole"]
    hidden = len(aliases) - len(shown)
    print(f"\n2. NOME CONTENUTO NELL'ALTRO ({len(shown)} mostrati"
          + (f", {hidden} deboli nascosti: --all" if hidden else "") + ")")
    for c in shown:
        why = (f"insieme su {c['together']} brani" if c["together"]
               else f"collaboratori comuni: {', '.join(c['shared'])}" if c["shared"]
               else "nessun legame")
        print(f"   [{c['level']:6}] {c['short']} ({c['n_short']})  ⊂  "
              f"{c['long']} ({c['n_long']})  — {why}")
    if ensembles:
        print(f"\n   formazioni collegate (di norma NON da unificare): {len(ensembles)}")
        for c in ensembles:
            print(f"   [{c['level']:6}] {c['short']} ({c['n_short']})  →  {c['long']} ({c['n_long']})")

    print(f"\n3. NOMI QUASI UGUALI, possibili refusi ({len(similar)})")
    for r, a, b in similar:
        print(f"   {r:.2f}  {a} ({len(tracks_of[a])})  ~  {b} ({len(tracks_of[b])})")
    if not similar:
        print("   nessuno")
    return 0


if __name__ == "__main__":
    sys.exit(main())
