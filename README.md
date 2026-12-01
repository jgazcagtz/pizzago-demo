# PizzaGo — tiendas y pedidos para restaurantes

PizzaGo ofrece una tienda de recogida por restaurante, menú y sucursales, carrito, pedidos, panel de administración, informes, asistente de pedidos y conexión con Telegram. La plataforma también vende licencias prepagadas y una distribución del código fuente. Contacto: [agent@pizzago.online](mailto:agent@pizzago.online).

Se conserva HTML/CSS/JavaScript sin framework, Firebase Authentication/Firestore, funciones Node.js 24 en Vercel y los proveedores de IA Cerebras/DeepSeek. No se ha añadido un sistema de reparto ni facturación recurrente.

## Arquitectura

- `index.html` / `index_en.html` / `index_pt.html`: sitio comercial trilingüe (ES/EN/PT), compras de plataforma y solicitudes de contacto. `blog/`: contenido SEO.
- `tienda.html`, `script.js`, `styles.css`: tienda demo o tienda de un restaurante mediante `?store=<uid>`.
- `admin.html`, `admin.js`, `admin.css`: administración por propietario, personal de demo y administrador de plataforma.
- `core.js`: moneda, fechas y vigencia compartidas; `config.js`: marca pública.
- `api/route.js`: una función consolidada que conserva las rutas públicas `/api/*`.
- `server/`: controladores de checkout, integraciones, webhooks, IA, Telegram, leads y descargas.
- `lib/`: contratos de catálogo, pagos, autenticación, Firestore, cifrado, límites y plazos.
- `firestore.rules` / `firestore.indexes.json`: aislamiento, permisos y consultas.
- `tools/`, `tests/`: desarrollo local, distribución, migración y verificaciones.

El chat comercial flotante utiliza un servicio externo configurado en `BRAND.chat.endpoint`. Ese servicio no forma parte del servidor de IA para restaurantes ni se incluye en la licencia de código.

## Pedidos y licencias

El servidor calcula productos, opciones, cantidades, sucursal y precios antes de crear un checkout duradero. El estado de pago es independiente de la preparación o entrega. Los cobros de restaurantes usan sus cuentas conectadas; PizzaGo recibe sus propias ventas de plataforma, sin comisión añadida sobre los pedidos.

PayPal, Stripe y Mercado Pago requieren credenciales, cuenta, moneda y pruebas verificadas. Los proveedores incompletos permanecen deshabilitados con una explicación. Efectivo y enlaces externos requieren confirmación auditada de cobro. No constituyen pagos confirmados automáticamente.

Los propietarios verifican su correo antes de crear una tienda. La prueba dura 30 días; los planes comprados duran 30 o 365 días, sin renovación automática. La renovación extiende la vigencia desde la fecha posterior entre la expiración actual y el canje. Los administradores conservan códigos legítimos anteriores. La página de configuración es informativa y no concede permisos.

## Desarrollo y verificación

Con Node.js 24 y Python 3.10+ instalados:

```sh
npm ci
# Crear .env.local a partir de .env.example con configuración de pruebas.
npm start
npm test
npm run test:rules
npm run test:payments
npm run verify
npm run build
```

Las pruebas de Firestore necesitan Java 21 y usan proyectos demo del emulador. El servidor local carga `.env.local`: si se configura con una base real, las API pueden escribir datos reales. Las claves privadas se guardan únicamente en variables de servidor o documentos privados cifrados.

La carpeta pública se construye con una lista explícita. El ZIP comercial también usa una lista permitida y un manifiesto SHA-256; se incluye solamente en la función de descarga autenticada. `python make-source-zip.py --check` verifica que coincida con las fuentes.

## Cupones: estado privado y migración (2026-10-04)

Los contadores de uso y las identidades de canje (`redeemedBy`) ya no viven en el documento público de la tienda: el servidor los mantiene en documentos privados `couponState/{tenantId:CODE}` con reservas atómicas al iniciar el checkout y contabilización en el mismo commit que crea el pedido (`lib/coupons.js`). `store.promos` conserva solo definiciones y el panel escribe cupones/tarjetas mediante `/api/checkout` (acción `promos`) con CAS del servidor; las reglas rechazan escrituras directas de `promos` desde cualquier cliente.

Sobre una instalación existente, antes de publicar las reglas nuevas:

```sh
node tools/migrate-coupon-state.mjs --project <id>           # simulación: revisa el plan
node tools/migrate-coupon-state.mjs --project <id> --apply   # copia uso legado a privado y limpia campos públicos
```

La herramienta es idempotente, requiere emulator o credenciales de servicio del proyecto elegido y no crea reservas para checkouts en vuelo (límites documentados en su encabezado). Sin migrar, el servidor sigue sembrando el uso legado como lectura de solo compatibilidad.

## Instalación y publicación

- [Instalación independiente](docs/INSTALL.md)
- [Configuración y activación de pagos](docs/PAYMENTS-SETUP.md)
- [Evidencia, migración y límites de la publicación](docs/RELEASE.md)
- [Pruebas de navegador aisladas](docs/BROWSER-CHECKS.md)

Antes de migrar una instalación existente, selecciona explícitamente el proyecto, conserva copias restringidas y ejecuta el modo de simulación. No publiques reglas sobre proyectos compartidos sin revisarlas. No presentes pruebas unitarias ni un botón deshabilitado como evidencia de pagos o accesos sociales verificados en producción.
