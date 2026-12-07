/** What the diagram nodes may ask of the workspace around them. */

import { createContext, useContext } from "react";
import type { InsertBlock } from "./edits";

export type CanvasActions = {
  renaming: string | null;
  showExits: boolean;
  startRename: (id: string) => void;
  finishRename: (id: string, label: string | null, refocus: boolean) => void;
  insert: (
    phaseKey: string,
    afterStep: string | null,
    block: InsertBlock,
  ) => void;
};

const noop = () => undefined;

export const CanvasActionsContext = createContext<CanvasActions>({
  renaming: null,
  showExits: false,
  startRename: noop,
  finishRename: noop,
  insert: noop,
});

export function useCanvasActions(): CanvasActions {
  return useContext(CanvasActionsContext);
}
