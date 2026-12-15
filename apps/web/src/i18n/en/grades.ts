import type fr from '../fr/grades.ts';
import type { Messages } from '../types.ts';

const en: Messages<typeof fr> = {
  title: 'Grades',
  course: 'Course',
  summary: {
    label: 'Grade summary',
    average: 'Average /20',
    graded: 'Graded items',
    gradedValue: '{{n}}/{{m}}',
  },
  table: {
    caption: 'Grades for {{course}}',
    item: 'Item',
    grade: 'Grade',
    range: 'Range',
    percentage: 'Percentage',
    feedback: 'Feedback',
    total: 'Course total',
    range_value: '{{min}}–{{max}}',
    feedbackFor: 'Show feedback for {{item}}',
    feedbackTitle: 'Feedback',
  },
  card: {
    grade: 'Grade',
    range: 'Range',
    percentage: 'Percentage',
  },
  empty: 'No grades published for this course.',
  emptyTitle: 'No grades',
  noCourses: 'No courses yet.',
  savedAt: 'Grades saved on {{date}} at {{time}}.',
  teacher: {
    gridLabel: 'Gradebook for {{course}}',
    student: 'Student',
    total: 'Average /20',
    summary_one: '{{count}} grade published · {{students}} students',
    summary_other: '{{count}} grades published · {{students}} students',
    searchLabel: 'Search a student',
    searchPlaceholder: 'Student name…',
    group: 'Group',
    allGroups: 'All groups',
    exportCsv: 'Export CSV',
    exportDone: 'CSV file exported.',
    gradeLink: 'Grade {{item}} for {{student}}',
    readOnly: 'Read-only: grading happens in the assignment grading screen.',
    noStudents: 'No student matches this filter.',
    noGrade: 'Not graded yet',
    max: '/{{max}}',
  },
};
export default en;
