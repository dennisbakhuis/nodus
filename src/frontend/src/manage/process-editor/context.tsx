import { createContext, useContext, type ReactNode } from "react";
import type {
  Binding,
  Issue,
  MethodDefinition,
} from "../../funnel/methodTypes";
import type { ListRef } from "./operations";

export type EditorApi = {
  def: MethodDefinition;
  marks: Map<string, "error" | "warning">;
  issues: Issue[];
  unbound: Set<string>;
  bindings: Binding[];
  isOpen: (id: string) => boolean;
  toggle: (id: string, open?: boolean) => void;
  apply: (
    fn: (def: MethodDefinition) => MethodDefinition,
    coalesce?: string,
  ) => void;
  update: (
    ref: ListRef,
    key: string,
    patch: Record<string, unknown>,
    coalesce?: string,
  ) => void;
  remove: (ref: ListRef, key: string, name: string) => Promise<boolean>;
  openAfterAdd: (id: string) => void;
  jumpTo: (path: string, open?: string[]) => void;
  reveal: (path: string, open?: string[]) => void;
};

const EditorContext = createContext<EditorApi | null>(null);

export function EditorProvider({
  value,
  children,
}: {
  value: EditorApi;
  children: ReactNode;
}) {
  return (
    <EditorContext.Provider value={value}>{children}</EditorContext.Provider>
  );
}

export function useEditor(): EditorApi {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useEditor must be used inside an EditorProvider");
  return ctx;
}
