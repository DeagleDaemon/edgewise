import { PORTS, SHAPE_LABELS } from './shapes';
import { ARROW_TYPES, ICON_NAMES, type Arrow, type Connector, type End, type Shape } from './types';

// Pasted and imported data goes into SVG markup, so every string that reaches an attribute is
// restricted to a safe shape here (hex colors, uuid-like ids, digit-only dashes) rather than escaped.
export const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
export const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);
const color = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v);
const dash = (v: unknown): v is string => typeof v === 'string' && /^[0-9 .]*$/.test(v);

export function validShape(v: unknown): v is Shape {
  if (!obj(v) || !obj(v.style)) return false;
  const st = v.style;
  return id(v.id) && typeof v.type === 'string' && Object.hasOwn(SHAPE_LABELS, v.type)
    && num(v.x) && num(v.y) && num(v.w) && num(v.h) && v.w > 0 && v.h > 0
    && typeof v.text === 'string' && (v.groupId === undefined || id(v.groupId))
    && (v.icon === undefined || (typeof v.icon === 'string' && (ICON_NAMES as readonly string[]).includes(v.icon)))
    && (st.fill === 'none' || color(st.fill)) && color(st.stroke) && num(st.strokeWidth) && st.strokeWidth >= 0
    && (st.textColor === undefined || color(st.textColor))
    && (st.dash === undefined || dash(st.dash)) && (st.shadow === undefined || typeof st.shadow === 'boolean');
}

function validEnd(v: unknown): v is End {
  if (!obj(v)) return false;
  return (id(v.shapeId) && typeof v.port === 'string' && (PORTS as string[]).includes(v.port)) || (num(v.x) && num(v.y));
}

function validArrow(v: unknown): v is Arrow {
  return obj(v) && typeof v.type === 'string' && (ARROW_TYPES as string[]).includes(v.type) && num(v.size) && v.size > 0 && v.size <= 100;
}

export function validConnector(v: unknown): v is Connector {
  if (!obj(v) || !obj(v.style)) return false;
  const st = v.style;
  return id(v.id) && validEnd(v.from) && validEnd(v.to) && (v.route === 'straight' || v.route === 'elbow')
    && color(st.stroke) && num(st.strokeWidth) && st.strokeWidth >= 0 && dash(st.dash)
    && (st.textColor === undefined || color(st.textColor)) && (v.label === undefined || (typeof v.label === 'string' && v.label.length <= 200))
    && validArrow(v.startArrow) && validArrow(v.endArrow);
}
