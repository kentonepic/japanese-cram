// Pure study-state transitions. All timestamps are epoch milliseconds so that
// state can be saved and restored with JSON, without a specific storage layer.

const HOUR = 60 * 60 * 1000;

export const STAGE_NAMES = Object.freeze([
  "Available lesson",
  "Apprentice 1",
  "Apprentice 2",
  "Apprentice 3",
  "Apprentice 4",
  "Guru 1",
  "Guru 2",
  "Master",
  "Enlightened",
  "Burned",
]);

const GURU = 5;
const BURNED = 9;
const REGULAR_HOURS = [null, 4, 8, 23, 47, 167, 335, 719, 2879, null];
const ACCELERATED_HOURS = [null, 2, 4, 8, 23, 167, 335, 719, 2879, null];
const SUBJECT_TYPES = ["radical", "kanji", "vocabulary", "kana_vocabulary"];

function timestamp(value) {
  const time = value instanceof Date ? value.getTime() : value;
  if (!Number.isFinite(time)) {
    throw new TypeError("Expected a valid timestamp in milliseconds or a Date.");
  }
  return time;
}

function subjectId(value) {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    (typeof value === "number" && !Number.isFinite(value)) ||
    String(value).trim() === ""
  ) {
    throw new TypeError("Every subject must have a nonempty string or numeric ID.");
  }
  return String(value);
}

function positiveLevel(level) {
  if (!Number.isSafeInteger(level) || level < 1) {
    throw new RangeError("A subject's level must be a positive integer.");
  }
  return level;
}

function subjectIntervals(intervals) {
  if (
    !Array.isArray(intervals) || intervals.length !== BURNED + 1 ||
    intervals[0] !== null || intervals[BURNED] !== null ||
    Array.from(intervals.slice(1, BURNED)).some(interval => !Number.isSafeInteger(interval) || interval <= 0)
  ) {
    throw new TypeError("Subject SRS intervals must define stages 1–8 in milliseconds, with null stages 0 and 9.");
  }
  return [...intervals];
}

// The application may add its own fields, such as characters, accepted
// answers, audio URLs, and mnemonics. The scheduler uses the subject ID,
// type, level, prerequisites, and optional subject-specific intervals.
function normalizeSubjects(input) {
  if (!Array.isArray(input)) {
    throw new TypeError("Expected an array of subjects.");
  }

  const byId = new Map();
  const subjects = input.map((subject) => {
    if (!subject || !SUBJECT_TYPES.includes(subject.type)) {
      throw new TypeError("Unknown subject type.");
    }
    const id = subjectId(subject.id);
    if (byId.has(id)) {
      throw new Error(`Duplicate subject ID: ${id}`);
    }
    const prerequisites = subject.prerequisites ?? [];
    if (!Array.isArray(prerequisites)) {
      throw new TypeError(`Prerequisites must be an array: ${id}`);
    }
    const normalized = {
      ...subject,
      id,
      level: positiveLevel(subject.level),
      prerequisites: [...new Set(prerequisites.map(subjectId))],
      ...(subject.srsIntervals != null ? { srsIntervals: subjectIntervals(subject.srsIntervals) } : {}),
    };
    byId.set(id, normalized);
    return normalized;
  });

  const visiting = new Set();
  const visited = new Set();
  function verifyPrerequisites(subject) {
    if (visiting.has(subject.id)) {
      throw new Error(`Circular prerequisites involving ${subject.id}.`);
    }
    if (visited.has(subject.id)) return;

    visiting.add(subject.id);
    for (const prerequisiteId of subject.prerequisites) {
      const prerequisite = byId.get(prerequisiteId);
      if (!prerequisite || prerequisite.level > subject.level) {
        throw new Error(`Unavailable prerequisite ${prerequisiteId} for ${subject.id}.`);
      }
      verifyPrerequisites(prerequisite);
    }
    visiting.delete(subject.id);
    visited.add(subject.id);
  }

  subjects.forEach(verifyPrerequisites);
  return subjects;
}

