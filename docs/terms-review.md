# Terms review: Anthropic and Google Antigravity

Checked 2026-12-08. Not legal advice. Re-check when either company updates its terms.

## Summary

Nothing in either company's terms prohibits lookout as it works by default: it reads the agents' own local log files, calls no service, never touches credentials, and terminal tabs delegate to the user's local `termd` daemon to launch the unmodified `claude` and `agy` binaries.

The one plausible risk is Google's reverse-engineering clause, and it applies only to the opt-in `-agy-sqlite` mode, which decodes undocumented protobuf fields in Antigravity's internal databases. It stays off by default.

## Sources

All pages loaded.

| Source | URL | Version |
|---|---|---|
| Anthropic Consumer Terms | https://www.anthropic.com/legal/consumer-terms | effective 2025-10-08 |
| Anthropic Commercial Terms | https://www.anthropic.com/legal/commercial-terms | effective 2025-06-17 |
| Anthropic Usage Policy | https://www.anthropic.com/legal/aup | effective 2026-11-12 |
| Claude Code legal and compliance | https://code.claude.com/docs/en/legal-and-compliance | |
| Google Antigravity Additional Terms | https://antigravity.google/terms | governing document |
| Google Terms of Service | https://policies.google.com/terms | effective 2026-07-30 (India version) |
| Gemini API Additional Terms | https://aistudio.google.com/docs/terms | effective 2026-03-23 (API only) |
| Google Generative AI Prohibited Use Policy | https://policies.google.com/terms/generative-ai/use-policy | modified 2024-12-17 |

The Claude Code docs say Pro, Max and Ultra users are under the Consumer Terms; Team, Enterprise and API users are under the Commercial Terms.

The Antigravity agreement (§1–2) is the Google Terms of Service, the Antigravity Additional Terms and the Google Privacy Policy together. Antigravity §8 sends use of third-party models (such as Anthropic's) to that provider's terms.

Not fetched: Anthropic Trademark Guidelines, Google Brand Permissions, Google Privacy Policy.

## Anthropic

| Topic | Clause | Applies to lookout? |
|---|---|---|
| Reverse engineering | Consumer §3 item 3: no attempt "to decompile, reverse engineer, disassemble, or otherwise reduce our Services to human-readable form". Commercial D.4(b): no attempt to "reverse engineer or duplicate the Services". | No. Lookout reads log files Claude Code writes; it does not decompile the binary. |
| Automated access | Consumer §3 item 7: no access "through automated or non-human means, whether through a bot, script, or otherwise", except with an API key or explicit permission. Consumer §3 item 4: no crawling or scraping beyond what the terms permit. | Only loosely. The user runs the unmodified `claude` binary, hooks are a documented Claude Code feature, and lookout makes no calls to Anthropic. |
| Credentials | Consumer §2: no sharing login information, API keys or credentials. Claude Code docs, "Authentication and credential use": developers "may not collect, store, or intermediate Claude.ai credentials or session tokens", and no routing requests through Free, Pro, Max or Ultra plan credentials on behalf of users. The same section allows an end user to sign in "to the unmodified Claude Code binary with their own Claude subscription". | No. Lookout never reads, stores or forwards tokens. Terminal tabs ask the user's local `termd` daemon to launch the unmodified binary. |
| Competing products | Consumer §3 item 2: no building "products or services that compete with our Services". Commercial D.4(a): no use "to build a competing product or service". | No. A local dashboard is not a competing AI service. |
| Outputs | Consumer §4 and Commercial B: the user owns their outputs. | The logs hold the user's own inputs and outputs. |
| Branding | Consumer §12: no use of Anthropic's name, logos or trademarks in a way "that implies our affiliation, endorsement, or sponsorship". Claude Code docs: saying "in plain text" that a product works with Claude Code is allowed; using the Claude Code or Anthropic names or logos "as part of your own product, feature, or company name" is not. Other uses need written permission under the Trademark Guidelines. | Applies. The README names Claude Code in plain text with a non-affiliation note, which fits. |
| Local logs, hooks, integrations | Consumer §7: third-party integrations are used at the user's own risk. Commercial A.2: third-party features are not Services. Usage Policy: no accessing private information without permission. | No clause restricts reading local session logs or using hooks. Reading your own files is not unauthorized access. |

## Google Antigravity

| Topic | Clause | Default transcript mode | `-agy-sqlite` mode |
|---|---|---|---|
| Reverse engineering | Google ToS, "Don't abuse our services": no "reverse engineering our services or underlying technology", and no attempt "to extract trade secrets or other proprietary information, except as allowed by applicable law". The Gemini API terms add no attempt to "reverse engineer, extract or replicate any component of the Services", but cover the API only. Antigravity terms: no explicit clause. | Unlikely. Lookout reads plain JSONL logs the user owns. | **Most plausible risk.** Decoding undocumented protobuf fields in internal databases reads an internal data format. The terms do not say whether this covers the user's own data. |
| Automated access | Google ToS: no "using automated means to access content from any of our services in violation of the machine-readable instructions". Antigravity §6 permits running the CLI in headless mode. | No | No |
| Credentials | Antigravity §6(a): no "using entitlements or credentials (such as OAuth tokens)" "directly within third-party software, tools, or services outside the official Antigravity runtime". Penalty can include "suspension of your Antigravity access". | No | No. The databases checked contain only these tables: `trajectory_meta`, `steps`, `gen_metadata`, `executor_metadata`, `parent_references`, `trajectory_metadata_blob`, `battle_mode_infos`. None hold tokens. |
| Modifying the runtime | Antigravity §6(b): no "modifying or bypassing the Antigravity runtime". Permitted: "running the unmodified Antigravity harness through its supported interfaces". | No | No. Lookout opens the databases with `mode=ro`, so it never writes; a short `busy_timeout` keeps it from holding locks. |
| Competing products | Gemini API terms only: no developing "models that compete with the Services". | No | No |
| Branding | Google ToS, "Google content": do not "remove, obscure, or alter any of our branding, logos, or legal notices". Use of logos goes through Google Brand Permissions. Antigravity terms say nothing about naming the product. | Plain-text naming with a non-affiliation note is fine. | Same |
| Local data | Antigravity §3 and §5 cover server-side interaction data. Nothing addresses files on the user's own disk. | No restriction | No restriction |

## Rules for lookout

1. Keep the Antigravity transcript as the default source. Keep `-agy-sqlite` off by default.
2. Describe `-agy-sqlite` in the README as reading undocumented internal data, at the user's own risk.
3. Never read, store or forward OAuth tokens, API keys or session credentials. Both companies forbid this, and Google can suspend access for it.
4. Open other apps' data read-only and never modify or wrap either agent.
5. Name Claude Code and Antigravity in plain text only. Never use either company's name or logo in lookout's name, icon or branding. Keep the non-affiliation note.
6. Keep the dashboard bound to localhost with `Host`/`Origin` validation. The logs hold prompts and code.
