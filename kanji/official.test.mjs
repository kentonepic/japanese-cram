import assert from "node:assert/strict";
import test from "node:test";
import {
  clearOfficialCache, fetchOfficialCurriculum, importOfficialCurriculum, isCacheEntitled,
  loadOfficialCache, mnemonicText, normalizeSrsSystem, revalidateOfficialCache,
} from "./official.mjs";

const BASE = "https://api.wanikani.com/v2/";
const NOW = Date.parse("2026-01-01T00:00:00Z");
const TOKEN = "mock-private-test-token";

function response(data, status = 200, headers = {}) {
  return { ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => data };
}

function user(subscription = { active: false, type: "free", max_level_granted: 3, period_ends_at: null }, id = "account-one") {
  return { object: "user", data: { id, username: "test-learner", subscription, preferences: { default_voice_actor_id: 2 } } };
}

const meaning = (text, primary = true, accepted_answer = true) => ({ meaning: text, primary, accepted_answer });
const reading = (text, primary = true, accepted_answer = true, type = "onyomi") => ({ reading: text, primary, accepted_answer, type });

function subject(id, object, overrides = {}) {
  return { id, object, data: { level: 1, characters: "甲", lesson_position: id, hidden_at: null,
    meanings: [meaning("test answer")], auxiliary_meanings: [], meaning_mnemonic: "Remember <meaning>this</meaning>.",
    slug: `test-${id}`, document_url: `https://www.wanikani.com/kanji/test-${id}`,
    spaced_repetition_system_id: 1, ...overrides } };
}

const radical = subject(1, "radical", { characters: null, character_images: [{ url: "https://cdn.wanikani.com/mock.svg",
  content_type: "image/svg+xml", metadata: { inline_styles: true } }] });
const kanji = subject(2, "kanji", { meanings: [meaning("secondary", false, false), meaning("main")],
  auxiliary_meanings: [{ meaning: "also", type: "whitelist" }, { meaning: "wrong", type: "blacklist" }],
  component_subject_ids: [1], readings: [reading("こう"), reading("きのえ", false, false, "kunyomi")],
  reading_mnemonic: "<reading>Test cue</reading>", meaning_hint: "<radical>Shape</radical>",
  reading_hint: "<ja>テスト</ja>", visually_similar_subject_ids: [20] });
const vocab = subject(3, "vocabulary", { characters: "甲甲", component_subject_ids: [2], readings: [reading("こうこう")],
  context_sentences: [{ ja: "テストＡ", en: "Test A" }, { ja: "テストＢ", en: "Test B" }],
  pronunciation_audios: [
    { url: "https://cdn.wanikani.com/mock-other.ogg", content_type: "audio/ogg", metadata: { voice_actor_id: 1, pronunciation: "こうこう" } },
    { url: "https://files.wanikani.com/mock-actor.mp3", content_type: "audio/mpeg", metadata: { voice_actor_id: 2, pronunciation: "こうこう" } },
    { url: "https://evil.example/mock.mp3", content_type: "audio/mpeg", metadata: { voice_actor_id: 2 } },
  ], parts_of_speech: ["noun"] });
const kana = subject(4, "kana_vocabulary", { characters: "テスト", parts_of_speech: ["noun"] });
const premium = subject(5, "radical", { level: 4 });
const hidden = subject(6, "radical", { hidden_at: "2025-01-01T00:00:00Z" });

function srs(id = 1) {
  return { id, object: "spaced_repetition_system", data: { unlocking_stage_position: 0, starting_stage_position: 1,
    passing_stage_position: 5, burning_stage_position: 9,
    stages: Array.from({ length: 10 }, (_, position) => ({ position, interval: position === 0 || position === 9 ? null : position,
      interval_unit: position === 0 || position === 9 ? null : "hours" })) } };
}

function page(records, next_url = null, total_count = records.length) {
  return { object: "collection", data: records, pages: { next_url }, total_count };
}

function memory() {
  let stored;
  return { read: async () => structuredClone(stored), write: async (value) => { stored = structuredClone(value); },
    clear: async () => { stored = undefined; } };
}

