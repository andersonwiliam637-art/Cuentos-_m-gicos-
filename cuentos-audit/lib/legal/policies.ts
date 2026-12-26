export const TERMS_VERSION = '2026-12-22-v1';
export const PRIVACY_VERSION = '2026-12-22-v1';

export const operatorDisclosure = [
  'Titular u operador legal: [PENDIENTE DE COMPLETAR]',
  'NIT: [PENDIENTE DE COMPLETAR]',
  'Domicilio para notificaciones: [PENDIENTE DE COMPLETAR]',
  'Correo para privacidad y soporte: [PENDIENTE DE COMPLETAR]',
];

export const termsSections = [
  { title: '1. Quién presta el servicio y aceptación', paragraphs: [
    ...operatorDisclosure,
    'Cuentos Mágicos es una plataforma digital de cuentos personalizados y actividades educativas para uso familiar. El titular legal que presta el servicio y sus datos de contacto deben identificarse en esta página antes de abrir el servicio al público.',
    'Al crear una cuenta, la persona adulta declara que ha leído y acepta estos términos y el Aviso de Privacidad. La cuenta está destinada exclusivamente a una persona adulta responsable; los niños no deben crear cuentas ni introducir datos directamente.',
  ]},
  { title: '2. Personas autorizadas y perfiles infantiles', paragraphs: [
    'La persona que abre la cuenta declara ser mayor de 18 años y ser padre, madre, tutor legal o contar con autorización suficiente para administrar los datos del menor. Esa persona es responsable de gestionar la cuenta, supervisar el uso y mantener seguros sus medios de acceso.',
    'Los perfiles infantiles deben utilizar un apodo y datos mínimos. No introduzcas nombre legal completo, dirección, centro educativo, teléfono, correo, fotografías, documentos, información médica ni datos de otros menores.',
  ]},
  { title: '3. Funciones y contenido generado por inteligencia artificial', paragraphs: [
    'La plataforma puede ofrecer cuentos, ilustraciones, actividades y seguimiento básico del aprendizaje. Parte del contenido se genera mediante sistemas automatizados de inteligencia artificial y puede contener errores, imprecisiones o resultados inesperados.',
    'El contenido es recreativo y educativo; no sustituye a docentes, evaluación profesional, atención médica, psicológica, jurídica ni supervisión adulta. La persona responsable debe revisar el contenido y acompañar al menor.',
    'La generación depende de la disponibilidad de proveedores externos, los límites del plan y los controles de seguridad. La plataforma puede bloquear solicitudes o resultados que no superen esos controles.',
  ]},
  { title: '4. Uso permitido y protección de terceros', paragraphs: [
    'No utilices la plataforma para cargar, copiar o divulgar información personal de terceros sin autorización. No solicites al sistema que contacte a menores, que revele información privada o que produzca contenido abusivo, sexual, violento, discriminatorio o peligroso.',
    'No compartas contraseñas, códigos de acceso, enlaces privados ni datos de pago. Notifica al operador si detectas un acceso no autorizado o contenido que pueda poner en riesgo a un menor.',
  ]},
  { title: '5. Cuentas, disponibilidad y seguridad', paragraphs: [
    'La persona titular debe proporcionar un correo bajo su control, verificarlo y mantenerlo actualizado. Podemos limitar temporalmente el acceso ante señales de abuso, fraude, vulneración de seguridad o incumplimiento de estos términos, procurando una revisión proporcional.',
    'Aplicamos controles técnicos y organizativos razonables, pero ningún sistema conectado a Internet puede garantizar riesgo cero. Informaremos los incidentes relevantes conforme a las obligaciones que resulten aplicables.',
  ]},
  { title: '6. Planes, precios y pagos', paragraphs: [
    'Los precios, límites, periodicidad, impuestos aplicables y condiciones de renovación deben mostrarse de forma clara antes de contratar. Los planes mostrados en la página son informativos mientras el checkout no esté habilitado y validado para el público.',
    'Cuando el pago esté activo, el cobro será procesado por el proveedor de pagos indicado en el checkout. Cuentos Mágicos no solicita ni debe almacenar el número completo de tarjeta o el código de seguridad. Cancelaciones, reembolsos y reclamos se tramitarán según las condiciones informadas y los derechos irrenunciables de la persona consumidora.',
  ]},
  { title: '7. Propiedad intelectual', paragraphs: [
    'La marca, diseño, software y materiales propios de Cuentos Mágicos están protegidos por las normas aplicables. La persona usuaria conserva los derechos que le correspondan sobre los datos y materiales que aporte, y autoriza su tratamiento únicamente para prestar las funciones solicitadas.',
    'El contenido generado por IA puede no ser exclusivo y puede presentar limitaciones de titularidad. No atribuyas a terceros derechos que no posees ni uses la plataforma para infringir derechos de autor, marcas o imagen.',
  ]},
  { title: '8. Privacidad, terceros y derechos', paragraphs: [
    'El tratamiento de datos se explica en el Aviso de Privacidad, que forma parte de estos términos. Entre los proveedores técnicos pueden intervenir AWS para alojamiento, autenticación y almacenamiento; Cloudflare para controles antiabuso; Hugging Face y el proveedor de inferencia seleccionado para funciones de IA; y Recurrente para pagos cuando esa función esté habilitada.',
    'Algunos proveedores pueden procesar información fuera de Guatemala. La lista, finalidad, ubicación y condiciones de cada proveedor deben mantenerse actualizadas en el Aviso de Privacidad y en el registro interno de encargados.',
  ]},
  { title: '9. Terminación y conservación', paragraphs: [
    'La persona titular puede solicitar cierre de cuenta y eliminación de los datos asociados mediante el canal de privacidad que se publique en esta página. Determinada información podrá conservarse durante el tiempo estrictamente necesario para obligaciones legales, resolver disputas, prevenir fraude o mantener respaldos sujetos a ciclos de eliminación.',
    'El cierre de cuenta no elimina los derechos que la persona usuaria tenga conforme a la legislación aplicable.',
  ]},
  { title: '10. Cambios y legislación', paragraphs: [
    'Publicaremos la versión y fecha de cualquier cambio sustancial y solicitaremos una nueva aceptación cuando corresponda. Los cambios no reducirán derechos irrenunciables reconocidos por la ley.',
    'Estos términos se interpretan conforme a las leyes de Guatemala, sin limitar derechos de consumidores, niños, niñas y adolescentes ni otras normas imperativas que resulten aplicables.',
    'Nada en estos términos constituye una renuncia a derechos irrenunciables ni excluye responsabilidades que legalmente no puedan excluirse.',
  ]},
];

