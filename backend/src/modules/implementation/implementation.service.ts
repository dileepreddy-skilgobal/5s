import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { AuthenticatedUser } from '../../core/auth/auth.types';
import { FILE_PATH, FilesService } from '../../core/storage/files.service';
import { nextSequenceCode } from '../../core/database/sequence-code';
import { RoleGroups } from '../../core/guards/role-groups';
import { defaultPhasePlan, PHASES, PROJECT_SCOPE, STEP_BY_KEY, STEPS } from './implementation-plan';
import { AreaForProgress, evaluateProjects, ProjectForProgress, ProjectProgress } from './implementation-progress';
import { ProposedImageService } from './proposed-image.service';
import { SlideTextService } from './slide-text.service';
import { prepareSlideImage, StoryboardDeck, StoryboardSlide, storyboardPdf, storyboardPptx } from './storyboard-export';

/** Roles that plan and run 5S projects (create, edit, choose areas and teams). */
const PROJECT_MANAGER_ROLES: readonly string[] = RoleGroups.PROJECT_MANAGERS;
/** Line managers may also set up the teams of the areas in a project. */
const TEAM_EDITOR_ROLES = [...PROJECT_MANAGER_ROLES, 'DEPT_HEAD'];
const MAX_AREAS = 100;
const MAX_TEAM = 30;
/** A generation still "pending" after this long was lost (e.g. a server restart) and can be retried. */
const AI_STALE_MS = 5 * 60000;
const FILE_REF = /^\/api\/v1\/files\/[0-9a-f-]{36}$/i;

export interface CreateProjectInput {
  name: string;
  description?: string;
  vision?: string;
  championId?: string;
  startDate: string;
  targetEndDate: string;
  kaizenStartDate?: string;
  kaizenEndDate?: string;
  locationIds?: string[];
}

export interface UpdateProjectInput {
  name?: string;
  description?: string | null;
  vision?: string | null;
  sortingCriteria?: string | null;
  championId?: string | null;
  status?: string;
  startDate?: string;
  targetEndDate?: string;
  kaizenStartDate?: string | null;
  kaizenEndDate?: string | null;
  redTagAreaId?: string | null;
}

export interface UpdateAreaInput {
  championId?: string | null;
  teamMemberIds?: string[];
  beforePhotoUrl?: string | null;
  proposedAfterPhotoUrl?: string | null;
  actualAfterPhotoUrl?: string | null;
  keyImprovements?: string[];
  expectedBenefits?: string[];
  sustainmentPoints?: string[];
  beforeCaption?: string | null;
  afterCaption?: string | null;
}

const projectInclude = {
  redTagArea: { select: { id: true, name: true, areaCode: true, deletedAt: true } },
  phases: { orderBy: { phase: 'asc' } },
  areas: {
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: {
      location: {
        select: {
          id: true,
          name: true,
          areaCode: true,
          locationType: true,
          heroPhotoUrl: true,
          ownerId: true,
          backupOwnerId: true,
          deletedAt: true,
          orgNode: { select: { id: true, name: true, nodeType: true } },
        },
      },
    },
  },
} satisfies Prisma.ImplementationProjectInclude;

type ProjectRecord = Prisma.ImplementationProjectGetPayload<{ include: typeof projectInclude }>;
type AreaRecord = ProjectRecord['areas'][number];

