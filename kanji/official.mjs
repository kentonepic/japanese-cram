// Personal, read-only client for the official WaniKani API. Curriculum data
// belongs to the service, and is obtained by the learner with their own token.
// https://docs.api.wanikani.com/20170710/#respecting-subscription-restrictions

const API = "https://api.wanikani.com";
const REVISION = "20170710";
const FREE_LEVELS = 3;
const LAST_LEVEL = 60;
const RECHECK_LIFETIME = 30 * 24 * 60 * 60 * 1000;
const TYPES = new Set(["radical", "kanji", "vocabulary", "kana_vocabulary"]);
const UNITS = { milliseconds: 1, seconds: 1000, minutes: 60000,
  hours: 3600000, days: 86400000, weeks: 604800000 };
const DATABASE = "jp-cram-private-curriculum";
const STORE = "official";
const CACHE_KEY = "active";

const noop = () => {};
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const unique = (values) => [...new Set(values)];

function nowFrom(options) {
  return typeof options.now === "function" ? options.now() : options.now ?? Date.now();
}

function requireToken(token) {
  if (typeof token !== "string" || !token.trim()) {
    throw new Error("Enter your personal WaniKani API token to import the curriculum.");
  }
  return token.trim();
}

function validApiUrl(value, endpoint) {
  const url = new URL(value);
  if (url.origin !== API || url.protocol !== "https:" || url.username || url.password ||
      url.pathname !== `/v2/${endpoint}` || url.hash) {
    throw new Error("The API returned an untrusted pagination URL.");
  }
  return url.href;
}

function retryDelay(response, now) {
  const rawReset = response.headers?.get("RateLimit-Reset");
  const reset = rawReset ? Number(rawReset) * 1000 : NaN;
  if (Number.isFinite(reset) && reset > now) return Math.min(reset - now + 1000, 65000);
  const rawRetryAfter = response.headers?.get("Retry-After");
  const retryAfter = rawRetryAfter ? Number(rawRetryAfter) : NaN;
  if (Number.isFinite(retryAfter) && retryAfter >= 0) return Math.min(retryAfter * 1000, 65000);
  return 60000;
}

