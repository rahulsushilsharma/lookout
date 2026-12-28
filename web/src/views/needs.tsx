// Needs you: agents waiting for an answer, each with one button that opens its terminal.
import { buildNeeds } from "../needs";
import { href } from "../router";
import { now, sessions } from "../store";
import { showTab, termTabs, termUp } from "../term";
import { Ago, Empty } from "../ui";

export function NeedsView() {
  const list = buildNeeds(termTabs.value, sessions.value, now.value);
  return (
    <div class="mx-auto w-full max-w-[760px] px-4 py-6">
      <h1 class="mb-4 text-[18px] font-semibold">Needs you</h1>
      {!list.length ? (
        <Empty title={termUp.value ? "No agent is waiting for you" : "Lookout can't tell if an agent is waiting"}>
          {termUp.value
            ? "This covers agents in Lookout terminals. Lookout can't see questions asked in other terminals."
            : <>It reads questions from the screens of its own terminals, and the terminal service is not connected. Agents you started elsewhere are under <a class="text-accent underline" href="#projects">Projects</a>.</>}
        </Empty>
      ) : (
        <ul class="flex flex-col gap-2">
          {list.map((n) => (
            <li key={n.key} class="panel flex flex-wrap items-center gap-3 px-4 py-3">
              <div class="min-w-0 flex-1">
                <p class="font-medium">{n.title}</p>
                <p class="truncate text-[12px] text-muted"><a class="text-accent hover:underline" href={href({ view: "project", name: n.project })}>{n.project}</a> · waiting since <Ago ms={n.at} suffix />{n.detail && " · " + n.detail}</p>
              </div>
              <button class="btn btn-primary" onClick={() => showTab(n.tabId)}>Answer</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
