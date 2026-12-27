import MedicationPackPicker from './MedicationPackPicker';
import MedicationStacksCard, {
  type StackLogResult,
} from './MedicationStacksCard';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Clock,
  Syringe,
  Pill,
  Tablets,
  CheckCircle2,
  X,
  RotateCcw,
  Calendar,
  Pencil,
  Trash2,
  Activity,
  Trophy,
  Flame,
  AlertTriangle,
  type LucideIcon,
} from 'lucide-react';
import {
  adherenceBar,
  adherenceTier,
  computeAdherence,
  assignEntriesToDues,
  computeChecklistProgress,
  dueSlotKey,
  entryMatchesDue,
  getDueDosesForDate,
  localDateTimeToUtc,
  utcToLocalDateTimeInput,
  visibleDoseCards,
  formatDoseWithTotal,
  INJECTION_SITES,
  medicationDoseInMg,
  medicationCourseDoseSchema,
  resolvePreparedMedicationRoute,
  type MedSubtype,
  type SharedScheduleRule,
  type MedicationCourseExpectedSlot,
  type MedicationCourseAttributionInput,
  addDays,
  afterMidnightGrace,
  nextGraceBoundary,
  intervalWarning,
  lastDoseDecay,
  medicationHalfLifeHours,
  overdueHours,
  readDosePolicy,
  type IntervalWarning,
  type MedicationWithMeal,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateTimeInput } from '@/components/ui/TimeInput';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { formatTimeOfDayString } from '@/utils/timeFormatters';
import { translateMealRelation } from './medicationUtils';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import {
  useCreateMedicationEntryMutation,
  useFetchMedicationInjections,
  useMedicationEntries,
  useUpdateMedicationEntryMutation,
  useDeleteMedicationEntryMutation,
  useLogGlpInjectionEntryMutation,
  useUpdateInjectionEntryMutation,
  useDeleteInjectionEntryMutation,
} from '@/hooks/useMedications';
import type {
  Medication,
  MedicationDetail,
  MedicationEntry,
  MedicationSchedule,
} from '@/types/medications';
import { MedTypeIcon } from './AddMedicationDialog';
import GlpDailyCheckIn from './GlpDailyCheckIn';
import Glp1QuickLogDialog from './Glp1QuickLogDialog';
import { ingredientOnlyIds } from './blendIngredients';
import { useMedicationBlends } from '@/hooks/Medications/useMedicationBlends';
import { useMedicationCourseDue } from '@/hooks/Medications/useMedicationCourses';
import MedicationCycleBanner from './MedicationCycleBanner';
import MedicationCourseDoseDialog from './MedicationCourseDoseDialog';
import MedicationCourseAttributionPicker from './MedicationCourseAttributionPicker';

export interface DueDose {
  medication: MedicationDetail;
  schedule: SharedScheduleRule & {
    id: string;
  } & Partial<MedicationCourseExpectedSlot>;
}

// Mass-based injectable doses are logged as injection entries (single source of truth with
// the Cabinet), same rule as Glp1Coach. Oral GLP-1 meds stay on the adherence path.
const isDoneStatus = (status: MedicationEntry['status'] | undefined) =>
  status === 'taken' || status === 'skipped';

const isStockInjectable = (med: Medication) =>
  med.type_id === 'injection' &&
  (med.is_glp1 || medicationDoseInMg(med, 1) !== null);

export interface TodayMedicationsProps {
  selectedDate: string;
  today: string;
  meds: MedicationDetail[];
  entries: MedicationEntry[];
  recentEntries: MedicationEntry[];
  loadingMeds: boolean;
  loadingEntries: boolean;
  onSelectDate: (date: string) => void;
  subtype?: MedSubtype;
}