function mockFetch(account = user(), entries = [radical, kanji, vocab, kana, premium, hidden]) {
  const requests = [];
  const fetchImpl = async (value, init) => {
    const url = new URL(value);
    requests.push({ url, init });
    if (url.href === "https://cdn.wanikani.com/mock.svg") {
      return new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { "Content-Type": "image/svg+xml" } });
    }
    if (url.pathname === "/v2/user") return response(account);
    if (url.pathname === "/v2/subjects") {
      if (!url.searchParams.has("page_after_id")) {
        return response(page(entries.slice(0, 3), `${BASE}subjects?hidden=false&page_after_id=3`, entries.length));
      }
      return response(page(entries.slice(3), null, entries.length));
    }
    if (url.pathname === "/v2/spaced_repetition_systems") return response(page([srs()]));
    throw new Error("unexpected mock endpoint");
  };
  return { requests, fetchImpl };
}

test("free import precisely maps permitted subject data and caches without the token", async () => {
  const storage = memory();
  const { requests, fetchImpl } = mockFetch();
  const progress = [];
  const cache = await importOfficialCurriculum(TOKEN, (event) => progress.push(event), { storage, fetchImpl, now: NOW });
  assert.equal(cache.account.maxLevel, 3);
  assert.equal(cache.expired, false);
  assert.equal(cache.subjects.length, 4);
  assert.equal(requests[0].url.pathname, "/v2/user");
  assert.equal(requests[1].url.searchParams.get("levels"), "1,2,3");
  assert.equal(requests[1].url.searchParams.get("hidden"), "false");
  assert.equal(requests.length, 5);
  for (const request of requests.slice(0, 4)) {
    assert.equal(request.init.headers.Authorization, `Bearer ${TOKEN}`);
    assert.equal(request.init.headers["Wanikani-Revision"], "20170710");
    assert.equal(request.init.credentials, "omit");
    assert.equal(request.init.redirect, "error");
    assert.equal(request.init.method, "GET");
  }
  assert.equal(requests[4].url.href, "https://cdn.wanikani.com/mock.svg");
  assert.equal(requests[4].init.headers, undefined);
  assert.equal(requests[4].init.credentials, "omit");
  const [r, k, v, kanaOnly] = cache.subjects;
  assert.equal(r.character, null);
  assert.equal(r.imageUrl, "https://cdn.wanikani.com/mock.svg");
  assert.match(r.imageDataUrl, /^data:image\/svg\+xml;base64,/);
  assert.deepEqual(k.allMeanings, ["main", "secondary"]);
  assert.deepEqual(k.acceptedMeanings, ["main", "also"]);
  assert.deepEqual(k.blockedMeanings, ["wrong"]);
  assert.deepEqual(k.acceptedReadings, ["こう"]);
  assert.deepEqual(k.otherReadings, ["きのえ"]);
  assert.equal(k.readingType, "on");
  assert.equal(k.meaningMnemonic, "Remember this.");
  assert.equal(k.readingMnemonic, "Test cue");
  assert.equal(k.meaningHint, "Shape");
  assert.equal(k.readingHint, "テスト");
  assert.deepEqual(k.prerequisites, ["wk-1"]);
  assert.deepEqual(k.similarIds, ["wk-20"]);
  assert.equal(k.srsIntervals[1], 3600000);
  assert.equal(k.srsBurningStage, 9);
  assert.equal(v.contextSentences.length, 2);
  assert.deepEqual(v.prerequisites, ["wk-2"]);
  assert.equal(v.pronunciationAudios.length, 2);
  assert.equal(v.audioUrl, "https://files.wanikani.com/mock-actor.mp3");
  assert.deepEqual(v.partsOfSpeech, ["noun"]);
  assert.deepEqual(kanaOnly.acceptedReadings, []);
  assert.equal(progress.at(-1).phase, "complete");
  assert.equal(JSON.stringify(await storage.read()).includes(TOKEN), false);
  assert.deepEqual(await loadOfficialCache({ storage, now: NOW }), cache);
  await clearOfficialCache({ storage });
  assert.equal(await loadOfficialCache({ storage, now: NOW }), null);
});

test("pagination is restricted to the original HTTPS API resource", async () => {
  for (const untrusted of ["https://evil.example/v2/subjects", "https://api.wanikani.com/v2/user", "http://api.wanikani.com/v2/subjects"]) {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      return url.endsWith("/user") ? response(user()) : response(page([radical], untrusted));
    };
    await assert.rejects(fetchOfficialCurriculum(TOKEN, undefined, { fetchImpl, now: NOW }), /untrusted pagination/);
    assert.equal(calls.length, 2);
  }
});

