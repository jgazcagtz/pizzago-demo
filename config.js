/* ============================================================
   PizzaGo! — CONFIGURACIÓN DE MARCA (white-label)
   ------------------------------------------------------------
   ¿Compraste el sistema? Este es el ÚNICO archivo que necesitas
   tocar para ponerlo a tu gusto. Cambia nombre, colores, logo,
   moneda y eslogan — tienda, panel y landing se actualizan solos.

   Colores: cualquier formato CSS válido (#hex, rgb, hsl…).
   Logo:    ruta relativa o URL absoluta (cuadrada, ~512px).
   ============================================================ */
'use strict';

const BRAND = {
  name: "PizzaGo!",                    // nombre comercial (sin "!")
  tagline: {
    es: "Pizza artesanal, lista en minutos",
    en: "Artisan pizza, ready in minutes",
    pt: "Pizza artesanal, pronta em minutos"
  },
  logo: "assets/logo.jpg",             // tu logotipo
  favicon: "assets/logo.jpg",

  // Paleta — primario y acento tiñen botones, insignias y degradados
  colors: {
    primary: "#FF6B35",                // color principal de la marca
    primaryDark: "#D84310",            // hover / énfasis
    accent: "#FFA723"                  // degradados y detalles
  },

  currency: { code: "MXN", symbol: "$", position: "before" }, // position: before | after

  // Datos de contacto por defecto (el panel admin los sobrescribe)
  whatsapp: "5215512345678",
  instagram: "",                       // ej. "pizzago" → @pizzago en el footer

  chat: { endpoint: "https://agent.pizzago.online/chat" },

  // Producto/landing (raíz del sitio)
  landing: {
    url: "https://pizzago.online",     // tu sitio de ventas
    email: "agent@pizzago.online",    // contacto comercial
    whatsapp: "",                     // teléfono comercial confirmado; vacío usa email
    priceNote: "SaaS con suscripción · licencia de código con pago único"
  }
};

function platformContact(message = '') {
  const phone = String(BRAND.landing?.whatsapp ?? BRAND.whatsapp ?? '').replace(/\D/g, '');
  const usable = /^\d{10,15}$/.test(phone) && !['5215512345678', '525533355687'].includes(phone);
  const email = BRAND.landing?.email || 'agent@pizzago.online';
  return {
    label: usable ? 'WhatsApp' : 'Email',
    href: usable ? 'https://wa.me/' + phone + '?text=' + encodeURIComponent(message)
      : 'mailto:' + email + '?subject=' + encodeURIComponent('Consulta sobre PizzaGo') + '&body=' + encodeURIComponent(message)
  };
}

/* ------------------------------------------------------------
   Aplicación automática de la marca — no editar
   ------------------------------------------------------------ */
(function applyBrand() {
  const root = document.documentElement;
  const c = BRAND.colors;

  // recalcula tonos derivados del primario
  root.style.setProperty('--primary', c.primary);
  root.style.setProperty('--primary-600', c.primaryDark);
  root.style.setProperty('--primary-700', c.primaryDark);
  root.style.setProperty('--secondary', c.accent);
  root.style.setProperty('--gradient-brand',
    `linear-gradient(135deg, ${c.accent} 0%, ${c.primary} 55%, ${c.primaryDark} 100%)`);

  // sombra de marca coherente con el primario
  const hex = c.primary.replace('#', '');
  const r = parseInt(hex.substr(0, 2), 16) || 255,
        g = parseInt(hex.substr(2, 2), 16) || 107,
        b = parseInt(hex.substr(4, 2), 16) || 53;
  root.style.setProperty('--shadow-brand', `0 8px 20px rgba(${r}, ${g}, ${b}, .35)`);

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = c.primary;

  const fav = document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]');
  fav.forEach(l => { l.href = BRAND.favicon; });

  document.title = document.title.replace('PizzaGo!', BRAND.name);

  document.addEventListener('DOMContentLoaded', () => {
    // <span data-brand-name> en cualquier página toma el nombre
    document.querySelectorAll('[data-brand-name]').forEach(el => {
      el.textContent = BRAND.name;
    });
    document.querySelectorAll('[data-brand-logo]').forEach(el => {
      el.src = BRAND.logo; el.alt = BRAND.name;
    });
    document.querySelectorAll('[data-brand-tagline]').forEach(el => {
      const lang = ['es', 'en', 'pt'].includes(document.documentElement.lang) ? document.documentElement.lang : 'es';
      el.textContent = BRAND.tagline[lang];
    });
  });
})();
