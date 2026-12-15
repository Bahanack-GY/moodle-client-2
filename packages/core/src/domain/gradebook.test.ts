import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildGradebook } from './gradebook.ts';

const base = {
  course: { id: 'c1', title: 'IHM' },
  assignments: [
    { id: 'a1', name: 'TP1', maxGrade: 20 },
    { id: 'a2', name: 'TP2', maxGrade: 100 },
  ],
  viewerMoodleUserId: 1,
};

describe('buildGradebook', () => {
  test('lists students only (not the teacher, not other teachers), sorted by name', () => {
    const book = buildGradebook({
      ...base,
      participants: [
        { moodleUserId: 1, fullname: 'Paul Ngono', roles: ['editingteacher'] },
        { moodleUserId: 9, fullname: 'Brigitte Essomba', roles: ['teacher'] },
        { moodleUserId: 3, fullname: 'Junior Fotso', roles: ['student'] },
        { moodleUserId: 2, fullname: 'Aïcha Mbarga', roles: ['student'] },
      ],
      grades: [],
    });
    assert.deepEqual(book.students.map((s) => s.name), ['Aïcha Mbarga', 'Junior Fotso']);
    assert.deepEqual(book.items.map((i) => [i.id, i.max]), [['a1', 20], ['a2', 100]]);
    assert.equal(book.students[0]!.total, null);
    assert.deepEqual(book.students[0]!.grades, { a1: null, a2: null });
  });

  test('total = mean of graded items normalised to /20; later attempts win', () => {
    const book = buildGradebook({
      ...base,
      participants: [{ moodleUserId: 2, fullname: 'Aïcha Mbarga', roles: ['student'] }],
      grades: [
        { assignmentId: 'a1', moodleUserId: 2, grade: 10 }, // attempt 1
        { assignmentId: 'a1', moodleUserId: 2, grade: 16 }, // attempt 2 wins -> 16/20
        { assignmentId: 'a2', moodleUserId: 2, grade: 50 }, // 50/100 -> 10/20
        { assignmentId: 'other', moodleUserId: 2, grade: 20 }, // not an item of this course: ignored
      ],
    });
    const s = book.students[0]!;
    assert.deepEqual(s.grades, { a1: 16, a2: 50 });
    assert.equal(s.total, 13);
  });
});

describe('buildContacts', () => {
  test('one entry per person across courses, teachers first, never the viewer', async () => {
    const { buildContacts } = await import('./gradebook.ts');
    const c = buildContacts(4, [
      { moodleUserId: 4, fullname: 'Aïcha Mbarga', roles: ['student'], courseShortName: 'IHM' },
      { moodleUserId: 5, fullname: 'Junior Fotso', roles: ['student'], courseShortName: 'IHM' },
      { moodleUserId: 3, fullname: 'Paul Ngono', roles: ['editingteacher'], courseShortName: 'IHM' },
      { moodleUserId: 3, fullname: 'Paul Ngono', roles: ['editingteacher'], courseShortName: 'GL' },
      { moodleUserId: 5, fullname: 'Junior Fotso', roles: ['student'], courseShortName: 'GL' },
    ]);
    assert.deepEqual(c.map((x) => [x.name, x.isTeacher, x.courses, x.conversationKey]), [
      ['Paul Ngono', true, ['IHM', 'GL'], 'dm:3:4'],
      ['Junior Fotso', false, ['IHM', 'GL'], 'dm:4:5'],
    ]);
  });
});
