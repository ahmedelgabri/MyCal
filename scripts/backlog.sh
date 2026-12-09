#!/usr/bin/env bash
# Sets a field of a backlog item in the MyCal project, and adds the issue to the project if it is not there.
#
# Usage: scripts/backlog.sh <issue number> <Status|Phase> <value>
#   scripts/backlog.sh 57 Status "In Progress"
#   scripts/backlog.sh 110 Phase "Phase 4"
#
# Needs `jq`, which macOS has, and `gh` with the `project` scope: gh auth refresh -s project
set -euo pipefail

owner="ahmedelgabri"
project="2"
repo="ahmedelgabri/MyCal"

if [[ $# -ne 3 ]]; then
  echo "Usage: $0 <issue number> <Status|Phase> <value>" >&2
  exit 2
fi
issue="${1#\#}" field="$2" value="$3"

fields="$(gh project field-list "$project" --owner "$owner" --format json)"
field_id="$(jq -r --arg field "$field" '.fields[] | select(.name == $field) | .id' <<< "$fields")"
option_id="$(jq -r --arg field "$field" --arg value "$value" \
  '.fields[] | select(.name == $field) | (.options // [])[] | select(.name == $value) | .id' <<< "$fields")"
if [[ -z "$field_id" || -z "$option_id" ]]; then
  echo "The project has no $field \"$value\". Its values are:" >&2
  jq -r --arg field "$field" '.fields[] | select(.name == $field) | (.options // [])[].name' <<< "$fields" >&2
  exit 1
fi

# Adding an issue that is already in the project returns its item.
item_id="$(gh project item-add "$project" --owner "$owner" --url "https://github.com/$repo/issues/$issue" --format json --jq .id)"
project_id="$(gh project view "$project" --owner "$owner" --format json --jq .id)"
gh project item-edit --id "$item_id" --project-id "$project_id" --field-id "$field_id" \
  --single-select-option-id "$option_id" > /dev/null
echo "#$issue: $field is now \"$value\""
