# Cuentos Mágicos AI v2

Aplicación educativa creativa infantil para cuentas administradas por adultos responsables.

## Estado de este paquete

Incluye correcciones de seguridad estática, RPCs con permisos reforzados, rate limiting para generación de cuentos y actividades, health check corregido y checkout/webhook de Recurrente. **No debe considerarse producción verificada hasta completar los pasos de despliegue y las pruebas de sandbox descritas abajo.**

## Requisitos

- Node.js 26.x (la versión indicada por el proyecto).
- Proyecto Neon, con ramas aisladas para pruebas y producción.
- Cuenta Recurrente verificada, tres productos de suscripción mensual configurados (Básico, Familiar Premium y Plus Familiar), llave de API y signing secret de webhook.
- API key de OpenAI y límites de gasto configurados.
- URL HTTPS pública.

## Instalación

```bash
npm install
cp .env.example .env.local
npm run typecheck
npm run lint
npm run build
```

Configura `.env.local` con valores reales; nunca commits secretos.

## Neon

La aplicación activa utiliza **Neon Auth + Neon Data API + PostgreSQL en Neon**. La rama aislada de pruebas es la base de datos de Preview; no uses la rama de producción para ensayos.

Variables necesarias en el entorno correspondiente:

- `NEON_AUTH_BASE_URL`: endpoint de autenticación Neon, solo servidor.
- `NEON_DATA_API_URL`: endpoint privado/servidor de Neon Data API.
- `NEXT_PUBLIC_NEON_DATA_API_URL`: endpoint público de Neon Data API, según la configuración de Neon.
- `DATABASE_URL`: conexión PostgreSQL, exclusivamente servidor.
- `NEXT_PUBLIC_APP_URL`: URL canónica de la aplicación.

El navegador se comunica con Neon Auth mediante el endpoint same-origin `/api/auth/*`; no se deben exponer credenciales de PostgreSQL al cliente.

### Archivo histórico de Supabase

La carpeta `legacy/supabase-archive/` conserva únicamente el **archivo histórico de migraciones y referencia**. No forma parte de la conexión activa de la aplicación y sus scripts no deben ejecutarse contra Neon ni contra producción.

El paquete oficial `@neon/neon-js/supabase` es el adaptador de compatibilidad de Neon para su Data API; no conecta con el servicio Supabase. Los adaptadores propios de la aplicación viven en `lib/neon/`.

El esquema activo de Neon se mantiene en `neon/migrations/001_neon_schema.sql`. Antes de aplicar cambios, usar una rama de prueba, revisar el diff SQL y confirmar las políticas de acceso, cuotas, funciones RPC y almacenamiento. Nunca aplicar una migración a producción a ciegas.

## Recurrente

Configura `PAYMENT_PROVIDER=recurrente`, `RECURRENTE_SECRET_KEY`, `RECURRENTE_WEBHOOK_SECRET`, `RECURRENTE_BASIC_PRODUCT_ID`, `RECURRENTE_FAMILY_PREMIUM_PRODUCT_ID`, `RECURRENTE_PLUS_FAMILY_PRODUCT_ID` y `NEXT_PUBLIC_APP_URL`.

Registra en Recurrente el webhook `https://TU-DOMINIO/api/recurrente/webhook` y guarda su signing secret como `RECURRENTE_WEBHOOK_SECRET`. Primero usar Sandbox. Confirma los payloads de checkout y de suscripción en la cuenta real antes de habilitar cobros live.

El endpoint de portal de facturación devuelve 501 deliberadamente: no debe aparentar que existe un portal de cliente que aún no está integrado. La activación inicial de plan depende de un webhook `intent.succeeded` correlacionado al checkout persistido. La renovación/cancelación de suscripciones debe verificarse con los eventos concretos de la cuenta antes de comercializar planes recurrentes.

## Pruebas de aceptación antes de producción

- `npm install`, `npm run typecheck`, `npm run lint`, `npm run build` sin errores.
- Login, cierre, renovación y expiración de sesión.
- Dos usuarios no pueden leer, editar ni borrar datos ajenos.
- Cuotas concurrentes de cuentos y rate limit fallan de forma segura.
- Moderación y casos adversariales para entrada y salida de IA.
- Recurrente Sandbox: checkout exitoso, cancelado, fallido, webhook con firma inválida, duplicado y retrasado.
- Confirmar que el plan nunca se activa por la URL de retorno del navegador, solo por webhook firmado.
- Verificar backups, logs sin contenido infantil/secretos, alertas, política de privacidad y términos.

## Seguridad infantil

La moderación basada en patrones es solo una defensa básica, no una garantía de seguridad. Antes de abrir a menores, completar evaluación adversarial, revisar privacidad y retención de datos, y obtener revisión legal aplicable.

## Planes mensuales y cupos de IA

- Mágico Básico: Q99/mes, 1 perfil, 8 cuentos, 12 actividades y 3 ilustraciones al mes.
- Familiar Premium: Q199/mes, hasta 3 perfiles, 20 cuentos, 30 actividades y 10 ilustraciones al mes.
- Plus Familiar: Q349/mes, hasta 5 perfiles, 40 cuentos, 60 actividades y 20 ilustraciones al mes.

El plan Plus Familiar incluye acceso a todas las herramientas disponibles, pero no ofrece generación ilimitada. La migración 009 incorpora reservas mensuales atómicas para controlar las generaciones desde PostgreSQL y el límite de perfiles infantiles. Los cupos se reinician al comenzar cada mes calendario y no se acumulan.
