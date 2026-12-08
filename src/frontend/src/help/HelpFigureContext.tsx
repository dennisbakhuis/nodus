import { createContext, useContext, type ReactNode } from "react";
import type { MethodDefinition } from "../funnel/methodTypes";

export type HelpFigureContextValue = {
  method?: MethodDefinition;
  project?: {
    phaseKey?: string;
    paths?: Record<string, string>;
    trackKey?: string;
  };
};

const EMPTY: HelpFigureContextValue = {};

const HelpFigureContext = createContext<HelpFigureContextValue>(EMPTY);

/** Supplies the published method and the project state to generated figures. */
export function HelpFigureProvider({
  value,
  children,
}: {
  value: HelpFigureContextValue;
  children: ReactNode;
}) {
  return (
    <HelpFigureContext.Provider value={value}>
      {children}
    </HelpFigureContext.Provider>
  );
}

/** Read the figure context; empty when no provider is mounted. */
export function useHelpFigureContext(): HelpFigureContextValue {
  return useContext(HelpFigureContext);
}
