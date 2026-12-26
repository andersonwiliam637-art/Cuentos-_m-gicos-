# AWS infrastructure — Cuentos Mágicos

This is an infrastructure definition, not a deployment. It creates a VPC, private RDS PostgreSQL, Cognito User Pool configured for email OTP, encrypted private S3, SQS/DLQ, ECS Fargate, ALB, WAF, KMS and CloudWatch.

## Before deploying

- Do not deploy with AWS root credentials. Configure a dedicated deployment role with reviewed least-privilege permissions and assume it from the CI/CD principal.
- Review the monthly estimate for NAT Gateways, ALB, RDS, Fargate, WAF, KMS, Secrets Manager, SQS and logging. Production defaults use Multi-AZ RDS, two NAT Gateways and two web tasks.
- The existing `cuentos-magicos/huggingface` secret is imported by name; its `HF_TOKEN` field is injected into ECS as a secret. Do not create a second stage-scoped Hugging Face secret. Database runtime credentials are created by the migration task. Turnstile must exist as `cuentos-magicos/production/turnstile` in Secrets Manager with real `TURNSTILE_SECRET_KEY` and `TURNSTILE_SITE_KEY` values from the approved `cuentos.ingenieroai.pro` widget before the web task is allowed to accept signups. Payments are intentionally disabled in the first AWS release; Recurrente remains unavailable until its dedicated Cuentos Mágicos keys, webhook secret and product IDs are configured.
- Set the database secret DATABASE_URL to an application database role, never the RDS master user. Apply migrations 000_roles.sql, 001_application_schema.sql, 002_payment_intents_and_entitlements.sql and 003_guardian_consent_audit.sql separately before starting the app service.
- The production stack uses the already-issued ACM certificate for `cuentos.ingenieroai.pro`. Point the hostname to the stack's `LoadBalancerDnsName` output using the authoritative DNS provider, and verify the public TLS/health route before announcing launch.
- Staging and production both require a verified Amazon SES identity in `us-east-1` (`sesSourceArn` and `sesFromAddress` CDK context values). Cognito email OTP requires SES with the Essentials feature plan or higher. SES sandbox permits sending only to verified recipients; request SES production access before sending to general customer inboxes.
- Set Hugging Face text/image model and provider explicitly. The safety-classifier model is pinned to Horizon-Labs/content-safety-guard-small via hf-inference. This classifier is one screening layer only; it is not a standalone child-safety guarantee. Do not enable unrestricted child-facing generation without additional policy review, monitoring and a human escalation path. Do not use provider auto in production.
- Cuentos Mágicos v1 generates stories synchronously in the authenticated API using Hugging Face. No Redis, Upstash, QStash or SQS queue is provisioned for this release. Add asynchronous workers only when a measured workload requires them.

## Commands

From this directory:
- npm install
- npm run build
- npx cdk synth -c stage=staging

Production is deployed only by the manual GitHub Actions workflow on `aws/production-modernization`, using GitHub OIDC and the dedicated deploy role. Review the proposed AWS costs and verify required production secrets before manually dispatching it. Do not deploy with AWS root credentials.


## Consent and guardian audit migration

After migrations 000, 001 and 002, apply rds/migrations/003_guardian_consent_audit.sql as the database owner. The web application must not run until this migration is applied. It creates a consent log containing accepted document versions and SHA-256 digests, adult/guardian attestations, timestamp, source and a truncated user-agent. Application roles have INSERT/SELECT only; they cannot edit or delete evidence. An account-erasure workflow can null the subject reference while retaining minimal consent evidence, subject to a reviewed retention schedule.


## Dedicated GitHub Actions deployment

The deployment workflow is manual (workflow_dispatch) and uses GitHub OIDC. It assumes CuentosMagicosGitHubDeployRole only from andersonwiliam637-art/Cuentos-_m-gicos- on aws/production-modernization; it does not store AWS access keys in GitHub. The role is not an AWS administrator.

The bootstrap CloudFormation execution role receives PowerUserAccess plus CuentosMagicosCfnIamPolicy, which limits IAM role creation and PassRole to Cuentos Mágicos and CDK bootstrap roles. The workflow can deploy only CDKToolkit and CuentosMagicos-* stacks.

Configure these GitHub repository variables before dispatch:
- CM_SES_SOURCE_ARN: verified SES domain/email identity ARN in us-east-1.
- CM_SES_FROM_ADDRESS: the verified sender address, for example no-reply@your-verified-domain.
- CM_ACM_CERTIFICATE_ARN: required for production; a validated ACM certificate in us-east-1.
- CM_APP_URL: required for production and must be the final HTTPS origin.

The workflow does not deploy automatically on push. Production deployment remains manual and requires a verified email identity, valid TLS certificate, application domain, approved AI inference credentials and a completed database migration plan. Do not put provider tokens in GitHub variables; application credentials belong in AWS Secrets Manager.


## Dedicated GitHub Actions deployment

The deployment workflow is manual (workflow_dispatch) and uses GitHub OIDC. It assumes CuentosMagicosGitHubDeployRole only from andersonwiliam637-art/Cuentos-_m-gicos- on aws/production-modernization; it does not store AWS access keys in GitHub. The role is not an AWS administrator.

The bootstrap CloudFormation execution role receives PowerUserAccess plus CuentosMagicosCfnIamPolicy, which limits IAM role creation and PassRole to Cuentos Mágicos and CDK bootstrap roles. The workflow can deploy only CDKToolkit and CuentosMagicos-* stacks.

Configure these GitHub repository variables before dispatch:
- CM_SES_SOURCE_ARN: verified SES domain/email identity ARN in us-east-1.
- CM_SES_FROM_ADDRESS: the verified sender address, for example no-reply@your-verified-domain.
- CM_ACM_CERTIFICATE_ARN: required for production; a validated ACM certificate in us-east-1.
- CM_APP_URL: required for production and must be the final HTTPS origin.

The workflow does not deploy automatically on push. Production deployment remains manual and requires a verified email identity, valid TLS certificate, application domain, approved AI inference credentials and a completed database migration plan. Do not put provider tokens in GitHub variables; application credentials belong in AWS Secrets Manager.
