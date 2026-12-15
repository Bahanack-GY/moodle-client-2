import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fromMoodleQuiz, readQuizDraft, toMoodleQuiz } from './quiz-mapping.ts';

describe('quiz draft <-> local_mcauthoring', () => {
  const draft = readQuizDraft({
    sectionId: 's1',
    name: '  Quiz <test>  ',
    intro: 'Bonne chance',
    timeOpen: '2026-12-20T08:00:00.000Z',
    timeClose: null,
    timeLimitMin: 15,
    attempts: 2,
    maxGrade: 20,
    visible: false,
    extra: 'dropped',
    questions: [
      { type: 'multichoice', text: 'Lesquels ?', mark: 2, single: false, answers: [{ text: 'A & B', correct: true }, { text: ' ', correct: false }, { text: 'C', correct: false }, { text: 'D', correct: true }] },
      { type: 'truefalse', text: 'Vrai ?', mark: 1, trueIsCorrect: false, answers: [] },
      { type: 'shortanswer', text: 'Capitale', mark: 1, answers: [{ text: ' Yaoundé ', correct: true }] },
      { type: 'numerical', text: 'Pi', mark: 1, answers: [{ text: '3,14', correct: true, tolerance: -0.01 }] },
    ],
  });

  test('reads only known fields, with types fixed', () => {
    assert.equal(draft.sectionId, 's1');
    assert.equal(draft.name, 'Quiz <test>');
    assert.equal((draft as unknown as Record<string, unknown>).extra, undefined);
    assert.equal(readQuizDraft({ questions: [{ type: 'essay' }] }).questions[0]!.type, 'invalid');
    assert.equal(readQuizDraft(null).name, '');
  });

  test('maps to the plugin: HTML, seconds, unix times, fractions, empty choices dropped', () => {
    const m = toMoodleQuiz(draft);
    assert.equal(m.intro, '<p>Bonne chance</p>');
    assert.equal(m.timeopen, Date.parse('2026-12-20T08:00:00.000Z') / 1000);
    assert.equal(m.timeclose, 0);
    assert.equal(m.timelimit, 900);
    assert.equal(m.visible, false);
    assert.deepEqual(m.questions[0]!.answers.map((a) => [a.text, a.fraction]), [['A &amp; B', 0.5], ['C', -0.5], ['D', 0.5]]);
    assert.equal(m.questions[0]!.single, false);
    assert.equal(m.questions[1]!.trueiscorrect, false);
    assert.deepEqual(m.questions[2]!.answers, [{ text: 'Yaoundé', fraction: 1, tolerance: 0 }]);
    assert.deepEqual(m.questions[3]!.answers, [{ text: '3.14', fraction: 1, tolerance: 0.01 }]);
  });

  test('round trip through what get_quiz returns', () => {
    const m = toMoodleQuiz(draft);
    const back = fromMoodleQuiz({ ...m, hasattempts: false }, 'mod-1');
    assert.equal(back.moduleId, 'mod-1');
    assert.equal(back.locked, false);
    assert.equal(back.timeLimitMin, 15);
    assert.equal(back.timeOpen, '2026-12-20T08:00:00.000Z');
    assert.equal(back.timeClose, null);
    assert.equal(back.intro, 'Bonne chance');
    assert.deepEqual(back.questions[0]!.answers, [{ text: 'A & B', correct: true }, { text: 'C', correct: false }, { text: 'D', correct: true }]);
    assert.equal(back.questions[1]!.trueIsCorrect, false);
    assert.deepEqual(back.questions[3]!.answers, [{ text: '3.14', correct: true, tolerance: 0.01 }]);
  });

  test('attempts or questions made in Moodle lock the question list', () => {
    const m = toMoodleQuiz(draft);
    assert.equal(fromMoodleQuiz({ ...m, hasattempts: true }, 'x').locked, true);
    const mixed = fromMoodleQuiz({ ...m, hasattempts: false, questions: [...m.questions, { qtype: 'essay', text: '<p>E</p>', mark: 1, single: true, trueiscorrect: true, answers: [] }] }, 'x');
    assert.equal(mixed.locked, true);
    assert.equal(mixed.unsupported, 1);
    assert.equal(mixed.questions.length, 4);
  });
});
