import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { assignmentIssues } from '@mc/types';
import { fromMoodleAssign, readAssignmentDraft, toMoodleAssign } from './assign-mapping.ts';

describe('assignment draft <-> local_mcauthoring', () => {
  const draft = readAssignmentDraft({
    sectionId: 's1',
    name: '  TP 2 <maquettes>  ',
    intro: 'Rendez vos maquettes.\n\nFormat : PDF.',
    allowSubmissionsFromDate: '2027-01-04T08:00:00.000Z',
    dueDate: '2027-01-11T22:59:00.000Z',
    cutoffDate: null,
    gradingDueDate: '2027-01-18T08:00:00.000Z',
    maxGrade: 20,
    onlineText: false,
    fileSubmissions: true,
    maxFiles: 3,
    maxFileBytes: 5 * 1024 * 1024,
    visible: false,
    extra: 'dropped',
  });

  test('reads and validates the body', () => {
    assert.equal(draft.sectionId, 's1');
    assert.equal(draft.name, 'TP 2 <maquettes>');
    assert.equal('extra' in draft, false);
    assert.deepEqual(assignmentIssues(draft), []);
  });

  test('wrong types become problems, not defaults', () => {
    const bad = readAssignmentDraft({ name: 3, maxGrade: '20', onlineText: false });
    assert.deepEqual(assignmentIssues(bad), ['name', 'dueDate', 'maxGrade', 'submissionTypes']);
    assert.equal(readAssignmentDraft({}).maxGrade, 20);
  });

  test('to Moodle: unix times, HTML instructions, escaped', () => {
    const m = toMoodleAssign(draft);
    assert.equal(m.name, 'TP 2 <maquettes>');
    assert.equal(m.intro, '<p>Rendez vos maquettes.</p><p>Format : PDF.</p>');
    assert.equal(m.allowsubmissionsfromdate, Date.parse('2027-01-04T08:00:00.000Z') / 1000);
    assert.equal(m.cutoffdate, 0);
    assert.deepEqual([m.onlinetext, m.file, m.maxfiles, m.maxbytes, m.visible], [false, true, 3, 5 * 1024 * 1024, false]);
  });

  test('unchanged instructions keep their Moodle HTML', () => {
    const html = '<p>Rendez vos <strong>maquettes</strong>.</p><p>Format : PDF.</p>';
    assert.equal(toMoodleAssign({ ...draft, intro: 'Rendez vos maquettes.\n\nFormat : PDF.' }, html).intro, html);
    assert.equal(toMoodleAssign({ ...draft, intro: 'Autre chose' }, html).intro, '<p>Autre chose</p>');
  });

  test('from Moodle: ISO dates, plain instructions, a scale shows as points', () => {
    const e = fromMoodleAssign(
      { ...toMoodleAssign(draft), grade: -2, hassubmissions: true },
      'm1',
      'a1',
    );
    assert.equal(e.moduleId, 'm1');
    assert.equal(e.assignmentId, 'a1');
    assert.equal(e.intro, 'Rendez vos maquettes.\n\nFormat : PDF.');
    assert.equal(e.dueDate, '2027-01-11T22:59:00.000Z');
    assert.equal(e.cutoffDate, null);
    assert.equal(e.maxGrade, 20);
    assert.equal(e.hasSubmissions, true);
  });
});
