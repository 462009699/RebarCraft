import type { Construction, Issue, Item, ItemResult, Rebar } from './model';

export type AppMode = 'home' | 'free' | 'capbeam' | 'library';

export type EvalMode = 'auto' | 'manual';

export interface CapBeamParams {
  length: number;
  height: number;
  chamferWidth: number;
  chamferHeight: number;
  width: number;
  cover: number;
}

export type PlacementMode = 'uniformCount' | 'uniformSpacing' | 'segmented' | 'explicit';

export interface PlacementConfig {
  mode: PlacementMode;
  /** 按数量均布 */
  count: number;
  startMargin: number;
  endMargin: number;
  /** 按间距布置 */
  spacing: number;
  centerRemainder: boolean;
  /** 分段间距 */
  startOffset: number;
  spec: string;
  symmetric: boolean;
  /** 指定坐标 */
  explicitText: string;
  mirrorExplicit: boolean;
}

export type CapBeamEntityKind = 'skeleton' | 'stirrup';

export interface CapBeamEntity {
  id: string;
  kind: CapBeamEntityKind;
  name: string;
  color: string;
  visible: boolean;
  rebarGroups: Item[];
  placement: PlacementConfig;
}

export type CapBeamSelectedTarget =
  | { kind: 'outline' }
  | { kind: 'skeleton'; id: string }
  | { kind: 'stirrup'; id: string };

export type CapBeamEditingTarget =
  | { kind: 'skeleton'; id: string }
  | { kind: 'stirrup'; id: string }
  | null;

export interface CapBeamProject {
  version: 1;
  name: string;
  evaluationMode: EvalMode;
  params: CapBeamParams;
  sectionX: number;
  skeletons: CapBeamEntity[];
  stirrups: CapBeamEntity[];
}

export interface PlacementResult {
  positions: number[];
  outOfRange: number[];
  actualSpacing?: number;
  actualEndMargin?: number;
  error?: string;
}

export interface EvaluatedSkeleton {
  entity: CapBeamEntity;
  constructionItem: Item;
  results: Record<string, ItemResult>;
  rebars: Rebar[];
  placement: PlacementResult;
  issues: Issue[];
  valid: boolean;
}

export interface EvaluatedStirrupInstance {
  x: number;
  yBottom: number;
  sectionHeight: number;
  rebars: Rebar[];
  issues: Issue[];
  valid: boolean;
  outOfRange: boolean;
}

export interface EvaluatedStirrup {
  entity: CapBeamEntity;
  placement: PlacementResult;
  instances: EvaluatedStirrupInstance[];
  previewX: number;
  previewConstructionItem: Item;
  previewResults: Record<string, ItemResult>;
  previewRebars: Rebar[];
  issues: Issue[];
  valid: boolean;
}

export interface CapBeamEvaluation {
  paramsError: string | null;
  elevationConstruction: Construction | null;
  sectionConstruction: Construction | null;
  sectionYBottom: number;
  sectionHeight: number;
  skeletons: EvaluatedSkeleton[];
  stirrups: EvaluatedStirrup[];
  stats: {
    skeletonCount: number;
    skeletonSlices: number;
    stirrupCount: number;
    stirrupSlices: number;
    totalRebarCount: number;
    totalLengthMm: number;
    errors: number;
    warnings: number;
  };
}

export interface CapBeamProjectExport {
  version: 1;
  kind: 'capbeam-project';
  project: CapBeamProject;
}
