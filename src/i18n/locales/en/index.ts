// English messages. The "frame" file holds shared/chrome/landing strings; each
// feature section has its own file so they can be authored independently
// (and translated in parallel) without merge contention. All namespaces are
// distinct, so a flat spread merges them safely.
import frame from "./frame";
import fleet from "./fleet";
import operations from "./operations";
import networking from "./networking";
import platform from "./platform";
import settings from "./settings";
import orders from "./orders";
import servicePage from "./servicePage";
import names from "./names";

export default {
  ...frame,
  ...fleet,
  ...operations,
  ...networking,
  ...platform,
  ...settings,
  ...orders,
  ...servicePage,
  ...names,
};
