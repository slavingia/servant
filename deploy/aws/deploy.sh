#!/usr/bin/env bash
# Puts Servant on one EC2 instance in your AWS account, and runs it (docs/aws.md):
#
#   deploy/aws/deploy.sh team.json              make it, or update it: shows what would change and asks first
#   deploy/aws/deploy.sh team.json check        what this account has and lacks. Changes nothing
#   deploy/aws/deploy.sh team.json token        put in the GitHub token (it is not shown or kept on this computer)
#   deploy/aws/deploy.sh team.json ask-model    one question to the model, from the instance
#   deploy/aws/deploy.sh team.json invite [--name 'Pat Tester' --role owner]
#   deploy/aws/deploy.sh team.json sign-in-certificate    what Login.gov needs to know the server by
#   deploy/aws/deploy.sh team.json sign-in-link           the team's link, when people sign in with Login.gov
#   deploy/aws/deploy.sh team.json logs
#   deploy/aws/deploy.sh team.json github       let GitHub Actions deploy every change to main ("deploySubject" first)
#   deploy/aws/deploy.sh team.json delete       take it all down. The data stays in a last snapshot
#
# COMMIT=... runs another commit of Servant than this checkout's. AMI=..., SNAPSHOT=..., BOUNDARY=... and CIDR=... set
# those parameters of template.yaml, which otherwise stay as they were.
set -euo pipefail
die() { echo "deploy: $*" >&2; exit 1; }
say() { echo "==> $*"; }
here="$(cd "$(dirname "$0")" && pwd)"; team="${1:-}"; what="${2:-up}"; shift $(( $# < 2 ? $# : 2 ))
[[ -n "$team" && -f "$team" ]] || die "give it your team file: deploy/aws/deploy.sh team.json (copy deploy/aws/team.example.json)"
command -v node >/dev/null || die "Node.js is needed on this computer: https://nodejs.org"
command -v aws >/dev/null || die "the aws command is needed: https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html"
node "$here/settings.mjs" check "$team" || exit 1
get() { node "$here/settings.mjs" get "$team" "$1"; }
stack="$(get stack)"; region="$(get region)"; profile="$(get model)"; model="${profile#us.}"; model="${model#us-gov.}"; type="$(get instanceType)"; type="${type:-m7i.xlarge}"
aws() { command aws --region "$region" --no-cli-pager --output text "$@"; }
who="$(aws sts get-caller-identity --query '[Account,Arn]')" || die "not signed in to AWS. Run: aws login"
account="$(cut -f1 <<<"$who")"
say "$stack in account $account, $region, as $(cut -f2 <<<"$who")"
state() { aws cloudformation describe-stacks --stack-name "$stack" --query 'Stacks[0].StackStatus' 2>/dev/null || echo none; }
output() { aws cloudformation describe-stacks --stack-name "$stack" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue"; }

# Runs one command on the instance through Systems Manager and prints what it said.
on_instance() {
  local instance id status; instance="$(output InstanceId)"
  [[ "$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$instance" --query 'InstanceInformationList[0].PingStatus')" == Online ]] || die "the instance isn't answering Systems Manager yet. Wait a few minutes, then try again"
  id="$(aws ssm send-command --instance-ids "$instance" --document-name AWS-RunShellScript --timeout-seconds 60 --parameters "$(node -p 'JSON.stringify({ commands: [process.argv[1]], executionTimeout: ["3000"] })' "$1")" --query Command.CommandId)"
  while sleep 3; do
    status="$(aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" --query Status 2>/dev/null || echo Pending)"
    case "$status" in Pending|InProgress|Delayed) ;; *) break ;; esac
  done
  aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" --query '[StandardOutputContent,StandardErrorContent]' | sed 's/\t*$//'
  [[ "$status" == Success ]]
}
quote() { printf '%q ' "$@"; }

check() {
  local bad=0 yes no
  yes() { echo "  ok    $*"; }; no() { echo "  LOOK  $*"; bad=1; }
  if [[ "$(aws bedrock list-inference-profiles --query "inferenceProfileSummaries[?inferenceProfileId=='$profile'].status" 2>/dev/null)" == ACTIVE ]]; then yes "$profile is offered in $region"; else no "$profile was not found in $region, or you may not list profiles. See: aws bedrock list-inference-profiles --region $region"; fi
  local family vcpus limit; family="${type%%.*}"
  vcpus="$(aws ec2 describe-instance-types --instance-types "$type" --query 'InstanceTypes[0].VCpuInfo.DefaultVCpus' 2>/dev/null || echo '?')"
  limit="$(aws service-quotas get-service-quota --service-code ec2 --quota-code L-1216C47A --query Quota.Value 2>/dev/null || echo '?')"
  if [[ "$vcpus" == '?' ]]; then no "$type ($family) is not offered in $region"; elif [[ "$limit" == '?' ]]; then no "the limit on running instances could not be read ($type needs $vcpus vCPUs)"; elif (( ${limit%.*} >= vcpus )); then yes "$type needs $vcpus vCPUs; the account may run ${limit%.*} (what already runs counts too)"; else no "$type needs $vcpus vCPUs; the account may run ${limit%.*}"; fi
  local vpcs; vpcs="$(aws ec2 describe-vpcs --query 'length(Vpcs)' 2>/dev/null || echo '?')"
  local most; most="$(aws service-quotas get-service-quota --service-code vpc --quota-code L-F678F1CE --query Quota.Value 2>/dev/null || echo '?')"
  if [[ "$vpcs" != '?' && "$most" != '?' ]] && (( vpcs < ${most%.*} || $([[ "$(state)" == none ]] && echo 0 || echo 1) )); then yes "$vpcs of ${most%.*} networks (VPCs) are in use"; else no "networks (VPCs) in use: $vpcs of $most. This makes one"; fi
  local zone; zone="$(get hostedZoneId)"
  if [[ -n "$zone" ]]; then
    local name; name="$(aws route53 get-hosted-zone --id "$zone" --query '[HostedZone.Name,HostedZone.Config.PrivateZone]' 2>/dev/null || true)"
    if [[ "$name" == *$'\t'False && ".$(get domain)." == *".$(cut -f1 <<<"$name")" ]]; then yes "the zone for $(get domain) is here and public"; else no "zone $zone isn't a public zone for $(get domain) in this account (${name:-not found})"; fi
  elif [[ "$(aws acm describe-certificate --certificate-arn "$(get certificateArn)" --query Certificate.Status 2>/dev/null)" == ISSUED ]]; then yes "the certificate is issued"; else no "the certificate isn't issued, or isn't in $region"; fi
  echo "  Ask whoever runs the account: are there rules (SCPs, permission boundaries) on making roles, networks, public load"
  echo "  balancers or Cognito pools; must instances start from an approved image; is this use covered by an authorization?"
  return $bad
}

up() {
  local now commit args=() ami; now="$(state)"
  # What a first try answered with "no" leaves: a name with nothing in it.
  [[ "$now" != REVIEW_IN_PROGRESS ]] || now=none
  case "$now" in *_IN_PROGRESS) die "the stack is busy ($now). Wait, then run me again" ;; ROLLBACK_COMPLETE) die "the first try failed and left an empty stack. Read why: aws cloudformation describe-stack-events --region $region --stack-name $stack. Then remove it: aws cloudformation delete-stack --region $region --stack-name $stack" ;; esac
  commit="${COMMIT:-$(git -C "$here" rev-parse HEAD)}"
  [[ -n "${COMMIT:-}" || -n "$(git -C "$here" branch -r --contains "$commit" 2>/dev/null)" ]] || die "commit $commit isn't on GitHub, where the instance gets it from. Push it, or check out main"
  # Kept from the first time on: another image would mean another instance.
  ami="${AMI:-}"
  [[ -n "$ami" || "$now" != none ]] || ami="$(aws ssm get-parameter --name "/aws/service/canonical/ubuntu/server/24.04/stable/current/$([[ "$type" =~ ^[a-z]+[0-9]+g ]] && echo arm64 || echo amd64)/hvm/ebs-gp3/ami-id" --query Parameter.Value)" || die "the Ubuntu image could not be found. Name one: AMI=ami-... "
  args=("Team=$(node "$here/settings.mjs" line "$team")" "People=$(get people)" "DomainName=$(get domain)" "HostedZoneId=$(get hostedZoneId)" "CertificateArn=$(get certificateArn)"
    "ModelProfile=$profile" "FoundationModel=$model" "InstanceType=$type" "Commit=$commit" "SignIn=$(node "$here/settings.mjs" door "$team")" "DeploySubject=$(get deploySubject)" "DeployProvider=$(get deployProvider)")
  [[ -z "$ami" ]] || args+=("AmiId=$ami"); [[ -z "${SNAPSHOT:-}" ]] || args+=("Snapshot=$SNAPSHOT"); [[ -z "${BOUNDARY:-}" ]] || args+=("PermissionsBoundary=$BOUNDARY"); [[ -z "${CIDR:-}" ]] || args+=("AllowedCidr=$CIDR")
  local change="servant-$(date +%s)" params
  # Written by Node, so nothing in the team file is read as anything but its value. What isn't named keeps its value.
  params="$(mktemp)"; trap 'rm -f "$params"' RETURN
  node -e '
    const [file, now, ...given] = process.argv.slice(1), names = [...require("fs").readFileSync(file, "utf8").split("\nConditions:")[0].matchAll(/^  (\w+): \{ Type/gm)].map(m => m[1]);
    const values = new Map(given.map(g => [g.slice(0, g.indexOf("=")), g.slice(g.indexOf("=") + 1)]));
    console.log(JSON.stringify(names.filter(n => values.has(n) || now !== "none").map(n => values.has(n) ? { ParameterKey: n, ParameterValue: values.get(n) } : { ParameterKey: n, UsePreviousValue: true })));
  ' "$here/template.yaml" "$now" "${args[@]}" > "$params"
  aws cloudformation create-change-set --stack-name "$stack" --change-set-name "$change" --change-set-type "$([[ "$now" == none ]] && echo CREATE || echo UPDATE)" \
    --template-body "file://$here/template.yaml" --parameters "file://$params" --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND --tags "Key=servant,Value=$stack" >/dev/null
  if aws cloudformation wait change-set-create-complete --stack-name "$stack" --change-set-name "$change" 2>/dev/null; then
    say "What would change"
    aws cloudformation describe-change-set --stack-name "$stack" --change-set-name "$change" --query 'Changes[].ResourceChange.[Action,Replacement,LogicalResourceId,ResourceType]' | sed 's/^/    /'
    if [[ "${YES:-}" != 1 ]]; then read -r -p "Do this? It costs about \$220 a month while it exists (docs/aws.md). [y/N] " answer; [[ "$answer" == [yY]* ]] || { aws cloudformation delete-change-set --stack-name "$stack" --change-set-name "$change"; die "nothing was changed"; }; fi
    aws cloudformation execute-change-set --stack-name "$stack" --change-set-name "$change"
    say "Working. A first time takes about ten minutes"
    aws cloudformation wait "$([[ "$now" == none ]] && echo stack-create-complete || echo stack-update-complete)" --stack-name "$stack" || die "it failed. Read why: aws cloudformation describe-stack-events --region $region --stack-name $stack"
  else
    local why; why="$(aws cloudformation describe-change-set --stack-name "$stack" --change-set-name "$change" --query StatusReason)"
    aws cloudformation delete-change-set --stack-name "$stack" --change-set-name "$change"
    grep -qi "didn't contain changes\|no updates" <<<"$why" || die "$why"
    say "The stack is already as the team file says"
  fi
  if [[ "$now" == none ]]; then say "The instance is installing itself. This takes another ten minutes"
  else
    # GitHub Actions moves this tag too, and CloudFormation doesn't notice.
    aws ec2 create-tags --resources "$(output InstanceId)" --tags "Key=servant-commit,Value=$commit"
    say "Updating the server"; on_instance /usr/local/sbin/servant-update || die "the update did not finish. The lines above say where"; fi
  for _ in $(seq 120); do [[ "$(aws elbv2 describe-target-health --target-group-arn "$(output TargetGroup)" --query 'TargetHealthDescriptions[0].TargetHealth.State')" == healthy ]] && break; sleep 10; done
  [[ "$(aws elbv2 describe-target-health --target-group-arn "$(output TargetGroup)" --query 'TargetHealthDescriptions[0].TargetHealth.State')" == healthy ]] || die "it isn't answering yet. Look: deploy/aws/deploy.sh $team logs"
  say "Running at $(output Url)"
  [[ -n "$(get hostedZoneId)" ]] || echo "    In the domain's DNS, make $(get domain) a CNAME to $(output DoorAddress)"
  echo "    Next, once: $0 $team token    then: $0 $team ask-model    then: $0 $team invite --name 'Your Name' --role owner"
}

