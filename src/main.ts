import './tokens.css';
import { createEditor } from './editor';
import { newDoc } from './types';

createEditor(
  document.querySelector<SVGSVGElement>('#canvas')!,
  document.querySelector<HTMLElement>('#palette')!,
  document.querySelector<HTMLElement>('#props')!,
  document.querySelector<HTMLInputElement>('#snap')!,
  newDoc(),
);
