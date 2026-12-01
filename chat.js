/* ============================================================
   PizzaGo! — Chat widget (compartido por landing / KB / tienda)

   Contract (mirrors the production Ixeli chat implementation):
     POST https://agent.pizzago.online/chat
     Content-Type: application/json
     { "messages": [ { "role": "user"|"assistant", "content": "..." } ],
       "max_tokens": 400 }
     → { "reply": "..." }

   No libraries, no build step, no storage of message content.
   ============================================================ */
(function () {
    'use strict';

    if (window.__PIZZAGO_CHAT__) return;
    window.__PIZZAGO_CHAT__ = true;

    /* Host defined ONCE — change only this line to repoint the agent. */
    const DEFAULT_ENDPOINT = 'https://agent.pizzago.online/chat';
    const LEAD_ENDPOINT = 'https://agent.pizzago.online/lead';
    const configured = typeof BRAND !== 'undefined' ? BRAND.chat?.endpoint : null;
    let endpoint = DEFAULT_ENDPOINT;
    let leadEndpoint = (typeof BRAND !== 'undefined' ? BRAND.chat?.leadEndpoint : null) || LEAD_ENDPOINT;
    try {
        const url = new URL(configured || DEFAULT_ENDPOINT, typeof location !== 'undefined' ? location.href : undefined);
        /* https directo al agente, o un proxy same-origen declarado en
           BRAND.chat.endpoint (así lo sirve el dev-server local, donde el
           agente rechaza el preflight CORS de localhost) */
        if (url.protocol === 'https:' || (typeof location !== 'undefined' && url.origin === location.origin)) endpoint = url.href;
    } catch (_) {}
    const MAX_TOKENS = 400;

    /* Keep the payload small (same caps as the guarded endpoint family). */
    const MAX_TURNS = 16;
    const MAX_CHARS = 900;

    const COPY = {
        es: {
            launcher: 'Habla con el asistente de PizzaGo',
            fabLabel: 'Chat',
            title: 'Asistente PizzaGo',
            status: 'asistente de IA',
            greeting: 'Hola, soy el asistente de PizzaGo. Pregúntame por planes, precios, la tienda o tu cuenta y te respondo al instante.',
            placeholder: 'Escribe tu pregunta…',
            send: 'Enviar mensaje',
            typing: 'Escribiendo…',
            error: 'No pude responder. Intenta de nuevo o escríbenos a agent@pizzago.online.',
            rateLimited: 'Demasiados mensajes seguidos. Espera un minuto e inténtalo de nuevo.',
            paused: 'El chat está temporalmente no disponible. Escríbenos a agent@pizzago.online y te respondemos enseguida.',
            hint: 'Respuestas generadas por IA. Escríbenos a agent@pizzago.online para soporte humano.',
            close: 'Cerrar chat',
            clear: 'Nueva conversación',
            leadRegistered: 'Registramos tu solicitud y una persona te escribirá a esa dirección.',
            leadFailed: 'No pudimos registrar tu solicitud ahora. Escríbenos a agent@pizzago.online.'
        },
        en: {
            launcher: 'Talk to the PizzaGo assistant',
            fabLabel: 'Chat',
            title: 'PizzaGo Assistant',
            status: 'AI assistant',
            greeting: 'Hi, I\'m the PizzaGo assistant. Ask me about plans, pricing, the storefront or your account and I\'ll answer right away.',
            placeholder: 'Type your question…',
            send: 'Send message',
            typing: 'Typing…',
            error: 'I couldn\'t reply. Try again or write to us at agent@pizzago.online.',
            rateLimited: 'Too many messages in a row. Wait a minute and try again.',
            paused: 'Chat is temporarily unavailable. Write to us at agent@pizzago.online and we\'ll get back to you right away.',
            hint: 'AI-generated answers. Write to agent@pizzago.online for human support.',
            close: 'Close chat',
            clear: 'New conversation',
            leadRegistered: 'We registered your request and a person will write to that address.',
            leadFailed: 'We couldn\'t register your request right now. Write to agent@pizzago.online.'
        },
        pt: {
            launcher: 'Fale com o assistente do PizzaGo',
            fabLabel: 'Chat',
            title: 'Assistente PizzaGo',
            status: 'assistente de IA',
            greeting: 'Olá, sou o assistente do PizzaGo. Pergunte sobre planos, preços, a loja ou sua conta e eu respondo na hora.',
            placeholder: 'Escreva sua pergunta…',
            send: 'Enviar mensagem',
            typing: 'Escrevendo…',
            error: 'Não consegui responder. Tente novamente ou escreva para agent@pizzago.online.',
            rateLimited: 'Muitas mensagens seguidas. Espere um minuto e tente novamente.',
            paused: 'O chat está temporariamente indisponível. Escreva para agent@pizzago.online e responderemos em seguida.',
            hint: 'Respostas geradas por IA. Escreva para agent@pizzago.online para suporte humano.',
            close: 'Fechar chat',
            clear: 'Nova conversa',
            leadRegistered: 'Registramos sua solicitação e uma pessoa escreverá para esse endereço.',
            leadFailed: 'Não conseguimos registrar sua solicitação agora. Escreva para agent@pizzago.online.'
        }
    };

    const SVG = {
        chat: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 5h16v11H8l-4 4V5z" stroke-linejoin="round"/><path d="M8 9h8M8 12.5h5" stroke-linecap="round"/></svg>',
        send: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 12l16-8-6 8 6 8-16-8z" stroke-linejoin="round"/></svg>',
        close: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke-linecap="round"/></svg>',
        reset: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 11a8 8 0 1 1 2.3 5.7M4 20v-5h5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    };

    /* ---------- styles (defined once, scoped under .pg-chat) ---------- */
    const CSS = `
.pg-chat{position:fixed;right:22px;bottom:22px;z-index:9999;font-family:inherit;
  font-size:15px;color:#EDEDF0;--pgc-bg:#0B0B0E;--pgc-panel:#121216;--pgc-raise:#191A20;
  --pgc-line:#26262C;--pgc-line-strong:#34343C;--pgc-dim:#9A9AA5;--pgc-faint:#6C6C77;
  --pgc-accent:#FF6B35;--pgc-accent-dim:#B24A26;--pgc-radius:14px;
  --pgc-t:200ms cubic-bezier(.22,1,.36,1);}
.pg-chat *,.pg-chat *::before,.pg-chat *::after{box-sizing:border-box;}
.pg-chat button{font-family:inherit;}
.pg-chat-fab{display:inline-flex;align-items:center;gap:9px;padding:12px 17px;margin:0;
  border:1px solid var(--pgc-line-strong);border-radius:999px;background:var(--pgc-panel);
  color:#EDEDF0;font-size:.78rem;font-weight:600;letter-spacing:.04em;cursor:pointer;
  box-shadow:0 6px 16px rgba(0,0,0,.35),0 24px 64px rgba(0,0,0,.25);
  transition:transform var(--pgc-t),border-color var(--pgc-t),background var(--pgc-t);}
.pg-chat-fab:hover{transform:translateY(-2px);border-color:var(--pgc-accent-dim);background:var(--pgc-raise);}
.pg-chat-fab:focus-visible{outline:2px solid var(--pgc-accent);outline-offset:2px;}
.pg-chat-fab svg{color:var(--pgc-accent);}
.pg-chat-panel{display:flex;flex-direction:column;width:min(380px,calc(100vw - 32px));
  height:min(560px,calc(100dvh - 110px));border:1px solid var(--pgc-line);border-radius:var(--pgc-radius);
  background:var(--pgc-panel);box-shadow:0 6px 16px rgba(0,0,0,.35),0 24px 64px rgba(0,0,0,.28);
  overflow:hidden;animation:pg-chat-pop var(--pgc-t) both;}
.pg-chat-panel[hidden],.pg-chat-fab[hidden]{display:none;}
@keyframes pg-chat-pop{from{opacity:0;transform:translateY(10px) scale(.98);}
  to{opacity:1;transform:translateY(0) scale(1);}}
.pg-chat-head{display:flex;align-items:center;gap:11px;padding:13px 14px;
  border-bottom:1px solid var(--pgc-line);background:var(--pgc-raise);}
.pg-chat-mark{display:grid;place-items:center;width:34px;height:34px;flex:0 0 auto;
  border-radius:50%;border:1px solid var(--pgc-line-strong);color:var(--pgc-accent);background:var(--pgc-bg);}
.pg-chat-who{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;}
.pg-chat-who b{font-size:.98rem;font-weight:650;line-height:1.2;}
.pg-chat-who em{font-style:normal;font-size:.75rem;letter-spacing:.09em;text-transform:uppercase;color:var(--pgc-dim);}
.pg-chat-iconbtn{display:grid;place-items:center;padding:6px;margin:0;border:1px solid transparent;border-radius:8px;
  background:transparent;color:var(--pgc-dim);cursor:pointer;line-height:0;
  transition:color var(--pgc-t),background var(--pgc-t),border-color var(--pgc-t);}
.pg-chat-iconbtn:hover{color:#EDEDF0;background:var(--pgc-bg);border-color:var(--pgc-line);}
.pg-chat-iconbtn:focus-visible{outline:2px solid var(--pgc-accent);outline-offset:1px;}
.pg-chat-log{flex:1;overflow-y:auto;padding:15px;display:flex;flex-direction:column;gap:10px;overscroll-behavior:contain;}
.pg-chat-msg{max-width:86%;}
.pg-chat-msg p{margin:0;padding:10px 12px;border-radius:12px;font-size:.875rem;line-height:1.5;
  white-space:pre-wrap;overflow-wrap:break-word;}
.pg-chat-msg.assistant{align-self:flex-start;}
.pg-chat-msg.assistant p{background:var(--pgc-raise);border:1px solid var(--pgc-line);color:#EDEDF0;}
.pg-chat-msg.user{align-self:flex-end;display:flex;justify-content:flex-end;}
.pg-chat-msg.user p{background:var(--pgc-accent-dim);border:1px solid var(--pgc-accent-dim);color:#FFF6F0;}
.pg-chat-msg.typing p{display:flex;align-items:center;gap:9px;color:var(--pgc-dim);}
.pg-chat-msg.system{align-self:center;}
.pg-chat-msg.system p{background:transparent;border:1px dashed var(--pgc-line-strong);
  color:var(--pgc-dim);font-size:.8rem;}
.pg-chat-dots{display:inline-flex;gap:3px;}
.pg-chat-dots i{width:5px;height:5px;border-radius:50%;background:var(--pgc-accent);
  animation:pg-chat-pulse 1.1s infinite ease-in-out;}
.pg-chat-dots i:nth-child(2){animation-delay:.16s;}
.pg-chat-dots i:nth-child(3){animation-delay:.32s;}
@keyframes pg-chat-pulse{0%,80%,100%{opacity:.28;transform:translateY(0);}
  40%{opacity:1;transform:translateY(-2px);}}
.pg-chat-note{margin:0 15px 4px;padding:9px 11px;border:1px solid var(--pgc-line-strong);
  border-radius:10px;color:var(--pgc-dim);font-size:.78rem;line-height:1.45;}
.pg-chat-note[hidden]{display:none;}
.pg-chat-form{display:flex;gap:8px;align-items:flex-end;padding:11px 12px 6px;border-top:1px solid var(--pgc-line);}
.pg-chat-input{flex:1;min-width:0;max-height:110px;padding:10px 12px;resize:none;
  border:1px solid var(--pgc-line-strong);border-radius:10px;background:var(--pgc-raise);
  color:#EDEDF0;font-family:inherit;font-size:1rem;line-height:1.4;
  transition:border-color var(--pgc-t);}
.pg-chat-input::placeholder{color:var(--pgc-faint);}
.pg-chat-input:focus{outline:none;border-color:var(--pgc-accent-dim);}
.pg-chat-send{display:grid;place-items:center;width:40px;height:40px;flex:0 0 auto;margin:0;
  border:1px solid transparent;border-radius:10px;background:var(--pgc-accent);color:#14100C;cursor:pointer;
  transition:opacity var(--pgc-t),background var(--pgc-t);}
.pg-chat-send:hover:not(:disabled){background:#FF8253;}
.pg-chat-send:focus-visible{outline:2px solid var(--pgc-accent);outline-offset:2px;}
.pg-chat-send:disabled{opacity:.42;cursor:not-allowed;}
.pg-chat-fine{margin:0;padding:0 13px 11px;font-size:.75rem;letter-spacing:.06em;color:var(--pgc-dim);}
@media (max-width:640px){.pg-chat{right:calc(14px + env(safe-area-inset-right,0px));bottom:calc(14px + env(safe-area-inset-bottom,0px));}
  .pg-chat-fab-label{display:none;}
  .pg-chat-fab{padding:14px;border-radius:50%;}}
.pg-chat[hidden]{display:none;}
.pg-chat-store{left:18px;right:auto;bottom:calc(170px + env(safe-area-inset-bottom, 0px));}
@media (prefers-reduced-motion:reduce){.pg-chat *{animation:none !important;transition:none !important;}}
`;

    /* ---------- widget state ---------- */
    let lang = 'es';
    let open = false;
    let busy = false;
    let greeted = false;
    let controller = null;
    let generation = 0;
    let returnFocus = null;
    let overlayOpen = false;
    let conversationId = null;
    /** @type {{role:'user'|'assistant',content:string}[]} */
    let messages = [];

    const root = document.createElement('div');
    root.className = 'pg-chat';
    root.innerHTML = `
      <button class="pg-chat-fab" type="button" aria-haspopup="dialog" aria-expanded="false">
        ${SVG.chat}<span class="pg-chat-fab-label"></span>
      </button>
      <section class="pg-chat-panel" role="dialog" aria-modal="false" hidden>
        <header class="pg-chat-head">
          <span class="pg-chat-mark" aria-hidden="true">${SVG.chat}</span>
          <div class="pg-chat-who"><b></b><em></em></div>
          <button class="pg-chat-iconbtn pg-chat-reset" type="button" aria-label="">${SVG.reset}</button>
          <button class="pg-chat-iconbtn pg-chat-close" type="button" aria-label="">${SVG.close}</button>
        </header>
        <div class="pg-chat-log" role="log" aria-live="polite"></div>
        <p class="pg-chat-note" role="status" hidden></p>
        <form class="pg-chat-form">
          <textarea class="pg-chat-input" rows="1" maxlength="900" autocomplete="off" aria-label=""></textarea>
          <button class="pg-chat-send" type="submit" aria-label="">${SVG.send}</button>
        </form>
        <p class="pg-chat-fine"></p>
      </section>`;

    const fab = root.querySelector('.pg-chat-fab');
    const panel = root.querySelector('.pg-chat-panel');
    const log = root.querySelector('.pg-chat-log');
    const note = root.querySelector('.pg-chat-note');
    const form = root.querySelector('.pg-chat-form');
    const input = root.querySelector('.pg-chat-input');
    const sendBtn = root.querySelector('.pg-chat-send');
    const closeBtn = root.querySelector('.pg-chat-close');
    const resetBtn = root.querySelector('.pg-chat-reset');

    function newSessionId() {
        try { return crypto.randomUUID(); } catch (_) { return 'chat-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2); }
    }

    function d() { return COPY[lang] || COPY.es; }

    function addMsg(role, content, extraClass) {
        const el = document.createElement('div');
        el.className = 'pg-chat-msg ' + role + (extraClass ? ' ' + extraClass : '');
        const p = document.createElement('p');
        p.textContent = content;
        el.appendChild(p);
        log.appendChild(el);
        log.scrollTop = log.scrollHeight;
        return el;
    }

    function setNote(key) {
        note.textContent = d()[key];
        note.hidden = false;
    }

    function setBusy(value) {
        busy = value;
        sendBtn.disabled = busy || !input.value.trim();
    }

    function focusPanel() {
        input.focus();
    }

    function openChat() {
        if (open || overlayOpen) return;
        returnFocus = document.activeElement;
        open = true;
        seed();
        panel.hidden = false;
        fab.setAttribute('aria-expanded', 'true');
        fab.hidden = true;
        focusPanel();
    }

    function closeChat() {
        if (!open) return;
        open = false;
        panel.hidden = true;
        fab.setAttribute('aria-expanded', 'false');
        fab.hidden = false;
        if (!overlayOpen) (returnFocus?.isConnected && !returnFocus.closest('[inert]') ? returnFocus : fab).focus();
    }

    /** Seed one assistant greeting per session (in-memory only). */
    function seed() {
        if (greeted || messages.length) return;
        conversationId = newSessionId();
        greeted = true;
        messages.push({ role: 'assistant', content: d().greeting });
        log.innerHTML = '';
        addMsg('assistant', d().greeting);
    }

    /** Language switch (kb/tienda): fresh conversation in the new language. */
    function reset() {
        generation++; controller?.abort(); controller = null; setBusy(false); input.value = '';
        conversationId = newSessionId();
        messages = [{ role: 'assistant', content: d().greeting }];
        greeted = true;
        note.hidden = true;
        log.innerHTML = '';
        addMsg('assistant', d().greeting);
        log.scrollTop = 0;
    }

    async function captureLead(content, requestGeneration) {
        const email = String(content).match(/[^\s@,;<>()[\]{}]+@[^\s@,;<>()[\]{}]+\.[A-Za-z]{2,}/)?.[0];
        if (!email) return;
        const generationAtCapture = generation;
        try {
            const res = await fetch(leadEndpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    nombre: '',
                    email,
                    resumen: String(content).trim().replace(/\s+/g, ' ').slice(0, 500),
                    idioma: lang,
                    conversation_id: conversationId
                })
            });
            if (generationAtCapture !== generation) return;
            if (!res.ok) throw new Error('lead_capture_failed');
            addMsg('system', d().leadRegistered);
        } catch {
            if (generationAtCapture !== generation) return;
            addMsg('system', d().leadFailed);
        }
        if (generationAtCapture === generation) log.scrollTop = log.scrollHeight;
    }

    async function send(text) {
        const content = String(text || '').trim().slice(0, MAX_CHARS);
        if (!content || busy) return;
        input.value = ''; input.style.height = 'auto';
        const requestGeneration = generation;
        controller = new AbortController();
        const timeout = setTimeout(() => controller?.abort(), 25000);
        const history = messages.slice();
        const requestMessages = [...history, { role: 'user', content }].slice(-MAX_TURNS);
        addMsg('user', content);
        setBusy(true); note.hidden = true;
        const typing = addMsg('assistant', d().typing, 'typing');
        let succeeded = false;
        try {
            const res = await fetch(endpoint, {
                method: 'POST', signal: controller.signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ messages: requestMessages, max_tokens: MAX_TOKENS })
            });
            if (requestGeneration !== generation) return;
            if (!res.ok) { setNote(res.status === 429 ? 'rateLimited' : res.status === 503 ? 'paused' : 'error'); return; }
            const data = await res.json();
            if (requestGeneration !== generation) return;
            if (!data || typeof data.reply !== 'string' || !data.reply.trim()) { setNote('error'); return; }
            messages = [...requestMessages, { role: 'assistant', content: data.reply }].slice(-MAX_TURNS);
            addMsg('assistant', data.reply);
            captureLead(content, requestGeneration);
            succeeded = true;
        } catch (err) {
            if (requestGeneration === generation) setNote('error');
        } finally {
            clearTimeout(timeout); typing.remove();
            if (requestGeneration === generation) {
                controller = null; setBusy(false);
                if (!succeeded && !input.value) input.value = content;
                sendBtn.disabled = !input.value.trim();
                log.scrollTop = log.scrollHeight;
            }
        }
    }

    function setLang(next) {
        if (!COPY[next] || next === lang) return;
        lang = next;
        applyCopy();
        if (greeted || messages.length || busy) reset();
    }

    function applyCopy() {
        const t = d();
        fab.setAttribute('aria-label', t.launcher);
        fab.querySelector('.pg-chat-fab-label').textContent = t.fabLabel;
        panel.setAttribute('aria-label', t.title);
        root.querySelector('.pg-chat-who b').textContent = t.title;
        root.querySelector('.pg-chat-who em').textContent = t.status;
        resetBtn.setAttribute('aria-label', t.clear);
        closeBtn.setAttribute('aria-label', t.close);
        input.setAttribute('placeholder', t.placeholder);
        input.setAttribute('aria-label', t.placeholder);
        sendBtn.setAttribute('aria-label', t.send);
        root.querySelector('.pg-chat-fine').textContent = t.hint;
    }

    /* ---------- events ---------- */
    fab.addEventListener('click', openChat);
    closeBtn.addEventListener('click', closeChat);
    resetBtn.addEventListener('click', function () { reset(); focusPanel(); });

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (busy) return;
        send(input.value);
    });

    input.addEventListener('input', function () {
        sendBtn.disabled = busy || !input.value.trim();
        input.style.height = 'auto';
        input.style.height = Math.min(input.scrollHeight, 110) + 'px';
    });

    input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (busy) return;
            send(input.value);
        }
    });


    /* Escape closes the panel from anywhere while it is open. */
    document.addEventListener('keydown', function (e) {
        if (open && e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); closeChat(); }
    });

    /* kb.html: follow its own language tabs without touching existing code. */
    document.addEventListener('click', function (e) {
        const btn = e.target.closest ? e.target.closest('#lang-tabs button[data-lang]') : null;
        if (btn) setLang(btn.dataset.lang);
    });

    document.addEventListener('pizzago:language', e => setLang(e.detail.lang));
    document.addEventListener('pizzago:overlay', e => { overlayOpen = !!e.detail.open; if (overlayOpen) closeChat(); root.hidden = overlayOpen; });

    /* ---------- boot ---------- */
    function init() {
        const me = document.currentScript || document.querySelector('script[src$="chat.js"]');
        lang = COPY[document.documentElement.lang] ? document.documentElement.lang : 'es';
        if (me?.dataset?.lang && COPY[me.dataset.lang]) lang = me.dataset.lang;

        const urlLang = new URLSearchParams(location.search).get('lang');
        if (!me || !me.dataset.lang) {
            /* Dynamic pages (tienda) derive their language from URL / storage. */
            let detected = urlLang || document.documentElement.lang;
            try { detected = detected || localStorage.getItem('pizzago_lang'); } catch (err) { /* sin storage */ }
            if (COPY[detected]) lang = detected;
            const toggle = document.getElementById('lang-toggle');
            if (toggle) {
                /* script.js registered its handler first, so storage is already updated. */
                toggle.addEventListener('click', function () {
                    try { setLang(localStorage.getItem('pizzago_lang')); } catch (err) { /* sin storage */ }
                });
            }
        }

        const style = document.createElement('style');
        style.id = 'pg-chat-style';
        style.textContent = CSS;
        document.head.appendChild(style);
        if (document.getElementById('ai-fab')) root.classList.add('pg-chat-store');
        document.body.appendChild(root);
        sendBtn.disabled = true;
        applyCopy();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
