import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  getPortfolioOverview,
  type OverviewGroup,
  type OverviewPhase,
  type PortfolioOverviewData,
} from "../../api/funnelOverview";
import { EmptyState } from "../../shared/EmptyState";
import { LoadingState } from "../../shared/LoadingState";
import { StatusBanner } from "../../shared/StatusBanner";
import { Chip } from "../Chip";
import { FunnelView } from "../FunnelView";
import { SectionCard, formatDate } from "../ProjectCommonSection";
import { projectPath } from "../paths";
import styles from "./PortfolioOverview.module.css";

type Props = { methodKey: string | null };

const PHASE_COLOURS = 5;

function phaseColour(index: number): string {
  const step = Math.min(Math.max(index, 0), PHASE_COLOURS - 1) + 1;
  return `var(--data-phase-bar-${step})`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function daysText(days: number): string {
  return plural(Math.round(days), "day", "days");
}

function Hidden({
  caption,
  head,
  rows,
}: {
  caption: string;
  head: string[];
  rows: (string | number)[][];
}) {
  return (
    <table className={styles.hidden}>
      <caption>{caption}</caption>
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={String(row[0])}>
            {row.map((cell, i) => (
              <td key={head[i]}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Tiles({ data }: { data: PortfolioOverviewData }) {
  const tiles = [
    { label: "Active", value: data.totals.active },
    { label: "On hold", value: data.totals.on_hold },
    { label: "Planned", value: data.totals.planned },
    { label: "Stopped", value: data.totals.stopped },
    { label: "Completed", value: data.totals.completed },
    { label: "Open decisions", value: data.open_decisions },
    { label: "Not checked recently", value: data.stale, warn: data.stale > 0 },
  ];
  return (
    <ul className={styles.tiles} aria-label="Totals">
      {tiles.map((tile) => (
        <li
          key={tile.label}
          className={`${styles.tile} ${tile.warn ? styles.tileWarn : ""}`}
        >
          <span className={styles.tileValue}>{tile.value}</span>
          <span className={styles.tileLabel}>{tile.label}</span>
        </li>
      ))}
    </ul>
  );
}

function WhereProjectsAre({
  phases,
  max,
}: {
  phases: OverviewPhase[];
  max: number;
}) {
  return (
    <SectionCard title="Where projects are" id="overview-where">
      <ul className={styles.legend} aria-hidden="true">
        <li className={styles.legendItem}>
          <span className={`${styles.swatch} ${styles.active}`} />
          Solid: active
        </li>
        <li className={styles.legendItem}>
          <span className={`${styles.swatch} ${styles.onHold}`} />
          Faded: on hold
        </li>
      </ul>
      <Hidden
        caption="Projects per phase"
        head={[
          "Phase",
          "Active",
          "On hold",
          "Median days in phase",
          "Longest waiting",
        ]}
        rows={phases.map((p) => [
          p.label,
          p.active,
          p.on_hold,
          p.median_days_in_phase === null
            ? "none"
            : Math.round(p.median_days_in_phase),
          p.longest
            ? `${p.longest.identifier}, ${p.longest.days} days`
            : "none",
        ])}
      />
      <ul className={styles.rows}>
        {phases.map((phase) => {
          const total = phase.active + phase.on_hold;
          return (
            <li key={phase.key} className={styles.row}>
              <span className={styles.rowName}>{phase.label}</span>
              <span className={styles.track} aria-hidden="true">
                {phase.active > 0 && (
                  <span
                    className={`${styles.segment} ${styles.active}`}
                    style={{ width: `${(phase.active / max) * 100}%` }}
                  />
                )}
                {phase.on_hold > 0 && (
                  <span
                    className={`${styles.segment} ${styles.onHold}`}
                    style={{ width: `${(phase.on_hold / max) * 100}%` }}
                  />
                )}
              </span>
              <span className={styles.rowCount}>{total}</span>
              {total > 0 && (
                <span className={styles.rowNote}>
                  {phase.on_hold > 0 && `${phase.on_hold} on hold. `}
                  {phase.median_days_in_phase !== null &&
                    `Median ${daysText(phase.median_days_in_phase)} in this phase. `}
                  {phase.longest && (
                    <>
                      Longest waiting:{" "}
                      <Link to={projectPath(phase.longest.identifier)}>
                        {phase.longest.identifier} {phase.longest.title}
                      </Link>{" "}
                      ({daysText(phase.longest.days)}).
                    </>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </SectionCard>
  );
}

function HowProjectsMove({ phases }: { phases: OverviewPhase[] }) {
  const max = Math.max(
    1,
    ...phases.map((p) => Math.max(p.advanced, p.stopped)),
  );
  return (
    <SectionCard title="How projects move" id="overview-move">
      <table className={`nd-table ${styles.table}`}>
        <caption className={styles.hidden}>
          Projects that moved on and projects that stopped, per phase
        </caption>
        <thead>
          <tr>
            <th scope="col">Phase</th>
            <th scope="col" className={`nd-table__num ${styles.num}`}>
              <span className={styles.headSwatch}>
                <span
                  className={`${styles.swatch} ${styles.swatchAdvanced}`}
                  aria-hidden="true"
                />
                Moved on
              </span>
            </th>
            <th scope="col" className={`nd-table__num ${styles.num}`}>
              <span className={styles.headSwatch}>
                <span
                  className={`${styles.swatch} ${styles.swatchStopped}`}
                  aria-hidden="true"
                />
                Stopped here
              </span>
            </th>
            <th scope="col" className={styles.shareCell}>
              <span className={styles.hidden}>Share</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {phases.map((phase) => (
            <tr key={phase.key}>
              <th scope="row">{phase.label}</th>
              <td className={`nd-table__num ${styles.num}`}>
                {phase.advanced}
              </td>
              <td className={`nd-table__num ${styles.num}`}>{phase.stopped}</td>
              <td aria-hidden="true">
                <span className={styles.pair}>
                  <span className={styles.shareTrack}>
                    <span
                      className={styles.shareAdvanced}
                      style={{ width: `${(phase.advanced / max) * 100}%` }}
                    />
                  </span>
                  <span className={styles.shareTrack}>
                    <span
                      className={styles.shareStopped}
                      style={{ width: `${(phase.stopped / max) * 100}%` }}
                    />
                  </span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </SectionCard>
  );
}

function StackedBars({
  caption,
  rows,
  phases,
  max,
}: {
  caption: string;
  rows: { key: string; name: string; group: OverviewGroup }[];
  phases: OverviewPhase[];
  max: number;
}) {
  const sorted = [...rows].sort(
    (a, b) => b.group.count - a.group.count || a.name.localeCompare(b.name),
  );
  return (
    <>
      <ul className={styles.legend} aria-label="Phases">
        {phases.map((phase) => (
          <li key={phase.key} className={styles.legendItem}>
            <span
              className={styles.swatch}
              style={{ background: phaseColour(phase.index) }}
              aria-hidden="true"
            />
            {phase.label}
          </li>
        ))}
      </ul>
      <Hidden
        caption={caption}
        head={["Name", "Projects", ...phases.map((p) => p.label)]}
        rows={sorted.map((r) => [
          r.name,
          r.group.count,
          ...phases.map((p) => r.group.by_phase[p.key] ?? 0),
        ])}
      />
      <ul className={styles.rows}>
        {sorted.map((row) => (
          <li key={row.key} className={styles.row}>
            <span className={styles.rowName}>{row.name}</span>
            <span className={styles.track} aria-hidden="true">
              {phases.map((phase) => {
                const count = row.group.by_phase[phase.key] ?? 0;
                if (count === 0) return null;
                return (
                  <span
                    key={phase.key}
                    className={styles.segment}
                    title={`${phase.label}: ${count}`}
                    style={{
                      width: `${(count / max) * 100}%`,
                      background: phaseColour(phase.index),
                    }}
                  />
                );
              })}
            </span>
            <span className={styles.rowCount}>{row.group.count}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

type Scaled = { data: PortfolioOverviewData; max: number };

/**
 * One scale for every bar list on the page, so a bar for one project is never
 * as long as a bar for three.
 */
function barScale(data: PortfolioOverviewData): number {
  return Math.max(
    1,
    ...data.phases.map((p) => p.active + p.on_hold),
    ...data.divisions.map((d) => d.count),
    ...data.priorities.map((p) => p.count),
  );
}

function ByDivision({ data, max }: Scaled) {
  return (
    <SectionCard title="By division" id="overview-division">
      <StackedBars
        caption="Projects per division, by phase"
        phases={data.phases}
        max={max}
        rows={data.divisions.map((d) => ({
          key: `d-${d.name}`,
          name: d.name === "" ? "No division" : d.name,
          group: d,
        }))}
      />
    </SectionCard>
  );
}

function ByPriority({ data, max }: Scaled) {
  return (
    <SectionCard title="By strategic priority" id="overview-priority">
      {data.priorities.length > 0 && (
        <StackedBars
          caption="Projects per strategic priority, by phase"
          phases={data.phases}
          max={max}
          rows={data.priorities.map((p) => ({
            key: p.id,
            name: p.name,
            group: p,
          }))}
        />
      )}
      <p className={styles.muted}>
        {plural(data.without_priority, "project has", "projects have")} no
        strategic priority.
      </p>
    </SectionCard>
  );
}

function DecisionsExpected({ data }: { data: PortfolioOverviewData }) {
  return (
    <SectionCard title="Decisions expected" id="overview-decisions">
      {data.upcoming_decisions.length === 0 ? (
        <p className={styles.muted}>No decision dates have been set.</p>
      ) : (
        <ul className={styles.decisions}>
          {data.upcoming_decisions.map((item) => (
            <li key={item.identifier} className={styles.decision}>
              <span className={styles.decisionDate}>
                {formatDate(item.next_decision_date)}
              </span>
              {item.overdue && <Chip tone="warning">Overdue</Chip>}
              <Link to={projectPath(item.identifier)}>
                {item.identifier} {item.title}
              </Link>
              <span className={styles.decisionPhase}>{item.phase_label}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function isEmpty(data: PortfolioOverviewData): boolean {
  return Object.values(data.totals).every((n) => n === 0);
}

/**
 * Portfolio overview: where projects are, how they move and what is due.
 *
 * Parameters
 * ----------
 * methodKey
 *     Process to summarise; `null` uses the server default.
 */
export default function PortfolioOverview({ methodKey }: Props) {
  const [data, setData] = useState<PortfolioOverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    getPortfolioOverview(methodKey)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Could not load the overview",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [methodKey]);

  return (
    <FunnelView
      title="Overview"
      intro="Where the projects are, how they move and which decisions are expected."
    >
      {error && <StatusBanner variant="error" message={error} />}
      {!error && !data && <LoadingState>Loading the overview…</LoadingState>}
      {data && isEmpty(data) && <EmptyState>No projects yet</EmptyState>}
      {data && !isEmpty(data) && (
        <div className={styles.stack}>
          <Tiles data={data} />
          <WhereProjectsAre phases={data.phases} max={barScale(data)} />
          <HowProjectsMove phases={data.phases} />
          <ByDivision data={data} max={barScale(data)} />
          <ByPriority data={data} max={barScale(data)} />
          <DecisionsExpected data={data} />
        </div>
      )}
    </FunnelView>
  );
}
