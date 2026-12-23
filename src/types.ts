export type ShapeType = 'rect' | 'rounded' | 'ellipse' | 'diamond' | 'triangle' | 'parallelogram' | 'cylinder' | 'container' | 'text';

export const ICON_NAMES = ['server', 'box', 'db', 'user', 'card', 'lock'] as const;
export type IconName = (typeof ICON_NAMES)[number];

export const DEFAULT_TEXT_COLOR = '#14213d'; // the design system's ink

/** Optional fields are omitted when unset, never null, so a JSON round trip is exact. */
export interface Style {
  fill: string; // a hex color, or 'none' (the default for nodes)
  stroke: string;
  strokeWidth: number;
  textColor?: string;
  dash?: string; // stroke-dasharray, digits and spaces only
  shadow?: boolean;
}

export interface Shape {
  id: string;
  type: ShapeType;
  x: number; y: number; w: number; h: number;
  text: string;
  style: Style;
  icon?: IconName; // an optional category chip, chosen in the node's settings
  groupId?: string; // the selection group (Ctrl+G), not the container shape
}

export type Port = 'top' | 'right' | 'bottom' | 'left';
export type ArrowType = 'none' | 'triangle' | 'open' | 'diamond' | 'circle';
export const ARROW_TYPES: ArrowType[] = ['none', 'triangle', 'open', 'diamond', 'circle'];
export interface Arrow { type: ArrowType; size: number }
export type End = { shapeId: string; port: Port } | { x: number; y: number };

export interface Connector {
  id: string;
  from: End;
  to: End;
  route: 'straight' | 'elbow';
  style: { stroke: string; strokeWidth: number; dash: string; textColor?: string };
  label?: string; // text on the line; the line is cut behind it
  startArrow: Arrow;
  endArrow: Arrow;
}

export interface Doc {
  version: 1;
  grid: { size: number; snap: boolean };
  shapes: Shape[];
  connectors: Connector[];
  source?: string; // the diagram code this was generated from, kept so it can be edited and generated again
}

export const newDoc = (): Doc => ({ version: 1, grid: { size: 8, snap: true }, shapes: [], connectors: [] });

export interface View { x: number; y: number; k: number }
