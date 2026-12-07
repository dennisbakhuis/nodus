import type { ComponentType } from "react";
import { Lifecycle, lifecycleMeta } from "./Lifecycle";
import {
  ProcessPhases,
  processPhaseLabels,
  processPhasesMeta,
} from "./ProcessPhases";
import { RadarAnatomy, radarAnatomyMeta } from "./RadarAnatomy";
import { Roles, rolesMeta } from "./Roles";
import { ScoutingCycle, scoutingCycleMeta } from "./ScoutingCycle";
import {
  TreeLayouts,
  TreeNodes,
  treeLayoutsMeta,
  treeNodesMeta,
} from "./TreeFigures";
import type { FigureProps } from "./common";

export type { FigureProps };

export type FigureDefinition = {
  component: ComponentType<FigureProps>;
  title: string;
  description: string;
  needsMethod?: boolean;
  textAlternative?: (props: FigureProps) => string;
};

export const FIGURE_PREFIX = "figure:";

export const figureRegistry: Record<string, FigureDefinition> = {
  "scouting-cycle": {
    component: ScoutingCycle,
    ...scoutingCycleMeta,
    textAlternative: () =>
      "The scouting cycle has six steps that repeat every quarter or half year: 1 Sense, 2 Capture, 3 Assess, 4 Recommend, 5 Communicate, 6 Revisit.",
  },
  "radar-anatomy": {
    component: RadarAnatomy,
    ...radarAnatomyMeta,
    textAlternative: () =>
      "The radar is a half circle. Segments run around it and each is an area of the business. Rings run outwards from the centre: Invest, Pilot, Explore, Monitor. The ring shows how committed we are.",
  },
  lifecycle: {
    component: Lifecycle,
    ...lifecycleMeta,
    textAlternative: () =>
      "A technology starts in the backlog, moves to the radar and may end in the archive. Archived technologies can be brought back in a later cycle.",
  },
  roles: {
    component: Roles,
    ...rolesMeta,
    textAlternative: () =>
      "Roles are nested. A public reader sees the radar with public fields only. A reader adds the full radar and every detail. A writer adds editing, cycles, groups, people and imports. An admin adds users, visibility, settings, backups and API keys.",
  },
  "tree-layouts": {
    component: TreeLayouts,
    ...treeLayoutsMeta,
    textAlternative: () =>
      "The same tree is shown twice. In the column layout each generation has its own lane. In the radial layout depth is the distance from the centre.",
  },
  "tree-nodes": {
    component: TreeNodes,
    ...treeNodesMeta,
    textAlternative: () =>
      "There are three kinds of node. A label group is an umbrella with no technology behind it. A technology group is a technology that also has children. A technology is a leaf with nothing filed under it.",
  },
  "process-phases": {
    component: ProcessPhases,
    ...processPhasesMeta,
    needsMethod: true,
    textAlternative: (props) =>
      `The phases of the process in order: ${processPhaseLabels(props).join(", ")}.`,
  },
};

/** Names of every registered figure, sorted. */
export function figureNames(): string[] {
  return Object.keys(figureRegistry).sort();
}

/** Look up a figure by name. */
export function getFigure(name: string): FigureDefinition | undefined {
  return Object.prototype.hasOwnProperty.call(figureRegistry, name)
    ? figureRegistry[name]
    : undefined;
}

/** True for an image source that names a figure. */
export function isFigureSrc(src: string | undefined): boolean {
  return typeof src === "string" && src.startsWith(FIGURE_PREFIX);
}

/** Split `figure:name?a=b&c=d` into its name and string parameters. */
export function parseFigureSrc(src: string): {
  name: string;
  params: Record<string, string>;
} {
  const rest = src.slice(FIGURE_PREFIX.length);
  const cut = rest.indexOf("?");
  const name = (cut === -1 ? rest : rest.slice(0, cut)).trim();
  const params: Record<string, string> = {};
  if (cut !== -1) {
    for (const [key, value] of new URLSearchParams(rest.slice(cut + 1))) {
      params[key] = value;
    }
  }
  return { name, params };
}
