// Zod without its JIT (the redesign's R-1): Zod 4 compiles object parsers with
// `new Function`, after probing for it, and the admin's policy refuses eval
// (ADR 0018), so every boot reported a violation. Zod reads the setting when a
// schema is built: this module is main.tsx's first import, evaluated before the
// SDK builds its contracts.
import { z } from "zod";

z.config({ jitless: true });
