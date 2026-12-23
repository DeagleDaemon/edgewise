export type ShapeType = 'rect' | 'rounded' | 'ellipse' | 'diamond' | 'triangle' | 'parallelogram' | 'cylinder' | 'text';

export const DEFAULT_TEXT_COLOUR = '#14213d'; // the design system's ink
export interface Style { fill: string; stroke: string; strokeWidth: number; textColor?: string }

export interface Shape {
  id: string;
  type: ShapeType;
  x: number; y: number; w: number; h: number;
  text: string;
  style: Style;
  groupId?: string; // omitted, never null, when ungrouped so JSON round trips exactly
}

export type Port = 'top' | 'right' | 'bottom' | 'left';
export type ArrowType = 'none' | 'triangle' | 'open' | 'diamond' | 'circle';
export interface Arrow { type: ArrowType; size: number }
export type End = { shapeId: string; port: Port } | { x: number; y: number };

export interface Connector {
  id: string;
  from: End;
  to: End;
  route: 'straight' | 'elbow';
  style: { stroke: string; strokeWidth: number; dash: string };
  startArrow: Arrow;
  endArrow: Arrow;
}

export interface Doc {
  version: 1;
  grid: { size: number; snap: boolean };
  shapes: Shape[];
  connectors: Connector[];
}

export const newDoc = (): Doc => ({ version: 1, grid: { size: 8, snap: true }, shapes: [], connectors: [] });

export interface View { x: number; y: number; k: number }

export const ARROW_TYPES: ArrowType[] = ['none', 'triangle', 'open', 'diamond', 'circle'];