const parseList = (json: string | null | undefined): string[] => {
  try {
    const v: unknown = JSON.parse(json || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const cleanList = (items: string[] | undefined, max: number) => (items ?? []).map((s) => s.trim()).filter(Boolean).slice(0, max);
const toDate = (value: string, field: string) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new BadRequestException(`${field} is not a valid date`);
  return d;
};
const optionalText = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
const fullName = (u: { firstName: string; lastName: string } | undefined) => (u ? `${u.firstName} ${u.lastName}`.trim() : null);

/**
 * 5S implementation projects: the seven-phase rollout plan with its Gantt dates, the areas and their teams, the
 * per-area storyboard slides (before / proposed after photos, improvements, benefits, sustainment) and their
 * PDF / PowerPoint export. Step progress comes from evaluateProjects; only a few steps are confirmed by hand.
 */
@Injectable()
export class ImplementationService {
  private readonly logger = new Logger(ImplementationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly proposedImages: ProposedImageService,
    private readonly slideText: SlideTextService,
  ) {}

  // ---------------------------------------------------------------------------
  // Permissions
  // ---------------------------------------------------------------------------

  private isManager(actor: AuthenticatedUser) {
    return actor.isSuperAdmin || actor.roles.some((r) => PROJECT_MANAGER_ROLES.includes(r));
  }

  private canEditTeams(actor: AuthenticatedUser) {
    return actor.isSuperAdmin || actor.roles.some((r) => TEAM_EDITOR_ROLES.includes(r));
  }

  /** Managers, line managers, and the area's owner, backup owner or champion may work on an area's storyboard. */
  private canEditArea(actor: AuthenticatedUser, area: AreaRecord) {
    return (
      this.canEditTeams(actor) ||
      area.location.ownerId === actor.userId ||
      area.location.backupOwnerId === actor.userId ||
      area.championId === actor.userId
    );
  }

  private assertManager(actor: AuthenticatedUser) {
    if (!this.isManager(actor)) throw new ForbiddenException('Only an organization administrator, plant head or 5S coordinator can change the project plan.');
  }

  // ---------------------------------------------------------------------------
  // Loading
  // ---------------------------------------------------------------------------

  private async load(tenantId: string, id: string): Promise<ProjectRecord> {
    const project = await this.prisma.implementationProject.findFirst({ where: { id, tenantId }, include: projectInclude });
    if (!project) throw new NotFoundException('Project not found');
    // Areas whose location was deleted drop out of the project (the location is kept in history)
    return { ...project, areas: project.areas.filter((a) => !a.location.deletedAt) };
  }

  private async area(tenantId: string, projectId: string, areaId: string) {
    const project = await this.load(tenantId, projectId);
    const area = project.areas.find((a) => a.id === areaId);
    if (!area) throw new NotFoundException('Area not found in this project');
    return { project, area };
  }

  private forProgress(p: ProjectRecord): ProjectForProgress {
    return {
      id: p.id,
      startDate: p.startDate,
      kaizenStartDate: p.kaizenStartDate,
      kaizenEndDate: p.kaizenEndDate,
      vision: p.vision,
      sortingCriteria: p.sortingCriteria,
      redTagAreaId: p.redTagArea && !p.redTagArea.deletedAt ? p.redTagAreaId : null,
      areas: p.areas.map(
        (a): AreaForProgress => ({
          id: a.id,
          locationId: a.locationId,
          ownerId: a.location.ownerId,
          championId: a.championId,
          teamMemberIds: parseList(a.teamMemberIds),
          beforePhotoUrl: a.beforePhotoUrl,
          proposedAfterPhotoUrl: a.proposedAfterPhotoUrl,
          actualAfterPhotoUrl: a.actualAfterPhotoUrl,
          keyImprovements: parseList(a.keyImprovements),
          expectedBenefits: parseList(a.expectedBenefits),
          sustainmentPoints: parseList(a.sustainmentPoints),
        }),
      ),
    };
  }

  private async userNames(tenantId: string, ids: Array<string | null | undefined>) {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (!unique.length) return new Map<string, { firstName: string; lastName: string; jobTitle: string | null }>();
    const users = await this.prisma.user.findMany({
      where: { tenantId, id: { in: unique }, deletedAt: undefined },
      select: { id: true, firstName: true, lastName: true, jobTitle: true },
    });
    return new Map(users.map((u) => [u.id, u]));
  }

  /** Users must belong to the organization (and not be deleted) to join a project. */
  private async assertUsers(tenantId: string, ids: Array<string | null | undefined>) {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (!unique.length) return;
    const found = await this.prisma.user.count({ where: { tenantId, id: { in: unique } } });
    if (found !== unique.length) throw new BadRequestException('One or more people were not found in this organization.');
  }

  private async assertLocations(tenantId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const locations = await this.prisma.location.findMany({ where: { tenantId, id: { in: unique } }, select: { id: true, ownerId: true } });
    if (locations.length !== unique.length) throw new BadRequestException('One or more areas were not found.');
    return locations;
  }

  /** Photos on a slide must be files stored for this organization. */
  private async assertFileRefs(tenantId: string, refs: Array<string | null | undefined>) {
    for (const ref of refs) {
      if (!ref) continue;
      if (!FILE_REF.test(ref)) throw new BadRequestException('Photos must be uploaded images.');
      const file = await this.prisma.storedFile.findFirst({ where: { id: ref.slice(FILE_PATH.length).toLowerCase(), tenantId }, select: { contentType: true } });
      if (!file || !file.contentType.startsWith('image/')) throw new BadRequestException('Photos must be uploaded images.');
    }
  }

  // ---------------------------------------------------------------------------
  // Views
  // ---------------------------------------------------------------------------

  catalogue() {
    return { phases: PHASES, steps: STEPS, aiImageGeneration: this.proposedImages.enabled, aiSlideText: this.slideText.enabled };
  }

  async list(tenantId: string) {
    const projects = await this.prisma.implementationProject.findMany({
      where: { tenantId },
      include: projectInclude,
      orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
      take: 200,
    });
    const visible = projects.map((p) => ({ ...p, areas: p.areas.filter((a) => !a.location.deletedAt) }));
    const progress = await evaluateProjects(this.prisma, tenantId, visible.map((p) => this.forProgress(p)));
    const names = await this.userNames(tenantId, visible.map((p) => p.championId));
    const now = new Date();
    return visible.map((p) => {
      const pr = progress.get(p.id) as ProjectProgress;
      const current = this.currentPhase(p, now);
      const late = p.phases.filter((ph) => ph.plannedEnd < now && pr.phases.find((x) => x.phase === ph.phase)?.status !== 'DONE').length;
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        description: p.description,
        status: p.status,
        startDate: p.startDate,
        targetEndDate: p.targetEndDate,
        champion: p.championId ? { id: p.championId, name: fullName(names.get(p.championId)) } : null,
        areaCount: p.areas.length,
        progress: { percent: pr.percent, done: pr.done, inProgress: pr.inProgress, total: pr.total },
        currentPhase: current,
        latePhases: late,
        sortDone: [...pr.areas.values()].filter((a) => a.sortStatus === 'DONE').length,
        setInOrderDone: [...pr.areas.values()].filter((a) => a.setInOrderStatus === 'DONE').length,
        coverPhotoUrl: p.areas.find((a) => a.actualAfterPhotoUrl || a.beforePhotoUrl)?.actualAfterPhotoUrl ?? p.areas.find((a) => a.beforePhotoUrl)?.beforePhotoUrl ?? null,
      };
    });
  }

  /** The phase whose planned dates include today (before the start: phase 1; after the end: the last phase). */
  private currentPhase(p: { phases: Array<{ phase: number; plannedStart: Date; plannedEnd: Date }> }, now: Date): number | null {
    if (!p.phases.length) return null;
    const endOfToday = new Date(now);
    endOfToday.setHours(23, 59, 59, 999);
    const active = p.phases.filter((ph) => ph.plannedStart <= endOfToday && ph.plannedEnd >= new Date(now.toDateString()));
    if (active.length) return active[active.length - 1].phase;
    if (p.phases[0].plannedStart > now) return p.phases[0].phase;
    return p.phases[p.phases.length - 1].phase;
  }

  async get(tenantId: string, id: string, actor: AuthenticatedUser) {
    const project = await this.load(tenantId, id);
    return this.view(tenantId, project, actor);
  }

  private async view(tenantId: string, p: ProjectRecord, actor: AuthenticatedUser) {
    const progress = (await evaluateProjects(this.prisma, tenantId, [this.forProgress(p)])).get(p.id) as ProjectProgress;
    const allUserIds = [
      p.championId,
      p.createdById,
      ...p.areas.flatMap((a) => [a.championId, a.location.ownerId, a.location.backupOwnerId, ...parseList(a.teamMemberIds)]),
      ...progress.projectSteps.map((s) => s.manual?.completedById),
      ...[...progress.areas.values()].flatMap((a) => a.steps.map((s) => s.manual?.completedById)),
    ];
    const names = await this.userNames(tenantId, allUserIds);
    const person = (uid: string | null | undefined) => (uid ? { id: uid, name: fullName(names.get(uid)) ?? 'Former user', jobTitle: names.get(uid)?.jobTitle ?? null } : null);
    const step = (s: ProjectProgress['projectSteps'][number]) => ({
      key: s.key,
      status: s.status,
      auto: s.auto,
      detail: s.detail,
      manual: s.manual ? { note: s.manual.note, completedAt: s.manual.completedAt, completedBy: person(s.manual.completedById) } : null,
    });
    const now = new Date();
    const phaseRows = PHASES.map((def) => {
      const plan = p.phases.find((ph) => ph.phase === def.phase);
      const pr = progress.phases.find((x) => x.phase === def.phase);
      const status = pr?.status ?? 'NOT_STARTED';
      const health = !plan ? 'UNPLANNED' : status === 'DONE' ? 'DONE' : plan.plannedEnd < now ? 'LATE' : plan.plannedStart <= now ? 'ACTIVE' : 'UPCOMING';
      return {
        phase: def.phase,
        key: def.key,
        title: def.title,
        plannedStart: plan?.plannedStart ?? null,
        plannedEnd: plan?.plannedEnd ?? null,
        status,
        health,
        done: pr?.done ?? 0,
        inProgress: pr?.inProgress ?? 0,
        total: pr?.total ?? 0,
        percent: pr?.percent ?? 0,
      };
    });

    return {
      id: p.id,
      code: p.code,
      name: p.name,
      description: p.description,
      vision: p.vision,
      sortingCriteria: p.sortingCriteria,
      status: p.status,
      startDate: p.startDate,
      targetEndDate: p.targetEndDate,
      kaizenStartDate: p.kaizenStartDate,
      kaizenEndDate: p.kaizenEndDate,
      champion: person(p.championId),
      createdBy: person(p.createdById),
      redTagArea: p.redTagArea && !p.redTagArea.deletedAt ? { id: p.redTagArea.id, name: p.redTagArea.name, areaCode: p.redTagArea.areaCode } : null,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      currentPhase: this.currentPhase(p, now),
      progress: { percent: progress.percent, done: progress.done, inProgress: progress.inProgress, total: progress.total },
      phases: phaseRows,
      projectSteps: progress.projectSteps.map(step),
      areas: p.areas.map((a) => {
        const ap = progress.areas.get(a.id);
        const team = parseList(a.teamMemberIds);
        const certified = new Set(ap?.certifiedUserIds ?? []);
        const stale = a.aiStatus === 'PENDING' && a.aiRequestedAt && now.getTime() - a.aiRequestedAt.getTime() > AI_STALE_MS;
        return {
          id: a.id,
          location: {
            id: a.location.id,
            name: a.location.name,
            areaCode: a.location.areaCode,
            locationType: a.location.locationType,
            heroPhotoUrl: a.location.heroPhotoUrl,
            zone: a.location.orgNode ? { id: a.location.orgNode.id, name: a.location.orgNode.name, nodeType: a.location.orgNode.nodeType } : null,
            owner: person(a.location.ownerId),
          },
          champion: person(a.championId),
          team: team.map((uid) => ({ ...(person(uid) as { id: string; name: string; jobTitle: string | null }), certified: certified.has(uid) })),
          championCertified: a.championId ? certified.has(a.championId) : false,
          sortStatus: ap?.sortStatus ?? 'NOT_STARTED',
          setInOrderStatus: ap?.setInOrderStatus ?? 'NOT_STARTED',
          phaseStatus: ap?.phaseStatus ?? {},
          progress: { percent: ap?.percent ?? 0, done: ap?.done ?? 0, total: ap?.total ?? 0 },
          baseline: ap?.baseline ?? null,
          latest: ap?.latest ?? null,
          steps: (ap?.steps ?? []).map(step),
          slide: {
            beforePhotoUrl: a.beforePhotoUrl,
            proposedAfterPhotoUrl: a.proposedAfterPhotoUrl,
            proposedAfterSource: a.proposedAfterSource,
            actualAfterPhotoUrl: a.actualAfterPhotoUrl,
            beforeCaption: a.beforeCaption,
            afterCaption: a.afterCaption,
            keyImprovements: parseList(a.keyImprovements),
            expectedBenefits: parseList(a.expectedBenefits),
            sustainmentPoints: parseList(a.sustainmentPoints),
            complete: ap?.storyboardComplete ?? false,
            ai: {
              status: stale ? 'FAILED' : a.aiStatus,
              error: stale ? 'The image took too long and was abandoned. Try again.' : a.aiError,
              requestedAt: a.aiRequestedAt,
            },
          },
          canEdit: this.canEditArea(actor, a),
        };
      }),
      permissions: { canManage: this.isManager(actor), canEditTeams: this.canEditTeams(actor) },
    };
  }

  // ---------------------------------------------------------------------------
  // Project
  // ---------------------------------------------------------------------------

  async create(tenantId: string, actor: AuthenticatedUser, dto: CreateProjectInput) {
    this.assertManager(actor);
    const startDate = toDate(dto.startDate, 'startDate');
    const targetEndDate = toDate(dto.targetEndDate, 'targetEndDate');
    if (targetEndDate <= startDate) throw new BadRequestException('The target end date must be after the start date.');
    const kaizen = this.kaizenDates(dto.kaizenStartDate, dto.kaizenEndDate);
    const locationIds = [...new Set(dto.locationIds ?? [])];
    if (locationIds.length > MAX_AREAS) throw new BadRequestException(`A project can have at most ${MAX_AREAS} areas.`);
    await this.assertUsers(tenantId, [dto.championId]);
    const locations = await this.assertLocations(tenantId, locationIds);
    const ownerOf = new Map(locations.map((l) => [l.id, l.ownerId]));

    const year = startDate.getFullYear();
    const code = await nextSequenceCode(
      `PRJ-${year}-`,
      async (prefix) =>
        (await this.prisma.implementationProject.findMany({ where: { tenantId, code: { startsWith: prefix }, deletedAt: undefined }, select: { code: true } })).map((r) => r.code),
      3,
    );

    const project = await this.prisma.implementationProject.create({
      data: {
        tenantId,
        code,
        name: dto.name.trim(),
        description: optionalText(dto.description) ?? null,
        vision: optionalText(dto.vision) ?? null,
        championId: dto.championId || null,
        startDate,
        targetEndDate,
        kaizenStartDate: kaizen.start ?? null,
        kaizenEndDate: kaizen.end ?? null,
        createdById: actor.userId,
        phases: { create: defaultPhasePlan(startDate, targetEndDate).map((ph) => ({ tenantId, ...ph })) },
        // The area owner is the natural first champion; it can be changed afterwards
        areas: { create: locationIds.map((locationId, i) => ({ tenantId, locationId, championId: ownerOf.get(locationId) ?? null, sortOrder: i + 1 })) },
      },
    });
    return this.get(tenantId, project.id, actor);
  }

  private kaizenDates(start: string | null | undefined, end: string | null | undefined) {
    if (start === undefined && end === undefined) return {};
    if (!start && !end) return { start: null, end: null };
    if (!start || !end) throw new BadRequestException('Set both kaizen days (first and last), or neither.');
    const s = toDate(start, 'kaizenStartDate');
    const e = toDate(end, 'kaizenEndDate');
    if (e < s) throw new BadRequestException('The last kaizen day must not be before the first.');
    return { start: s, end: e };
  }

  async update(tenantId: string, id: string, actor: AuthenticatedUser, dto: UpdateProjectInput) {
    this.assertManager(actor);
    const current = await this.load(tenantId, id);
    const startDate = dto.startDate ? toDate(dto.startDate, 'startDate') : current.startDate;
    const targetEndDate = dto.targetEndDate ? toDate(dto.targetEndDate, 'targetEndDate') : current.targetEndDate;
    if (targetEndDate <= startDate) throw new BadRequestException('The target end date must be after the start date.');
    const kaizen = this.kaizenDates(
      dto.kaizenStartDate === undefined && dto.kaizenEndDate !== undefined ? current.kaizenStartDate?.toISOString() : dto.kaizenStartDate,
      dto.kaizenEndDate === undefined && dto.kaizenStartDate !== undefined ? current.kaizenEndDate?.toISOString() : dto.kaizenEndDate,
    );
    await this.assertUsers(tenantId, [dto.championId]);
    if (dto.redTagAreaId) await this.assertLocations(tenantId, [dto.redTagAreaId]);

    await this.prisma.implementationProject.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: optionalText(dto.description) } : {}),
        ...(dto.vision !== undefined ? { vision: optionalText(dto.vision) } : {}),
        ...(dto.sortingCriteria !== undefined ? { sortingCriteria: optionalText(dto.sortingCriteria) } : {}),
        ...(dto.championId !== undefined ? { championId: dto.championId || null } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.startDate !== undefined ? { startDate } : {}),
        ...(dto.targetEndDate !== undefined ? { targetEndDate } : {}),
        ...('start' in kaizen ? { kaizenStartDate: kaizen.start, kaizenEndDate: kaizen.end } : {}),
        ...(dto.redTagAreaId !== undefined ? { redTagAreaId: dto.redTagAreaId || null } : {}),
      },
    });
    return this.get(tenantId, id, actor);
  }

  async remove(tenantId: string, id: string, actor: AuthenticatedUser) {
    this.assertManager(actor);
    await this.load(tenantId, id);
    await this.prisma.implementationProject.update({ where: { id }, data: { deletedAt: new Date(), deletedById: actor.userId } });
    return { id, deleted: true };
  }

  /** Replaces the planned dates of the seven phases (the Gantt chart). */
  async setPhases(tenantId: string, id: string, actor: AuthenticatedUser, phases: Array<{ phase: number; plannedStart: string; plannedEnd: string }>) {
    this.assertManager(actor);
    await this.load(tenantId, id);
    const seen = new Set<number>();
    const rows = phases.map((ph) => {
      if (!PHASES.some((d) => d.phase === ph.phase) || seen.has(ph.phase)) throw new BadRequestException(`Phase ${ph.phase} is not valid or appears twice.`);
      seen.add(ph.phase);
      const plannedStart = toDate(ph.plannedStart, `phase ${ph.phase} start`);
      const plannedEnd = toDate(ph.plannedEnd, `phase ${ph.phase} end`);
      if (plannedEnd < plannedStart) throw new BadRequestException(`Phase ${ph.phase} ends before it starts.`);
      return { phase: ph.phase, plannedStart, plannedEnd };
    });
    await this.prisma.$transaction([
      ...rows.map((r) =>
        this.prisma.implementationPhasePlan.upsert({
          where: { projectId_phase: { projectId: id, phase: r.phase } },
          create: { tenantId, projectId: id, ...r },
          update: { plannedStart: r.plannedStart, plannedEnd: r.plannedEnd },
        }),
      ),
    ]);
    return this.get(tenantId, id, actor);
  }

  /** Regenerates the phase dates from the project start and target end (sequential phases). */
  async resetPhases(tenantId: string, id: string, actor: AuthenticatedUser) {
    this.assertManager(actor);
    const p = await this.load(tenantId, id);
    const plan = defaultPhasePlan(p.startDate, p.targetEndDate);
    return this.setPhases(tenantId, id, actor, plan.map((ph) => ({ phase: ph.phase, plannedStart: ph.plannedStart.toISOString(), plannedEnd: ph.plannedEnd.toISOString() })));
  }

  // ---------------------------------------------------------------------------
  // Areas
  // ---------------------------------------------------------------------------

  async addAreas(tenantId: string, id: string, actor: AuthenticatedUser, locationIds: string[]) {
    this.assertManager(actor);
    const project = await this.load(tenantId, id);
    const existing = new Set(project.areas.map((a) => a.locationId));
    const fresh = [...new Set(locationIds)].filter((l) => !existing.has(l));
    if (project.areas.length + fresh.length > MAX_AREAS) throw new BadRequestException(`A project can have at most ${MAX_AREAS} areas.`);
    const locations = await this.assertLocations(tenantId, fresh);
    const ownerOf = new Map(locations.map((l) => [l.id, l.ownerId]));
    const maxOrder = project.areas.reduce((m, a) => Math.max(m, a.sortOrder), 0);
    await this.prisma.implementationArea.createMany({
      data: fresh.map((locationId, i) => ({ tenantId, projectId: id, locationId, championId: ownerOf.get(locationId) ?? null, sortOrder: maxOrder + i + 1 })),
      skipDuplicates: true,
    });
    return this.get(tenantId, id, actor);
  }

  async removeArea(tenantId: string, id: string, areaId: string, actor: AuthenticatedUser) {
    this.assertManager(actor);
    const { area } = await this.area(tenantId, id, areaId);
    await this.prisma.$transaction([
      this.prisma.implementationStepState.deleteMany({ where: { projectId: id, scopeKey: area.id } }),
      this.prisma.implementationArea.delete({ where: { id: area.id } }),
    ]);
    return this.get(tenantId, id, actor);
  }

  async updateArea(tenantId: string, id: string, areaId: string, actor: AuthenticatedUser, dto: UpdateAreaInput) {
    const { area } = await this.area(tenantId, id, areaId);
    if (!this.canEditArea(actor, area)) throw new ForbiddenException("Only the area's owner or champion, or a manager, can edit this area.");
    const teamChange = dto.championId !== undefined || dto.teamMemberIds !== undefined;
    if (teamChange && !this.canEditTeams(actor)) throw new ForbiddenException('Only a manager can choose the champion and team of an area.');
    const team = dto.teamMemberIds !== undefined ? [...new Set(dto.teamMemberIds)] : undefined;
    if (team && team.length > MAX_TEAM) throw new BadRequestException(`An area team can have at most ${MAX_TEAM} people.`);
    await this.assertUsers(tenantId, [dto.championId, ...(team ?? [])]);
    await this.assertFileRefs(tenantId, [dto.beforePhotoUrl, dto.proposedAfterPhotoUrl, dto.actualAfterPhotoUrl]);

    await this.prisma.implementationArea.update({
      where: { id: area.id },
      data: {
        ...(dto.championId !== undefined ? { championId: dto.championId || null } : {}),
        ...(team !== undefined ? { teamMemberIds: JSON.stringify(team) } : {}),
        ...(dto.beforePhotoUrl !== undefined ? { beforePhotoUrl: dto.beforePhotoUrl || null } : {}),
        ...(dto.proposedAfterPhotoUrl !== undefined
          ? { proposedAfterPhotoUrl: dto.proposedAfterPhotoUrl || null, proposedAfterSource: dto.proposedAfterPhotoUrl ? 'UPLOAD' : null, ...(dto.proposedAfterPhotoUrl ? {} : { aiStatus: 'IDLE', aiError: null }) }
          : {}),
        ...(dto.actualAfterPhotoUrl !== undefined ? { actualAfterPhotoUrl: dto.actualAfterPhotoUrl || null } : {}),
        ...(dto.keyImprovements !== undefined ? { keyImprovements: JSON.stringify(cleanList(dto.keyImprovements, 12)) } : {}),
        ...(dto.expectedBenefits !== undefined ? { expectedBenefits: JSON.stringify(cleanList(dto.expectedBenefits, 12)) } : {}),
        ...(dto.sustainmentPoints !== undefined ? { sustainmentPoints: JSON.stringify(cleanList(dto.sustainmentPoints, 12)) } : {}),
        ...(dto.beforeCaption !== undefined ? { beforeCaption: optionalText(dto.beforeCaption) } : {}),
        ...(dto.afterCaption !== undefined ? { afterCaption: optionalText(dto.afterCaption) } : {}),
      },
    });
    return this.get(tenantId, id, actor);
  }

  // ---------------------------------------------------------------------------
  // Steps confirmed by hand
  // ---------------------------------------------------------------------------

  async setStep(tenantId: string, id: string, stepKey: string, actor: AuthenticatedUser, dto: { areaId?: string; done: boolean; note?: string }) {
    const def = STEP_BY_KEY.get(stepKey);
    if (!def) throw new NotFoundException(`Unknown step '${stepKey}'`);
    if (def.manual === 'NONE') throw new BadRequestException(`Step ${stepKey} is completed automatically from the app's records.`);
    const project = await this.load(tenantId, id);
    let scopeKey = PROJECT_SCOPE;
    if (def.scope === 'AREA') {
      if (!dto.areaId) throw new BadRequestException(`Step ${stepKey} is done per area; choose the area.`);
      const area = project.areas.find((a) => a.id === dto.areaId);
      if (!area) throw new NotFoundException('Area not found in this project');
      if (!this.canEditArea(actor, area)) throw new ForbiddenException("Only the area's owner or champion, or a manager, can confirm this step.");
      scopeKey = area.id;
    } else {
      this.assertManager(actor);
    }
    if (dto.done) {
      const note = dto.note?.trim() || null;
      await this.prisma.implementationStepState.upsert({
        where: { projectId_scopeKey_stepKey: { projectId: id, scopeKey, stepKey } },
        create: { tenantId, projectId: id, scopeKey, stepKey, note, completedById: actor.userId },
        update: { note, completedById: actor.userId, completedAt: new Date() },
      });
    } else {
      await this.prisma.implementationStepState.deleteMany({ where: { projectId: id, scopeKey, stepKey } });
    }
    return this.get(tenantId, id, actor);
  }

  // ---------------------------------------------------------------------------
  // Proposed "after" image
  // ---------------------------------------------------------------------------

  async requestProposedAfter(tenantId: string, id: string, areaId: string, actor: AuthenticatedUser) {
    if (!this.proposedImages.enabled) throw new BadRequestException('AI image generation is not set up on this server. Upload a proposed photo instead.');
    const { area } = await this.area(tenantId, id, areaId);
    if (!this.canEditArea(actor, area)) throw new ForbiddenException("Only the area's owner or champion, or a manager, can edit this area.");
    if (!area.beforePhotoUrl) throw new BadRequestException('Add the before photo first; the proposed picture is made from it.');
    const pending = area.aiStatus === 'PENDING' && area.aiRequestedAt && Date.now() - area.aiRequestedAt.getTime() < AI_STALE_MS;
    if (pending) throw new ConflictException('A proposed picture is already being made for this area.');

    const requestedAt = new Date();
    await this.prisma.implementationArea.update({ where: { id: area.id }, data: { aiStatus: 'PENDING', aiError: null, aiRequestedAt: requestedAt } });
    // Generation takes up to a few minutes, so it runs after the response; the client polls the project
    void this.generateProposedAfter(tenantId, area, actor.userId, requestedAt);
    return this.get(tenantId, id, actor);
  }

  private async generateProposedAfter(tenantId: string, area: AreaRecord, userId: string, requestedAt: Date) {
    // Only the request that is still current may write its result
    const finish = (data: Prisma.ImplementationAreaUpdateManyMutationInput) =>
      this.prisma.implementationArea.updateMany({ where: { id: area.id, aiStatus: 'PENDING', aiRequestedAt: requestedAt }, data });
    try {
      const before = await this.files.readReference(tenantId, area.beforePhotoUrl as string);
      if (!before) throw new Error('The before photo could not be read.');
      const image = await this.proposedImages.generate({
        image: before.body,
        areaName: area.location.name,
        locationType: area.location.locationType,
        improvements: parseList(area.keyImprovements),
      });
      const file = await this.files.store({ tenantId, uploadedById: userId, buffer: image, originalName: 'proposed-after.jpg', source: 'implementation.proposedAfterPhotoUrl' });
      await finish({ aiStatus: 'READY', aiError: null, proposedAfterPhotoUrl: `${FILE_PATH}${file.id}`, proposedAfterSource: 'AI' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The picture could not be made.';
      this.logger.warn(`Proposed image for area ${area.id} failed: ${message}`);
      await finish({ aiStatus: 'FAILED', aiError: message.slice(0, 500) }).catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------------------
  // Slide points written by AI
  // ---------------------------------------------------------------------------

  /** Drafts the slide's captions and points from the before photo. Nothing is saved: the user reviews and saves. */
  async suggestSlideText(tenantId: string, id: string, areaId: string, actor: AuthenticatedUser) {
    if (!this.slideText.enabled) throw new BadRequestException('AI writing is not set up on this server. Write the points by hand instead.');
    const { project, area } = await this.area(tenantId, id, areaId);
    if (!this.canEditArea(actor, area)) throw new ForbiddenException("Only the area's owner or champion, or a manager, can edit this area.");
    if (!area.beforePhotoUrl) throw new BadRequestException('Add the before photo first; the points are written from it.');
    const before = await this.files.readReference(tenantId, area.beforePhotoUrl);
    if (!before) throw new BadRequestException('The before photo could not be read. Upload it again.');
    try {
      return await this.slideText.suggest({
        image: before.body,
        areaName: area.location.name,
        locationType: area.location.locationType,
        zone: area.location.orgNode?.name ?? null,
        sortingCriteria: project.sortingCriteria,
        vision: project.vision,
      });
    } catch (err) {
      // Provider problems (quota, refusal, timeout) are shown to the user as they are
      throw new BadGatewayException(err instanceof Error ? err.message : 'The points could not be written.');
    }
  }

  // ---------------------------------------------------------------------------
  // Storyboard export
  // ---------------------------------------------------------------------------

  async storyboard(tenantId: string, id: string, actor: AuthenticatedUser, format: 'pdf' | 'pptx', areaId?: string) {
    const project = await this.load(tenantId, id);
    const view = await this.view(tenantId, project, actor);
    const areas = areaId ? view.areas.filter((a) => a.id === areaId) : view.areas;
    if (areaId && areas.length === 0) throw new NotFoundException('Area not found in this project');
    if (areas.length === 0) throw new BadRequestException('Add areas to the project before exporting the storyboard.');

    const [tenant, me] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      this.prisma.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } }),
    ]);
    const image = async (ref: string | null) => {
      if (!ref) return null;
      const file = await this.files.readReference(tenantId, ref);
      return file ? prepareSlideImage(file.body) : null;
    };

    const slides: StoryboardSlide[] = [];
    for (const a of areas) {
      const afterRef = a.slide.actualAfterPhotoUrl ?? a.slide.proposedAfterPhotoUrl;
      const [before, after] = await Promise.all([image(a.slide.beforePhotoUrl), image(afterRef)]);
      const isActual = !!a.slide.actualAfterPhotoUrl;
      slides.push({
        // The number an area has in the project, also when one area is exported on its own
        number: view.areas.findIndex((x) => x.id === a.id) + 1,
        areaName: a.location.name,
        areaCode: a.location.areaCode,
        zone: a.location.zone?.name ?? '',
        champion: a.champion?.name ?? null,
        sortStatus: a.sortStatus,
        setInOrderStatus: a.setInOrderStatus,
        // Phases 3 - 7 are the five S
        pillars: [3, 4, 5, 6, 7].map((ph) => a.phaseStatus[ph] ?? 'NOT_STARTED'),
        baselineScore: a.baseline?.score ?? null,
        latestScore: a.latest?.score ?? null,
        before,
        beforeCaption: a.slide.beforeCaption ?? 'Current condition',
        after: after ? { ...after, kind: isActual ? 'ACTUAL' : 'PROPOSED', source: isActual ? null : a.slide.proposedAfterSource } : null,
        afterCaption: a.slide.afterCaption ?? (isActual ? 'Condition after 5S' : 'Proposed condition after 5S'),
        keyImprovements: a.slide.keyImprovements,
        expectedBenefits: a.slide.expectedBenefits,
        sustainment: a.slide.sustainmentPoints,
      });
    }

    const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    const deck: StoryboardDeck = {
      organization: tenant?.name ?? '',
      projectName: view.name,
      projectCode: view.code,
      vision: view.vision,
      period: `${fmt(view.startDate)} – ${fmt(view.targetEndDate)}`,
      progressPercent: view.progress.percent,
      champion: view.champion?.name ?? null,
      generatedBy: me ? `${me.firstName} ${me.lastName}` : actor.email,
      generatedAt: new Date(),
      slides,
    };
    const file = format === 'pdf' ? await storyboardPdf(deck) : await storyboardPptx(deck);
    const slug = (areaId ? `${view.code}-${areas[0].location.areaCode}` : view.code).replace(/[^A-Za-z0-9-]+/g, '-');
    return {
      file,
      filename: `${slug}-storyboard.${format}`,
      contentType: format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      slides: slides.length,
      projectCode: view.code,
    };
  }
}
