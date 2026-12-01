/* ============================================================
   scroll-fx.js — cinematografía por scroll para la landing ("/")
   Aislado y removible: junto con scroll-fx.css forma la capa sfx.
   Contrato de mejora progresiva:
     · Si este archivo no corre (o algo falla a mitad de construcción)
       se deshacen los cambios y la página queda exactamente como antes.
     · prefers-reduced-motion → no se inicializa nada.
     · Solo se animan transform/opacity; el scroll se lee en pasivo y
       las medidas se cachean (cero layout thrashing dentro del rAF).
   Estructura: motor (pistas con progreso suavizado 0→1) + módulos por
   sección, cada uno con su entrada en la pila de demolición.
   ============================================================ */
(() => {
    'use strict';

    const rm = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (rm.matches || !window.requestAnimationFrame || !('IntersectionObserver' in window)) return;

    const html = document.documentElement;
    const DESK = window.matchMedia('(min-width: 1024px)');
    /* Escenas sticky de #how: además de escritorio exigen altura cómoda.
       En pantallas cortas (p.ej. 1280×400) la escena no cabe junto al nav
       sticky y el paso 4/medidor quedan fuera del viewport → flujo normal. */
    const TALL = window.matchMedia('(min-height: 600px)');
    const FINE = window.matchMedia('(hover: hover) and (pointer: fine)');
    let vw = window.innerWidth;
    let vh = window.innerHeight;

    /* Textos de la capa cinematográfica en el idioma de la landing
       (la capa vive en ES/EN/PT; los decorativos con palabras se traducen). */
    const LANG = ({ en: 'en', pt: 'pt' }[html.lang] || 'es');
    const L = {
        es: {
            term: ['instalando tienda y panel… <span class="ok">ok</span>', 'deploy listo en 42s <span class="ok">✓</span>'],
            ticket: 'Menú publicado <em>· tienda en vivo ✓</em>',
            states: ['Instalando el sitio…', 'Conectando la base…', 'Poniendo tu marca…', '¡Listo para vender!']
        },
        en: {
            term: ['installing store &amp; panel… <span class="ok">ok</span>', 'deploy ready in 42s <span class="ok">✓</span>'],
            ticket: 'Menu published <em>· store live ✓</em>',
            states: ['Installing the site…', 'Connecting the database…', 'Setting your brand…', 'Ready to sell!']
        },
        pt: {
            term: ['instalando loja e painel… <span class="ok">ok</span>', 'deploy pronto em 42s <span class="ok">✓</span>'],
            ticket: 'Menu publicado <em>· loja no ar ✓</em>',
            states: ['Instalando o site…', 'Conectando o banco…', 'Aplicando sua marca…', 'Pronto para vender!']
        }
    }[LANG];

    /* ---------- utilidades ---------- */
    const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
    const norm = (p, a, b) => clamp((p - a) / (b - a || 1), 0, 1);
    const easeOut = t => 1 - Math.pow(1 - t, 3);
    const easeOutBack = t => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
    const topOf = el => el.getBoundingClientRect().top + (window.scrollY || 0);
    const make = (tag, cls, htmlStr) => {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (htmlStr != null) el.innerHTML = htmlStr;
        return el;
    };

    /* Rendimiento: en render por software cada escritura de estilo distinta
       re-rasteriza la capa. Cuantizando (redondeo) y saltando los valores
       repetidos, el 90% de los frames no tocan el estilo en absoluto y el
       movimiento sigue percibiéndose suave. */
    const q = (v, step) => Math.round(v / step) * step;
    const stableStyle = (el, prop) => {
        let last = '\u0000';
        return val => { if (val !== last) { last = val; el.style.setProperty(prop, val); } };
    };
    const stableText = el => {
        let last = '\u0000';
        return val => { if (val !== last) { last = val; el.textContent = val; } };
    };

    /* Divide un titular en palabras conservando <em>/<b> anidados.
       Devuelve los span .sfx-w en orden de lectura. */
    function splitWords(root) {
        if (root.classList.contains('sfx-words')) return [];
        const words = [];
        const walk = node => {
            [...node.childNodes].forEach(child => {
                if (child.nodeType === 3) {
                    const frag = document.createDocumentFragment();
                    child.textContent.split(/(\s+)/).forEach(part => {
                        if (!part) return;
                        if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
                        const s = document.createElement('span');
                        s.className = 'sfx-w';
                        s.textContent = part;
                        frag.appendChild(s);
                        words.push(s);
                    });
                    node.replaceChild(frag, child);
                } else if (child.nodeType === 1 && !child.classList.contains('sfx-w')) {
                    walk(child);
                }
            });
        };
        walk(root);
        words.forEach((w, i) => w.style.setProperty('--i', i));
        root.classList.add('sfx-words');
        return words;
    }

    /* Contador: anima el número preservando prefijo/sufijo y restaura
       el texto original al terminar. El cronómetro arranca cuando el
       elemento ENTRA al viewport (entrada tardía = animación completa). */
    function countUp(el) {
        const original = el.textContent;
        const m = original.match(/^([^0-9]*)([\d.,]+)([\s\S]*)$/);
        if (!m) return;
        const target = parseFloat(m[2].replace(/,/g, ''));
        if (!Number.isFinite(target)) return;
        const grouping = m[2].includes(',');
        const fmt = n => m[1] + (grouping ? Math.round(n).toLocaleString('en-US') : String(Math.round(n))) + m[3];
        let alive = true;
        let t0 = 0;
        const dur = 1150;
        const tick = now => {
            if (!alive) return;
            if (!t0) t0 = now;                       /* el tiempo corre desde la 1ª foto */
            const k = clamp((now - t0) / dur, 0, 1);
            el.textContent = fmt(target * easeOut(k));
            if (k < 1) requestAnimationFrame(tick); else el.textContent = original;
        };
        const obs = new IntersectionObserver(entries => {
            if (entries.some(e => e.isIntersecting)) { obs.disconnect(); requestAnimationFrame(tick); }
        }, { threshold: .4 });
        obs.observe(el);
        cleanups.push(() => { obs.disconnect(); alive = false; el.textContent = original; });
    }

    /* ---------- motor: pistas con progreso suavizado ----------
       Una pista = { node?, top, len, cur, measure()?, update(p) }.
       node null → siempre activa (fondos, mascota). Con node, la pista
       se salta cuando su sección está fuera de viewport ±1pantalla. */
    const tracks = [];
    const undo = [];     // demolición del DOM, LIFO
    const cleanups = []; // observers y temporizadores
    const measureHooks = []; // geometría cacheada (rects solo en fase de medida)

    function addTrack(node, update, measure) {
        const t = { node: node || null, top: 0, len: 1, cur: 0, update, measure: measure || null };
        tracks.push(t);
        return t;
    }

    function measureAll() {
        vw = window.innerWidth; vh = window.innerHeight;
        tracks.forEach(t => t.measure && t.measure());
        measureHooks.forEach(fn => { try { fn(); } catch (_) { } });
    }

    /* ---------- módulos ---------- */

    /* Fondo en capas (parallax de documento) + barra de progreso del nav */
    function buildBackdrop() {
        const bg = make('div', 'sfx-bg',
            '<div class="sfx-blob b1"></div><div class="sfx-blob b2"></div><div class="sfx-dots"></div>');
        bg.setAttribute('aria-hidden', 'true');
        document.body.prepend(bg);
        undo.push(() => bg.remove());

        const nav = document.getElementById('nav');
        let prog = null;
        if (nav) {
            prog = make('div', 'sfx-navprog');
            prog.setAttribute('aria-hidden', 'true');
            nav.appendChild(prog);
            undo.push(() => prog.remove());
        }
        const blob1 = bg.children[0], blob2 = bg.children[1], dots = bg.children[2];
        const setB1 = stableStyle(blob1, 'transform'), setB2 = stableStyle(blob2, 'transform'), setDots = stableStyle(dots, 'transform');
        const setProg = prog ? stableStyle(prog, 'transform') : null;
        let docLen = 1;
        const t = addTrack(null, () => {
            const p = clamp(window.scrollY / docLen, 0, 1);
            setB1('translate3d(0,' + q(-70 * p, 2) + 'px,0)');
            setB2('translate3d(' + q(-44 * p, 2) + 'px,' + q(96 * p, 2) + 'px,0)');
            setDots('translate3d(0,' + q(46 * p, 2) + 'px,0)');
            if (setProg) setProg('scaleX(' + (q(p, .002)).toFixed(3) + ')');
        }, () => { docLen = Math.max(1, html.scrollHeight - vh); });
        t.measure();
    }

    /* Hero: entrada coreografiada, palabras, sol, ingredientes, tilt del mock */
    function buildHero() {
        const hero = document.querySelector('.hero');
        if (!hero) return;
        const wrap = hero.querySelector('.wrap');
        const h1 = hero.querySelector('h1');
        const preview = hero.querySelector('.preview');

        const sun = make('div', 'sfx-sun');
        sun.setAttribute('aria-hidden', 'true');
        hero.prepend(sun);

        const shapes = [
            { cls: 'sfx-pep',  style: 'left:6%;top:16%;--s:46px;--t:8.5s;--dx:14px;--dy:-20px;--dr:9deg',   f: .22 },
            { cls: 'sfx-leaf', style: 'right:9%;top:22%;--s:36px;--t:10s;--dx:-12px;--dy:-16px;--dr:-11deg', f: .3 },
            { cls: 'sfx-slice',style: 'left:14%;bottom:12%;--s:70px;--t:9.5s;--dx:10px;--dy:-12px;--dr:6deg', f: .16 },
            { cls: 'sfx-pep',  style: 'right:16%;bottom:20%;--s:34px;--t:7.8s;--dx:-16px;--dy:12px;--dr:-8deg', f: .26 },
            { cls: 'sfx-leaf', style: 'left:44%;top:6%;--s:26px;--t:11s;--dx:12px;--dy:10px;--dr:10deg',     f: .34 }
        ].map(cfg => {
            const outer = make('div', 'sfx-shape ' + cfg.cls, '<i class="drift"></i>');
            outer.setAttribute('aria-hidden', 'true');
            outer.style.cssText = cfg.style;
            outer.dataset.f = cfg.f;
            hero.prepend(outer);
            return outer;
        });
        undo.push(() => { sun.remove(); shapes.forEach(s => s.remove()); });

        if (h1) splitWords(h1);
        hero.querySelectorAll('.pv-stat b').forEach(countUp);

        const setWrap = wrap ? stableStyle(wrap, 'transform') : null;
        const setSun = stableStyle(sun, 'transform'), setSunO = stableStyle(sun, 'opacity');
        const shapeSetters = shapes.map(s => stableStyle(s, 'transform'));
        const shapeF = shapes.map(s => parseFloat(s.dataset.f));

        /* Geometría cacheada en la fase de medida: dentro del rAF nadie
           llama getBoundingClientRect (las escrituras de transform del frame
           anterior invalidarían la lectura → layout thrashing). */
        const cursorDoc = () => ({ x: (pcx + 1) * .5 * vw, y: (window.scrollY || 0) + (pcy + 1) * .5 * vh});

        /* CTAs magnéticos (solo puntero fino): atracción sutil hacia el
           cursor con retorno por inercia; la entrada vive en el contenedor,
           así que el transform inline de cada botón no compite con ella. */
        const magnets = FINE.matches
            ? [...hero.querySelectorAll('.hero-cta .btn')].map(btn => {
                const set = stableStyle(btn, 'transform');
                let tx = 0, ty = 0, g = { x: 0, y: 0, w: 0 };
                measureHooks.push(() => { const r = btn.getBoundingClientRect(); g = { x: r.left + r.width / 2, y: r.top + r.height / 2 + (window.scrollY || 0), w: r.width }; });
                undo.push(() => { btn.style.transform = ''; });
                return () => {
                    if (!g.w) return;
                    const c = cursorDoc();
                    const dx = c.x - g.x, dy = c.y - g.y;
                    const dist = Math.hypot(dx, dy), R = 120;
                    const f = dist < R ? 1 - dist / R : 0;
                    tx += (dx * f * .16 - tx) * .2;
                    ty += (dy * f * .16 - ty) * .2;
                    set('translate3d(' + q(tx, .5) + 'px,' + q(ty, .5) + 'px,0)');
                };
            })
            : [];

        const heroTrack = addTrack(hero, p => {
            const y = window.scrollY;
            if (setWrap) setWrap('translate3d(0,' + q(-y * .16, 2) + 'px,0) scale(' + q(1 - p * .035, .005).toFixed(3) + ')');
            setSun('translate(-50%,-50%) rotate(' + q(y * .035 + pcx * 5, .75) + 'deg) scale(' + q(1 - p * .14, .01).toFixed(2) + ')');
            setSunO(q(0.8 * (1 - p), .04).toFixed(2));
            shapes.forEach((s, i) => {
                shapeSetters[i]('translate3d(' + q(pcx * (5 + i * 2), 1) + 'px,' + q(-y * shapeF[i] + pcy * 4, 2) + 'px,0)');
            });
            magnets.forEach(m => m());
        });
        const measureHero = () => { heroTrack.top = topOf(hero); heroTrack.len = Math.max(1, hero.offsetHeight - vh * .2); };
        heroTrack.measure = measureHero;
        undo.push(() => { if (wrap) wrap.style.transform = ''; });

        /* decoraciones del hero se pausan cuando la sección sale de vista */
        const heroIdle = new IntersectionObserver(es => es.forEach(e => hero.classList.toggle('sfx-hero-off', !e.isIntersecting)), { rootMargin: '80px' });
        heroIdle.observe(hero);
        cleanups.push(() => { heroIdle.disconnect(); hero.classList.remove('sfx-hero-off'); });

        /* entrada escalonada: primero pinta el estado inicial, luego entra */
        const enterDelay = DESK.matches ? 1 : .55;   /* móvil: entradas compactas */
        const t1 = setTimeout(() => hero.classList.add('sfx-enter'), 40);
        const t2 = setTimeout(() => { h1 && h1.classList.add('in'); }, 460 * enterDelay);
        cleanups.push(() => { clearTimeout(t1); clearTimeout(t2); hero.classList.remove('sfx-enter'); });

        /* el tilt 3D del mock lo toma el motor cuando la entrada ya terminó */
        if (preview) {
            const t3 = setTimeout(() => {
                preview.style.transition = 'none';
                const setPv = stableStyle(preview, 'transform');
                const tilt = addTrack(hero, p => {
                    setPv('perspective(1200px) rotateX(' + q(7 * p - pcy * 2.2, .3) + 'deg) rotateY(' + q(pcx * 3.2, .3) + 'deg) translate3d(0,' + q(-window.scrollY * .1, 2) + 'px,0)');
                });
                /* geometría PROPIA (antes reutilizaba la del hero-track y su
                   progreso quedaba clavado: top 0, len 1) */
                tilt.measure = () => { tilt.top = heroTrack.top; tilt.len = heroTrack.len; };
            }, 1750 * enterDelay);
            cleanups.push(() => {
                clearTimeout(t3);
                preview.style.transition = '';
                preview.style.transform = '';
            });
        }
    }

    /* #features: pista horizontal dentro del scroll vertical (desktop) */
    function buildFeatures() {
        const sec = document.getElementById('features');
        if (!sec) return;
        const wrap = sec.querySelector('.wrap');
        const head = sec.querySelector('.sec-head');
        const grid = sec.querySelector('.grid-3');
        if (!wrap || !grid) return;

        if (!DESK.matches) { /* móvil: solo stagger sobre el reveal existente */
            [...grid.children].forEach((c, i) => { c.style.transitionDelay = (i % 4) * 60 + 'ms'; });
            undo.push(() => [...grid.children].forEach(c => { c.style.transitionDelay = ''; }));
            return;
        }

        const cards = [...grid.children];
        cards.forEach(c => c.classList.remove('reveal'));

        /* capas de palabras monumentales construidas con el contenido real */
        const titles = cards.map(c => (c.querySelector('h3') || { textContent: '' }).textContent.trim().toUpperCase()).filter(Boolean);
        const words2 = ['PIZZA', 'DELIVERY', 'IA', 'PAGOS', 'TIENDA', 'SUCURSALES'];
        const r1 = make('div', 'sfx-wordsrow r1', titles.concat(titles).map(w => '<span>' + w + '</span>').join(''));
        const r2 = make('div', 'sfx-wordsrow r2', words2.concat(words2, words2).map(w => '<span>' + w + '</span>').join(''));
        /* solo lo decorativo se oculta al árbol de accesibilidad:
           las tarjetas reales (11) permanecen expuestas. */
        r1.setAttribute('aria-hidden', 'true');
        r2.setAttribute('aria-hidden', 'true');

        /* Dos carriles escalonados en vez de una pista de 11 fichas:
           mismo contenido, la mitad de scroll pineado. */
        const laneA = make('div', 'sfx-lane a');
        const laneB = make('div', 'sfx-lane b');
        const half = Math.ceil(cards.length / 2);
        cards.forEach((c, i) => (i < half ? laneA : laneB).appendChild(c));

        const stage = make('div', 'sfx-hstage');
        const viewport = make('div', 'sfx-hviewport');
        viewport.append(r1, r2, laneA, laneB); /* full-bleed, fuera del .wrap */
        stage.append(wrap, viewport);          /* .wrap queda solo con el encabezado */
        sec.append(stage);
        grid.classList.add('sfx-track');
        sec.classList.add('sfx-h');
        if (head) splitWords(head.querySelector('h2') || head);

        undo.push(() => {
            sec.classList.remove('sfx-h');
            grid.classList.remove('sfx-track');
            grid.style.transform = '';
            sec.style.height = '';
            sec.append(wrap);      /* primero rescata wrap+grid del stage… */
            wrap.append(grid);
            cards.forEach(c => { c.style.transform = ''; c.classList.add('reveal', 'in'); grid.appendChild(c); });
            stage.remove();        /* …y después elimina el andamiaje */
        });

        const depths = [14, -9, 5];
        let geomA = [], geomB = [], dA = 1, dB = 1;
        const setA = stableStyle(laneA, 'transform'), setB = stableStyle(laneB, 'transform');
        const setR1 = stableStyle(r1, 'transform'), setR2 = stableStyle(r2, 'transform');
        const cardSetA = cards.slice(0, half).map(c => stableStyle(c, 'transform'));
        const cardSetB = cards.slice(half).map(c => stableStyle(c, 'transform'));
        const moveLane = (set, x, geom, cardSets, shift) => {
            set('translate3d(' + q(x, .5) + 'px,0,0)');
            const xq = q(x, .5);
            /* viento de velocidad: la pista se inclina un pelo contra el scroll */
            const skew = q(clamp(velS * -.05, -1.3, 1.3) * shift, .2).toFixed(1);
            geom.forEach((g, i) => {
                const cx = g.left + xq + g.w / 2;
                const d = clamp((cx - vw / 2) / vw, -1, 1);
                const ty = depths[(i + (shift < 0 ? 1 : 0)) % 3] + d * -24 * shift;
                cardSets[i]('translateY(' + q(ty, 1) + 'px) rotate(' + q(d * 3.2, .2) + 'deg) skewX(' + skew + 'deg) scale(' + q(1 - Math.abs(d) * .04, .004).toFixed(3) + ')');
            });
        };
        const t = addTrack(sec, p => {
            const x = -p * dA;
            setR1('translate3d(' + q(x * .52, 1) + 'px,0,0)');
            setR2('translate3d(' + q(x * .3 - 160, 1) + 'px,0,0)');
            moveLane(setA, x, geomA, cardSetA, 1);
            moveLane(setB, -p * dB * .92, geomB, cardSetB, -1);
        });
        t.measure = () => {
            dA = Math.max(1, laneA.scrollWidth - vw + 44);
            dB = Math.max(1, laneB.scrollWidth - vw + 44);
            const len = Math.max(dA, dB);
            sec.style.height = Math.round(len + vh * .55) + 'px';
            t.top = topOf(sec); t.len = len;
            geomA = cards.slice(0, half).map(c => ({ left: c.offsetLeft, w: c.offsetWidth }));
            geomB = cards.slice(half).map(c => ({ left: c.offsetLeft, w: c.offsetWidth }));
        };
    }

    /* #how: conmutador sticky de escenas + batería metafórica (desktop) */
    function buildHow() {
        const sec = document.getElementById('how');
        if (!sec) return;
        const wrap = sec.querySelector('.wrap');
        const how = sec.querySelector('.how');
        const gridEl = sec.querySelector('.how-grid');
        const h2 = how && how.querySelector('h2');
        const steps = how ? [...how.querySelectorAll('.how-step')] : [];
        if (!wrap || !how || !gridEl || !steps.length) return;

        if (!DESK.matches || !TALL.matches) { /* móvil o pantalla corta: riel de progreso + paso activo, sin sticky */
            const rail = make('div', 'sfx-howrail', '<i></i>');
            rail.setAttribute('aria-hidden', 'true');
            how.prepend(rail);
            undo.push(() => rail.remove());
            const setFill = stableStyle(rail.firstElementChild, 'transform');
            let lastIdx = -1;
            const t = addTrack(sec, p => {
                setFill('scaleY(' + q(p, .01).toFixed(2) + ')');
                const idx = Math.min(3, Math.floor(p * 4));
                if (idx !== lastIdx) {
                    lastIdx = idx;
                    steps.forEach((s, i) => s.classList.toggle('sfx-glow', i === idx));
                }
            });
            t.measure = () => { t.top = topOf(sec); t.len = Math.max(1, sec.offsetHeight - vh * .55); };
            return;
        }

        const scenesHtml = [
            /* 1 · terminal que despliega el proyecto */
            '<div class="term"><div class="term-bar"><i></i><i></i><i></i></div><div class="term-body">' +
            '<span class="tl"><b>$</b> pizzago create mi-pizzeria</span>' +
            '<span class="tl">' + L.term[0] + '</span>' +
            '<span class="tl">' + L.term[1] + '</span>' +
            '<div class="term-deploy"><small>publicando…</small><div class="bar"><i></i></div></div>' +
            '</div></div>',
            /* 2 · consola de conexión (base de datos en vivo) */
            '<div class="fb">' +
            '<div class="fb-card"><h4>Proyecto</h4>' +
            '<div class="fb-row"><span>Tienda online</span><span class="sw"><i></i></span></div>' +
            '<div class="fb-row"><span>Base de datos</span><span class="sw"><i></i></span></div>' +
            '<div class="fb-row"><span>Reglas seguras</span><span class="sw"><i></i></span></div>' +
            '<div class="fb-ok">Conexión verificada ✓</div></div>' +
            '<div class="fb-card"><h4>Datos en vivo</h4>' +
            '<svg class="db" viewBox="0 0 120 96" width="86" height="70">' +
            '<ellipse class="ring" cx="60" cy="22" rx="34" ry="10" fill="none" stroke="#43D17C" stroke-width="2"/>' +
            '<ellipse class="ring r2" cx="60" cy="22" rx="34" ry="10" fill="none" stroke="#43D17C" stroke-width="2"/>' +
            '<ellipse class="ring r3" cx="60" cy="22" rx="34" ry="10" fill="none" stroke="#43D17C" stroke-width="2"/>' +
            '<path d="M26 22v50a34 12 0 0 0 68 0V22" fill="rgba(67,209,124,.12)" stroke="#2E8B57" stroke-width="3"/>' +
            '<ellipse cx="60" cy="22" rx="34" ry="10" fill="#211B14" stroke="#2E8B57" stroke-width="3"/></svg>' +
            '<div class="fb-ok">Pedidos en tiempo real</div></div></div>',
            /* 3 · editor de marca */
            '<div class="bedit">' +
            '<div class="palette"><h4>Tu marca</h4>' +
            '<div class="swatch" style="background:#FF6B35"></div>' +
            '<div class="swatch s2" style="background:#F5A623"></div>' +
            '<div class="swatch s3" style="background:#15743F"></div></div>' +
            '<div class="shop"><div class="awning"></div>' +
            '<div class="sign"><span class="sfx-c1">La Pizzería</span><span class="sfx-c2">La Pizzería</span></div>' +
            '<div class="shop-row"><i></i><i></i><i></i></div></div></div>',
            /* 4 · menú POS cargándose */
            '<div class="pos"><div class="pos-grid">' +
            [120, 180, 240, 150, 90, 210].map(price =>
                '<div class="tile"><span class="pz"></span><small>$' + price + '</small></div>').join('') +
            '</div><div class="ticket">' + L.ticket + '</div></div>'
        ];

        const stage = make('div', 'sfx-stage');
        stage.setAttribute('aria-hidden', 'true');
        const scenes = scenesHtml.map(h => { const sc = make('div', 'sfx-scene', h); stage.appendChild(sc); return sc; });

        const cols = make('div', 'sfx-howcols');
        const stepsBox = make('div', 'sfx-steps');
        const meter = make('div', 'sfx-meter m0',
            '<div class="sfx-batt"><span class="seg"><i></i></span><span class="seg"><i></i></span><span class="seg"><i></i></span><span class="seg"><i></i></span></div>' +
            '<span class="sfx-batt-label"><b>0%</b> <span>Instalando el sitio…</span></span>');
        meter.setAttribute('aria-hidden', 'true');
        steps.forEach(s => stepsBox.appendChild(s)); /* nodos originales intactos */
        stepsBox.appendChild(meter);                /* el medidor vive en la columna izquierda */
        cols.append(stepsBox, stage);
        how.appendChild(cols);
        how.classList.add('sfx-how');
        sec.classList.add('sfx-how-sec');
        if (h2) splitWords(h2);

        const gridParent = gridEl.parentNode, gridNext = gridEl.nextSibling;
        gridEl.remove();
        sec.append(how); /* el sticky necesita la sección (alta) como contenedor */

        undo.push(() => {
            sec.classList.remove('sfx-how-sec');
            how.classList.remove('sfx-how');
            sec.style.height = '';
            how.style.transform = '';
            how.style.borderRadius = '';
            if (navEl) navEl.classList.remove('sfx-navdark');
            steps.forEach(s => { s.classList.remove('active', 'done'); s.style = ''; });
            steps.forEach(s => gridEl.appendChild(s));
            gridParent.insertBefore(gridEl, gridNext);
            wrap.appendChild(how);
            meter.remove();
            cols.remove();
        });

        const segs = [...meter.querySelectorAll('.seg i')];
        const segSet = segs.map(s => stableStyle(s, 'transform'));
        const setPct = stableText(meter.querySelector('.sfx-batt-label b'));
        const stateEl = meter.querySelector('.sfx-batt-label span:not(b)');
        const states = L.states;
        let lastIdx = -1, h2Shown = false;

        /* Apertura cinematográfica: la tarjeta redondeada del diseño base
           se convierte en el mundo full-bleed. Se pinta el estado inicial
           YA (antes de entrar en rango) para que nunca haya un salto. */
        const navEl = document.getElementById('nav');
        const setHowT = stableStyle(how, 'transform');
        const setHowR = stableStyle(how, 'border-radius');
        let navDark = false;
        const introState = p => {
            if (p < .17) {
                const k = easeOut(norm(p, 0, .13));
                setHowT('scale(' + q(.93 + .07 * k, .005).toFixed(3) + ')');
                setHowR(q(34 - 34 * k, 2) + 'px');
            } else {
                setHowT('none');
                setHowR('0px');
            }
        };

        const t = addTrack(sec, p => {
            introState(p);
            const idx = Math.min(3, Math.floor(p * 4));
            if (idx !== lastIdx) {
                lastIdx = idx;
                steps.forEach((s, i) => {
                    s.classList.toggle('active', i === idx);
                    s.classList.toggle('done', i < idx);
                });
                scenes.forEach((sc, i) => sc.classList.toggle('active', i === idx));
                meter.className = 'sfx-meter m' + idx;
                stateEl.textContent = states[idx];
            }
            segs.forEach((seg, i) => { segSet[i]('scaleY(' + q(clamp(p * 4 - i, 0, 1), .02).toFixed(2) + ')'); });
            setPct(Math.round(p * 100) + '%');
            if (!h2Shown && p > .02) { h2Shown = true; if (h2) h2.classList.add('in'); }
        });
        t.measure = () => {
            sec.style.height = Math.round(vh * 3.4) + 'px';
            t.top = topOf(sec); t.len = Math.max(1, vh * 2.4);
            /* estado inicial exacto también fuera de rango y tras resize */
            introState(clamp(((window.scrollY || 0) - t.top) / t.len, 0, 1));
        };
        t.measure();

        /* Nav consciente de la escena: oscuro mientras la tarjeta oscura
           vive físicamente debajo del nav. Pista SIEMPRE activa (node null)
           porque un salto instantáneo de scroll no pasaría por el rango de
           la pista how y dejaría el nav en el estado anterior. */
        const navT = addTrack(null, () => {
            if (!navEl) return;
            const yy = window.scrollY;
            const wantDark = yy > navT.top - 70 && yy < navT.top + navT.len + 60;
            if (wantDark !== navDark) {
                navDark = wantDark;
                navEl.classList.toggle('sfx-navdark', wantDark);
            }
        });
        navT.measure = () => { navT.top = t.top; navT.len = t.len; };
        navT.measure();
    }

    /* Entradas con carácter (pricing / faq / contacto) + flotación del pricing */
    function buildFloaters() {
        const touched = [];
        const stagger = (els, step, mod) => els.forEach((el, i) => {
            el.style.transitionDelay = ((mod ? i % mod : i) * step) + 'ms';
            touched.push(el);
        });

        const plans = [...document.querySelectorAll('.price-grid .plan')];
        stagger(plans, 110);

        const faqBox = document.querySelector('.faq');
        const faqItems = [...document.querySelectorAll('.faq details')];
        const leadForm = document.getElementById('lead-form');
        const fields = [...document.querySelectorAll('.lead-form .f')];
        if (faqBox) faqBox.classList.remove('reveal'); /* los items stagger roban el protagonismo */
        faqItems.forEach(d => d.classList.add('reveal'));
        stagger(faqItems, 55);
        if (leadForm) leadForm.classList.remove('reveal');
        fields.forEach(f => f.classList.add('reveal'));
        stagger(fields, 70, 3);

        /* Estos elementos reciben .reveal DESPUÉS de que el observer inline
           de la landing tomó su instantánea (DOMContentLoaded corre antes de
           que esta capa se cargue): si nadie los observa quedan en opacity 0
           para siempre. Esta capa observa a los suyos. */
        const io = new IntersectionObserver(es => es.forEach(e => {
            if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
        }), { threshold: .12 });
        faqItems.forEach(d => io.observe(d));
        fields.forEach(f => io.observe(f));
        cleanups.push(() => io.disconnect());

        document.querySelectorAll('.sec-head h2').forEach(h => splitWords(h));

        undo.push(() => {
            touched.forEach(el => { el.style.transitionDelay = ''; });
            faqItems.forEach(d => d.classList.remove('reveal', 'in'));
            fields.forEach(f => f.classList.remove('reveal', 'in'));
            if (faqBox) faqBox.classList.add('reveal', 'in');
            if (leadForm) leadForm.classList.add('reveal', 'in');
        });

        /* flotación sutil del bloque de precios ligada a su progreso */
        const priceGrid = document.querySelector('.price-grid');
        const pricingSec = document.getElementById('pricing');
        if (priceGrid && pricingSec && DESK.matches) {
            const setGrid = stableStyle(priceGrid, 'transform');
            const t = addTrack(pricingSec, p => {
                setGrid('translate3d(0,' + q(Math.sin(p * Math.PI) * -12, 1) + 'px,0)');
            });
            t.measure = () => { t.top = topOf(pricingSec); t.len = Math.max(1, pricingSec.offsetHeight - vh * .5); };
            undo.push(() => { priceGrid.style.transform = ''; });
        }
    }

    /* Final: zoom infinito hacia el CTA */
    function buildFinale() {
        const sec = document.querySelector('.final');
        if (!sec) return;
        const wrap = sec.querySelector('.wrap');
        const h2 = sec.querySelector('h2');
        const p = sec.querySelector('p');
        const cta = sec.querySelector('.btn');
        if (!wrap || !h2) return;

        if (!DESK.matches) { /* móvil: revelado escalonado + halo de aterrizaje */
            splitWords(h2);
            const glow = make('div', 'sfx-fglow');
            glow.setAttribute('aria-hidden', 'true');
            sec.prepend(glow);
            undo.push(() => glow.remove());
            const io = new IntersectionObserver(es => es.forEach(e => {
                if (e.isIntersecting) {
                    e.target.classList.add('in');
                    if (e.target === cta) glow.classList.add('on');
                    io.unobserve(e.target);
                }
            }), { threshold: .3 });
            [h2, p, cta].forEach(el => el && (el.classList.contains('sfx-words') || el.classList.add('reveal'), io.observe(el)));
            if (cta) cta.style.transitionDelay = '260ms';
            cleanups.push(() => io.disconnect());
            undo.push(() => {
                [p, cta].forEach(el => el && el.classList.remove('reveal', 'in'));
                if (cta) cta.style.transitionDelay = '';
            });
            return;
        }

        wrap.classList.remove('reveal');
        const words = splitWords(h2);
        const stage = make('div', 'sfx-zstage');
        const rays = make('div', 'sfx-rays');
        rays.setAttribute('aria-hidden', 'true');
        const frames = [0, 1, 2, 3].map(() => {
            const f = make('div', 'sfx-zframe');
            f.setAttribute('aria-hidden', 'true');
            stage.appendChild(f);
            return f;
        });
        const copy = make('div', 'sfx-zcopy');
        copy.append(h2, p, cta);
        stage.append(rays, copy);
        sec.append(stage);
        sec.classList.add('sfx-zsec');

        undo.push(() => {
            sec.classList.remove('sfx-zsec', 'sfx-land');
            sec.style.height = '';
            wrap.append(h2, p, cta);
            wrap.classList.add('reveal', 'in');
            if (p) { p.style.opacity = ''; p.style.transform = ''; }
            if (cta) { cta.style.opacity = ''; cta.style.transform = ''; }
            sec.append(wrap);
            stage.remove();
        });

        let landed = false;
        /* magnetismo del CTA final compuesto con el zoom (solo puntero fino) */
        const MAG = FINE.matches;
        let mTx = 0, mTy = 0, ctaG = { x: 0, y: 0, w: 0 };
        measureHooks.push(() => {
            if (!cta) return;
            const r = cta.getBoundingClientRect();
            ctaG = { x: r.left + r.width / 2, y: r.top + r.height / 2 + (window.scrollY || 0), w: r.width };
        });
        const setRays = stableStyle(rays, 'transform');
        const frameSet = frames.map(f => ({ t: stableStyle(f, 'transform'), o: stableStyle(f, 'opacity') }));
        const wordSet = words.map(w => ({ t: stableStyle(w, 'transform'), o: stableStyle(w, 'opacity') }));
        const setP = p ? { o: stableStyle(p, 'opacity'), t: stableStyle(p, 'transform') } : null;
        const setCta = cta ? { o: stableStyle(cta, 'opacity'), t: stableStyle(cta, 'transform') } : null;
        const t = addTrack(sec, prog => {
            setRays('rotate(' + q(prog * 50, .75) + 'deg) scale(' + q(.9 + prog * .35, .01).toFixed(2) + ')');
            frames.forEach((f, k) => {
                const s = norm(prog, k * .15, k * .15 + .34);
                frameSet[k].t('translate(-50%,-50%) scale(' + q(.25 + easeOut(s) * 3.1, .01).toFixed(2) + ')');
                frameSet[k].o(s <= 0 ? '0' : q(s < .1 ? s / .1 : s > .82 ? 1 - (s - .82) / .18 : 1, .05).toFixed(2));
            });
            words.forEach((w, j) => {
                const s = norm(prog, .06 + j * .075, .34 + j * .075);
                wordSet[j].o(q(clamp(s * 1.7, 0, 1), .04).toFixed(2));
                wordSet[j].t('scale(' + q(2.7 - 1.7 * easeOut(s), .02).toFixed(2) + ') translateY(' + q((1 - easeOut(s)) * 34, 2) + 'px)');
            });
            if (setP) {
                const sp = norm(prog, .48, .68);
                setP.o(q(clamp(sp * 2, 0, 1), .05).toFixed(2));
                setP.t('scale(' + q(1.45 - .45 * easeOut(sp), .01).toFixed(2) + ')');
            }
            if (setCta) {
                const sc = norm(prog, .6, .85);
                setCta.o(q(clamp(sc * 2, 0, 1), .05).toFixed(2));
                let tr = 'scale(' + q(.4 + .6 * easeOutBack(sc), .01).toFixed(2) + ')';
                if (MAG && sc >= 1 && ctaG.w) {
                    const c = { x: (pcx + 1) * .5 * vw, y: (window.scrollY || 0) + (pcy + 1) * .5 * vh };
                    const dx = c.x - ctaG.x, dy = c.y - ctaG.y;
                    const dist = Math.hypot(dx, dy), R = 130;
                    const f = dist < R ? 1 - dist / R : 0;
                    mTx += (dx * f * .15 - mTx) * .2;
                    mTy += (dy * f * .15 - mTy) * .2;
                    tr += ' translate3d(' + q(mTx, .5) + 'px,' + q(mTy, .5) + 'px,0)';
                }
                setCta.t(tr);
                if (sc >= 1 && !landed) { landed = true; sec.classList.add('sfx-land'); }
                else if (sc < .9 && landed) { landed = false; sec.classList.remove('sfx-land'); }
            }
        });
        t.measure = () => {
            sec.style.height = Math.round(vh * 1.8) + 'px';
            t.top = topOf(sec); t.len = Math.max(1, vh * .8);
        };
        /* Teclado: si el foco entra a la escena final (p.ej. Tab desde el
           formulario), la secuencia se asienta YA y se mantiene mientras
           el foco siga ahí — nunca un CTA invisible ni un retroceso. */
        const onFocusChange = () => {
            const hold = sec.contains(document.activeElement);
            if (hold && !t.hold) { t.hold = true; t.cur = 1; t.update(1); wake(); }
            else if (!hold && t.hold) { t.hold = false; wake(); }
        };
        document.addEventListener('focusin', onFocusChange);
        document.addEventListener('focusout', () => setTimeout(onFocusChange, 0));
        cleanups.push(() => {
            document.removeEventListener('focusin', onFocusChange);
            document.removeEventListener('focusout', onFocusChange);
            t.hold = false;
        });
    }

    /* Mascota: el logo-pizza que se transforma según la sección activa */
    function buildMascot() {
        const host = make('div', 'sfx-mascot', `
<svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
 <g class="mg mg-pizza on"><g class="spin">
   <circle cx="60" cy="60" r="44" fill="#E8A33D"/>
   <circle cx="60" cy="60" r="35" fill="#F6C453"/>
   <g fill="#D24A1E">
     <circle class="pep" cx="47" cy="46" r="6"/><circle class="pep" cx="72" cy="50" r="5.4"/>
     <circle class="pep" cx="60" cy="68" r="6.2"/><circle class="pep" cx="42" cy="66" r="4.8"/>
     <circle class="pep" cx="76" cy="68" r="5"/><circle class="pep" cx="58" cy="35" r="4.6"/>
   </g>
   <circle cx="68" cy="38" r="3" fill="#2E8B57"/><circle cx="50" cy="58" r="2.6" fill="#2E8B57"/>
 </g></g>
 <g class="mg mg-slices">
   <g transform="translate(-16,4) rotate(-14 60 60)"><path d="M60 14 L86 84 Q60 98 34 84 Z" fill="#F6C453" stroke="#E8A33D" stroke-width="5" stroke-linejoin="round"/><circle cx="58" cy="52" r="5" fill="#D24A1E"/><circle cx="55" cy="70" r="4.4" fill="#D24A1E"/></g>
   <g transform="rotate(8 60 60)"><path d="M60 14 L86 84 Q60 98 34 84 Z" fill="#F6C453" stroke="#E8A33D" stroke-width="5" stroke-linejoin="round"/><circle cx="58" cy="52" r="5" fill="#D24A1E"/><circle cx="55" cy="70" r="4.4" fill="#D24A1E"/></g>
   <g transform="translate(18,6) rotate(26 60 60)"><path d="M60 14 L86 84 Q60 98 34 84 Z" fill="#F6C453" stroke="#E8A33D" stroke-width="5" stroke-linejoin="round"/><circle cx="58" cy="52" r="5" fill="#D24A1E"/><circle cx="55" cy="70" r="4.4" fill="#D24A1E"/></g>
 </g>
 <g class="mg mg-term">
   <rect x="16" y="28" width="88" height="62" rx="13" fill="#17130E" stroke="rgba(244,237,227,.3)" stroke-width="2.5"/>
   <circle cx="30" cy="42" r="3.4" fill="#FF5F57"/><circle cx="42" cy="42" r="3.4" fill="#FEBC2E"/><circle cx="54" cy="42" r="3.4" fill="#28C840"/>
   <path d="M40 60 l-8 9 8 9 M56 78 l10-38 M74 60 l8 9-8 9" fill="none" stroke="#43D17C" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
   <rect class="cur" x="88" y="72" width="9" height="13" rx="2" fill="#F6C453"/>
 </g>
 <g class="mg mg-coin">
   <circle cx="60" cy="60" r="43" fill="#F5A623" stroke="#B43B0F" stroke-width="7"/>
   <circle cx="60" cy="60" r="31" fill="none" stroke="rgba(23,19,14,.28)" stroke-width="3" stroke-dasharray="5 7"/>
   <path class="shine" d="M88 30 A42 42 0 0 1 101 51" fill="none" stroke="#FFF4DC" stroke-width="7" stroke-linecap="round"/>
   <text x="60" y="76" text-anchor="middle" font-size="44" font-weight="800" fill="#17130E" font-family="inherit">$</text>
 </g>
 <g class="mg mg-chat">
   <path d="M40 86 l-8 16 22-16z" fill="#0E7490"/>
   <rect x="16" y="24" width="88" height="62" rx="18" fill="#0E7490"/>
   <circle class="dot" cx="44" cy="55" r="6" fill="#E0F2F7"/><circle class="dot" cx="62" cy="55" r="6" fill="#E0F2F7"/><circle class="dot" cx="80" cy="55" r="6" fill="#E0F2F7"/>
   <path d="M92 30 l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#F5A623"/>
   <path d="M26 76 l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#F5A623"/>
 </g>
 <g class="mg mg-box">
   <rect x="24" y="48" width="76" height="46" rx="9" fill="#C9822A" stroke="#855708" stroke-width="3"/>
   <g class="lid"><rect x="19" y="32" width="86" height="19" rx="7" fill="#E8A33D" stroke="#855708" stroke-width="3"/></g>
   <g class="fly"><path d="M60 46 L72 72 Q60 78 48 72 Z" fill="#F6C453" stroke="#E8A33D" stroke-width="3.4" stroke-linejoin="round"/><circle cx="60" cy="62" r="3.4" fill="#D24A1E"/></g>
   <path d="M14 56h-8 M18 68H6 M12 80h-6" stroke="rgba(244,237,227,.55)" stroke-width="3.4" stroke-linecap="round"/>
 </g>
</svg>`.trim());
        const bob = make('div', 'sfx-mbob');
        const svg = host.firstElementChild;
        bob.appendChild(svg);
        host.appendChild(bob);
        host.setAttribute('aria-hidden', 'true');
        document.body.appendChild(host);
        undo.push(() => host.remove());

        const groups = {
            hero: host.querySelector('.mg-pizza'), features: host.querySelector('.mg-slices'),
            how: host.querySelector('.mg-term'), pricing: host.querySelector('.mg-coin'),
            chat: host.querySelector('.mg-chat'), box: host.querySelector('.mg-box')
        };
        const zones = [];
        [['.hero', 'hero'], ['#features', 'features'], ['#how', 'how'], ['#pricing', 'pricing'],
         ['#faq', 'chat'], ['#contacto', 'form'], ['.final', 'box']].forEach(([sel, key]) => {
            const el = document.querySelector(sel);
            if (el) zones.push({ el, key, top: 0 });
        });
        let current = 'hero', exitTimer = 0;
        cleanups.push(() => clearTimeout(exitTimer));
        const t = addTrack(null, () => {
            const probe = window.scrollY + vh * .38;
            let key = 'hero';
            for (const z of zones) if (z.top <= probe) key = z.key; /* tops ya cacheados */
            if (key === current) return;
            const prev = groups[current] || groups.chat; current = key;
            prev.classList.remove('on'); prev.classList.add('exit');
            clearTimeout(exitTimer);
            exitTimer = setTimeout(() => prev.classList.remove('exit'), 700);
            (groups[key] || groups.chat).classList.add('on');
            /* en móvil la mascota cede el escenario al formulario y al CTA
               final (controles en el borde inferior que taparía) */
            host.classList.toggle('sfx-mgone', (key === 'box' || key === 'form') && !DESK.matches);
        }, () => zones.forEach(z => { z.top = topOf(z.el); }));
        t.measure();
    }

    /* revelado de los titulares divididos en palabras */
    function buildWordObserver() {
        const io = new IntersectionObserver(es => es.forEach(e => {
            if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
        }), { threshold: .35 });
        document.querySelectorAll('.sfx-words').forEach(el => io.observe(el));
        cleanups.push(() => io.disconnect());
    }

    /* ---------- bucle rAF bajo demanda ----------
       Canales de entrada compartidos: velocidad de scroll (suavizada,
       para el viento de velocidad) y puntero normalizado -1..1 (solo
       punteros finos, para profundidad y magnetismo). El bucle DUERME
       cuando todo ha convergido; scroll/resize/puntero/medición lo
       despiertan. Las animaciones CSS (derivas, mascot) siguen vivas
       solas, así que dormir no congela nada visible. */
    let raf = 0, awake = false, dirty = 1;
    let lastY = -1, velS = 0;               // velocidad de scroll suavizada
    let px = 0, py = 0, pcx = 0, pcy = 0;   // puntero objetivo y suavizado
    let lastInput = 0, frameCount = 0;
    if (typeof window.__sfx !== 'object') window.__sfx = { frames: 0 };

    function frame() {
        if (document.hidden) { awake = false; raf = 0; return; } /* nada que animar sin pestaña visible */
        const now = performance.now();
        const y = window.scrollY || 0;
        let vel = 0;
        if (y !== lastY) { vel = lastY < 0 ? 0 : y - lastY; lastY = y; }
        velS += (vel - velS) * .12;
        if (Math.abs(velS) < .02) velS = 0;
        pcx += (px - pcx) * .1;
        pcy += (py - pcy) * .1;
        /* silencio de entrada >700ms: los canales suavizados convergen YA.
           En máquinas lentas el lerp al 12%/frame tarda segundos de reloj;
           el snap garantiza asentamiento determinista y sueño pronto. */
        const snap = now - lastInput > 700;
        if (snap) { velS = 0; pcx = px; pcy = py; }
        window.__sfx.frames = ++frameCount;
        let settled = true;
        for (const t of tracks) {
            if (t.node && (y + vh < t.top - vh || y > t.top + t.len + vh)) continue;
            const tgt = t.hold ? 1 : t.len > 1 ? clamp((y - t.top) / t.len, 0, 1) : (y > t.top ? 1 : 0);
            if (tgt !== t.cur) settled = false;
            if (snap) t.cur = tgt;
            else {
                t.cur += (tgt - t.cur) * .16;
                if (Math.abs(tgt - t.cur) < .0006) t.cur = tgt;
            }
            t.update(t.cur);
        }
        if (dirty > 0) { dirty--; settled = false; }
        if (settled && velS === 0 && Math.abs(px - pcx) < .002 && Math.abs(py - pcy) < .002) {
            awake = false; raf = 0; return; /* duerme hasta el próximo evento */
        }
        raf = requestAnimationFrame(frame);
    }
    function wake() {
        lastInput = performance.now();
        dirty = 2;
        if (!awake) { awake = true; raf = requestAnimationFrame(frame); }
    }
    const onPointer = e => {
        px = clamp((e.clientX / vw) * 2 - 1, -1, 1);
        py = clamp((e.clientY / vh) * 2 - 1, -1, 1);
        wake();
    };
    const onPointerOut = () => { px = 0; py = 0; wake(); };

    /* medición tras cambios de layout (details, fuentes, resize) */
    let mt = 0;
    const measureSoon = () => { clearTimeout(mt); mt = setTimeout(() => { measureAll(); wake(); }, 180); };

    /* ---------- inicialización / demolición ---------- */
    let built = false;
    function teardown() {
        if (!built) return;
        built = false;
        cancelAnimationFrame(raf);
        awake = false; dirty = 1; velS = 0; lastY = -1;
        px = py = pcx = pcy = 0;
        clearTimeout(mt);
        cleanups.forEach(fn => { try { fn(); } catch (_) { } });
        cleanups.length = 0;
        while (undo.length) { try { undo.pop()(); } catch (_) { /* demolición best-effort */ } }
        tracks.length = 0;
        measureHooks.length = 0;
        document.querySelectorAll('.sfx-words').forEach(el => el.classList.remove('sfx-words', 'in'));
        document.querySelectorAll('.sfx-w').forEach(w => { /* reensambla el texto plano */
            const parent = w.parentNode;
            parent.replaceChild(document.createTextNode(w.textContent), w);
            parent.normalize();
        });
        html.classList.remove('sfx', 'sfx-doc-hidden');
    }

    function init() {
        if (built || rm.matches) return;   /* barrera de movimiento reducido en TODA ruta */
        built = true;
        html.classList.add('sfx'); /* mismo tick síncrono: sin pintura intermedia */
        try {
            buildBackdrop();
            buildHero();
            buildFeatures();
            buildHow();
            buildFloaters();
            buildFinale();
            buildMascot();
            buildWordObserver();
        } catch (err) {
            teardown();
            return;
        }
        measureAll();
        wake(); /* arranca el bucle con el estado ya medido */
        window.addEventListener('scroll', wake, { passive: true });
        window.addEventListener('resize', measureSoon, { passive: true });
        window.addEventListener('load', measureSoon, { passive: true });
        let fineOn = false;
        if (FINE.matches) {
            fineOn = true;
            window.addEventListener('pointermove', onPointer, { passive: true });
            document.documentElement.addEventListener('mouseleave', onPointerOut);
        }
        /* pestaña oculta: las animaciones CSS decorativas también se pausan
           (un bucle rAF dormido por sí solo no las detiene). */
        const onVis = () => html.classList.toggle('sfx-doc-hidden', document.hidden);
        document.addEventListener('visibilitychange', onVis);
        cleanups.push(() => {
            window.removeEventListener('scroll', wake);
            window.removeEventListener('resize', measureSoon);
            window.removeEventListener('load', measureSoon);
            document.removeEventListener('visibilitychange', onVis);
            if (fineOn) {
                window.removeEventListener('pointermove', onPointer);
                document.documentElement.removeEventListener('mouseleave', onPointerOut);
            }
        });
        if ('ResizeObserver' in window) {
            const ro = new ResizeObserver(measureSoon);
            ro.observe(document.body);
            cleanups.push(() => ro.disconnect());
        }
    }

    /* prefers-reduced-motion activado a mitad de sesión → diseño base */
    if (rm.addEventListener) rm.addEventListener('change', e => { if (e.matches) teardown(); });
    /* cruzar umbrales de composición (desktop/móvil, alto/bajo) →
       reconstruir para el nuevo modo, siempre respetando reduced-motion */
    const rebuild = () => { teardown(); init(); };
    if (DESK.addEventListener) DESK.addEventListener('change', rebuild);
    if (TALL.addEventListener) TALL.addEventListener('change', rebuild);

    init();
})();
