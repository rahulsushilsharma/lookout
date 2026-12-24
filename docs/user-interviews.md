# User interviews: is checking agent work a real problem?

Goal: learn whether developers struggle to check what coding agents did, before building for it. Do not pitch Lookout until the last question.

## Who to talk to

Ten developers who used a coding agent in the last week, 25 minutes each:

- At least three different agents across the group (for example Claude Code, Codex, Copilot, Cursor).
- About six who mostly run one agent, and about four who run several at once.
- At least two who review code that a colleague's agent wrote.
- At most three friends or coworkers, because they tend to be kind.

## Before you start

- Ask for permission to take notes. Record only if they agree.
- Ask them not to share private code or prompts. If they show their screen, don't save it.
- Write down what they did, not what they think they would do.

## Questions

1. Which coding agents did you use this week, and for what?
2. Walk me through the last task you gave one. What happened from your request to the final code?
3. How did you decide that the result was good enough to keep?
4. What did you look at, and in which tools? About how long did it take?
5. Tell me about the last time an agent said it was done and it wasn't. How did you find out, and what did it cost you?
6. When did you last keep a change without checking it fully? Why?
7. Have you had two agents working at the same time? What was hard about it?
8. What happens when you continue work the next day, or switch to another agent?
9. What have you tried to make any of this easier? Are you still using it? Why or why not?
10. What is the most annoying part of working with agents that we haven't talked about?

Follow-ups that work anywhere: "When did that last happen?", "What did you do next?", "Can you give me an example?"

Only at the end, describe Lookout in one sentence: "It shows what an agent really changed and whether it was tested, on your own machine." Then ask:

11. What would you use today instead of that?
12. Would you try it on a real project this week? If yes, agree on a day.

## Notes for each person

Copy this block for each interview. Use a number, not a name. Keep filled-in notes out of this repository, because it may become public.

```
Person:            P1
Agents used:
One or several:
Problem they raised first, before question 5:
Last failed "done" (when, how found, cost):
How they check today, and how long it takes:
Tools tried and dropped:
Most annoying part, in their words:
Will try it, and on which day:
Checking is a real, frequent problem: yes / no
```

Mark "yes" only if they describe a specific case from the last month **and** already spend time or effort on it. Saying "that sounds useful" is not a yes.

## Deciding

- **6 or more of 10 are "yes":** build the core as planned.
- **4 or 5:** interview five more people from the group that said yes most often.
- **3 or fewer:** stop. Change the plan to match the problem people raised most often on their own.

If one other problem comes up first for five or more people, treat it as the stronger lead, even if checking also passes.
