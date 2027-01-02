#!/usr/bin/env bash
# What .github/workflows/aws-deploy.yml runs, in two steps (docs/aws.md#deploy-from-github):
#   from-github.sh ready    is COMMIT on main, still the newest, and did its checks pass? Says deploy=yes or no
#   from-github.sh deploy   runs the stack's one document on its one instance, and waits
# The log is public, so the instance's own output is never printed.
set -euo pipefail
die() { echo "::error::$*"; exit 1; }
[[ "${COMMIT:-}" =~ ^[0-9a-f]{40}$ ]] || die "the commit must be 40 letters and digits"
pause="${PAUSE:-15}"

ready() {
  local status runs
  status="$(gh api "repos/$REPOSITORY/compare/$COMMIT...main" --jq .status)" || die "$COMMIT could not be compared with main"
  case "$status" in
    identical) ;;
    # A newer change deploys itself, and has this one in it. Someone who names a commit means that one.
    ahead) [[ "${CHOSEN:-}" == true ]] || { echo "main has moved on. Its newest change deploys instead"; echo "deploy=no" >> "$GITHUB_OUTPUT"; return; } ;;
    *) die "$COMMIT is not on main" ;;
  esac
  # The whole instance is tried on a fresh computer for changes that touch it. That takes longer than the other checks.
  for _ in $(seq 160); do
    runs="$(gh api "repos/$REPOSITORY/actions/workflows/aws.yml/runs?head_sha=$COMMIT&event=push&per_page=1" --jq '.workflow_runs[]|.conclusion // "running"')" || die "the EC2 check could not be read"
    case "$runs" in
      ""|success) echo "deploy=yes" >> "$GITHUB_OUTPUT"; return ;;
      running) sleep "$pause" ;;
      *) die "the EC2 check ended with: $runs. Nothing was deployed" ;;
    esac
  done
  die "the EC2 check did not finish"
}

deploy() {
  local id status
  aws() { command aws --no-cli-pager --output text "$@"; }
  aws ec2 create-tags --resources "$INSTANCE" --tags "Key=servant-commit,Value=$COMMIT"
  id="$(aws ssm send-command --instance-ids "$INSTANCE" --document-name "$DOCUMENT" --timeout-seconds 60 --parameters "Commit=$COMMIT" --query Command.CommandId)"
  for _ in $(seq 220); do
    sleep "$pause"
    status="$(aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE" --query Status 2>/dev/null || echo Pending)"
    case "$status" in
      Pending|InProgress|Delayed) ;;
      Success) echo "The server runs $COMMIT"; return ;;
      *) die "the update ended with: $status. To see why: deploy/aws/deploy.sh team.json logs" ;;
    esac
  done
  die "the update did not finish"
}

case "${1:-}" in ready) ready ;; deploy) deploy ;; *) die "say ready or deploy" ;; esac