export default function TodayMedications({
  selectedDate,
  today,
  meds,
  entries,
  recentEntries,
  loadingMeds,
  loadingEntries,
  onSelectDate,
  subtype = 'all',
}: TodayMedicationsProps) {
  const { t } = useTranslation();
  const { timezone, formatTime, timeFormat } = usePreferences();
  const { hasPermission, activeUserName } = useActiveUser();
  const courseDue = useMedicationCourseDue(selectedDate);

  // The first two hours after local midnight: Today offers a way back to yesterday's page, and
  // yesterday's page logs at the real time. A timer re-renders at the next 00:00 or 02:00 local.
  const [clockNow, setClockNow] = useState(() => new Date());
  useEffect(() => {
    const boundary = nextGraceBoundary(clockNow, timezone).getTime();
    const timer = setTimeout(
      () => setClockNow(new Date()),
      Math.max(1000, boundary - Date.now() + 250)
    );
    return () => clearTimeout(timer);
  }, [clockNow, timezone]);
  const grace = useMemo(
    () => afterMidnightGrace(clockNow, timezone),
    [clockNow, timezone]
  );
  const showFromYesterday = grace.active && selectedDate === grace.today;
  const onYesterdayInGrace = grace.active && selectedDate === grace.yesterday;
  const yesterdayCourseDue = useMedicationCourseDue(
    grace.yesterday,
    showFromYesterday
  );
  const [managedDose, setManagedDose] = useState<{
    due: DueDose;
    takenAt: string;
    notes: string | null;
    scopeKey: string;
  } | null>(null);
  const [staleSlots, setStaleSlots] = useState<Set<string>>(new Set());
  const [editAttribution, setEditAttribution] =
    useState<MedicationCourseAttributionInput | null>(null);
  const [editScopeKey, setEditScopeKey] = useState('');
  const [editStale, setEditStale] = useState(false);

  // The GLP-1 check-in stores its data as check-in custom measurements, so it
  // requires check-in access. A delegate with only medications access would
  // otherwise trigger a 403 loading custom categories.
  const canViewGlpCheckIn = hasPermission('checkin');
  const hasGlpMed = meds.some((m) => m.is_glp1);

  // Notes state for logging
  const [logNotes, setLogNotes] = useState<Record<string, string>>({});
  // Which pack a dose should come from, keyed like the notes; absent means automatic.
  const [packChoice, setPackChoice] = useState<Record<string, string>>({});
  const choosePack = (key: string, id: string | undefined) =>
    setPackChoice((previous) => {
      const next = { ...previous };
      if (id) next[key] = id;
      else delete next[key];
      return next;
    });

  // Edit-time dialog state (correct the "when" of an already-logged dose)
  const [editingEntry, setEditingEntry] = useState<MedicationEntry | null>(
    null
  );
  const [editTime, setEditTime] = useState('');
  const [originalEditTime, setOriginalEditTime] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editSite, setEditSite] = useState('none');

  // GLP-1 injectable dose awaiting the compact site prompt before logging
  const [pendingInjection, setPendingInjection] = useState<{
    medication: MedicationDetail;
    doseMg?: number | null;
    takenAt: string;
    entryDate: string;
    noteKey: string;
    notes: string | null;
  } | null>(null);

  // Doses taken recently, to warn about a dose logged inside a medication's minimum interval.
  const intervalEntries = useMedicationEntries({
    fromDate: addDays(today, -8),
    toDate: today,
  });
  const [intervalGuard, setIntervalGuard] = useState<{
    name: string;
    warning: IntervalWarning;
    /** About how much of the last dose is still active, when the half-life is known. */
    activePercent: number | null;
    proceed: () => void;
  } | null>(null);
  const fetchInjections = useFetchMedicationInjections();
  const guardInterval = (med: MedicationDetail, proceed: () => void) => {
    const { min_interval_hours } = readDosePolicy(med.custom_fields);
    if (!min_interval_hours || (selectedDate !== today && !onYesterdayInGrace))
      return proceed();
    const check = (injected: string[]) => {
      const takenAt = [
        ...(intervalEntries.data ?? [])
          .filter(
            (e) =>
              e.medication_id === med.id &&
              (e.status === 'taken' || e.status === 'prn_taken')
          )
          .map((e) => e.taken_at),
        ...injected,
      ];
      const now = new Date();
      const warning = intervalWarning({
        takenAt,
        minHours: min_interval_hours,
        now,
      });
      if (!warning) return proceed();
      setIntervalGuard({
        name: med.display_name || med.name,
        warning,
        activePercent:
          lastDoseDecay({
            takenAt,
            halfLifeHours: medicationHalfLifeHours({
              name: med.name,
              custom_fields: med.custom_fields as Record<
                string,
                unknown
              > | null,
            }),
            now,
          })?.percent ?? null,
        proceed,
      });
    };
    // Injections are stored apart from other doses, so an injectable's last dose is read from them.
    if (med.type_id !== 'injection') return check([]);
    void fetchInjections(med.id)
      .then((rows) =>
        check(
          rows
            .map((row) => row.injected_at)
            .filter((value): value is string => !!value)
        )
      )
      .catch(() => check([]));
  };

  // Mutations
  const createEntryMutation = useCreateMedicationEntryMutation();
  const updateEntryMutation = useUpdateMedicationEntryMutation();
  const deleteEntryMutation = useDeleteMedicationEntryMutation();
  const logInjectionMutation = useLogGlpInjectionEntryMutation();
  const updateInjectionMutation = useUpdateInjectionEntryMutation();
  const deleteInjectionMutation = useDeleteInjectionEntryMutation();

  const isPending =
    createEntryMutation.isPending ||
    updateEntryMutation.isPending ||
    deleteEntryMutation.isPending ||
    logInjectionMutation.isPending ||
    updateInjectionMutation.isPending ||
    deleteInjectionMutation.isPending;

  // Schedules evaluation
  const dueDoses = useMemo(() => {
    if (loadingMeds || meds.length === 0) return [];
    const legacy: DueDose[] = getDueDosesForDate(meds, selectedDate, timezone);
    const managed: DueDose[] = (courseDue.data?.slots ?? []).flatMap((slot) => {
      const medication = meds.find(
        (med) =>
          med.id === slot.medication_id &&
          med.user_id === courseDue.scope.ownerId
      );
      return medication && slot.scheduled_day === selectedDate
        ? [{ medication, schedule: { ...slot, id: slot.course_rule_id } }]
        : [];
    });
    return [...legacy, ...managed];
  }, [
    meds,
    selectedDate,
    timezone,
    loadingMeds,
    courseDue.data,
    courseDue.scope.ownerId,
  ]);

  // The server verifies actual completion across administration days. These minimal
  // match rows are only for the checklist; the activity log remains the selected day.
  const fulfilledEntries = useMemo(
    () =>
      (courseDue.data?.fulfilled_slots ?? []).flatMap((fulfilled) => {
        const due = dueDoses.find(
          (item) =>
            item.schedule.course_revision_id === fulfilled.course_revision_id &&
            item.schedule.course_rule_id === fulfilled.course_rule_id &&
            item.schedule.course_slot_key === fulfilled.course_slot_key &&
            item.schedule.scheduled_day === fulfilled.scheduled_day
        );
        return due
          ? [
              {
                id: fulfilled.entry_id,
                medication_id: due.medication.id,
                schedule_id: null,
                status: fulfilled.status,
                entry_type: fulfilled.source_kind,
                entry_date: fulfilled.entry_date,
                course_revision_id: fulfilled.course_revision_id,
                course_rule_id: fulfilled.course_rule_id,
                course_slot_key: fulfilled.course_slot_key,
                scheduled_day: fulfilled.scheduled_day,
              },
            ]
          : [];
      }),
    [courseDue.data, dueDoses]
  );
  const checklistEntries = useMemo(
    () => [...entries, ...fulfilledEntries],
    [entries, fulfilledEntries]
  );

  // Each logged entry fills at most one slot, so one dose logged without a slot (API,
  // MCP, Shortcuts) never completes every slot of a several-times-a-day medication.
  // The first map holds the day's own rows, which can be edited; the second also counts
  // course slots the server knows were completed on another day.
  const entryBySlot = useMemo(
    () => assignEntriesToDues(dueDoses, entries, timezone),
    [dueDoses, entries, timezone]
  );
  const checklistBySlot = useMemo(
    () => assignEntriesToDues(dueDoses, checklistEntries, timezone),
    [dueDoses, checklistEntries, timezone]
  );
  const isDueLogged = (due: DueDose) =>
    isDoneStatus(checklistBySlot.get(dueSlotKey(due))?.status);

  // A running plan is a schedule even when the medication has no old-style schedule rows, so a
  // plan-managed medication is not "as needed" on the days it simply is not due.
  const plannedMedicationIds = useMemo(
    () =>
      new Set(
        (courseDue.data?.courses ?? []).flatMap((course) => {
          const tip = course.revisions.find(
            (revision) => revision.id === course.current_revision_id
          );
          return course.deleted_at === null &&
            course.medication_id !== null &&
            tip &&
            tip.deleted_at === null &&
            tip.status === 'active' &&
            tip.start_date <= selectedDate &&
            (tip.end_date === null || tip.end_date >= selectedDate)
            ? [course.medication_id]
            : [];
        })
      ),
    [courseDue.data?.courses, selectedDate]
  );
  const blends = useMedicationBlends().data;
  const prnMeds = useMemo(() => {
    const active = new Set(meds.filter((m) => m.is_active).map((m) => m.id));
    const held = (blends ?? []).filter(
      (blend) =>
        blend.components.length > 0 && active.has(blend.blend_medication_id)
    );
    const blendIds = new Set(held.map((blend) => blend.blend_medication_id));
    const ingredientOnly = ingredientOnlyIds(meds, blends);
    return meds.filter((m) => {
      if (!m.is_active) return false;
      // Exclude if it's currently due today to prevent showing it twice
      if (dueDoses.some((d) => d.medication.id === m.id)) return false;
      // A blend is one injection that can be taken outside its plan, so it stays loggable on
      // the days the plan does not ask for it.
      if (blendIds.has(m.id)) return true;
      if (
        m.user_id === courseDue.scope.ownerId &&
        plannedMedicationIds.has(m.id)
      )
        return false;
      if (ingredientOnly.has(m.id)) return false;
      if (!m.schedules || m.schedules.length === 0) return true;
      return m.schedules.some(
        (s: MedicationSchedule) => s.schedule_type_id === 'prn'
      );
    });
  }, [meds, blends, dueDoses, plannedMedicationIds, courseDue.scope.ownerId]);

  // Split the ALREADY subtype-filtered lists for the two Log cards. Partitioning at
  // render time rather than re-deriving keeps the adherence overview, the progress
  // ring and completedDosesCount reading the full filtered set, exactly as before.
  const medicationDues = useMemo(
    () => dueDoses.filter((d) => !d.medication.is_supplement),
    [dueDoses]
  );
  const supplementDues = useMemo(
    () => dueDoses.filter((d) => Boolean(d.medication.is_supplement)),
    [dueDoses]
  );
  const medicationPrns = useMemo(
    () => prnMeds.filter((m) => !m.is_supplement),
    [prnMeds]
  );
  const supplementPrns = useMemo(
    () => prnMeds.filter((m) => Boolean(m.is_supplement)),
    [prnMeds]
  );

  // The medications card also carries the "nothing scheduled at all" empty state, so
  // it stays in the All view even with no medications; the narrowed views show
  // exactly one card, and All only grows the supplement card once there is one.
  const { medications: showMedicationCard, supplements: showSupplementCard } =
    visibleDoseCards(
      subtype,
      supplementDues.length > 0 || supplementPrns.length > 0
    );

  // Renders the Log card once per subtype so medications and supplements read as
  // separate sections instead of one mixed list. Deliberately a render FUNCTION and
  // not a child component: the body closes over ~a dozen handlers and per-row note
  // state, and a component would take a new identity each render, remounting the
  // note inputs and stealing focus mid-typing.
  const renderDoseCard = ({
    title,
    description,
    emptyDueText,
    emptyPrnText,
    loadingPrnText,
    Icon,
    accentBg,
    accentFg,
    dues,
    prns,
  }: {
    title: string;
    description: string;
    emptyDueText: string;
    emptyPrnText: string;
    loadingPrnText: string;
    Icon: LucideIcon;
    accentBg: string;
    accentFg: string;
    dues: typeof dueDoses;
    prns: typeof prnMeds;
  }) => (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          <span
            className={`inline-flex h-6 w-6 items-center justify-center rounded-full ${accentBg}`}
          >
            <Icon className={`h-3.5 w-3.5 ${accentFg}`} />
          </span>
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Due Today Group */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold flex items-center gap-2 text-muted-foreground uppercase tracking-wider">
            <Clock className="h-3.5 w-3.5" />{' '}
            {t('medications.today.dueToday', 'Due today')}
          </h3>

          {loadingMeds && (
            <p className="text-sm text-muted-foreground">
              {t('medications.today.loadingChecklist', 'Loading checklist…')}
            </p>
          )}
          {!loadingMeds && dues.length === 0 && (
            <div className="text-sm text-muted-foreground bg-muted/30 p-3 rounded-lg border border-dashed text-center">
              {emptyDueText}
            </div>
          )}
          {!loadingMeds &&
            dues.map((due, idx) => {
              const entry = entryBySlot.get(dueSlotKey(due));
              const fulfilment = fulfilledEntries.find((e) =>
                entryMatchesDue(e, due)
              );
              const status = fulfilment?.status ?? entry?.status;
              const loggedNotes =
                fulfilment && fulfilment.id !== entry?.id ? null : entry?.notes;
              const isLogged = status === 'taken' || status === 'skipped';
              const isSnoozed = status === 'snoozed';
              const managed = Boolean(due.schedule.course_revision_id);
              const locked =
                managed &&
                (!courseDue.scope.canWrite ||
                  courseDue.query.isError ||
                  !courseDue.scope.isCurrent() ||
                  staleSlots.has(due.schedule.course_slot_key!));
              const noteKey = due.schedule.course_slot_key || due.schedule.id;
              const doseLabel = managed
                ? medicationCourseDoseSchema.safeParse(
                    due.schedule.per_dose_amount
                  ).success
                  ? `${due.schedule.per_dose_amount} ${due.schedule.dose_unit}`
                  : t('medications.courses.unknownDose', 'Unknown')
                : formatDoseWithTotal(due.medication, due.schedule);

              return (
                <div
                  key={`${due.medication.id}-${due.schedule.id}-${idx}`}
                  className={`flex flex-col sm:flex-row sm:items-center sm:justify-between p-3 border rounded-lg transition-all ${
                    isLogged
                      ? 'bg-muted/30 border-muted text-muted-foreground'
                      : isSnoozed
                        ? 'border-amber-200 bg-amber-50/20'
                        : 'bg-card border-border hover:shadow-sm'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 shrink-0">
                      {isLogged && status === 'taken' ? (
                        <CheckCircle2 className="h-5 w-5 text-green-500" />
                      ) : isLogged && status === 'skipped' ? (
                        <X className="h-5 w-5 text-muted-foreground" />
                      ) : (
                        <MedTypeIcon
                          typeId={due.medication.type_id}
                          isGlp1={due.medication.is_glp1}
                          className="h-5 w-5"
                        />
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <p
                          className={`font-semibold text-sm ${isLogged ? 'line-through' : ''}`}
                        >
                          {due.medication.display_name || due.medication.name}
                        </p>
                        <Badge
                          variant="outline"
                          className="text-[9px] px-1.5 py-0 border-blue-200 text-blue-700 bg-blue-50/50 dark:border-blue-900 dark:text-blue-300 dark:bg-blue-950/30"
                        >
                          {t('medications.today.scheduled', 'Scheduled')}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground mt-0.5">
                        {doseLabel != null && (
                          <>
                            <span>{doseLabel}</span>
                            <span>•</span>
                          </>
                        )}
                        <span className="flex items-center gap-1 font-medium text-primary">
                          <Clock className="h-3 w-3" />
                          {due.schedule.time_of_day
                            ? formatTimeOfDayString(
                                due.schedule.time_of_day,
                                timeFormat
                              )
                            : t('medications.schedule.anyTime', 'Any time')}
                        </span>
                        {due.schedule.with_meal && (
                          <>
                            <span>•</span>
                            <span className="font-medium text-foreground">
                              {translateMealRelation(
                                due.schedule.with_meal as MedicationWithMeal
                              )}
                            </span>
                          </>
                        )}
                      </div>
                      {!isLogged && selectedDate === today && (
                        <MissedDoseHint
                          policy={
                            readDosePolicy(due.medication.custom_fields)
                              .missed_policy
                          }
                          hours={overdueHours(scheduledForDue(due), new Date())}
                        />
                      )}
                      {!isLogged &&
                        !managed &&
                        !isStockInjectable(due.medication) && (
                          <MedicationPackPicker
                            medicationId={due.medication.id}
                            value={packChoice[noteKey]}
                            onChange={(id) => choosePack(noteKey, id)}
                          />
                        )}
                      {!isLogged && (
                        <Input
                          placeholder={t(
                            'medications.today.addNote',
                            'Add note...'
                          )}
                          value={logNotes[noteKey] || ''}
                          onChange={(e) =>
                            setLogNotes((prev) => ({
                              ...prev,
                              [noteKey]: e.target.value,
                            }))
                          }
                          className="h-7 text-xs mt-2 max-w-[200px]"
                        />
                      )}
                      {managed &&
                        staleSlots.has(due.schedule.course_slot_key!) && (
                          <p role="alert">
                            {t(
                              'medications.courses.staleDose',
                              'The course changed. Refresh the checklist and review the dose before trying again. Your draft has been kept.'
                            )}
                          </p>
                        )}
                      {isLogged && loggedNotes && (
                        <p className="text-xs text-muted-foreground italic mt-1.5">
                          {t('medications.today.note2', 'Note: {{notes}}', {
                            notes: loggedNotes,
                          })}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 mt-3 sm:mt-0 shrink-0">
                    {isLogged && (fulfilment || entry) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2 text-xs hover:bg-destructive/10 hover:text-destructive flex items-center gap-1"
                        onClick={() => handleUndoEntry(fulfilment ?? entry!)}
                        disabled={isPending || locked}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />{' '}
                        {t('medications.today.undo', 'Undo')}
                      </Button>
                    ) : (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs text-amber-600 border-amber-200 hover:bg-amber-50"
                          onClick={() => handleLogScheduled(due, 'snoozed')}
                          disabled={isPending || isSnoozed || locked}
                        >
                          {isSnoozed
                            ? t('medications.today.snoozed', 'Snoozed')
                            : t('medications.today.snooze', 'Snooze')}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs text-muted-foreground hover:bg-muted"
                          onClick={() => handleLogScheduled(due, 'skipped')}
                          disabled={isPending || locked}
                        >
                          {t('medications.today.skip', 'Skip')}
                        </Button>
                        <Button
                          size="sm"
                          className="h-8 text-xs bg-green-600 hover:bg-green-700 text-white"
                          onClick={() => handleLogScheduled(due, 'taken')}
                          disabled={isPending || locked}
                        >
                          {t('medications.today.take', 'Take')}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
        </div>

        {/* As Needed Group */}
        <div className="space-y-3 pt-4 border-t border-border">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-2 text-muted-foreground uppercase tracking-wider">
              <Pill className="h-3.5 w-3.5" />{' '}
              {t('medications.today.asNeeded', 'As needed')}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t(
                'medications.today.asNeededHint',
                'Tap to log a dose now (no fixed schedule or not due today).'
              )}
            </p>
          </div>

          {loadingMeds && (
            <p className="text-sm text-muted-foreground">{loadingPrnText}</p>
          )}
          {!loadingMeds && prns.length === 0 && (
            <p className="text-sm text-muted-foreground py-2 text-center bg-muted/10 rounded-lg border border-dashed">
              {emptyPrnText}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {prns.map((med) => {
              const prnSched = med.schedules?.find(
                (s) => s.schedule_type_id === 'prn'
              );
              const schedId = prnSched?.id || med.id;
              return (
                <div
                  key={med.id}
                  className="flex flex-col p-3 border rounded-lg bg-card border-border hover:shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <MedTypeIcon
                        typeId={med.type_id}
                        isGlp1={med.is_glp1}
                        className="h-4.5 w-4.5 shrink-0"
                      />
                      <div className="text-left truncate">
                        <p className="font-semibold text-xs truncate">
                          {med.display_name || med.name}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {formatDoseWithTotal(med) ?? med.type_id}
                        </p>
                      </div>
                    </div>
                    <Badge
                      variant="secondary"
                      className="text-[9px] px-1.5 py-0 bg-purple-100 text-purple-700 hover:bg-purple-100 dark:bg-purple-950 dark:text-purple-300 dark:hover:bg-purple-950 shrink-0"
                    >
                      {t('medications.todayMedications.prn', 'PRN')}
                    </Badge>
                  </div>
                  {!isStockInjectable(med) && (
                    <MedicationPackPicker
                      medicationId={med.id}
                      value={packChoice[schedId]}
                      onChange={(id) => choosePack(schedId, id)}
                    />
                  )}
                  <Input
                    placeholder={t('medications.today.addNote', 'Add note...')}
                    value={logNotes[schedId] || ''}
                    onChange={(e) =>
                      setLogNotes((prev) => ({
                        ...prev,
                        [schedId]: e.target.value,
                      }))
                    }
                    className="h-7 text-xs mt-2"
                  />
                  <Button
                    size="sm"
                    className="h-7 text-xs bg-purple-600 hover:bg-purple-700 text-white mt-2 w-full"
                    onClick={() => handleLogPrn(med)}
                    disabled={isPending}
                  >
                    {t('medications.today.logIntake', 'Log Intake')}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      </CardContent>
      <ConfirmationDialog
        open={intervalGuard !== null}
        onOpenChange={(open) => {
          if (!open) setIntervalGuard(null);
        }}
        title={t(
          'medications.minInterval.title',
          'Log {{name}} sooner than planned?',
          { name: intervalGuard?.name ?? '' }
        )}
        description={
          t(
            'medications.minInterval.body',
            'The last dose was {{hours}} h ago and the minimum interval is {{min}} h. It is up at {{time}}.',
            {
              hours: intervalGuard?.warning.hours_since ?? 0,
              min: intervalGuard?.warning.min_hours ?? 0,
              time: intervalGuard
                ? formatTime(intervalGuard.warning.ok_at)
                : '',
            }
          ) +
          (intervalGuard?.activePercent != null
            ? ' ' +
              t(
                'medications.minInterval.stillActive',
                'About {{percent}}% of it is probably still active.',
                { percent: intervalGuard.activePercent }
              )
            : '')
        }
        confirmLabel={t('medications.minInterval.confirm', 'Log anyway')}
        onConfirm={() => {
          const proceed = intervalGuard?.proceed;
          setIntervalGuard(null);
          proceed?.();
        }}
      />
    </Card>
  );

  const { completed: completedDosesCount, pct: progressPercentage } = useMemo(
    () => computeChecklistProgress(dueDoses, checklistEntries, timezone),
    [dueDoses, checklistEntries, timezone]
  );

  // True 14-day adherence: evaluate each day's scheduled doses vs. what was taken.
  const adherence14 = useMemo(
    () =>
      computeAdherence({
        medications: meds,
        entries: recentEntries,
        endDate: selectedDate,
        timezone,
        openDay: today,
      }),
    [meds, selectedDate, recentEntries, timezone, today]
  );

  // The next GLP-1 dose due today (if any), for the next-injection banner.
  const nextGlpDue = useMemo(() => {
    return (
      dueDoses.find((d) => {
        if (!d.medication.is_glp1) return false;
        // Check if already logged on the selected date to hide the due banner once taken/skipped
        return !isDoneStatus(checklistBySlot.get(dueSlotKey(d))?.status);
      }) ?? null
    );
  }, [dueDoses, checklistBySlot]);

  // Wall-clock time on the selected day, so a dose on a clock-change day is not
  // stored an hour off.
  const scheduledForDue = (due: DueDose): string | null => {
    if (!due.schedule.time_of_day) return null;
    try {
      const [h = '0', m = '0'] = due.schedule.time_of_day.split(':');
      return localDateTimeToUtc(
        `${selectedDate}T${h.padStart(2, '0')}:${m.padStart(2, '0')}`,
        timezone
      ).toISOString();
    } catch (e) {
      console.error(e);
      return null;
    }
  };

  // Today, and yesterday's page just after midnight, log the moment of the tap. A past day logs at the dose's scheduled time that day, or at
  // local noon when it has none, so an evening dose stays an evening dose.
  const takenAtFor = (due?: DueDose): string => {
    if (selectedDate === today || onYesterdayInGrace)
      return new Date().toISOString();
    return (
      (due ? scheduledForDue(due) : null) ??
      localDateTimeToUtc(`${selectedDate}T12:00`, timezone).toISOString()
    );
  };

  // Yesterday's planned doses still open, for the banner on Today just after midnight. Plain plans
  // are matched against yesterday's own entries; course slots against any entry for the slot plus
  // the server's fulfilled_slots. A taken or skipped dose is not listed; a snoozed one still is;
  // as-needed doses are never planned, so they never appear.
  const openYesterdayDoses = useMemo(() => {
    if (!showFromYesterday || loadingMeds || meds.length === 0) return [];
    const yesterday = grace.yesterday;
    const yesterdayEntries = recentEntries.filter(
      (e) => e.entry_date === yesterday
    );
    const plain: DueDose[] = getDueDosesForDate(meds, yesterday, timezone);
    const courseData = yesterdayCourseDue.data;
    const managed: DueDose[] = (courseData?.slots ?? []).flatMap((slot) => {
      const medication = meds.find(
        (med) =>
          med.id === slot.medication_id &&
          med.user_id === yesterdayCourseDue.scope.ownerId
      );
      return medication && slot.scheduled_day === yesterday
        ? [{ medication, schedule: { ...slot, id: slot.course_rule_id } }]
        : [];
    });
    const fulfilled = courseData?.fulfilled_slots ?? [];
    const plainBySlot = assignEntriesToDues(plain, yesterdayEntries, timezone);
    const handled = (due: DueDose) => {
      if (due.schedule.course_revision_id) {
        if (
          fulfilled.some(
            (f) =>
              f.course_revision_id === due.schedule.course_revision_id &&
              f.course_rule_id === due.schedule.course_rule_id &&
              f.course_slot_key === due.schedule.course_slot_key &&
              f.scheduled_day === due.schedule.scheduled_day
          )
        )
          return true;
        return recentEntries.some(
          (e) => entryMatchesDue(e, due) && isDoneStatus(e.status)
        );
      }
      return isDoneStatus(plainBySlot.get(dueSlotKey(due))?.status);
    };
    return [...plain, ...managed].filter((due) => !handled(due));
  }, [
    showFromYesterday,
    loadingMeds,
    meds,
    grace.yesterday,
    recentEntries,
    timezone,
    yesterdayCourseDue.data,
    yesterdayCourseDue.scope.ownerId,
  ]);
  const openYesterdayLabel = (() => {
    const label = (due: DueDose) => {
      const name = due.medication.display_name || due.medication.name;
      return due.schedule.time_of_day
        ? `${name} ${formatTimeOfDayString(due.schedule.time_of_day, timeFormat)}`
        : name;
    };
    const shown = openYesterdayDoses.slice(0, 4).map(label).join(', ');
    const more = openYesterdayDoses.length - 4;
    return more > 0
      ? `${shown} ${t('medications.fromYesterday.more', '+{{count}} more', { count: more })}`
      : shown;
  })();

  // A stack logs a dose only when nothing more has to be asked: no managed course
  // confirmation and no injectable that needs a site and vial.
  const isStackLoggable = (due: DueDose) =>
    !due.schedule.course_revision_id && !isStockInjectable(due.medication);

  const logStackDues = async (list: DueDose[]): Promise<StackLogResult> => {
    const result: StackLogResult = { logged: 0, failed: [] };
    for (const due of list) {
      const takenAt = takenAtFor(due);
      try {
        await createEntryMutation.mutateAsync({
          medication_id: due.medication.id,
          schedule_id: due.schedule.id,
          status: 'taken',
          taken_at: takenAt,
          scheduled_for: scheduledForDue(due),
          entry_date: selectedDate,
          notes: null,
        });
        result.logged++;
      } catch {
        result.failed.push(due.medication.display_name || due.medication.name);
      }
    }
    return result;
  };

  const handleLogScheduled = (
    due: DueDose,
    status: 'taken' | 'skipped' | 'snoozed'
  ) => {
    if (status === 'taken')
      guardInterval(due.medication, () => logScheduled(due, status));
    else logScheduled(due, status);
  };

  const handleLogPrn = (med: MedicationDetail) =>
    guardInterval(med, () => logPrn(med));

  const logScheduled = (
    due: DueDose,
    status: 'taken' | 'skipped' | 'snoozed'
  ) => {
    if (due.schedule.course_revision_id) {
      const slot = due.schedule as MedicationCourseExpectedSlot;
      if (
        !courseDue.scope.canWrite ||
        courseDue.query.isError ||
        !courseDue.scope.isCurrent() ||
        staleSlots.has(slot.course_slot_key)
      )
        return;
      const takenAt = new Date().toISOString();
      const notes = logNotes[slot.course_slot_key]?.trim() || null;
      if (status === 'taken') {
        setManagedDose({ due, takenAt, notes, scopeKey: courseDue.scope.key });
      } else {
        createEntryMutation.mutate(
          {
            medication_id: due.medication.id,
            status,
            taken_at: takenAt,
            entry_date: utcToLocalDateTimeInput(takenAt, timezone).slice(0, 10),
            notes,
            course_revision_id: slot.course_revision_id,
            course_rule_id: slot.course_rule_id,
            course_step_id: slot.course_step_id,
            course_slot_key: slot.course_slot_key,
            course_expected_version: slot.course_expected_version,
            scheduled_day: slot.scheduled_day,
            scheduled_for: slot.scheduled_for,
          },
          {
            onSuccess: () =>
              setLogNotes((previous) => {
                const copy = { ...previous };
                delete copy[slot.course_slot_key];
                return copy;
              }),
            onError: (error) => {
              if ((error as { status?: number }).status === 409)
                setStaleSlots((previous) =>
                  new Set(previous).add(slot.course_slot_key)
                );
            },
          }
        );
      }
      return;
    }
    const scheduledFor = scheduledForDue(due);

    const notesVal = logNotes[due.schedule.id]?.trim() || null;
    const takenAt = takenAtFor(due);
    const clearNote = () =>
      setLogNotes((prev) => {
        const copy = { ...prev };
        delete copy[due.schedule.id];
        return copy;
      });

    // Taking a mass-based injectable logs a real injection (deducting the auto-picked pen)
    // so the Cabinet and this tab stay in sync. A compact prompt captures the
    // injection site first. Skip/snooze stay adherence entries.
    if (status === 'taken' && isStockInjectable(due.medication)) {
      setPendingInjection({
        medication: due.medication,
        doseMg: due.medication.is_glp1
          ? undefined
          : medicationDoseInMg(
              due.medication,
              due.schedule.dose_amount ?? due.medication.dose_amount
            ),
        takenAt,
        entryDate: selectedDate,
        noteKey: due.schedule.id,
        notes: notesVal,
      });
      return;
    }

    createEntryMutation.mutate(
      {
        medication_id: due.medication.id,
        schedule_id: due.schedule.id,
        status,
        taken_at: takenAt,
        scheduled_for: scheduledFor,
        entry_date: selectedDate,
        notes: notesVal,
        ...(status === 'taken' && packChoice[due.schedule.id]
          ? { pack_id: packChoice[due.schedule.id] }
          : {}),
      },
      { onSuccess: clearNote }
    );
  };

  const logPrn = (med: MedicationDetail) => {
    const prnSched = med.schedules?.find((s) => s.schedule_type_id === 'prn');
    const schedId = prnSched?.id || med.id;
    const notesVal = logNotes[schedId]?.trim() || null;
    const takenAt = takenAtFor();
    const clearNote = () =>
      setLogNotes((prev) => {
        const copy = { ...prev };
        delete copy[schedId];
        return copy;
      });

    if (isStockInjectable(med)) {
      setPendingInjection({
        medication: med,
        doseMg: med.is_glp1
          ? undefined
          : medicationDoseInMg(med, prnSched?.dose_amount ?? med.dose_amount),
        takenAt,
        entryDate: selectedDate,
        noteKey: schedId,
        notes: notesVal,
      });
      return;
    }

    createEntryMutation.mutate(
      {
        medication_id: med.id,
        schedule_id: prnSched?.id || null,
        status: 'prn_taken',
        taken_at: takenAt,
        entry_date: selectedDate,
        notes: notesVal,
        ...(packChoice[schedId] ? { pack_id: packChoice[schedId] } : {}),
      },
      { onSuccess: clearNote }
    );
  };

  const handleConfirmQuickLog = (site: string | null) => {
    if (!pendingInjection) return;
    const { medication, doseMg, takenAt, entryDate, noteKey, notes } =
      pendingInjection;
    logInjectionMutation.mutate(
      {
        medication_id: medication.id,
        injected_at: takenAt,
        entry_date: entryDate,
        deduct_pen: true,
        ...(doseMg === undefined ? {} : { dose_mg: doseMg }),
        site,
        notes,
      },
      {
        onSuccess: () => {
          setLogNotes((prev) => {
            const copy = { ...prev };
            delete copy[noteKey];
            return copy;
          });
          setPendingInjection(null);
        },
      }
    );
  };

  const handleUndoEntry = (
    entry: Pick<MedicationEntry, 'id' | 'entry_type' | 'course_revision_id'>
  ) => {
    if (
      entry.course_revision_id &&
      (!courseDue.scope.canWrite || !courseDue.scope.isCurrent())
    )
      return;
    // Merged injection rows carry injection ids; deleting through the injection
    // endpoint also credits the dose back to the pen it was deducted from.
    if (entry.entry_type === 'injection') {
      deleteInjectionMutation.mutate(entry.id);
    } else {
      deleteEntryMutation.mutate(entry.id);
    }
  };

  const openEditEntry = (entry: MedicationEntry) => {
    setEditingEntry(entry);
    setEditAttribution(null);
    setEditStale(false);
    setEditScopeKey(courseDue.scope.key);
    const localTime = utcToLocalDateTimeInput(entry.taken_at, timezone);
    setEditTime(localTime);
    setOriginalEditTime(localTime);
    setEditNotes(entry.notes ?? '');
    setEditSite(entry.site ?? 'none');
  };

  const handleSaveEditEntry = () => {
    if (!editingEntry || editStale) return;
    if (
      editingEntry.course_revision_id &&
      (!courseDue.scope.canWrite ||
        !courseDue.scope.isCurrent() ||
        editScopeKey !== courseDue.scope.key)
    )
      return;
    if (
      editAttribution &&
      (!courseDue.scope.canWrite ||
        !courseDue.scope.isCurrent() ||
        editScopeKey !== courseDue.scope.key)
    )
      return;
    const notes = editNotes.trim() || null;
    const timeChanged = editTime !== originalEditTime;
    const takenAtUtc =
      editTime && timeChanged
        ? localDateTimeToUtc(editTime, timezone).toISOString()
        : undefined;
    // Keep the calendar day aligned with the edited local time.
    const entryDate =
      editTime && timeChanged ? editTime.substring(0, 10) : undefined;
    const onSuccess = () => setEditingEntry(null);
    const onError = (error: Error) => {
      if ((error as { status?: number }).status === 409) setEditStale(true);
    };

    if (editingEntry.entry_type === 'injection') {
      updateInjectionMutation.mutate(
        {
          id: editingEntry.id,
          body: {
            ...(takenAtUtc ? { injected_at: takenAtUtc } : {}),
            ...(entryDate ? { entry_date: entryDate } : {}),
            site: editSite === 'none' ? null : editSite,
            notes,
            ...(editAttribution ?? {}),
          },
        },
        { onSuccess, onError }
      );
    } else {
      updateEntryMutation.mutate(
        {
          id: editingEntry.id,
          body: {
            ...(takenAtUtc ? { taken_at: takenAtUtc } : {}),
            ...(entryDate ? { entry_date: entryDate } : {}),
            notes,
            ...(editAttribution ?? {}),
          },
        },
        { onSuccess, onError }
      );
    }
  };

  const formatEntryTime = (timestamp: string) => {
    try {
      return formatTime(timestamp);
    } catch (e) {
      return '--:--';
    }
  };

  const ringColor = useMemo(() => {
    const tier = adherenceTier(adherence14.pct);
    return tier === 'good'
      ? '#22c55e'
      : tier === 'fair'
        ? '#f59e0b'
        : '#ef4444';
  }, [adherence14.pct]);

  const tiles = useMemo(() => {
    return [
      {
        label:
          selectedDate === today
            ? t('medications.today.dosesToday', 'Doses today')
            : t('medications.today.doses', 'Doses'),
        value: `${completedDosesCount}/${dueDoses.length}`,
        Icon: Pill,
        grad: 'from-emerald-50 to-white dark:from-emerald-950/40 dark:to-transparent',
        chip: 'bg-emerald-100 dark:bg-emerald-900/50',
        num: 'text-emerald-600 dark:text-emerald-400',
      },
      {
        label: t('medications.today.adherence14', '14-day adherence'),
        value: `${adherence14.pct}%`,
        Icon: CheckCircle2,
        grad: 'from-blue-50 to-white dark:from-blue-950/40 dark:to-transparent',
        chip: 'bg-blue-100 dark:bg-blue-900/50',
        num: 'text-blue-600 dark:text-blue-400',
      },
      {
        label: t('medications.today.perfectDays', 'Perfect days (14d)'),
        value: String(adherence14.perfectDays),
        Icon: Trophy,
        grad: 'from-amber-50 to-white dark:from-amber-950/40 dark:to-transparent',
        chip: 'bg-amber-100 dark:bg-amber-900/50',
        num: 'text-amber-600 dark:text-amber-400',
      },
    ];
  }, [
    selectedDate,
    today,
    completedDosesCount,
    dueDoses.length,
    adherence14.pct,
    adherence14.perfectDays,
    t,
  ]);

  return (
    <div className="space-y-6">
      {showFromYesterday && openYesterdayDoses.length > 0 && (
        <Card className="border-amber-500/30 bg-amber-50/40 dark:bg-amber-950/20">
          <CardContent className="flex items-center justify-between gap-4 p-4">
            <div>
              <p className="font-semibold">
                {t('medications.fromYesterday.title', 'From yesterday')}
              </p>
              <p className="text-xs text-muted-foreground">
                {openYesterdayLabel}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onSelectDate(grace.yesterday)}
            >
              {t('medications.fromYesterday.open', 'Log for yesterday')}
            </Button>
          </CardContent>
        </Card>
      )}
      {onYesterdayInGrace && (
        <p className="text-sm text-muted-foreground">
          {t(
            'medications.fromYesterday.note',
            'It is just after midnight. Doses you log now are recorded at the current time and count for yesterday.'
          )}
        </p>
      )}
      {selectedDate === today && courseDue.data?.courses && (
        <MedicationCycleBanner courses={courseDue.data.courses} />
      )}
      {courseDue.scope.ready && courseDue.query.isLoading && (
        <p className="text-sm text-muted-foreground">
          {t('medications.courses.loadingDues', 'Loading course doses…')}
        </p>
      )}
      {courseDue.scope.ready && courseDue.query.isError && (
        <p role="alert">
          {t(
            'medications.courses.dueLoadFailed',
            'Course doses could not be loaded. Refresh the checklist before logging a planned dose.'
          )}
        </p>
      )}
      {(staleSlots.size > 0 || courseDue.query.isError) && (
        <Button
          variant="outline"
          onClick={async () => {
            const result = await courseDue.query.refetch();
            if (courseDue.scope.isCurrent() && result.data)
              setStaleSlots(new Set());
          }}
        >
          {t('medications.courses.refreshCourse', 'Refresh course')}
        </Button>
      )}
      {/* Next GLP-1 injection banner */}
      {nextGlpDue && (
        <Card className="border-blue-500/30 bg-blue-50/40 dark:bg-blue-950/20">
          <CardContent className="flex items-center justify-between gap-4 p-4">
            <div className="flex items-center gap-3">
              <Syringe className="h-5 w-5 text-blue-500" />
              <div>
                <p className="font-semibold">
                  {selectedDate === today
                    ? t('medications.today.injectionDueToday', {
                        defaultValue: '{{name}} injection — due today',
                        name:
                          nextGlpDue.medication.display_name ||
                          nextGlpDue.medication.name,
                      })
                    : t('medications.today.injectionScheduled', {
                        defaultValue: '{{name}} injection — scheduled',
                        name:
                          nextGlpDue.medication.display_name ||
                          nextGlpDue.medication.name,
                      })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {nextGlpDue.schedule.time_of_day
                    ? t('medications.today.scheduledAt', {
                        defaultValue: 'Scheduled {{time}}',
                        time: formatTimeOfDayString(
                          nextGlpDue.schedule.time_of_day,
                          timeFormat
                        ),
                      })
                    : selectedDate === today
                      ? t('medications.today.anyTimeToday', 'Any time today')
                      : t('medications.schedule.anyTime', 'Any time')}
                </p>
              </div>
            </div>
            {!isDueLogged(nextGlpDue) && (
              <Button
                size="sm"
                className="bg-blue-600 text-white hover:bg-blue-700"
                onClick={() => handleLogScheduled(nextGlpDue, 'taken')}
                disabled={
                  isPending ||
                  Boolean(
                    nextGlpDue.schedule.course_revision_id &&
                    (!courseDue.scope.canWrite ||
                      staleSlots.has(nextGlpDue.schedule.course_slot_key!))
                  )
                }
              >
                {t('medications.today.logShot', 'Log shot')}
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {/* Adherence overview + Today's Checklist (left) alongside the log calendar (right) */}
      {/* One grid, two flowing columns. The log calendar is taller than the
          adherence stack, so keeping these as two separate stacked grids left a
          dead gap under the checklist until the calendar row ended. Column order
          is unchanged: adherence then doses on the left, calendar then activity
          on the right. */}
      <div className="grid gap-6 lg:grid-cols-[1fr_400px] lg:items-start">
        <div className="space-y-6">
          {/* Today stats + 14-day adherence ring */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-indigo-100 dark:bg-indigo-900/50">
                  <Activity className="h-3.5 w-3.5 text-indigo-500" />
                </span>
                {t('medications.today.adherenceTitle', 'Adherence overview')}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-0">
              <div className="flex flex-col items-center gap-5 sm:flex-row sm:justify-between">
                <div className="grid w-full grid-cols-3 gap-3">
                  {tiles.map((tile) => (
                    <div
                      key={tile.label}
                      className={`rounded-xl border bg-gradient-to-br ${tile.grad} p-3`}
                    >
                      <div
                        className={`mb-1.5 inline-flex h-8 w-8 items-center justify-center rounded-full ${tile.chip}`}
                      >
                        <tile.Icon className="h-4.5 w-4.5" />
                      </div>
                      <p
                        className={`text-2xl font-bold leading-none tabular-nums ${tile.num}`}
                      >
                        {tile.value}
                      </p>
                      <p className="mt-1 text-[11px] font-medium text-muted-foreground">
                        {tile.label}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="relative h-24 w-24 shrink-0">
                  <svg viewBox="0 0 36 36" className="h-24 w-24 -rotate-90">
                    <circle
                      cx="18"
                      cy="18"
                      r="15.9155"
                      fill="none"
                      className="stroke-muted"
                      strokeWidth="3"
                    />
                    <circle
                      cx="18"
                      cy="18"
                      r="15.9155"
                      fill="none"
                      stroke={ringColor}
                      strokeWidth="3"
                      strokeDasharray={`${adherence14.pct}, 100`}
                      strokeLinecap="round"
                      style={{ transition: 'stroke-dasharray 0.6s ease' }}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span
                      className="text-lg font-bold tabular-nums"
                      style={{ color: ringColor }}
                    >
                      {adherence14.pct}%
                    </span>
                    <span className="text-[9px] text-muted-foreground">
                      {t('medications.today.ring14Day', '14-day')}
                    </span>
                  </div>
                </div>
              </div>

              {/* 14-day adherence strip + streak */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{t('medications.today.last14', 'Last 14 days')}</span>
                  {adherence14.streak > 0 && (
                    <span className="flex items-center gap-1 font-semibold text-orange-500">
                      <Flame className="h-3.5 w-3.5 fill-orange-500/20" />{' '}
                      {t('medications.today.streak', '{{count}}-day streak', {
                        count: adherence14.streak,
                      })}
                    </span>
                  )}
                </div>
                <div className="flex h-10 items-end gap-1">
                  {adherence14.days.map((d, i) => {
                    const noScheduled = d.due === 0;
                    const hasPrn = d.prnTaken > 0;
                    const { level, heightPct } = adherenceBar(d);
                    const idle = level === 'idle';

                    // d.pct already includes PRN contribution
                    const color = {
                      idle: 'bg-muted',
                      full: 'bg-green-500',
                      partial: 'bg-amber-500',
                      low: 'bg-orange-500',
                      missed: 'bg-red-500',
                    }[level];

                    const tooltip = noScheduled
                      ? hasPrn
                        ? `${d.date}: ${d.prnTaken} PRN dose${d.prnTaken > 1 ? 's' : ''}`
                        : `${d.date}: no doses`
                      : `${d.date}: ${d.taken}/${d.due} taken${d.prnTaken > 0 ? ` + ${d.prnTaken} PRN` : ''}`;

                    return (
                      <div
                        key={i}
                        title={tooltip}
                        className={`flex-1 rounded-sm transition-all hover:opacity-80 ${color} ${idle ? 'opacity-40' : ''}`}
                        style={{
                          height: `${heightPct}%`,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Progress Banner */}
          <Card className="bg-gradient-to-r from-blue-500/10 to-teal-500/10 border border-blue-500/20 shadow-sm">
            <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-lg font-bold flex items-center gap-2">
                  <Calendar className="h-5 w-5 text-blue-500" />{' '}
                  {selectedDate === today
                    ? t('medications.today.checklistToday', "Today's Checklist")
                    : t(
                        'medications.today.checklistMed',
                        'Medication Checklist'
                      )}
                </CardTitle>
                <CardDescription className="mt-1">
                  {dueDoses.length === 0
                    ? selectedDate === today
                      ? t(
                          'medications.today.noScheduledToday',
                          'No scheduled doses for today.'
                        )
                      : t(
                          'medications.today.noScheduledDay',
                          'No scheduled doses for this day.'
                        )
                    : selectedDate === today
                      ? t('medications.today.loggedToday', {
                          completed: completedDosesCount,
                          total: dueDoses.length,
                          defaultValue: `${completedDosesCount} of ${dueDoses.length} doses logged today.`,
                        })
                      : t('medications.today.loggedDay', {
                          completed: completedDosesCount,
                          total: dueDoses.length,
                          defaultValue: `${completedDosesCount} of ${dueDoses.length} doses logged for this day.`,
                        })}
                </CardDescription>
              </div>
              {dueDoses.length > 0 && (
                <div className="flex items-center gap-3 w-full sm:w-auto">
                  <div className="w-full bg-muted rounded-full h-2.5 max-w-[200px] overflow-hidden">
                    <div
                      className="bg-blue-500 h-2.5 rounded-full transition-all duration-500"
                      style={{ width: `${progressPercentage}%` }}
                    ></div>
                  </div>
                  <span className="text-sm font-semibold">
                    {progressPercentage}%
                  </span>
                </div>
              )}
            </CardContent>
          </Card>
          {hasGlpMed &&
            (canViewGlpCheckIn ? (
              <GlpDailyCheckIn selectedDate={selectedDate} />
            ) : (
              <Card className="border-amber-300 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/30">
                <CardContent className="flex items-start gap-3 py-4">
                  <span className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/50">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  </span>
                  <div className="space-y-0.5 text-sm">
                    <p className="font-medium">
                      {t(
                        'medications.checkin.noAccessTitle',
                        'GLP-1 daily check-in needs check-in access'
                      )}
                    </p>
                    <p className="text-muted-foreground">
                      {t('medications.checkin.noAccessBody', {
                        defaultValue:
                          'Ask {{name}} to share Check-in access to track hunger, food noise, fullness and energy here.',
                        name: activeUserName || 'this profile',
                      })}
                    </p>
                  </div>
                </CardContent>
              </Card>
            ))}
          <MedicationStacksCard
            dues={dueDoses}
            isLogged={isDueLogged}
            isSimple={isStackLoggable}
            canWrite={courseDue.scope.canWrite}
            logDues={logStackDues}
          />
          {/* Today's Medications */}
          {showMedicationCard &&
            renderDoseCard({
              title: t(
                'medications.today.medicationsTitle',
                "Today's medications"
              ),
              description: t(
                'medications.today.medicationsDescription',
                'Track scheduled doses and log as-needed medications'
              ),
              emptyDueText: t(
                'medications.today.noMedicationDoses',
                'No scheduled doses today — log any medication as-needed below.'
              ),
              emptyPrnText: t(
                'medications.today.noPrnMedications',
                'No as-needed or non-scheduled medications configured.'
              ),
              loadingPrnText: t(
                'medications.today.loadingMedications',
                'Loading active medications…'
              ),
              Icon: Pill,
              accentBg: 'bg-blue-100 dark:bg-blue-900/50',
              accentFg: 'text-blue-500',
              dues: medicationDues,
              prns: medicationPrns,
            })}
          {showSupplementCard &&
            renderDoseCard({
              title: t(
                'medications.today.supplementsTitle',
                "Today's supplements"
              ),
              description: t(
                'medications.today.supplementsDescription',
                'Track scheduled doses and log as-needed supplements'
              ),
              emptyDueText: t(
                'medications.today.noSupplementDoses',
                'No scheduled doses today — log any supplement as-needed below.'
              ),
              emptyPrnText: t(
                'medications.today.noPrnSupplements',
                'No as-needed or non-scheduled supplements configured.'
              ),
              loadingPrnText: t(
                'medications.today.loadingSupplements',
                'Loading active supplements…'
              ),
              Icon: Tablets,
              accentBg: 'bg-emerald-100 dark:bg-emerald-900/50',
              accentFg: 'text-emerald-500',
              dues: supplementDues,
              prns: supplementPrns,
            })}
        </div>

        <div className="space-y-6">
          {/* Today Activity Log Column */}
          <div>
            <Card className="h-full">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/50">
                    <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />
                  </span>
                  {t('medications.today.loggedActivity', 'Logged today')}
                </CardTitle>
                <CardDescription>
                  {t(
                    'medications.today.loggedActivityDescription',
                    "Everything you've taken or skipped on this date."
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {loadingEntries && (
                  <p className="text-sm text-muted-foreground">
                    {t('medications.today.loadingHistory', 'Loading history…')}
                  </p>
                )}
                {!loadingEntries && entries.length === 0 && (
                  <div className="text-center py-8 text-sm text-muted-foreground">
                    {t(
                      'medications.today.noIntake',
                      'No entries logged yet today.'
                    )}
                  </div>
                )}
                {entries.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/10 text-sm"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <MedTypeIcon
                        typeId={
                          meds.find((m) => m.id === entry.medication_id)
                            ?.type_id
                        }
                        isGlp1={
                          meds.find((m) => m.id === entry.medication_id)
                            ?.is_glp1
                        }
                        className="h-4 w-4 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="font-medium text-foreground truncate">
                          {entry.med_name_snapshot}
                        </p>
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-0.5">
                          <span className="tabular-nums font-medium">
                            {formatEntryTime(entry.taken_at)}
                          </span>
                          <span>•</span>
                          <Badge
                            variant="secondary"
                            className={`text-[10px] px-1.5 py-0 border-none font-semibold ${
                              entry.status === 'taken'
                                ? 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300'
                                : entry.status === 'prn_taken'
                                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                                  : entry.status === 'snoozed'
                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                    : 'bg-gray-100 text-gray-800 dark:bg-gray-850 dark:text-gray-300'
                            }`}
                          >
                            {entry.status === 'taken'
                              ? t('medications.today.taken', 'Taken')
                              : entry.status === 'prn_taken'
                                ? t('medications.today.prnTaken', 'PRN Taken')
                                : entry.status === 'snoozed'
                                  ? t('medications.today.snoozed', 'Snoozed')
                                  : t(
                                      'medications.calendar.skipped',
                                      'Skipped'
                                    )}
                          </Badge>
                        </div>
                        {entry.notes && (
                          <p className="text-[11px] text-muted-foreground italic mt-1">
                            {t('medications.today.note2', 'Note: {{notes}}', {
                              notes: entry.notes,
                            })}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground"
                        onClick={() => openEditEntry(entry)}
                        disabled={isPending}
                        aria-label={t(
                          'medications.today.editEntryTime',
                          'Edit entry time'
                        )}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        onClick={() => handleUndoEntry(entry)}
                        disabled={isPending}
                        aria-label={t(
                          'medications.today.removeEntry',
                          'Remove entry'
                        )}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      {managedDose &&
        managedDose.scopeKey === courseDue.scope.key &&
        courseDue.scope.ready &&
        courseDue.scope.isCurrent() && (
          <MedicationCourseDoseDialog
            key={`${managedDose.scopeKey}:${managedDose.due.schedule.course_slot_key}`}
            med={managedDose.due.medication}
            slot={managedDose.due.schedule as MedicationCourseExpectedSlot}
            prepared={
              resolvePreparedMedicationRoute(managedDose.due.medication) !==
              null
            }
            takenAt={managedDose.takenAt}
            notes={managedDose.notes}
            onRefresh={async () => {
              const result = await courseDue.query.refetch();
              if (
                !courseDue.scope.isCurrent() ||
                managedDose.scopeKey !== courseDue.scope.key
              )
                return null;
              return (
                result.data?.slots.find(
                  (slot) =>
                    slot.course_slot_key ===
                    managedDose.due.schedule.course_slot_key
                ) ?? null
              );
            }}
            onClose={() => setManagedDose(null)}
            onLogged={() => {
              const key = managedDose.due.schedule.course_slot_key!;
              setLogNotes((previous) => {
                const copy = { ...previous };
                delete copy[key];
                return copy;
              });
              setManagedDose(null);
            }}
          />
        )}
      {/* Compact site prompt for GLP-1 injectables logged from this tab */}
      {pendingInjection && (
        <Glp1QuickLogDialog
          med={pendingInjection.medication}
          onConfirm={handleConfirmQuickLog}
          onClose={() => setPendingInjection(null)}
          isPending={logInjectionMutation.isPending}
        />
      )}

      {/* Edit logged dose time/notes */}
      <Dialog
        open={!!editingEntry}
        onOpenChange={(open) => !open && setEditingEntry(null)}
      >
        <DialogContent className="max-w-sm max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {t('medications.today.editLogged', 'Edit logged dose')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {editingEntry?.med_name_snapshot && (
              <p className="text-sm font-medium">
                {editingEntry.med_name_snapshot}
              </p>
            )}
            <div className="space-y-1">
              <Label
                id="medication-taken-at-label"
                className="text-xs text-muted-foreground"
              >
                {t('medications.today.takenAt', 'Taken at')}
              </Label>
              <DateTimeInput
                aria-labelledby="medication-taken-at-label"
                value={editTime}
                onChange={setEditTime}
              />
            </div>
            {editingEntry?.entry_type === 'injection' && (
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">
                  {t('medications.glp1.injectionSite', 'Injection site')}
                </Label>
                <Select value={editSite} onValueChange={setEditSite}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">—</SelectItem>
                    {INJECTION_SITES.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {t('medications.sites.label.' + s.id, s.label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">
                {t('medications.glp1.notes', 'Notes')}
              </Label>
              <Input
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
              />
            </div>
          </div>
          {editingEntry &&
            editScopeKey === courseDue.scope.key &&
            courseDue.scope.ready && (
              <MedicationCourseAttributionPicker
                medicationId={editingEntry.medication_id}
                initial={{
                  course_revision_id: editingEntry.course_revision_id,
                  course_rule_id: editingEntry.course_rule_id,
                  course_step_id: editingEntry.course_step_id,
                  course_slot_key: editingEntry.course_slot_key,
                  scheduled_day: editingEntry.scheduled_day,
                  scheduled_for: editingEntry.scheduled_for,
                }}
                value={editAttribution}
                onChange={setEditAttribution}
                disabled={isPending || !courseDue.scope.canWrite}
              />
            )}
          {editStale && (
            <p role="alert">
              {t(
                'medications.courses.staleDose',
                'The course changed. Refresh the checklist and review the dose before trying again. Your draft has been kept.'
              )}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditingEntry(null)}>
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button
              onClick={handleSaveEditEntry}
              disabled={isPending || editStale}
            >
              {isPending
                ? t('common.saving', 'Saving...')
                : t('common.save', 'Save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MissedDoseHint({
  policy,
  hours,
}: {
  policy: 'prompt' | 'skip' | 'take_now';
  hours: number | null;
}) {
  const { t } = useTranslation();
  if (policy === 'prompt' || hours === null || hours < 1) return null;
  return (
    <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
      {policy === 'skip'
        ? t(
            'medications.missedPolicy.skip',
            'Overdue by {{hours}} h. You set this medication to skip a missed dose.',
            { hours }
          )
        : t(
            'medications.missedPolicy.takeNow',
            'Overdue by {{hours}} h. You set this medication to take a missed dose when you notice.',
            { hours }
          )}
    </p>
  );
}
