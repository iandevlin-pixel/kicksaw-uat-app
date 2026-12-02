#!/bin/bash
# Installs or upgrades the Kicksaw UAT App in one org, from this release folder.
#
#   bash scripts/install.sh my-sandbox-alias
#
# What it does, in order:
#   1. Checks the org: stops on a production org unless --allow-production is given.
#   2. Reads the version the org has now; stops if it already has this release (--force to redo).
#   3. Validates the app manifest, running only the app's own tests. Nothing changes if this fails.
#   4. Quick-deploys the validated job.
#   5. First install only: deploys the settings records the org does not have yet.
#   6. Stamps the version on Kicksaw UAT Setting "Default", leaving its other values alone.
#
# Options:
#   --allow-production   needed for a production org; only after the client's explicit yes
#   --force              deploy even when the org already has this version
#   --validate-only      stop after step 3
#
# Needs: the Salesforce CLI (sf) logged in to the org, and python3.

set -euo pipefail

ALIAS=""
ALLOW_PROD=0
FORCE=0
VALIDATE_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --allow-production) ALLOW_PROD=1 ;;
    --force) FORCE=1 ;;
    --validate-only) VALIDATE_ONLY=1 ;;
    -h|--help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
    *) ALIAS="$arg" ;;
  esac
done
if [ -z "$ALIAS" ]; then
  echo "Usage: bash scripts/install.sh ORG_ALIAS [--validate-only] [--force] [--allow-production]" >&2
  exit 2
fi

cd "$(dirname "$0")/.."
command -v sf >/dev/null || { echo "The Salesforce CLI (sf) is not installed." >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 is not installed." >&2; exit 1; }

VERSIONS=plugins/kicksaw-uat/skills/kicksaw-uat/install-versions.json
[ -f "$VERSIONS" ] || VERSIONS=skills/kicksaw-uat/install-versions.json   # releases before 0.7.0
TMP=install-tmp
rm -rf "$TMP"; mkdir -p "$TMP"
trap 'rm -rf "$TMP"' EXIT

# json FILE EXPRESSION: prints a value from a JSON file; d is the parsed file.
json() { python3 -c "import json,sys; d=json.load(open(sys.argv[1])); v=$2; print('' if v is None else v)" "$1"; }

VERSION=$(json "$VERSIONS" "d['latest']['version']")
TAG=$(json "$VERSIONS" "d['latest']['tag']")
TESTS=$(json "$VERSIONS" "' '.join('--tests ' + t for t in d['source']['testClasses'])")
STAMP="$VERSION ($TAG)"

echo "== 1. Org check"
sf data query -o "$ALIAS" -q "SELECT Id, Name, IsSandbox FROM Organization" --json > "$TMP/org.json" \
  || { echo "Cannot reach org '$ALIAS'. Log in first: sf org login web --alias $ALIAS" >&2; exit 1; }
ORG_NAME=$(json "$TMP/org.json" "d['result']['records'][0]['Name']")
IS_SANDBOX=$(json "$TMP/org.json" "d['result']['records'][0]['IsSandbox']")
echo "   $ALIAS = $ORG_NAME (sandbox: $IS_SANDBOX)"
if [ "$IS_SANDBOX" != "True" ] && [ "$ALLOW_PROD" != "1" ]; then
  echo "   This is a PRODUCTION org. Stopping. Rerun with --allow-production only after an explicit yes." >&2
  exit 1
fi

echo "== 2. Installed version"
EXISTING=""
INSTALLED=""
if sf data query -o "$ALIAS" -q "SELECT DeveloperName FROM Kicksaw_UAT_Setting__mdt" --json > "$TMP/recs.json" 2>/dev/null; then
  EXISTING=$(json "$TMP/recs.json" "' '.join(r['DeveloperName'] for r in d['result']['records'])")
  if sf data query -o "$ALIAS" -q "SELECT Installed_Version__c FROM Kicksaw_UAT_Setting__mdt WHERE DeveloperName = 'Default'" --json > "$TMP/ver.json" 2>/dev/null; then
    INSTALLED=$(json "$TMP/ver.json" "(d['result']['records'] or [{}])[0].get('Installed_Version__c')")
  fi
fi
echo "   Org has: ${INSTALLED:-no version stamp}   This release: $STAMP"
if [ "$INSTALLED" = "$STAMP" ] && [ "$FORCE" != "1" ] && [ "$VALIDATE_ONLY" != "1" ]; then
  echo "   Already on this release. Nothing to do (use --force to deploy again)."
  exit 0
fi

echo "== 3. Validate (runs only the app's tests; changes nothing)"
set +e
# shellcheck disable=SC2086
sf project deploy validate -o "$ALIAS" --manifest manifest/uat-app.xml --test-level RunSpecifiedTests $TESTS --wait 30 --json > "$TMP/validate.json"
set -e
JOB_ID=$(python3 - "$TMP/validate.json" <<'PY'
import json, sys
try:
    d = json.load(open(sys.argv[1]))
except Exception:
    print("   Validation gave no readable result.", file=sys.stderr); sys.exit(1)
r = d.get("result") or d.get("data", {}).get("result") or {}
if d.get("status") == 0 and r.get("status") == "Succeeded":
    print(r["id"]); sys.exit(0)
print("   Validation FAILED. Nothing was changed.", file=sys.stderr)
if d.get("message"):
    print("   " + d["message"], file=sys.stderr)
det = r.get("details") or {}
def as_list(x):
    return x if isinstance(x, list) else ([x] if x else [])
for f in as_list(det.get("componentFailures")):
    print("   Component: %s %s: %s" % (f.get("componentType"), f.get("fullName"), f.get("problem")), file=sys.stderr)
tests = det.get("runTestResult") or {}
for f in as_list(tests.get("failures")):
    print("   Test: %s.%s: %s" % (f.get("name"), f.get("methodName"), f.get("message")), file=sys.stderr)
for w in as_list(tests.get("codeCoverageWarnings")):
    print("   Coverage: %s: %s" % (w.get("name"), w.get("message")), file=sys.stderr)
sys.exit(1)
PY
)
echo "   Validated. Job id: $JOB_ID"
if [ "$VALIDATE_ONLY" = "1" ]; then
  echo "   --validate-only: stopping here."
  exit 0
fi

echo "== 4. Deploy the validated job"
sf project deploy quick -o "$ALIAS" --job-id "$JOB_ID" --wait 30

echo "== 5. Settings records (first install only)"
case " $EXISTING " in *" Default "*) HAS_DEFAULT=1 ;; *) HAS_DEFAULT=0 ;; esac
case " $EXISTING " in *" UAT_Settings "*) HAS_V1=1 ;; *) HAS_V1=0 ;; esac
if [ "$HAS_DEFAULT" = "0" ] && [ "$HAS_V1" = "0" ]; then
  echo "   No settings records yet: deploying both."
  sf project deploy start -o "$ALIAS" --manifest manifest/first-install.xml --wait 30
