// Artist diversity in generated playlists: an artist with a heavy presence in
// the graph (many tracks, features, remixes) must not take over a playlist.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { hydrateGraph } from "../src/graph/hydrate.js";
import {
  buildPlaylist, buildFromSeed, artistTracker, artistPresence, creditsOf, hubDegree, ARTIST_DIVERSITY,
  pickRanked, SEED_SAMPLING,
} from "../src/playlist.js";

const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();

// Credits per artist in a playlist (any role: primary, featuring, remixer).
function creditCounts(res) {
  const c = new Map();
  for (const t of res.tracks)
    for (const a of new Set([t.artist, ...(t.artists || [])].map(norm)))
      c.set(a, (c.get(a) || 0) + 1);
  return c;
}
function primaryCounts(res) {
  const c = new Map();
  for (const t of res.tracks) c.set(t.artist, (c.get(t.artist) || 0) + 1);
  return c;
}

// Synthetic graph: "Hub" is primary on 4 tracks and remixer on 8 more, all in
// the same genre and linked by shared artist; 12 other artists have one
// track each, linked by genre only.
function hubGraph() {
  const nodes = [];
  const add = (id, artist, artists, degree, atc) =>
    nodes.push({ id, title: id, artist, artists, genre: "jazz", genres: ["jazz"],
      community: 0, degree, artist_track_count: atc, duration: "3:30" });
  for (let i = 0; i < 4; i++) add(`h${i}`, "Hub", ["Hub"], 40, 4);
  for (let i = 0; i < 8; i++) add(`r${i}`, `Remixed ${i}`, [`Remixed ${i}`, "Hub"], 30, 1);
  for (let i = 0; i < 12; i++) add(`o${i}`, `Other ${i}`, [`Other ${i}`], 10, 1);
  const links = [];
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++) {
      const a = new Set(creditsOf(nodes[i])), shared = creditsOf(nodes[j]).filter((x) => a.has(x)).length;
      links.push({ source: nodes[i].id, target: nodes[j].id, c: [shared, 1, 0] });
    }
  return { nodes, links, meta: {} };
}

test("creditsOf merges primary and credited artists, normalized and unique", () => {
  assert.deepEqual(creditsOf({ artist: "Björk", artists: ["Björk", "Arca", "arca "] }), ["bjork", "arca"]);
  assert.deepEqual(creditsOf({ artist: "Solo" }), ["solo"]);
});

test("artistTracker caps primary and any-role credits, penalty grows quadratically", () => {
  const t = artistTracker({ penalty: 2, maxPrimary: 2, maxCredits: 3 });
  const feat = (id) => ({ id, artist: `X${id}`, artists: [`X${id}`, "Hub"] });
  const prim = (id) => ({ id, artist: "Hub", artists: ["Hub"] });
  assert.equal(t.penalty(prim("a")), 0);
  t.note(prim("a"));
  assert.equal(t.penalty(feat("b")), 2);        // Hub seen once: 2·1²
  t.note(feat("b"));
  assert.equal(t.penalty(feat("c")), 8);        // Hub seen twice: 2·2²
  assert.equal(t.canAdd(prim("d")), true);      // primary 1 < 2, credits 2 < 3
  t.note(feat("c"));
  assert.equal(t.canAdd(feat("e")), false);     // Hub credited 3 times: cap
  assert.equal(t.canAdd(prim("f")), false);
});

test("the first repeat is cheaper the more the artist recurs in the graph", () => {
  const presence = new Map([["hub", 16], ["rare", 1]]);
  const t = artistTracker({ penalty: 2, maxPrimary: 2, maxCredits: 3 }, presence);
  const track = (id, ...artists) => ({ id, artist: artists[0], artists });
  t.note(track("a", "Hub"));
  t.note(track("b", "Rare"));
  assert.equal(t.penalty(track("c", "Hub")), 2 / 4);    // 2 / √16
  assert.equal(t.penalty(track("d", "Rare")), 2);       // 2 / √1
  t.note(track("e", "Hub"));
  assert.equal(t.penalty(track("f", "Hub")), 8);        // 2nd repeat: 2·2², full price
});

test("artistPresence counts credits in any role", () => {
  const g = hubGraph();
  const p = artistPresence(g);
  assert.equal(p.get("hub"), 12);        // 4 as primary + 8 as remixer
  assert.equal(p.get("other 0"), 1);
  assert.equal(artistPresence(g), p);    // cached per graph
});

test("hubDegree damps the centrality of prolific artists", () => {
  assert.equal(hubDegree({ degree: 40, artist_track_count: 4 }), 20);
  assert.equal(hubDegree({ degree: 10, artist_track_count: 1 }), 10);
  assert.equal(hubDegree({ degree: 10 }), 10);
});

test("a hub artist cannot dominate a seeded playlist (features count too)", () => {
  const g = hubGraph();
  for (let run = 0; run < 20; run++) {
    const res = buildFromSeed(g, g.nodes[0], 12);
    assert.equal(res.tracks.length, 12);
    assert.ok(creditCounts(res).get("hub") <= ARTIST_DIVERSITY.maxCredits);
    assert.ok(primaryCounts(res).get("Hub") <= ARTIST_DIVERSITY.maxPrimary);
  }
});