case "$what" in
  up)
    # Said before anything else, because it opens the address to the internet: Servant then decides who gets in.
    [[ "$(node "$here/settings.mjs" door "$team")" == cognito ]] || say "People sign in with Login.gov, in Servant. Cognito is not asked"
    up ;;
  check) check ;;
  token)
    read -r -s -p "GitHub token for $(node "$here/settings.mjs" repos "$team") (not shown): " token; echo
    [[ "$token" =~ ^[A-Za-z0-9_]{20,255}$ ]] || die "that doesn't look like a GitHub token. Nothing was saved"
    # Through a pipe: never in a command line, a file or the shell's history.
    printf '%s' "$token" | aws secretsmanager put-secret-value --secret-id "$(output GitHubSecret)" --secret-string file:///dev/stdin --query Name >/dev/null; unset token
    say "Saved in Secrets Manager. Copying the projects to the server"
    on_instance "systemctl restart servant-broker; /usr/local/sbin/servant-update" ;;
  ask-model) on_instance "curl -sS -m 120 http://127.0.0.1:7001/model/v1/messages -d '{\"model\":\"$profile\",\"max_tokens\":50,\"messages\":[{\"role\":\"user\",\"content\":\"Reply with the one word: ready\"}]}'" ;;
  invite) on_instance "/usr/local/bin/servant invite $(quote "$@")" ;;
  sign-in-certificate) on_instance "openssl x509 -in /srv/servant/data/sign-in.crt -noout -enddate; cat /srv/servant/data/sign-in.crt" ;;
  sign-in-link) on_instance "/usr/local/bin/servant sign-in-link" ;;
  github)
    subject="$(get deploySubject)"; [[ -n "$subject" ]] || die 'add "deploySubject" to the team file and deploy once first (docs/aws.md)'
    command -v gh >/dev/null || die "the gh command is needed: https://cli.github.com"
    role="$(output DeployRoleArn)"; [[ "$role" == arn:* ]] || die "the stack has no role for GitHub yet. Run: $0 $team"
    # repo:owner@1/name@2:environment:aws, or the same without the numbers
    repo="$(sed -E 's/^repo:([^:]+):.*/\1/; s/@[0-9]+//g' <<<"$subject")"; environment="${subject##*:environment:}"
    say "Setting up the environment \"$environment\" in $repo: only main may use it"
    gh api -X PUT "repos/$repo/environments/$environment" --input - >/dev/null <<<'{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
    [[ "$(gh api "repos/$repo/environments/$environment/deployment-branch-policies" --jq '[.branch_policies[].name]|join(" ")')" == main ]] \
      || gh api -X POST "repos/$repo/environments/$environment/deployment-branch-policies" -f name=main -f type=branch >/dev/null
    gh secret set SERVANT_AWS_ROLE --repo "$repo" --env "$environment" --body "$role"
    gh secret set SERVANT_AWS_INSTANCE --repo "$repo" --env "$environment" --body "$(output InstanceId)"
    gh secret set SERVANT_AWS_DOCUMENT --repo "$repo" --env "$environment" --body "$(output DeployDocumentName)"
    gh variable set SERVANT_AWS_ENVIRONMENT --repo "$repo" --body "$environment"
    gh variable set SERVANT_AWS_REGION --repo "$repo" --body "$region"
    say "Every change to main now deploys once its checks pass. To stop: gh variable delete SERVANT_AWS_REGION --repo $repo" ;;
  logs) on_instance "tail -n 30 /var/log/servant-install.log; journalctl -u 'servant*' -n 60 --no-pager" ;;
  delete)
    [[ "$(state)" != none ]] || die "there is no $stack here"
    read -r -p "This ends $stack for everyone. The data disk is kept as a snapshot. Type its name to go on: " answer; [[ "$answer" == "$stack" ]] || die "nothing was changed"
    aws cloudformation delete-stack --stack-name "$stack"; say "Taking it down"
    aws cloudformation wait stack-delete-complete --stack-name "$stack" || die "something stayed. Look: aws cloudformation describe-stack-events --region $region --stack-name $stack"
    say "Gone. Snapshots that stay, and cost about \$0.05 a GB a month, until you delete them (aws ec2 delete-snapshot):"
    aws ec2 describe-snapshots --owner-ids self --filters "Name=tag:Name,Values=$stack-data" --query 'Snapshots[].[SnapshotId,StartTime,VolumeSize]' ;;
  *) die "there is no \"$what\". Open deploy.sh for the list" ;;
esac
