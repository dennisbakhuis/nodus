import { useParams } from "react-router-dom";
import { HelpPageEditor } from "./HelpPageEditor";
import { HelpPagesList } from "./HelpPagesList";

/** Manage, Help pages: the list of pages, or the editor for one slug. */
export function HelpPagesPage() {
  const params = useParams();
  const slug = params["*"]?.replace(/\/+$/, "") ?? "";
  return slug ? <HelpPageEditor key={slug} slug={slug} /> : <HelpPagesList />;
}
