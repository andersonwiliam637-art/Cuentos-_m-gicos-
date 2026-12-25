# Cuentos Mágicos

Plataforma educativa familiar para que un adulto responsable cree cuentos personalizados, personajes, ilustraciones y actividades de aprendizaje para niños.

## Estado

La rama aws/production-modernization prepara la arquitectura de destino y sustituye los proveedores de runtime de la rama de trabajo anterior por AWS y Hugging Face. No está desplegada en AWS y todavía no debe tratarse como producción verificada. Vercel permanece intacto como respaldo/staging.

La migración real de cuentas y datos está bloqueada hasta obtener acceso autorizado al proyecto Supabase que figura en la configuración de Vercel o una exportación completa de PostgreSQL, Auth y Storage. La rama Neon preview inspeccionada no tenía registros de aplicación; eso no demuestra que el origen histórico de producción esté vacío.

## Arquitectura objetivo

- Web/API: Next.js 15 App Router en Docker y Amazon ECS Fargate, detrás de Application Load Balancer.
- Identidad: Amazon Cognito User Pools. El acceso es para adultos responsables; los niños son perfiles subordinados, no usuarios de login.
- Datos: Amazon RDS PostgreSQL privado con políticas de Row Level Security (RLS).
- Archivos: Amazon S3 privado, cifrado con KMS, versionado y URLs firmadas de corta duración.
- Trabajos: Amazon SQS y Dead Letter Queue. El worker de generación independiente sigue siendo un requisito antes de habilitar el flujo asíncrono en producción.
- IA: Hugging Face Inference Providers o Endpoint dedicado; texto e imágenes usan proveedores/modelos explícitos. No hay claves en el navegador.
- Pagos: Recurrente, con firma de webhook y tratamiento transaccional/idempotente de eventos.
- Seguridad y operación: AWS WAF, IAM roles, Secrets Manager, CloudWatch y CloudTrail.

Detalle de decisiones en docs/architecture/adr-001-aws-runtime.md.

## Requisitos

- Node.js 24.x (la misma versión declarada en package.json, Dockerfile y CI).
- Docker para validar la imagen.
- AWS CDK 2 y una cuenta AWS con un rol de despliegue dedicado. No usar credenciales root.
- Una cuenta Hugging Face con token de inferencia autorizado y créditos/proveedor disponibles.
- Recurrente Sandbox para pruebas de pagos.
- Cuenta Cloudflare Turnstile y dominio/origen HTTPS antes de pruebas públicas.

## Desarrollo local

    npm install
    cp .env.example .env.local
    npm run dev

Configura los valores mínimos de Cognito, PostgreSQL, Hugging Face, S3 y Turnstile para las rutas que los necesiten. No guardes secretos reales en Git ni los compartas en un issue.

## Base de datos AWS

Los scripts de RDS son una adaptación de las migraciones funcionales previas:

1. rds/migrations/000_roles.sql crea los roles cm_app y cm_service, y las funciones de identidad PostgreSQL.
2. rds/migrations/001_application_schema.sql instala las tablas, restricciones, funciones de negocio y políticas RLS.

Sólo aplicar sobre una base RDS nueva y vacía, en staging, después de revisar el SQL y hacer snapshot. Ejecutarlos como administrador RDS; nunca sobre la base Neon/Supabase actual ni durante una migración de datos. La cuenta cm_app no debe tener permisos de bypass RLS. cm_service es exclusivamente servidor y nunca se entrega al navegador.

Las rutas de la aplicación validan el JWT de Cognito y establecen el app.user_id transaccional antes de consultar PostgreSQL. Los procesos privilegiados usan DATABASE_SERVICE_URL desde Secrets Manager. El rol cm_service tiene BYPASSRLS y queda reservado al servidor; cm_app no tiene BYPASSRLS. El ledger payment_intents conserva cada cobro y período por separado para que una renovación o un reembolso no sobrescriba el historial de la suscripción.

## Migración de cuentas y contenido

Consultar docs/migration/data-migration-runbook.md. No hay migración ejecutada. Se exige exportación autenticada y backup verificable del origen real, manifiestos y hashes de archivos, mapeo de IDs a Cognito y conciliación de pagos/objetos antes de redirigir usuarios. No copiar hashes de contraseña como si fueran compatibles con Cognito; planificar activación o restablecimiento de acceso.

