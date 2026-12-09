# Kicksaw UAT Testing Application

> **Kicksaw UAT App 0.13.3 (UAT App v2), Claude plugin 0.13.3.** Source of truth for installs is the tagged release in
> [iandevlin-pixel/kicksaw-uat-app](https://github.com/iandevlin-pixel/kicksaw-uat-app), based on Kicksaw's original
> repo [Kicksaw-Consulting/internal-uat-application](https://github.com/Kicksaw-Consulting/internal-uat-application)
> (v1 and its install links live there, unchanged). Install with the `kicksaw-uat` skill (see "Install UAT App v2").

## Components 

* UAT Feedback Custom Object 
* Kicksaw UAT Application 
* UAT Reports
* UAT Dashboard 
* Kicksaw_UAT_App permission set
* Create UAT Feedback Item Flow 

# v2 (UAT feedback + AI triage + Jira)

v2 is built for projects that run UAT from scenarios outside Salesforce: testers log UAT Feedback from the utility
bar, an AI triage run checks it against the story's acceptance criteria, and Kicksaw pushes bugs and enhancements to Jira.
Test cases and test runs (v1) are still included and unchanged.

* **UAT Feedback**: tester section (type, severity, tested story, steps / expected / actual, files, captured page and
  record), triage (proposed resolution, repro steps, classification reasoning, last run), Kicksaw decision
  (determination incl. Training, needs Jira ticket, duplicate of, final resolution) and Jira (ticket URL, status, sync).
* **UAT Story**: the project's Jira stories, acceptance criteria and smoke test steps, loaded by the skill. Testers can
  pick one on the feedback form (optional); if they don't, triage suggests one (Story Suggested by Triage) and the
  reviewer confirms or changes it on UAT Review. A bug needs a story before it goes to Jira.
* **Kicksaw_UAT_Setting__mdt.Default**: Jira site, project, Story JQL, labels, Future Phase sprint, status mapping,
  Triage Schedule, Instant Runs. Set these per project.
* **Flows**: Create UAT Feedback Item (form), Before Save (fills the story's Jira URL), Request Triage (5 min after any
  new item), Request Work, Work Request Fire (calls the triage routine when Instant Runs is on), Create Jira Ticket.
* **Skill**: the `kicksaw-uat` Claude plugin (`plugins/kicksaw-uat/skills/kicksaw-uat`) runs the whole UAT process for any project: setup, story sync, triage, Jira, status sync and reporting. Name the project and it finds the rest. See its SKILL.md.
* **UAT Review** (tab, `uatReview` LWC + `UatReviewController`): Kicksaw reviewers go through feedback one item at a time ("3 of 15"), see the tester's report and the triage proposal, and decide: Create Jira ticket (Bug / Enhancement), Resolve without Jira (Training, Not a Bug, Duplicate, Won't Do, with a Final Resolution), or Needs info (back to the tester). No "mark all": every item gets its own decision. Needs the UAT_Kicksaw_Reviewer custom permission (Kicksaw_UAT_App).
  * Everything a Jira ticket needs is on the card: determination, tested story, severity and the proposed resolution (a text box that grows with its text). The record page's Create Jira Ticket action still works but isn't needed for review.
  * The card fills the window; on small screens it falls back to normal page scrolling.
  * Moving: only the on-screen buttons move between items or save (**Previous Item**, **Skip for Now**, **Save**, and the queue boxes). From 0.13.2 there are no keyboard or mouse-wheel shortcuts: scrolling just scrolls. Buttons still work from the keyboard (Tab to one, then Space or Enter).
* **Dashboard**: UAT Feedback Dashboard (KicksawUAT folder), shown on the app home page: waiting for triage, needs Kicksaw decision, in Jira, ready for retest, open items by status / severity / story, determinations and Jira sync.
* **App navigation**: Home, UAT Review, UAT Feedback, UAT Stories, Dashboards, Reports. Test cases and test runs (v1) are still in the package but off the navigation and utility bar; add their tabs back for projects that use them.

Deploy: `sf project deploy start -d force-app -o <alias>` (API 62). Assign Kicksaw_UAT_App (Kicksaw reviewers),
Kicksaw_UAT_App_End_User (testers) and Kicksaw_UAT_App_Integration (the integration user for routine runs); the skill's
setup asks which users are which and assigns them. Put the **New UAT Feedback** utility item (flow
`Create_UAT_Feedback_Item`) on the utility bar of every app the testers test in, so they can report from where they are.
The form has Type, Severity, Jira Story (optional), Expected / Actual, Steps, files, and captures the current page and record.

**AI-agnostic:** nothing users see names an AI product. Some API names still contain `Claude` (renaming them needs a
data migration): fields `Claude_Proposed_Resolution__c`, `Claude_Classification_Reasoning__c`, `Claude_Repro_Steps__c`,
`Has_Claude_Proposal__c`, `Story_Suggested_by_Claude__c`; list view and report `UAT_Waiting_for_Claude`; named and
external credential `Claude_UAT_Triage` (principal `Claude_Principal`); external service `ClaudeUATTriage`; flow element
`Set_Has_Claude_Proposal`. The triage skill works from Claude Code or Codex (`AGENTS.md` / `CLAUDE.md` point to it).

**Version 0.13.3 (Dec 2026):** The New UAT Feedback form labels the story field Jira Story, matching the item page.

**Version 0.13.2 (Dec 2026):** UAT Review has no mouse-wheel or keyboard shortcuts: scrolling over the banner, queue or item header no longer flips items. Only the on-screen buttons move between items or save.

**Version 0.13.1 (Dec 2026):** Testers close their own retests: the Ready for Retest email asks them to retest, then Edit and set Status to Resolved (works) or New (still wrong). Testers can change Status only that way; the Final Resolution is filled in for them, and a failed retest on an item with a Jira ticket reopens the ticket. No email for a tester's own change.

**Version 0.13.0 (Dec 2026):** UAT Review and UAT Feedback page clean-up. UAT Review: the decision sits inside the item's panel in three steps: 1. Set UAT Fields (the status on a clickable path with triage's pick marked Suggested, Type and Severity dropdowns, Needs Jira Ticket, and Kicksaw Recommendation or the original item where they apply), 2. Notes (new Kicksaw Notes field, emailed to the tester, plus the Final Resolution when closing), 3. Save. Previous Item and Skip for Now move to the banner; tabs, counts, keyboard shortcuts and the Status Now line are gone; Repro Steps and Actual Behavior sit with the tester's report. Only Needs Jira Ticket asks for a Jira ticket; the status no longer does, and the push no longer sets the status. Type is copied into Kicksaw Determination on save. Tester emails go out at Needs More Info, Ready for Retest and Resolved, with Kicksaw Notes. UAT Feedback page: Tester, Kicksaw and System Information sections; Tested Story is labeled Jira Story; the Jira section is gone (the Jira Ticket link stays in Kicksaw); Record Link is blank when no record was captured; Duplicate Of shows only for duplicates; only Edit and Delete buttons (Retest Result and Create Jira Ticket removed); the Related tab is now Files, with Files only. Testers can no longer delete items. New items are numbered UAT-xxxx (existing UATI- items keep their names). Classification Reasoning, Story Suggested by Triage, Rough Size, Captured Record, Needed for Go Live?, Priority Ranking, Retest Of and TaskRay Ticket are off every page and out of the code; the fields and values stay until a later release deletes them. Triage text is shorter. Upgrade: no setup change.

