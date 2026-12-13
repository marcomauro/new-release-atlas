"""Test del controllo alias d'artista (scripts/check_artist_aliases.py)."""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import check_artist_aliases as caa  # noqa: E402


def tracks(*credits):
    """{track id: traccia} da liste di artisti (il primo è il principale)."""
    return {f"t{i}": {"spotify_track_id": f"t{i}", "artists": list(a), "primary_artist": a[0]}
            for i, a in enumerate(credits)}


def index(by_id):
    out = {}
    for tid, t in by_id.items():
        for a in set(t["artists"]):
            out.setdefault(a, set()).add(tid)
    return out


class TestAliases(unittest.TestCase):
    def test_spelling_key_ignores_case_accents_punctuation_and_the(self):
        self.assertEqual(caa.spelling_key("Carlos Niño"), caa.spelling_key("carlos nino"))
        self.assertEqual(caa.spelling_key('Maurice "Mobetta" Brown'),
                         caa.spelling_key("Maurice Mobetta Brown"))
        self.assertEqual(caa.spelling_key("The Foo & Bar"), caa.spelling_key("Foo and Bar"))

    def test_levels_and_ensembles(self):
        by_id = tracks(
            ["Matthew Herbert", "Herbert"],        # insieme -> forte
            ["Shabaka", "Collab"], ["Shabaka Hutchings", "Collab"],  # collaboratore comune -> media
            ["Dave"], ["Dave Holland"],            # nessun legame -> debole
            ["Cliff Colnot"], ["Cliff Colnot Orchestra"],  # formazione
            ["Alva Noto"], ["alva noto"],          # grafia
        )
        same, contained, _ = caa.analyse(by_id, index(by_id))
        self.assertIn(["Alva Noto", "alva noto"], same)
        got = {(c["short"], c["long"]): c for c in contained}
        self.assertEqual(got[("Herbert", "Matthew Herbert")]["level"], "forte")
        self.assertEqual(got[("Shabaka", "Shabaka Hutchings")]["level"], "media")
        self.assertEqual(got[("Dave", "Dave Holland")]["level"], "debole")
        self.assertTrue(got[("Cliff Colnot", "Cliff Colnot Orchestra")]["ensemble"])
        self.assertFalse(got[("Herbert", "Matthew Herbert")]["ensemble"])

    def test_short_tokens_are_not_aliases(self):
        by_id = tracks(["DJ"], ["DJ Shadow"])
        _, contained, _ = caa.analyse(by_id, index(by_id))
        self.assertEqual(contained, [])

    def test_near_duplicates(self):
        by_id = tracks(["Floating Points"], ["Floating Pionts"])
        _, _, similar = caa.analyse(by_id, index(by_id))
        self.assertEqual([(a, b) for _, a, b in similar], [("Floating Pionts", "Floating Points")])


if __name__ == "__main__":
    unittest.main()