test("recurring entitlement expires locally, retaining only permitted free-level access", async () => {
  const end = NOW + 86400000;
  const account = user({ active: true, type: "recurring", max_level_granted: 60, period_ends_at: new Date(end).toISOString() });
  const storage = memory();
  const { fetchImpl, requests } = mockFetch(account);
  const cache = await importOfficialCurriculum(TOKEN, undefined, { storage, fetchImpl, now: NOW });
  assert.equal(cache.account.maxLevel, 60);
  assert.equal(cache.account.validUntil, end);
  assert.equal(cache.subjects.length, 5);
  assert.equal(requests[1].url.searchParams.get("levels").split(",").length, 60);
  assert.equal(isCacheEntitled(cache, end - 1), true);
  assert.equal(isCacheEntitled(cache, end), false);
  const expired = await loadOfficialCache({ storage, now: end });
  assert.equal(expired.expired, true);
  assert.equal(expired.effectiveMaxLevel, 3);
  assert.equal(expired.subjects.length, 4);
  assert.equal(expired.subjects.some((subject) => subject.level > 3), false);
});

test("lifetime access gets a fixed recheck window and unknown subscription fails closed", async () => {
  const lifetime = user({ active: true, type: "lifetime", max_level_granted: 60, period_ends_at: null });
  const cache = await fetchOfficialCurriculum(TOKEN, undefined, { ...mockFetch(lifetime), now: NOW });
  assert.equal(cache.account.validUntil, NOW + 30 * 86400000);
  assert.equal(isCacheEntitled(cache, cache.account.validUntil), false);
  const unknown = user({ active: true, type: "unknown", max_level_granted: 60, period_ends_at: null });
  const unknownCache = await fetchOfficialCurriculum(TOKEN, undefined, { ...mockFetch(unknown), now: NOW });
  assert.equal(unknownCache.account.maxLevel, 3);
  assert.equal(unknownCache.subjects.length, 4);
});

test("revalidation cannot switch account and purges premium subjects on downgrade", async () => {
  const storage = memory();
  const lifetime = user({ active: true, type: "lifetime", max_level_granted: 60, period_ends_at: null });
  await importOfficialCurriculum(TOKEN, undefined, { ...mockFetch(lifetime), storage, now: NOW });
  await assert.rejects(revalidateOfficialCache(TOKEN, undefined, { ...mockFetch(user(undefined, "other-account")), storage, now: NOW + 1 }), /different account/);
  const downgraded = await revalidateOfficialCache(TOKEN, undefined, { ...mockFetch(user()), storage, now: NOW + 1 });
  assert.equal(downgraded.account.maxLevel, 3);
  assert.equal(downgraded.subjects.length, 4);
  assert.equal((await storage.read()).subjects.some((subject) => subject.level > 3), false);
});

test("rate limits are retried with the server reset time", async () => {
  const mock = mockFetch();
  let first = true;
  const delays = [];
  const fetchImpl = (url, init) => {
    if (first) {
      first = false;
      return Promise.resolve(response({}, 429, { "RateLimit-Reset": String(NOW / 1000 + 3) }));
    }
    return mock.fetchImpl(url, init);
  };
  const cache = await fetchOfficialCurriculum(TOKEN, undefined, { fetchImpl, now: NOW, sleep: async (delay) => delays.push(delay) });
  assert.equal(cache.subjects.length, 4);
  assert.deepEqual(delays, [4000]);
});

test("invalid token and incomplete subject relationships reject import", async () => {
  await assert.rejects(fetchOfficialCurriculum(" ", undefined, { ...mockFetch(), now: NOW }), /personal WaniKani API token/);
  await assert.rejects(fetchOfficialCurriculum(TOKEN, undefined, { fetchImpl: async () => response({}, 401), now: NOW }), /rejected this token/);
  await assert.rejects(fetchOfficialCurriculum(TOKEN, undefined, { ...mockFetch(user(), [kanji]), now: NOW }), /prerequisite is missing/);
});

test("markup is plain text and SRS stages must be complete", () => {
  assert.equal(mnemonicText("<kanji>A</kanji> + <reading>B</reading>\n<ja>テスト</ja>"), "A + B\nテスト");
  const invalid = srs();
  invalid.data.stages.pop();
  assert.throws(() => normalizeSrsSystem(invalid), /incomplete SRS stages/);
});
