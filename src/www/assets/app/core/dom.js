// DOM helpers. Text is always assigned through text nodes, never innerHTML,
// so server data cannot inject markup.

const SVG_NS = 'http://www.w3.org/2000/svg';

function append(parent, child) {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) {
    child.forEach((c) => append(parent, c));
    return;
  }
  parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
}

function applyProps(el, props) {
  if (!props) return;
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') {
      el.setAttribute('class', Array.isArray(value) ? value.filter(Boolean).join(' ') : value);
    } else if (key === 'style' && typeof value === 'object') {
      Object.assign(el.style, value);
    } else if (key === 'on') {
      for (const [event, handler] of Object.entries(value)) el.addEventListener(event, handler);
    } else if (key === 'ref') {
      value(el);
    } else if (key in el && typeof value !== 'string' && el.namespaceURI !== SVG_NS) {
      el[key] = value;
    } else if (value === true) {
      el.setAttribute(key, '');
    } else {
      el.setAttribute(key, String(value));
    }
  }
}

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  applyProps(el, props);
  append(el, children);
  return el;
}

export function svg(tag, props, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  applyProps(el, props);
  append(el, children);
  return el;
}

export function mount(container, ...children) {
  container.replaceChildren();
  append(container, children);
  return container;
}

// ---------------------------------------------------------------- toasts

let toastHost;

export function toast(message, type = 'info') {
  if (!toastHost) {
    toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(toastHost);
  }
  const item = h('div', { class: ['toast', `toast-${type}`] }, message);
  toastHost.appendChild(item);
  setTimeout(() => item.remove(), type === 'error' ? 6000 : 3000);
}

export function showError(error) {
  toast(error && error.message ? error.message : String(error), 'error');
}

// ---------------------------------------------------------------- dialogs

export function modal({ title, body, actions = [], wide = false, onClose }) {
  const previous = document.activeElement;
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    if (previous && previous.focus) previous.focus();
    if (onClose) onClose();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  const footer = actions.length
    ? h('div', { class: 'modal-actions' }, actions.map((a) => button(a.label, () => a.onClick(close), a.kind || 'secondary')))
    : null;
  const dialog = h(
    'div',
    { class: ['modal', wide && 'modal-wide'], role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'modal-header' }, h('h3', null, title), h('button', { class: 'icon-button', 'aria-label': '关闭', on: { click: close } }, '×')),
    h('div', { class: 'modal-body' }, body),
    footer,
  );
  const overlay = h('div', { class: 'overlay', on: { mousedown: (e) => e.target === overlay && close() } }, dialog);
  document.body.appendChild(overlay);
  document.addEventListener('keydown', onKey);
  const focusable = dialog.querySelector('input,select,textarea,button.primary');
  if (focusable) focusable.focus();
  return { close, dialog };
}

export function confirmDialog(message, { title = '请确认', confirmLabel = '确定', danger = false } = {}) {
  return new Promise((resolve) => {
    let decided = false;
    modal({
      title,
      body: h('p', { class: 'pre-line' }, message),
      actions: [
        { label: '取消', onClick: (close) => close() },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: (close) => { decided = true; close(); } },
      ],
      onClose: () => resolve(decided),
    });
  });
}

// Shows a form in a dialog. submit(values) may throw to keep the dialog open.
export function formDialog({ title, fields, submitLabel = '保存', submit, wide = false, intro }) {
  const form = buildForm(fields);
  let busy = false;
  const { close } = modal({
    title,
    wide,
    body: [intro ? h('p', { class: 'muted' }, intro) : null, form.element],
    actions: [
      { label: '取消', onClick: (c) => c() },
      {
        label: submitLabel,
        kind: 'primary',
        onClick: async (c) => {
          if (busy || !form.validate()) return;
          busy = true;
          try {
            await submit(form.values());
            c();
          } catch (error) {
            showError(error);
          } finally {
            busy = false;
          }
        },
      },
    ],
  });
  form.element.addEventListener('submit', (e) => e.preventDefault());
  return { close, form };
}

// ---------------------------------------------------------------- controls

export function button(label, onClick, kind = 'secondary', props = {}) {
  return h('button', { type: 'button', class: ['btn', kind, props.class], ...props, on: { click: onClick } }, label);
}

// Runs an async action while showing busy state on the button.
export function actionButton(label, action, kind = 'secondary', props = {}) {
  const el = button(label, async () => {
    if (el.disabled) return;
    el.disabled = true;
    try {
      await action();
    } catch (error) {
      showError(error);
    } finally {
      el.disabled = false;
    }
  }, kind, props);
  return el;
}

