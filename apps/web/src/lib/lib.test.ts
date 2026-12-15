import { describe, expect, it } from 'vitest';
import { SubmissionState } from '@mc/types';
import { sanitizeHtml } from './sanitize.ts';
import { assignmentStatus, groupGrades, offlineByCourse } from './domain.ts';
import { selectRoutes, allRoutes } from '../mocks/index.ts';
import { parseDecimal } from './format.ts';

describe('sanitizeHtml', () => {
  it('strips scripts, handlers, styles and javascript: URLs; keeps safe markup', () => {
    const out = sanitizeHtml(
      '<p style="color:red" onclick="x()">Bonjour <strong>IHM</strong></p><script>alert(1)</script><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">x</a><a href="https://moodle.example/doc">doc</a>',
    );
    expect(out).toContain('<strong>IHM</strong>');
    expect(out).not.toMatch(/script|onerror|onclick|style=|javascript:/i);
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(sanitizeHtml('<img src="/pluginfile.php/1/a.png">')).toContain('alt=""');
  });
});

describe('domain helpers', () => {
  const sub = (state: SubmissionState, sync: 'synced' | 'pending' | 'conflict' = 'synced', grade: number | null = null) => ({
    id: 's', state, submissionText: '', grade, feedback: null, sync, updatedAt: '', files: [],
  });
  const future = new Date(Date.now() + 86_400_000).toISOString();
  const past = new Date(Date.now() - 86_400_000).toISOString();
  it('assignment status chips', () => {
    expect(assignmentStatus({ submission: null, dueDate: future })).toBe('notSubmitted');
    expect(assignmentStatus({ submission: null, dueDate: past })).toBe('overdue');
    expect(assignmentStatus({ submission: sub(SubmissionState.DRAFT), dueDate: future })).toBe('draft');
    expect(assignmentStatus({ submission: sub(SubmissionState.SUBMITTED, 'pending'), dueDate: future })).toBe('queued');
    expect(assignmentStatus({ submission: sub(SubmissionState.SUBMITTED), dueDate: past })).toBe('submitted');
    expect(assignmentStatus({ submission: sub(SubmissionState.GRADED, 'synced', 15.5), dueDate: past })).toBe('graded');
    expect(assignmentStatus({ submission: sub(SubmissionState.SUBMITTED, 'conflict'), dueDate: future })).toBe('failed');
  });
  it('grades grouping + course offline state', () => {
    const g = groupGrades([
      { id: '1', courseId: 'c', courseTitle: 'C', itemName: 'Cat', itemType: 'category', grade: null, maxGrade: null, percentage: null, feedback: null },
      { id: '2', courseId: 'c', courseTitle: 'C', itemName: 'TP', itemType: 'assign', grade: 15, maxGrade: 20, percentage: 75, feedback: null },
      { id: '3', courseId: 'c', courseTitle: 'C', itemName: 'Exam', itemType: 'manual', grade: null, maxGrade: 20, percentage: null, feedback: null },
    ]);
    expect(g[0]).toMatchObject({ gradedCount: 1, totalCount: 2, average: 15 });
    const off = offlineByCourse([
      { id: 'a', filename: 'a', mimeType: null, fileSize: 10, courseId: 'c', courseTitle: 'C', moduleName: null, downloaded: true },
      { id: 'b', filename: 'b', mimeType: null, fileSize: 10, courseId: 'c', courseTitle: 'C', moduleName: null, downloaded: false },
    ]);
    expect(off.get('c')).toMatchObject({ state: 'partial', files: 1, totalFiles: 2, bytes: 10 });
  });
  it('parseDecimal accepts French commas', () => {
    expect(parseDecimal('15,5')).toBe(15.5);
    expect(parseDecimal('abc')).toBeNaN();
  });
});

describe('mock selection (VITE_MOCK_API)', () => {
  it('all / none / groups / single endpoints / exclusions', () => {
    expect(selectRoutes(undefined)).toHaveLength(allRoutes.length);
    expect(selectRoutes('none')).toHaveLength(0);
    expect(selectRoutes('courses').every((r) => r.group === 'courses')).toBe(true);
    const noAuth = selectRoutes('all,-auth,-health');
    expect(noAuth.some((r) => r.group === 'auth' || r.group === 'health')).toBe(false);
    expect(noAuth.length).toBeGreaterThan(10);
    expect(selectRoutes('GET /courses').map((r) => r.key)).toEqual(['GET /courses']);
    expect(selectRoutes('all,-GET /courses/:id').some((r) => r.key === 'GET /courses/:id')).toBe(false);
  });
});
