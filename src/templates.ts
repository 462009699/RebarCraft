import type { Curve, GraphEdge, GraphNode } from './model';

export type TemplateParamSummary =
  | { kind: 'number'; key: string; label: string; value: number; unit: string }
  | { kind: 'point'; key: string; label: string; x: number; y: number; unit: string }
  | { kind: 'boolean'; key: string; label: string; value: boolean };

export interface TemplateRefSummary {
  kind: string;
  label: string;
}

export interface TemplatePreview {
  rebars: Array<{ curves: Curve[]; closed: boolean; diameter: number }>;
  contour?: Curve[];
  refRebars?: Array<{ curves: Curve[]; closed: boolean }>;
}

export interface RebarGroupExport {
  version: 1;
  kind: 'rebar-group';
  name: string;
  color?: string;
  diameter?: number;
  group?: string;
  description?: string;
  preview?: TemplatePreview;
  graph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
  };
}

export interface TemplateMeta {
  id: string;
  name: string;
  color?: string;
  diameter?: number;
  group?: string;
  description?: string;
  nodeCount: number;
  order?: number;
  exposedParams?: TemplateParamSummary[];
  refSummary?: TemplateRefSummary[];
  preview?: TemplatePreview;
  createdAt: string;
  updatedAt: string;
}

export type TemplateDetail = RebarGroupExport & {
  id: string;
  createdAt?: string;
  updatedAt?: string;
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const data = await res.json();
      if (data && typeof data.error === 'string') message = data.error;
    } catch {
      // 响应不是 JSON 时使用状态码提示
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function listTemplates(): Promise<TemplateMeta[]> {
  return request<TemplateMeta[]>('/api/templates');
}

export function fetchTemplate(id: string): Promise<TemplateDetail> {
  return request<TemplateDetail>(`/api/templates/${encodeURIComponent(id)}`);
}

export function saveTemplate(payload: RebarGroupExport): Promise<TemplateMeta> {
  return request<TemplateMeta>('/api/templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function updateTemplate(
  id: string,
  patch: Partial<{
    name: string;
    color: string | null;
    diameter: number;
    group: string;
    description: string;
    graph: { nodes: GraphNode[]; edges: GraphEdge[] };
    preview: TemplatePreview | null;
  }>,
): Promise<TemplateMeta> {
  return request<TemplateMeta>(`/api/templates/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export async function deleteTemplate(id: string): Promise<void> {
  await request<{ ok: boolean }>(`/api/templates/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function renameTemplate(id: string, name: string): Promise<TemplateMeta> {
  return updateTemplate(id, { name });
}

export async function reorderTemplates(ids: string[]): Promise<void> {
  await request<{ ok: boolean }>('/api/templates/order', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
}

export async function listTemplateGroups(): Promise<string[]> {
  const data = await request<{ groups: string[] }>('/api/templates/groups');
  return Array.isArray(data?.groups) ? data.groups : [];
}

export async function saveTemplateGroups(payload: {
  groups: string[];
  rename?: { from: string; to: string };
  deleteGroup?: string;
}): Promise<string[]> {
  const data = await request<{ groups: string[] }>('/api/templates/groups', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return Array.isArray(data?.groups) ? data.groups : [];
}

export function downloadTemplateFile(template: TemplateDetail): void {
  const payload: RebarGroupExport = {
    version: 1,
    kind: 'rebar-group',
    name: template.name,
    color: template.color,
    diameter: template.diameter,
    group: template.group,
    description: template.description,
    preview: template.preview,
    graph: template.graph,
  };
  const safeName = template.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'rebar-detail';
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.rebar.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function readTemplateFile(file: File): Promise<RebarGroupExport> {
  const text = await file.text();
  const parsed = JSON.parse(text);
  if (
    !parsed ||
    (parsed.kind !== 'rebar-group' && parsed.kind !== 'rebar') ||
    !parsed.graph ||
    !Array.isArray(parsed.graph.nodes) ||
    !Array.isArray(parsed.graph.edges)
  ) {
    throw new Error('不是有效的钢筋大样文件');
  }
  return parsed as RebarGroupExport;
}
