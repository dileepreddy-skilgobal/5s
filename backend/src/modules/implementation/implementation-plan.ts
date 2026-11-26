/**
 * The client's seven-phase 5S rollout plan, step by step, and how the app knows each step is done.
 *
 * - PROJECT steps happen once for the whole project; AREA steps happen in every area of the project.
 * - `manual`: NONE = the status is always derived from records in the app; CONFIRM = derived, and can also be
 *   confirmed by hand when the work was done outside the app (e.g. an area with nothing to red-tag);
 *   ONLY = there is no record to check, so it is confirmed by hand.
 * - `link`: where in the app the work is done; `{locationId}` is replaced with the area's location.
 */
export type StepScope = 'PROJECT' | 'AREA';
export type StepStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'DONE';
export type ManualMode = 'NONE' | 'CONFIRM' | 'ONLY';

export interface PhaseDefinition {
  phase: number;
  key: string;
  title: string;
  /** Default length, scaled to fit the project dates when the plan is generated. */
  weeks: number;
}

export interface StepDefinition {
  key: string;
  phase: number;
  title: string;
  scope: StepScope;
  manual: ManualMode;
  /** How the step is completed, shown next to it. */
  how: string;
  link?: string;
}

export const PHASES: PhaseDefinition[] = [
  { phase: 1, key: 'LAUNCH', title: 'Management initiative and launch', weeks: 2 },
  { phase: 2, key: 'SCAN', title: 'Perform workplace scan', weeks: 2 },
  { phase: 3, key: 'SORT', title: 'Sort', weeks: 2 },
  { phase: 4, key: 'SET_IN_ORDER', title: 'Set in order', weeks: 3 },
  { phase: 5, key: 'SHINE', title: 'Shine', weeks: 2 },
  { phase: 6, key: 'STANDARDIZE', title: 'Standardize', weeks: 3 },
  { phase: 7, key: 'SUSTAIN', title: 'Sustain', weeks: 4 },
];

