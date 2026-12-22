import test from "node:test";
import assert from "node:assert/strict";
import {
  beginLesson,
  createStudyState,
  getAvailableLessons,
  getDueReviews,
  getLevelProgress,
  getStageInterval,
  requiredPrompts,
  restoreProgress,
  reviveBurnedItem,
  serializeProgress,
  shiftReviewSchedule,
  submitReview,
} from "./engine.mjs";

const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2026, 0, 1);
const ids = (subjects) => subjects.map((subject) => subject.id);
const correct = { meaning: 0, reading: 0 };

function advanceTo(state, id, stage) {
  while (state.assignments[id].stage < stage) {
    const now = state.assignments[id].dueAt;
    state = submitReview(state, id, correct, now);
  }
  return state;
}

test("standard and introductory intervals, exact due hour, and JSON state", () => {
  const standard = [4, 8, 23, 47, 167, 335, 719, 2879];
  const accelerated = [2, 4, 8, 23, 167, 335, 719, 2879];
  assert.deepEqual(standard.map((_, i) => getStageInterval(i + 1, 3) / HOUR), standard);
  assert.deepEqual(accelerated.map((_, i) => getStageInterval(i + 1, 2) / HOUR), accelerated);
  assert.equal(getStageInterval(0, 1), null);
  assert.equal(getStageInterval(9, 1), null);

  const initial = createStudyState([{ id: 1, type: "radical", level: 1 }], START);
  assert.deepEqual(ids(getAvailableLessons(initial)), ["1"]);
  const started = beginLesson(initial, 1, START + HOUR / 2);
  assert.equal(initial.assignments[1].stage, 0);
  assert.equal(started.assignments[1].dueAt, START + 2 * HOUR);
  assert.deepEqual(getDueReviews(started, START + 2 * HOUR - 1), []);
  const restored = JSON.parse(JSON.stringify(started));
  assert.deepEqual(ids(getDueReviews(restored, START + 2 * HOUR)), ["1"]);
  const reviewed = submitReview(restored, 1, { meaning: 0 }, START + 2 * HOUR);
  assert.equal(reviewed.assignments[1].stage, 2);
  assert.equal(reviewed.assignments[1].dueAt, START + 6 * HOUR);
});

test("subject-specific intervals override level defaults for starts, reviews, lapses and restoration", () => {
  const intervals = [null, 6, 12, 30, 50, 167, 335, 719, 2879, null]
    .map(hours => hours === null ? null : hours * HOUR);
  const subjects = [
    { id: "custom", type: "radical", level: 1, srsIntervals: intervals },
    { id: "default", type: "radical", level: 1 },
  ];
  let state = createStudyState(subjects, START);
  const custom = state.subjects[0];
  assert.equal(getStageInterval(1, custom), 6 * HOUR);
  assert.equal(getStageInterval(0, custom), null);
  assert.equal(getStageInterval(9, custom), null);
  assert.equal(getStageInterval(1, state.subjects[1]), 2 * HOUR);
  assert.notEqual(custom.srsIntervals, intervals);

  state = beginLesson(state, "custom", START + HOUR / 2);
  assert.equal(state.assignments.custom.dueAt, START + 6 * HOUR);
  state = submitReview(state, "custom", { meaning: 0 }, state.assignments.custom.dueAt);
  assert.equal(state.assignments.custom.dueAt, START + 18 * HOUR);
  state = submitReview(state, "custom", { meaning: 1 }, state.assignments.custom.dueAt);
  assert.equal(state.assignments.custom.stage, 1);
  assert.equal(state.assignments.custom.dueAt, START + 24 * HOUR);

  const saved = serializeProgress(state);
  delete saved.assignments.custom.dueAt;
  const restored = restoreProgress(subjects, saved, START + 20 * HOUR);
  assert.equal(restored.assignments.custom.dueAt, START + 24 * HOUR);
  assert.throws(() => createStudyState([{ ...subjects[0], srsIntervals: [null, HOUR] }], START), /SRS intervals/);
});

test("radicals unlock kanji; historical Guru unlocks vocabulary even after lapses", () => {
  let state = createStudyState([
    { id: "r", type: "radical", level: 1 },
    { id: "k1", type: "kanji", level: 1, prerequisites: ["r"] },
    { id: "k2", type: "kanji", level: 1, prerequisites: ["r"] },
    { id: "v", type: "vocabulary", level: 1, prerequisites: ["k1", "k2"] },
    { id: "next", type: "radical", level: 2 },
  ], START);
  assert.deepEqual(ids(getAvailableLessons(state)), ["r"]);
  state = beginLesson(state, "r", START);
  state = advanceTo(state, "r", 4);
  assert.deepEqual(getAvailableLessons(state), []);
  state = advanceTo(state, "r", 5);
  assert.deepEqual(ids(getAvailableLessons(state)), ["k1", "k2"]);
  state = beginLesson(state, "k1", state.assignments.k1.unlockedAt);
  state = advanceTo(state, "k1", 5);
  const firstPass = state.assignments.k1.passedAt;
  assert.equal(state.level, 1);
  assert.equal(state.assignments.v.stage, null);
  state = submitReview(state, "k1", { meaning: 0, reading: 1 }, state.assignments.k1.dueAt);
  assert.equal(state.assignments.k1.stage, 3);
  assert.equal(state.assignments.k1.passedAt, firstPass);
  state = beginLesson(state, "k2", state.assignments.k1.lastReviewAt);
  state = advanceTo(state, "k2", 5);
  assert.equal(state.level, 2);
  assert.deepEqual(ids(getAvailableLessons(state)), ["v", "next"]);
});

