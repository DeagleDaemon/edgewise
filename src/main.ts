import './tokens.css';
import { createEditor } from './editor';
import { initTheme } from './theme';
import { newDoc } from './types';

const palette = document.querySelector<HTMLElement>('#palette')!;
const theme = document.createElement('button');
theme.id = 'theme';
let editor: ReturnType<typeof createEditor> | undefined;
initTheme(theme, dark => editor?.recolor(dark));

editor = createEditor(
  document.querySelector<SVGSVGElement>('#canvas')!,
  palette,
  document.querySelector<HTMLElement>('#props')!,
  document.querySelector<HTMLInputElement>('#snap')!,
  newDoc(),
);
palette.append(theme); // after the shapes, pinned to the bottom of the sidebar
