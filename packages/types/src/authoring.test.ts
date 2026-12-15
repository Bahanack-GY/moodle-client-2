import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  answerFractions,
  assignmentIssues,
  type AssignmentDraftDto,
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

describe('assignment draft validation', () => {
  const a = (over: Partial<AssignmentDraftDto> = {}): AssignmentDraftDto => ({
    name: 'TP', intro: '', allowSubmissionsFromDate: '2027-01-01T08:00:00.000Z', dueDate: '2027-01-08T08:00:00.000Z', cutoffDate: null,
    gradingDueDate: null, maxGrade: 20, onlineText: true, fileSubmissions: false, maxFiles: 1, maxFileBytes: 0, visible: true, ...over,
  });

  test('a complete draft has no problems', () => {
    assert.deepEqual(assignmentIssues(a()), []);
    assert.deepEqual(assignmentIssues(a({ allowSubmissionsFromDate: null })), []);
  });

  test('name, due date and submission types are required', () => {
    assert.deepEqual(assignmentIssues(a({ name: '  ', dueDate: null, onlineText: false })), ['name', 'dueDate', 'submissionTypes']);
  });

  test('dates must be in order (like Moodle: due after opening, cut-off and grading not before the due date)', () => {
    assert.deepEqual(assignmentIssues(a({ dueDate: '2027-01-01T08:00:00.000Z' })), ['dates']);
    assert.deepEqual(assignmentIssues(a({ cutoffDate: '2027-01-07T08:00:00.000Z' })), ['cutoffDate']);
    assert.deepEqual(assignmentIssues(a({ cutoffDate: '2027-01-08T08:00:00.000Z', gradingDueDate: '2027-01-02T08:00:00.000Z' })), ['gradingDueDate']);
  });

  test('grade and file limits', () => {
    assert.deepEqual(assignmentIssues(a({ maxGrade: 0 })), ['maxGrade']);
    assert.deepEqual(assignmentIssues(a({ maxGrade: 101 })), ['maxGrade']);
    // File limits only matter with file submissions.
    assert.deepEqual(assignmentIssues(a({ maxFiles: 0 })), []);
    assert.deepEqual(assignmentIssues(a({ fileSubmissions: true, maxFiles: 0, maxFileBytes: -1 })), ['maxFiles', 'maxFileBytes']);
    assert.deepEqual(assignmentIssues(a({ onlineText: false, fileSubmissions: true, maxFiles: 3, maxFileBytes: 5 * 1024 * 1024 })), []);
  });
});
