# Releases

Each release is a git tag `vX.Y.Z` and a folder `release/vX.Y.Z/`.

- `destructiveChanges.xml`: components this release deletes from orgs upgrading from an older version (often empty).
  The kicksaw-uat skill deploys it, after the main deploy, only when the org's stamped version is older.
- To cut a release: bump `version` in `plugins/kicksaw-uat/skills/kicksaw-uat/install-versions.json` (and copy that file to
  `skills/kicksaw-uat/install-versions.json`, which copies of the skill saved before 0.7.0 still read) and `sfdx-project.json`, add
  `release/vX.Y.Z/`, update `manifest/uat-app.xml` if components were added (`sf project generate manifest
  --source-dir force-app`, then remove `CustomMetadata`), update the version in the README header and its clone
  command, commit, tag `vX.Y.Z`, push the tag and create a GitHub release.
- Every release, including a skill-only one: bump `version` in `plugins/kicksaw-uat/.claude-plugin/plugin.json` and in
  `.claude-plugin/marketplace.json`. Installed plugins update only when that version changes. A skill-only release
  bumps the plugin version but not `latest.version`, so orgs are not offered an upgrade that changes nothing.
