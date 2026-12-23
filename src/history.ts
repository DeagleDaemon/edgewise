/** Undo/redo over whole-document snapshots (JSON strings). Documents are small, so this beats per-action inverses. */
export class History {
  private states: string[];
  private i = 0;
  constructor(initial: string, private max = 200) { this.states = [initial]; }

  /** Record a new state. Returns false (and records nothing) if it equals the current one. Drops the redo branch. */
  commit(s: string): boolean {
    if (s === this.states[this.i]) return false;
    this.states.length = this.i + 1;
    this.states.push(s);
    if (this.states.length > this.max) this.states.shift();
    this.i = this.states.length - 1;
    return true;
  }
  undo(): string | null { return this.i > 0 ? this.states[--this.i] : null; }
  redo(): string | null { return this.i < this.states.length - 1 ? this.states[++this.i] : null; }
  get canUndo() { return this.i > 0; }
  get canRedo() { return this.i < this.states.length - 1; }
}
