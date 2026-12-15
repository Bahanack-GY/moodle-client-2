/** Markup captured from the real Moodle 5 dev stack (trimmed). */
import { describe, expect, it } from 'vitest';
import { collectAnswers, sanitizeQuizHtml } from './quiz-html.ts';

const REAL_MULTICHOICE = `<div id="question-13-2" class="que multichoice deferredfeedback notyetanswered"><div class="info"><h3 class="no">Question <span class="qno">2</span></h3><div class="questionflag editable"><input type="hidden" name="q13:2_:flagged" value="0" /><input type="checkbox" id="q13:2_:flaggedcheckbox" name="q13:2_:flagged" value="1" /><label id="q13:2_:flaggedlabel" for="q13:2_:flaggedcheckbox"><img src="http://localhost:8080/theme/image.php/boost/core/1/i/unflagged" alt="" class="questionflagimage" /><span>Flag question</span></label></div></div><div class="content"><div class="formulation clearfix"><h4 class="accesshide">Question text</h4><input type="hidden" name="q13:2_:sequencecheck" value="1" /><div class="qtext" id="q13:2_qtext"><div class="clearfix">Quelle heuristique vise à empêcher les erreurs ?</div></div><fieldset class="ablock no-overflow visual-scroll-x" aria-describedby="q13:2_qtext"><legend class="prompt h6 fw-normal visually-hidden"><span class="visually-hidden">Question 2</span> Answer</legend><div class="answer"><div class="r0"><input type="radio" name="q13:2_answer" value="0" id="q13:2_answer0" aria-labelledby="q13:2_answer0_label" /><div class="d-flex w-auto" id="q13:2_answer0_label" data-region="answer-label"><span class="answernumber">a. </span><div class="flex-fill ms-1">Prévention des erreurs</div></div></div></div><div id="q13:2_clearchoice" class="qtype_multichoice_clearchoice visually-hidden" aria-hidden="true"><input type="radio" name="q13:2_answer" id="q13:2_answer-1" value="-1" class="visually-hidden" aria-hidden="true" checked="checked" /><label for="q13:2_answer-1"><a tabindex="-1" role="button" class="btn btn-link ms-3 mt-n1" href="#">Clear my choice</a></label></div></fieldset></div></div></div><script>var require = {};</script><script src="http://localhost:8080/lib/requirejs/require.min.js"></script>`;

describe('real Moodle quiz markup', () => {
  it('drops scripts, the flag block (host image) and the hidden "clear my choice" radio', () => {
    const html = sanitizeQuizHtml(REAL_MULTICHOICE);
    expect(html).not.toMatch(/<script|require\.min|questionflag|Flag question|localhost:8080|clearchoice|Clear my choice/);
    expect(html).toContain('name="q13:2_answer"');
    expect(html).toContain('Prévention des erreurs');
    const div = document.createElement('div');
    div.innerHTML = html;
    // Nothing pre-selected once the -1 radio is gone; sequencecheck never collected.
    expect(collectAnswers(div)).toEqual([]);
    (div.querySelector('#q13\\:2_answer0') as HTMLInputElement).checked = true;
    expect(collectAnswers(div)).toEqual([{ name: 'q13:2_answer', value: '0' }]);
  });
});