## IA y privacidad infantil

La capa de IA usa lib/ai/huggingface.ts. Se requieren HF_TOKEN, modelo/proveedor explícitos para texto e imagen y HF_MODERATION_MODEL dedicado. El adaptador exige una respuesta válida del clasificador y falla cerrado si no está configurado o la respuesta es ambigua.

No enviar nombres reales, correos, teléfonos ni identificadores de niños a modelos. La generación de cuentos usa un alias genérico y reinserta el nombre elegido localmente. Hugging Face Inference Providers puede enrutar a proveedores externos; que la aplicación se aloje en AWS no significa que la inferencia ocurra dentro de AWS. Antes de producción se debe verificar subprocesador, región, retención y condiciones contractuales. Si se exige procesamiento únicamente en AWS, evaluar pesos autoalojados en SageMaker o infraestructura GPU dedicada.

La moderación basada en patrones es una defensa complementaria, no una garantía. Validar un modelo de seguridad multilingüe en español y contenido infantil con pruebas sintéticas/adversariales y revisión humana; no realizar pruebas con datos reales de menores.

## AWS CDK

La infraestructura está en infra/aws/. No se despliega por ejecutar los tests. ECS reutiliza el secreto existente `cuentos-magicos/huggingface`; el valor `HF_TOKEN` se inyecta como secreto y los nombres de modelos/proveedores se configuran como variables no sensibles.

    cd infra/aws
    npm install
    npx cdk synth -c stage=staging

La fase de producción exige un certificado ACM regional (certificateArn) y una URL HTTPS (appUrl). Antes de desplegar, revisar costes de NAT Gateways, ALB, RDS Multi-AZ, Fargate, WAF, KMS, Secrets Manager, logs e inferencia. Reemplazar todos los valores REPLACE_* de Secrets Manager y configurar los roles PostgreSQL de aplicación/servicio.

La cola SQS está provisionada en IaC, pero el worker y su consumidor aún deben terminarse y probarse antes de habilitar generación asíncrona en AWS. La ruta web actual no se debe presentar como ejecución por cola mientras no exista ese worker.

## Recurrente

RECURRENTE_SECRET_KEY, RECURRENTE_WEBHOOK_SECRET, los tres IDs de producto y APP_PUBLIC_URL son configuración de servidor. El checkout usa una clave idempotente por orden. Los webhooks validan firma Svix y procesan la persistencia de evento, orden y cambio de plan en una misma transacción.

El endpoint POST /api/billing/portal responde 501 intencionadamente: no se inventa una URL genérica de portal. El panel de gestión de plan debe desarrollarse contra los endpoints de suscripción de Recurrente que la cuenta tenga habilitados y probarse antes de vender planes recurrentes.

## Planes de producto

- Mágico Básico: Q99/mes, 1 perfil, 8 cuentos, 12 actividades y 3 ilustraciones mensuales.
- Familiar Premium: Q199/mes, hasta 3 perfiles, 20 cuentos, 30 actividades y 10 ilustraciones mensuales.
- Plus Familiar: Q349/mes, hasta 5 perfiles, 40 cuentos, 60 actividades y 20 ilustraciones mensuales.

Plus Familiar no es ilimitado. Las reservas mensuales se controlan desde PostgreSQL y no se acumulan.

## Verificación previa al lanzamiento

Ejecutar sólo al cerrar la implementación:

    npm install
    npm run typecheck
    npm run lint
    npm run build

Pruebas de aceptación: OTP Cognito y cierre/renovación de sesión; aislamiento RLS con dos familias; cuota/rate limit concurrente; moderación previa/posterior y fallos cerrados; generación de cuentos/actividades/ilustraciones; S3 URLs firmadas; Recurrente Sandbox (checkout pagado, rechazado, cancelado, reintento, evento duplicado, firma inválida); restauración de backup; y pruebas de accesibilidad/móvil.

## Bloqueos actuales de producción

1. Acceso autorizado o exportación del Supabase que podría contener los datos de producción.
2. Rol AWS de despliegue dedicado, no root, y revisión de presupuesto.
3. Dominio definitivo + ACM regional HTTPS.
4. Token HF con permiso de inferencia, créditos y proveedor/modelos aprobados; endpoint de moderación infantil validado en español.
5. Configurar credenciales Cognito/SES, Recurrente Sandbox, Turnstile y worker SQS.