elif [ "$HAS_DEFAULT" = "0" ]; then
  echo "   UAT_Settings exists (v1): deploying only Default."
  sf project deploy start -o "$ALIAS" -m "CustomMetadata:Kicksaw_UAT_Setting.Default" --wait 30
elif [ "$HAS_V1" = "0" ]; then
  echo "   Default exists: deploying only UAT_Settings."
  sf project deploy start -o "$ALIAS" -m "CustomMetadata:Kicksaw_UAT_Setting.UAT_Settings" --wait 30
else
  echo "   Both records exist: left as they are."
fi

echo "== 6. Stamp the version"
sf project retrieve start -o "$ALIAS" -m "CustomMetadata:Kicksaw_UAT_Setting.Default" --output-dir "$TMP/stamp" --wait 30 > /dev/null
STAMP_FILE=$(find "$TMP/stamp" -name "Kicksaw_UAT_Setting.Default.md-meta.xml" | head -1)
[ -n "$STAMP_FILE" ] || { echo "   Could not retrieve the Default settings record to stamp it." >&2; exit 1; }
python3 - "$STAMP_FILE" "$STAMP" <<'PY'
import re, sys
path, stamp = sys.argv[1], sys.argv[2]
s = open(path).read()
block = ('    <values>\n        <field>Installed_Version__c</field>\n'
         '        <value xsi:type="xsd:string">%s</value>\n    </values>\n' % stamp)
pattern = re.compile(r'[ \t]*<values>\s*<field>Installed_Version__c</field>.*?</values>\n?', re.S)
if pattern.search(s):
    s = pattern.sub(lambda m: block, s, count=1)
else:
    s = s.replace('</CustomMetadata>', block + '</CustomMetadata>')
open(path, 'w').write(s)
PY
sf project deploy start -o "$ALIAS" --source-dir "$STAMP_FILE" --ignore-conflicts --wait 30

echo
echo "Done: $ORG_NAME ($ALIAS) is on Kicksaw UAT App $STAMP."
if [ -n "$INSTALLED" ] && [ "$INSTALLED" != "$STAMP" ]; then
  echo "Upgrade from $INSTALLED: check release/ for a destructiveChanges.xml that lists components in any release"
  echo "newer than the old version, and deploy those removals after showing them to the project lead."
fi
