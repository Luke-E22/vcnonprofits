'use client';

import { useState } from 'react';

import { IDLE_STATE, type ActionState } from '@/app/dashboard/_lib/state';

/** A dashboard server action as a form calls it. */
export type DashboardAction<S extends ActionState = ActionState> = (
  previous: S,
  formData: FormData,
) => Promise<S>;

/**
 * For forms with text the person typed. The returned function is the form's action: it awaits the
 * server action itself, so the submit button stays pending for the whole round trip and React's
 * reset of the form at the end restores the values the action echoes back, instead of wiping what
 * was typed when validation fails. `before` runs first and may stop the submit with a state of its
 * own, as the logo upload does.
 */
export function useDashboardAction<S extends ActionState = ActionState>(
  action: DashboardAction<S>,
  options: {
    initial?: S;
    before?: (formData: FormData) => Promise<S | null>;
  } = {},
): [S, (formData: FormData) => Promise<void>] {
  const [state, setState] = useState<S>(options.initial ?? (IDLE_STATE as S));
  const run = async (formData: FormData) => {
    if (options.before) {
      const stopped = await options.before(formData);
      if (stopped) {
        setState(stopped);
        return;
      }
    }
    setState(await action(state, formData));
  };
  return [state, run];
}
