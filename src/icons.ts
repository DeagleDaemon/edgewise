import type { IconName } from './types';

/** Node icons from the design system (16px, 1.4px stroke). Each carries its category's tint and color, so choosing one sets the chip. */
export const ICONS: Record<IconName, { label: string; glyph: string; bg: string; fg: string }> = {
  server: { label: 'Gateway', bg: '#d4f4fa', fg: '#00758f', glyph: '<rect x="2.5" y="3" width="11" height="4" rx="1"/><rect x="2.5" y="9" width="11" height="4" rx="1"/>' },
  box: { label: 'Service', bg: '#e8e5ff', fg: '#5b4bdb', glyph: '<path d="M8 2l5.5 3v6L8 14l-5.5-3V5zM2.5 5L8 8l5.5-3M8 8v6"/>' },
  db: { label: 'Database', bg: '#dcf3e4', fg: '#218a4f', glyph: '<ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>' },
  user: { label: 'Person', bg: '#fbebcb', fg: '#b7791f', glyph: '<circle cx="8" cy="6" r="2.5"/><path d="M3 13c.5-3 2.5-4 5-4s4.5 1 5 4"/>' },
  card: { label: 'External', bg: '#fbebcb', fg: '#b7791f', glyph: '<rect x="2" y="4" width="12" height="8" rx="1.5"/><path d="M2 7h12"/>' },
  lock: { label: 'Risk', bg: '#fde3db', fg: '#e8431f', glyph: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2"/>' },
};
