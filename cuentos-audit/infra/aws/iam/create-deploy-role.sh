#!/usr/bin/env bash
set -euo pipefail

EXPECTED_ACCOUNT="358122645390"
REGION="us-east-1"
PROVIDER_ARN="arn:aws:iam::358122645390:oidc-provider/token.actions.githubusercontent.com"
ROLE_NAME="CuentosMagicosGitHubDeployRole"
POLICY_NAME="CuentosMagicosCfnIamPolicy"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

ACTUAL_ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
if [[ "$ACTUAL_ACCOUNT" != "$EXPECTED_ACCOUNT" ]]; then
  echo "Refusing to modify account $ACTUAL_ACCOUNT; expected $EXPECTED_ACCOUNT." >&2
  exit 1
fi

if ! aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$PROVIDER_ARN" >/dev/null 2>&1; then
  aws iam create-open-id-connect-provider \
    --url "https://token.actions.githubusercontent.com" \
    --client-id-list sts.amazonaws.com \
    --tags Key=Application,Value=CuentosMagicos Key=Purpose,Value=GitHubActionsOIDC
fi

if ! aws iam get-policy --policy-arn "arn:aws:iam::$EXPECTED_ACCOUNT:policy/$POLICY_NAME" >/dev/null 2>&1; then
  aws iam create-policy \
    --policy-name "$POLICY_NAME" \
    --description "Cuentos Magicos CloudFormation execution IAM scope." \
    --policy-document "file://$SCRIPT_DIR/cfn-iam-policy.json" \
    --tags Key=Application,Value=CuentosMagicos Key=Purpose,Value=CfnIamScope
fi

if ! aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  aws iam create-role \
    --role-name "$ROLE_NAME" \
    --description "OIDC-only GitHub Actions deploy role for the Cuentos Magicos modernization branch." \
    --max-session-duration 3600 \
    --assume-role-policy-document "file://$SCRIPT_DIR/github-oidc-trust.json" \
    --tags Key=Application,Value=CuentosMagicos Key=Purpose,Value=GitHubActionsDeployment
else
  aws iam update-assume-role-policy \
    --role-name "$ROLE_NAME" \
    --policy-document "file://$SCRIPT_DIR/github-oidc-trust.json"
fi

aws iam put-role-policy \
  --role-name "$ROLE_NAME" \
  --policy-name CuentosMagicosGitHubDeployPolicy \
  --policy-document "file://$SCRIPT_DIR/github-deploy-policy.json"

aws iam delete-role-policy \
  --role-name "$ROLE_NAME" \
  --policy-name CuentosMagicosStagingEcsMigrationPolicy 2>/dev/null || true


aws iam get-role --role-name "$ROLE_NAME" --query 'Role.[Arn,AssumeRolePolicyDocument]' --output json
echo "OIDC role configured. No permanent AWS access key was created."
