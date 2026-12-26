# ADR-001 — Plataforma de producción en AWS

- Estado: propuesta técnica aprobada para implementación; NO desplegada.
- Fecha: 2026-12-21.

## Decisión

La plataforma de producción se ejecutará en AWS. Vercel se conserva únicamente como entorno de transición y respaldo hasta completar la migración, reconciliar datos y validar el dominio definitivo.

| Capa | Decisión | Responsabilidad |
|---|---|---|
| Web y API | Amazon ECS Fargate detrás de Application Load Balancer | Next.js App Router en contenedor controlado |
| Identidad | Amazon Cognito User Pools | Acceso adulto por correo y código OTP; tokens verificados en servidor |
| Datos | Amazon RDS for PostgreSQL | Perfiles de adultos, perfiles infantiles mínimos, cuentos, personajes, actividades, progreso y pagos |
| Archivos | Amazon S3 privado + KMS | Ilustraciones; nunca hacer público el bucket |
| Trabajos | Amazon SQS + DLQ y worker independiente | Generación de cuentos/ilustraciones, reintentos e idempotencia |
| IA | Hugging Face Inference Providers / Endpoint dedicado | Adaptador server-only, modelo y proveedor configurables, sin claves en el navegador |
| Pagos | Recurrente | Checkout y webhooks firmados; idempotencia por evento |
| Secretos | AWS Secrets Manager | DB URL de aplicación, HF_TOKEN y credenciales Recurrente |
| Protección | AWS WAF, security groups, subredes privadas, KMS | Reducción de superficie de ataque |
| Operación | CloudWatch Logs/alarms, CloudTrail, ECS deployment circuit breaker | Observabilidad y recuperación |

## Por qué Fargate y no Amplify como runtime principal

La aplicación necesita controlar conexiones privadas a PostgreSQL, workers separados y procesos que no deben depender de una única petición HTTP. Amplify Hosting Compute aplica límites por invocación SSR; aunque una arquitectura completamente orientada a colas podría utilizarlo para el frontend, Fargate ofrece un límite operativo más claro para este backend. No se descarta usar un frontend estático/CDN más adelante, pero no se añade complejidad antes de medir carga y coste.

## Límites de confianza

1. El navegador no recibe HF_TOKEN, claves de Recurrente, credenciales PostgreSQL ni credenciales AWS.
2. Cognito autentica adultos. Los perfiles de menores son registros subordinados a una cuenta adulta; no son cuentas de acceso.
3. Toda consulta con datos de usuario se ejecuta bajo identidad verificada y políticas PostgreSQL. Las operaciones de sistema/billing se aíslan en funciones server-only con permisos mínimos.
4. Las ilustraciones se sirven con URLs firmadas de duración corta. El bucket tiene bloqueo de acceso público, cifrado y versionado.
5. La cola contiene identificadores de trabajo, no prompts completos ni nombres de menores. El worker obtiene el mínimo contexto autorizado desde PostgreSQL.
6. La IA recibe un seudónimo fijo en lugar del nombre real del menor. La personalización del nombre se aplica dentro de la aplicación después de la respuesta.
7. Los webhooks de Recurrente se verifican criptográficamente y el identificador externo del evento tiene restricción única.

## Hugging Face: consideración de privacidad

Hugging Face Inference Providers enruta las llamadas a proveedores de inferencia de terceros. El uso de su API no significa que la inferencia se ejecute dentro de la cuenta AWS. Por tanto:
- En las primeras pruebas sólo se usan prompts sintéticos y sin información identificable.
- El proveedor de texto y el de imágenes se fijan explícitamente por configuración; no se permite auto en producción.
- Antes de producción se verifica DPA, región de procesamiento, retención y tratamiento del proveedor subyacente.
- Si se exige que el contenido permanezca íntegramente dentro de AWS, se desplegarán pesos aprobados de Hugging Face en infraestructura propia (SageMaker o ECS/EC2 GPU) y se estimará su coste por separado.

## Controles de coste

La primera entrega debe ser pequeña, con límites de generación por plan, rate limits por cuenta, presupuesto de inferencia, alarmas de gasto y una cola con DLQ. El número de NAT Gateways, el tipo/HA de RDS y la capacidad Fargate se fijan tras medir tráfico y revisar presupuesto; esta plantilla no autoriza cargos ni crea recursos.

## Decisiones todavía bloqueadas

- No se conoce el dominio definitivo ni se ha emitido certificado ACM.
- La identidad AWS actualmente conectada es root; se exige un rol de despliegue dedicado con mínimo privilegio.
- El proyecto Supabase que podría contener los datos de producción no está disponible para la conexión actual.
- La selección definitiva de modelos depende de pruebas de calidad en español, seguridad, latencia, derechos comerciales y coste.
- La moderación infantil necesita un endpoint/modelo dedicado validado. La moderación por palabras clave no es suficiente para producción.
