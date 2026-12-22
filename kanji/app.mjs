import {
  STAGE_NAMES, createStudyState, restoreProgress, serializeProgress, beginLesson,
  submitReview, getAvailableLessons, getDueReviews, getLevelProgress,
  reviveBurnedItem, requiredPrompts, shiftReviewSchedule,
} from './engine.mjs';
import { importOfficialCurriculum, loadOfficialCache, clearOfficialCache, isCacheEntitled } from './official.mjs';

const STORAGE = 'japanese-cram:kanji-study:v1';
const COURSE_MODE = `${STORAGE}:course`;
const HOUR = 3600000;
const DAY = HOUR * 24;
const TYPES = {
  radical: 'Radical', kanji: 'Kanji', vocabulary: 'Vocabulary', kana_vocabulary: 'Kana vocabulary',
};
const GROUPS = [
  ['Apprentice', 1, 4], ['Guru', 5, 6], ['Master', 7, 7], ['Enlightened', 8, 8], ['Burned', 9, 9],
];
const DEFAULT_SETTINGS = { dailyLimit: 15, batchSize: 5, order: 'shuffle', interleave: true, vacationAt: null };
const DATA_FILES = Array.from({ length: 12 }, (_, i) => `data-${String(i + 1).padStart(2, '0')}.json`);
let curriculumPromise;

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const number = n => Number(n).toLocaleString();
const percent = n => `${Math.round(n * 100)}%`;
const shuffle = list => {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

async function curriculum() {
  if (!curriculumPromise) {
    curriculumPromise = Promise.all(DATA_FILES.map(async name => {
      const response = await fetch(new URL(name, import.meta.url));
      if (!response.ok) throw new Error(`Could not load curriculum (${response.status}).`);
      return response.json();
    })).then(parts => parts.flat()).catch(error => { curriculumPromise = null; throw error; });
  }
  return curriculumPromise;
}

function readStorage(storage, key, fallback) {
  try { return JSON.parse(storage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

function courseMode() {
  try { return localStorage.getItem(COURSE_MODE) === 'independent' ? 'independent' : 'official'; }
  catch { return 'official'; }
}

function rememberCourse(mode) {
  try { localStorage.setItem(COURSE_MODE, mode); } catch {}
}

function preparePanel(host) {
  const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('style.css', import.meta.url);
  const element = document.createElement('div');
  element.className = 'kanji-app';
  root.replaceChildren(stylesheet, element);
  return { root, element };
}

function subjectGlyph(item) {
  if (item.character) return escape(item.character);
  const localImage = typeof item.imageDataUrl === 'string' && item.imageDataUrl.startsWith('data:image/svg+xml;base64,') ? item.imageDataUrl : null;
  const image = localImage || item.imageUrl;
  return image ? `<img class="official-glyph" src="${escape(image)}" alt="" aria-label="Radical character">` : '<span aria-label="Character unavailable">?</span>';
}

async function renderOfficialImport(host, message = '', cached = null) {
  if (!host.isConnected) return;
  const { element } = preparePanel(host);
  element.innerHTML = `<header class="k-header"><div><span class="eyebrow">Japanese Cram</span><h1>Kanji <span lang="ja">漢字</span></h1></div></header><section class="k-card official-card"><span class="official-badge">Official course import</span><h2>Download the WaniKani curriculum</h2><p>Import the exact lessons, vocabulary, radical names, readings, mnemonics, hints and context from your WaniKani account. The downloaded course is saved in this browser for offline study.</p><p class="k-muted">A paid or lifetime account grants all 60 levels. A free account grants levels 1–3. Enter a personal read-only token from <a href="https://www.wanikani.com/settings/personal_access_tokens" target="_blank" rel="noopener noreferrer">WaniKani API settings</a>. Your token is used for the import and is never stored.</p><p class="official-status" role="status" aria-live="polite">${escape(message)}</p><form class="official-form"><label>Personal API token<input name="token" type="password" placeholder="Paste your API token" autocomplete="off" autocapitalize="off" spellcheck="false" required></label><button type="submit" class="k-button primary">Download official course</button></form><div class="k-actions">${cached && isCacheEntitled(cached) && cached.subjects.length ? '<button type="button" class="k-button secondary" data-return="cached">Open downloaded course</button>' : ''}<button type="button" class="k-button plain" data-return="independent">Use independent course</button></div><p class="k-muted">This is an unofficial WaniKani integration for Japanese Cram. Your progress is saved separately on this device. Subscription access is rechecked periodically.</p></section>`;
  const form = element.querySelector('form');
  const status = element.querySelector('.official-status');
  let importing = false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (importing) return;
    const token = new FormData(form).get('token')?.toString().trim();
    if (!token) { status.textContent = 'Enter your personal API token.'; return; }
    form.reset();
    importing = true;
    form.querySelector('button').disabled = true;
    status.textContent = 'Verifying account access…';
    try {
      const course = await importOfficialCurriculum(token, ({ phase, loaded, total }) => {
        status.textContent = phase === 'subjects' ? `Downloading official items · ${number(loaded || 0)}${total ? ` of ${number(total)}` : ''}` : phase === 'cache' ? 'Saving the course privately on this device…' : 'Preparing the official curriculum…';
      });
      if (!host.isConnected) return;
      if (!isCacheEntitled(course) || !course.subjects.length) throw new Error('The account access check expired during the download. Please try again.');
      rememberCourse('official');
      new KanjiApp(host, course.subjects, course);
    } catch (error) {
      status.textContent = error.message || 'The course could not be downloaded. Please try again.';
      form.querySelector('button').disabled = false;
      importing = false;
    }
  });
  element.addEventListener('click', async event => {
    const mode = event.target.closest('[data-return]')?.dataset.return;
    if (!mode || importing) return;
    if (mode === 'cached' && cached && isCacheEntitled(cached)) {
      rememberCourse('official');
      new KanjiApp(host, cached.subjects, cached);
    } else if (mode === 'independent') {
      rememberCourse('independent');
      const subjects = await curriculum();
      if (host.isConnected) new KanjiApp(host, subjects);
    }
  });
}

function validSettings(value) {
  const input = value && typeof value === 'object' ? value : {};
  const bounded = (number, low, high, fallback) => Number.isInteger(number) && number >= low && number <= high ? number : fallback;
  return {
    dailyLimit: bounded(input.dailyLimit, 0, 100, DEFAULT_SETTINGS.dailyLimit),
    batchSize: bounded(input.batchSize, 3, 10, DEFAULT_SETTINGS.batchSize),
    order: ['shuffle', 'apprentice', 'stage', 'level'].includes(input.order) ? input.order : DEFAULT_SETTINGS.order,
    interleave: typeof input.interleave === 'boolean' ? input.interleave : DEFAULT_SETTINGS.interleave,
    vacationAt: Number.isFinite(input.vacationAt) && input.vacationAt > 0 && input.vacationAt <= Date.now() ? input.vacationAt : null,
  };
}

function validNotes(notes, byId) {
  return Object.fromEntries(Object.entries(notes && typeof notes === 'object' ? notes : {}).filter(([id, note]) => byId.has(id) && note && typeof note === 'object').map(([id, note]) => [id, {
    synonyms: Array.isArray(note.synonyms) ? note.synonyms.filter(value => typeof value === 'string') : [],
    text: typeof note.text === 'string' ? note.text : '',
  }]));
}

function startOfDay(now = Date.now()) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dayLabel(time) {
  return new Date(time).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function clockLabel(time) {
  return new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function relativeTime(time, now = Date.now()) {
  const minutes = Math.ceil((time - now) / 60000);
  if (minutes <= 0) return 'Due now';
  if (minutes < 60) return `In ${minutes} min`;
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return `In ${hours} hr`;
  return `In ${Math.ceil(hours / 24)} days`;
}

const KANA = Object.fromEntries(`a あ i い u う e え o お ka か ki き ku く ke け ko こ ga が gi ぎ gu ぐ ge げ go ご sa さ shi し si し su す se せ so そ za ざ ji じ zi じ zu ず ze ぜ zo ぞ ta た chi ち ti ち tsu つ tu つ te て to と da だ di ぢ du づ de で do ど na な ni に nu ぬ ne ね no の ha は hi ひ fu ふ hu ふ he へ ho ほ ba ば bi び bu ぶ be べ bo ぼ pa ぱ pi ぴ pu ぷ pe ぺ po ぽ ma ま mi み mu む me め mo も ya や yu ゆ yo よ ra ら ri り ru る re れ ro ろ wa わ wo を kya きゃ kyu きゅ kyo きょ gya ぎゃ gyu ぎゅ gyo ぎょ sha しゃ shu しゅ sho しょ sya しゃ syu しゅ syo しょ ja じゃ ju じゅ jo じょ jya じゃ jyu じゅ jyo じょ cha ちゃ chu ちゅ cho ちょ tya ちゃ tyu ちゅ tyo ちょ nya にゃ nyu にゅ nyo にょ hya ひゃ hyu ひゅ hyo ひょ bya びゃ byu びゅ byo びょ pya ぴゃ pyu ぴゅ pyo ぴょ mya みゃ myu みゅ myo みょ rya りゃ ryu りゅ ryo りょ fa ふぁ fi ふぃ fe ふぇ fo ふぉ wi うぃ we うぇ she しぇ che ちぇ je じぇ ti ち xa ぁ xi ぃ xu ぅ xe ぇ xo ぉ xya ゃ xyu ゅ xyo ょ xtu っ xtsu っ`.split(' ').reduce((pairs, item, index, words) => {
  if (index % 2 === 0) pairs.push([item, words[index + 1]]);
  return pairs;
}, []));
Object.assign(KANA, { thi:'てぃ', dhi:'でぃ', thu:'てゅ', dhu:'でゅ', va:'ゔぁ', vi:'ゔぃ', vu:'ゔ', ve:'ゔぇ', vo:'ゔぉ', tso:'つぉ', tsa:'つぁ', tse:'つぇ', tsi:'つぃ' });

function readingText(value) {
  const raw = String(value).normalize('NFKC').toLowerCase().trim().replace(/\s/g, '').replace(/[āīūēō]/g, vowel => ({ ā:'aa', ī:'ii', ū:'uu', ē:'ei', ō:'ou' }[vowel]));
  let result = '';
  for (let i = 0; i < raw.length;) {
    const char = raw[i];
    const code = raw.charCodeAt(i);
    if (code >= 0x30a1 && code <= 0x30f6) { result += String.fromCharCode(code - 0x60); i++; continue; }
    if (!/[a-z]/.test(char)) { result += char === '-' ? 'ー' : char; i++; continue; }
    if ((char === raw[i + 1] && /[bcdfghjklmpqrstvwxyz]/.test(char)) || (char === 't' && raw.slice(i + 1, i + 3) === 'ch')) { result += 'っ'; i++; continue; }
    if (char === 'n' && (raw[i + 1] === "'" || raw[i + 1] === 'n' || !raw[i + 1] || !/[aiueoy]/.test(raw[i + 1]))) {
      result += 'ん';
      i += raw[i + 1] === "'" || (raw[i + 1] === 'n' && !/[aiueoy]/.test(raw[i + 2] || '')) ? 2 : 1;
      continue;
    }
    const match = [4, 3, 2, 1].find(length => KANA[raw.slice(i, i + length)]);
    if (match) { result += KANA[raw.slice(i, i + match)]; i += match; }
    else { result += char; i++; }
  }
  return result;
}

function cleanMeaning(value) {
  const raw = String(value).normalize('NFKC').toLowerCase().trim();
  return raw.replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || raw;
}

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < b.length; j++) row.push(Math.min(row[j] + 1, prev[j + 1] + 1, prev[j] + (a[i] === b[j] ? 0 : 1)));
    prev = row;
  }
  return prev[b.length];
}

export function evaluateAnswer(subject, prompt, value, synonyms = []) {
  const raw = String(value).trim();
  if (!raw) return { result: 'retry', message: 'Enter an answer first.' };
  if (prompt === 'reading') {
    const answer = readingText(raw);
    if ((subject.acceptedReadings || subject.readings).some(reading => readingText(reading) === answer)) return { result: 'correct' };
    if (subject.type === 'kanji' && (subject.otherReadings || []).some(reading => readingText(reading) === answer)) {
      return { result: 'retry', message: 'That is a valid reading. Try the reading taught in this lesson.' };
    }
    if (subject.meanings.some(meaning => cleanMeaning(meaning) === cleanMeaning(raw))) return { result: 'retry', message: 'This question asks for the Japanese reading.' };
    return { result: 'wrong' };
  }
  const answer = cleanMeaning(raw);
  if ((subject.blockedMeanings || []).some(meaning => cleanMeaning(meaning) === answer)) return { result: 'wrong' };
  const accepted = [...(subject.acceptedMeanings || subject.meanings), ...synonyms].map(cleanMeaning).filter(Boolean);
  if (accepted.includes(answer)) return { result: 'correct' };
  if (subject.readings.some(reading => readingText(reading) === readingText(raw))) return { result: 'retry', message: 'This question asks for the English meaning.' };
  if (accepted.some(meaning => meaning.startsWith('to ') && meaning.slice(3) === answer)) return { result: 'retry', message: 'Include “to” for an infinitive verb.' };
  if (accepted.some(meaning => meaning.length >= 5 && editDistance(answer, meaning) <= (meaning.length >= 10 ? 2 : 1))) {
    return { result: 'retry', message: 'Check the spelling and try the exact meaning again.' };
  }
  return { result: 'wrong' };
}

class KanjiApp {
  constructor(host, subjects, officialCache = null) {
    this.host = host;
    this.officialCache = officialCache;
    this.account = officialCache?.account || null;
    this.storageKey = this.account ? `${STORAGE}:official:${this.account.id}` : STORAGE;
    this.sessionKey = `${this.storageKey}:session`;
    this.subjects = subjects;
    this.byId = new Map(subjects.map(subject => [subject.id, subject]));
    const saved = readStorage(localStorage, this.storageKey, {});
    const partial = this.account && this.account.maxLevel < 60;
    this.unavailableAssignments = partial ? Object.fromEntries(Object.entries(saved.progress?.assignments || {}).filter(([id]) => !this.byId.has(id))) : {};
    this.previousLevel = partial ? Math.max(1, Number(saved.progress?.level) || 1) : 1;
    this.unavailableNotes = partial ? Object.fromEntries(Object.entries(saved.notes || {}).filter(([id]) => !this.byId.has(id))) : {};
    try { this.state = saved.progress ? restoreProgress(subjects, saved.progress) : createStudyState(subjects); }
    catch {
      this.state = createStudyState(subjects);
      this.recovery = saved;
      try { localStorage.setItem(`${this.storageKey}:recovery`, JSON.stringify(saved)); } catch {}
    }
    this.settings = validSettings(saved.settings);
    this.notes = validNotes(saved.notes, this.byId);
    this.view = 'dashboard';
    this.libraryLevel = this.state.level;
    this.libraryType = 'all';
    this.search = '';
    this.selected = new Set();
    this.pickerLevel = 'all';
    this.pickerType = 'all';
    this.session = readStorage(sessionStorage, this.sessionKey, null);
    if (this.session && this.session.ids?.every(id => this.byId.has(id))) this.view = this.settings.vacationAt && this.session.kind !== 'extra' ? 'dashboard' : 'study';
    else this.session = null;
    ({ root: this.root, element: this.element } = preparePanel(host));
    this.element.addEventListener('click', event => this.onClick(event));
    this.element.addEventListener('submit', event => this.onSubmit(event));
    this.element.addEventListener('change', event => this.onChange(event));
    this.element.addEventListener('input', event => this.onInput(event));
    this.persist();
    this.timer = setInterval(() => {
      if (!this.host.isConnected) { clearInterval(this.timer); return; }
      if (!this.accessValid()) return;
      if (this.view === 'dashboard' && !this.root.activeElement) this.render();
    }, 30000);
    this.render();
  }

  savedProgress() {
    const progress = serializeProgress(this.state);
    return { ...progress, level: Math.max(progress.level, this.previousLevel), assignments: { ...this.unavailableAssignments, ...progress.assignments } };
  }

  accessValid() {
    if (!this.officialCache || isCacheEntitled(this.officialCache)) return true;
    this.persist();
    clearInterval(this.timer);
    this.playingAudio?.pause();
    renderOfficialImport(this.host, 'Your saved course needs a subscription check. Re-enter your API token to renew access.');
    return false;
  }

  persist() {
    try {
      const settingsText = JSON.stringify(this.settings), notesText = JSON.stringify(this.notes);
      if (this.savedState !== this.state || this.savedSettings !== settingsText || this.savedNotes !== notesText) {
        localStorage.setItem(this.storageKey, JSON.stringify({ progress: this.savedProgress(), settings: this.settings, notes: { ...this.unavailableNotes, ...this.notes } }));
        this.savedState = this.state;
        this.savedSettings = settingsText;
        this.savedNotes = notesText;
      }
      if (this.session) sessionStorage.setItem(this.sessionKey, JSON.stringify(this.session));
      else sessionStorage.removeItem(this.sessionKey);
      this.storageError = false;
    } catch { this.storageError = true; }
  }

  option(value, label, selected) {
    return `<option value="${escape(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${escape(label)}</option>`;
  }

  button(action, text, kind = '', extra = '') {
    return `<button type="button" class="k-button ${kind}" data-action="${action}" ${extra}>${text}</button>`;
  }

  assignment(subject) { return this.state.assignments[subject.id]; }

  available() { return getAvailableLessons(this.state); }

  due() { return this.settings.vacationAt ? [] : getDueReviews(this.state); }

  learnedToday() {
    const start = startOfDay();
    return Object.values(this.state.assignments).filter(item => item.startedAt !== null && item.startedAt >= start).length;
  }

  lessonOrder(items) {
    const sorted = [...items].sort((a, b) => a.level - b.level || Object.keys(TYPES).indexOf(a.type) - Object.keys(TYPES).indexOf(b.type) || (a.lessonPosition ?? 0) - (b.lessonPosition ?? 0));
    if (!this.settings.interleave) return sorted;
    const buckets = Object.keys(TYPES).map(type => ({ items: sorted.filter(item => item.type === type), index: 0 }));
    const result = [];
    while (buckets.some(bucket => bucket.index < bucket.items.length)) {
      const bucket = buckets.filter(bucket => bucket.index < bucket.items.length).sort((a, b) => a.index / a.items.length - b.index / b.items.length)[0];
      result.push(bucket.items[bucket.index++]);
    }
    return result;
  }

  today() {
    if (this.settings.vacationAt) return [];
    const remaining = Math.max(0, this.settings.dailyLimit - this.learnedToday());
    return this.lessonOrder(this.available()).slice(0, remaining);
  }

  render() {
    if (!this.host.isConnected || !this.accessValid()) return;
    const title = `<header class="k-header"><div><span class="eyebrow">Japanese Cram</span><h1>Kanji <span lang="ja">漢字</span></h1></div><div class="level-badge">Level ${this.state.level}</div></header>`;
    const navigation = `<nav class="k-nav" aria-label="Kanji sections">${[['dashboard', 'Dashboard'], ['picker', 'Lessons'], ['library', 'Library'], ['settings', 'Settings']].map(([id, label]) => `<button type="button" data-action="view" data-view="${id}" aria-current="${this.view === id ? 'page' : 'false'}">${label}</button>`).join('')}</nav>`;
    const error = (this.storageError ? '<p class="k-notice">Your browser could not save progress. Export a backup before closing this page.</p>' : '') + (this.recovery ? `<p class="k-notice">A saved progress file could not be restored. A separate recovery copy was kept. ${this.button('recovery', 'Download recovery copy', 'secondary')}</p>` : '');
    const body = ({ dashboard: () => this.dashboard(), picker: () => this.picker(), library: () => this.library(), settings: () => this.settingsView(), detail: () => this.detailView(), study: () => this.study(), summary: () => this.summaryView() })[this.view]();
    this.element.innerHTML = title + navigation + error + body;
    const input = this.element.querySelector('#k-answer');
    if (input && !input.disabled) input.focus({ preventScroll: true });
  }

  courseCard() {
    if (!this.account) return `<section class="k-card official-card"><span class="official-badge">Exact official curriculum</span><h2>Import from WaniKani</h2><p class="k-muted">Use your own membership to download the original level order, items, mnemonic lessons and readings into this browser. This independent course has its own saved progress.</p>${this.button('official-import','Download the official course','primary')}</section>`;
    const until = this.account.validUntil ? ` · Offline access through ${dayLabel(this.account.validUntil)}` : '';
    return `<section class="k-card official-card"><div class="k-row"><span class="official-badge">Official curriculum · Unofficial app</span><b>${this.account.maxLevel} levels</b></div><p class="k-muted">Downloaded for ${escape(this.account.username)}${escape(until)}. The official course is stored privately on this device.</p><div class="k-actions">${this.button('official-import','Refresh downloaded course','secondary')}${this.button('independent-course','Use independent course','plain')}${this.button('remove-official','Remove downloaded course','plain')}</div></section>`;
  }

  dashboard() {
    const available = this.available(), due = this.due(), today = this.today();
    const counts = Array(10).fill(0);
    for (const item of Object.values(this.state.assignments)) if (item.stage !== null) counts[item.stage]++;
    const progress = getLevelProgress(this.state);
    const limitedCourse = this.account && this.account.maxLevel < 60;
    const levelGoal = progress.isFinalLevel ? (limitedCourse ? 'complete the last available level' : 'pass the final level') : 'unlock the next level';
    const levelMessage = progress.isFinalLevel && progress.isPassed ? (limitedCourse ? 'All available levels passed. A paid membership unlocks the rest of the official course.' : 'Final level passed. Keep reviewing to burn your remaining items.') : `${progress.remainingKanji} more kanji must reach Guru to ${levelGoal}.`;
    const reviewed = Object.values(this.state.assignments).reduce((sum, item) => sum + item.reviewCount, 0);
    const correct = Object.values(this.state.assignments).reduce((sum, item) => sum + item.correctReviews, 0);
    const scheduled = Object.values(this.state.assignments).filter(item => item.stage >= 1 && item.stage < 9 && item.dueAt > Date.now()).sort((a, b) => a.dueAt - b.dueAt);
    const totals = Object.entries(TYPES).map(([type, label]) => {
      const items = this.subjects.filter(item => item.type === type);
      const learned = items.filter(item => this.assignment(item).passedAt !== null).length;
      return `<div class="k-stat"><span>${label}</span><strong>${number(learned)} <small>/ ${number(items.length)}</small></strong></div>`;
    }).join('');
    return `<div class="k-stack">
      ${this.account ? `<div class="k-notice official-status">Official WaniKani curriculum · ${this.account.maxLevel} levels · saved on this device</div>` : this.courseCard()}
      ${this.settings.vacationAt ? '<div class="k-notice">Vacation mode is active. Reviews and lessons are paused.</div>' : ''}
      ${this.session ? `<div class="k-notice k-row"><span>You have an unfinished study session.</span>${this.button('resume', 'Resume', 'primary', `${this.settings.vacationAt && this.session.kind !== 'extra' ? 'disabled' : ''}`)}</div>` : ''}
      <section class="k-grid2"><button type="button" class="action-card lessons" data-action="today" ${!today.length ? 'disabled' : ''}><span>Today's lessons</span><strong>${number(today.length)}</strong><small>${number(available.length)} unlocked · ${this.learnedToday()} done today</small><b>Start learning →</b></button><button type="button" class="action-card reviews" data-action="reviews" ${!due.length ? 'disabled' : ''}><span>Reviews</span><strong>${number(due.length)}</strong><small>${scheduled.length && !this.settings.vacationAt ? 'Next ' + relativeTime(scheduled[0].dueAt).toLowerCase() : 'Scheduled recall'}</small><b>Start reviewing →</b></button></section>
      <section class="k-card"><div class="k-row"><h2>Level ${progress.level} progress</h2><strong>${progress.passedKanji}/${progress.requiredKanji}</strong></div><div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="${progress.requiredKanji}" aria-valuenow="${progress.passedKanji}"><i style="width:${Math.min(100, 100 * progress.passedKanji / Math.max(1, progress.requiredKanji))}%"></i></div><p class="k-muted">${levelMessage}</p><div class="k-metrics">${totals}</div></section>
      <section class="k-card"><h2>Memory stages</h2><div class="k-stages">${GROUPS.map(([name, low, high]) => `<div class="stage stage-${low}"><span>${name}</span><strong>${number(counts.slice(low, high + 1).reduce((sum, n) => sum + n, 0))}</strong></div>`).join('')}</div><p class="k-muted">${reviewed ? `${number(correct)} of ${number(reviewed)} perfect item reviews (${percent(correct / reviewed)}).` : 'Your stages update as you complete scheduled reviews.'}</p></section>
      ${this.forecast(scheduled, due.length)}
      <section class="k-card"><h2>Extra Study</h2><p class="k-muted">Optional recall practice. Your scheduled review stages stay the same.</p><div class="k-actions">${['recent', 'mistakes', 'burned'].map((key, index) => { const items = this.extraItems(key); return this.button('extra', `${['Recent lessons', 'Recent mistakes', 'Burned items'][index]} <span>${items.length}</span>`, 'secondary', `data-extra="${key}" ${!items.length ? 'disabled' : ''}`); }).join('')}</div></section>
      </div>`;
  }

  forecast(scheduled, dueCount) {
    const now = Date.now(), hours = new Map(), days = new Map();
    for (const item of scheduled) {
      const hour = Math.floor(item.dueAt / HOUR) * HOUR;
      const day = startOfDay(item.dueAt);
      if (hour <= now + DAY) hours.set(hour, (hours.get(hour) || 0) + 1);
      if (day < startOfDay(now) + DAY * 6) days.set(day, (days.get(day) || 0) + 1);
    }
    const rows = [...hours].slice(0, 12).map(([time, count]) => `<div class="forecast-row"><span>${clockLabel(time)}</span><i style="--bar:${Math.max(5, Math.min(100, count / Math.max(1, ...hours.values()) * 100))}%"></i><b>+${count}</b></div>`).join('');
    const dayRows = [...days].map(([time, count]) => `<div class="forecast-day"><span>${dayLabel(time)}</span><b>${count}</b></div>`).join('');
    return `<section class="k-card"><div class="k-row"><h2>Review forecast</h2><span class="k-muted">${dueCount} due now</span></div>${this.settings.vacationAt ? '<p class="k-muted">Forecast resumes when vacation mode ends.</p>' : `${rows || '<p class="k-muted">No additional reviews in the next 24 hours.</p>'}${dayRows ? `<h3>Upcoming days</h3><div class="forecast-days">${dayRows}</div>` : ''}`}</section>`;
  }

  extraItems(key) {
    return this.subjects.filter(subject => {
      const assignment = this.assignment(subject);
      if (key === 'recent') return assignment.stage >= 1 && assignment.stage <= 4 && assignment.passedAt === null;
      if (key === 'mistakes') return assignment.lastMistakeAt && assignment.lastMistakeAt > Date.now() - DAY;
      return assignment.stage === 9;
    });
  }

  picker() {
    const items = this.available();
    const levels = [...new Set(items.map(item => item.level))].sort((a, b) => a - b);
    const filtered = items.filter(item => (this.pickerLevel === 'all' || item.level === Number(this.pickerLevel)) && (this.pickerType === 'all' || item.type === this.pickerType));
    return `<div class="k-stack"><section class="k-card"><div class="k-row"><h2>Lesson picker</h2><b>${number(items.length)} unlocked</b></div><p class="k-muted">Choose any available lessons. Each batch ends with a typed recall quiz.</p><div class="k-filters"><label>Level<select data-change="pickerLevel">${this.option('all', 'All levels', this.pickerLevel)}${levels.map(level => this.option(level, `Level ${level}`, this.pickerLevel)).join('')}</select></label><label>Type<select data-change="pickerType">${this.option('all', 'All items', this.pickerType)}${Object.entries(TYPES).map(([key, label]) => this.option(key, label, this.pickerType)).join('')}</select></label></div><div class="k-row"><label class="check-label"><input type="checkbox" data-change="interleave" ${this.settings.interleave ? 'checked' : ''}> Interleave lessons</label>${this.button('select-all', 'Select visible', 'secondary')}${this.button('clear-selected', 'Clear', 'plain')}</div><div class="k-library">${filtered.map(item => `<label class="item-select type-${item.type}"><input type="checkbox" data-item="${escape(item.id)}" ${this.selected.has(item.id) ? 'checked' : ''}><span class="item-glyph" lang="ja">${subjectGlyph(item)}</span><small>${escape(item.meanings[0])}</small></label>`).join('') || '<p class="k-muted">No matching unlocked lessons. Complete reviews to unlock more.</p>'}</div><div class="k-row"><strong>${this.selected.size} selected</strong>${this.button('chosen', 'Start selected lessons', 'primary', `${!this.selected.size || this.settings.vacationAt ? 'disabled' : ''}`)}</div></section></div>`;
  }

  library() {
    const max = Math.max(...this.subjects.map(item => item.level));
    const query = this.search.trim().toLowerCase();
    const matches = this.subjects.filter(item => (query ? [item.character, ...item.meanings, ...item.readings].some(value => String(value).toLowerCase().includes(query)) : item.level === this.libraryLevel) && (this.libraryType === 'all' || item.type === this.libraryType));
    return `<div class="k-stack"><section class="k-card"><h2>Curriculum library</h2><div class="k-filters"><label>Level<select data-change="libraryLevel">${Array.from({ length: max }, (_, i) => this.option(i + 1, `Level ${i + 1}`, this.libraryLevel)).join('')}</select></label><label>Type<select data-change="libraryType">${this.option('all', 'All items', this.libraryType)}${Object.entries(TYPES).map(([key, label]) => this.option(key, label, this.libraryType)).join('')}</select></label></div><form data-form="search" class="k-search"><input name="query" placeholder="Search character, reading or meaning" value="${escape(this.search)}" aria-label="Search curriculum"><button type="submit" class="k-button secondary">Search</button></form><p class="k-muted">${number(matches.length)} results${matches.length > 150 ? ' · showing the first 150' : ''}</p><div class="k-library">${matches.slice(0, 150).map(item => { const stage = this.assignment(item).stage; return `<button type="button" class="library-tile type-${item.type} ${stage === null ? 'locked' : ''}" data-action="detail" data-id="${escape(item.id)}"><span class="item-glyph" lang="ja">${subjectGlyph(item)}</span><small>${escape(item.meanings[0])}</small><em>${stage === null ? 'Locked' : STAGE_NAMES[stage]}</em></button>`; }).join('') || '<p class="k-muted">No matching items.</p>'}</div></section></div>`;
  }

  detailView() {
    const item = this.byId.get(this.detailId), assignment = this.assignment(item);
    return `<div class="k-stack">${this.button('view', '← Library', 'plain', 'data-view="library"')}<section class="k-card">${this.itemInfo(item)}<div class="k-row"><strong>${assignment.stage === null ? 'Locked' : STAGE_NAMES[assignment.stage]}</strong>${assignment.dueAt !== null ? `<span>${relativeTime(assignment.dueAt)}</span>` : ''}</div>${assignment.stage === 9 ? this.button('revive', 'Return to active reviews', 'secondary', `data-id="${escape(item.id)}"`) : ''}${this.personalInfo(item)}</section></div>`;
  }

  itemInfo(item, tab = 'all') {
    const components = item.prerequisites.map(id => this.byId.get(id)).filter(Boolean);
    const note = this.notes[item.id] || {};
    const meaning = `<div class="info-block"><h3>Meaning</h3><strong>${escape(item.meanings.join(', '))}</strong>${item.partsOfSpeech?.length ? `<p class="k-muted">${escape(item.partsOfSpeech.join(' · '))}</p>` : ''}<p>${escape(item.meaningMnemonic || '')}</p>${item.meaningHint ? `<p class="k-muted">${escape(item.meaningHint)}</p>` : ''}${note.synonyms?.length ? `<p class="k-muted">My synonyms · ${escape(note.synonyms.join(', '))}</p>` : ''}</div>`;
    const readingLabel = { on:'On’yomi reading', kun:'Kun’yomi reading', nanori:'Name reading' }[item.readingType] || 'Pronunciation';
    const audio = this.account ? this.officialAudioButtons(item) : this.button('audio', '▶ Listen', 'plain', `data-id="${escape(item.id)}"`);
    const reading = item.readings.length || item.type === 'kana_vocabulary' ? `<div class="info-block"><div class="k-row"><h3>${readingLabel}</h3>${audio}</div><strong lang="ja">${escape(item.readings.join('、') || item.character)}</strong><p>${escape(item.readingMnemonic || '')}</p>${item.readingHint ? `<p class="k-muted">${escape(item.readingHint)}</p>` : ''}${item.otherReadings?.length ? `<p class="k-muted">Other readings · ${escape(item.otherReadings.join('、'))}</p>` : ''}</div>` : '';
    const sample = item.exampleSentence || (typeof item.example === 'string' ? item.example : item.example?.ja);
    const example = item.contextSentences?.length ? `<div class="info-block"><h3>In context</h3><div class="official-examples">${item.contextSentences.map(sentence => `<div><p lang="ja">${escape(sentence.ja)}</p><p class="k-muted">${escape(sentence.en)}</p></div>`).join('')}</div></div>` : sample ? `<div class="info-block"><h3>In context</h3><p lang="ja">${escape(sample)}</p><p class="k-muted">${escape(item.exampleTranslation || item.example?.en || '')}</p>${item.exampleSource?.sentenceId ? `<p class="k-muted"><a href="https://tatoeba.org/en/sentences/show/${encodeURIComponent(item.exampleSource.sentenceId)}" target="_blank" rel="noopener">Tatoeba example ${escape(item.exampleSource.sentenceId)}</a>${item.exampleSource.japaneseAuthor ? ` · ${escape(item.exampleSource.japaneseAuthor)}` : ''}${item.exampleSource.englishAuthor ? ` / ${escape(item.exampleSource.englishAuthor)}` : ''}</p>` : ''}</div>` : '';
    const extra = item.type === 'radical' || item.type === 'kanji' ? (item.amalgamationIds ? item.amalgamationIds.map(id => this.byId.get(id)).filter(Boolean) : this.subjects.filter(subject => subject.prerequisites.includes(item.id)).slice(0, 8)) : [];
    const similar = (item.similarIds || []).map(id => this.byId.get(id)).filter(Boolean);
    const related = (label, subjects) => subjects.length ? `<div class="info-block"><h3>${label}</h3><div class="related">${subjects.map(subject => `<span lang="ja">${subjectGlyph(subject)} <small>${escape(subject.meanings[0])}</small></span>`).join('')}</div></div>` : '';
    return `<div class="subject-banner type-${item.type}"><div class="subject-type">${TYPES[item.type]} · Level ${item.level}</div><div class="subject-glyph" lang="ja">${subjectGlyph(item)}</div></div>${components.length ? `<div class="component-list"><span>Components</span>${components.map(component => `<div><b lang="ja">${subjectGlyph(component)}</b><small>${escape(component.meanings[0])}</small></div>`).join('')}</div>` : ''}${tab === 'all' || tab === 'meaning' ? meaning : ''}${tab === 'all' || tab === 'reading' ? reading : ''}${tab === 'all' || tab === 'example' ? example : ''}${tab === 'all' ? related('Appears in', extra) + related('Visually similar kanji', similar) : ''}${note.text && tab === 'all' ? `<div class="info-block"><h3>My note</h3><p>${escape(note.text)}</p></div>` : ''}${this.account && item.documentUrl && tab === 'all' ? `<a class="k-muted" href="${escape(item.documentUrl)}" target="_blank" rel="noopener noreferrer">Official lesson reference ↗</a>` : ''}`;
  }

  officialAudioButtons(item) {
    const files = item.pronunciationAudios || [];
    const voices = new Map();
    for (const [index, audio] of files.entries()) {
      const key = audio.metadata?.voice_actor_id || audio.metadata?.voice_actor_name || index;
      if (!voices.has(key) || audio.contentType === 'audio/mpeg') voices.set(key, { audio, index });
    }
    return voices.size ? `<div class="audio-options">${[...voices.values()].map(({audio, index}) => this.button('audio', `▶ ${escape(audio.metadata?.voice_actor_name || 'Listen')}`, 'plain', `data-id="${escape(item.id)}" data-audio="${index}"`)).join('')}</div>` : '';
  }

  personalInfo(item) {
    const note = this.notes[item.id] || {};
    return `<form data-form="note" data-id="${escape(item.id)}" class="personal-notes"><label>My meaning synonyms<input name="synonyms" value="${escape((note.synonyms || []).join(', '))}" placeholder="Separate synonyms with commas"></label><label>My mnemonic or note<textarea name="note" rows="3" placeholder="Write a personal memory cue…">${escape(note.text || '')}</textarea></label><button class="k-button secondary" type="submit">Save personal notes</button></form>`;
  }

  settingsView() {
    const settings = this.settings;
    return `<div class="k-stack">${this.courseCard()}<section class="k-card"><h2>Study settings</h2><label class="k-setting"><span>Maximum recommended daily lessons</span><input data-change="dailyLimit" type="number" min="0" max="100" value="${settings.dailyLimit}"></label><label class="k-setting"><span>Lesson batch size</span><select data-change="batchSize">${Array.from({ length: 8 }, (_, i) => this.option(i + 3, i + 3, settings.batchSize)).join('')}</select></label><label class="k-setting"><span>Review ordering</span><select data-change="order">${[['shuffle','Shuffled'],['apprentice','Apprentice first'],['stage','Lower SRS stage first'],['level','Lower level first']].map(([key, label]) => this.option(key, label, settings.order)).join('')}</select></label><label class="k-setting"><span>Interleave lessons</span><input type="checkbox" data-change="interleave" ${settings.interleave ? 'checked' : ''}></label></section><section class="k-card"><h2>Vacation mode</h2><p class="k-muted">Pause new lessons and freeze scheduled review timers while you are away.</p>${this.button('vacation', settings.vacationAt ? 'Resume reviews' : 'Pause study', 'secondary')}</section><section class="k-card"><h2>Progress backup</h2><p class="k-muted">Your Kanji progress and personal notes are stored on this device. Export or import a backup to move them to another device.</p><div class="k-actions">${this.button('export', 'Export backup', 'secondary')}<label class="k-button secondary file-label">Import backup<input type="file" accept="application/json,.json" data-change="import" hidden></label></div></section><section class="k-card"><h2>Learning method</h2><p>Radicals unlock kanji. Kanji unlock words once all their components have passed Guru. A level passes when 90% of its kanji have passed Guru.</p><div class="schedule-table">${[['Apprentice 1','4 hours'],['Apprentice 2','8 hours'],['Apprentice 3','23 hours'],['Apprentice 4','47 hours'],['Guru 1','6 days 23 hours'],['Guru 2','13 days 23 hours'],['Master','29 days 23 hours'],['Enlightened','119 days 23 hours'],['Burned','No scheduled review']].map(([stage,interval]) => `<div><span>${stage}</span><b>${interval}</b></div>`).join('')}</div><p class="k-muted">Levels 1 and 2 use accelerated Apprentice intervals of 2, 4, 8 and 23 hours. Answers are typed, with failed prompts repeated and stage penalties calculated per item.</p>${this.account ? `<p class="k-muted">Official course material is obtained from the <a href="https://docs.api.wanikani.com/20170710/" target="_blank" rel="noopener noreferrer">WaniKani API</a> for your account and retained privately in your browser. Japanese Cram is an unofficial study client. Each subject uses its assigned official SRS.</p>` : `<p class="k-muted">Dictionary data · <a href="https://www.edrdg.org/" target="_blank" rel="noopener">EDRDG</a> (KANJIDIC2, JMdict and KRADFILE, <a href="https://www.edrdg.org/edrdg/licence.html" target="_blank" rel="noopener">CC BY-SA 4.0</a>); independent study cues and curriculum.</p>`}</section></div>`;
  }

  startSession(kind, items) {
    if (!items.length || (this.settings.vacationAt && kind !== 'extra')) return;
    if (this.session && !confirm('Start a new session? Completed items are saved, but unfinished questions will be reset.')) return;
    if (kind === 'review') {
      const order = this.settings.order;
      items = shuffle(items);
      if (order === 'apprentice') items.sort((a, b) => Number(this.assignment(b).stage <= 4) - Number(this.assignment(a).stage <= 4));
      else if (order === 'stage') items.sort((a, b) => this.assignment(a).stage - this.assignment(b).stage);
      else if (order === 'level') items.sort((a, b) => a.level - b.level);
    }
    this.session = { kind, ids: items.map(item => item.id), phase: kind === 'lesson' ? 'learn' : 'quiz', batchSize: this.settings.batchSize, batchStart: 0, learnIndex: 0, queue: [], solved: {}, mistakes: {}, completed: [], answered: 0, correct: 0, feedback: null, showInfo: false };
    if (kind !== 'lesson') this.generateQuiz(items);
    this.view = 'study';
    this.persist(); this.render();
  }

  generateQuiz(items) {
    let queue = items.flatMap(item => requiredPrompts(item).map(prompt => ({ id: item.id, prompt })));
    if (this.session.kind !== 'review' || this.settings.order === 'shuffle') queue = shuffle(queue);
    else {
      const key = item => this.settings.order === 'apprentice' ? Number(this.assignment(item).stage > 4) : this.settings.order === 'stage' ? this.assignment(item).stage : item.level;
      const groups = new Map();
      for (const task of queue) {
        const priority = key(this.byId.get(task.id));
        if (!groups.has(priority)) groups.set(priority, []);
        groups.get(priority).push(task);
      }
      queue = [...groups].sort(([a], [b]) => a - b).flatMap(([, tasks]) => shuffle(tasks));
    }
    this.session.queue = queue;
    this.session.phase = 'quiz';
    this.session.feedback = null;
    this.session.showInfo = false;
  }

  currentBatch() {
    return this.session.ids.slice(this.session.batchStart, this.session.batchStart + this.session.batchSize).map(id => this.byId.get(id));
  }

  study() {
    const session = this.session;
    if (!session) return `<section class="k-card"><p>No active session.</p>${this.button('view', 'Return to dashboard', 'primary', 'data-view="dashboard"')}</section>`;
    const label = { lesson: 'Lessons', review: 'Reviews', extra: 'Extra Study' }[session.kind];
    const header = `<div class="study-header"><div><b>${label}</b><span>${session.completed.length} / ${session.ids.length} complete</span></div>${this.button('pause', 'Pause', 'plain')}</div><div class="progress-track"><i style="width:${100 * session.completed.length / session.ids.length}%"></i></div>`;
    if (session.phase === 'learn') {
      const item = this.currentBatch()[session.learnIndex];
      const last = session.learnIndex === this.currentBatch().length - 1;
      const tabs = [['all', 'Overview'], ['meaning', 'Meaning']];
      if (item.readings.length || item.type === 'kana_vocabulary') tabs.push(['reading', 'Reading']);
      if (item.exampleSentence || item.example || item.contextSentences?.length) tabs.push(['example', 'Context']);
      const tab = session.lessonTab || 'all';
      return `<div class="k-stack">${header}<section class="k-card study-card"><div class="lesson-tabs" aria-label="Lesson sections">${tabs.map(([key, label]) => this.button('lesson-tab', label, key === tab ? 'primary' : 'secondary', `data-tab="${key}"`)).join('')}</div>${this.itemInfo(item, tab)}<div class="k-row"><span class="k-muted">Item ${session.learnIndex + 1} of ${this.currentBatch().length}</span>${this.button('next-lesson', last ? 'Start lesson quiz →' : 'Next item →', 'primary')}</div></section></div>`;
    }
    const task = session.queue[0];
    if (!task) return `<section class="k-card">${this.button('finish', 'Finish session', 'primary')}</section>`;
    const item = this.byId.get(task.id);
    const feedback = session.feedback;
    const prompt = task.prompt === 'reading' ? 'Japanese reading' : item.type === 'radical' ? 'Radical name' : 'English meaning';
    return `<div class="k-stack">${header}<section class="k-card quiz-card"><div class="subject-banner type-${item.type}"><div class="subject-type">${TYPES[item.type]} · ${escape(prompt)}</div><div class="subject-glyph" lang="ja">${subjectGlyph(item)}</div></div><form data-form="answer" class="answer-form"><label for="k-answer">${escape(prompt)}</label><div class="answer-box ${feedback ? feedback.result : ''}"><input id="k-answer" name="answer" type="text" lang="${task.prompt === 'reading' ? 'ja' : 'en'}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="k-answer-hint" placeholder="${task.prompt === 'reading' ? 'Kana or romaji' : 'Type your answer'}" value="${escape(feedback?.value || '')}" ${feedback && feedback.result !== 'retry' ? 'disabled' : ''}><button type="submit" class="k-button primary">${feedback && feedback.result !== 'retry' ? 'Continue' : 'Check'}</button></div><p id="k-answer-hint" class="answer-hint ${feedback ? feedback.result : ''}" role="status">${feedback ? escape(feedback.message) : task.prompt === 'reading' ? 'Type the reading in kana or romaji.' : 'Enter the meaning from memory.'}</p></form>${task.prompt === 'reading' && !feedback ? '<div class="kana-preview" aria-live="polite"></div>' : ''}${feedback && feedback.result !== 'retry' ? `<div class="k-row">${this.button('show-info', session.showInfo ? 'Hide item info' : 'Item info', 'secondary')}${feedback.stage ? `<b>${escape(feedback.stage)}</b>` : ''}</div>${session.showInfo ? `<div class="quiz-info">${this.itemInfo(item)}${this.personalInfo(item)}</div>` : ''}` : ''}</section></div>`;
  }

  answer(value) {
    const session = this.session;
    if (session.feedback && session.feedback.result !== 'retry') { this.advanceAnswer(); return; }
    const task = session.queue[0], item = this.byId.get(task.id);
    const result = evaluateAnswer(item, task.prompt, value, this.notes[item.id]?.synonyms);
    if (result.result === 'retry') { session.feedback = { ...result, value: '' }; this.persist(); this.render(); return; }
    session.answered++;
    const mistakes = session.mistakes[item.id] ||= { meaning: 0, reading: 0 };
    if (result.result === 'correct') {
      session.correct++;
      (session.solved[item.id] ||= []).push(task.prompt);
      if (requiredPrompts(item).every(prompt => session.solved[item.id].includes(prompt))) {
        const assignment = this.assignment(item);
        if (session.kind === 'lesson' && assignment.stage === 0) this.state = beginLesson(this.state, item.id);
        if (session.kind === 'review' && assignment.stage >= 1 && assignment.stage < 9 && assignment.dueAt <= Date.now()) {
          this.state = submitReview(this.state, item.id, mistakes);
        }
        session.completed.push(item.id);
      }
    } else mistakes[task.prompt]++;
    const stage = session.completed.includes(item.id) && session.kind !== 'extra' ? STAGE_NAMES[this.assignment(item).stage] : '';
    const displayedMeanings = item.acceptedMeanings ? item.meanings.filter(meaning => item.acceptedMeanings.includes(meaning)) : item.meanings;
    const expected = task.prompt === 'reading' ? item.readings.join('、') : (displayedMeanings.length ? displayedMeanings : item.acceptedMeanings || item.meanings).join(', ');
    session.feedback = { result: result.result, value, stage, message: result.result === 'correct' ? result.message || 'Correct!' : `Try again later. Answer: ${expected}` };
    session.showInfo = false;
    this.persist(); this.render();
    this.element.querySelector('button[type="submit"]')?.focus({ preventScroll: true });
  }

  advanceAnswer() {
    const session = this.session, task = session.queue.shift();
    if (session.feedback.result === 'wrong') session.queue.push(task);
    session.feedback = null;
    session.showInfo = false;
    if (!session.queue.length) {
      if (session.kind === 'lesson' && session.batchStart + session.batchSize < session.ids.length) {
        session.batchStart += session.batchSize;
        session.learnIndex = 0;
        session.phase = 'learn';
      } else { this.finishSession(); return; }
    }
    this.persist(); this.render();
  }

  finishSession() {
    this.summary = { ...this.session };
    this.session = null;
    this.selected.clear();
    this.view = 'summary';
    this.persist(); this.render();
  }

  summaryView() {
    const summary = this.summary;
    return `<section class="k-card session-summary"><span class="done-mark">✓</span><h2>Session complete</h2><div class="k-grid2"><div><strong>${number(summary.completed.length)}</strong><span>Items completed</span></div><div><strong>${percent(summary.correct / Math.max(1, summary.answered))}</strong><span>Answer accuracy</span></div></div>${this.button('view', 'Return to dashboard', 'primary', 'data-view="dashboard"')}</section>`;
  }

  onClick(event) {
    if (!this.accessValid()) return;
    const button = event.target.closest('button[data-action]');
    if (!button || button.disabled) return;
    const { action, view, id, extra } = button.dataset;
    switch (action) {
      case 'view': this.view = view; this.render(); break;
      case 'today': this.startSession('lesson', this.today()); break;
      case 'reviews': this.startSession('review', this.due()); break;
      case 'chosen': this.startSession('lesson', this.lessonOrder(this.available().filter(item => this.selected.has(item.id)))); break;
      case 'extra': this.startSession('extra', shuffle(this.extraItems(extra))); break;
      case 'resume': this.view = 'study'; this.render(); break;
      case 'pause': this.view = 'dashboard'; this.persist(); this.render(); break;
      case 'detail': this.detailId = id; this.view = 'detail'; this.render(); break;
      case 'next-lesson':
        this.session.lessonTab = 'all';
        if (this.session.learnIndex + 1 < this.currentBatch().length) this.session.learnIndex++;
        else this.generateQuiz(this.currentBatch());
        this.persist(); this.render(); break;
      case 'lesson-tab': this.session.lessonTab = button.dataset.tab; this.persist(); this.render(); break;
      case 'show-info': this.session.showInfo = !this.session.showInfo; this.persist(); this.render(); break;
      case 'finish': this.finishSession(); break;
      case 'select-all': this.element.querySelectorAll('[data-item]').forEach(input => this.selected.add(input.dataset.item)); this.render(); break;
      case 'clear-selected': this.selected.clear(); this.render(); break;
      case 'audio': this.speak(this.byId.get(id), Number(button.dataset.audio || 0)); break;
      case 'official-import': this.switchCourse('official', true); break;
      case 'independent-course': this.switchCourse('independent'); break;
      case 'remove-official':
        if (confirm('Remove the downloaded official course from this device? Your study progress will stay saved.')) this.removeOfficial();
        break;
      case 'revive': if (!this.settings.vacationAt) { this.state = reviveBurnedItem(this.state, id); this.persist(); this.render(); } break;
      case 'vacation':
        if (this.settings.vacationAt) { this.state = shiftReviewSchedule(this.state, Date.now() - this.settings.vacationAt); this.settings.vacationAt = null; }
        else this.settings.vacationAt = Date.now();
        this.persist(); this.render(); break;
      case 'export': this.export(); break;
      case 'recovery': this.download(this.recovery, 'japanese-cram-kanji-recovery.json'); break;
    }
  }

  onInput(event) {
    if (event.target.id === 'k-answer' && this.session?.queue[0]?.prompt === 'reading') {
      const preview = this.element.querySelector('.kana-preview');
      if (preview) preview.textContent = readingText(event.target.value);
    }
  }

  onSubmit(event) {
    const form = event.target;
    if (!form.dataset.form) return;
    event.preventDefault();
    if (!this.accessValid()) return;
    const data = new FormData(form);
    if (form.dataset.form === 'answer') this.answer(data.get('answer') || '');
    if (form.dataset.form === 'search') { this.search = data.get('query') || ''; this.render(); }
    if (form.dataset.form === 'note') {
      this.notes[form.dataset.id] = { synonyms: String(data.get('synonyms')).split(',').map(value => value.trim()).filter(Boolean), text: String(data.get('note')).trim() };
      this.persist(); this.render();
    }
  }

  onChange(event) {
    if (!this.accessValid()) return;
    const input = event.target;
    if (input.dataset.item) { input.checked ? this.selected.add(input.dataset.item) : this.selected.delete(input.dataset.item); this.render(); return; }
    const key = input.dataset.change;
    if (!key) return;
    if (key === 'import') { this.import(input.files?.[0]); return; }
    const value = input.type === 'checkbox' ? input.checked : input.value;
    if (key === 'dailyLimit') this.settings.dailyLimit = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
    else if (key === 'batchSize') this.settings.batchSize = Number(value);
    else if (key in this.settings) this.settings[key] = value;
    else if (key === 'libraryLevel') { this.libraryLevel = Number(value); this.search = ''; }
    else this[key] = value;
    this.persist(); this.render();
  }

  speak(item, audioIndex = 0) {
    if (this.account) {
      const url = item.pronunciationAudios?.[audioIndex]?.url || item.audioUrl;
      if (!url) return;
      this.playingAudio?.pause();
      this.playingAudio = new Audio(url);
      this.playingAudio.play().catch(() => alert('The official pronunciation recording could not be played. Try again when online.'));
      return;
    }
    if (!('speechSynthesis' in window) || (!item.readings.length && item.type !== 'kana_vocabulary')) return;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(item.readings[0] || item.character);
    utterance.lang = 'ja-JP'; utterance.rate = 0.9;
    const voice = speechSynthesis.getVoices().find(candidate => candidate.lang.startsWith('ja'));
    if (voice) utterance.voice = voice;
    speechSynthesis.speak(utterance);
  }

  async switchCourse(mode, refresh = false) {
    this.persist();
    clearInterval(this.timer);
    this.playingAudio?.pause();
    rememberCourse(mode);
    if (mode === 'official' && refresh) {
      const cache = await loadOfficialCache().catch(() => null);
      renderOfficialImport(this.host, '', cache);
    } else await mountKanji(this.host);
  }

  async removeOfficial() {
    try {
      await clearOfficialCache();
      await this.switchCourse('official', true);
    } catch (error) { alert(error.message); }
  }

  export() {
    this.download({ version: 1, course: this.account ? 'official' : 'independent', accountId: this.account?.id, progress: this.savedProgress(), settings: this.settings, notes: { ...this.unavailableNotes, ...this.notes } }, 'japanese-cram-kanji-backup.json');
  }

  download(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async import(file) {
    if (!file) return;
    try {
      const saved = JSON.parse(await file.text());
      if (!saved.progress || saved.version !== 1) throw new Error('Invalid Kanji backup file.');
      if ((saved.course || 'independent') !== (this.account ? 'official' : 'independent') || this.account && saved.accountId !== this.account.id) throw new Error('This backup belongs to a different curriculum or account.');
      const nextState = restoreProgress(this.subjects, saved.progress);
      if (!confirm('Replace this device’s Kanji progress with the backup?')) return;
      this.state = nextState;
      this.settings = validSettings(saved.settings);
      this.notes = validNotes(saved.notes, this.byId);
      if (this.account && this.account.maxLevel < 60) {
        this.unavailableAssignments = Object.fromEntries(Object.entries(saved.progress.assignments || {}).filter(([id]) => !this.byId.has(id)));
        this.previousLevel = Math.max(1, Number(saved.progress.level) || 1);
        this.unavailableNotes = Object.fromEntries(Object.entries(saved.notes || {}).filter(([id]) => !this.byId.has(id)));
      }
      this.session = null;
      this.persist(); this.render();
    } catch (error) { alert(error.message); }
  }
}

export async function mountKanji(host) {
  if (courseMode() === 'official') {
    let saved = null;
    try { saved = await loadOfficialCache(); } catch {}
    if (!host.isConnected) return;
    if (saved && isCacheEntitled(saved) && saved.subjects.length) new KanjiApp(host, saved.subjects, saved);
    else renderOfficialImport(host, saved?.expired ? 'Your saved course needs a subscription check. Import again to restore your access.' : '', saved);
    return;
  }
  const subjects = await curriculum();
  if (host.isConnected) new KanjiApp(host, subjects);
}