**Version 0.12.0 (Dec 2026):** UAT Review redesign, from the UAT Review Redesign mockup: a queue bar with one numbered box per item and the next three items; a record-style strip (Type, Severity, Tested Story with the Suggested by Triage tag, Submitted By, Submitted); the status path from the record page with a Status Now line; the tester's report and the triage side by side, each sized to its own content; and a three-step Decide This Item panel. Step 1 groups the decisions (Send to Jira, Close Without Jira, Ask the Tester, Ask the Client) with triage's pick marked Suggested and Severity beside them; step 2 is the Final Resolution, the question for the tester, or Kicksaw Recommendation and Rough Size for the client; step 3 says what saving will do and saves everything at once, then opens the next item. No drafts: the Next button is gone; Previous Item and Skip for Now move without saving. Tab counts on To Review and Needs Info, and session counters (Sent to Jira, Closed Without Jira, Sent Back to Tester, Sent to Client, Still to Review). New Apex: UatReviewController.getCounts and askClient. Upgrade: no setup change.

**Version 0.11.0 (Dec 2026):** Two new statuses: Needs More Info (Kicksaw asked the tester a question; the tester's edit returns the item to New) and Waiting on Client Decision (Kicksaw sent its recommendation to the client's decision owner). The path is New, Needs More Info, In Progress, Waiting on Client Decision, Ready for Retest, Resolved. UAT Review's Needs info action now sets the status and leaves Kicksaw Determination free. New picklists Kicksaw Recommendation (Do Now, Later Phase, Not Recommended) and Rough Size (Small, Medium, Large), and a UAT - Waiting on Client list view. Tester notices: sent when Kicksaw moves an item to Needs More Info, Ready for Retest or Resolved for any reason (before: only Not a Bug, Duplicate, Won't Do); the email now includes the Final Resolution text. Retest Result screens no longer open with a thank-you. The skill's status sync leaves the two new statuses alone, and its voice rules ban agreement, praise and thanks openers. Upgrade: items still on the older Needs Info determination keep working and still show on the Needs info tab; after installing, check field access on profiles for the two new fields and choose the Tester Notification Channel (App, Email or Both).

