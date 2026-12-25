import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecrAssets from 'aws-cdk-lib/aws-ecr-assets';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ses from 'aws-cdk-lib/aws-ses';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';

interface CuentosMagicosStackProps extends cdk.StackProps {
  stage: 'staging' | 'production';
}

export class CuentosMagicosStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: CuentosMagicosStackProps) {
    super(scope, id, props);

    const isProduction = props.stage === 'production';
    const prefix = 'cuentos-magicos/' + props.stage;
    const certificateArn = this.node.tryGetContext('certificateArn') as string | undefined;
    const appUrl = this.node.tryGetContext('appUrl') as string | undefined;
    const sesSourceArn = this.node.tryGetContext('sesSourceArn') as string | undefined;
    const sesFromAddress = this.node.tryGetContext('sesFromAddress') as string | undefined;

    if (!sesSourceArn || !sesFromAddress) {
      throw new Error('Staging and production require a verified SES identity ARN and FROM address. Cognito email OTP requires Amazon SES.');
    }
    if (isProduction && !certificateArn) {
      throw new Error('Production requires a regional ACM certificate ARN before HTTPS can be enabled.');
    }
    if (isProduction && !appUrl?.startsWith('https://')) {
      throw new Error('Production requires an HTTPS appUrl context for cookie and redirect validation.');
    }

    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: isProduction ? 2 : 1,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'application', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
        { name: 'database', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
      restrictDefaultSecurityGroup: true,
    });

    const key = new kms.Key(this, 'DataKey', {
      alias: prefix + '/data',
      enableKeyRotation: true,
      removalPolicy: isProduction ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    const storyArtBucket = new s3.Bucket(this, 'StoryArtBucket', {
      bucketName: cdk.Names.uniqueResourceName(this, { maxLength: 48 }).toLowerCase() + '-story-art',
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: key,
      enforceSSL: true,
      versioned: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      lifecycleRules: [{
        noncurrentVersionExpiration: cdk.Duration.days(isProduction ? 90 : 30),
        abortIncompleteMultipartUploadAfter: cdk.Duration.days(2),
      }],
      removalPolicy: isProduction ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: !isProduction,
    });

    const databaseSecurityGroup = new ec2.SecurityGroup(this, 'DatabaseSecurityGroup', {
      vpc,
      description: 'Only application tasks can connect to private PostgreSQL.',
      allowAllOutbound: false,
    });
    const applicationSecurityGroup = new ec2.SecurityGroup(this, 'ApplicationSecurityGroup', {
      vpc,
      description: 'Private ECS tasks for Cuentos Magicos.',
      allowAllOutbound: true,
    });
    const loadBalancerSecurityGroup = new ec2.SecurityGroup(this, 'LoadBalancerSecurityGroup', {
      vpc,
      description: 'Public ALB ingress; HTTP redirects to TLS when a certificate is configured.',
      allowAllOutbound: true,
    });

    applicationSecurityGroup.addIngressRule(loadBalancerSecurityGroup, ec2.Port.tcp(3000), 'HTTP from ALB only');
    databaseSecurityGroup.addIngressRule(applicationSecurityGroup, ec2.Port.tcp(5432), 'PostgreSQL from app tasks only');

    const database = new rds.DatabaseInstance(this, 'Postgres', {
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.of('16.16', '16'),
      }),
      databaseName: 'cuentos_magicos',
      credentials: rds.Credentials.fromGeneratedSecret('cm_admin'),
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.T4G,
        isProduction ? ec2.InstanceSize.MEDIUM : ec2.InstanceSize.MICRO,
      ),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [databaseSecurityGroup],
      allocatedStorage: isProduction ? 50 : 20,
      maxAllocatedStorage: isProduction ? 200 : 50,
      storageEncrypted: true,
      storageEncryptionKey: key,
      multiAz: isProduction,
      publiclyAccessible: false,
      deletionProtection: isProduction,
      backupRetention: cdk.Duration.days(isProduction ? 14 : 3),
      deleteAutomatedBackups: !isProduction,
      removalPolicy: isProduction ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.SNAPSHOT,
      cloudwatchLogsExports: ['postgresql', 'upgrade'],
      cloudwatchLogsRetention: logs.RetentionDays.ONE_MONTH,
      autoMinorVersionUpgrade: true,
    });

    // Keep authentication email delivery observable without storing message bodies,
    // email addresses, OTP values or other recipient PII in application logs.
    const authEmailConfigurationSet = new ses.CfnConfigurationSet(this, 'AuthEmailConfigurationSet', {
      name: prefix.replaceAll('/', '-') + '-auth-email',
    });
    new ses.CfnConfigurationSetEventDestination(this, 'AuthEmailCloudWatchEvents', {
      configurationSetName: authEmailConfigurationSet.ref,
      eventDestination: {
        enabled: true,
        matchingEventTypes: ['send', 'delivery', 'bounce', 'complaint', 'reject', 'renderingFailure', 'deliveryDelay'],
        cloudWatchDestination: {
          dimensionConfigurations: [{
            dimensionName: 'Application',
            dimensionValueSource: 'messageTag',
            defaultDimensionValue: 'CuentosMagicos',
          }],
        },
      },
    });

    const userPool = new cognito.CfnUserPool(this, 'AdultUserPool', {
      userPoolName: 'cuentos-magicos-' + props.stage,
      usernameAttributes: ['email'],
      autoVerifiedAttributes: ['email'],
      mfaConfiguration: 'OFF',
      userPoolTier: 'ESSENTIALS',
      policies: { signInPolicy: { allowedFirstAuthFactors: ['EMAIL_OTP'] } },
      accountRecoverySetting: { recoveryMechanisms: [{ name: 'verified_email', priority: 1 }] },
      emailConfiguration: {
        emailSendingAccount: 'DEVELOPER',
        sourceArn: sesSourceArn,
        configurationSet: authEmailConfigurationSet.ref,
        from: 'Cuentos Mágicos <' + sesFromAddress + '>',
      },
      userPoolTags: { Application: 'CuentosMagicos', Stage: props.stage, DataClass: 'FamilyContent' },
    });

    const userPoolClient = new cognito.CfnUserPoolClient(this, 'WebAppClient', {
      userPoolId: userPool.ref,
      clientName: 'cuentos-magicos-web-' + props.stage,
      generateSecret: false,
      preventUserExistenceErrors: 'ENABLED',
      explicitAuthFlows: ['ALLOW_USER_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH'],
      refreshTokenValidity: 30,
      accessTokenValidity: 60,
      idTokenValidity: 60,
      tokenValidityUnits: { refreshToken: 'days', accessToken: 'minutes', idToken: 'minutes' },
    });

    const generationDlq = new sqs.Queue(this, 'GenerationDeadLetterQueue', {
      queueName: prefix.replaceAll('/', '-') + '-generation-dlq',
      retentionPeriod: cdk.Duration.days(14),
      encryption: sqs.QueueEncryption.KMS,
      encryptionMasterKey: key,
    });
    const generationQueue = new sqs.Queue(this, 'GenerationQueue', {
      queueName: prefix.replaceAll('/', '-') + '-generation',
      visibilityTimeout: cdk.Duration.minutes(6),
      retentionPeriod: cdk.Duration.days(4),
      encryption: sqs.QueueEncryption.KMS,
      encryptionMasterKey: key,
      deadLetterQueue: { queue: generationDlq, maxReceiveCount: 4 },
    });

    const databaseSecret = new secretsmanager.Secret(this, 'ApplicationDatabaseSecret', {
      secretName: prefix + '/database',
      description: 'DATABASE_URL for the restricted cm_app role only, not the RDS master account.',
      secretObjectValue: { DATABASE_URL: cdk.SecretValue.unsafePlainText('REPLACE_BEFORE_FIRST_DEPLOY') },
    });
    const serviceDatabaseSecret = new secretsmanager.Secret(this, 'ServiceDatabaseSecret', {
      secretName: prefix + '/database-service',
      description: 'DATABASE_SERVICE_URL for the isolated server-only cm_service login.',
      secretObjectValue: { DATABASE_SERVICE_URL: cdk.SecretValue.unsafePlainText('REPLACE_BEFORE_FIRST_DEPLOY') },
    });
    const aiSecret = new secretsmanager.Secret(this, 'HuggingFaceSecret', {
      secretName: prefix + '/huggingface',
      description: 'Hugging Face credentials, explicit providers and model configuration.',
      secretObjectValue: {
        HF_TOKEN: cdk.SecretValue.unsafePlainText('REPLACE_BEFORE_FIRST_DEPLOY'),
        HF_TEXT_MODEL: cdk.SecretValue.unsafePlainText('deepseek-ai/DeepSeek-V4.1-Flash'),
        HF_TEXT_PROVIDER: cdk.SecretValue.unsafePlainText('deepinfra'),
        HF_IMAGE_MODEL: cdk.SecretValue.unsafePlainText('black-forest-labs/FLUX.1-schnell'),
        HF_IMAGE_PROVIDER: cdk.SecretValue.unsafePlainText('fal-ai'),
        HF_MODERATION_MODEL: cdk.SecretValue.unsafePlainText('Horizon-Labs/content-safety-guard-small'),
      },
    });
    const recurrenteSecret = new secretsmanager.Secret(this, 'RecurrenteSecret', {
      secretName: prefix + '/recurrente',
      description: 'Recurrente API credentials, webhook secret and approved product IDs.',
      secretObjectValue: {
        RECURRENTE_SECRET_KEY: cdk.SecretValue.unsafePlainText('REPLACE_BEFORE_FIRST_DEPLOY'),
        RECURRENTE_WEBHOOK_SECRET: cdk.SecretValue.unsafePlainText('REPLACE_BEFORE_FIRST_DEPLOY'),
        RECURRENTE_BASIC_PRODUCT_ID: cdk.SecretValue.unsafePlainText('REPLACE_WITH_BASIC_PRODUCT_ID'),
        RECURRENTE_FAMILY_PREMIUM_PRODUCT_ID: cdk.SecretValue.unsafePlainText('REPLACE_WITH_FAMILY_PRODUCT_ID'),
        RECURRENTE_PLUS_FAMILY_PRODUCT_ID: cdk.SecretValue.unsafePlainText('REPLACE_WITH_PLUS_PRODUCT_ID'),
      },
    });
    const turnstileSecret = new secretsmanager.Secret(this, 'TurnstileSecret', {
      secretName: prefix + '/turnstile',
      description: 'Cloudflare Turnstile secret and public site key.',
      secretObjectValue: {
        TURNSTILE_SECRET_KEY: cdk.SecretValue.unsafePlainText('REPLACE_WITH_TURNSTILE_SECRET'),
        TURNSTILE_SITE_KEY: cdk.SecretValue.unsafePlainText('REPLACE_WITH_TURNSTILE_SITE_KEY'),
      },
    });

    const cluster = new ecs.Cluster(this, 'Cluster', {
      vpc,
      clusterName: 'cuentos-magicos-' + props.stage,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });
    const logGroup = new logs.LogGroup(this, 'ApplicationLogs', {
      logGroupName: '/aws/ecs/cuentos-magicos/' + props.stage,
      retention: isProduction ? logs.RetentionDays.THREE_MONTHS : logs.RetentionDays.ONE_MONTH,
      encryptionKey: key,
      removalPolicy: isProduction ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    const taskRole = new iam.Role(this, 'ApplicationTaskRole', {
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      description: 'Application runtime role. No IAM user access keys are used by the container.',
    });
    storyArtBucket.grantReadWrite(taskRole);
    generationQueue.grantSendMessages(taskRole);
    databaseSecret.grantRead(taskRole);
    serviceDatabaseSecret.grantRead(taskRole);
    aiSecret.grantRead(taskRole);
    recurrenteSecret.grantRead(taskRole);
    turnstileSecret.grantRead(taskRole);
    taskRole.addToPolicy(new iam.PolicyStatement({
      actions: ['kms:Decrypt'],
      resources: [key.keyArn],
      conditions: { StringEquals: { 'kms:ViaService': 'secretsmanager.' + this.region + '.amazonaws.com' } },
    }));

    const executionRole = new iam.Role(this, 'TaskExecutionRole', {
      roleName: 'CuentosMagicos-' + props.stage + '-TaskExecutionRole',
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonECSTaskExecutionRolePolicy')],
    });
    databaseSecret.grantRead(executionRole);
    serviceDatabaseSecret.grantRead(executionRole);
    aiSecret.grantRead(executionRole);
    recurrenteSecret.grantRead(executionRole);
    turnstileSecret.grantRead(executionRole);
    key.grantDecrypt(executionRole);

    const masterDatabaseSecret = database.secret;
    if (!masterDatabaseSecret) {
      throw new Error('RDS master database secret was not generated.');
    }
    // The migration task execution role can inject the master credential into the
    // short-lived migration container. The web task role never receives it.
    masterDatabaseSecret.grantRead(executionRole);

    const migrationTaskRole = new iam.Role(this, 'DatabaseMigrationTaskRole', {
      roleName: 'CuentosMagicos-' + props.stage + '-DatabaseMigrationTaskRole',
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      description: 'Short-lived migration task. Reads the RDS master secret through ECS injection and writes only the two runtime DB secrets.',
    });
    databaseSecret.grantRead(migrationTaskRole);
    databaseSecret.grantWrite(migrationTaskRole);
    serviceDatabaseSecret.grantRead(migrationTaskRole);
    serviceDatabaseSecret.grantWrite(migrationTaskRole);

    const appDirectory = path.resolve(__dirname, '../../..');
    const image = ecs.ContainerImage.fromAsset(appDirectory, {
      file: 'Dockerfile',
      platform: ecrAssets.Platform.LINUX_AMD64,
      exclude: ['.git', '.next', 'node_modules', 'infra/aws/cdk.out', 'infra/aws/node_modules', '.env', '.env.*', '!.env.example'],
    });

    const taskDefinition = new ecs.FargateTaskDefinition(this, 'WebTaskDefinition', {
      cpu: 1024,
      memoryLimitMiB: 2048,
      taskRole,
      executionRole,
    });
    const container = taskDefinition.addContainer('NextWeb', {
      image,
      containerName: 'cuentos-magicos-web',
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: 'web' }),
      environment: {
        NODE_ENV: 'production',
        PORT: '3000',
        HOSTNAME: '0.0.0.0',
        NEXT_TELEMETRY_DISABLED: '1',
        AWS_REGION: this.region,
        COGNITO_USER_POOL_ID: userPool.ref,
        COGNITO_CLIENT_ID: userPoolClient.ref,
        STORY_ART_BUCKET: storyArtBucket.bucketName,
        STORY_GENERATION_QUEUE_URL: generationQueue.queueUrl,
        TURNSTILE_ENFORCED: isProduction ? 'true' : 'false',
        AUTH_COOKIE_SECURE: certificateArn ? 'true' : 'false',
        APP_PUBLIC_URL: appUrl ?? '',
        PAYMENT_PROVIDER: 'recurrente',
      },
      secrets: {
        DATABASE_URL: ecs.Secret.fromSecretsManager(databaseSecret, 'DATABASE_URL'),
        DATABASE_SERVICE_URL: ecs.Secret.fromSecretsManager(serviceDatabaseSecret, 'DATABASE_SERVICE_URL'),
        HF_TOKEN: ecs.Secret.fromSecretsManager(aiSecret, 'HF_TOKEN'),
        HF_TEXT_MODEL: ecs.Secret.fromSecretsManager(aiSecret, 'HF_TEXT_MODEL'),
        HF_TEXT_PROVIDER: ecs.Secret.fromSecretsManager(aiSecret, 'HF_TEXT_PROVIDER'),
        HF_IMAGE_MODEL: ecs.Secret.fromSecretsManager(aiSecret, 'HF_IMAGE_MODEL'),
        HF_IMAGE_PROVIDER: ecs.Secret.fromSecretsManager(aiSecret, 'HF_IMAGE_PROVIDER'),
        HF_MODERATION_MODEL: ecs.Secret.fromSecretsManager(aiSecret, 'HF_MODERATION_MODEL'),
        RECURRENTE_SECRET_KEY: ecs.Secret.fromSecretsManager(recurrenteSecret, 'RECURRENTE_SECRET_KEY'),
        RECURRENTE_WEBHOOK_SECRET: ecs.Secret.fromSecretsManager(recurrenteSecret, 'RECURRENTE_WEBHOOK_SECRET'),
        RECURRENTE_BASIC_PRODUCT_ID: ecs.Secret.fromSecretsManager(recurrenteSecret, 'RECURRENTE_BASIC_PRODUCT_ID'),
        RECURRENTE_FAMILY_PREMIUM_PRODUCT_ID: ecs.Secret.fromSecretsManager(recurrenteSecret, 'RECURRENTE_FAMILY_PREMIUM_PRODUCT_ID'),
        RECURRENTE_PLUS_FAMILY_PRODUCT_ID: ecs.Secret.fromSecretsManager(recurrenteSecret, 'RECURRENTE_PLUS_FAMILY_PRODUCT_ID'),
        TURNSTILE_SECRET_KEY: ecs.Secret.fromSecretsManager(turnstileSecret, 'TURNSTILE_SECRET_KEY'),
        TURNSTILE_SITE_KEY: ecs.Secret.fromSecretsManager(turnstileSecret, 'TURNSTILE_SITE_KEY'),
      },
      healthCheck: {
        command: ['CMD-SHELL', "node -e \"fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\""],
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(5),
        retries: 3,
        startPeriod: cdk.Duration.seconds(60),
      },
      stopTimeout: cdk.Duration.seconds(30),
    });
    container.addPortMappings({ containerPort: 3000, protocol: ecs.Protocol.TCP });

    const migrationTaskDefinition = new ecs.FargateTaskDefinition(this, 'DatabaseMigrationTaskDefinition', {
      family: 'cuentos-magicos-' + props.stage + '-migration',
      cpu: 512,
      memoryLimitMiB: 1024,
      taskRole: migrationTaskRole,
      executionRole,
    });
    migrationTaskDefinition.addContainer('DatabaseMigration', {
      image,
      containerName: 'cuentos-magicos-migration',
      command: ['node', 'scripts/migrate-rds.mjs'],
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: 'migration' }),
      environment: {
        AWS_REGION: this.region,
        APPLICATION_DATABASE_SECRET_ARN: databaseSecret.secretArn,
        SERVICE_DATABASE_SECRET_ARN: serviceDatabaseSecret.secretArn,
      },
      secrets: {
        RDS_MASTER_USERNAME: ecs.Secret.fromSecretsManager(masterDatabaseSecret, 'username'),
        RDS_MASTER_PASSWORD: ecs.Secret.fromSecretsManager(masterDatabaseSecret, 'password'),
        RDS_MASTER_HOST: ecs.Secret.fromSecretsManager(masterDatabaseSecret, 'host'),
        RDS_MASTER_PORT: ecs.Secret.fromSecretsManager(masterDatabaseSecret, 'port'),
        RDS_MASTER_DATABASE: ecs.Secret.fromSecretsManager(masterDatabaseSecret, 'dbname'),
      },
    });

    const service = new ecs.FargateService(this, 'WebService', {
      cluster,
      taskDefinition,
      serviceName: 'cuentos-magicos-web-' + props.stage,
      desiredCount: isProduction ? 2 : 1,
      assignPublicIp: false,
      securityGroups: [applicationSecurityGroup],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
      healthCheckGracePeriod: cdk.Duration.seconds(90),
      enableExecuteCommand: false,
      propagateTags: ecs.PropagatedTagSource.SERVICE,
    });

    const loadBalancer = new elbv2.ApplicationLoadBalancer(this, 'ApplicationLoadBalancer', {
      vpc,
      internetFacing: true,
      loadBalancerName: 'cm-' + props.stage + '-alb',
      securityGroup: loadBalancerSecurityGroup,
    });
    if (certificateArn) {
      loadBalancerSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), 'HTTPS ingress');
      const certificate = acm.Certificate.fromCertificateArn(this, 'HttpsCertificate', certificateArn);
      const httpsListener = loadBalancer.addListener('HttpsListener', {
        port: 443,
        protocol: elbv2.ApplicationProtocol.HTTPS,
        certificates: [certificate],
        open: true,
      });
      httpsListener.addTargets('WebTargets', {
        port: 3000,
        protocol: elbv2.ApplicationProtocol.HTTP,
        targets: [service],
        healthCheck: {
          path: '/api/health',
          healthyHttpCodes: '200-299',
          interval: cdk.Duration.seconds(30),
          timeout: cdk.Duration.seconds(5),
          healthyThresholdCount: 2,
          unhealthyThresholdCount: 3,
        },
        deregistrationDelay: cdk.Duration.seconds(30),
      });
      loadBalancer.addListener('HttpRedirectListener', {
        port: 80,
        open: true,
        defaultAction: elbv2.ListenerAction.redirect({ protocol: 'HTTPS', port: '443', permanent: true }),
      });
    } else {
      loadBalancerSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'Temporary staging HTTP ingress');
      const httpListener = loadBalancer.addListener('HttpListener', { port: 80, open: true });
      httpListener.addTargets('WebTargets', {
        port: 3000,
        protocol: elbv2.ApplicationProtocol.HTTP,
        targets: [service],
        healthCheck: {
          path: '/api/health',
          healthyHttpCodes: '200-299',
          interval: cdk.Duration.seconds(30),
          timeout: cdk.Duration.seconds(5),
          healthyThresholdCount: 2,
          unhealthyThresholdCount: 3,
        },
        deregistrationDelay: cdk.Duration.seconds(30),
      });
    }

    const webAcl = new wafv2.CfnWebACL(this, 'WebAcl', {
      name: 'cuentos-magicos-' + props.stage + '-web-acl',
      scope: 'REGIONAL',
      defaultAction: { allow: {} },
      visibilityConfig: {
        cloudWatchMetricsEnabled: true,
        metricName: 'CuentosMagicos' + props.stage + 'WebAcl',
        sampledRequestsEnabled: true,
      },
      rules: [
        {
          name: 'AuthOtpRateLimit',
          priority: 5,
          action: { block: {} },
          statement: {
            rateBasedStatement: {
              limit: 30,
              aggregateKeyType: 'IP',
              scopeDownStatement: {
                byteMatchStatement: {
                  fieldToMatch: { uriPath: {} },
                  positionalConstraint: 'EXACTLY',
                  searchString: '/api/auth/login/start',
                  textTransformations: [{ priority: 0, type: 'NONE' }],
                },
              },
            },
          },
          visibilityConfig: {
            cloudWatchMetricsEnabled: true,
            metricName: 'AuthOtpRateLimit',
            sampledRequestsEnabled: true,
          },
        },
        {
          name: 'AWSManagedCommonRules',
          priority: 10,
          overrideAction: { none: {} },
          statement: { managedRuleGroupStatement: { vendorName: 'AWS', name: 'AWSManagedRulesCommonRuleSet' } },
          visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: 'CommonRules', sampledRequestsEnabled: true },
        },
        {
          name: 'AWSKnownBadInputs',
          priority: 20,
          overrideAction: { none: {} },
          statement: { managedRuleGroupStatement: { vendorName: 'AWS', name: 'AWSManagedRulesKnownBadInputsRuleSet' } },
          visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: 'KnownBadInputs', sampledRequestsEnabled: true },
        },
        {
          name: 'RateLimitPerIp',
          priority: 30,
          action: { block: {} },
          statement: { rateBasedStatement: { limit: 1800, aggregateKeyType: 'IP' } },
          visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: 'RateLimitPerIp', sampledRequestsEnabled: true },
        },
      ],
    });
    new wafv2.CfnWebACLAssociation(this, 'WebAclAssociation', {
      resourceArn: loadBalancer.loadBalancerArn,
      webAclArn: webAcl.attrArn,
    });

    const scaling = service.autoScaleTaskCount({
      minCapacity: isProduction ? 2 : 1,
      maxCapacity: isProduction ? 8 : 2,
    });
    scaling.scaleOnCpuUtilization('CpuScaling', {
      targetUtilizationPercent: 65,
      scaleInCooldown: cdk.Duration.seconds(180),
      scaleOutCooldown: cdk.Duration.seconds(60),
    });

    new cdk.CfnOutput(this, 'ApplicationUrl', {
      value: (certificateArn ? 'https://' : 'http://') + loadBalancer.loadBalancerDnsName,
      description: certificateArn
        ? 'ALB HTTPS endpoint. Configure final-domain DNS before cutover.'
        : 'Temporary staging HTTP endpoint only; production requires ACM TLS.',
    });
    new cdk.CfnOutput(this, 'DatabaseEndpoint', {
      value: database.instanceEndpoint.hostname,
      description: 'Private RDS endpoint; reachable only from application security group.',
    });
    new cdk.CfnOutput(this, 'CognitoUserPoolId', { value: userPool.ref });
    new cdk.CfnOutput(this, 'CognitoClientId', { value: userPoolClient.ref });
    new cdk.CfnOutput(this, 'StoryArtBucketNameOutput', { value: storyArtBucket.bucketName });
    new cdk.CfnOutput(this, 'GenerationQueueUrl', { value: generationQueue.queueUrl });
    new cdk.CfnOutput(this, 'ApplicationTaskRoleArn', { value: taskRole.roleArn });
    new cdk.CfnOutput(this, 'MigrationTaskDefinitionArn', { value: migrationTaskDefinition.taskDefinitionArn });
    new cdk.CfnOutput(this, 'MigrationClusterName', { value: cluster.clusterName });
    new cdk.CfnOutput(this, 'MigrationSecurityGroupId', { value: applicationSecurityGroup.securityGroupId });
    new cdk.CfnOutput(this, 'MigrationSubnetIds', {
      value: vpc.selectSubnets({ subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }).subnetIds.join(','),
    });

    cdk.Tags.of(this).add('Application', 'CuentosMagicos');
    cdk.Tags.of(this).add('Stage', props.stage);
    cdk.Tags.of(this).add('ManagedBy', 'AWS-CDK');
  }
}
