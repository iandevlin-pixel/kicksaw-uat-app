---
name: kicksaw-uat
description: Moved. The kicksaw-uat skill now lives in this repo's Claude plugin at plugins/kicksaw-uat/skills/kicksaw-uat/SKILL.md. Read and follow that file instead.
---

# kicksaw-uat has moved

From release 0.7.0 the skill is a Claude plugin that updates itself. Follow
`plugins/kicksaw-uat/skills/kicksaw-uat/SKILL.md` in this repo:
https://github.com/iandevlin-pixel/kicksaw-uat-app/blob/main/plugins/kicksaw-uat/skills/kicksaw-uat/SKILL.md

To install the plugin so you always have the latest copy:
1. In Claude, open Customize, then Plugins, then **Add marketplace**.
2. Add `iandevlin-pixel/kicksaw-uat-app`.
3. Install **kicksaw-uat**, and turn on **Sync automatically**.

In Claude Code in a terminal, the same steps are:
`claude plugin marketplace add iandevlin-pixel/kicksaw-uat-app`, then
`claude plugin install kicksaw-uat@kicksaw-uat`.

If you saved the skill on its own earlier, remove that copy after installing the plugin, so only one
`kicksaw-uat` skill is loaded.

This folder keeps `install-versions.json` for copies saved before 0.7.0, which read it from here.
