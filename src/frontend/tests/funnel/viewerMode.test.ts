import { describe, expect, it } from "vitest";
import { checkpointAttempt, openCheckpoint } from "./DecisionFixtures";
import {
  editorPermissions,
  makeDetail,
  readerPermissions,
} from "./ProjectFixtures";
import { viewerMode } from "../../src/funnel/viewerMode";
import { defaultViewer } from "../../src/funnel/phase/pathModel";
import type { ProjectDetail } from "../../src/funnel/projectTypes";

function withOpen(
  overrides: Partial<ProjectDetail>,
  checkpoint = openCheckpoint(),
): ProjectDetail {
  const base = makeDetail(overrides);
  return {
    ...base,
    current_phase: { ...base.current_phase, checkpoints: [checkpoint] },
  };
}

describe("viewerMode", () => {
  it("makes whoever can edit an editor, also when they can decide", () => {
    expect(viewerMode(makeDetail())).toBe("editor");
    expect(viewerMode(withOpen({ permissions: editorPermissions }))).toBe(
      "editor",
    );
  });

  it("makes a decider of someone who can decide an open submission without edit rights", () => {
    expect(viewerMode(withOpen({ permissions: readerPermissions }))).toBe(
      "decider",
    );
  });

  it("counts a reviewer of an open self-assessment as a decider", () => {
    const review = openCheckpoint({
      can_decide: false,
      open_attempt: checkpointAttempt({
        review_mode: "decide",
        can_review: true,
      }),
    });
    expect(
      viewerMode(withOpen({ permissions: readerPermissions }, review)),
    ).toBe("decider");
  });

  it("makes everyone else a reader", () => {
    expect(viewerMode(makeDetail({ permissions: readerPermissions }))).toBe(
      "reader",
    );
    expect(
      viewerMode(
        withOpen(
          { permissions: readerPermissions },
          openCheckpoint({ can_decide: false, decide_as: [] }),
        ),
      ),
    ).toBe("reader");
  });

  it("treats an administrator as an editor", () => {
    expect(
      viewerMode(
        withOpen({ permissions: { ...readerPermissions, is_admin: true } }),
      ),
    ).toBe("editor");
    expect(
      viewerMode(makeDetail({ permissions: readerPermissions }), {
        isAdmin: true,
      }),
    ).toBe("editor");
  });

  it("never makes an editor on an archived project", () => {
    const archived = "2026-12-01T10:00:00Z";
    expect(viewerMode(makeDetail({ archived_at: archived }))).toBe("reader");
    expect(
      viewerMode(makeDetail({ archived_at: archived }), { isAdmin: true }),
    ).toBe("reader");
    expect(viewerMode(withOpen({ archived_at: archived }))).toBe("decider");
  });

  it("gives the phase path the same mode as the page", () => {
    const archived = makeDetail({
      archived_at: "2026-12-01T10:00:00Z",
      permissions: { ...readerPermissions, is_admin: true },
    });
    expect(defaultViewer(archived)).toBe(viewerMode(archived));
    const waiting = makeDetail({ permissions: readerPermissions });
    const asDecider = {
      ...waiting,
      next_step: {
        ...waiting.next_step,
        waiting: { caller_role: "decider" },
      },
    } as unknown as ProjectDetail;
    expect(viewerMode(asDecider)).toBe("decider");
    expect(defaultViewer(asDecider)).toBe("decider");
  });
});
