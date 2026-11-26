import { PrismaService } from '../../core/database/prisma.service';
import { SCORED_STATUSES } from '../analytics/metrics.service';
import { today } from '../routines/routines.service';
import {
  combineStatuses,
  PHASES,
  PROJECT_SCOPE,
  SET_IN_ORDER_STEPS,
  SORT_STEPS,
  STEP_BY_KEY,
  StepStatus,
  STEPS,
} from './implementation-plan';

/** Red tags whose item is still in the area (every other status means it was taken out or decided). */
const IN_AREA_RED_TAG_STATUSES = ['RED_TAGGED'];
/** Daily routine recorded on this many of the last HABIT_WINDOW_DAYS days counts as a habit. */
const HABIT_WINDOW_DAYS = 14;
const HABIT_MIN_DAYS = 10;

export interface ProjectForProgress {
  id: string;
  startDate: Date;
  kaizenStartDate: Date | null;
  kaizenEndDate: Date | null;
  vision: string | null;
  sortingCriteria: string | null;
  redTagAreaId: string | null;
  areas: AreaForProgress[];
}

export interface AreaForProgress {
  id: string;
  locationId: string;
  ownerId: string | null;
  championId: string | null;
  teamMemberIds: string[];
  beforePhotoUrl: string | null;
  proposedAfterPhotoUrl: string | null;
  actualAfterPhotoUrl: string | null;
  keyImprovements: string[];
  expectedBenefits: string[];
  sustainmentPoints: string[];
}

export interface ManualConfirmation {
  note: string | null;
  completedById: string | null;
  completedAt: Date;
}

export interface StepResult {
  key: string;
  /** Final status (a manual confirmation makes it DONE). */
  status: StepStatus;
  /** Status derived from the app's records alone. */
  auto: StepStatus;
  detail: string;
  manual: ManualConfirmation | null;
}

export interface AreaProgress {
  steps: StepResult[];
  sortStatus: StepStatus;
  setInOrderStatus: StepStatus;
  phaseStatus: Record<number, StepStatus>;
  done: number;
  total: number;
  percent: number;
  baseline: { score: number; at: Date; auditCode: string } | null;
  latest: { score: number; at: Date; auditCode: string } | null;
  certifiedUserIds: string[];
  storyboardComplete: boolean;
}

export interface PhaseProgress {
  phase: number;
  status: StepStatus;
  done: number;
  inProgress: number;
  total: number;
  percent: number;
}

export interface ProjectProgress {
  projectSteps: StepResult[];
  areas: Map<string, AreaProgress>;
  phases: PhaseProgress[];
  done: number;
  inProgress: number;
  total: number;
  percent: number;
}

const fmtDate = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const pct = (n: number) => `${Math.round(n)}%`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Inputs for one area's evaluation, gathered in a few batched queries per call. */
interface AreaRecords {
  audits: Array<{ score: number; at: Date; auditCode: string }>;
  redTags: string[];
  layoutMap: boolean;
  cleaningStandard: boolean;
  evidenceCategories: Set<string>;
  shadowTools: number;
  shineChecks: number;
  routineDays: number;
  publishedStandard: boolean;
}

/**
 * Derives the status of every step of one or more projects from the records kept elsewhere in the app
 * (audits, red tags, documents, before / after photos, daily routines, standards, training), plus the steps
 * confirmed by hand. Records count from the project's start date where "since the project began" matters.
 */
