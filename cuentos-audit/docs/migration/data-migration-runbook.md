# Runbook — Migración de datos y cuentas a AWS

- Estado: preparado para ejecución controlada; NO ejecutado.
- Regla principal: no borrar, sobrescribir ni desactivar el origen hasta cerrar la conciliación.

## Inventario verificado

| Fuente | Hallazgo de solo lectura | Implicación |
|---|---|---|
| Neon Cuentos-Magicos, rama main | Sólo esquema neon_auth; no aparecen tablas de aplicación | No es una fuente suficiente para migrar cuentas/contenido |
| Neon Cuentos-Magicos, rama preview | Esquema funcional presente; recuentos agregados de usuarios, cuentos, perfiles, ilustraciones, actividades, pagos y eventos = 0 | No contiene registros funcionales al momento de la auditoría |
| Neon Object Storage story-art en preview | Bucket privado; 0 objetos y 0 bytes observados | No aporta archivos de producción |
| Vercel cuentos-magicos-staging | Variables de producción aún incluyen referencias a Supabase; valores de secreto no fueron leídos | Supabase puede continuar siendo origen de producción |
| Supabase conectado | Sólo está visible un proyecto no relacionado (saas Project) | El proyecto referenciado por el repo no está autorizado en esta conexión |

El proyecto Supabase referenciado por la aplicación devolvió permission denied. Por eso NO se puede afirmar que producción no tenga datos y esta migración de usuarios/contenido no puede cerrarse todavía.

## Requisito de acceso al origen

Antes de extraer datos se necesita una de estas opciones:
1. Acceso autorizado de lectura al proyecto Supabase exacto de producción; o
2. Exportación completa y verificable de PostgreSQL, Auth y Storage, generada desde el propietario del proyecto.

No enviar contraseñas, API keys ni archivos con datos infantiles en el chat. Usar un canal seguro y temporal de transferencia.

## Secuencia segura

1. Congelar y registrar el commit del origen y el esquema.
2. Crear backup consistente de PostgreSQL y exportar usuarios Auth, metadatos mínimos y objetos Storage.
3. Generar manifiestos y hashes SHA-256 por archivo exportado; guardar el backup cifrado.
4. Mapear IDs de Auth a Cognito. No copiar hashes de contraseña a Cognito como si fueran reutilizables: planificar invitación/activación y restablecimiento de acceso, conservando el correo verificado sólo cuando el origen lo respalde.
5. Importar en una base AWS de staging con un mapa explícito source_user_id -> cognito_sub.
6. Migrar primero cuentas/perfiles, después cuentos/personajes, actividades/progreso, referencias de ilustraciones y finalmente entidades de pago.
7. Copiar objetos a S3 privado preservando una tabla de correspondencia source_key -> s3_key; validar tipo, tamaño y hash.
8. Comparar conteos por tabla, relaciones huérfanas, estados de suscripción, pagos/eventos, objetos y muestras no sensibles.
9. Hacer pruebas de login, permisos multiusuario y lectura de historial con cuentas sintéticas.
10. Ejecutar un corte controlado con ventana de solo lectura o doble escritura explícita; no hay doble escritura improvisada.
11. Mantener el origen intacto y accesible durante el periodo de reversión. Retirarlo sólo tras aceptación final.

## Criterios de aceptación

- 100% de los IDs fuente incluidos en un manifiesto, con destino o excepción documentada.
- Sin relaciones huérfanas; sin acceso cruzado entre familias.
- Conteos, hashes de objetos y estados de facturación conciliados.
- Usuarios reciben instrucciones claras para activar su acceso; no se comparte ni reutiliza un refresh token antiguo.
- Recurrente conserva referencias externas; eventos idempotentes no duplican renovaciones ni cambios de plan.
- El rollback vuelve a dirigir tráfico al origen sin borrar contenido migrado.

## Bloqueo actual

La base Neon inspeccionada no contiene registros de producto y el proyecto Supabase que podría ser el origen real no está disponible para esta conexión. No iniciar exportación ni importación hasta resolver el acceso.
