import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { CreateCourseResponse, MoodlePersonDto } from "@mc/types";
import {
  Alert02Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
} from "@hugeicons/core-free-icons";
import { endpoints } from "../../api/endpoints.ts";
import { qk } from "../../api/queries.ts";
import { Button } from "../../components/ui/button.tsx";
import { SelectField, TextField } from "../../components/ui/field.tsx";
import { Icon, Spinner } from "../../components/ui/icon.tsx";
import { Avatar } from "../../components/ui/misc.tsx";
import {
  Dialog,
  DialogContent,
  DialogFooter,
} from "../../components/ui/overlay.tsx";
import { AdminError } from "./shared.tsx";
import { PeopleSearch } from "./PeopleSearch.tsx";

type Field = "fullname" | "shortname" | "categoryId";
const SMALL_WORDS = new Set([
  "d",
  "l",
  "de",
  "des",
  "du",
  "la",
  "le",
  "les",
  "et",
  "en",
  "a",
  "à",
  "au",
  "aux",
  "of",
  "and",
  "the",
  "pour",
]);

/** "Interaction Homme-Machine" -> "IHM 2026" (the admin can change it). */
export function suggestShortname(
  fullname: string,
  year = new Date().getFullYear(),
): string {
  const words = fullname
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[\s\-–—'’/]+/)
    .filter((w) => /[a-z0-9]/i.test(w) && !SMALL_WORDS.has(w.toLowerCase()));
  if (!words.length) return "";
  const letters =
    words.length === 1
      ? words[0]!.replace(/[^a-z0-9]/gi, "").slice(0, 6)
      : words.map((w) => w.replace(/[^a-z0-9]/gi, "")[0] ?? "").join("");
  return `${letters.toUpperCase()} ${year}`;
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * `admin`: the Superadmin creates a course and picks its teachers.
 * `teacher`: a teacher creates their own course and is its teacher (ADR-012, amended).
 */
export function CreateCourseDialog({
  open,
  onOpenChange,
  mode = "admin",
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  mode?: "admin" | "teacher";
}) {
  const asTeacher = mode === "teacher";
  const api = asTeacher ? endpoints.teaching : endpoints.admin;
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [fullname, setFullname] = useState("");
  const [shortname, setShortname] = useState("");
  const [shortEdited, setShortEdited] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [teachers, setTeachers] = useState<MoodlePersonDto[]>([]);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [result, setResult] = useState<CreateCourseResponse | null>(null);
  const refs = useRef<
    Partial<Record<Field, HTMLInputElement | HTMLSelectElement | null>>
  >({});

  const categories = useQuery({
    queryKey: asTeacher ? ["teaching", "categories"] : qk.admin("categories"),
    queryFn: api.categories,
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    setFullname("");
    setShortname("");
    setShortEdited(false);
    setStartDate(today());
    setTeachers([]);
    setErrors({});
    setResult(null);
    create.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Default to the first category once they load (most sites have one).
  useEffect(() => {
    if (open && !categoryId && categories.data?.length)
      setCategoryId(String(categories.data[0]!.id));
  }, [open, categoryId, categories.data]);

  const create = useMutation({
    mutationFn: () =>
      api.createCourse({
        fullname: fullname.trim(),
        shortname: shortname.trim(),
        categoryId: Number(categoryId),
        ...(startDate ? { startDate } : {}),
        ...(!asTeacher && teachers.length
          ? { teacherMoodleUserIds: teachers.map((p) => p.moodleUserId) }
          : {}),
      }),
    onSuccess: async (res) => {
      toast.success(
        t("admin.newCourse.created", { name: res.course.fullname }),
      );
      await qc.invalidateQueries({
        queryKey: asTeacher ? qk.courses : qk.adminAll,
      });
      if (res.warning) setResult(res);
      else onOpenChange(false);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const req = t("admin.create.required");
    const next: Partial<Record<Field, string>> = {};
    if (!fullname.trim()) next.fullname = req;
    if (!shortname.trim()) next.shortname = req;
    if (!categoryId) next.categoryId = req;
    setErrors(next);
    const first = (["fullname", "shortname", "categoryId"] as Field[]).find(
      (f) => next[f],
    );
    if (first) {
      refs.current[first]?.focus();
      return;
    }
    create.mutate();
  }

  const chosen = new Set(teachers.map((p) => p.moodleUserId));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={
          result
            ? t("admin.newCourse.createdTitle")
            : t("admin.newCourse.title")
        }
        description={
          result
            ? undefined
            : asTeacher
              ? t("admin.newCourse.teacherDescription")
              : t("admin.newCourse.description")
        }
        size="lg"
      >
        {result ? (
          <div className="flex flex-col gap-4">
            <p className="flex items-center gap-2 text-body-sm font-semibold">
              <Icon icon={CheckmarkCircle02Icon} className="text-success" />
              {t("admin.newCourse.created", { name: result.course.fullname })}
            </p>
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl bg-warning-subtle p-3 text-body-sm text-warning-subtle-foreground"
            >
              <Icon icon={Alert02Icon} size={20} className="mt-px shrink-0" />
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold">
                  {t("admin.newCourse.warningTitle")}
                </span>
                <span>{result.warning}</span>
              </div>
            </div>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>
                {t("admin.create.close")}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            <AdminError error={create.error} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField
                ref={(el) => {
                  refs.current.fullname = el;
                }}
                containerClassName="sm:col-span-2"
                label={t("admin.newCourse.fullname")}
                placeholder={t("admin.newCourse.fullnamePlaceholder")}
                value={fullname}
                onChange={(e) => {
                  setFullname(e.target.value);
                  if (!shortEdited)
                    setShortname(suggestShortname(e.target.value));
                  if (errors.fullname)
                    setErrors((x) => ({ ...x, fullname: undefined }));
                }}
                error={errors.fullname}
                readOnly={create.isPending}
                autoComplete="off"
                maxLength={254}
                required
              />
              <TextField
                ref={(el) => {
                  refs.current.shortname = el;
                }}
                label={t("admin.newCourse.shortname")}
                description={t("admin.newCourse.shortnameHelp")}
                value={shortname}
                onChange={(e) => {
                  setShortname(e.target.value);
                  setShortEdited(true);
                  if (errors.shortname)
                    setErrors((x) => ({ ...x, shortname: undefined }));
                }}
                error={errors.shortname}
                readOnly={create.isPending}
                autoComplete="off"
                spellCheck={false}
                maxLength={100}
                required
              />
              <TextField
                label={t("admin.newCourse.startDate")}
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                readOnly={create.isPending}
              />
              <SelectField
                ref={(el) => {
                  refs.current.categoryId = el;
                }}
                containerClassName="sm:col-span-2"
                label={t("admin.newCourse.category")}
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  if (errors.categoryId)
                    setErrors((x) => ({ ...x, categoryId: undefined }));
                }}
                aria-invalid={errors.categoryId ? true : undefined}
                disabled={categories.isPending || create.isPending}
                required
              >
                {categories.isPending && (
                  <option value="">{t("common.loading")}</option>
                )}
                {(categories.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </SelectField>
            </div>
            {categories.isError && <AdminError error={categories.error} />}

            {asTeacher ? (
              <p className="rounded-xl bg-primary-subtle p-3 text-body-sm text-primary-subtle-foreground">
                {t("admin.newCourse.youTeach")}
              </p>
            ) : (
              <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
                <legend className="px-1 text-caption font-semibold">
                  {t("admin.newCourse.teachers")}
                </legend>
                {teachers.length === 0 ? (
                  <p className="text-caption text-muted-foreground">
                    {t("admin.newCourse.teachersHelp")}
                  </p>
                ) : (
                  <ul
                    aria-label={t("admin.newCourse.chosenTeachers")}
                    className="flex flex-wrap gap-2"
                  >
                    {teachers.map((p) => (
                      <li
                        key={p.moodleUserId}
                        className="inline-flex items-center gap-2 rounded-full bg-primary-subtle py-1 ps-1 pe-1 text-body-sm text-primary-subtle-foreground"
                      >
                        <Avatar name={p.name} size={28} />
                        <span className="font-semibold">{p.name}</span>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={t("admin.newCourse.removeTeacher", {
                            name: p.name,
                          })}
                          onClick={() =>
                            setTeachers((ts) =>
                              ts.filter(
                                (x) => x.moodleUserId !== p.moodleUserId,
                              ),
                            )
                          }
                        >
                          <Icon icon={Cancel01Icon} size={16} />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <PeopleSearch
                  label={t("admin.newCourse.findTeacher")}
                  exclude={chosen}
                  onPick={(p) => setTeachers((ts) => [...ts, p])}
                />
              </fieldset>
            )}

            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
                disabled={create.isPending}
                aria-busy={create.isPending || undefined}
              >
                {create.isPending && <Spinner size={18} />}
                {create.isPending
                  ? t("admin.newCourse.creating")
                  : t("admin.newCourse.submit")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
