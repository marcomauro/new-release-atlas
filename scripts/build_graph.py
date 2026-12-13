#!/usr/bin/env python3
"""
build_graph.py — costruisce public/graph.json dall'archivio musicale.

Uso:
    python scripts/build_graph.py [--input <archivio>] --output public/graph.json

Senza --input auto-seleziona il PRIMO archivio esistente, dal più ricco:
    1. data/spotify_archive_enriched.json          (AI: subgenres/mood/bpm — SORGENTE LIVE)
    2. legacy/data/spotify_archive_features.json   (fallback storico, congelato a #12–#32)
    3. legacy/data/spotify_archive_genres.json     (fallback storico, congelato a #12–#32)
È quello che fa anche la CI. I campi non presenti nell'archivio scelto
(audio, mood, subgenres…) vengono semplicemente omessi (degradazione morbida).

Lo script è idempotente (solo stdlib): rigenera l'intero grafo dallo stato
corrente dell'archivio. Per aggiornare la mappa basta estendere l'archivio
e rilanciarlo.

Schema di output (formato 3, compatto — il front-end idrata al load:
url dei nodi ricostruito dall'id, weight degli archi ricalcolato da c):
    {
      "nodes": [{id,title,artist,artists,duration,duration_sec,
                 genres,genre,community,playlists,degree,
                 era,era_norm,genre_count,bridging,artist_track_count,
                 is_bridge?,is_remix?,remixer?,is_instrumental?,is_live?,is_interlude?,  # derivati dal titolo
                 mood?,subgenres?,bpm_source?,                                           # archivio AI-arricchito
                 yt?,                                                                    # videoId YouTube (data/sources.json)
                 bpm?,key?,mode?,camelot?,energy?,valence?,                              # audio
                 danceability?,acousticness?,instrumentalness?,year?,popularity?}],
      # ogni arco tiene i COMPONENTI separati in c=[artista,primario,secondario]
      # così il front-end può ri-pesare al volo; source/target = indici in nodes.
      "links": [{source,target,c}],
      "genres": [genre, ...],   # ordinati per frequenza (= indice cluster/community)
      "meta":   {unique_tracks,edges,genres,playlists,playlist_range,updated,linkWeights}
    }
I campi con "?" sono presenti solo quando veri/disponibili (degradazione morbida).

Legami (archi) — tre motivi, nessuno casuale:
  1. artista condiviso: tutte le coppie di brani con un artista in comune;
  2. genere primario: ogni brano -> i k brani PIU' SIMILI dello stesso genere
     primario (k = 3, o 2 se il genere ha <= 10 brani);
  3. genere secondario: ogni brano -> i 2 brani PIU' SIMILI fra quelli il cui
     genere primario e' il suo secondario.
La somiglianza e' la distanza euclidea sui 5 parametri di mood (energy,
valence, danceability, acousticness, instrumentalness); a parita' di distanza
decide l'id, quindi il grafo e' identico a ogni ricostruzione. L'essere nella
stessa playlist NON crea legami: resta solo un attributo del nodo.

Sorgenti di ascolto (opzionale): se esiste data/sources.json (generato da
scripts/resolve_sources.py) i brani con un match YouTube confermato ricevono
il campo "yt" (videoId); data/source_overrides.json vince sempre. Solo gli
esiti "matched" entrano nel grafo, mai i "review". meta.sources conta i brani
riproducibili per sorgente.
"""
import argparse
import json
import os
import math
import re
from collections import defaultdict, Counter
from itertools import combinations

# --- campi derivati dal titolo (deterministici, nessuna rete) -------------
_RE_REMIX = re.compile(r"\b(remix|rework|re-work|edit|flip|reprise|version)\b", re.I)
# "(Xyz Remix)" / "[Xyz Rework]" / "- Xyz Remix" -> cattura il remixer "Xyz"
_RE_REMIXER = re.compile(
    r"[(\[\-–]\s*([^()\[\]\-–]+?)\s+(?:remix|rework|re-work|edit|flip)\s*[)\]]?\s*$", re.I)
