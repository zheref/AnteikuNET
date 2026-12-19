// `pnpm intranet <command>`: see cli.mts for the commands.
import { main } from "./cli.mts"

process.exitCode = await main(process.argv.slice(2), { runtimeSource: import.meta.dirname })