test("level advances at 90% of kanji, while unfinished earlier items remain available", () => {
  const subjects = Array.from({ length: 10 }, (_, index) => ({
    id: `k${index}`, type: "kanji", level: 1,
  }));
  subjects.push({ id: "v", type: "vocabulary", level: 1 });
  subjects.push({ id: "k10", type: "kanji", level: 2 });
  let state = createStudyState(subjects, START);
  assert.equal(getLevelProgress(state).requiredKanji, 9);
  for (let index = 0; index < 9; index += 1) {
    const id = `k${index}`;
    state = advanceTo(beginLesson(state, id, START), id, 5);
    assert.equal(state.level, index === 8 ? 2 : 1);
  }
  assert.equal(state.assignments.k9.stage, 0);
  assert.equal(state.assignments.v.stage, 0);
  assert.equal(state.assignments.k10.stage, 0);
  state = advanceTo(beginLesson(state, "k10", state.assignments.k10.unlockedAt), "k10", 5);
  assert.equal(state.level, 2);
  assert.equal(getLevelProgress(state).isFinalLevel, true);
  assert.equal(getLevelProgress(state).isPassed, true);
});

test("meaning and reading share one review outcome and mistake-sensitive penalty", () => {
  let state = createStudyState([{ id: "k", type: "kanji", level: 1 }], START);
  state = beginLesson(state, "k", START);
  assert.deepEqual(requiredPrompts(state.subjects[0]), ["meaning", "reading"]);
  assert.throws(() => submitReview(state, "k", { meaning: 0 }, state.assignments.k.dueAt));
  assert.throws(() => submitReview(state, "k", correct, START));
  state = advanceTo(state, "k", 4);
  state = submitReview(state, "k", { meaning: 1, reading: 1 }, state.assignments.k.dueAt);
  assert.equal(state.assignments.k.stage, 3);
  state = advanceTo(state, "k", 6);
  state = submitReview(state, "k", { meaning: 1, reading: 2 }, state.assignments.k.dueAt);
  assert.equal(state.assignments.k.stage, 2);
  assert.equal(state.assignments.k.meaningMistakes, 2);
  assert.equal(state.assignments.k.readingMistakes, 3);
  state = submitReview(state, "k", { meaning: 17, reading: 0 }, state.assignments.k.dueAt);
  assert.equal(state.assignments.k.stage, 1);
});

test("burned items leave the schedule and can be revived", () => {
  let state = createStudyState([{ id: "v", type: "kana_vocabulary", level: 1 }], START);
  state = beginLesson(state, "v", START);
  assert.deepEqual(requiredPrompts(state.subjects[0]), ["meaning"]);
  state = advanceTo(state, "v", 9);
  assert.equal(state.assignments.v.burnedAt, START + 4137 * HOUR);
  assert.equal(state.assignments.v.dueAt, null);
  assert.equal(getDueReviews(state, state.assignments.v.burnedAt + HOUR).length, 0);
  const passedAt = state.assignments.v.passedAt;
  const revivedAt = state.assignments.v.burnedAt + HOUR;
  state = reviveBurnedItem(state, "v", revivedAt);
  assert.equal(state.assignments.v.stage, 1);
  assert.equal(state.assignments.v.passedAt, passedAt);
  assert.equal(state.assignments.v.burnedAt, null);
  assert.deepEqual(ids(getDueReviews(state, revivedAt)), ["v"]);
});

test("malformed curricula and locked lesson starts are rejected", () => {
  const item = { id: "r", type: "radical", level: 1 };
  assert.throws(() => createStudyState([item, item], START), /Duplicate/);
  assert.throws(() => createStudyState([{ ...item, prerequisites: ["no"] }], START), /prerequisite/);
  assert.throws(() => createStudyState([{ ...item, prerequisites: ["r"] }], START), /Circular/);
  const state = createStudyState([item, { id: "k", type: "kanji", level: 1, prerequisites: ["r"] }], START);
  assert.throws(() => beginLesson(state, "k", START), /not available/);
});

