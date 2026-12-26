import type { ActionResult } from '@/lib/types';

/** What every view needs from the shell: one busy flag, one place for messages. */
export interface Ui {
  busy: boolean;
  refresh(): Promise<void>;
  say(text: string, bad?: boolean): void;
  /** Runs an action, reports how it went, then refreshes the state. */
  act<T extends ActionResult>(
    run: () => Promise<T>,
    done: string | ((result: T) => string),
    failed: string
  ): Promise<T>;
}
