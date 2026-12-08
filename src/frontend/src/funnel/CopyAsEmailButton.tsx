import { useState } from "react";
import { getAttemptEmail } from "../api/decisions";
import { Button } from "../shared/Button";
import { ErrorNote, errorText } from "./ProjectCommonSection";

type Props = { attemptId: string };

/** Copy the e-mail text of a submission to the clipboard. */
export function CopyAsEmailButton({ attemptId }: Props) {
  const [state, setState] = useState<"idle" | "busy" | "copied">("idle");
  const [error, setError] = useState<string | null>(null);

  async function copy() {
    setState("busy");
    setError(null);
    try {
      const email = await getAttemptEmail(attemptId);
      await navigator.clipboard.writeText(
        `Subject: ${email.subject}\n\n${email.body}`,
      );
      setState("copied");
    } catch (e) {
      setError(errorText(e));
      setState("idle");
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={state === "busy"}
        onClick={() => void copy()}
      >
        {state === "copied" ? "Copied" : "Copy as e-mail"}
      </Button>
      <ErrorNote message={error} />
    </>
  );
}
