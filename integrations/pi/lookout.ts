// pi extension: copy to ~/.pi/agent/extensions/lookout.ts (global, so it loads in every project).
// Adds `lookout brief` to the first turn of a session and, when the agent settles with
// uncommitted work and no task in Doing, sends one nudge. Silent in folders without .lookout/.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"

export default function (pi: ExtensionAPI) {
  const run = async (event: string) =>
    (await pi.exec("lookout", ["hook", event, "-for", "text"], { cwd: process.cwd(), timeout: 10000 })).stdout.trim()
  let briefed = false
  let nudged = false // the settle after our own nudge must not nudge again

  pi.on("session_start", async () => { briefed = false; nudged = false })

  pi.on("before_agent_start", async () => {
    if (briefed) return
    briefed = true
    const brief = await run("start")
    if (brief) return { message: { customType: "lookout-brief", content: brief, display: false } }
  })

  pi.on("agent_settled", async (event) => {
    if (event.aborted) return
    if (nudged) { nudged = false; return }
    const reason = (await run("stop")).replaceAll("@<agent>", "@pi")
    if (!reason) return
    nudged = true
    pi.sendUserMessage(reason)
  })
}
