import { Link } from "react-router-dom";
import { LoadingState } from "../shared/LoadingState";
import { Modal } from "../shared/Modal";
import { MethodViewer } from "./MethodViewer";
import { WhoDecides } from "./WhoDecides";
import type { MethodDefinition } from "./methodTypes";
import { methodOverviewPath } from "./paths";
import styles from "./ProcessMapDialog.module.css";

type Props = {
  open: boolean;
  onClose: () => void;
  definition: MethodDefinition | null;
  currentPhaseKey?: string;
  paths?: Record<string, string>;
  trackLabel?: string | null;
};

/**
 * The whole process in a large dialog: the diagram with the project's phase
 * highlighted and its routes chosen, and who decides in each phase.
 *
 * Parameters
 * ----------
 * open
 *     Whether the dialog shows.
 * onClose
 *     Called when the reader closes it.
 * definition
 *     The pinned method definition; a loading note shows while it is null.
 * currentPhaseKey
 *     The phase the project is in.
 * paths
 *     The project's chosen route per group; the other routes are dimmed.
 * trackLabel
 *     The project's track, named in the introduction.
 */
export function ProcessMapDialog({
  open,
  onClose,
  definition,
  currentPhaseKey,
  paths,
  trackLabel,
}: Props) {
  const chosen = paths && Object.keys(paths).length > 0 ? paths : undefined;
  const phase = definition?.phases.find((p) => p.key === currentPhaseKey);
  return (
    <Modal open={open} onClose={onClose} title="The whole process" size="full">
      <div className={styles.body}>
        <div className={styles.intro}>
          <p className={styles.text}>
            {phase
              ? `Your project is in ${phase.label}, shown in blue. Earlier phases are done.`
              : "Every phase, step and checkpoint of the process."}
            {trackLabel ? ` Track: ${trackLabel}.` : ""}
          </p>
          <Link to={methodOverviewPath()} className={styles.link}>
            How the process works
          </Link>
        </div>
        {definition ? (
          <>
            <MethodViewer
              definition={definition}
              currentPhaseKey={currentPhaseKey}
              paths={chosen}
            />
            <WhoDecides
              definition={definition}
              currentPhaseKey={currentPhaseKey}
            />
          </>
        ) : (
          <LoadingState block>Loading the process…</LoadingState>
        )}
      </div>
    </Modal>
  );
}