_RE_INSTR = re.compile(r"\binstrumental\b", re.I)
_RE_LIVE = re.compile(r"[(\[\-–]\s*live\b|\blive (?:at|in|from)\b", re.I)
_RE_INTER = re.compile(r"\b(interlude|intro|outro|skit|prelude)\b", re.I)


def title_flags(title: str) -> dict:
    """Flag di 'forma' del brano estratti dal titolo; presenti solo se veri."""
    t = title or ""
    out = {}
    if _RE_REMIX.search(t):
        out["is_remix"] = True
        m = _RE_REMIXER.search(t)
        if m:
            out["remixer"] = m.group(1).strip()
    if _RE_INSTR.search(t):
        out["is_instrumental"] = True
    if _RE_LIVE.search(t):
        out["is_live"] = True
    if _RE_INTER.search(t):
        out["is_interlude"] = True
    return out


# Pesi default dei legami: artista condiviso > genere primario > genere secondario.
# I componenti di ogni arco sono salvati separati ("c": [artista, primario,
# secondario]) così il front-end puo' ri-pesare al volo.
DEFAULT_LINK_WEIGHTS = {"primary": 1.2, "artist": 3.0, "secondary": 0.6}

# I tipi di legame, NELL'ORDINE dei componenti di "c". Pubblicati in
# meta.components: chi consuma graph.json (New Release Radio) li legge da qui
# invece di dedurli dal numero di formato, quindi aggiungere, togliere o
# riordinare un tipo di legame si eredita senza toccare i consumatori.
# Ogni tipo DEVE avere un peso in DEFAULT_LINK_WEIGHTS (lo verifica build()).
LINK_COMPONENTS = ("artist", "primary", "secondary")

# Dimensioni della somiglianza tra brani (parametri di mood 0–1). Un valore
# mancante (archivi legacy) vale 0.5, il centro della scala.
MOOD_DIMS = ("energy", "valence", "danceability", "acousticness", "instrumentalness")


def mood_vector(n: dict) -> tuple:
    audio = n.get("audio") or {}
    return tuple(float(audio[d]) if audio.get(d) is not None else 0.5 for d in MOOD_DIMS)


def nearest(nid: str, candidates, vec: dict, k: int) -> list:
    """I k candidati piu' vicini a nid (distanza euclidea sul mood), escluso nid
    stesso; a parita' di distanza vince l'id minore (risultato deterministico)."""
    v = vec[nid]
    pool = [c for c in candidates if c != nid]
    pool.sort(key=lambda c: (math.dist(v, vec[c]), c))
    return pool[:k]


_RE_ISODATE = re.compile(r"\b(\d{4}-\d{2}-\d{2})")


def latest_update(archive: dict) -> str:
    """Data (YYYY-MM-DD) dell'ultimo aggiornamento dei brani: la più recente fra
    i timestamp ISO nel metadata dell'archivio (generated_at / enriched_at /
    extended_at* / merged_at ...). Riflette quando i brani sono stati toccati."""
    meta = archive.get("metadata", {})
    dates = []
    for v in meta.values():
        if isinstance(v, str):
            m = _RE_ISODATE.search(v)
            if m:
                dates.append(m.group(1))
    return max(dates) if dates else ""


SOURCES = "data/sources.json"
OVERRIDES = "data/source_overrides.json"
ALIASES = "data/artist_aliases.json"


def load_aliases(path: str = ALIASES) -> dict:
    """{nome alternativo: nome canonico} da data/artist_aliases.json.

    Lo stesso artista scritto in modi diversi ("Herbert" / "Matthew Herbert")
    spezza i legami "artista condiviso" e i conteggi di diversità delle
    playlist. L'archivio resta com'è (fedele a Spotify): l'unificazione avviene
    solo qui, nel grafo. I candidati li trova scripts/check_artist_aliases.py.
    Un canonico non può essere a sua volta un alias (niente catene)."""
    if not path or not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        aliases = json.load(f).get("aliases") or {}
    for alt, canon in aliases.items():
        if alt == canon:
            raise ValueError(f"alias su se stesso: {alt!r}")
        if canon in aliases:
            raise ValueError(f"catena di alias: {alt!r} -> {canon!r} -> {aliases[canon]!r}")
    return aliases