export const privacySections = [
  { title: '1. Responsable y contacto', paragraphs: [
    ...operatorDisclosure,
    'Este aviso identifica qué información trata Cuentos Mágicos, para qué se utiliza, qué proveedores pueden intervenir y cómo solicitar acceso, corrección o eliminación. Los datos del titular legal y el canal de privacidad deben completarse antes de abrir el servicio al público.',
  ]},
  { title: '2. Datos que podemos tratar', paragraphs: [
    'Cuenta adulta: correo electrónico, identificador técnico de cuenta, estado de verificación, preferencias de cuenta y registros de seguridad necesarios.',
    'Perfil infantil: apodo, rango de edad, intereses generales elegidos por la persona adulta, cuentos y actividades generados y métricas básicas de progreso. No necesitamos el nombre legal, fecha exacta de nacimiento, dirección, fotografía, voz, centro educativo ni datos médicos del menor.',
    'Operación y seguridad: fecha de creación, eventos de autenticación, registros técnicos mínimos, errores y señales antiabuso. Los datos de facturación que administre el proveedor de pagos se rigen también por sus avisos.',
  ]},
  { title: '3. Finalidades', paragraphs: [
    'Utilizamos la información para crear y proteger cuentas, autenticar el correo, administrar perfiles familiares, generar cuentos y actividades solicitadas, guardar bibliotecas y progreso, aplicar límites del plan, atender soporte, procesar pagos cuando estén habilitados, detectar abuso y mantener la seguridad.',
    'No utilizamos perfiles infantiles para publicidad comportamental ni vendemos datos personales. No utilizamos los datos para fines incompatibles con los descritos sin publicar información y obtener la autorización que corresponda.',
  ]},
  { title: '4. Inteligencia artificial y minimización', paragraphs: [
    'Las funciones de IA pueden procesar instrucciones, temas, intereses generales, rango de edad y texto generado. El diseño procura sustituir el apodo elegido por un alias ficticio antes de enviar el prompt de cuento al modelo; el apodo se reintegra localmente. No introduzcas información personal ni sensible en instrucciones.',
    'Hugging Face sirve como puerta de acceso a modelos; la inferencia puede ejecutarse en proveedores externos seleccionados por modelo. El proveedor concreto, ubicación, retención y condiciones deben verificarse antes de habilitar cada modelo en producción. No se debe activar un endpoint cuyo tratamiento de datos no haya sido revisado.',
  ]},
  { title: '5. Proveedores y transferencias', paragraphs: [
    'AWS: alojamiento de la aplicación, base de datos, autenticación y almacenamiento de archivos, según la arquitectura que se despliegue.',
    'Cloudflare Turnstile: comprobación antiabuso; puede recibir señales técnicas de conexión y navegador.',
    'Hugging Face y proveedor de inferencia del modelo: procesamiento de prompts y resultados necesarios para generar texto, ilustraciones o moderar contenido.',
    'Recurrente: procesamiento de pagos y datos de transacción cuando el checkout esté habilitado. Los datos completos de tarjeta deben permanecer en el proveedor de pago.',
    'Estos proveedores pueden operar infraestructura fuera de Guatemala. Antes de producción se debe mantener una lista vigente de subencargados, revisar sus condiciones contractuales y de seguridad, limitar los datos transmitidos y evaluar las transferencias internacionales aplicables.',
  ]},
  { title: '6. Datos de terceros', paragraphs: [
    'No recopilamos deliberadamente bases de datos de terceros para enriquecer perfiles infantiles. No introduzcas información de otra persona, fotografías, listas de contactos, correos, teléfonos o contenido protegido sin autorización y una finalidad legítima.',
    'Si una persona adulta incorpora información de un tercero, declara que cuenta con las autorizaciones necesarias y que el contenido no vulnera derechos. Esta declaración no elimina la responsabilidad del operador ni convierte en lícito un tratamiento prohibido.',
  ]},
  { title: '7. Conservación y seguridad', paragraphs: [
    'Conservamos datos mientras la cuenta esté activa y durante el tiempo necesario para prestar el servicio, resolver reclamos, cumplir obligaciones aplicables y proteger la plataforma. Los registros de seguridad y respaldos deben tener períodos de conservación definidos en la configuración operativa y eliminarse al vencer esos períodos.',
    'Aplicamos control de acceso, autenticación, cifrado en tránsito y medidas de protección de almacenamiento y registros. El acceso interno debe limitarse por función y quedar sujeto a controles.',
  ]},
  { title: '8. Derechos y solicitudes', paragraphs: [
    'La persona adulta titular de la cuenta o quien acredite representación puede solicitar información sobre los datos asociados, corregirlos, actualizar preferencias, pedir su eliminación o retirar autorizaciones cuando corresponda, mediante el correo de privacidad que debe publicarse en los datos del responsable.',
    'La solicitud se verificará para evitar entregar o borrar información a una persona no autorizada. Algunas obligaciones legales o de seguridad pueden requerir conservar registros mínimos durante un plazo justificado.',
  ]},
  { title: '9. Menores de edad', paragraphs: [
    'La cuenta la administra una persona adulta. Antes de crear un perfil infantil, la persona adulta debe confirmar que es mayor de edad y que tiene autoridad para administrar esos datos, revisar el Aviso de Privacidad y reconocer el uso de proveedores técnicos y de IA.',
    'El diseño procura minimizar la identificación directa del menor, limitar los datos a apodo, edad aproximada e intereses generales y mantener la cuenta bajo control adulto. El interés superior, la dignidad y la privacidad de niños, niñas y adolescentes prevalecen sobre cualquier función del producto.',
  ]},
  { title: '10. Cambios y versión', paragraphs: [
    'Versión 2026-12-22-v1. Si cambiamos las finalidades, proveedores, datos tratados o transferencias de forma sustancial, actualizaremos este aviso y solicitaremos nueva aceptación cuando corresponda.',
    'Este aviso no reemplaza una revisión jurídica local ni autoriza tratamientos que la ley prohíba. La aceptación documenta lo informado y la decisión de la persona, pero no elimina derechos ni exonera al operador de sus deberes.',
  ]},
];
