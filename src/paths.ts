/** Where ACH keeps its own files. */
import { dirname, join } from "node:path";
import { defaultConfigPath } from "./config/index.ts";

/** Next to the configuration file. */
export const GAMES = join(dirname(defaultConfigPath()), "games");

/** Next to the configuration file too. */
export const CREDENTIALS = join(dirname(defaultConfigPath()), "auth.json");
