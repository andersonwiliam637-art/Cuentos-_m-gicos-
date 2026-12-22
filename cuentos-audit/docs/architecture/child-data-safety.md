# Protección de datos infantiles — requisitos de lanzamiento

Estos controles son requisitos de ingeniería; no constituyen una certificación legal ni una afirmación de cumplimiento normativo.

1. La cuenta de acceso pertenece al adulto responsable. No crear credenciales para menores.
2. Guardar sólo un apodo/alias, banda de edad e intereses no sensibles que sean imprescindibles.
3. No enviar email, teléfono, fecha de nacimiento completa, ID de cuenta, ni nombre real a proveedores de IA.
4. Sustituir los nombres en el prompt por un alias temporal y aplicar el nombre mostrado localmente después de recibir el resultado.
5. No enviar el historial familiar completo a un modelo; recuperar sólo el cuento/personaje mínimo requerido.
6. Aplicar moderación previa y posterior con un modelo dedicado, evaluado en español y para contenido infantil. Un filtro de expresiones regulares sólo es una capa auxiliar.
7. Si la moderación remota falla, no generar contenido hasta tener una decisión segura y trazable.
8. Separar el contexto de moderación del contenido personal; registrar códigos de riesgo, nunca el prompt completo.
9. Mantener consentimiento parental, borrado/exportación, retención, incidentes y contacto de privacidad como funciones explícitas del producto.
10. Antes de enviar datos a un proveedor externo, revisar región, subprocesadores, DPA, logging y retención del proveedor final. HF Router puede reenviar a terceros.

## Bloqueo para producción

No se ha elegido ni validado aún un endpoint de moderación infantil/multilingüe. El modelo de generación no debe actuar como única barrera de seguridad. Las pruebas de seguridad con datos reales de menores están prohibidas; usar fixtures sintéticos.