**Version 0.10.0 (Dec 2026):** Slack alert fields: the alert now also sends summary (the tester's Description, first 150 characters), sprint, type, severity, a severity circle (severity_dot) and each field on its own, so a Workflow Builder message can show bold labels with normal-text values; the 0.9.0 keys are still sent, so existing workflows keep working until their layout is updated. Type gains Duplicate. The kicksaw-uat skill writes triage text in the Kicksaw consultant's voice (we/you, plain words, no API names or machine phrases). Upgrade: no setup change; update the Slack workflow's variables and message to use the new fields.

**Version 0.9.0 (Dec 2026):** Statuses: Resolved is now the only closed status and the last step of the path (New, In Progress, Ready for Retest, Resolved). Not a Bug, Duplicate and Won't Do are switched off as statuses; why an item closed is in Kicksaw Determination, which gains Duplicate and Won't Do. UAT Review's Resolve without Jira sets Status Resolved and the decision as the determination. Testers are notified as before: at Ready for Retest and when an item is resolved as Not a Bug, Duplicate or Won't Do. The Closed and Blockers list views and the open-item reports now use Resolved alone. Upgrade: move any items with Status Not a Bug, Duplicate or Won't Do to Resolved first (no notice under the old flow), then set their determination.

**Version 0.8.0 (Dec 2026):** a new **Sprint** text field (like Sprint on UAT Story) so testers and reviewers can record which UAT sprint an item came from. It sits in the Tester section of the feedback page above Tested Story and is a column in every UAT Feedback list view. Testers and Kicksaw reviewers can edit it; the integration user can read it. Not on the New UAT Feedback form yet. Upgrade: no setup change.

**Version 0.6.1 (Nov 2026):** tester access. **Kicksaw UAT App - End User** now grants **Run Flows** (without it the New UAT Feedback utility item is hidden from testers whose profile doesn't have Run Flows) and shows the **UAT Stories** tab, so testers can open a story and read its acceptance criteria and test steps. The Admin set grants Run Flows too. The skill's readiness check now also checks the computer it runs on (Salesforce CLI, git, python3, cloud or local session) and tester access. Upgrade: no setup change; a project that added its own Run Flows permission set or patched the tab can drop that after upgrading.
**Version 0.6.0 (Nov 2026):** fixes from the first install in another client's org. (1) The app's tests no longer create an Account or test users where they don't need to, so a client's validation rules or required fields can't fail the install; the two review test users that are still needed fill any custom User field the org requires. (2) `scripts/install.sh` installs or upgrades in one command. (3) New settings **Bug Ticket Type** (Sub-task, Task or Bug) and **Acceptance Criteria Source**, so a later or scheduled run knows what the project chose. (4) The `Default` settings record no longer ships a sample Status Mapping. (5) Skill: cloud sessions need Salesforce on the network allowlist; the description has no angle brackets, so it can be saved to a claude.ai account. Upgrade: no setup change; fill the two new settings at the next run.
**Version 0.5.4 (Nov 2026):** the Slack alert's details box says **Severity** instead of Priority (it still shows the Priority field, and the color bar still follows it). No setup change.
**Version 0.5.3 (Nov 2026):** the values in the Slack alert's details box line up: the labels (Type, Priority, Jira Story, Submitted By) are padded to one width. No setup change.
**Version 0.5.2 (Nov 2026):** the Slack alert stands out more: a color bar for the priority (red Blocker/High, orange Medium, green Low), "New UAT feedback <number>" linked to the record, and type, priority, Jira story and submitter one per line in a code block. The webhook now sends `bar`, `name`, `details` and `link` as well as `text`; a Workflow Builder workflow lays them out (setup step 5 in the skill). A workflow that only uses `text` keeps working.
**Version 0.5.1 (Nov 2026):** the Slack message is plain text with the record link on its own line, so a Slack Workflow Builder webhook works (no Slack admin needed to set it up).
**Version 0.5.0 (Nov 2026):** optional Slack alert for each new UAT Feedback item: item number (linked), type, severity, story key and submitter, never the tester's text. Turn it on per project with **Slack Alerts Enabled** on the Kicksaw UAT Setting; the channel is the incoming webhook in the named credential `Kicksaw_UAT_Slack`, deployed once from `slack-alerts/` at setup. Runs in the background (Apex trigger `UatFeedbackSlackAlert`, class `UatSlackAlert`), so Slack problems never block saving an item.
**Version 0.4.4 (Nov 2026):** renamed Jira sprints. `scripts/sprint_list_views.py --deploy --prune` creates views for the new names and removes the views for old or closed sprints (only after a person's yes); the script also runs from any folder now. The story sync uses a story's open sprint when it has been carried over. No org metadata changes.
**Version 0.4.3 (Nov 2026):** the setting that picks how testers are notified is relabeled **Tester Notification Channel** (was "New Test Run Notification Settings"), with help text, because v2 also uses it for feedback item notifications. API name unchanged: `New_Test_Run_Notification_Settings__c`.
**Version 0.4.2 (Nov 2026):** fix: a sprint name with a comma made its list view blank (a comma in a list view filter means OR). `scripts/sprint_list_views.py` now quotes such names, has `--rewrite` to repair existing views, and checks every view's count after a deploy.
**Version 0.4.1 (Nov 2026):** UAT Story list views per Jira sprint. After the story sync the skill checks the project's sprints in Jira and, if it has any, adds one UAT Story list view per sprint, named after the sprint (`scripts/sprint_list_views.py`, views `UAT_Sprint_*`). The views are created in the project's org, not shipped in the app, because sprint names differ per project. A project without sprints gets none.
**Version 0.4.0 (Nov 2026):** easier for other projects. Testers record a retest themselves with **Retest Result** on the item (flow `UAT_Retest_Result`): *It works now* closes it as Resolved; *It is still wrong* reopens the same item (In Progress, Jira Sync Status = Reopen Requested, the note goes to Retest Notes) and the next skill run reopens the Jira ticket. New fields `Retest_Notes__c`, `Retest_Failed_At__c`. Skill: readiness check (`/kicksaw-uat <project> check`), acceptance criteria read from the Jira Acceptance Criteria field, Status Mapping built from the project's own Jira statuses, fallbacks (no future-phase sprint, no Sub-task type, unmapped statuses), Needs Info recheck.
**Version 0.3.2 (Nov 2026):** tester notifications: email by address and skipped when there is none (no flow error emails); setup sets the channel (App).
**Version 0.3.1 (Nov 2026):** two flow fixes found installing over v1 (Test Run - After Save, UAT Feedback - Notify Tester).
**Version 0.3 (Nov 2026):** UAT Review fills the window, auto-growing text boxes, Back / Skip / Next (saves) with
← / S / →, mouse-wheel flipping, severity on the card; skill setup asks who tests and who reviews; AGENTS.md for Codex.

**Future ideas (not built):** group duplicate feedback from several testers under one Jira ticket.
Settings ship with general defaults only (Jira site `kicksaw.atlassian.net`, label `UAT`, sub-task prefix `UAT -`, bug ticket type Sub-task, schedule Manual, notification App). Everything that belongs to one project ships blank: the `kicksaw-uat` skill fills `Kicksaw_UAT_Setting.Default` for each project (Jira project, Story JQL, Future Phase sprint, Status Mapping, Acceptance Criteria Source).

# Install UAT App v2

**Easiest:** run the skill and say install: `/kicksaw-uat <project>` → "install the UAT app in <org alias>". It checks
whether the org is a sandbox or production, whether the app is already there (and which version), then deploys the
latest tagged release from this repo, stamps the version in the org, and walks through settings and asks which users
are testers and reviewers. Production always needs an explicit yes first. It deploys only at setup and when a newer
release exists, never on routine runs.

**With the install script** (the same steps the skill runs). Download the latest release, then run the script with
your org's alias. The tag is `latest.tag` in `plugins/kicksaw-uat/skills/kicksaw-uat/install-versions.json`; `my-uat-sandbox` stands for
your alias. Both commands can be pasted as they are once the alias is changed:
```bash
git clone --depth 1 --branch v0.13.3 https://github.com/iandevlin-pixel/kicksaw-uat-app.git && cd kicksaw-uat-app
```
```bash
bash scripts/install.sh my-uat-sandbox
```
The script checks the org (it stops on production unless you add `--allow-production`), reads the installed version,
validates with the app's own tests, deploys the validated job, deploys the settings records only on a first install,
and stamps the version. `--validate-only` stops after the validation. It needs the Salesforce CLI and `python3`.

**By hand** (what the script does). Replace `my-uat-sandbox` with your alias, and `0AfVALIDATEDJOBID` with the job id
the first command prints:
```bash
sf project deploy validate -o my-uat-sandbox --manifest manifest/uat-app.xml --test-level RunSpecifiedTests --tests UatReviewControllerTest --tests TestManagementControllerTest --tests NavigationServiceControllerTest --tests multiselectToCollection_Test --tests UatSlackAlertTest --wait 30
```
```bash
sf project deploy quick -o my-uat-sandbox --job-id 0AfVALIDATEDJOBID --wait 30
```
First install only (the org has no Kicksaw UAT Setting records yet):
```bash
sf project deploy start -o my-uat-sandbox --manifest manifest/first-install.xml
```
Then set `Installed_Version__c` on Kicksaw UAT Setting `Default` to the version and tag, for example `0.13.3 (v0.13.3)`.

- `manifest/uat-app.xml` leaves out profiles and the settings records, so a redeploy never overwrites a project's
  settings or the client's profiles. Access comes from the app's permission sets.
- `release/<tag>/destructiveChanges.xml` lists what a release removes (empty for v0.3.0). See `release/README.md`.
- An unlocked package (one-click install links for sandbox and production) is optional for later; its IDs would go in
  `install-versions.json` under `package`.

# Share this skill with the Kicksaw team

The `kicksaw-uat` skill is for any Kicksaw project; nothing client-specific is in it (each project's values live in
that org's Kicksaw UAT Setting). This repo is also a Claude plugin marketplace, so the skill updates itself:
- **Claude (recommended):** Customize > Plugins > Add marketplace `iandevlin-pixel/kicksaw-uat-app`, install
  **kicksaw-uat**, and turn on Sync automatically. In a terminal: `claude plugin marketplace add
  iandevlin-pixel/kicksaw-uat-app`, then `claude plugin install kicksaw-uat@kicksaw-uat`. Then `/kicksaw-uat <project>`.
  The plugin has no hooks and no MCP servers. Remove any copy of the skill you saved on its own.
- **Copy by hand:** the folder `plugins/kicksaw-uat/skills/kicksaw-uat/` is self-contained (`SKILL.md`, `install-versions.json`,
  `scripts/check_prereqs.sh`, `persona-template.md`); copy it into `~/.claude/skills/`. It won't update itself.
- **Codex** (or another agent that reads `AGENTS.md`): open this repo; `AGENTS.md` points to the skill.
- **Whole company:** an org admin can add the folder as an organization skill in claude.ai so every consultant has it.

# Scratch Org/Development 

## Setup 
* Install [VSCode](https://code.visualstudio.com/) and the  [Salesforce CLI](https://developer.salesforce.com/docs/atlas.en-us.208.0.sfdx_setup.meta/sfdx_setup/sfdx_setup_install_cli.htm) if you haven't already done so

 * Git Clone this repo

 * Spin up new scratch org and deploy metadata by running the following in terminal: 

    ```sh scripts/Initial_Deploy.sh```

Wait for the prompt and then enter the alias of the scratch org you want to create and press ```Enter```

The Kicksaw_UAT_Permission set should automatically be assigned to the scratch org user. 

# v1 install (legacy, Kicksaw-Consulting repo)
v2 installs with the `kicksaw-uat` skill from this repo (see "Install UAT App v2"); the button below deploys the old v1
from Kicksaw's original repo. Use the following instructions for v1 in client orgs for UAT testing. 
 ### Instructions 
 * Click the install button below below. 
 * Assign the Kicksaw_UAT_App permission set to the users who should have access to objects/application
 * Add the Create UAT Feedback Item flow as a utility item in the customers primary App
 


<a href="https://githubsfdeploy-sandbox.herokuapp.com/app/githubdeploy/Kicksaw-Consulting/internal-uat-application">
  Deploy to Sandbox
</a>


