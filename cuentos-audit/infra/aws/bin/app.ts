#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { CuentosMagicosStack } from '../lib/cuentos-magicos-stack';

const app = new cdk.App();
const stage = app.node.tryGetContext('stage') ?? 'staging';
const account = process.env.CDK_DEFAULT_ACCOUNT;
const region = process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'us-east-1';

if (!['staging', 'production'].includes(stage)) {
  throw new Error('stage must be staging or production');
}

new CuentosMagicosStack(app, 'CuentosMagicos-' + stage, {
  env: { account, region },
  stage,
  description: 'Cuentos Magicos AWS foundation (' + stage + '). Review cost and prerequisites before deployment.',
});
