"""
Test di scripts/update_bpm.py (stdlib unittest): i BPM "measured" di un
char.json entrano nell'archivio solo nei campi bpm/bpm_source, in ogni
occorrenza dell'id, senza mai sovrascrivere un BPM "verified".

Esecuzione:  python3 -m unittest discover -s tests -v
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UPDATE = os.path.join(REPO, "scripts", "update_bpm.py")


def occ(pl, tid, bpm, src):
    return {"playlist_number": pl, "spotify_track_id": tid, "title": tid,
            "primary_artist": "A", "genres": ["jazz"], "mood": ["warm"],
            "bpm": bpm, "bpm_source": src}


class UpdateBpmTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.archive = os.path.join(self.tmp.name, "archive.json")
        self.char = os.path.join(self.tmp.name, "char.json")
        data = {"metadata": {}, "playlists": [], "tracks_flat": [
            occ(1, "est", 90, "estimated"),
            occ(2, "est", 90, "estimated"),      # stesso brano in due playlist
            occ(1, "ver", 120, "verified"),
            occ(1, "nobpm", None, "estimated"),
            occ(1, "untouched", 100, "estimated"),
        ]}
        with open(self.archive, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        char = {
            "est": {"G": ["soul-funk"], "m": ["dark"], "bpm": 126, "src": "measured"},
            "ver": {"bpm": 60, "src": "measured"},
            "nobpm": {"bpm": 124, "src": "measured"},
            "untouched": {"bpm": 140, "src": "estimated"},
            "notinarchive": {"bpm": 100, "src": "measured"},
        }
        with open(self.char, "w", encoding="utf-8") as f:
            json.dump(char, f)

    def tearDown(self):
        self.tmp.cleanup()

    def run_update(self, *extra):
        return subprocess.run([sys.executable, UPDATE, "--char", self.char,
                               "--archive", self.archive, *extra],
                              capture_output=True, text=True, cwd=REPO)

    def tracks(self):
        with open(self.archive, encoding="utf-8") as f:
            return json.load(f)["tracks_flat"]

    def test_measured_wins_only_on_bpm_fields(self):
        r = self.run_update()
        self.assertEqual(r.returncode, 0, r.stderr)
        t = self.tracks()
        for i in (0, 1):  # ogni occorrenza dell'id
            self.assertEqual((t[i]["bpm"], t[i]["bpm_source"]), (126, "measured"))
            self.assertEqual((t[i]["genres"], t[i]["mood"]), (["jazz"], ["warm"]))
        self.assertEqual((t[2]["bpm"], t[2]["bpm_source"]), (120, "verified"))
        self.assertEqual((t[3]["bpm"], t[3]["bpm_source"]), (124, "measured"))
        self.assertEqual((t[4]["bpm"], t[4]["bpm_source"]), (100, "estimated"))
        self.assertIn("WARN", r.stdout)

    def test_idempotent_and_dry_run(self):
        with open(self.archive, encoding="utf-8") as f:
            before = f.read()
        self.assertEqual(self.run_update("--dry-run").returncode, 0)
        with open(self.archive, encoding="utf-8") as f:
            self.assertEqual(f.read(), before)
        self.run_update()
        with open(self.archive, encoding="utf-8") as f:
            once = f.read()
        r = self.run_update()
        self.assertIn("occorrenze aggiornate: 0", r.stdout)
        with open(self.archive, encoding="utf-8") as f:
            self.assertEqual(f.read(), once)

    def test_measured_without_bpm_is_an_error(self):
        with open(self.char, "w", encoding="utf-8") as f:
            json.dump({"est": {"src": "measured"}}, f)
        self.assertEqual(self.run_update().returncode, 1)


if __name__ == "__main__":
    unittest.main()