export function badge(text, kind = 'neutral') {
  return h('span', { class: ['badge', `badge-${kind}`] }, text);
}

export function toggle(checked, onChange, label) {
  const input = h('input', { type: 'checkbox', checked: !!checked });
  input.addEventListener('change', async () => {
    input.disabled = true;
    try {
      await onChange(input.checked);
    } catch (error) {
      input.checked = !input.checked;
      showError(error);
    } finally {
      input.disabled = false;
    }
  });
  return h('label', { class: 'switch' }, input, h('span', { class: 'slider' }), label ? h('span', null, label) : null);
}

export function copyButton(text, label = '复制') {
  return button(label, () => copyText(text), 'ghost small');
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = h('textarea', { readonly: true, style: { position: 'fixed', opacity: '0' } }, text);
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  toast('已复制');
}

export function loading(text = '加载中…') {
  return h('div', { class: 'loading' }, text);
}

export function empty(text = '暂无数据') {
  return h('div', { class: 'empty' }, text);
}

export function card(title, ...children) {
  return h('section', { class: 'card' }, title ? h('h2', { class: 'card-title' }, title) : null, children);
}

// columns: [{ title, render(row) | key, class }]
export function table(columns, rows, { emptyText } = {}) {
  if (!rows || rows.length === 0) return empty(emptyText);
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'table' },
      h('thead', null, h('tr', null, columns.map((c) => h('th', { class: c.class }, c.title)))),
      h(
        'tbody',
        null,
        rows.map((row) => h('tr', null, columns.map((c) => h('td', { class: c.class }, c.render ? c.render(row) : row[c.key])))),
      ),
    ),
  );
}

// ---------------------------------------------------------------- forms

// field types: text, password, number, textarea, select, checkbox, hidden.
// { name, label, type, value, options: [{value,label}], required, hint, placeholder, min, max, step, rows }
export function buildForm(fields) {
  const inputs = {};
  const rows = fields.map((f) => {
    if (f.type === 'section') return h('h4', { class: 'form-section' }, f.label);
    if (f.type === 'note') return h('p', { class: 'muted small' }, f.label);
    let input;
    const common = { name: f.name, id: `f-${f.name}`, required: !!f.required, placeholder: f.placeholder, disabled: !!f.disabled };
    if (f.type === 'textarea') {
      input = h('textarea', { ...common, rows: f.rows || 4, spellcheck: false }, f.value ?? '');
    } else if (f.type === 'select') {
      input = h('select', common, (f.options || []).map((o) => h('option', { value: o.value, selected: String(o.value) === String(f.value ?? '') }, o.label)));
    } else if (f.type === 'checkbox') {
      input = h('input', { ...common, type: 'checkbox', checked: !!f.value });
    } else {
      input = h('input', {
        ...common,
        type: f.type || 'text',
        value: f.value ?? '',
        min: f.min,
        max: f.max,
        step: f.step,
        autocomplete: f.autocomplete || 'off',
      });
    }
    inputs[f.name] = { input, field: f };
    if (f.type === 'hidden') return input;
    if (f.type === 'checkbox') {
      return h('div', { class: 'form-row' }, h('label', { class: 'checkbox' }, input, h('span', null, f.label)), f.hint ? h('div', { class: 'hint' }, f.hint) : null);
    }
    return h(
      'div',
      { class: 'form-row' },
      h('label', { for: common.id }, f.label, f.required ? h('span', { class: 'req' }, ' *') : null),
      input,
      f.hint ? h('div', { class: 'hint' }, f.hint) : null,
    );
  });
  const element = h('form', { class: 'form', novalidate: true }, rows);
  return {
    element,
    inputs,
    values() {
      const out = {};
      for (const [name, { input, field }] of Object.entries(inputs)) {
        if (field.type === 'checkbox') out[name] = input.checked;
        else if (field.type === 'number') out[name] = input.value === '' ? null : Number(input.value);
        else out[name] = field.trim === false ? input.value : input.value.trim();
      }
      return out;
    },
    validate() {
      for (const { input, field } of Object.values(inputs)) {
        if (field.required && field.type !== 'checkbox' && input.value.trim() === '') {
          toast(`请填写「${field.label}」`, 'error');
          input.focus();
          return false;
        }
      }
      return true;
    },
  };
}
