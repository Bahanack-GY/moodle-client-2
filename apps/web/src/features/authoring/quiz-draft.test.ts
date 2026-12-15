import { describe, expect, it } from 'vitest';
import { changeType, draftProblems, emptyDraft, fromLocalInput, move, newQuestion, setCorrect, setSingle, toDto, toLocalInput } from './quiz-draft.ts';

describe('quiz editor draft helpers', () => {
  it('new questions start valid-shaped per type', () => {
    expect(newQuestion('multichoice').answers).toHaveLength(3);
    expect(newQuestion('multichoice').answers.filter((a) => a.correct)).toHaveLength(1);
    expect(newQuestion('truefalse')).toMatchObject({ trueIsCorrect: true, answers: [] });
    expect(newQuestion('numerical').answers[0]).toMatchObject({ tolerance: 0 });
  });

  it('changing type keeps the text, points and key', () => {
    const q = { ...newQuestion('multichoice'), text: 'Capitale ?', mark: 2 };
    const t = changeType(q, 'shortanswer');
    expect(t).toMatchObject({ key: q.key, text: 'Capitale ?', mark: 2, type: 'shortanswer' });
    expect(t.answers).toEqual([{ text: '', correct: true }]);
  });

  it('moves items up and down, clamped', () => {
    expect(move(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(move(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    const same = ['a', 'b'];
    expect(move(same, 0, -1)).toBe(same);
  });

  it('one right answer behaves like a radio; several toggle independently', () => {
    const q = newQuestion('multichoice');
    const single = setCorrect(q, 2, true);
    expect(single.answers.map((a) => a.correct)).toEqual([false, false, true]);
    const multi = setCorrect(setCorrect(setSingle(single, false), 0, true), 2, true);
    expect(multi.answers.map((a) => a.correct)).toEqual([true, false, true]);
    expect(setSingle(multi, true).answers.map((a) => a.correct)).toEqual([true, false, false]);
  });

  it('collects problems by question; locked quizzes only check settings', () => {
    const d = { ...emptyDraft(), questions: [newQuestion('truefalse'), { ...newQuestion('numerical'), text: 'x' }] };
    const p = draftProblems(d);
    expect(p.quiz).toEqual(['name']);
    expect(p.questions.get(d.questions[0]!.key)).toEqual(['text']);
    expect(p.questions.get(d.questions[1]!.key)).toEqual(['number']);
    expect(p.count).toBe(3);
    const locked = draftProblems({ ...d, name: 'Quiz', questions: [] }, true);
    expect(locked.count).toBe(0);
  });

  it('strips editor keys for the API', () => {
    const dto = toDto({ ...emptyDraft(), questions: [newQuestion('truefalse')] });
    expect(Object.keys(dto.questions[0]!)).not.toContain('key');
  });

  it('datetime-local round trip', () => {
    expect(toLocalInput(null)).toBe('');
    const iso = fromLocalInput('2027-01-15T08:30')!;
    expect(toLocalInput(iso)).toBe('2027-01-15T08:30');
    expect(fromLocalInput('')).toBeNull();
  });
});