def apply_aliases(names, aliases: dict) -> list:
    """Sostituisce gli alias col nome canonico, togliendo i doppioni (ordine
    preservato): ["Matthew Herbert", "Herbert"] -> ["Matthew Herbert"]."""
    out = []
    for a in names:
        a = aliases.get(a, a)
        if a not in out:
            out.append(a)
    return out


def load_sources(sources_path: str = SOURCES, overrides_path: str = OVERRIDES) -> dict:
    """{track id: videoId} dai match YouTube confermati + override manuali.

    Override: un videoId forza il match, null lo esclude ("non è su YouTube")."""
    yt = {}
    if sources_path and os.path.exists(sources_path):
        with open(sources_path, encoding="utf-8") as f:
            for tid, e in (json.load(f).get("youtube") or {}).items():
                if e.get("status") == "matched" and e.get("id"):
                    yt[tid] = e["id"]
    if overrides_path and os.path.exists(overrides_path):
        with open(overrides_path, encoding="utf-8") as f:
            for tid, vid in (json.load(f).get("youtube") or {}).items():
                if vid:
                    yt[tid] = vid
                else:
                    yt.pop(tid, None)
    return {"youtube": yt}


def build(archive: dict, sources: dict = None, aliases: dict = None) -> dict:
    tracks = archive["tracks_flat"]
    aliases = aliases or {}

    # --- dedup per track id, accumulando le playlist di apparizione ---
    by_id = {}
    for t in tracks:
        tid = t["spotify_track_id"]
        if tid not in by_id:
            mp = t.get("mood_parameters") or {}
            audio = {k: t[k] for k in (
                "bpm", "key", "mode", "camelot", "energy", "valence",
                "danceability", "acousticness", "instrumentalness", "loudness",
                "year", "popularity")
                if t.get(k) is not None}
            # mood_parameters (archivio arricchito): energy/valence/danceability/
            # acousticness/instrumentalness sono annidati qui, non top-level.
            for k in ("energy", "valence", "danceability", "acousticness", "instrumentalness"):
                if mp.get(k) is not None and k not in audio:
                    audio[k] = mp[k]
            by_id[tid] = {
                "id": tid,
                "title": t["title"],
                "artists": apply_aliases(t["artists"], aliases),
                "primary_artist": aliases.get(t["primary_artist"], t["primary_artist"]),
                "url": t["spotify_url"],
                "duration": t["duration"],
                "duration_sec": t.get("duration_sec"),
                "genres": t.get("genres", ["unknown"]),
                "genre_primary": t.get("genre_primary", "unknown"),
                "playlists": set(),
                # campi audio: mood_parameters arricchiti + eventuali audio feature.
                # isrc resta nell'archivio (identita'), non serve al front-end.
                "audio": audio,
                # nuovi descrittori dell'archivio arricchito (soft se assenti)
                "mood": t.get("mood") or [],
                "subgenres": t.get("subgenres") or [],
                "bpm_source": t.get("bpm_source"),
            }
        by_id[tid]["playlists"].add(t["playlist_number"])

    nodes = list(by_id.values())
    vec = {n["id"]: mood_vector(n) for n in nodes}
    # archi scomposti per CATEGORIA: c = [artista, genere_primario, genere_secondario]
    comp = defaultdict(lambda: [0, 0, 0])

    # 1) artista condiviso ------------------------------------------------
    artist_to = defaultdict(list)
    for n in nodes:
        for a in n["artists"]:
            artist_to[a].append(n["id"])
    for ids in artist_to.values():
        for x, y in combinations(sorted(set(ids)), 2):
            comp[tuple(sorted((x, y)))][0] += 1

    # 2) genere primario condiviso: i k vicini piu' simili (kNN sul mood) ---
    genre_to = defaultdict(list)
    for n in nodes:
        genre_to[n["genre_primary"]].append(n["id"])
    for ids in genre_to.values():
        ids = sorted(set(ids))
        if len(ids) < 2:
            continue
        k = 3 if len(ids) > 10 else 2
        for nid in ids:
            for p in nearest(nid, ids, vec, k):
                comp[tuple(sorted((nid, p)))][1] += 1

    # 3) genere secondario: i 2 piu' simili fra chi lo ha come primario ----
    for n in nodes:
        if len(n["genres"]) < 2:
            continue
        sec = n["genres"][1]
        for p in nearest(n["id"], genre_to.get(sec, []), vec, 2):
            comp[tuple(sorted((n["id"], p)))][2] += 1

    # peso totale di un arco dai componenti, coi pesi default (per layout + degree)
    W = DEFAULT_LINK_WEIGHTS
    if set(W) != set(LINK_COMPONENTS):
        raise ValueError(f"linkWeights {sorted(W)} != components {sorted(LINK_COMPONENTS)}")
    def edge_weight(c):
        return sum(c[i] * W[k] for i, k in enumerate(LINK_COMPONENTS))

    # --- indice cluster = genere ordinato per frequenza ------------------
    genre_order = [g for g, _ in Counter(n["genre_primary"] for n in nodes).most_common()]
    gidx = {g: i for i, g in enumerate(genre_order)}

    deg = defaultdict(int)
    for (x, y) in comp:
        deg[x] += 1
        deg[y] += 1

    # --- campi derivati (Fase 1): era, ponti tra generi, prominenza ------
    # era = prima playlist di apparizione (le playlist sono cronologiche);
    # era_norm normalizza 0..1 sull'intervallo presente nell'archivio.
    all_pl = [p for n in nodes for p in n["playlists"]]
    min_pl, max_pl = min(all_pl), max(all_pl)
    span = max(1, max_pl - min_pl)

    # bridging = frazione degli archi che escono verso un ALTRO genere primario
    genre_of = {n["id"]: n["genre_primary"] for n in nodes}
    cross = defaultdict(int)
    for (x, y) in comp:
        if genre_of[x] != genre_of[y]:
            cross[x] += 1
            cross[y] += 1

    # prominenza artista = numero di brani unici del primary_artist in archivio
    artist_tracks = Counter(n["primary_artist"] for n in nodes)

    def derived(n):
        era = min(n["playlists"])
        d = {
            "era": era,
            "era_norm": round((era - min_pl) / span, 3),
            "genre_count": len(n["genres"]),
            "bridging": round(cross[n["id"]] / deg[n["id"]], 3) if deg[n["id"]] else 0.0,
            "artist_track_count": artist_tracks[n["primary_artist"]],
        }
        if n.get("duration_sec") is not None:
            d["duration_sec"] = n["duration_sec"]
        if len(n["genres"]) >= 2:
            d["is_bridge"] = True
        d.update(title_flags(n["title"]))
        return d

    yt_ids = (sources or {}).get("youtube") or {}

    # Formato compatto: l'url è derivabile dall'id (lo ricostruisce il
    # front-end all'idratazione), quindi non viene emesso.
    out_nodes = [{
        "id": n["id"], "title": n["title"], "artist": n["primary_artist"],
        "artists": n["artists"], "duration": n["duration"],
        "genres": n["genres"], "genre": n["genre_primary"],
        "community": gidx[n["genre_primary"]],
        "playlists": sorted(n["playlists"]), "degree": deg[n["id"]],
        # campi derivati (era, ponti, forma dal titolo, prominenza)
        **derived(n),
        # nuovi descrittori (mood/subgenres/bpm_source) inclusi solo se presenti
        **({"mood": n["mood"]} if n.get("mood") else {}),
        **({"subgenres": n["subgenres"]} if n.get("subgenres") else {}),
        **({"bpm_source": n["bpm_source"]} if n.get("bpm_source") else {}),
        # campi audio inclusi solo quando presenti (degradazione morbida)
        **n.get("audio", {}),
        # sorgente di ascolto YouTube (solo match confermati / override)
        **({"yt": yt_ids[n["id"]]} if n["id"] in yt_ids else {}),
    } for n in nodes]

    # Formato compatto: source/target = INDICI in nodes (non gli id da 22
    # char) e niente weight (il front-end lo ricalcola da c × linkWeights
    # all'idratazione). Dimezza il peso degli archi nel JSON.
    node_index = {n["id"]: i for i, n in enumerate(out_nodes)}
    out_links = [{"source": node_index[x], "target": node_index[y], "c": c}
                 for (x, y), c in comp.items()]

    # --- info per il sottotitolo (numero playlist, range, ultimo aggiornamento) ---
    # Le playlist "extra" (compilation fuori dalla sequenza New Release) usano
    # numeri fuori-banda (>= EXTRA_MIN): vanno contate a parte, NON nel range
    # #1–#N, così il sottotitolo resta pulito (es. "#1–#36 + 1 extra").
    EXTRA_MIN = 100
    pl_numbers = sorted({p for n in nodes for p in n["playlists"]})
    nrp = [p for p in pl_numbers if p < EXTRA_MIN]
    extras = [p for p in pl_numbers if p >= EXTRA_MIN]
    n_playlists = len(archive.get("playlists", [])) or len(pl_numbers)
    playlist_range = f"#{nrp[0]}–#{nrp[-1]}" if nrp else ""
    if extras:
        playlist_range += f" + {len(extras)} extra"

    return {
        "nodes": out_nodes,
        "links": out_links,
        "genres": genre_order,
        "meta": {
            # formato 3 = compatto (archi con indici, niente weight/url) e
            # c a 3 componenti, senza "stessa playlist" (il front-end idrata al
            # load; vedi hydrateGraph in src/graph/hydrate.js)
            "format": 3,
            "unique_tracks": len(out_nodes),
            "edges": len(out_links),
            "genres": len(genre_order),
            # info playlist + data ultimo aggiornamento per il sottotitolo del front-end
            "playlists": n_playlists,
            "playlist_range": playlist_range,
            "updated": latest_update(archive),
            # pesi default per categoria; il front-end li usa come valori iniziali
            # dei controlli "pesi del percorso" e per ricalcolare i legami al volo.
            "linkWeights": DEFAULT_LINK_WEIGHTS,
            # i tipi di legame nell'ordine di "c" (vedi LINK_COMPONENTS)
            "components": list(LINK_COMPONENTS),
            # brani riproducibili per sorgente di ascolto (il front-end offre
            # YouTube solo se > 0)
            "sources": {"youtube": sum(1 for n in out_nodes if "yt" in n)},
        },
    }


