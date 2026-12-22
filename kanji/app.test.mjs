import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateAnswer } from './app.mjs';
import { createStudyState, getAvailableLessons } from './engine.mjs';

const kanji = (reading, meaning = 'tea', otherReadings = []) => ({ type: 'kanji', readings: [reading], meanings: [meaning], otherReadings });

test('kana and common romanized reading variants are correctly evaluated', () => {
  for (const [reading, typed] of [['まっちゃ', 'matcha'], ['しゅっちょう', 'shutchou'], ['きゅう', 'kyū'], ['こう', 'kō'], ['ティー', 'thi-'], ['ヴァイオリン', 'vaiorin'], ['しんよう', "shin'you"]]) {
    assert.equal(evaluateAnswer(kanji(reading), 'reading', typed).result, 'correct');
  }
  assert.equal(evaluateAnswer(kanji('せい', 'life', ['なま']), 'reading', 'nama').result, 'retry');
  assert.equal(evaluateAnswer(kanji('せい'), 'reading', 'ねこ').result, 'wrong');
});

test('meaning prompts handle synonyms, spelling checks, symbols, and verb reminders', () => {
  assert.equal(evaluateAnswer(kanji('ふ', '%'), 'meaning', '%').result, 'correct');
  assert.equal(evaluateAnswer(kanji('こころ', 'heart'), 'meaning', 'heard').result, 'retry');
  assert.equal(evaluateAnswer(kanji('やす', 'to rest'), 'meaning', 'rest').result, 'retry');
  assert.equal(evaluateAnswer(kanji('しん', 'heart'), 'meaning', 'mind', ['mind']).result, 'correct');
});

test('official accepted answer flags and auxiliary meanings take precedence', () => {
  const subject = {
    type: 'kanji', readings: ['こう'], acceptedReadings: ['こう'], otherReadings: ['い'],
    meanings: ['displayed meaning', 'accepted meaning'], acceptedMeanings: ['accepted meaning', 'hidden synonym'],
    blockedMeanings: ['blocked meaning'],
  };
  assert.equal(evaluateAnswer(subject, 'meaning', 'accepted meaning').result, 'correct');
  assert.equal(evaluateAnswer(subject, 'meaning', 'hidden synonym').result, 'correct');
  assert.equal(evaluateAnswer(subject, 'meaning', 'displayed meaning').result, 'wrong');
  assert.equal(evaluateAnswer(subject, 'meaning', 'blocked meaning', ['blocked meaning']).result, 'wrong');
  assert.equal(evaluateAnswer(subject, 'reading', 'kou').result, 'correct');
  assert.equal(evaluateAnswer(subject, 'reading', 'い').result, 'retry');
});

test('complete curriculum has 60 levels, unique subjects, and valid prerequisites', () => {
  const subjects = Array.from({ length: 12 }, (_, index) => JSON.parse(readFileSync(new URL(`data-${String(index + 1).padStart(2, '0')}.json`, import.meta.url), 'utf8'))).flat();
  const count = type => subjects.filter(subject => subject.type === type).length;
  assert.equal(count('kanji'), 2136);
  assert.equal(count('radical'), 241);
  assert.equal(count('vocabulary'), 6000);
  assert.equal(count('kana_vocabulary'), 60);
  assert.equal(new Set(subjects.map(subject => subject.id)).size, subjects.length);
  assert.equal(new Set(subjects.map(subject => subject.level)).size, 60);
  const state = createStudyState(subjects);
  assert.ok(getAvailableLessons(state).length > 0);
  assert.ok(getAvailableLessons(state).every(subject => subject.level === 1 && !subject.prerequisites.length));
  for (const subject of subjects) {
    assert.ok(subject.meanings.length > 0);
    assert.ok(subject.meaningMnemonic);
    assert.equal(evaluateAnswer(subject, 'meaning', subject.meanings[0]).result, 'correct');
    for (const reading of subject.readings) assert.equal(evaluateAnswer(subject, 'reading', reading).result, 'correct');
  }
});