async function requestJson(url, endpoint, token, options) {
  const trusted = validApiUrl(url, endpoint);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  for (let attempt = 0; attempt < 3; attempt++) {
    let response;
    try {
      response = await fetchImpl(trusted, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}`, "Wanikani-Revision": REVISION },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        cache: "no-store",
        signal: options.signal,
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new Error("Could not reach the official API. Check your connection and browser network settings.");
    }
    if (response.status === 429 && attempt < 2) {
      await (options.sleep ?? sleep)(retryDelay(response, nowFrom(options)));
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error("WaniKani rejected this token. Check that it is a valid personal API token.");
    }
    if (!response.ok) {
      throw new Error(`WaniKani API request failed (HTTP ${response.status}).`);
    }
    return response.json();
  }
  throw new Error("WaniKani's rate limit has been reached. Try importing again later.");
}

async function collection(endpoint, query, token, progress, options) {
  const initial = new URL(`${API}/v2/${endpoint}`);
  for (const [key, value] of Object.entries(query)) initial.searchParams.set(key, value);
  let next = initial.href;
  const seen = new Set();
  const results = [];
  while (next) {
    const trusted = validApiUrl(next, endpoint);
    if (seen.has(trusted)) throw new Error("The WaniKani API returned a repeated page.");
    seen.add(trusted);
    const page = await requestJson(trusted, endpoint, token, options);
    if (!Array.isArray(page.data) || !page.pages ||
        (page.pages.next_url !== null && typeof page.pages.next_url !== "string")) {
      throw new Error(`The WaniKani API returned an invalid ${endpoint} collection.`);
    }
    results.push(...page.data);
    progress({ phase: endpoint === "subjects" ? "subjects" : "srs", loaded: results.length,
      total: Number.isSafeInteger(page.total_count) ? page.total_count : null });
    next = page.pages.next_url;
  }
  return results;
}

function normalizeAccount(resource, now) {
  const user = resource?.data;
  const subscription = user?.subscription;
  if (typeof user?.id !== "string" || !user.id || typeof user.username !== "string" ||
      !Number.isSafeInteger(subscription?.max_level_granted) ||
      subscription.max_level_granted < 1 || subscription.max_level_granted > LAST_LEVEL) {
    throw new Error("WaniKani did not provide a usable account or subscription entitlement.");
  }
  const periodEndsAt = subscription.period_ends_at ? Date.parse(subscription.period_ends_at) : null;
  const subscriptionType = subscription.type;
  let maxLevel = Math.min(subscription.max_level_granted, FREE_LEVELS);
  let validUntil = null;
  if (subscription.active === true && subscription.max_level_granted > FREE_LEVELS) {
    if (subscriptionType === "lifetime") {
      maxLevel = subscription.max_level_granted;
      validUntil = now + RECHECK_LIFETIME;
    } else if (subscriptionType === "recurring" && Number.isFinite(periodEndsAt) && periodEndsAt > now) {
      maxLevel = subscription.max_level_granted;
      validUntil = periodEndsAt;
    }
  }
  return {
    id: user.id,
    username: user.username,
    maxLevel,
    checkedAt: now,
    validUntil,
    subscriptionType,
    active: subscription.active === true,
    periodEndsAt: Number.isFinite(periodEndsAt) ? periodEndsAt : null,
    defaultVoiceActorId: user.preferences?.default_voice_actor_id ?? null,
  };
}

async function verifyAccount(token, progress, options) {
  progress({ phase: "account", loaded: 0, total: 1 });
  const resource = await requestJson(`${API}/v2/user`, "user", token, options);
  const account = normalizeAccount(resource, nowFrom(options));
  progress({ phase: "account", loaded: 1, total: 1 });
  return account;
}

function assetUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const official = url.hostname === "wanikani.com" || url.hostname.endsWith(".wanikani.com");
    return url.protocol === "https:" && official && !url.username && !url.password && !url.port
      ? url.href : null;
  } catch {
    return null;
  }
}

// The app renders all text using textContent. Remove official highlight tags
// without treating incoming strings as HTML or evaluating embedded markup.
export function mnemonicText(value) {
  if (typeof value !== "string") return "";
  return value.replace(/<\/?(?:radical|kanji|vocabulary|meaning|reading|ja)>/gi, "");
}

function subjectId(value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("The WaniKani API returned an invalid subject identifier.");
  }
  return `wk-${value}`;
}

function referenceIds(values) {
  if (!values) return [];
  if (!Array.isArray(values)) throw new Error("The API returned invalid subject relationships.");
  return unique(values.map(subjectId));
}

function primaryFirst(records) {
  return [...records].sort((a, b) => Number(b.primary === true) - Number(a.primary === true));
}

export function normalizeSrsSystem(resource) {
  const data = resource?.data;
  if (!Number.isSafeInteger(resource?.id) || !Array.isArray(data?.stages) ||
      !Number.isSafeInteger(data.burning_stage_position) || data.burning_stage_position < 1) {
    throw new Error("The WaniKani API returned an invalid spaced repetition system.");
  }
  const intervals = Array(data.burning_stage_position + 1).fill(undefined);
  for (const stage of data.stages) {
    if (!Number.isSafeInteger(stage.position) || stage.position < 0 || stage.position >= intervals.length ||
        intervals[stage.position] !== undefined) {
      throw new Error("The WaniKani API returned invalid SRS stage positions.");
    }
    if (stage.interval === null) intervals[stage.position] = null;
    else {
      const multiplier = UNITS[stage.interval_unit];
      if (!multiplier || !Number.isSafeInteger(stage.interval) || stage.interval < 0 ||
          !Number.isSafeInteger(stage.interval * multiplier)) throw new Error("Invalid SRS interval.");
      intervals[stage.position] = stage.interval * multiplier;
    }
  }
  if (intervals.some((item) => item === undefined) || intervals[0] !== null || intervals.at(-1) !== null) {
    throw new Error("The WaniKani API returned incomplete SRS stages.");
  }
  return { id: resource.id, intervals, unlockingStage: data.unlocking_stage_position,
    startingStage: data.starting_stage_position, passingStage: data.passing_stage_position,
    burningStage: data.burning_stage_position };
}

export function normalizeOfficialSubject(resource, srsSystems, account) {
  const data = resource?.data;
  const type = resource?.object;
  if (!data || !TYPES.has(type) || !Number.isSafeInteger(data.level) || data.level < 1 || data.level > LAST_LEVEL) {
    throw new Error("The WaniKani API returned an invalid subject.");
  }
  if (data.hidden_at != null || data.level > account.maxLevel) return null;
  const id = subjectId(resource.id);
  if (typeof data.characters !== "string" && (type !== "radical" || data.characters !== null)) {
    throw new Error(`The WaniKani API returned no character for ${id}.`);
  }
  if (!Array.isArray(data.meanings) || data.meanings.length === 0 ||
      data.meanings.some((m) => typeof m.meaning !== "string")) {
    throw new Error(`The WaniKani API returned no meanings for ${id}.`);
  }
  const meaningDetails = primaryFirst(data.meanings);
  const auxiliaryMeanings = Array.isArray(data.auxiliary_meanings) ? data.auxiliary_meanings : [];
  const allMeanings = unique(meaningDetails.map((m) => m.meaning));
  const acceptedMeanings = unique([
    ...meaningDetails.filter((m) => m.accepted_answer === true).map((m) => m.meaning),
    ...auxiliaryMeanings.filter((m) => m.type === "whitelist" && typeof m.meaning === "string").map((m) => m.meaning),
  ]);
  const blockedMeanings = unique(auxiliaryMeanings.filter((m) => m.type === "blacklist" && typeof m.meaning === "string").map((m) => m.meaning));
  const readingDetails = primaryFirst(Array.isArray(data.readings) ? data.readings : []);
  if (readingDetails.some((r) => typeof r.reading !== "string")) throw new Error(`Invalid readings for ${id}.`);
  const requiresReading = type === "kanji" || type === "vocabulary";
  const acceptedReadings = unique(requiresReading ? readingDetails.filter((r) => r.accepted_answer === true).map((r) => r.reading) : []);
  const otherReadings = unique(readingDetails.filter((r) => !acceptedReadings.includes(r.reading)).map((r) => r.reading));
  if (acceptedMeanings.length === 0 || (requiresReading && acceptedReadings.length === 0)) {
    throw new Error(`The WaniKani API returned no accepted answers for ${id}.`);
  }
  const primaryReading = readingDetails.find((r) => r.primary) ?? readingDetails[0];
  const readingType = ({ onyomi: "on", kunyomi: "kun", nanori: "nanori" })[primaryReading?.type] ?? null;
  const characterImages = (data.character_images ?? []).map((record) => ({
    url: assetUrl(record.url), contentType: record.content_type, metadata: record.metadata ?? {},
  })).filter((record) => record.url);
  const imageUrl = characterImages.find((record) => record.contentType === "image/svg+xml")?.url ?? characterImages[0]?.url ?? null;
  if (data.characters === null && !imageUrl) throw new Error(`Missing radical image for ${id}.`);
  const pronunciationAudios = (data.pronunciation_audios ?? []).map((record) => ({
    url: assetUrl(record.url), contentType: record.content_type, metadata: record.metadata ?? {},
  })).filter((record) => record.url);
  const preferredActor = pronunciationAudios.filter((record) => record.metadata.voice_actor_id === account.defaultVoiceActorId);
  const matchingReading = (preferredActor.length ? preferredActor : pronunciationAudios)
    .filter((record) => record.metadata.pronunciation === (primaryReading?.reading ?? data.characters));
  const audioChoices = matchingReading.length ? matchingReading : preferredActor.length ? preferredActor : pronunciationAudios;
  const audioUrl = audioChoices.find((record) => record.contentType === "audio/mpeg")?.url ?? audioChoices[0]?.url ?? null;
  const srs = srsSystems.get(data.spaced_repetition_system_id);
  if (!srs) throw new Error(`Missing official SRS schedule for ${id}.`);
  if (srs.unlockingStage !== 0 || srs.startingStage !== 1 || srs.passingStage !== 5 ||
      srs.burningStage !== 9 || srs.intervals.length !== 10) {
    throw new Error(`This client cannot use the official SRS milestones for ${id}.`);
  }
  const contextSentences = (data.context_sentences ?? []).filter((row) => typeof row.ja === "string" && typeof row.en === "string")
    .map((row) => ({ ja: row.ja, en: row.en }));
  return {
    id, sourceId: resource.id, type, level: data.level, character: data.characters,
    slug: data.slug, documentUrl: assetUrl(data.document_url),
    meanings: allMeanings, allMeanings, meaningDetails, auxiliaryMeanings, acceptedMeanings, blockedMeanings,
    readings: acceptedReadings, acceptedReadings, otherReadings, readingDetails, readingType,
    meaningMnemonic: mnemonicText(data.meaning_mnemonic), readingMnemonic: mnemonicText(data.reading_mnemonic),
    meaningHint: mnemonicText(data.meaning_hint), readingHint: mnemonicText(data.reading_hint),
    lessonPosition: data.lesson_position, lesson_position: data.lesson_position,
    prerequisites: referenceIds(data.component_subject_ids),
    amalgamationIds: referenceIds(data.amalgamation_subject_ids), similarIds: referenceIds(data.visually_similar_subject_ids),
    partsOfSpeech: Array.isArray(data.parts_of_speech) ? data.parts_of_speech : [],
    contextSentences, pronunciationAudios, audioUrl, characterImages, imageUrl,
    srsSystemId: srs.id, srsIntervals: srs.intervals,
    srsUnlockingStage: srs.unlockingStage, srsStartingStage: srs.startingStage,
    srsPassingStage: srs.passingStage, srsBurningStage: srs.burningStage,
  };
}

function verifySubjects(subjects) {
  const byId = new Map(subjects.map((subject) => [subject.id, subject]));
  if (subjects.length === 0 || byId.size !== subjects.length) {
    throw new Error("The WaniKani API returned an empty or duplicated subject collection.");
  }
  for (const subject of subjects) {
    for (const id of subject.prerequisites) {
      const prerequisite = byId.get(id);
      if (!prerequisite || prerequisite.level > subject.level) {
        throw new Error("The imported subject collection is incomplete. A prerequisite is missing.");
      }
    }
  }
}

async function cacheRadicalImages(subjects, progress, options) {
  const radicals = subjects.filter((subject) => subject.type === "radical" && subject.character === null && subject.imageUrl);
  const fetchImpl = options.assetFetchImpl ?? options.fetchImpl ?? globalThis.fetch;
  for (const [index, subject] of radicals.entries()) {
    try {
      // Asset retrieval does not use the API token, and only image-only
      // radical glyphs are downloaded. Pronunciation audio stays on its CDN.
      const response = await fetchImpl(subject.imageUrl, { method: "GET", credentials: "omit",
        referrerPolicy: "no-referrer", redirect: "error", signal: options.signal });
      const contentType = response.headers?.get("Content-Type")?.split(";")[0].trim().toLowerCase();
      if (!response.ok || contentType !== "image/svg+xml") continue;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length || bytes.length > 512000) continue;
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      subject.imageDataUrl = `data:image/svg+xml;base64,${btoa(binary)}`;
    } catch (error) {
      if (options.signal?.aborted) throw error;
      // The original official image URL still renders when online if the
      // CDN declines cross-origin access to its byte representation.
    } finally {
      progress({ phase: "images", loaded: index + 1, total: radicals.length });
    }
  }
}

async function fetchForAccount(account, token, progress, options) {
  const levels = Array.from({ length: account.maxLevel }, (_, i) => i + 1);
  const rawSubjects = await collection("subjects", { hidden: "false", levels: levels.join(",") }, token, progress, options);
  const usedSystemIds = new Set(rawSubjects.filter((resource) => resource.data?.hidden_at == null && resource.data?.level <= account.maxLevel)
    .map((resource) => resource.data.spaced_repetition_system_id));
  const systems = new Map((await collection("spaced_repetition_systems", {}, token, progress, options))
    .filter((resource) => usedSystemIds.has(resource.id))
    .map((resource) => normalizeSrsSystem(resource)).map((system) => [system.id, system]));
  const subjects = rawSubjects.map((resource) => normalizeOfficialSubject(resource, systems, account)).filter(Boolean)
    .sort((a, b) => a.level - b.level || a.lessonPosition - b.lessonPosition || a.sourceId - b.sourceId);
  verifySubjects(subjects);
  await cacheRadicalImages(subjects, progress, options);
  return { account, subjects };
}

export async function fetchOfficialCurriculum(token, onProgress = noop, options = {}) {
  const secret = requireToken(token);
  const account = await verifyAccount(secret, onProgress, options);
  return fetchForAccount(account, secret, onProgress, options);
}

function openDatabase(indexedDB) {
  return new Promise((resolve, reject) => {
    if (!indexedDB) return reject(new Error("This browser does not provide private IndexedDB storage."));
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open local curriculum storage."));
    request.onsuccess = () => resolve(request.result);
    request.onblocked = () => reject(new Error("Close old study tabs and try again."));
  });
}

async function dbOperation(options, mode, action) {
  const db = await openDatabase(options.indexedDB ?? globalThis.indexedDB);
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error("Curriculum storage was aborted."));
      transaction.onerror = () => reject(transaction.error ?? new Error("Curriculum storage failed."));
    });
  } finally {
    db.close();
  }
}

const readStored = (options) => options.storage ? options.storage.read() : dbOperation(options, "readonly", (store) => store.get(CACHE_KEY));
const writeStored = (value, options) => options.storage ? options.storage.write(value) : dbOperation(options, "readwrite", (store) => store.put(value, CACHE_KEY));
const removeStored = (options) => options.storage ? options.storage.clear() : dbOperation(options, "readwrite", (store) => store.clear());

export function isCacheEntitled(cache, now = Date.now()) {
  const account = cache?.account;
  if (!account || !Number.isSafeInteger(account.maxLevel) || account.maxLevel < 1 || account.maxLevel > LAST_LEVEL) return false;
  if (account.maxLevel <= FREE_LEVELS) return true;
  return account.active === true && ["recurring", "lifetime"].includes(account.subscriptionType) &&
    Number.isFinite(account.validUntil) && Number.isFinite(account.checkedAt) &&
    now >= account.checkedAt && now < account.validUntil;
}

function entitledView(cache, now) {
  if (!cache || !Array.isArray(cache.subjects) || !cache.account) return null;
  const entitled = isCacheEntitled(cache, now);
  const effectiveMaxLevel = entitled ? cache.account.maxLevel : Math.min(FREE_LEVELS, cache.account.maxLevel || FREE_LEVELS);
  return { account: { ...cache.account }, expired: !entitled, effectiveMaxLevel,
    subjects: cache.subjects.filter((subject) => subject.level <= effectiveMaxLevel) };
}

export async function loadOfficialCache(options = {}) {
  const stored = await readStored(options);
  return entitledView(stored, nowFrom(options));
}

export async function importOfficialCurriculum(token, onProgress = noop, options = {}) {
  const cache = await fetchOfficialCurriculum(token, onProgress, options);
  onProgress({ phase: "cache", loaded: 0, total: cache.subjects.length });
  await writeStored(cache, options);
  onProgress({ phase: "complete", loaded: cache.subjects.length, total: cache.subjects.length });
  return entitledView(cache, nowFrom(options));
}

export async function revalidateOfficialCache(token, onProgress = noop, options = {}) {
  const secret = requireToken(token);
  const stored = await readStored(options);
  if (!stored) throw new Error("There is no locally imported WaniKani curriculum to revalidate.");
  const account = await verifyAccount(secret, onProgress, options);
  if (account.id !== stored.account.id) throw new Error("This token belongs to a different account. Import its curriculum to switch accounts.");
  // If an entitlement has changed, refetch at the new cap. This also removes
  // previously cached premium content on downgrade.
  const updated = account.maxLevel !== stored.account.maxLevel
    ? await fetchForAccount(account, secret, onProgress, options)
    : { account, subjects: stored.subjects.filter((subject) => subject.level <= account.maxLevel) };
  await writeStored(updated, options);
  return entitledView(updated, nowFrom(options));
}

export async function clearOfficialCache(options = {}) {
  await removeStored(options);
}
