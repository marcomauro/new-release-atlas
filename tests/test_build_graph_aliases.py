"""Test degli alias d'artista nel grafo (scripts/build_graph.py).

data/artist_aliases.json unifica i nomi alternativi dello stesso artista
("Herbert" -> "Matthew Herbert"): nel grafo i brani tornano collegati da
"artista condiviso", senza toccare l'archivio.
"""
import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
sys.path.insert(0, os.path.join(ROOT, "tests"))

import build_graph  # noqa: E402
from test_build_graph_links import occ, archive_of, links_by_pair, CALM, LOUD  # noqa: E402


class AliasTest(unittest.TestCase):
    def test_apply_aliases_maps_and_dedupes_in_order(self):
        al = {"Herbert": "Matthew Herbert"}
        self.assertEqual(build_graph.apply_aliases(["Matthew Herbert", "Herbert", "Momoko Gill"], al),
                         ["Matthew Herbert", "Momoko Gill"])
        self.assertEqual(build_graph.apply_aliases(["Herbert", "X"], al), ["Matthew Herbert", "X"])
        self.assertEqual(build_graph.apply_aliases(["X"], {}), ["X"])

    def test_alias_links_tracks_and_rewrites_primary(self):
        # generi e mood diversi: l'unico legame possibile è l'artista
        tracks = [occ("A", "Shabaka", ["jazz"], CALM), occ("B", "Shabaka Hutchings", ["classical"], LOUD)]
        self.assertEqual(build_graph.build(archive_of(tracks))["links"], [])
        g = build_graph.build(archive_of(tracks), aliases={"Shabaka": "Shabaka Hutchings"})
        self.assertEqual(links_by_pair(g), {("A", "B"): [1, 0, 0]})
        by_id = {n["id"]: n for n in g["nodes"]}
        self.assertEqual(by_id["A"]["artist"], "Shabaka Hutchings")
        self.assertEqual(by_id["A"]["artists"], ["Shabaka Hutchings"])
        self.assertEqual(by_id["A"]["artist_track_count"], 2)

    def test_load_aliases_rejects_chains_and_self(self):
        def load(d):
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
                json.dump({"aliases": d}, f)
            try:
                return build_graph.load_aliases(f.name)
            finally:
                os.unlink(f.name)
        self.assertEqual(load({"a": "b"}), {"a": "b"})
        with self.assertRaises(ValueError):
            load({"a": "b", "b": "c"})
        with self.assertRaises(ValueError):
            load({"a": "a"})
        self.assertEqual(build_graph.load_aliases("/nonexistent.json"), {})

    def test_repo_alias_file_is_valid_and_names_exist(self):
        # ogni alias e ogni canonico devono esistere nell'archivio (niente refusi)
        aliases = build_graph.load_aliases(os.path.join(ROOT, "data", "artist_aliases.json"))
        self.assertTrue(aliases)
        with open(os.path.join(ROOT, "data", "spotify_archive_enriched.json"), encoding="utf-8") as f:
            names = {a for t in json.load(f)["tracks_flat"] for a in t["artists"]}
        for alt, canon in aliases.items():
            self.assertIn(alt, names)
            self.assertIn(canon, names)


if __name__ == "__main__":
    unittest.main()
