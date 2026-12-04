const STORAGE_KEY = 'spindle_live_md_preview_enabled';

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderMarkdown(raw) {
  if (!raw || !raw.trim()) return '';

  // 1. Protect fenced code blocks before inline formatting
  const codeBlocks = [];
  let text = escapeHtml(raw).replace(/```(?:\w+)?\n?([\s\S]*?)```/g, (_, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre class="lmp-pre"><code>${code.replace(/\n$/, '')}</code></pre>`);
    return `\u0000CODEBLOCK_${idx}\u0000`;
  });

  // 2. Inline code
  const inlineCodes = [];
  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = inlineCodes.length;
    inlineCodes.push(`<code class="lmp-code">${code}</code>`);
    return `\u0000INLINECODE_${idx}\u0000`;
  });

  // 3. Block-level elements (headings, blockquotes, lists)
  const lines = text.split('\n').map((line) => {
    if (/^###\s+(.+)$/.test(line)) return line.replace(/^###\s+(.+)$/, '<h4>$1</h4>');
    if (/^##\s+(.+)$/.test(line)) return line.replace(/^##\s+(.+)$/, '<h3>$1</h3>');
    if (/^#\s+(.+)$/.test(line)) return line.replace(/^#\s+(.+)$/, '<h2>$1</h2>');
    if (/^&gt;\s?(.*)$/.test(line)) return line.replace(/^&gt;\s?(.*)$/, '<blockquote class="lmp-quote">$1</blockquote>');
    if (/^[-*]\s+(.+)$/.test(line)) return line.replace(/^[-*]\s+(.+)$/, '<div class="lmp-li">• $1</div>');
    return line;
  });
  text = lines.join('\n');

  // 4. Inline formatting
  text = text
    .replace(/\*\*\*([^\n*]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^\n*]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^\n_]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^\*])\*([^\n*]+?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^_])_([^\n_]+?)_(?!_)/g, '$1<em>$2</em>')
    .replace(/~~([^\n~]+?)~~/g, '<del>$1</del>')
    // Subtle highlight for RP dialogue in double quotes
    .replace(/"([^"\n]+)"/g, '<span class="lmp-dialogue">"$1"</span>');

  // 5. Preserve line breaks outside block tags
  text = text.replace(/\n/g, '<br>');
  text = text.replace(/(<\/(?:h2|h3|h4|blockquote|div|pre)>)<br>/g, '$1');

  // 6. Restore code blocks & inline code
  text = text.replace(/\u0000INLINECODE_(\d+)\u0000/g, (_, i) => inlineCodes[i]);
  text = text.replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_, i) => codeBlocks[i]);

  return text;
}

export function setup(ctx) {
  const composer = ctx.composer;
  if (!composer) return;

  let enabled = localStorage.getItem(STORAGE_KEY) !== 'false';

  const removeStyle = ctx.dom.addStyle(`
    .lmp-container {
      position: fixed;
      left: 50%;
      bottom: 84px;
      transform: translateX(-50%);
      width: min(760px, calc(100vw - 24px));
      max-height: 32vh;
      display: none;
      flex-direction: column;
      background: var(--lumiverse-surface, rgba(20, 22, 28, 0.94));
      color: var(--lumiverse-text, #e6e8ee);
      border: 1px solid var(--lumiverse-border, rgba(255, 255, 255, 0.12));
      border-radius: 12px;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
      backdrop-filter: blur(10px);
      z-index: 45;
      overflow: hidden;
      font-size: 0.92rem;
      line-height: 1.55;
    }
    .lmp-container.is-visible {
      display: flex;
    }
    .lmp-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 4px 10px;
      font-size: 0.72rem;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      opacity: 0.72;
      border-bottom: 1px solid var(--lumiverse-border, rgba(255, 255, 255, 0.08));
      user-select: none;
    }
    .lmp-close {
      background: transparent;
      border: none;
      color: inherit;
      cursor: pointer;
      font-size: 0.95rem;
      line-height: 1;
      padding: 2px 6px;
      border-radius: 6px;
    }
    .lmp-close:hover {
      background: rgba(255, 255, 255, 0.1);
    }
    .lmp-body {
      padding: 10px 12px;
      overflow-y: auto;
      word-break: break-word;
      -webkit-overflow-scrolling: touch;
    }
    .lmp-body em {
      opacity: 0.85;
    }
    .lmp-dialogue {
      color: var(--lumiverse-accent, #7dd3fc);
    }
    .lmp-quote {
      margin: 4px 0;
      padding-left: 10px;
      border-left: 3px solid var(--lumiverse-accent, #7dd3fc);
      opacity: 0.88;
    }
    .lmp-code {
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.08);
      font-family: monospace;
      font-size: 0.85em;
    }
    .lmp-pre {
      margin: 6px 0;
      padding: 8px 10px;
      border-radius: 8px;
      background: rgba(0, 0, 0, 0.35);
      overflow-x: auto;
      font-family: monospace;
      font-size: 0.84em;
    }
    .lmp-body h2, .lmp-body h3, .lmp-body h4 {
      margin: 4px 0;
      font-weight: 600;
    }
    .lmp-li {
      padding-left: 6px;
    }
  `);

  const root = ctx.dom.inject(
    'body',
    `
      <div class="lmp-container" aria-live="polite">
        <div class="lmp-header">
          <span>Markdown Preview</span>
          <button type="button" class="lmp-close" title="Hide preview">✕</button>
        </div>
        <div class="lmp-body"></div>
      </div>
    `
  );

  const container = root?.querySelector('.lmp-container') || ctx.dom.query('.lmp-container');
  const bodyEl = container?.querySelector('.lmp-body');
  const closeBtn = container?.querySelector('.lmp-close');

  function update(state) {
    if (!container || !bodyEl) return;
    const text = state?.text || '';
    const shouldShow = enabled && state?.mounted && text.trim().length > 0;

    if (!shouldShow) {
      container.classList.remove('is-visible');
      return;
    }

    bodyEl.innerHTML = renderMarkdown(text);
    container.classList.add('is-visible');
    bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  closeBtn?.addEventListener('click', () => {
    enabled = false;
    localStorage.setItem(STORAGE_KEY, 'false');
    update(composer.getState());
  });

  // Toggle inside the chat input bar's Extras popover
  let inputAction = null;
  if (ctx.ui?.registerInputBarAction) {
    inputAction = ctx.ui.registerInputBarAction({
      id: 'toggle-live-md-preview',
      label: 'Toggle Live Markdown',
      onClick: () => {
        enabled = !enabled;
        localStorage.setItem(STORAGE_KEY, String(enabled));
        update(composer.getState());
      },
    });
  }

  // Initial render + live listener
  update(composer.getState());
  const unsubComposer = composer.onChange((state) => update(state));

  return () => {
    unsubComposer?.();
    if (typeof inputAction === 'function') inputAction();
    else inputAction?.dispose?.();
    removeStyle?.();
    ctx.dom.cleanup();
  };
}