function emptyAssignment() {
  return {
    stage: null,
    unlockedAt: null,
    startedAt: null,
    passedAt: null,
    burnedAt: null,
    dueAt: null,
    resurrectedAt: null,
    lastReviewAt: null,
    lastMistakeAt: null,
    reviewCount: 0,
    correctReviews: 0,
    meaningMistakes: 0,
    readingMistakes: 0,
  };
}

function unlockEligibleSubjects(state, now) {
  const assignments = { ...state.assignments };
  for (const subject of state.subjects) {
    const assignment = assignments[subject.id];
    if (
      assignment.stage === null &&
      subject.level <= state.level &&
      subject.prerequisites.every((id) => assignments[id].passedAt !== null)
    ) {
      assignments[subject.id] = { ...assignment, stage: 0, unlockedAt: now };
    }
  }
  return { ...state, assignments };
}

function getSubject(state, id) {
  const key = subjectId(id);
  const subject = state.subjects.find((entry) => entry.id === key);
  if (!subject) throw new Error(`Unknown subject: ${key}`);
  return subject;
}

function replaceAssignment(state, id, assignment) {
  return {
    ...state,
    assignments: { ...state.assignments, [id]: assignment },
  };
}

function createEmptyState(subjects) {
  const normalized = normalizeSubjects(subjects);
  return {
    version: 1,
    level: 1,
    subjects: normalized,
    assignments: Object.fromEntries(
      normalized.map((subject) => [subject.id, emptyAssignment()]),
    ),
  };
}

export function createStudyState(subjects, now = Date.now()) {
  return unlockEligibleSubjects(createEmptyState(subjects), timestamp(now));
}

// Persist study progress rather than duplicating the static curriculum or
// storing thousands of empty locked and unstarted assignments.
export function serializeProgress(state) {
  return {
    version: 1,
    level: state.level,
    assignments: Object.fromEntries(
      Object.entries(state.assignments)
        .filter(([, assignment]) => assignment.stage >= 1)
        .map(([id, assignment]) => [id, Object.fromEntries(Object.entries(assignment).filter(([name, value]) => value !== null && (!['reviewCount', 'correctReviews', 'meaningMistakes', 'readingMistakes'].includes(name) || value !== 0)))]),
    ),
  };
}

function savedTimestamp(value) {
  return Number.isFinite(value) ? value : null;
}

function savedCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function restoreAssignment(saved, subject, now) {
  if (!saved || !Number.isInteger(saved.stage) || saved.stage < 1 || saved.stage > BURNED) {
    return emptyAssignment();
  }

  const stage = saved.stage;
  const startedAt = savedTimestamp(saved.startedAt) ?? now;
  const lastReviewAt = savedTimestamp(saved.lastReviewAt);
  const activityAt = lastReviewAt ?? startedAt;
  const correctReviews = savedCount(saved.correctReviews);
  return {
    stage,
    unlockedAt: savedTimestamp(saved.unlockedAt) ?? startedAt,
    startedAt,
    passedAt: savedTimestamp(saved.passedAt) ?? (stage >= GURU ? activityAt : null),
    burnedAt: stage === BURNED ? savedTimestamp(saved.burnedAt) ?? activityAt : null,
    dueAt: stage === BURNED ? null : savedTimestamp(saved.dueAt) ?? scheduledReview(stage, subject, activityAt),
    resurrectedAt: savedTimestamp(saved.resurrectedAt),
    lastReviewAt,
    lastMistakeAt: savedTimestamp(saved.lastMistakeAt),
    reviewCount: Math.max(savedCount(saved.reviewCount), correctReviews),
    correctReviews,
    meaningMistakes: savedCount(saved.meaningMistakes),
    readingMistakes: savedCount(saved.readingMistakes),
  };
}

