import { apiClient } from './api';
import {
  CreateProjectPayload,
  ProjectCatalogue,
  ProjectDetail,
  ProjectListItem,
  SlideTextSuggestion,
  StoryboardFormat,
  UpdateAreaPayload,
  UpdateProjectPayload,
} from '../types/projects';

/**
 * 5S implementation projects: plan, areas and teams, steps confirmed by hand, storyboard slides and their export.
 * Responses are unwrapped by the shared client interceptor; every change returns the updated project.
 */
const filenameFromDisposition = (header: unknown): string | null => {
  if (typeof header !== 'string' || !header) return null;
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain && plain[1] ? plain[1].trim() : null;
};

export const projectsApi = {
  getCatalogue: async (): Promise<ProjectCatalogue> => (await apiClient.get('/projects/catalogue')).data,

  list: async (): Promise<ProjectListItem[]> => {
    const res = await apiClient.get('/projects');
    return Array.isArray(res.data) ? res.data : [];
  },

  get: async (id: string): Promise<ProjectDetail> => (await apiClient.get(`/projects/${encodeURIComponent(id)}`)).data,

  create: async (payload: CreateProjectPayload): Promise<ProjectDetail> => (await apiClient.post('/projects', payload)).data,

  update: async (id: string, payload: UpdateProjectPayload): Promise<ProjectDetail> => (await apiClient.patch(`/projects/${encodeURIComponent(id)}`, payload)).data,

  remove: async (id: string): Promise<void> => {
    await apiClient.delete(`/projects/${encodeURIComponent(id)}`);
  },

  setPhases: async (id: string, phases: Array<{ phase: number; plannedStart: string; plannedEnd: string }>): Promise<ProjectDetail> =>
    (await apiClient.put(`/projects/${encodeURIComponent(id)}/phases`, { phases })).data,

  resetPhases: async (id: string): Promise<ProjectDetail> => (await apiClient.post(`/projects/${encodeURIComponent(id)}/phases/reset`)).data,

  addAreas: async (id: string, locationIds: string[]): Promise<ProjectDetail> =>
    (await apiClient.post(`/projects/${encodeURIComponent(id)}/areas`, { locationIds })).data,

  removeArea: async (id: string, areaId: string): Promise<ProjectDetail> =>
    (await apiClient.delete(`/projects/${encodeURIComponent(id)}/areas/${encodeURIComponent(areaId)}`)).data,

  updateArea: async (id: string, areaId: string, payload: UpdateAreaPayload): Promise<ProjectDetail> =>
    (await apiClient.patch(`/projects/${encodeURIComponent(id)}/areas/${encodeURIComponent(areaId)}`, payload)).data,

  generateProposedAfter: async (id: string, areaId: string): Promise<ProjectDetail> =>
    (await apiClient.post(`/projects/${encodeURIComponent(id)}/areas/${encodeURIComponent(areaId)}/proposed-after`)).data,

  suggestSlideText: async (id: string, areaId: string): Promise<SlideTextSuggestion> =>
    (await apiClient.post(`/projects/${encodeURIComponent(id)}/areas/${encodeURIComponent(areaId)}/suggest-text`)).data,

  setStep: async (id: string, stepKey: string, payload: { areaId?: string; done: boolean; note?: string }): Promise<ProjectDetail> =>
    (await apiClient.put(`/projects/${encodeURIComponent(id)}/steps/${encodeURIComponent(stepKey)}`, payload)).data,

  downloadStoryboard: async (id: string, format: StoryboardFormat, areaId?: string): Promise<{ blob: Blob; filename: string }> => {
    const res = await apiClient.get(`/projects/${encodeURIComponent(id)}/storyboard`, { params: { format, ...(areaId ? { areaId } : {}) }, responseType: 'blob' });
    const filename = filenameFromDisposition(res.headers?.['content-disposition']) ?? `storyboard.${format}`;
    return { blob: res.data as Blob, filename };
  },
};
