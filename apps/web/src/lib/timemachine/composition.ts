/** Projector set and event registry of the live kernel, used for replays (no browser APIs: usable in tests). */
import { fieldOpsProjectors, fieldOpsRegistry } from "@ghostrelay/fieldops";
import { FLOW_EVENTS, flowProjector } from "@ghostrelay/flowengine";
import { MIND_EVENTS } from "@ghostrelay/mind";
import { TWIN_EVENTS, twinProjector } from "@ghostrelay/twinforge";
import { SESSION_EVENTS, sessionProjector } from "@ghostrelay/timemachine";

/** Replays fold exactly the operational projectors. The session read model is excluded on purpose. */
export const replayProjectors = () => [...fieldOpsProjectors(), twinProjector, flowProjector];

/** Event registry shared by the live kernel and replays (so payloads are validated and upcast identically). */
export const replayRegistry = () =>
  fieldOpsRegistry().register(...TWIN_EVENTS, ...FLOW_EVENTS, ...MIND_EVENTS, ...SESSION_EVENTS);

/** Projectors of the live kernel: replay projectors plus the session read model. */
export const liveProjectors = () => [...replayProjectors(), sessionProjector];
