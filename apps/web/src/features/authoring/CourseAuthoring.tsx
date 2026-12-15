/**
 * Teacher authoring on the course page (ADR-011): "Ajouter du contenu" per
 * section (a small chooser, then one short form), "Ajouter une section", and
 * a menu per item and per section (rename, show / hide, delete). Online only:
 * offline, every control stays visible but disabled with the reason.
 */
import { useRef, useState, type DragEvent, type FormEvent, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { ModuleDto, SectionDto } from '@mc/types';
import {
  Add01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  Delete02Icon,
  DragDropIcon,
  MoreVerticalIcon,
  PencilEdit02Icon,
  Quiz01Icon,
  ViewIcon,
  ViewOffSlashIcon,
} from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { errorMessage } from '../../api/errors.ts';
import { Button } from '../../components/ui/button.tsx';
import { Checkbox, FieldError, TextArea, TextField } from '../../components/ui/field.tsx';
import { Icon, Spinner, type IconSvg } from '../../components/ui/icon.tsx';
import { Chip } from '../../components/ui/misc.tsx';
import { ConfirmDialog, Dialog, DialogContent, DialogFooter, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Tooltip } from '../../components/ui/overlay.tsx';
import { formatBytes } from '../../lib/format.ts';
import { cn } from '../../lib/utils.ts';
import { fileIcon, moduleIcon } from '../courses/files.tsx';
import { useAfterAuthoring } from './useAuthoring.ts';

const MAX_FILES = 10;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** A control that explains why it can't be used (offline, plugin missing) instead of disappearing. */
function Gate({ reason, children }: { reason: string | null; children: ReactElement }) {
  return reason ? <Tooltip content={reason}>{children}</Tooltip> : children;
}

function ErrorLine({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  return (
    <p role="alert" className="rounded-lg bg-destructive-subtle p-3 text-body-sm text-destructive-subtle-foreground">
      {errorMessage(t, error)}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Add a section
// ---------------------------------------------------------------------------
export function AddSectionButton({ courseId, block }: { courseId: string; block: string | null }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Gate reason={block}>
        <Button variant="outline" aria-disabled={block ? true : undefined} onClick={block ? undefined : () => setOpen(true)}>
          <Icon icon={Add01Icon} size={18} />
          {t('authoring.addSection')}
        </Button>
      </Gate>
      <NameDialog
        open={open}
        onOpenChange={setOpen}
        title={t('authoring.addSection')}
        label={t('authoring.form.sectionName')}
        initial=""
        submitLabel={t('authoring.form.add')}
        busyLabel={t('authoring.form.adding')}
        courseId={courseId}
        run={(name) => endpoints.authoring.addSection(courseId, name)}
        done={t('authoring.toast.sectionAdded')}
      />
    </>
  );
}

/** One-field dialog: new section, rename. */
function NameDialog({
  open,
  onOpenChange,
  title,
  label,
  initial,
  submitLabel,
  busyLabel,
  courseId,
  run,
  done,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  label: string;
  initial: string;
  submitLabel: string;
  busyLabel: string;
  courseId: string;
  run: (name: string) => Promise<unknown>;
  done: string;
}) {
  const { t } = useTranslation();
  const after = useAfterAuthoring();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: run,
    onSuccess: async () => {
      await after(courseId);
      toast.success(done);
      onOpenChange(false);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError(t('authoring.form.required'));
    m.mutate(name.trim());
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) {
          setName(initial);
          setError(null);
          m.reset();
        }
        onOpenChange(o);
      }}
    >
      <DialogContent title={title}>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <TextField
            label={label}
            value={name}
            maxLength={255}
            autoFocus
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            error={error}
            readOnly={m.isPending}
          />
          <ErrorLine error={m.error} />
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={m.isPending} aria-busy={m.isPending || undefined}>
              {m.isPending && <Spinner size={18} />}
              {m.isPending ? busyLabel : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Add content to a section
// ---------------------------------------------------------------------------
type Kind = 'page' | 'file' | 'url' | 'label' | 'quiz' | 'assign';
const KINDS: { kind: Kind; icon: IconSvg }[] = [
  { kind: 'page', icon: moduleIcon('page') },
  { kind: 'file', icon: moduleIcon('resource') },
  { kind: 'url', icon: moduleIcon('url') },
  { kind: 'label', icon: moduleIcon('label') },
  { kind: 'quiz', icon: Quiz01Icon },
  { kind: 'assign', icon: moduleIcon('assign') },
];

export function AddContentButton({ courseId, section, sectionName, block }: { courseId: string; section: SectionDto; sectionName: string; block: string | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Exclude<Kind, 'quiz' | 'assign'> | null>(null);

  const close = () => {
    setOpen(false);
    setKind(null);
  };
  const choose = (k: Kind) => {
    if (k === 'quiz' || k === 'assign') {
      // Both have their own editor page.
      setOpen(false);
      void navigate(`/courses/${encodeURIComponent(courseId)}/${k === 'quiz' ? 'quizzes' : 'assignments'}/new?section=${encodeURIComponent(section.id)}`);
    } else setKind(k);
  };

  return (
    <>
      <Gate reason={block}>
        <Button variant="secondary" aria-disabled={block ? true : undefined} onClick={block ? undefined : () => setOpen(true)}>
          <Icon icon={Add01Icon} size={18} />
          {t('authoring.addContent')}
        </Button>
      </Gate>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setKind(null);
        }}
      >
        <DialogContent
          title={kind ? t(`authoring.chooser.${kind}`) : t('authoring.addContent')}
          description={t('authoring.addContentIn', { section: sectionName })}
          size="md"
        >
          {!kind ? (
            <ul aria-label={t('authoring.chooser.ask')} className="flex flex-col gap-1">
              {KINDS.map(({ kind: k, icon }) => (
                <li key={k}>
                  <button
                    type="button"
                    onClick={() => choose(k)}
                    className="grid min-h-16 w-full grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-2 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                      <Icon icon={icon} />
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="text-body font-semibold">{t(`authoring.chooser.${k}`)}</span>
                      <span className="text-caption text-muted-foreground">{t(`authoring.chooser.${k}Hint`)}</span>
                    </span>
                    <Icon icon={ArrowRight01Icon} className="me-2 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          ) : kind === 'file' ? (
            <FilesForm courseId={courseId} sectionId={section.id} onBack={() => setKind(null)} onDone={close} />
          ) : (
            <ContentForm kind={kind} courseId={courseId} sectionId={section.id} onBack={() => setKind(null)} onDone={close} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function FormFooter({ onBack, busy }: { onBack: () => void; busy: boolean }) {
  const { t } = useTranslation();
  return (
    <DialogFooter>
      <Button variant="outline" onClick={onBack} disabled={busy}>
        <Icon icon={ArrowLeft01Icon} size={18} />
        {t('authoring.form.back')}
      </Button>
      <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
        {busy ? <Spinner size={18} /> : <Icon icon={Add01Icon} size={18} />}
        {busy ? t('authoring.form.adding') : t('authoring.form.add')}
      </Button>
    </DialogFooter>
  );
}

function ContentForm({ kind, courseId, sectionId, onBack, onDone }: { kind: 'page' | 'url' | 'label'; courseId: string; sectionId: string; onBack: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const after = useAfterAuthoring();
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [url, setUrl] = useState('');
  const [visible, setVisible] = useState(true);
  const [errors, setErrors] = useState<{ name?: string; content?: string; url?: string }>({});
  const m = useMutation({
    mutationFn: () => endpoints.authoring.addContent(courseId, { sectionId, type: kind, name: name.trim(), content, url: url.trim(), visible }),
    onSuccess: async () => {
      await after(courseId);
      toast.success(t('authoring.toast.added'));
      onDone();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const req = t('authoring.form.required');
    const next: typeof errors = {};
    if (kind !== 'label' && !name.trim()) next.name = req;
    if (kind !== 'url' && !content.trim()) next.content = req;
    if (kind === 'url' && !/^https?:\/\/\S+\.\S+$/i.test(url.trim())) next.url = url.trim() ? t('authoring.form.invalidUrl') : req;
    setErrors(next);
    if (Object.keys(next).length === 0) m.mutate();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {kind !== 'label' && (
        <TextField label={t('authoring.form.title')} value={name} maxLength={255} autoFocus onChange={(e) => setName(e.target.value)} error={errors.name} readOnly={m.isPending} required />
      )}
      {kind === 'url' && (
        <TextField
          label={t('authoring.form.url')}
          type="url"
          inputMode="url"
          placeholder="https://"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          error={errors.url}
          readOnly={m.isPending}
          required
        />
      )}
      {kind !== 'url' && (
        <TextArea
          label={kind === 'label' ? t('authoring.module.textLabel') : t('authoring.form.content')}
          description={t('authoring.form.contentHint')}
          value={content}
          autoFocus={kind === 'label'}
          rows={kind === 'page' ? 8 : 4}
          onChange={(e) => setContent(e.target.value)}
          error={errors.content}
          readOnly={m.isPending}
          required
        />
      )}
      <Checkbox label={t('authoring.form.visible')} checked={visible} onChange={(e) => setVisible(e.target.checked)} disabled={m.isPending} />
      <ErrorLine error={m.error} />
      <FormFooter onBack={onBack} busy={m.isPending} />
    </form>
  );
}

function FilesForm({ courseId, sectionId, onBack, onDone }: { courseId: string; sectionId: string; onBack: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const after = useAfterAuthoring();
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [title, setTitle] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const m = useMutation({
    mutationFn: () => endpoints.authoring.addFiles(courseId, sectionId, files, files.length === 1 ? title.trim() || undefined : undefined),
    onSuccess: async () => {
      await after(courseId);
      toast.success(t('authoring.toast.filesAdded', { count: files.length }));
      onDone();
    },
  });

  const add = (list: FileList) => {
    const out: string[] = [];
    const next = [...files];
    for (const f of Array.from(list)) {
      if (f.size > MAX_FILE_BYTES) out.push(t('authoring.form.fileTooBig', { name: f.name }));
      else if (next.length >= MAX_FILES) {
        out.push(t('authoring.form.tooManyFiles'));
        break;
      } else if (!next.some((x) => x.name === f.name && x.size === f.size)) next.push(f);
    }
    setFiles(next);
    setProblems(out);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (!m.isPending && e.dataTransfer.files.length) add(e.dataTransfer.files);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!files.length) return setProblems([t('authoring.form.noFiles')]);
    m.mutate();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={cn('flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-border-strong p-6 text-center', dragOver && 'border-primary bg-primary-subtle')}
      >
        <Icon icon={DragDropIcon} size={32} className="text-muted-foreground" />
        <p className="text-body-sm">
          {t('authoring.form.dropzone')}{' '}
          <Button variant="link" className="inline min-h-0 px-0 font-bold" aria-label={t('authoring.form.browseLabel')} onClick={() => inputRef.current?.click()} disabled={m.isPending}>
            {t('authoring.form.browse')}
          </Button>
        </p>
        <p className="text-caption text-muted-foreground">{t('authoring.form.filesHint')}</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          tabIndex={-1}
          aria-label={t('authoring.form.browseLabel')}
          data-testid="authoring-file-input"
          onChange={(e) => {
            if (e.target.files) add(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      {files.length > 0 && (
        <ul aria-label={t('authoring.form.files')} className="flex flex-col gap-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${f.size}`} className="grid min-h-14 grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-muted">
              <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                <Icon icon={fileIcon(f.type || null, f.name)} />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-body-sm font-semibold">{f.name}</span>
                <span className="text-caption text-muted-foreground">{formatBytes(f.size)}</span>
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('authoring.form.removeFile', { name: f.name })}
                onClick={() => setFiles(files.filter((_, j) => j !== i))}
                disabled={m.isPending}
              >
                <Icon icon={Cancel01Icon} size={18} />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {files.length === 1 && (
        <TextField
          label={t('authoring.form.fileTitle')}
          description={t('authoring.form.fileTitleHint')}
          value={title}
          maxLength={255}
          onChange={(e) => setTitle(e.target.value)}
          readOnly={m.isPending}
        />
      )}
      <div aria-live="polite" className="flex flex-col gap-1">
        {problems.map((p, i) => (
          <FieldError key={i} id={`authoring-file-err-${i}`}>
            {p}
          </FieldError>
        ))}
      </div>
      <ErrorLine error={m.error} />
      <FormFooter onBack={onBack} busy={m.isPending} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Item and section menus
// ---------------------------------------------------------------------------
function MenuButton({ label, block, children }: { label: string; block: string | null; children: React.ReactNode }) {
  const trigger = (
    <Button variant="ghost" size="icon" aria-label={label} aria-disabled={block ? true : undefined}>
      <Icon icon={MoreVerticalIcon} />
    </Button>
  );
  if (block) return <Gate reason={block}>{trigger}</Gate>;
  return (
    <Menu>
      <MenuTrigger asChild>{trigger}</MenuTrigger>
      <MenuContent>{children}</MenuContent>
    </Menu>
  );
}

export function ModuleActions({ courseId, module, title, block }: { courseId: string; module: ModuleDto; title: string; block: string | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const after = useAfterAuthoring();
  const [rename, setRename] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const visibility = useMutation({
    mutationFn: (visible: boolean) => endpoints.authoring.updateModule(module.id, { visible }),
    onSuccess: async (_r, visible) => {
      await after(courseId);
      toast.success(visible ? t('authoring.toast.shown') : t('authoring.toast.hidden'));
    },
    onError: (e) => toast.error(errorMessage(t, e)),
  });
  const remove = useMutation({
    mutationFn: () => endpoints.authoring.deleteModule(module.id),
    onSuccess: async () => {
      await after(courseId);
      toast.success(t('authoring.toast.deleted'));
      setConfirmDelete(false);
    },
    onError: (e) => {
      toast.error(errorMessage(t, e));
      setConfirmDelete(false);
    },
  });
  const renamable = module.modType !== 'label';
  return (
    <span className="flex shrink-0 items-center gap-1">
      {!module.visible && (
        <Chip tone="neutral" icon={ViewOffSlashIcon} title={t('authoring.module.hiddenLabel')}>
          <span aria-hidden="true">{t('authoring.module.hiddenChip')}</span>
          <span className="sr-only">{t('authoring.module.hiddenLabel')}</span>
        </Chip>
      )}
      {(visibility.isPending || remove.isPending) && <Spinner size={18} className="text-muted-foreground" />}
      <MenuButton label={t('authoring.module.actions', { name: title })} block={block}>
        {module.modType === 'quiz' && (
          <MenuItem icon={PencilEdit02Icon} onSelect={() => void navigate(`/courses/${encodeURIComponent(courseId)}/quizzes/${encodeURIComponent(module.id)}/edit`)}>
            {t('authoring.module.editQuiz')}
          </MenuItem>
        )}
        {module.modType === 'assign' && (
          <MenuItem icon={PencilEdit02Icon} onSelect={() => void navigate(`/courses/${encodeURIComponent(courseId)}/assignments/${encodeURIComponent(module.id)}/edit`)}>
            {t('authoring.module.editAssign')}
          </MenuItem>
        )}
        {renamable && (
          <MenuItem icon={PencilEdit02Icon} onSelect={() => setRename(true)}>
            {t('authoring.module.rename')}
          </MenuItem>
        )}
        <MenuItem icon={module.visible ? ViewOffSlashIcon : ViewIcon} onSelect={() => visibility.mutate(!module.visible)}>
          {module.visible ? t('authoring.module.hide') : t('authoring.module.show')}
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={Delete02Icon} destructive onSelect={() => setConfirmDelete(true)}>
          {t('authoring.module.delete')}
        </MenuItem>
      </MenuButton>
      <NameDialog
        open={rename}
        onOpenChange={setRename}
        title={t('authoring.module.renameTitle', { name: title })}
        label={t('authoring.module.newName')}
        initial={module.name}
        submitLabel={t('authoring.form.save')}
        busyLabel={t('authoring.form.saving')}
        courseId={courseId}
        run={(name) => endpoints.authoring.updateModule(module.id, { name })}
        done={t('authoring.toast.renamed')}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('authoring.module.deleteTitle', { name: title })}
        description={t('authoring.module.deleteBody')}
        confirmLabel={t('authoring.module.delete')}
        destructive
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </span>
  );
}

export function SectionActions({ courseId, section, title, block }: { courseId: string; section: SectionDto; title: string; block: string | null }) {
  const { t } = useTranslation();
  const after = useAfterAuthoring();
  const [rename, setRename] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const remove = useMutation({
    mutationFn: () => endpoints.authoring.deleteSection(section.id),
    onSuccess: async () => {
      await after(courseId);
      toast.success(t('authoring.toast.sectionDeleted'));
      setConfirmDelete(false);
    },
    onError: (e) => {
      toast.error(errorMessage(t, e));
      setConfirmDelete(false);
    },
  });
  const count = section.modules.length;
  return (
    <>
      <MenuButton label={t('authoring.section.actions', { name: title })} block={block}>
        <MenuItem icon={PencilEdit02Icon} onSelect={() => setRename(true)}>
          {t('authoring.section.rename')}
        </MenuItem>
        {section.sectionIndex > 0 && (
          <>
            <MenuSeparator />
            <MenuItem icon={Delete02Icon} destructive onSelect={() => setConfirmDelete(true)}>
              {t('authoring.section.delete')}
            </MenuItem>
          </>
        )}
      </MenuButton>
      <NameDialog
        open={rename}
        onOpenChange={setRename}
        title={t('authoring.section.rename')}
        label={t('authoring.form.sectionName')}
        initial={title}
        submitLabel={t('authoring.form.save')}
        busyLabel={t('authoring.form.saving')}
        courseId={courseId}
        run={(name) => endpoints.authoring.renameSection(section.id, name)}
        done={t('authoring.toast.renamed')}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('authoring.section.deleteTitle', { name: title })}
        description={count > 0 ? t('authoring.section.deleteBody', { count }) : t('authoring.section.deleteBodyEmpty')}
        confirmLabel={t('authoring.section.delete')}
        destructive
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}