export function restoreProgress(subjects, saved, now = Date.now()) {
  const time = timestamp(now);
  const state = createEmptyState(subjects);
  if (saved === null || saved === undefined) return unlockEligibleSubjects(state, time);
  if (saved.version !== 1 || !saved.assignments || typeof saved.assignments !== "object" ||
      Array.isArray(saved.assignments)) {
    throw new TypeError("Unrecognized study progress format.");
  }

  const maximumLevel = state.subjects.reduce((maximum, subject) => Math.max(maximum, subject.level), 1);
  const savedLevel = Number.isSafeInteger(saved.level) ? saved.level : 1;
  state.level = Math.max(1, Math.min(maximumLevel, savedLevel));

  for (const subject of state.subjects) {
    if (Object.hasOwn(saved.assignments, subject.id)) {
      state.assignments[subject.id] = restoreAssignment(saved.assignments[subject.id], subject, time);
    }
  }
  while (state.level < maximumLevel && getLevelProgress(state).isPassed) state.level++;
  return unlockEligibleSubjects(state, time);
}

// Returns the interval after entering a stage in milliseconds. A locked,
// unstarted, or burned subject has no automatically scheduled review.
export function getStageInterval(stage, subjectOrLevel) {
  if (stage === null) return null;
  if (!Number.isInteger(stage) || stage < 0 || stage > BURNED) {
    throw new RangeError(`Invalid SRS stage: ${stage}`);
  }
  const subject = typeof subjectOrLevel === "object" && subjectOrLevel !== null ? subjectOrLevel : null;
  const level = subject ? subject.level : subjectOrLevel;
  if (subject?.srsIntervals != null) return subject.srsIntervals[stage];
  const hours = positiveLevel(level) <= 2 ? ACCELERATED_HOURS : REGULAR_HOURS;
  return hours[stage] === null ? null : hours[stage] * HOUR;
}

function scheduledReview(stage, subject, now) {
  const interval = getStageInterval(stage, subject);
  return interval === null ? null : Math.floor((now + interval) / HOUR) * HOUR;
}

// The caller must complete the lesson quiz before beginning its SRS schedule.
export function beginLesson(state, id, now = Date.now()) {
  const subject = getSubject(state, id);
  const assignment = state.assignments[subject.id];
  const startedAt = timestamp(now);
  if (assignment.stage !== 0 || startedAt < assignment.unlockedAt) {
    throw new Error("This lesson is not available to start.");
  }

  return replaceAssignment(state, subject.id, {
    ...assignment,
    stage: 1,
    startedAt,
    dueAt: scheduledReview(1, subject, startedAt),
  });
}

export function requiredPrompts(subject) {
  if (subject.type === "radical" || subject.type === "kana_vocabulary") {
    return ["meaning"];
  }
  if (subject.type === "kanji" || subject.type === "vocabulary") {
    return ["meaning", "reading"];
  }
  throw new TypeError("Unknown subject type.");
}

function countMistakes(subject, mistakes) {
  if (!mistakes || typeof mistakes !== "object") {
    throw new TypeError("Provide mistakes for every required review prompt.");
  }
  const prompts = requiredPrompts(subject);
  for (const prompt of prompts) {
    if (!Number.isSafeInteger(mistakes[prompt]) || mistakes[prompt] < 0) {
      throw new TypeError(`Missing or invalid mistake count for ${prompt}.`);
    }
  }
  if (!prompts.includes("reading") && mistakes.reading !== undefined && mistakes.reading !== 0) {
    throw new Error("This subject does not have a reading prompt.");
  }
  return {
    meaning: mistakes.meaning,
    reading: prompts.includes("reading") ? mistakes.reading : 0,
  };
}

export function getLevelProgress(state) {
  const kanji = state.subjects.filter(
    (subject) => subject.type === "kanji" && subject.level === state.level,
  );
  const totalKanji = kanji.length;
  const passedKanji = kanji.filter(
    (subject) => state.assignments[subject.id].passedAt !== null,
  ).length;
  const requiredKanji = Math.ceil(totalKanji * 0.9);
  const isFinalLevel = !state.subjects.some((subject) => subject.level > state.level);

  return {
    level: state.level,
    totalKanji,
    passedKanji,
    requiredKanji,
    remainingKanji: Math.max(0, requiredKanji - passedKanji),
    isPassed: totalKanji > 0 && passedKanji >= requiredKanji,
    isFinalLevel,
    fraction: totalKanji === 0 ? 0 : passedKanji / totalKanji,
  };
}

