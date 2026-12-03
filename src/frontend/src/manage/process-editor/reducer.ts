/** Editor state with a history stack for undo and redo. */

import type { MethodDefinition } from "../../funnel/methodTypes";

const HISTORY_LIMIT = 100;

export type EditorState = {
  present: MethodDefinition;
  past: MethodDefinition[];
  future: MethodDefinition[];
  savedJson: string;
  coalesceKey: string | null;
};

export type EditorAction =
  | {
      type: "apply";
      fn: (def: MethodDefinition) => MethodDefinition;
      coalesce?: string;
    }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "rekey"; key: string }
  | { type: "saved"; definition: MethodDefinition }
  | { type: "load"; definition: MethodDefinition; saved?: boolean };

export function serialise(def: MethodDefinition): string {
  return JSON.stringify(def);
}

export function initialState(
  definition: MethodDefinition,
  saved = true,
): EditorState {
  return {
    present: definition,
    past: [],
    future: [],
    savedJson: saved ? serialise(definition) : "",
    coalesceKey: null,
  };
}

/** Whether the definition differs from the last saved one. */
export function isDirty(state: EditorState): boolean {
  return serialise(state.present) !== state.savedJson;
}

export function editorReducer(
  state: EditorState,
  action: EditorAction,
): EditorState {
  switch (action.type) {
    case "apply": {
      const next = action.fn(state.present);
      if (next === state.present) return state;
      const merge =
        action.coalesce !== undefined &&
        action.coalesce === state.coalesceKey &&
        state.past.length > 0;
      const past = merge
        ? state.past
        : [...state.past, state.present].slice(-HISTORY_LIMIT);
      return {
        ...state,
        present: next,
        past,
        future: [],
        coalesceKey: action.coalesce ?? null,
      };
    }
    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return {
        ...state,
        present: previous,
        past: state.past.slice(0, -1),
        future: [state.present, ...state.future],
        coalesceKey: null,
      };
    }
    case "redo": {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return {
        ...state,
        present: next,
        past: [...state.past, state.present],
        future: rest,
        coalesceKey: null,
      };
    }
    case "rekey": {
      const rekey = (d: MethodDefinition): MethodDefinition => ({
        ...d,
        meta: { ...d.meta, key: action.key },
      });
      return {
        ...state,
        present: rekey(state.present),
        past: state.past.map(rekey),
        future: state.future.map(rekey),
      };
    }
    case "saved":
      return {
        ...state,
        savedJson: serialise(action.definition),
        coalesceKey: null,
      };
    case "load":
      return initialState(action.definition, action.saved ?? true);
  }
}
