# Cuentos Mágicos

Producto familiar educativo para que una persona adulta responsable cree cuentos, personajes, ilustraciones y actividades de aprendizaje.

## Una sola plataforma oficial

- **Producción:** AWS, en la región `us-east-1`.
- **Única dirección pública prevista:** `https://cuentos.ingenieroai.pro`.
- **Repositorio de despliegue actual:** rama `aws/production-modernization`.
- **Runtime:** Next.js 15 en Docker sobre ECS Fargate, detrás de Application Load Balancer y AWS WAF.
- **Datos:** PostgreSQL privado en Amazon RDS, con roles separados y políticas RLS.
- **Identidad:** Amazon Cognito con códigos de acceso por correo para adultos responsables; los niños son perfiles internos, no cuentas de login.
- **Archivos:** Amazon S3 privado, KMS, versionado y URLs firmadas de corta duración.
- **IA:** Hugging Face Inference Providers, con modelos/proveedores fijados explícitamente.
- **Correo:** Amazon SES.
- **Seguridad:** IAM/OIDC, Secrets Manager, WAF, CloudWatch y CloudTrail.

Vercel queda como un despliegue de vista previa heredado, no como una segunda aplicación ni como punto de acceso para clientes. No se debe anunciar ni usar otra URL como producción. La aplicación AWS todavía no está desplegada, por lo que el dominio oficial no debe darse por operativo hasta completar el despliegue, DNS y pruebas reales.

## Qué no forma parte de esta versión

- **Neon y Supabase no son bases de datos activas.** Sus antiguos scripts SQL se guardan en `legacy/neon-archive/` y `legacy/supabase-archive/` sólo como referencia. No ejecutar esos scripts contra RDS.
- **Upstash Redis y QStash no se conectan a Cuentos Mágicos.** El Redis existente `managerws-redis` pertenece a ManagerWS.
- **No se provisiona SQS ni un worker en esta primera versión.** La generación se ejecuta de forma síncrona en la API autenticada. Un sistema asíncrono sólo se añadirá cuando haya un consumidor implementado y probado.
- **Los pagos de Recurrente están deshabilitados en el lanzamiento inicial.** No se usan secretos ni IDs de producto de otra aplicación. El checkout seguirá devolviendo “no configurado” hasta registrar los productos y credenciales propios de Cuentos Mágicos.

## Base de datos AWS

Los únicos scripts ejecutables de la base están en `rds/migrations/`:

1. `000_roles.sql`: crea los roles `cm_app` y `cm_service`, además de funciones de identidad PostgreSQL.
2. `001_application_schema.sql`: instala tablas, restricciones, funciones de negocio y políticas RLS.
3. `002_payment_intents_and_entitlements.sql`: crea el libro de movimientos y períodos de pago, preparado para activar cobros después.
4. `003_guardian_consent_audit.sql`: conserva evidencia mínima de consentimiento y administración adulta.

El pipeline ejecuta estas migraciones sobre el RDS nuevo antes de refrescar las tareas web. Nunca ejecutar estos archivos sobre una base histórica. El rol `cm_app` no tiene `BYPASSRLS`; `cm_service` es exclusivo del servidor y nunca se entrega al navegador.

### Datos históricos

No se ha ejecutado ninguna migración de usuarios ni de cuentos. La rama Neon `preview` inspeccionada no tenía registros de aplicación, pero el antiguo proyecto Supabase no pudo verificarse con el acceso disponible; por tanto, no se afirma que el origen histórico esté vacío.

Antes de mover datos reales se necesita una exportación autenticada de PostgreSQL, Auth y Storage, junto con un manifiesto de archivos y hashes. No copiar hashes de contraseña a Cognito como si fueran compatibles. Si el producto anterior nunca tuvo usuarios ni contenido que conservar, la puesta en marcha puede ser una base nueva; esa condición debe confirmarse antes de descartar cualquier origen histórico.

## IA y privacidad infantil

La capa de IA vive en `lib/ai/huggingface.ts`. El token `HF_TOKEN` se importa desde el secreto AWS ya existente `cuentos-magicos/huggingface`; los nombres de modelos y proveedores se fijan en la infraestructura, no en el navegador.