export async function evaluateProjects(prisma: PrismaService, tenantId: string, projects: ProjectForProgress[]): Promise<Map<string, ProjectProgress>> {
  const result = new Map<string, ProjectProgress>();
  if (projects.length === 0) return result;

  const locationIds = [...new Set(projects.flatMap((p) => p.areas.map((a) => a.locationId)))];
  const earliestStart = new Date(Math.min(...projects.map((p) => p.startDate.getTime())));
  const teamIds = [...new Set(projects.flatMap((p) => p.areas.flatMap((a) => [a.championId, ...a.teamMemberIds].filter((id): id is string => !!id))))];
  const habitDays = Array.from({ length: HABIT_WINDOW_DAYS }, (_, i) => today(new Date(Date.now() - i * 86400000)));
  const now = new Date();

  // `in: []` matches nothing, so a project without areas needs no special case
  const [audits, redTags, documents, evidence, routineItems, routineChecks, standards, certificates, states] = await Promise.all([
    prisma.auditExecution.findMany({
      where: { tenantId, locationId: { in: locationIds }, status: { in: SCORED_STATUSES }, completedAt: { gte: earliestStart } },
      select: { locationId: true, overallScore: true, completedAt: true, auditCode: true },
      orderBy: { completedAt: 'asc' },
    }),
    prisma.redTag.findMany({
      where: { tenantId, locationId: { in: locationIds }, taggedDate: { gte: earliestStart }, status: { not: 'CANCELLED' } },
      select: { locationId: true, status: true, taggedDate: true },
    }),
    prisma.locationDocument.findMany({
      where: { tenantId, locationId: { in: locationIds }, docType: { in: ['LAYOUT_MAP', 'CLEANING_STANDARD'] } },
      select: { locationId: true, docType: true },
    }),
    prisma.locationEvidence.findMany({
      where: { tenantId, locationId: { in: locationIds }, category: { in: ['S2_SET_IN_ORDER', 'S3_SHINE', 'S4_STANDARDIZE'] }, createdAt: { gte: earliestStart } },
      select: { locationId: true, category: true, createdAt: true },
    }),
    prisma.routineItem.findMany({
      where: { tenantId, locationId: { in: locationIds }, isActive: true },
      select: { locationId: true, kind: true, category: true },
    }),
    prisma.routineCheck.findMany({
      where: { tenantId, locationId: { in: locationIds }, checkDate: { in: habitDays } },
      select: { locationId: true, checkDate: true },
      distinct: ['locationId', 'checkDate'],
    }),
    prisma.standard.findMany({
      where: { tenantId, status: 'PUBLISHED', targetLocationId: { in: locationIds } },
      select: { targetLocationId: true },
    }),
    teamIds.length
      ? prisma.trainingCertificate.findMany({
          where: { tenantId, userId: { in: teamIds }, revokedAt: null, validUntil: { gt: now } },
          select: { userId: true },
        })
      : Promise.resolve([] as Array<{ userId: string }>),
    prisma.implementationStepState.findMany({
      where: { tenantId, projectId: { in: projects.map((p) => p.id) } },
      select: { projectId: true, scopeKey: true, stepKey: true, note: true, completedById: true, completedAt: true },
    }),
  ]);

  const certified = new Set(certificates.map((c) => c.userId));
  const manual = new Map(states.map((s) => [`${s.projectId}|${s.scopeKey}|${s.stepKey}`, { note: s.note, completedById: s.completedById, completedAt: s.completedAt }]));

  /** One area's records, limited to what happened since the project started. */
  const recordsFor = (locationId: string, since: Date): AreaRecords => {
    const docs = documents.filter((d) => d.locationId === locationId);
    const items = routineItems.filter((r) => r.locationId === locationId);
    return {
      audits: audits
        .filter((a) => a.locationId === locationId && a.completedAt && a.completedAt >= since)
        .map((a) => ({ score: a.overallScore, at: a.completedAt as Date, auditCode: a.auditCode })),
      redTags: redTags.filter((t) => t.locationId === locationId && t.taggedDate >= since).map((t) => t.status),
      layoutMap: docs.some((d) => d.docType === 'LAYOUT_MAP'),
      cleaningStandard: docs.some((d) => d.docType === 'CLEANING_STANDARD'),
      evidenceCategories: new Set(evidence.filter((e) => e.locationId === locationId && e.createdAt >= since).map((e) => e.category)),
      shadowTools: items.filter((r) => r.kind === 'SHADOW_TOOL').length,
      shineChecks: items.filter((r) => r.kind === 'KAMISHIBAI' && r.category === 'S3_SHINE').length,
      routineDays: routineChecks.filter((c) => c.locationId === locationId).length,
      publishedStandard: standards.some((s) => s.targetLocationId === locationId),
    };
  };

  for (const project of projects) {
    const finish = (scopeKey: string, key: string, auto: StepStatus, detail: string): StepResult => {
      const def = STEP_BY_KEY.get(key);
      const confirmation = def && def.manual !== 'NONE' ? manual.get(`${project.id}|${scopeKey}|${key}`) ?? null : null;
      return { key, auto, status: confirmation ? 'DONE' : auto, detail: confirmation ? confirmation.note || detail : detail, manual: confirmation };
    };

    // ---- Project-level steps
    const kaizenStarted = project.kaizenStartDate ? project.kaizenStartDate <= now : false;
    const projectSteps: StepResult[] = [
      finish(PROJECT_SCOPE, '1.1', project.areas.length ? 'DONE' : 'NOT_STARTED', project.areas.length ? `${plural(project.areas.length, 'area')} in the project` : 'No areas yet'),
      finish(PROJECT_SCOPE, '1.3', 'NOT_STARTED', 'Not confirmed yet'),
      finish(
        PROJECT_SCOPE,
        '1.4',
        project.kaizenStartDate && project.kaizenEndDate ? 'DONE' : 'NOT_STARTED',
        project.kaizenStartDate && project.kaizenEndDate ? `Kaizen days ${fmtDate(project.kaizenStartDate)} – ${fmtDate(project.kaizenEndDate)}` : 'Kaizen days not set',
      ),
      finish(
        PROJECT_SCOPE,
        '1.5',
        kaizenStarted ? 'IN_PROGRESS' : 'NOT_STARTED',
        kaizenStarted ? 'Kaizen days have started; confirm when the program is complete' : project.kaizenStartDate ? `Starts ${fmtDate(project.kaizenStartDate)}` : 'Set the kaizen days first',
      ),
      finish(PROJECT_SCOPE, '1.6', project.vision?.trim() ? 'IN_PROGRESS' : 'NOT_STARTED', project.vision?.trim() ? 'Vision written; confirm once communicated' : 'Vision not written yet'),
      finish(PROJECT_SCOPE, '3.1', project.sortingCriteria?.trim() ? 'DONE' : 'NOT_STARTED', project.sortingCriteria?.trim() ? 'Sorting criteria written' : 'Sorting criteria not written yet'),
      finish(PROJECT_SCOPE, '3.2', project.redTagAreaId ? 'DONE' : 'NOT_STARTED', project.redTagAreaId ? 'Red-tag area chosen' : 'Red-tag area not chosen yet'),
    ];

    // ---- Area-level steps
    const areas = new Map<string, AreaProgress>();
    for (const area of project.areas) {
      const r = recordsFor(area.locationId, project.startDate);
      const team = [...new Set([area.championId, ...area.teamMemberIds].filter((id): id is string => !!id))];
      const certifiedTeam = team.filter((id) => certified.has(id));
      const baseline = r.audits[0] ?? null;
      const latest = r.audits.length > 1 ? r.audits[r.audits.length - 1] : null;
      const hasAfter = !!(area.actualAfterPhotoUrl || area.proposedAfterPhotoUrl);
      const storyboardParts = [!!area.beforePhotoUrl, hasAfter, area.keyImprovements.length > 0, area.expectedBenefits.length > 0, area.sustainmentPoints.length > 0];
      const storyboardFilled = storyboardParts.filter(Boolean).length;
      const tagsInArea = r.redTags.filter((s) => IN_AREA_RED_TAG_STATUSES.includes(s)).length;
      const s = (key: string, auto: StepStatus, detail: string) => finish(area.id, key, auto, detail);

      const steps: StepResult[] = [
        s(
          '1.2',
          area.championId && area.teamMemberIds.length ? 'DONE' : area.championId || area.teamMemberIds.length ? 'IN_PROGRESS' : 'NOT_STARTED',
          area.championId && area.teamMemberIds.length
            ? `Champion and ${plural(area.teamMemberIds.length, 'team member')}`
            : area.championId
              ? 'Champion chosen; add team members'
              : area.teamMemberIds.length
                ? 'Team chosen; choose a champion'
                : 'No champion or team yet',
        ),
        s('2.1', baseline ? 'DONE' : 'NOT_STARTED', baseline ? `${baseline.auditCode} on ${fmtDate(baseline.at)}` : 'No audit since the project started'),
        s('2.2', area.beforePhotoUrl ? 'DONE' : 'NOT_STARTED', area.beforePhotoUrl ? 'Before photo on the storyboard' : 'No before photo yet'),
        s('2.3', baseline ? 'DONE' : 'NOT_STARTED', baseline ? `Initial score ${pct(baseline.score)}` : 'No score recorded yet'),
        s(
          '2.4',
          storyboardFilled === storyboardParts.length ? 'DONE' : storyboardFilled > 0 ? 'IN_PROGRESS' : 'NOT_STARTED',
          storyboardFilled === storyboardParts.length ? 'Storyboard complete' : `${storyboardFilled} of ${storyboardParts.length} storyboard sections filled`,
        ),
        s(
          '3.3',
          r.redTags.length === 0 ? 'NOT_STARTED' : tagsInArea > 0 ? 'IN_PROGRESS' : 'DONE',
          r.redTags.length === 0
            ? 'No red tags since the project started'
            : tagsInArea > 0
              ? `${plural(tagsInArea, 'tagged item')} still in the area (${r.redTags.length} tagged)`
              : r.redTags.length === 1
                ? 'The tagged item was moved out of the area'
                : `All ${r.redTags.length} tagged items moved out of the area`,
        ),
        s('4.1', r.layoutMap ? 'DONE' : 'NOT_STARTED', r.layoutMap ? 'Layout map attached' : 'No layout map attached'),
        s('4.2', 'NOT_STARTED', 'Not confirmed yet'),
        s(
          '4.3',
          r.evidenceCategories.has('S2_SET_IN_ORDER') || r.shadowTools > 0 ? 'DONE' : 'NOT_STARTED',
          r.evidenceCategories.has('S2_SET_IN_ORDER')
            ? 'Set in order before / after photo added'
            : r.shadowTools > 0
              ? `Shadow board with ${plural(r.shadowTools, 'tool')}`
              : 'No set-in-order evidence yet',
        ),
        s(
          '5.1',
          r.shineChecks > 0 ? 'DONE' : r.cleaningStandard || r.evidenceCategories.has('S3_SHINE') ? 'IN_PROGRESS' : 'NOT_STARTED',
          r.shineChecks > 0
            ? `${plural(r.shineChecks, 'daily Shine check')} in the routine`
            : r.cleaningStandard
              ? 'Cleaning standard attached; add a daily Shine check'
              : r.evidenceCategories.has('S3_SHINE')
                ? 'Shine before / after photo added; add a daily Shine check'
                : 'No shine plan yet',
        ),
        s('6.1', area.ownerId ? 'DONE' : 'NOT_STARTED', area.ownerId ? 'Area owner assigned' : 'No area owner'),
        s(
          '6.2',
          r.publishedStandard || r.evidenceCategories.has('S4_STANDARDIZE') ? 'DONE' : 'NOT_STARTED',
          r.publishedStandard ? 'Published standard for this area' : r.evidenceCategories.has('S4_STANDARDIZE') ? 'Standardize before / after photo added' : 'No area standard yet',
        ),
        s(
          '7.1',
          team.length === 0 || certifiedTeam.length === 0 ? 'NOT_STARTED' : certifiedTeam.length === team.length ? 'DONE' : 'IN_PROGRESS',
          team.length === 0 ? 'Add the team first' : `${certifiedTeam.length} of ${plural(team.length, 'person', 'people')} certified`,
        ),
        s(
          '7.2',
          r.routineDays >= HABIT_MIN_DAYS ? 'DONE' : r.routineDays > 0 ? 'IN_PROGRESS' : 'NOT_STARTED',
          `Daily routine recorded on ${r.routineDays} of the last ${HABIT_WINDOW_DAYS} days`,
        ),
        s(
          '7.3',
          baseline && latest ? (latest.score >= baseline.score ? 'DONE' : 'IN_PROGRESS') : 'NOT_STARTED',
          baseline && latest ? `Latest ${pct(latest.score)} vs initial ${pct(baseline.score)}` : 'Needs a follow-up audit',
        ),
      ];

      const byKey = new Map(steps.map((st) => [st.key, st.status]));
      const phaseStatus: Record<number, StepStatus> = {};
      for (const phase of PHASES) {
        const keys = STEPS.filter((d) => d.phase === phase.phase && d.scope === 'AREA').map((d) => d.key);
        phaseStatus[phase.phase] = combineStatuses(keys.map((k) => byKey.get(k) ?? 'NOT_STARTED'));
      }
      const done = steps.filter((st) => st.status === 'DONE').length;
      areas.set(area.id, {
        steps,
        sortStatus: combineStatuses(SORT_STEPS.map((k) => byKey.get(k) ?? 'NOT_STARTED')),
        setInOrderStatus: combineStatuses(SET_IN_ORDER_STEPS.map((k) => byKey.get(k) ?? 'NOT_STARTED')),
        phaseStatus,
        done,
        total: steps.length,
        percent: steps.length ? Math.round((done / steps.length) * 100) : 0,
        baseline,
        latest,
        certifiedUserIds: certifiedTeam,
        storyboardComplete: storyboardFilled === storyboardParts.length,
      });
    }

    // ---- Phase and project totals: a project step counts once, an area step once per area
    const instances: Array<{ phase: number; status: StepStatus }> = [
      ...projectSteps.map((st) => ({ phase: STEP_BY_KEY.get(st.key)?.phase ?? 0, status: st.status })),
      ...[...areas.values()].flatMap((a) => a.steps.map((st) => ({ phase: STEP_BY_KEY.get(st.key)?.phase ?? 0, status: st.status }))),
    ];
    const phases: PhaseProgress[] = PHASES.map((p) => {
      const list = instances.filter((i) => i.phase === p.phase);
      const done = list.filter((i) => i.status === 'DONE').length;
      const inProgress = list.filter((i) => i.status === 'IN_PROGRESS').length;
      return {
        phase: p.phase,
        status: combineStatuses(list.map((i) => i.status)),
        done,
        inProgress,
        total: list.length,
        percent: list.length ? Math.round((done / list.length) * 100) : 0,
      };
    });
    const done = instances.filter((i) => i.status === 'DONE').length;
    const inProgress = instances.filter((i) => i.status === 'IN_PROGRESS').length;
    result.set(project.id, {
      projectSteps,
      areas,
      phases,
      done,
      inProgress,
      total: instances.length,
      percent: instances.length ? Math.round((done / instances.length) * 100) : 0,
    });
  }
  return result;
}
