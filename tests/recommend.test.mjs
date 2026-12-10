// Unit tests for the recommender (launcher/lib/recommend.js): node --test tests/
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const window = { Home: {} };
vm.runInNewContext(readFileSync(new URL("../launcher/lib/recommend.js", import.meta.url), "utf8"), { window });
const R0 = window.Home.recommend;
// Arrays made inside the sandbox have its own Array prototype; copy them out for deepEqual.
const R = { ...R0, rank: (...a) => Array.from(R0.rank(...a)) };

const SCIFI = 878, COMEDY = 35, DRAMA = 18, ROMANCE = 10749;
const t = (key, genres, stars = 3.5, title = key) => ({ key, type: key.split(":")[0], id: Number(key.split(":")[1]), title, genres, stars });
const rated = (key, genres, score, title = key, ratedAt = 1) => ({ ...t(key, genres, 3, title), score, ratedAt });

test("genres you score highly rank above genres you score low", () => {
  const prof = R.profile([rated("movie:1", [SCIFI], 10), rated("movie:2", [ROMANCE], 2)], []);
  const order = R.rank([t("movie:10", [ROMANCE]), t("movie:11", [SCIFI]), t("movie:12", [DRAMA])], prof, {}).map((x) => x.key);
  assert.deepEqual(order, ["movie:11", "movie:12", "movie:10"]);
});

test("titles liked by people who liked your favourites rank first, with the reason", () => {
  const prof = R.profile([rated("movie:1", [DRAMA], 10, "Arrival")], []);
  const ranked = R.rank([t("movie:20", [COMEDY], 4.5), t("movie:21", [COMEDY], 3)], prof, { "movie:1": ["movie:21"] });
  assert.equal(ranked[0].key, "movie:21");
  assert.equal(ranked[0].reason, "Because you liked Arrival");
});

test("liked by several favourites beats liked by one", () => {
  const prof = R.profile([rated("movie:1", [DRAMA], 10), rated("movie:2", [DRAMA], 10)], []);
  const ranked = R.rank([t("movie:30", [DRAMA]), t("movie:31", [DRAMA])], prof,
    { "movie:1": ["movie:30", "movie:31"], "movie:2": ["movie:31"] });
  assert.equal(ranked[0].key, "movie:31");
});

test("anything you scored or opened is left out", () => {
  const prof = R.profile([rated("movie:1", [DRAMA], 8)], [t("tv:2", [DRAMA])]);
  const keys = R.rank([t("movie:1", [DRAMA]), t("tv:2", [DRAMA]), t("tv:3", [DRAMA])], prof, {}).map((x) => x.key);
  assert.deepEqual(keys, ["tv:3"]);
});

test("a 10/10 sci-fi film lifts sci-fi series (TMDB's TV genre ids)", () => {
  const prof = R.profile([rated("movie:1", [SCIFI], 10)], []);
  const ranked = R.rank([t("tv:40", [10765]), t("tv:41", [COMEDY])], prof, {});
  assert.equal(ranked[0].key, "tv:40");
});

test("only titles scored 7 or more seed 'more like this', strongest first, at most 8", () => {
  const ratings = Array.from({ length: 12 }, (_, i) => rated(`movie:${i + 1}`, [DRAMA], i % 2 ? 10 : 6, "", i));
  const prof = R.profile(ratings, []);
  assert.equal(prof.seeds.length, 6);
  const more = R.profile(Array.from({ length: 12 }, (_, i) => rated(`movie:${i + 1}`, [DRAMA], 8 + (i % 2) * 2, "", i)), []);
  assert.equal(more.seeds.length, R.MAX_SEEDS);
  assert.equal(more.seeds[0].weight, R.PULL[10]);
});

test("the fingerprint changes when you add or change a score", () => {
  const a = [rated("movie:1", [DRAMA], 8, "", 100)];
  const b = [rated("movie:1", [DRAMA], 4, "", 200)];
  assert.notEqual(R.signature(a, []), R.signature(b, []));
  assert.notEqual(R.signature(a, []), R.signature([...a, rated("movie:2", [DRAMA], 10, "", 50)], []));
});

test("with nothing scored, better rated titles come first", () => {
  const prof = R.profile([], []);
  const keys = R.rank([t("movie:1", [DRAMA], 2.5), t("movie:2", [DRAMA], 4.4)], prof, {}).map((x) => x.key);
  assert.deepEqual(keys, ["movie:2", "movie:1"]);
});

test("on the 1-10 scale, 7 and up seed 'more like this' and 5 and down push a genre away", () => {
  const prof = R.profile([rated("movie:1", [DRAMA], 7), rated("movie:2", [COMEDY], 6), rated("movie:3", [ROMANCE], 5)], []);
  assert.deepEqual(Array.from(prof.seeds, (s) => s.key), ["movie:1"]);
  assert.ok(prof.genres[ROMANCE] < 0 && prof.genres[COMEDY] > 0 && prof.genres[DRAMA] > prof.genres[COMEDY]);
});

test("half points pull halfway between their neighbours, and 7.5 seeds", () => {
  assert.equal(R.pull(7.5), (R.PULL[7] + R.PULL[8]) / 2);
  assert.equal(R.pull(8), R.PULL[8]);
  const prof = R.profile([rated("movie:1", [DRAMA], 7.5), rated("movie:2", [COMEDY], 6.5)], []);
  assert.deepEqual(Array.from(prof.seeds, (s) => s.key), ["movie:1"]);
  assert.ok(prof.genres[DRAMA] > prof.genres[COMEDY]);
});

