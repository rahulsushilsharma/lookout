// OpenCode plugin: copy to ~/.config/opencode/plugins/lookout.ts.
// Adds `lookout brief` to the system prompt and, when a session goes idle with uncommitted work
// and no task in Doing, sends one nudge. Silent in folders without .lookout/.
import type { Plugin } from "@opencode-ai/plugin"

export const Lookout: Plugin = async ({ client, $, directory }) => {
  const run = async (event: string) =>
    (await $`lookout hook ${event} -for text`.cwd(directory).quiet().nothrow().text()).trim()
  const nudged = new Set<string>() // the idle after our own nudge must not nudge again

  return {
    "experimental.chat.system.transform": async (_input, output) => {
      const brief = await run("start")
      if (brief) output.system.push(brief)
    },
    event: async ({ event }) => {
      if (event.type !== "session.idle") return
      const id = event.properties.sessionID
      if (nudged.delete(id)) return
      const reason = (await run("stop")).replaceAll("@<agent>", "@opencode")
      if (!reason) return
      nudged.add(id)
      await client.session.prompt({ path: { id }, body: { parts: [{ type: "text", text: reason }] } })
    },
  }
}