test("a recurring artist credited on the seed gets a second track, rarely more", () => {
  // seed = a remix credited to Hub (like a "Herbert's ... Remix")
  const g = hubGraph();
  const seed = g.nodes.find((n) => n.id === "r0");
  for (let run = 0; run < 20; run++) {
    const hub = creditCounts(buildFromSeed(g, seed, 12)).get("hub");
    assert.ok(hub >= 2 && hub <= ARTIST_DIVERSITY.maxCredits, `Hub appears ${hub} times`);
  }
});

test("genre playlists spread over artists instead of the most central one", () => {
  const g = hubGraph();
  const res = buildPlaylist(g, "jazz 12 tracks", undefined, 0);
  assert.equal(res.tracks.length, 12);
  // the penalty keeps Hub to a single appearance when others are available
  assert.equal(creditCounts(res).get("hub"), 1);
});

test("limits are configurable (old behaviour reachable with loose limits)", () => {
  const g = hubGraph();
  const loose = { penalty: 0, maxPrimary: 99, maxCredits: 99 };
  const res = buildFromSeed(g, g.nodes[0], 12, undefined, 0, undefined, loose);
  assert.ok(creditCounts(res).get("hub") > ARTIST_DIVERSITY.maxCredits);
});

test("on the real graph no artist exceeds the credit cap", () => {
  const g = hydrateGraph(JSON.parse(fs.readFileSync(new URL("../public/graph.json", import.meta.url), "utf8")));
  const prompts = ["like Louie Vega", "like Matthew Herbert", "like Nate Smith", "jazz", "soulful house", "surprise me"];
  for (const p of prompts) {
    const res = buildPlaylist(g, p);
    assert.ok(res.ok, p);
    const max = Math.max(...creditCounts(res).values());
    assert.ok(max <= ARTIST_DIVERSITY.maxCredits, `${p}: an artist appears ${max} times`);
  }
});

// --- Regenerate must not return (almost) the same playlist ------------------

const realGraph = () =>
  hydrateGraph(JSON.parse(fs.readFileSync(new URL("../public/graph.json", import.meta.url), "utf8")));
const jaccard = (a, b) => {
  const A = new Set(a), B = new Set(b);
  let x = 0; for (const v of A) if (B.has(v)) x++;
  return x / (A.size + B.size - x);
};

test("pickRanked: randomness 0 always takes the best, otherwise favours top ranks", () => {
  const cands = () => [[1, "c"], [5, "a"], [3, "b"]];
  assert.equal(pickRanked(cands(), 0), "a");
  assert.equal(pickRanked([], 0.4), null);
  // rand just above 0 -> rank 0; rand just below 1 -> the last rank kept
  assert.equal(pickRanked(cands(), 0.4, SEED_SAMPLING, () => 0.001), "a");
  assert.equal(pickRanked(cands(), 0.4, SEED_SAMPLING, () => 0.999), "c");
  // only the first topK are eligible
  const many = Array.from({ length: 30 }, (_, i) => [100 - i, i]);
  for (let k = 0; k < 200; k++) assert.ok(pickRanked(many.slice(), 1, { topK: 5, rankScale: 3 }) < 5);
  // with the default variety the best candidate wins roughly half the time
  let first = 0;
  for (let k = 0; k < 2000; k++) if (pickRanked(cands(), 0.4) === "a") first++;
  assert.ok(first > 900 && first < 1400, `best picked ${first}/2000`);
});

test("variety 0 gives the same seeded playlist every time", () => {
  const g = realGraph();
  const seed = g.nodes.find((n) => n.title.startsWith("I Hear a String Quartet"));
  const a = buildFromSeed(g, seed, 18, undefined, 0).ids;
  assert.deepEqual(buildFromSeed(g, seed, 18, undefined, 0).ids, a);
});

test("Regenerate gives a different playlist from the same seed", () => {
  // Before rank sampling these seeds returned 96–98% of the same tracks on
  // every regeneration. Measured after: ~14% (Herbert remix) and ~51% (Bonobo,
  // a seed with a small neighbourhood); thresholds leave room for chance.
  const g = realGraph();
  for (const [title, max] of [["I Hear a String Quartet", 0.35], ["Talk to Me", 0.75]]) {
    const seed = g.nodes.find((n) => n.title.startsWith(title));
    assert.ok(seed, title);
    let prev = buildFromSeed(g, seed, 18).ids, sum = 0;
    const R = 30;
    for (let i = 0; i < R; i++) {
      const ids = buildFromSeed(g, seed, 18).ids;
      sum += jaccard(prev, ids);
      prev = ids;
    }
    assert.ok(sum / R < max, `${title}: ${Math.round(100 * sum / R)}% of tracks in common between regenerations`);
  }
});

test("the Herbert seed still keeps a second Matthew Herbert track", () => {
  const g = realGraph();
  const seed = g.nodes.find((n) => n.title.startsWith("I Hear a String Quartet"));
  for (let i = 0; i < 20; i++) {
    const n = creditCounts(buildFromSeed(g, seed, 18)).get("matthew herbert");
    assert.ok(n >= 2 && n <= ARTIST_DIVERSITY.maxCredits, `Herbert ${n}`);
  }
});
