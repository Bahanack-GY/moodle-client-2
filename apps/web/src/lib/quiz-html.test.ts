import { describe, expect, it } from 'vitest';
import { trueFalseHtml, multichoiceHtml } from '../mocks/data/quizzes.ts';
import {
  collectAnswers,
  isAnswerField,
  isSlotAnswered,
  mergeSlotAnswers,
  restoreAnswers,
  sanitizeQuizHtml,
  slotOf,
} from './quiz-html.ts';

function mount(html: string) {
  const div = document.createElement('div');
  div.innerHTML = sanitizeQuizHtml(html);
  document.body.appendChild(div);
  return div;
}

describe('sanitizeQuizHtml', () => {
  it('keeps radios, labels, fieldset/legend and names; drops script, handlers, forms and actions', () => {
    const html = `<form action="https://evil.example/steal" method="post">${trueFalseHtml(12, 1, 'Énoncé')}<input type="submit" value="Envoyer" formaction="https://evil.example"><button onclick="x()">Go</button><iframe src="https://evil.example"></iframe><p style="color:red" onmouseover="x()">texte</p></form>`;
    const out = sanitizeQuizHtml(html);
    expect(out).toContain('type="radio"');
    expect(out).toContain('name="q12:1_answer"');
    expect(out).toContain('for="q12:1_answertrue"');
    expect(out).toContain('<fieldset');
    expect(out).toContain('<legend');
    expect(out).toContain('name="q12:1_:sequencecheck"');
    expect(out).not.toMatch(/<form|<script|<iframe|<button|onclick|onmouseover|style=|action=|formaction|type="submit"|piraté/i);
  });

  it('keeps multichoice markup with aria-labelledby answer labels', () => {
    const out = sanitizeQuizHtml(multichoiceHtml(12, 2, 'Question ?', ['A', 'B']));
    expect(out).toContain('aria-labelledby="q12:2_answer0_label"');
    expect(out).toContain('id="q12:2_answer0_label"');
    expect(out).toContain('class="answernumber"');
  });

  it('does not affect the course-summary sanitiser', async () => {
    const { sanitizeHtml } = await import('./sanitize.ts');
    expect(sanitizeHtml('<input type="radio" name="q1:1_answer">')).not.toContain('<input');
  });
});

describe('answers', () => {
  it('only real answer fields count', () => {
    expect(isAnswerField('q12:1_answer')).toBe(true);
    expect(isAnswerField('q12:1_:sequencecheck')).toBe(false);
    expect(isAnswerField('q12:1_:flagged')).toBe(false);
    expect(isAnswerField('sesskey')).toBe(false);
    expect(slotOf('q12:3_answer')).toBe(3);
  });

  it('collects the checked radio, skipping :sequencecheck / :flagged', () => {
    const root = mount(trueFalseHtml(12, 1, 'x'));
    expect(collectAnswers(root)).toEqual([]);
    (root.querySelector('input[value="0"][type="radio"]') as HTMLInputElement).checked = true;
    expect(collectAnswers(root)).toEqual([{ name: 'q12:1_answer', value: '0' }]);
  });

  it('restores saved answers into the DOM', () => {
    const root = mount(multichoiceHtml(12, 2, 'x', ['A', 'B', 'C']));
    restoreAnswers(root, [{ name: 'q12:2_answer', value: '2' }, { name: 'q12:2_:sequencecheck', value: '9' }]);
    const checked = root.querySelector<HTMLInputElement>('input[type="radio"]:checked');
    expect(checked?.value).toBe('2');
    // Moodle's hidden sequencecheck is never overwritten by us.
    expect(root.querySelector<HTMLInputElement>('input[name="q12:2_:sequencecheck"]')?.value).toBe('1');
  });

  it('answered detection and per-slot merge', () => {
    const all = [{ name: 'q12:1_answer', value: '1' }];
    expect(isSlotAnswered(all, 1)).toBe(true);
    expect(isSlotAnswered(all, 2)).toBe(false);
    expect(isSlotAnswered([{ name: 'q12:4_choice0', value: '0' }], 4)).toBe(false);
    const merged = mergeSlotAnswers(all, 2, [{ name: 'q12:2_answer', value: '0' }]);
    expect(merged).toHaveLength(2);
    expect(mergeSlotAnswers(merged, 1, [])).toEqual([{ name: 'q12:2_answer', value: '0' }]);
  });
});
