const STORAGE_KEY = 'spindle_live_md_inline_enabled';

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInlineMarkdown(raw) {
  if (!raw) return '';

  // 1. Protect fenced code blocks
  const codeBlocks = [];
  let text = escapeHtml(raw).replace(/(```[^\n]*\n?)([\s\S]*?)(```)/g, (_, open, body, close) => {
    const idx = codeBlocks.length;
    codeBlocks.push(
      `<span class="lmi-syntax">${open}</span><span class="lmi-codeblock">${body}</span><span class="lmi-syntax">${close}</span>`
    );
    return `\u0000CB_${idx}\u0000`;
  });

  // 2. Protect inline code
  const inlineCodes = [];
  text = text.replace(/(`)([^`\n]+)(`)/g, (_, open, body, close) => {
    const idx = inlineCodes.length;
    inlineCodes.push(
      `<span class="lmi-syntax">${open}</span><span class="lmi-code">${body}</span><span class="lmi-syntax">${close}</span>`
    );
    return `\u0000IC_${idx}\u0000`;
  });

  // 3. Line-level formatting (headings & blockquotes)
  text = text
    .split('\n')
    .map((line) => {
      if (/^(#{1,3})(\s+)(.+)$/.test(line)) {
        return line.replace(/^(#{1,3})(\s+)(.+)$/, '<span class="lmi-syntax">$1</span>$2<span class="lmi-heading">$3</span>');
      }
      if (/^(&gt;)(\s?)(.*)$/.test(line)) {
        return line.replace(/^(&gt;)(\s?)(.*)$/, '<span class="lmi-syntax">$1</span>$2<span class="lmi-quote">$3</span>');
      }
      return line;
    })
    .join('\n');

  // 4. Inline formatting (preserves exact character widths for cursor alignment)
  text = text
    .replace(/\*\*\*([^\n*]+?)\*\*\*/g, '<span class="lmi-syntax">***</span><span class="lmi-bold lmi-italic">$1</span><span class="lmi-syntax">***</span>')
    .replace(/\*\*([^\n*]+?)\*\*/g, '<span class="lmi-syntax">**</span><span class="lmi-bold">$1</span><span class="lmi-syntax">**</span>')
    .replace(/__([^\n_]+?)__/g, '<span class="lmi-syntax">__</span><span class="lmi-bold">$1</span><span class="lmi-syntax">__</span>')
    .replace(/(^|[^*])\*([^\n*]+?)\*(?!\*)/g, '$1<span class="lmi-syntax">*</span><span class="lmi-italic">$2</span><span class="lmi-syntax">*</span>')
    .replace(/(^|[^_])_([^\n_]+?)_(?!_)/g, '$1<span class="lmi-syntax">_</span><span class="lmi-italic">$2</span><span class="lmi-syntax">_</span>')
    .replace(/~~([^\n~]+?)~~/g, '<span class="lmi-syntax">~~</span><span class="lmi-strike">$1</span><span class="lmi-syntax">~~</span>')
    .replace(/&quot;((?:(?!&quot;)[^\n])+?)&quot;/g, '<span class="lmi-dialogue">&quot;$1&quot;</span>')
    .replace(/\(\(([^\n]+?)\)\)/g, '<span class="lmi-ooc">(($1))</span>');

  // 5. Restore code segments
  text = text.replace(/\u0000IC_(\d+)\u0000/g, (_, i) => inlineCodes[i]);
  text = text.replace(/\u0000CB_(\d+)\u0000/g, (_, i) => codeBlocks[i]);

  // Keep trailing empty line height synced with textarea
  if (raw.endsWith('\n')) text += '\u200b';

  return text;
}

function findComposerTextarea() {
  const candidates = Array.from(document.querySelectorAll('textarea'));
  // Prefer visible textareas positioned near the bottom (chat composer) and outside modals
  const visible = candidates.filter((el) => {
    const rect = el.getBoundingClientRect();
    const inModal = el.closest('[role="dialog"], .modal, [data-modal]');
    return rect.width > 80 && rect.height > 20 && !inModal;
  });
  if (!visible.length) return null;
  // Pick the lowest textarea on screen
  visible.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
  return visible[0];
}

export function setup(ctx) {
  const composer = ctx.composer;
  if (!composer) return;

  let enabled = localStorage.getItem(STORAGE_KEY) !== 'false';
  let activeTextarea = null;
  let mirrorEl = null;
  let resizeObserver = null;

  const removeStyle = ctx.dom.addStyle(`
    .lmi-textarea-active {
      position: relative !important;
      z-index: 2 !important;
      color: transparent !important;
      -webkit-text-fill-color: transparent !important;
      background: transparent !important;
      caret-color: var(--lumiverse-text, #e6e8ee) !important;
    }
    .lmi-textarea-active::placeholder {
      color: var(--lumiverse-text-muted, rgba(230, 232, 238, 0.45)) !important;
      -webkit-text-fill-color: var(--lumiverse-text-muted, rgba(230, 232, 238, 0.45)) !important;
    }
    .lmi-mirror {
      position: absolute;
      z-index: 1;
      pointer-events: none;
      overflow: hidden;
      white-space: pre-wrap;
      word-wrap: break-word;
      overflow-wrap: break-word;
      color: var(--lumiverse-text, #e6e8ee);
      background: transparent;
      user-select: none;
    }
    .lmi-syntax {
      opacity: 0.3;
    }
    /* Faux-bold via text-shadow prevents horizontal cursor drift */
    .lmi-bold {
      text-shadow: 0 0 0.55px currentColor, 0 0 0.55px currentColor;
    }
    .lmi-italic {
      font-style: italic;
      opacity: 0.88;
    }
    .lmi-strike {
      text-decoration: line-through;
      opacity: 0.6;
    }
    .lmi-dialogue {
      color: var(--lumiverse-accent, #7dd3fc);
    }
    .lmi-heading {
      color: var(--lumiverse-accent, #7dd3fc);
      text-shadow: 0 0 0.55px currentColor;
    }
    .lmi-quote {
      opacity: 0.8;
      font-style: italic;
    }
    .lmi-ooc {
      opacity: 0.55;
      font-style: italic;
    }
    .lmi-code, .lmi-codeblock {
      background: rgba(255, 255, 255, 0.09);
      border-radius: 3px;
    }
  `);

  function syncGeometry() {
    if (!activeTextarea || !mirrorEl) return;
    const cs = getComputedStyle(activeTextarea);
    const s = mirrorEl.style;

    s.top = `${activeTextarea.offsetTop}px`;
    s.left = `${activeTextarea.offsetLeft}px`;
    s.width = `${activeTextarea.offsetWidth}px`;
    s.height = `${activeTextarea.offsetHeight}px`;

    s.fontFamily = cs.fontFamily;
    s.fontSize = cs.fontSize;
    s.fontWeight = cs.fontWeight;
    s.lineHeight = cs.lineHeight;
    s.letterSpacing = cs.letterSpacing;
    s.wordSpacing = cs.wordSpacing;
    s.textAlign = cs.textAlign;
    s.textIndent = cs.textIndent;
    s.tabSize = cs.tabSize;
    s.boxSizing = cs.boxSizing;

    s.paddingTop = cs.paddingTop;
    s.paddingRight = cs.paddingRight;
    s.paddingBottom = cs.paddingBottom;
    s.paddingLeft = cs.paddingLeft;
    s.borderTopWidth = cs.borderTopWidth;
    s.borderRightWidth = cs.borderRightWidth;
    s.borderBottomWidth = cs.borderBottomWidth;
    s.borderLeftWidth = cs.borderLeftWidth;
    s.borderStyle = 'solid';
    s.borderColor = 'transparent';

    mirrorEl.scrollTop = activeTextarea.scrollTop;
    mirrorEl.scrollLeft = activeTextarea.scrollLeft;
  }

  function syncContent(text) {
    if (!mirrorEl || !activeTextarea) return;
    if (!enabled) {
      activeTextarea.classList.remove('lmi-textarea-active');
      mirrorEl.style.display = 'none';
      return;
    }
    activeTextarea.classList.add('lmi-textarea-active');
    mirrorEl.style.display = 'block';
    mirrorEl.innerHTML = renderInlineMarkdown(text ?? activeTextarea.value);
    syncGeometry();
  }

  function handleScroll() {
    if (!activeTextarea || !mirrorEl) return;
    mirrorEl.scrollTop = activeTextarea.scrollTop;
    mirrorEl.scrollLeft = activeTextarea.scrollLeft;
  }

  function handleInput() {
    syncContent(activeTextarea?.value);
  }

  function detach() {
    if (activeTextarea) {
      activeTextarea.classList.remove('lmi-textarea-active');
      activeTextarea.removeEventListener('scroll', handleScroll);
      activeTextarea.removeEventListener('input', handleInput);
    }
    resizeObserver?.disconnect();
    resizeObserver = null;
    mirrorEl?.remove();
    mirrorEl = null;
    activeTextarea = null;
  }

  function attachIfNeeded() {
    const ta = findComposerTextarea();
    if (!ta) {
      if (activeTextarea) detach();
      return;
    }
    if (ta === activeTextarea && mirrorEl?.isConnected) {
      syncGeometry();
      return;
    }

    detach();
    activeTextarea = ta;

    const parent = ta.parentElement;
    if (parent && getComputedStyle(parent).position === 'static') {
      parent.style.position = 'relative';
    }

    mirrorEl = document.createElement('div');
    mirrorEl.className = 'lmi-mirror';
    mirrorEl.setAttribute('aria-hidden', 'true');
    ta.insertAdjacentElement('beforebegin', mirrorEl);

    ta.addEventListener('scroll', handleScroll, { passive: true });
    ta.addEventListener('input', handleInput, { passive: true });

    resizeObserver = new ResizeObserver(() => syncGeometry());
    resizeObserver.observe(ta);

    syncContent(composer.getState()?.text ?? ta.value);
  }

  // Watch for route/chat switches that remount the composer
  const domObserver = new MutationObserver(() => {
    if (!activeTextarea || !activeTextarea.isConnected) {
      attachIfNeeded();
    }
  });
  domObserver.observe(document.body, { childList: true, subtree: true });

  // Toggle inside the chat input bar's Extras menu
  let inputAction = null;
  if (ctx.ui?.registerInputBarAction) {
    inputAction = ctx.ui.registerInputBarAction({
      id: 'toggle-live-md-inline',
      label: 'Toggle Live Markdown',
      onClick: () => {
        enabled = !enabled;
        localStorage.setItem(STORAGE_KEY, String(enabled));
        attachIfNeeded();
        syncContent(composer.getState()?.text ?? activeTextarea?.value);
      },
    });
  }

  attachIfNeeded();
  const unsubComposer = composer.onChange((state) => {
    if (!activeTextarea || !activeTextarea.isConnected) attachIfNeeded();
    syncContent(state?.text);
  });

  return () => {
    unsubComposer?.();
    domObserver.disconnect();
    detach();
    if (typeof inputAction === 'function') inputAction();
    else inputAction?.dispose?.();
    removeStyle?.();
  };
}
