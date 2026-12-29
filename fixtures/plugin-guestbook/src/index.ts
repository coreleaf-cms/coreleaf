// The module a zip carries: the edition is fixed when it is built (build.ts),
// so each zip's code matches its own plugin.json.
import { type Edition, guestbook } from "./plugin.ts";

declare const __GUESTBOOK_EDITION__: Edition;

export default guestbook(__GUESTBOOK_EDITION__);
