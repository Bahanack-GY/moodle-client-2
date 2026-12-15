import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { AdminCourseDto, CourseMemberDto, CourseMemberRole, MoodlePersonDto } from '@mc/types';
import { Delete02Icon, Mortarboard02Icon, TeacherIcon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Button } from '../../components/ui/button.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Avatar, Segmented, Skeleton } from '../../components/ui/misc.tsx';
import { ConfirmDialog, Dialog, SheetContent } from '../../components/ui/overlay.tsx';
import { AdminError, SuperOnlyNote, useAdminRole, useNoteId } from './shared.tsx';
import { PeopleSearch } from './PeopleSearch.tsx';

/** Who teaches / follows one course, and (SUPERADMIN) adding or removing people. */
export function CourseMembersSheet({ course, onOpenChange }: { course: AdminCourseDto | null; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={course !== null} onOpenChange={onOpenChange}>
      {course && <MembersBody course={course} />}
    </Dialog>
  );
}

function MembersBody({ course }: { course: AdminCourseDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { isSuper } = useAdminRole();
  const noteId = useNoteId();
  const [role, setRole] = useState<CourseMemberRole>('TEACHER');
  const [removing, setRemoving] = useState<CourseMemberDto | null>(null);
  const key = qk.admin(`members:${course.moodleId}`);
  const members = useQuery({ queryKey: key, queryFn: () => endpoints.admin.courseMembers(course.moodleId) });

  const refresh = async (list?: CourseMemberDto[]) => {
    if (list) qc.setQueryData(key, list);
    await qc.invalidateQueries({ queryKey: qk.admin('courses') });
  };

  const enrol = useMutation({
    mutationFn: (p: MoodlePersonDto) => endpoints.admin.enrol(course.moodleId, { moodleUserIds: [p.moodleUserId], role }),
    onSuccess: async (list, p) => {
      toast.success(t(role === 'TEACHER' ? 'admin.members.addedTeacher' : 'admin.members.addedStudent', { name: p.name }));
      await refresh(list);
    },
  });
  const unenrol = useMutation({
    mutationFn: (m: CourseMemberDto) => endpoints.admin.unenrol(course.moodleId, m.moodleUserId),
    onSuccess: async (_r, m) => {
      toast.success(t('admin.members.removed', { name: m.name }));
      setRemoving(null);
      qc.setQueryData<CourseMemberDto[]>(key, (xs) => xs?.filter((x) => x.moodleUserId !== m.moodleUserId));
      await refresh();
    },
  });

  const list = members.data ?? [];
  const teachers = list.filter((m) => m.role === 'TEACHER');
  const students = list.filter((m) => m.role === 'STUDENT');
  const enrolled = new Set(list.map((m) => m.moodleUserId));

  const group = (title: string, icon: typeof TeacherIcon, rows: CourseMemberDto[], empty: string) => (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="flex items-center gap-2 text-subsection">
        <Icon icon={icon} size={20} className="text-primary" />
        {title}
        <span className="text-caption font-semibold text-muted-foreground tabular-nums">{rows.length}</span>
      </h3>
      {rows.length === 0 ? (
        <p className="text-body-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col rounded-xl border border-border">
          {rows.map((m) => (
            <li key={m.moodleUserId} className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-b-0">
              <Avatar name={m.name} size={32} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body-sm font-semibold">{m.name}</span>
                {m.email && <span className="truncate text-caption text-muted-foreground">{m.email}</span>}
              </div>
              {isSuper && (
                <Button variant="ghost" size="icon" aria-label={t('admin.members.removeName', { name: m.name })} onClick={() => setRemoving(m)}>
                  <Icon icon={Delete02Icon} size={18} />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <SheetContent side="right" title={course.fullname} className="w-[min(28rem,calc(100vw-1.5rem))]">
      <p className="-mt-3 text-caption text-muted-foreground">
        {course.shortname} · {t('admin.members.moodleId', { id: course.moodleId })}
      </p>
      {members.isPending ? (
        <div aria-busy="true" className="flex flex-col gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : members.isError ? (
        <AdminError error={members.error} />
      ) : (
        <>
          {group(t('admin.members.teachers'), TeacherIcon, teachers, t('admin.members.noTeachers'))}
          {group(t('admin.members.students'), Mortarboard02Icon, students, t('admin.members.noStudents'))}
        </>
      )}

      <section aria-label={t('admin.members.addTitle')} className="mt-2 flex flex-col gap-3 border-t border-border pt-4">
        <h3 className="text-subsection">{t('admin.members.addTitle')}</h3>
        {isSuper ? (
          <>
            <Segmented
              label={t('admin.members.addAs')}
              value={role}
              onChange={setRole}
              options={[
                { value: 'TEACHER', label: t('admin.members.asTeacher'), icon: TeacherIcon },
                { value: 'STUDENT', label: t('admin.members.asStudent'), icon: Mortarboard02Icon },
              ]}
            />
            <AdminError error={enrol.error} />
            <PeopleSearch
              label={t(role === 'TEACHER' ? 'admin.members.findTeacher' : 'admin.members.findStudent')}
              exclude={enrolled}
              busyId={enrol.isPending ? (enrol.variables?.moodleUserId ?? null) : null}
              onPick={(p) => enrol.mutate(p)}
            />
          </>
        ) : (
          <SuperOnlyNote id={noteId} />
        )}
      </section>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => {
          if (!o) {
            setRemoving(null);
            unenrol.reset();
          }
        }}
        title={t('admin.members.confirmTitle')}
        description={removing ? t('admin.members.confirmBody', { name: removing.name, course: course.fullname }) : undefined}
        confirmLabel={t('admin.members.remove')}
        destructive
        busy={unenrol.isPending}
        onConfirm={() => removing && unenrol.mutate(removing)}
      >
        <AdminError error={unenrol.error} />
      </ConfirmDialog>
    </SheetContent>
  );
}