test("compact progress restores study history and recomputes lessons with current curriculum", () => {
  const curriculum = [
    { id: "r", type: "radical", level: 1 },
    { id: "k", type: "kanji", level: 1, prerequisites: ["r"] },
    { id: "v", type: "vocabulary", level: 1, prerequisites: ["k"] },
    { id: "next", type: "radical", level: 2 },
  ];
  let state = createStudyState(curriculum, START);
  state = advanceTo(beginLesson(state, "r", START), "r", 5);
  state = advanceTo(beginLesson(state, "k", state.assignments.k.unlockedAt), "k", 5);
  state = submitReview(state, "k", { meaning: 1, reading: 0 }, state.assignments.k.dueAt);

  const progress = serializeProgress(state);
  assert.deepEqual(Object.keys(progress).sort(), ["assignments", "level", "version"]);
  assert.deepEqual(Object.keys(progress.assignments).sort(), ["k", "r"]);
  const saved = JSON.parse(JSON.stringify(progress));
  saved.level = 200;
  saved.assignments.obsolete = { ...saved.assignments.k };

  const newCurriculum = [...curriculum, { id: "new", type: "vocabulary", level: 2, prerequisites: ["k"] }];
  const restored = restoreProgress(newCurriculum, saved, state.assignments.k.lastReviewAt + HOUR);
  assert.equal(restored.level, 2);
  assert.equal(restored.assignments.obsolete, undefined);
  assert.deepEqual(restored.assignments.r, state.assignments.r);
  assert.deepEqual(restored.assignments.k, state.assignments.k);
  assert.deepEqual(ids(getAvailableLessons(restored)), ["v", "next", "new"]);
  assert.deepEqual(serializeProgress(restored), progress);
});

test("restoration supports no save, legacy full assignments, and missing optional fields", () => {
  const subjects = [
    { id: "k", type: "kanji", level: 1 },
    { id: "v", type: "vocabulary", level: 1, prerequisites: ["k"] },
  ];
  const initial = createStudyState(subjects, START);
  assert.deepEqual(restoreProgress(subjects, null, START), initial);
  assert.deepEqual(restoreProgress(subjects, initial, START), initial);
  const restored = restoreProgress(subjects, {
    version: 1,
    level: -5,
    assignments: { k: { stage: 5, startedAt: START } },
  }, START);
  assert.equal(restored.level, 1);
  assert.equal(restored.assignments.k.passedAt, START);
  assert.equal(restored.assignments.k.dueAt, START + 167 * HOUR);
  assert.equal(restored.assignments.k.reviewCount, 0);
  assert.deepEqual(ids(getAvailableLessons(restored)), ["v"]);
  assert.throws(() => restoreProgress(subjects, { version: 2, assignments: {} }, START));
});

test("expanding a previously passed entitlement cap advances to newly available levels", () => {
  const freeCurriculum = [
    { id: "k1", type: "kanji", level: 1 },
    { id: "k2", type: "kanji", level: 2 },
    { id: "k3", type: "kanji", level: 3 },
  ];
  let state = createStudyState(freeCurriculum, START);
  for (const id of ["k1", "k2", "k3"]) {
    state = advanceTo(beginLesson(state, id, state.assignments[id].unlockedAt), id, 5);
  }
  assert.equal(state.level, 3);
  assert.equal(getLevelProgress(state).isPassed, true);
  assert.equal(getLevelProgress(state).isFinalLevel, true);

  const paidCurriculum = [...freeCurriculum, { id: "k4", type: "kanji", level: 4 }];
  const restored = restoreProgress(paidCurriculum, serializeProgress(state), state.assignments.k3.passedAt);
  assert.equal(restored.level, 4);
  assert.deepEqual(ids(getAvailableLessons(restored)), ["k4"]);
  assert.equal(restored.assignments.k3.passedAt, state.assignments.k3.passedAt);
});

test("vacation shifts only active review due times, preserving history and burned items", () => {
  let state = createStudyState([
    { id: "a", type: "radical", level: 1 },
    { id: "b", type: "radical", level: 1 },
    { id: "c", type: "radical", level: 1 },
    { id: "d", type: "kanji", level: 2 },
  ], START);
  state = advanceTo(beginLesson(state, "a", START), "a", 9);
  state = beginLesson(state, "b", START);
  state = advanceTo(state, "b", 2);
  const suspended = shiftReviewSchedule(state, 5.5 * HOUR);
  assert.equal(suspended.assignments.b.dueAt, state.assignments.b.dueAt + 5 * HOUR);
  assert.deepEqual(suspended.assignments.b, { ...state.assignments.b, dueAt: suspended.assignments.b.dueAt });
  for (const id of ["a", "c", "d"]) {
    assert.deepEqual(suspended.assignments[id], state.assignments[id]);
  }
  assert.equal(shiftReviewSchedule(state, 0), state);
  assert.throws(() => shiftReviewSchedule(state, -1));
});