// Submit a single completed item review. Every required prompt must have
// eventually been answered correctly. Count incorrect attempts by prompt,
// including attempts before a correct retry; do not submit incomplete items.
export function submitReview(state, id, mistakes, now = Date.now()) {
  const subject = getSubject(state, id);
  const assignment = state.assignments[subject.id];
  const reviewedAt = timestamp(now);
  if (assignment.stage === null || assignment.stage < 1 || assignment.stage >= BURNED ||
      assignment.dueAt === null || reviewedAt < assignment.dueAt) {
    throw new Error("This item is not due for review.");
  }

  const errors = countMistakes(subject, mistakes);
  const totalMistakes = errors.meaning + errors.reading;
  const multiplier = assignment.stage >= GURU ? 2 : 1;
  const nextStage = totalMistakes === 0
    ? assignment.stage + 1
    : Math.max(1, assignment.stage - Math.ceil(totalMistakes / 2) * multiplier);
  const firstPass = assignment.passedAt === null && nextStage >= GURU;
  const nextAssignment = {
    ...assignment,
    stage: nextStage,
    passedAt: firstPass ? reviewedAt : assignment.passedAt,
    burnedAt: nextStage === BURNED ? reviewedAt : assignment.burnedAt,
    dueAt: scheduledReview(nextStage, subject, reviewedAt),
    lastReviewAt: reviewedAt,
    lastMistakeAt: totalMistakes > 0 ? reviewedAt : null,
    reviewCount: assignment.reviewCount + 1,
    correctReviews: assignment.correctReviews + (totalMistakes === 0 ? 1 : 0),
    meaningMistakes: assignment.meaningMistakes + errors.meaning,
    readingMistakes: assignment.readingMistakes + errors.reading,
  };
  let nextState = replaceAssignment(state, subject.id, nextAssignment);

  if (firstPass) {
    const progress = getLevelProgress(nextState);
    if (progress.isPassed && !progress.isFinalLevel) {
      nextState = { ...nextState, level: nextState.level + 1 };
    }
    nextState = unlockEligibleSubjects(nextState, reviewedAt);
  }
  return nextState;
}

export function getAvailableLessons(state) {
  return state.subjects.filter((subject) => state.assignments[subject.id].stage === 0);
}

export function getDueReviews(state, now = Date.now()) {
  const time = timestamp(now);
  return state.subjects.filter((subject) => {
    const { stage, dueAt } = state.assignments[subject.id];
    return stage >= 1 && stage < BURNED && dueAt !== null && dueAt <= time;
  }).sort((a, b) => state.assignments[a.id].dueAt - state.assignments[b.id].dueAt);
}

// Freeze the review clock during a break. Shift scheduled reviews by the
// actual elapsed time, then group them on hourly boundaries as usual.
export function shiftReviewSchedule(state, elapsedMs) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
    throw new RangeError("Elapsed pause time must be a nonnegative number of milliseconds.");
  }
  if (elapsedMs === 0) return state;

  const assignments = { ...state.assignments };
  for (const [id, assignment] of Object.entries(assignments)) {
    if (assignment.stage >= 1 && assignment.stage < BURNED && assignment.dueAt !== null) {
      assignments[id] = {
        ...assignment,
        dueAt: Math.floor((assignment.dueAt + elapsedMs) / HOUR) * HOUR,
      };
    }
  }
  return { ...state, assignments };
}

// Resurrect an item when the learner wants to practice it again. The original
// Guru milestone is preserved, and the item is immediately available to review.
export function reviveBurnedItem(state, id, now = Date.now()) {
  const subject = getSubject(state, id);
  const assignment = state.assignments[subject.id];
  const revivedAt = timestamp(now);
  if (assignment.stage !== BURNED || revivedAt < assignment.burnedAt) {
    throw new Error("Only a burned item can be revived.");
  }
  return replaceAssignment(state, subject.id, {
    ...assignment,
    stage: 1,
    burnedAt: null,
    resurrectedAt: revivedAt,
    dueAt: revivedAt,
  });
}
