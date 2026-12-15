import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  answerFractions,
  htmlToPlain,
  parseDecimal,
  plainToHtml,
  questionIssues,
  quizDraftProblems,
  quizIssues,
  type QuizDraftDto,
  type QuizQuestionDraft,
} from './authoring.ts';

const mc = (over: Partial<QuizQuestionDraft> = {}): QuizQuestionDraft => ({
  type: 'multichoice', text: 'Q ?', mark: 1, single: true,
  answers: [{ text: 'A', correct: true }, { text: 'B', correct: false }], ...over,
});
const draft = (over: Partial<QuizDraftDto> = {}): QuizDraftDto => ({
  name: 'Quiz', intro: '', timeOpen: null, timeClose: null, timeLimitMin: 0, attempts: 0, maxGrade: 20, visible: true,
  questions: [mc()], ...over,
});

describe('quiz draft validation', () => {
  test('a complete draft has no problems', () => {
    assert.deepEqual(quizDraftProblems(draft()), []);
  });

  test('quiz-level problems', () => {
    assert.deepEqual(quizIssues(draft({ name: ' ', questions: [] })), ['name', 'questions']);
    assert.deepEqual(quizIssues(draft({ timeOpen: '2026-12-20T10:00:00Z', timeClose: '2026-12-20T09:00:00Z' })), ['dates']);
    assert.deepEqual(quizIssues(draft({ timeLimitMin: -1, attempts: 1.5, maxGrade: 0 })), ['timeLimit', 'attempts', 'maxGrade']);
  });

  test('multiple choice: needs 2 filled choices and the right number of correct ones', () => {
    assert.deepEqual(questionIssues(mc({ answers: [{ text: 'A', correct: true }] })), ['choices']);
    assert.deepEqual(questionIssues(mc({ answers: [{ text: 'A', correct: true }, { text: 'B', correct: false }, { text: ' ', correct: false }] })), ['emptyChoice']);
    assert.deepEqual(questionIssues(mc({ answers: [{ text: 'A', correct: false }, { text: 'B', correct: false }] })), ['correct']);
    assert.deepEqual(questionIssues(mc({ answers: [{ text: 'A', correct: true }, { text: 'B', correct: true }] })), ['oneCorrect']);
    assert.deepEqual(questionIssues(mc({ single: false, answers: [{ text: 'A', correct: true }, { text: 'B', correct: true }] })), []);
  });

  test('other types', () => {
    assert.deepEqual(questionIssues({ type: 'truefalse', text: '', mark: 0, trueIsCorrect: true, answers: [] }), ['text', 'mark']);
    assert.deepEqual(questionIssues({ type: 'shortanswer', text: 'Q', mark: 1, answers: [{ text: ' ', correct: true }] }), ['answer']);
    assert.deepEqual(questionIssues({ type: 'numerical', text: 'Q', mark: 1, answers: [{ text: 'abc', correct: true }] }), ['number']);
    assert.deepEqual(questionIssues({ type: 'numerical', text: 'Q', mark: 1, answers: [{ text: '3,14', correct: true, tolerance: -1 }] }), ['tolerance']);
    assert.deepEqual(questionIssues({ type: 'essay' as never, text: 'Q', mark: 1, answers: [] }), ['type']);
  });

  test('problems are numbered per question', () => {
    assert.deepEqual(quizDraftProblems(draft({ questions: [mc(), mc({ text: '' })] })), ['question 2: text']);
  });
});

describe('grade fractions', () => {
  test('single answer: 1 for the right one', () => {
    assert.deepEqual(answerFractions(mc()), [1, 0]);
  });
  test('several answers: right ones share 1, wrong ones cost as much', () => {
    const q = mc({ single: false, answers: [{ text: 'A', correct: true }, { text: 'B', correct: true }, { text: 'C', correct: false }] });
    assert.deepEqual(answerFractions(q), [0.5, 0.5, -0.5]);
    const third = answerFractions(mc({ single: false, answers: [{ text: 'A', correct: true }, { text: 'B', correct: true }, { text: 'C', correct: true }] }));
    assert.deepEqual(third, [0.3333333, 0.3333333, 0.3333333]);
  });
  test('short answer / numerical: every listed answer is right', () => {
    assert.deepEqual(answerFractions({ type: 'shortanswer', text: 'Q', mark: 1, answers: [{ text: 'a', correct: false }, { text: 'b', correct: false }] }), [1, 1]);
  });
});

describe('text helpers', () => {
  test('parseDecimal accepts a French decimal comma', () => {
    assert.equal(parseDecimal('3,14'), 3.14);
    assert.equal(parseDecimal(' -2 '), -2);
    assert.ok(Number.isNaN(parseDecimal('3.1.4')));
    assert.ok(Number.isNaN(parseDecimal('')));
  });
  test('plain text <-> HTML round trip, escaped', () => {
    const text = 'Ligne 1\nLigne 2\n\n<b>Deux</b> & "trois"';
    const html = plainToHtml(text);
    assert.equal(html, '<p>Ligne 1<br>Ligne 2</p><p>&lt;b&gt;Deux&lt;/b&gt; &amp; &quot;trois&quot;</p>');
    assert.equal(htmlToPlain(html), text);
    assert.equal(plainToHtml('  \n\n '), '');
    assert.equal(htmlToPlain('<p>2+2&nbsp;?</p>'), '2+2 ?');
  });
});