def main():
    ap = argparse.ArgumentParser()
    # se non specificato: auto-seleziona il primo archivio esistente, dal più
    # ricco al più povero (enriched → features → genres).
    ap.add_argument("--input", default=None)
    ap.add_argument("--output", default="public/graph.json")
    ap.add_argument("--sources", default=SOURCES, help="match per piattaforma (resolve_sources.py)")
    ap.add_argument("--overrides", default=OVERRIDES, help="correzioni manuali dei match")
    ap.add_argument("--aliases", default=ALIASES, help="alias d'artista -> nome canonico")
    args = ap.parse_args()

    inp = args.input
    if inp is None:
        # sorgente live prima; i fallback storici vivono in legacy/ (congelati)
        inp = next((c for c in ("data/spotify_archive_enriched.json",
                                "legacy/data/spotify_archive_features.json",
                                "legacy/data/spotify_archive_genres.json") if os.path.exists(c)),
                   "data/spotify_archive_enriched.json")

    with open(inp, encoding="utf-8") as f:
        archive = json.load(f)

    aliases = load_aliases(args.aliases)
    graph = build(archive, sources=load_sources(args.sources, args.overrides), aliases=aliases)

    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(graph, f, ensure_ascii=False, separators=(",", ":"))

    m = graph["meta"]
    print(f"OK  {m['unique_tracks']} nodi · {m['edges']} archi · {m['genres']} generi"
          f" · {m['sources']['youtube']} su YouTube · {len(aliases)} alias d'artista")
    print(f"    scritto in {args.output}")


if __name__ == "__main__":
    main()
