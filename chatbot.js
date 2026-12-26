/**
 * GPS RUNNER Chatbot Widget
 * 外部APIは使わない。knowledge.json の回答を、質問文との一致度で選んで返す。
 * 回答の編集は /knowledge.json, /en/knowledge.json, /es/knowledge.json。
 * 編集後は `sh _test_chatbot.sh` で確認する（JSONの書き間違いもここで分かる）。
 */
(function() {
    'use strict';

    // ============ 応答エンジン（DOM非依存） ============
    const THRESHOLD = 9;      // これ以上なら回答する
    const SUGGEST = 5;        // これ以上なら「もしかして」に出す
    const TOPIC_BONUS = 4;    // 直前と同じ話題を優先する

    function normalize(str) {
        return String(str || '').normalize('NFKC').toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
            .replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
            .replace(/[^\p{L}\p{N}ー]+/gu, ' ').trim();
    }
    const compact = s => s.replace(/ /g, '');
    const isLatin = s => /^[a-z0-9 ]+$/.test(s);

    function withinOneEdit(a, b) {
        if (Math.abs(a.length - b.length) > 1) return false;
        let i = 0;
        while (i < a.length && i < b.length && a[i] === b[i]) i++;
        return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
    }

    function hasTerm(msg, term) {
        if (!isLatin(term)) return compact(msg).includes(compact(term));
        // 英単語は単語単位で照合。4文字以上は語尾変化、6文字以上は1文字の打ち間違いも許す
        const tail = term.length >= 4 ? '' : '(?![a-z0-9])';
        if (new RegExp('(^|[^a-z0-9])' + term + tail).test(msg)) return true;
        return term.length >= 6 && !term.includes(' ') &&
            msg.split(' ').some(w => w.length >= 5 && withinOneEdit(w, term));
    }

    function features(text, stop) {
        const out = new Set();
        for (const w of text.split(' ')) if (isLatin(w) && w && !stop.has(w)) out.add(w);
        let ja = compact(text.replace(/[a-z0-9]+/g, ' '));
        // 「〜を教えてください」などの言い回しは比較に使わない
        for (const s of stop) if (!isLatin(s)) ja = ja.split(s).join('');
        for (let i = 0; i < ja.length - 1; i++) out.add(ja.slice(i, i + 2));
        return out;
    }

    function similarity(a, b) {
        if (!a.size || !b.size) return 0;
        let hit = 0;
        for (const x of a) if (b.has(x)) hit++;
        return 2 * hit / (a.size + b.size);
    }

    function createEngine(data) {
        const stop = new Set((data.settings.stopwords || []).map(normalize));
        const entries = data.entries.map(e => ({
            raw: e,
            // "講演+料金" は両方含む時だけ一致し、単独の語より強い
            keywords: (e.keywords || []).map(k => k.split('+').map(normalize)),
            weak: (e.weak || []).map(normalize),
            questions: [e.chip, ...(e.questions || [])].filter(Boolean).map(q => {
                const n = normalize(q);
                return { text: compact(n), feat: features(n, stop) };
            })
        }));
        const byId = Object.fromEntries(data.entries.map(e => [e.id, e]));

        function rank(message, topic) {
            const msg = normalize(message);
            if (!msg) return [];
            const feat = features(msg, stop);
            return entries.map(e => {
                const hits = [];
                for (const parts of e.keywords) {
                    if (parts.every(p => hasTerm(msg, p))) {
                        hits.push(parts.length > 1 ? 20 : 10 + Math.min(compact(parts[0]).length, 10) * 0.3);
                    }
                }
                for (const w of e.weak) if (hasTerm(msg, w)) hits.push(6);
                hits.sort((a, b) => b - a);
                let score = hits.length ? hits[0] + Math.min(hits.length - 1, 4) * 2 : 0;
                let sim = 0;
                for (const q of e.questions) {
                    if (q.text === compact(msg)) { sim = 2; break; }
                    sim = Math.max(sim, similarity(feat, q.feat));
                }
                if (sim >= 0.3) score += sim * 16;
                if (score && topic && e.raw.topic === topic) score += TOPIC_BONUS;
                return { entry: e.raw, score };
            }).filter(r => r.score > 0).sort((a, b) => b.score - a.score);
        }

        function reply(message, topic) {
            const ranked = rank(message, topic);
            const best = ranked[0];
            if (best && best.score >= THRESHOLD) {
                // 「いくら？」のような質問は、直前の話題の項目に振り替える
                const id = best.entry.by_topic?.[topic];
                return { type: 'answer', entry: byId[id] || best.entry };
            }
            const near = ranked.filter(r => r.score >= SUGGEST && r.entry.chip).slice(0, 3).map(r => r.entry.id);
            return near.length ? { type: 'suggest', ids: near } : { type: 'fallback' };
        }

        return { reply, rank, byId };
    }

    if (typeof document === 'undefined') {
        module.exports = { createEngine };
        return;
    }

    // ============ ウィジェット ============
    const scriptTag = document.currentScript;
    const knowledgePath = scriptTag?.getAttribute('data-knowledge') || '/knowledge.json';
    const primaryColor = scriptTag?.getAttribute('data-primary-color') || '#FFE500';
    const greetingOverride = scriptTag?.getAttribute('data-greeting') || '';
    const STORE_KEY = 'gpsrun-chat:' + knowledgePath;

    function loadCSS() {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = scriptTag?.src?.replace('chatbot.js', 'chatbot.css') || '/chatbot.css';
        document.head.appendChild(link);

        if (!document.querySelector('link[href*="Noto+Sans+JP"]')) {
            const font = document.createElement('link');
            font.rel = 'stylesheet';
            font.href = 'https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;600&display=swap';
            document.head.appendChild(font);
        }
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    function escapeHtml(str) {
        return el('div', '', String(str || '')).innerHTML;
    }

    // ページを移動しても会話が続くように、タブを閉じるまで保存する
    function loadState() {
        try {
            const s = JSON.parse(sessionStorage.getItem(STORE_KEY));
            if (Array.isArray(s?.log)) return s;
        } catch { /* 保存できない環境では毎回最初から */ }
        return { log: [], topic: '', chips: null };
    }
    function saveState(state) {
        try {
            state.log = state.log.slice(-30);
            sessionStorage.setItem(STORE_KEY, JSON.stringify(state));
        } catch { /* 同上 */ }
    }

    function buildWidget(data) {
        const { settings } = data;
        const ui = settings.ui;
        const engine = createEngine(data);
        const state = loadState();
        document.documentElement.style.setProperty('--saqt-primary', primaryColor);

        const btn = el('button', 'saqt-chat-btn');
        btn.setAttribute('aria-label', ui.open);
        btn.innerHTML = `
            <svg class="saqt-icon-chat" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            <svg class="saqt-icon-close" viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12" stroke="#0A0A0A" stroke-width="2.5" stroke-linecap="round" fill="none"/></svg>
            <span class="saqt-chat-badge">1</span>
        `;

        const win = el('div', 'saqt-chat-window');
        win.setAttribute('role', 'dialog');
        win.setAttribute('aria-label', settings.bot_name);
        win.inert = true;
        win.innerHTML = `
            <div class="saqt-chat-header">
                <div class="saqt-chat-avatar">🏃</div>
                <div class="saqt-chat-header-info">
                    <h3>${escapeHtml(settings.bot_name)}</h3>
                    <p><span class="saqt-status-dot"></span>${escapeHtml(ui.status)}</p>
                </div>
                <button class="saqt-header-close" aria-label="${escapeHtml(ui.close)}">
                    <svg viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
            </div>
            <div class="saqt-chat-messages" id="saqt-messages" role="log" aria-live="polite"></div>
            <div class="saqt-quick-replies" id="saqt-quick"></div>
            <div class="saqt-chat-input-area">
                <input type="text" class="saqt-chat-input" id="saqt-input" maxlength="300"
                    placeholder="${escapeHtml(ui.placeholder)}" aria-label="${escapeHtml(ui.placeholder)}"
                    autocomplete="off" inputmode="text" enterkeyhint="send">
                <button class="saqt-chat-send" id="saqt-send" aria-label="${escapeHtml(ui.send)}">
                    <svg viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
                </button>
            </div>
            <div class="saqt-chat-powered">${escapeHtml(ui.footer)}</div>
        `;

        document.body.appendChild(btn);
        document.body.appendChild(win);

        const messagesEl = win.querySelector('#saqt-messages');
        const inputEl = win.querySelector('#saqt-input');
        const quickEl = win.querySelector('#saqt-quick');
        const badge = btn.querySelector('.saqt-chat-badge');
        let isOpen = false;
        let isProcessing = false;

        function setOpen(open) {
            isOpen = open;
            win.inert = !open;
            win.classList.toggle('open', open);
            btn.classList.toggle('active', open);
            btn.setAttribute('aria-label', open ? ui.close : ui.open);
            if (open) {
                badge.classList.add('hidden');
                scrollToBottom();
                setTimeout(() => inputEl.focus(), 300);
            }
        }

        btn.addEventListener('click', () => setOpen(!isOpen));
        win.querySelector('.saqt-header-close').addEventListener('click', () => setOpen(false));
        document.addEventListener('keydown', e => { if (isOpen && e.key === 'Escape') setOpen(false); });
        document.addEventListener('click', e => {
            // 押した選択肢は直後に消えるので、contains ではなくクリック時の経路で判定する
            const path = e.composedPath();
            if (isOpen && !path.includes(win) && !path.includes(btn)) setOpen(false);
        });

        function scrollToBottom() {
            requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
        }

        function render(m) {
            const row = el('div', 'saqt-msg saqt-msg-' + m.who);
            if (m.who === 'bot') row.appendChild(el('div', 'saqt-msg-avatar', '🏃'));
            const bubble = el('div', 'saqt-msg-bubble', m.text);
            if (m.links?.length) {
                const box = el('div', 'saqt-msg-links');
                for (const l of m.links) {
                    const a = el('a', '', l.label);
                    a.href = l.url;
                    if (/^https?:/.test(l.url)) { a.target = '_blank'; a.rel = 'noopener'; }
                    box.appendChild(a);
                }
                bubble.appendChild(box);
            }
            row.appendChild(bubble);
            messagesEl.appendChild(row);
            scrollToBottom();
        }

        function say(m) {
            state.log.push(m);
            render(m);
        }

        function showChips(ids) {
            quickEl.replaceChildren();
            for (const id of ids) {
                const entry = engine.byId[id];
                if (!entry) continue;
                const chip = el('button', 'saqt-quick-btn', entry.chip);
                chip.addEventListener('click', () => ask(entry.chip, entry));
                quickEl.appendChild(chip);
            }
            quickEl.scrollLeft = 0;
        }

        function respond(result) {
            let chips = settings.menu;
            if (result.type === 'answer') {
                const e = result.entry;
                if (e.topic) state.topic = e.topic;
                if (e.next) chips = e.next;
                say({ who: 'bot', text: e.answer, links: e.links });
            } else if (result.type === 'suggest') {
                chips = result.ids;
                say({ who: 'bot', text: settings.suggest });
            } else {
                say({ who: 'bot', text: settings.fallback, links: settings.fallback_links });
            }
            state.chips = chips;
            showChips(chips);
            saveState(state);
        }

        async function ask(text, entry) {
            text = text.trim();
            if (!text || isProcessing) return;
            isProcessing = true;
            quickEl.replaceChildren();
            say({ who: 'user', text });
            const typing = el('div', 'saqt-typing');
            for (let i = 0; i < 3; i++) typing.appendChild(el('div', 'saqt-typing-dot'));
            messagesEl.appendChild(typing);
            scrollToBottom();
            await new Promise(r => setTimeout(r, 450));
            typing.remove();
            respond(entry ? { type: 'answer', entry } : engine.reply(text, state.topic));
            isProcessing = false;
        }

        function submit() {
            if (isProcessing) return;
            const text = inputEl.value;
            inputEl.value = '';
            ask(text);
        }
        win.querySelector('#saqt-send').addEventListener('click', submit);
        inputEl.addEventListener('keydown', e => {
            if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
        });

        render({ who: 'bot', text: greetingOverride || settings.greeting });
        if (state.log.length) badge.classList.add('hidden');
        state.log.forEach(render);
        showChips(state.chips || settings.menu);
    }

    async function init() {
        let data;
        try {
            const res = await fetch(knowledgePath);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            data = await res.json();
        } catch (e) {
            // 答えられないチャットは出さない
            console.error('[chatbot] knowledge を読み込めません:', knowledgePath, e);
            return;
        }
        loadCSS();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => buildWidget(data));
        } else {
            buildWidget(data);
        }
    }

    init();
})();
