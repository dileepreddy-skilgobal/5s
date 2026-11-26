/** 5S implementation projects (backend: modules/implementation). */

export type StepStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'DONE';
export type StepScope = 'PROJECT' | 'AREA';
/** NONE = always derived from the app's records; CONFIRM = derived, or confirmed by hand; ONLY = confirmed by hand. */
export type ManualMode = 'NONE' | 'CONFIRM' | 'ONLY';
export type ProjectStatus = 'ACTIVE' | 'ON_HOLD' | 'COMPLETED';
export type PhaseHealth = 'DONE' | 'LATE' | 'ACTIVE' | 'UPCOMING' | 'UNPLANNED';

export interface PhaseDefinition {
  phase: number;
  key: string;
  title: string;
  weeks: number;
}

export interface StepDefinition {
  key: string;
  phase: number;
  title: string;
  scope: StepScope;
  manual: ManualMode;
  how: string;
  link?: string;
}

export interface ProjectCatalogue {
  phases: PhaseDefinition[];
  steps: StepDefinition[];
  aiImageGeneration: boolean;
  /** AI can draft the slide's captions and points from the before photo. */
  aiSlideText: boolean;
}

export interface ProjectPerson {
  id: string;
  name: string;
  jobTitle: string | null;
}

export interface ProjectProgressSummary {
  percent: number;
  done: number;
  inProgress: number;
  total: number;
}

export interface ProjectListItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  startDate: string;
  targetEndDate: string;
  champion: { id: string; name: string | null } | null;
  areaCount: number;
  progress: ProjectProgressSummary;
  currentPhase: number | null;
  latePhases: number;
  sortDone: number;
  setInOrderDone: number;
  coverPhotoUrl: string | null;
}

export interface StepResult {
  key: string;
  status: StepStatus;
  auto: StepStatus;
  detail: string;
  manual: { note: string | null; completedAt: string; completedBy: ProjectPerson | null } | null;
}

export interface ProjectPhase {
  phase: number;
  key: string;
  title: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  status: StepStatus;
  health: PhaseHealth;
  done: number;
  inProgress: number;
  total: number;
  percent: number;
}

export interface AuditPoint {
  score: number;
  at: string;
  auditCode: string;
}

export interface AreaSlide {
  beforePhotoUrl: string | null;
  proposedAfterPhotoUrl: string | null;
  proposedAfterSource: 'AI' | 'UPLOAD' | null;
  actualAfterPhotoUrl: string | null;
  beforeCaption: string | null;
  afterCaption: string | null;
  keyImprovements: string[];
  expectedBenefits: string[];
  sustainmentPoints: string[];
  complete: boolean;
  ai: { status: 'IDLE' | 'PENDING' | 'READY' | 'FAILED'; error: string | null; requestedAt: string | null };
}

export interface ProjectArea {
  id: string;
  location: {
    id: string;
    name: string;
    areaCode: string;
    locationType: string;
    heroPhotoUrl: string | null;
    zone: { id: string; name: string; nodeType: string } | null;
    owner: ProjectPerson | null;
  };
  champion: ProjectPerson | null;
  team: Array<ProjectPerson & { certified: boolean }>;
  championCertified: boolean;
  sortStatus: StepStatus;
  setInOrderStatus: StepStatus;
  phaseStatus: Record<string, StepStatus>;
  progress: { percent: number; done: number; total: number };
  baseline: AuditPoint | null;
  latest: AuditPoint | null;
  steps: StepResult[];
  slide: AreaSlide;
  canEdit: boolean;
}

export interface ProjectDetail {
  id: string;
  code: string;
  name: string;
  description: string | null;
  vision: string | null;
  sortingCriteria: string | null;
  status: ProjectStatus;
  startDate: string;
  targetEndDate: string;
  kaizenStartDate: string | null;
  kaizenEndDate: string | null;
  champion: ProjectPerson | null;
  createdBy: ProjectPerson | null;
  redTagArea: { id: string; name: string; areaCode: string } | null;
  createdAt: string;
  updatedAt: string;
  currentPhase: number | null;
  progress: ProjectProgressSummary;
  phases: ProjectPhase[];
  projectSteps: StepResult[];
  areas: ProjectArea[];
  permissions: { canManage: boolean; canEditTeams: boolean };
}

export interface CreateProjectPayload {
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

export interface UpdateProjectPayload {
  name?: string;
  description?: string | null;
  vision?: string | null;
  sortingCriteria?: string | null;
  championId?: string | null;
  status?: ProjectStatus;
  startDate?: string;
  targetEndDate?: string;
  kaizenStartDate?: string | null;
  kaizenEndDate?: string | null;
  redTagAreaId?: string | null;
}

/** Photos may be sent as data URLs; the server stores them and keeps the file reference. */
export interface UpdateAreaPayload {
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

/** Draft slide text written by AI from the before photo (not saved until the user saves the slide). */
export interface SlideTextSuggestion {
  beforeCaption: string;
  afterCaption: string;
  keyImprovements: string[];
  expectedBenefits: string[];
  sustainmentPoints: string[];
}

export type StoryboardFormat = 'pdf' | 'pptx';
