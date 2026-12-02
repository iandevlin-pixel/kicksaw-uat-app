#!/usr/bin/env bash
# Kicksaw UAT: prerequisite check for this computer. Read only: it installs, logs in and changes nothing.
# Usage: bash check_prereqs.sh [org alias]
# Each line is READY, NEEDED FIRST or OPTIONAL, then what was found, then the command that fixes it.
# Jira access is not checked here: the skill checks it through the Atlassian connector.

alias_name="${1:-}"
needed=0
os="$(uname -s 2>/dev/null)"

line() { printf '%-13s %-16s %s\n' "$1" "$2" "$3"; }
need() { needed=$((needed + 1)); line "NEEDED FIRST" "$1" "$2"; printf '%-13s %-16s fix: %s\n' "" "" "$3"; }

echo "Kicksaw UAT prerequisite check ($(date '+%Y-%m-%d %H:%M'))"
echo

# 1. Where this session runs. A Claude cloud session can't reach Salesforce unless the network allowlist allows it.
if [ "${CLAUDE_CODE_REMOTE:-}" = "true" ]; then
  need "Session" "Claude cloud session: Salesforce is usually blocked here" "run setup from Claude Code on your own computer, or ask a claude.ai org owner to add Salesforce to the network allowlist"
else
  line "READY" "Session" "on this computer"
fi

# 2. Salesforce CLI
if command -v sf >/dev/null 2>&1; then
  line "READY" "Salesforce CLI" "$(sf --version 2>/dev/null | head -1)"
  have_sf=1
else
  have_sf=0
  need "Salesforce CLI" "sf not found" "install it from https://developer.salesforce.com/tools/salesforcecli (or: npm install --global @salesforce/cli), then run this check again"
fi

# 3. git (downloads the app's tagged release)
if command -v git >/dev/null 2>&1; then
  line "READY" "git" "$(git --version)"
else
  if [ "$os" = "Darwin" ]; then fix="xcode-select --install"; else fix="install git with your system's package manager"; fi
  need "git" "git not found" "$fix"
fi

# 4. python3 (install script and sprint list views). Without it the manual install steps in the README still work.
if command -v python3 >/dev/null 2>&1; then
  line "READY" "python3" "$(python3 --version 2>&1)"
else
  if [ "$os" = "Darwin" ]; then fix="xcode-select --install"; else fix="install python3 with your system's package manager"; fi
  line "OPTIONAL" "python3" "not found: install and sprint views fall back to the README's manual steps"
  printf '%-13s %-16s fix: %s\n' "" "" "$fix"
fi

# 5. The UAT org: logged in, and sandbox or production
if [ "$have_sf" = 1 ]; then
  if [ -z "$alias_name" ]; then
    orgs="$(sf org list --json 2>/dev/null | grep -o '"alias": *"[^"]*"' | sed 's/.*"alias": *"\([^"]*\)"/\1/' | sort -u)"
    if [ -n "$orgs" ]; then
      line "READY" "Org logins" "aliases on this computer: $(printf '%s' "$orgs" | paste -sd ',' - | sed 's/,/, /g')"
      line "" "" "run again with the UAT org's alias to check it, for example: bash check_prereqs.sh \"$(printf '%s\n' "$orgs" | head -1)\""
    else
      need "UAT org" "no Salesforce org is logged in" "sf org login web --alias acme-uat --instance-url https://test.salesforce.com   (use your own short alias)"
    fi
  else
    display="$(sf org display --target-org "$alias_name" --json 2>/dev/null)"
    if printf '%s' "$display" | grep -q '"connectedStatus": *"Connected"'; then
      org="$(sf data query --target-org "$alias_name" --query "SELECT Name, IsSandbox FROM Organization" --json 2>/dev/null)"
      if printf '%s' "$org" | grep -q '"IsSandbox": *true'; then
        line "READY" "UAT org" "$alias_name is connected and is a sandbox"
      elif printf '%s' "$org" | grep -q '"IsSandbox": *false'; then
        line "READY" "UAT org" "$alias_name is connected"
        line "" "" "WARNING: $alias_name is a PRODUCTION org. UAT normally runs in a sandbox; any change there needs an explicit yes naming the org"
      else
        need "UAT org" "$alias_name is logged in but the Organization query failed" "check the user can run queries, then run this check again"
      fi
    else
      need "UAT org" "$alias_name is not logged in on this computer" "sf org login web --alias $alias_name --instance-url https://test.salesforce.com"
    fi
  fi
fi

echo
line "NOT CHECKED" "Jira" "the skill checks Jira access through the Atlassian connector"
echo
if [ "$needed" -eq 0 ]; then
  echo "Result: READY (this computer)"
else
  echo "Result: NOT READY ($needed needed first)"
fi
exit 0
