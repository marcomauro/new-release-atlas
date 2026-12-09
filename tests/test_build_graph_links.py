"""Test dei legami del grafo (scripts/build_graph.py).

I legami nascono da tre soli motivi: artista condiviso, genere primario e
genere secondario. Quelli di genere collegano ogni brano ai brani PIU' SIMILI
(distanza sui 5 parametri di mood), non a brani estratti a caso; l'essere
nella stessa playlist non crea legami.
"""
import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import build_graph  # noqa: E402


def occ(tid, artist, genres, mood, playlist=1, pos=1):
    e, v, d, a, i = mood
    return {
        "spotify_track_id": tid, "title": "T" + tid, "artists": [artist],
        "primary_artist": artist, "spotify_url": "u", "duration": "3:00",
        "duration_sec": 180, "genres": genres, "genre_primary": genres[0],
        "playlist_number": playlist, "position_in_playlist": pos,
        "mood_parameters": {"energy": e, "valence": v, "danceability": d,
                            "acousticness": a, "instrumentalness": i},
    }


def links_by_pair(graph):
    ids = [n["id"] for n in graph["nodes"]]
    return {tuple(sorted((ids[l["source"]], ids[l["target"]]))): l["c"] for l in graph["links"]}


def archive_of(tracks):
    return {"metadata": {}, "playlists": [], "tracks_flat": tracks}


CALM = (0.2, 0.3, 0.2, 0.9, 0.9)
LOUD = (0.9, 0.7, 0.9, 0.1, 0.3)


class LinkTest(unittest.TestCase):
    def test_same_playlist_creates_no_link(self):
        # stessa playlist, posizioni consecutive, artisti e generi diversi
        g = build_graph.build(archive_of([
            occ("A", "X", ["jazz"], CALM, pos=1),
            occ("B", "Y", ["classical"], LOUD, pos=2),
        ]))
        self.assertEqual(g["links"], [])

    def test_components_are_artist_primary_secondary(self):
        g = build_graph.build(archive_of([
            occ("A", "X", ["jazz"], CALM),
            occ("B", "X", ["jazz"], CALM),
        ]))
        self.assertEqual(links_by_pair(g), {("A", "B"): [1, 2, 0]})
        self.assertEqual(g["meta"]["linkWeights"], {"primary": 1.2, "artist": 3.0, "secondary": 0.6})
        self.assertEqual(g["meta"]["format"], 3)
        self.assertEqual(g["meta"]["components"], ["artist", "primary", "secondary"])

    def test_components_match_link_weights_and_c(self):
        # il contratto con i consumatori (New Release Radio): ogni tipo dichiarato
        # ha un peso, ogni arco ha esattamente un componente per tipo
        g = build_graph.build(archive_of([
            occ("A", "X", ["jazz", "soul"], CALM),
            occ("B", "X", ["jazz"], CALM),
            occ("C", "Y", ["soul"], LOUD),
        ]))
        comps = g["meta"]["components"]
        self.assertEqual(set(comps), set(g["meta"]["linkWeights"]))
        self.assertTrue(g["links"])
        for link in g["links"]:
            self.assertEqual(len(link["c"]), len(comps))

    def test_primary_genre_links_go_to_most_similar(self):
        # 12 brani jazz (> 10 -> k = 3): 4 calmi, 8 energici. Ogni brano calmo
        # deve collegarsi solo agli altri calmi, mai a quelli energici.
        tracks = [occ(f"c{i}", f"calm{i}", ["jazz"], (0.2 + i * 0.01, 0.3, 0.2, 0.9, 0.9)) for i in range(4)]
        tracks += [occ(f"l{i}", f"loud{i}", ["jazz"], (0.9 - i * 0.01, 0.7, 0.9, 0.1, 0.3)) for i in range(8)]
        pairs = links_by_pair(build_graph.build(archive_of(tracks)))
        for i in range(4):
            linked = {y if x == f"c{i}" else x for (x, y), c in pairs.items() if f"c{i}" in (x, y) and c[1]}
            self.assertEqual(linked, {f"c{j}" for j in range(4) if j != i})

    def test_secondary_genre_links_go_to_most_similar(self):
        # A (jazz, secondario classical) deve legarsi ai 2 classical calmi
        # come lui, non a quello energico.
        g = build_graph.build(archive_of([
            occ("A", "X", ["jazz", "classical"], CALM),
            occ("P", "P", ["classical"], CALM),
            occ("Q", "Q", ["classical"], (0.25, 0.3, 0.2, 0.85, 0.9)),
            occ("R", "R", ["classical"], LOUD),
        ]))
        sec = {p for p, c in links_by_pair(g).items() if c[2] and "A" in p}
        self.assertEqual(sec, {("A", "P"), ("A", "Q")})

    def test_build_is_deterministic(self):
        tracks = [occ(f"t{i}", f"a{i % 3}", ["jazz", "electronic"] if i % 2 else ["electronic"],
                      ((i * 7 % 10) / 10, 0.5, (i * 3 % 10) / 10, 0.4, 0.5), playlist=i % 4 + 1)
                  for i in range(30)]
        first = build_graph.build(archive_of(tracks))
        self.assertTrue(first["links"])
        self.assertEqual(json.dumps(first), json.dumps(build_graph.build(archive_of(tracks))))
        # l'ordine dei brani nell'archivio non cambia i legami
        self.assertEqual(links_by_pair(first), links_by_pair(build_graph.build(archive_of(tracks[::-1]))))

    def test_missing_mood_falls_back_to_centre(self):
        t = occ("A", "X", ["jazz"], CALM)
        del t["mood_parameters"]
        g = build_graph.build(archive_of([t, occ("B", "Y", ["jazz"], CALM)]))
        self.assertEqual(links_by_pair(g), {("A", "B"): [0, 2, 0]})


if __name__ == "__main__":
    unittest.main()