- Texto: `deepseek-ai/DeepSeek-V4.1-Flash` mediante `deepinfra`.
- Ilustraciones: `black-forest-labs/FLUX.1-schnell` mediante `fal-ai`.
- Moderación: `Horizon-Labs/content-safety-guard-small` mediante `hf-inference`.

La generación de cuentos usa un alias y no envía al modelo nombres reales, correos, teléfonos ni identificadores de menores. Hugging Face puede enrutar inferencia a proveedores externos; que la web se aloje en AWS no significa que la inferencia ocurra dentro de AWS. Antes de aceptar usuarios reales hay que verificar permisos/licencias del modelo, disponibilidad y créditos del proveedor, subprocesadores, región y retención. La moderación es una capa, no una garantía de seguridad infantil: se requieren pruebas adversariales sintéticas, monitoreo y vía de escalamiento humano.

## Acceso, correo y Turnstile

Cognito utiliza códigos de un solo uso por correo y SES como proveedor de entrega. El remitente de producción es `no-reply@ingenieroai.pro`.

El widget Turnstile existente de Cuentos Mágicos debe autorizar el hostname `cuentos.ingenieroai.pro`. La clave pública y el secreto se guardan en AWS Secrets Manager, en:

`cuentos-magicos/production/turnstile`

El secreto debe contener las propiedades `TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET_KEY`. El workflow comprueba que existan valores reales antes de desplegar. El backend valida mediante Siteverify y compara el hostname con `cuentos.ingenieroai.pro`; si Turnstile no está configurado, el registro público falla cerrado.

## AWS y despliegue

La infraestructura se define en `infra/aws/` y se despliega manualmente por GitHub Actions mediante OIDC. No utilizar claves AWS permanentes ni credenciales root para desplegar.

- Cuenta AWS dedicada: `358122645390`.
- Región: `us-east-1`.
- Stack único: `CuentosMagicos-production`.
- Certificado ACM emitido: `e5ca6fcc-4834-4ab6-9377-5c87891d45fd`.
- URL pública: `https://cuentos.ingenieroai.pro`.

El stack exporta `LoadBalancerDnsName`; el registro DNS del hostname debe apuntar a ese ALB desde el proveedor DNS autoritativo. Route 53 no tiene una zona alojada para `ingenieroai.pro` en la cuenta AWS inspeccionada y la conexión Cloudflare actual no ve esa zona, así que el proveedor DNS debe confirmarse antes del cambio de registro.

La base de datos usa un secreto administrativo generado por RDS. La tarea de migración crea los usuarios de aplicación/servicio y escribe las URLs de conexión restringidas en Secrets Manager; la tarea web nunca recibe el secreto maestro.

### Costos

La arquitectura de alta disponibilidad usa RDS Multi-AZ, dos NAT Gateways, ALB, Fargate, WAF, KMS, Secrets Manager y registros. Estos servicios generan cargos recurrentes incluso con poco tráfico. Revisar la estimación mensual en AWS Pricing Calculator antes de ejecutar el workflow de producción. No despachar el workflow hasta aprobar el gasto estimado y verificar los secretos obligatorios.

## Configuración local

Requiere Node.js 24.x, Docker y dependencias de `package.json`.

```bash
npm ci
cp .env.example .env.local
npm run typecheck
npm run lint
npm run build
```

No guardar secretos reales en Git.

## Estado de lanzamiento

Comprobado en CI: instalación limpia, typecheck, lint, build y síntesis CDK. La infraestructura aún no está desplegada. Para declarar producción operativa faltan:

1. Autorizar el uso del widget Turnstile existente para `cuentos.ingenieroai.pro` y guardar sus credenciales en AWS Secrets Manager.
2. Confirmar si hay datos históricos que migrar desde el antiguo origen o si se inicia con una base vacía.
3. Confirmar el proveedor DNS autoritativo y apuntar el hostname al ALB que creará el stack.
4. Verificar que el token Hugging Face tiene acceso/licencia al modelo de imagen y créditos del proveedor.
5. Revisar y aprobar el gasto mensual de AWS.
6. Ejecutar el workflow manual y completar registro OTP, creación/lectura de cuentos, aislamiento entre cuentas, recuperación de sesión y revisión de seguridad.

No afirmar que Cuentos Mágicos está en producción hasta que la URL oficial, registro real, persistencia y generación hayan superado las pruebas end-to-end.