export const STEPS: StepDefinition[] = [
  // Phase 1: Management initiative and launch
  { key: '1.1', phase: 1, scope: 'PROJECT', manual: 'NONE', title: 'Identify areas to implement 5S', how: 'Done when the project has at least one area.' },
  {
    key: '1.2', phase: 1, scope: 'AREA', manual: 'NONE', title: 'Identify team members and champion for those areas',
    how: 'Done when the area has a champion and at least one team member.',
  },
  { key: '1.3', phase: 1, scope: 'PROJECT', manual: 'ONLY', title: 'Organize resources to implement the initiative', how: 'Confirm when people, budget and materials are arranged.' },
  { key: '1.4', phase: 1, scope: 'PROJECT', manual: 'NONE', title: 'Freeze the days to do the kaizen program', how: 'Done when the kaizen days are set in the project.' },
  { key: '1.5', phase: 1, scope: 'PROJECT', manual: 'CONFIRM', title: 'Execute the kaizen program', how: 'In progress from the first kaizen day; confirm when the kaizen program has been run.' },
  {
    key: '1.6', phase: 1, scope: 'PROJECT', manual: 'CONFIRM', title: "Set and communicate the 'vision' for 5S in factory",
    how: 'In progress when the vision is written in the project; confirm once it has been communicated.',
  },
  // Phase 2: Perform workplace scan
  {
    key: '2.1', phase: 2, scope: 'AREA', manual: 'CONFIRM', title: 'Make an initial assessment',
    how: 'Done when an audit of the area is submitted after the project start.', link: '/schedules',
  },
  { key: '2.2', phase: 2, scope: 'AREA', manual: 'NONE', title: 'Take pictures of current conditions', how: "Done when the 'before' photo is on the area's storyboard." },
  { key: '2.3', phase: 2, scope: 'AREA', manual: 'NONE', title: 'Visually record the scores', how: "Done when the first audit score is recorded; it is shown on the area's storyboard." },
  {
    key: '2.4', phase: 2, scope: 'AREA', manual: 'NONE', title: 'Post a project storyboard – one per area location',
    how: 'Done when the storyboard has before and after photos, key improvements, expected benefits and the sustainment plan.',
  },
  // Phase 3: Sort
  { key: '3.1', phase: 3, scope: 'PROJECT', manual: 'NONE', title: 'Determine the criteria for sorting', how: 'Done when the sorting criteria are written in the project.' },
  { key: '3.2', phase: 3, scope: 'PROJECT', manual: 'NONE', title: "Identify 'Red tag area'", how: 'Done when the red-tag area is chosen in the project.' },
  {
    key: '3.3', phase: 3, scope: 'AREA', manual: 'CONFIRM', title: 'Start sorting',
    how: 'In progress while red-tagged items are still in the area; done when every tagged item has left it. Confirm by hand if nothing needed a red tag.',
    link: '/red-tags',
  },
  // Phase 4: Set in order
  {
    key: '4.1', phase: 4, scope: 'AREA', manual: 'CONFIRM', title: 'Map the current state of the Target Area',
    how: "Done when a layout map is attached to the area's documents.", link: '/locations/{locationId}?tab=documents',
  },
  { key: '4.2', phase: 4, scope: 'AREA', manual: 'ONLY', title: 'Develop a Set-in-order Plan', how: 'Confirm when the plan is agreed; add a short summary as the note.' },
  {
    key: '4.3', phase: 4, scope: 'AREA', manual: 'CONFIRM', title: 'Apply the set-in-order process',
    how: "Done when a Set in order before / after photo is added after the project start, or the area's shadow board is set up.",
    link: '/locations/{locationId}?tab=evidence',
  },
  // Phase 5: Shine
  {
    key: '5.1', phase: 5, scope: 'AREA', manual: 'CONFIRM', title: 'Develop and implement a plan for shine',
    how: 'In progress when a cleaning standard is attached; done when a daily Shine check is part of the area routine.',
    link: '/locations/{locationId}?tab=routine',
  },
  // Phase 6: Standardize
  { key: '6.1', phase: 6, scope: 'AREA', manual: 'NONE', title: 'Assign 3S responsibilities', how: 'Done when the area has an owner.', link: '/locations/{locationId}' },
  {
    key: '6.2', phase: 6, scope: 'AREA', manual: 'CONFIRM', title: 'Implement visual',
    how: 'Done when a published standard applies to this area, or a Standardize before / after photo is added.', link: '/standards',
  },
  // Phase 7: Sustain
  { key: '7.1', phase: 7, scope: 'AREA', manual: 'NONE', title: 'Train everyone.', how: 'Done when the champion and every team member hold a valid training certificate.', link: '/training' },
  {
    key: '7.2', phase: 7, scope: 'AREA', manual: 'NONE', title: 'Make 5S a habit.',
    how: 'Done when the daily routine was recorded on at least 10 of the last 14 days.', link: '/locations/{locationId}?tab=routine',
  },
  {
    key: '7.3', phase: 7, scope: 'AREA', manual: 'NONE', title: 'Continue to improve',
    how: 'Done when a later audit scores at least as well as the initial assessment.', link: '/locations/{locationId}?tab=audit',
  },
];

export const STEP_BY_KEY = new Map(STEPS.map((s) => [s.key, s]));
export const PROJECT_SCOPE = 'PROJECT';

/** Steps that make up the first two S per area (tracked as their own status). */
export const SORT_STEPS = ['3.3'];
export const SET_IN_ORDER_STEPS = ['4.1', '4.2', '4.3'];

/** All done = done; anything started = in progress. */
export function combineStatuses(statuses: StepStatus[]): StepStatus {
  if (statuses.length === 0) return 'NOT_STARTED';
  if (statuses.every((s) => s === 'DONE')) return 'DONE';
  return statuses.some((s) => s !== 'NOT_STARTED') ? 'IN_PROGRESS' : 'NOT_STARTED';
}

const DAY_MS = 86400000;

/** Default phase dates: the phases follow each other, scaled to fit between the project start and target end. */
export function defaultPhasePlan(start: Date, end: Date): Array<{ phase: number; plannedStart: Date; plannedEnd: Date }> {
  const totalDays = Math.max(PHASES.length, Math.round((end.getTime() - start.getTime()) / DAY_MS));
  const totalWeeks = PHASES.reduce((sum, p) => sum + p.weeks, 0);
  let cursor = 0;
  return PHASES.map((p, i) => {
    const days = i === PHASES.length - 1 ? Math.max(1, totalDays - cursor) : Math.max(1, Math.round((p.weeks / totalWeeks) * totalDays));
    const plannedStart = new Date(start.getTime() + cursor * DAY_MS);
    cursor += days;
    // A phase ends the day before the next one starts
    const plannedEnd = new Date(start.getTime() + (cursor - 1) * DAY_MS);
    return { phase: p.phase, plannedStart, plannedEnd };
  });
}
