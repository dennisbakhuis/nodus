import {
  useCallback,
  useId,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { HelpMarkdown } from "../help/HelpMarkdown";
import { Icon } from "../shared/Icon";
import {
  EXPLAIN_PAGE_KEY,
  readPreference,
  writePreference,
} from "../shared/prefsStore";
import styles from "./InfoToggle.module.css";

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function readExplainAll(): boolean {
  return readPreference<boolean>(EXPLAIN_PAGE_KEY, false) === true;
}

/**
 * The "Explain this page" preference, kept in this browser.
 *
 * Returns
 * -------
 * The current value and a setter. When true every `InfoToggle` and
 * `InfoPanel` renders open. All components using it update together.
 */
export function useExplainAll(): [boolean, (value: boolean) => void] {
  const value = useSyncExternalStore(subscribe, readExplainAll, () => false);
  const set = useCallback((next: boolean) => {
    writePreference(EXPLAIN_PAGE_KEY, next);
    listeners.forEach((listener) => listener());
  }, []);
  return [value, set];
}

export type InfoState = {
  /** Whether the text shows: opened by the reader or "Explain this page" is on. */
  open: boolean;
  toggle: () => void;
  /** The id of the panel; give it to `aria-describedby` of the labelled control. */
  panelId: string;
};

/**
 * State shared by an `InfoButton` and its `InfoPanel`.
 *
 * Parameters
 * ----------
 * panelId
 *     Id for the panel when the caller needs a fixed one; generated otherwise.
 */
export function useInfo(panelId?: string): InfoState {
  const generated = useId();
  const [opened, setOpened] = useState(false);
  const [explainAll] = useExplainAll();
  const toggle = useCallback(() => setOpened((v) => !v), []);
  return { open: opened || explainAll, toggle, panelId: panelId ?? generated };
}

/**
 * The "i" button of an `InfoPanel`, to sit beside a label or in a heading row.
 *
 * Parameters
 * ----------
 * info
 *     The state from `useInfo`.
 * label
 *     What the text is about, for the accessible name: "About Division".
 */
export function InfoButton({
  info,
  label,
}: {
  info: InfoState;
  label: string;
}) {
  return (
    <button
      type="button"
      className={styles.button}
      aria-expanded={info.open}
      aria-controls={info.panelId}
      aria-label={`About ${label}`}
      title={`About ${label}`}
      onClick={info.toggle}
    >
      <Icon name="info" size={14} />
    </button>
  );
}

/**
 * The explanation of an `InfoButton`. It stays in the DOM when closed, under
 * `hidden`, so `aria-describedby` can point at it.
 *
 * Parameters
 * ----------
 * info
 *     The state from `useInfo`.
 * text
 *     Plain text, or markdown when `markdown` is set.
 * markdown
 *     Render `text` with the help-text markdown renderer.
 * children
 *     Content in place of `text`.
 */
export function InfoPanel({
  info,
  text,
  markdown = false,
  children,
}: {
  info: InfoState;
  text?: string;
  markdown?: boolean;
  children?: ReactNode;
}) {
  return (
    <div id={info.panelId} className={styles.panel} hidden={!info.open}>
      {children ??
        (markdown && text ? (
          <HelpMarkdown source={text} variant="compact" />
        ) : (
          <p>{text}</p>
        ))}
    </div>
  );
}

type ToggleProps = {
  label: string;
  text?: string;
  markdown?: boolean;
  panelId?: string;
  children?: ReactNode;
};

/**
 * An "i" button with its explanation directly below, in one piece. Place it
 * right after the label text inside a block container. For a button in a
 * heading row and the text further down, use `useInfo`, `InfoButton` and
 * `InfoPanel` instead.
 *
 * Parameters
 * ----------
 * label
 *     What the text is about; the button is named "About <label>".
 * text
 *     Plain text, or markdown when `markdown` is set.
 * markdown
 *     Render `text` with the help-text markdown renderer.
 * panelId
 *     Fixed id of the panel, to reference from `aria-describedby`.
 * children
 *     Content in place of `text`.
 *
 * Example
 * -------
 * `<label htmlFor="d">Division</label><InfoToggle label="Division" text="Where it sits" panelId="d-info" />`
 * with `<input id="d" aria-describedby="d-info" />`.
 */
export function InfoToggle({
  label,
  text,
  markdown,
  panelId,
  children,
}: ToggleProps) {
  const info = useInfo(panelId);
  if (!text && !children) return null;
  return (
    <>
      <InfoButton info={info} label={label} />
      <InfoPanel info={info} text={text} markdown={markdown}>
        {children}
      </InfoPanel>
    </>
  );
}

/**
 * A group heading with its "i" button beside it and the explanation below.
 *
 * Parameters
 * ----------
 * heading
 *     The heading element, for example `<h3>Other links</h3>`.
 * label
 *     What the text is about; the button is named "About <label>".
 * text
 *     Plain text, or markdown when `markdown` is set.
 * markdown
 *     Render `text` with the help-text markdown renderer.
 */
export function InfoHeading({
  heading,
  label,
  text,
  markdown,
}: {
  heading: ReactNode;
  label: string;
  text: string;
  markdown?: boolean;
}) {
  const info = useInfo();
  return (
    <>
      <div className={styles.head}>
        {heading}
        <InfoButton info={info} label={label} />
      </div>
      <InfoPanel info={info} text={text} markdown={markdown} />
    </>
  );
}

/**
 * The "Explain this page" switch. Place it once near the top of a page; it
 * opens every `InfoToggle` and `InfoPanel` on all pages while it is on.
 */
export function ExplainSwitch() {
  const [on, setOn] = useExplainAll();
  return (
    <label className={styles.switch}>
      <input
        type="checkbox"
        role="switch"
        checked={on}
        onChange={(e) => setOn(e.target.checked)}
      />
      Explain this page
    </label>
  );
}
