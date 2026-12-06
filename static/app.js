'use strict';

const $ = id => document.getElementById(id);
const fields = {
    name: 'Название', login: 'Логин', password: 'Пароль',
    email: 'Почта', group: 'Группа', comment: 'Примечание',
};
const editor = $('editor');
const form = $('edit-form');
let key = '';
let revision = '';
let records = [];
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
let sortField = '';
let sortDirection = 1;
let editing = null;
let busy = false;
let noticeTimer;

function element(tag, value = '', className = '') {
    const node = document.createElement(tag);
    node.textContent = value;
    node.className = className;
    return node;
}

function button(label, action, className = '') {
    const node = element('button', label, className);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
}

function notice(message) {
    $('status').textContent = message;
    $('status').hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('status').hidden = true; }, 5000);
}

async function task(action) {
    if (busy) return;
    busy = true;
    const controls = [...document.querySelectorAll('button, input, textarea, select')];
    controls.forEach(control => { control.disabled = true; });
    try {
        await action();
    } catch (error) {
        if (editor.open) alert(error.message);
        else notice(error.message);
    } finally {
        controls.forEach(control => { control.disabled = false; });
        busy = false;
    }
}

async function api(path, method = 'GET', data) {
    const headers = { 'X-Encrypt-Key': key, 'X-Key-Encoding': 'hex' };
    if (data !== undefined) {
        headers['Content-Type'] = 'application/json';
        headers['If-Match'] = revision;
    }
    const response = await fetch('/api/passwords' + path, {
        method, headers, body: JSON.stringify(data), cache: 'no-store',
    });
    const body = await response.json();
    if (!response.ok) {
        throw new Error(typeof body.detail === 'string' ? body.detail : 'Ошибка запроса');
    }
    return { body, revision: response.headers.get('ETag') };
}

const table = $('records').closest('table');
const headers = [...table.querySelectorAll('th')];
const columns = [...table.querySelectorAll('col')];
const minimumWidths = [100, 110, 125, 172, 100, 88, 140];
const maximumWidth = 720;
const widthPreference = 'passreader.columnWidths';
let columnWidths;

try {
    const saved = JSON.parse(localStorage.getItem(widthPreference));
    if (Array.isArray(saved) && saved.length === columns.length &&
        saved.every((width, index) => Number.isInteger(width) && width >= minimumWidths[index] && width <= maximumWidth)) {
        columnWidths = saved;
    }
} catch {
    // Column resizing also works when settings storage is unavailable.
}

function applyColumnWidths() {
    if (!columnWidths) return;
    let total = 0;
    for (const [index, column] of columns.entries()) {
        const width = headers[index].hidden ? 0 : columnWidths[index];
        column.style.width = `${width}px`;
        headers[index].querySelector('.column-resize').setAttribute('aria-valuenow', columnWidths[index]);
        total += width;
    }
    table.style.width = `${total}px`;
    table.classList.add('columns-sized');
}

function resizeColumn(index, width) {
    columnWidths ??= headers.map((header, position) => Math.round(
        Math.min(maximumWidth, Math.max(minimumWidths[position], header.getBoundingClientRect().width)),
    ));
    const next = Math.min(maximumWidth, Math.max(minimumWidths[index], Math.round(width)));
    columnWidths[index] = next;
    applyColumnWidths();
}

function saveColumnWidths() {
    if (!columnWidths) return;
    try {
        localStorage.setItem(widthPreference, JSON.stringify(columnWidths));
    } catch {
        // Keep the current widths for this session.
    }
}

for (const [index, header] of headers.entries()) {
    const grip = element('span', '', 'column-resize');
    grip.tabIndex = 0;
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-orientation', 'vertical');
    grip.setAttribute('aria-label', `Ширина столбца «${header.textContent.trim()}»`);
    grip.setAttribute('aria-valuemin', minimumWidths[index]);
    grip.setAttribute('aria-valuemax', maximumWidth);
    grip.title = 'Перетащите границу или используйте ← →';
    header.append(grip);
    const observer = new ResizeObserver(() => {
        if (!header.offsetWidth || columnWidths) return;
        const width = Math.min(maximumWidth, Math.max(minimumWidths[index], header.offsetWidth));
        grip.setAttribute('aria-valuenow', width);
    });
    observer.observe(header);

    let drag;
    grip.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        grip.focus({ preventScroll: true });
        drag = { x: event.clientX, width: header.getBoundingClientRect().width };
        grip.setPointerCapture(event.pointerId);
        table.classList.add('columns-dragging');
    });
    grip.addEventListener('pointermove', event => {
        if (!drag || !grip.hasPointerCapture(event.pointerId)) return;
        if (event.clientX === drag.x && !drag.moved) return;
        drag.moved = true;
        resizeColumn(index, drag.width + event.clientX - drag.x);
    });
    grip.addEventListener('lostpointercapture', () => {
        drag = undefined;
        table.classList.remove('columns-dragging');
        saveColumnWidths();
    });
    grip.addEventListener('keydown', event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const step = event.shiftKey ? 32 : 8;
        resizeColumn(index, (columnWidths?.[index] ?? header.getBoundingClientRect().width) +
            (event.key === 'ArrowRight' ? step : -step));
        saveColumnWidths();
    });
}


function updateGroups() {
    const filter = $('group-filter');
    const previous = filter.value;
    const groups = [...new Set(records.map(item => item.group).filter(Boolean))].sort(collator.compare);
    filter.replaceChildren(new Option('Все группы', ''), ...groups.map(group => new Option(group, group)));
    if (groups.includes(previous)) filter.value = previous;
    filter.hidden = groups.length === 0;
    $('groups').replaceChildren(...groups.map(group => new Option(group)));
    document.querySelector('th[data-group-column]').hidden = filter.hidden;
    if (filter.hidden && sortField === 'group') sortField = '';
    applyColumnWidths();
}

function render() {
    const terms = $('search').value.toLocaleLowerCase().trim().split(/\s+/);
    const group = $('group-filter').value;
    const visible = records.map((item, index) => ({ item, index })).filter(({ item }) => {
        const searchable = [item.name, item.login, item.email, item.group, item.comment]
            .join(' ').toLocaleLowerCase();
        return (!group || item.group === group) && terms.every(term => searchable.includes(term));
    });
    if (sortField) {
        visible.sort(({ item: left }, { item: right }) => {
            const a = String(left[sortField] ?? '').trim();
            const b = String(right[sortField] ?? '').trim();
            if (!a || !b) return Number(!a) - Number(!b);
            return sortDirection * collator.compare(a, b);
        });
    }
    for (const control of document.querySelectorAll('[data-sort]')) {
        const heading = control.parentElement;
        const active = control.dataset.sort === sortField;
        if (active) heading.setAttribute('aria-sort', sortDirection === 1 ? 'ascending' : 'descending');
        else heading.removeAttribute('aria-sort');
        control.lastElementChild.textContent = active ? (sortDirection === 1 ? '↑' : '↓') : '↕';
    }
    $('count').textContent = visible.length === records.length
        ? `Записей: ${records.length}` : `${visible.length} из ${records.length}`;
    $('empty').hidden = visible.length > 0;
    $('empty').textContent = records.length ? 'Ничего не найдено' : 'Добавьте первую запись';
    const rows = document.createDocumentFragment();
    for (const { item, index } of visible) rows.append(recordRow(item, index));
    $('records').replaceChildren(rows);
}

function copyButton(value, label) {
    const control = button('⧉', () => copy(value), 'cell-button cell-copy');
    control.title = `Копировать: ${label}`;
    control.setAttribute('aria-label', control.title);
    return control;
}

function recordRow(item, index) {
    const row = element('tr');
    const name = element('td', item.name || 'Без названия', 'record-name');
    row.append(name, textCell(item.login, 'Логин'), textCell(item.email, 'Почта'));
    const password = element('td');
    if (item.password) {
        const tools = element('div', '', 'cell-with-tools');
        const text = element('span', '••••••••', 'cell-value record-secret');
        let shown = false;
        const reveal = button('Показать', () => {
            shown = !shown;
            text.textContent = shown ? item.password : '••••••••';
            reveal.textContent = shown ? 'Скрыть' : 'Показать';
            text.classList.toggle('is-revealed', shown);
        }, 'cell-button');
        tools.append(text, reveal, copyButton(item.password, 'Пароль'));
        password.append(tools);
    }
    row.append(password);
    const comment = element('td', '', 'cell-comment');
    const note = String(item.comment ?? '');
    if (note.length > 100 || note.includes('\n')) {
        const details = element('details');
        const excerpt = note.replace(/\s+/g, ' ').slice(0, 68);
        details.append(element('summary', excerpt + '…'), element('div', note, 'cell-value'));
        comment.append(details);
    } else {
        comment.textContent = note;
    }
    row.append(comment);
    const group = element('td', item.group ?? '');
    group.hidden = $('group-filter').hidden;
    row.append(group);
    const actions = element('td');
    const tools = element('div', '', 'cell-actions');
    tools.append(button('Изменить', () => openEditor(index), 'cell-button'));
    tools.append(button('Удалить', () => {
        if (!confirm(`Удалить «${item.name || 'Без названия'}»?`)) return;
        task(async () => {
            await api('', 'DELETE', { index });
            await refresh();
            notice('Запись удалена');
        });
    }, 'cell-button danger'));
    actions.append(tools);
    row.append(actions);
    return row;
}

function textCell(value, label) {
    const cell = element('td');
    if (value) {
        const tools = element('div', '', 'cell-with-tools');
        const text = element('span', value, 'cell-value');
        text.title = value;
        tools.append(text, copyButton(value, label));
        cell.append(tools);
    }
    return cell;
}

async function copy(value) {
    try {
        await navigator.clipboard.writeText(String(value));
        notice('Скопировано');
    } catch {
        notice('Браузер не разрешил копирование');
    }
}



async function refresh() {
    const snapshot = await api('');
    records = snapshot.body;
    revision = snapshot.revision;
    updateGroups();
    render();
}

function setLocked(locked) {
    $('unlock').hidden = !locked;
    $('vault').hidden = locked;
    $('vault-tools').hidden = locked;
}

$('unlock').addEventListener('submit', event => {
    event.preventDefault();
    const input = $('key');
    const entered = input.value.trim();
    if (!entered) {
        notice('Введите мастер-ключ');
        return;
    }
    task(async () => {
        key = Array.from(new TextEncoder().encode(entered), byte => byte.toString(16).padStart(2, '0')).join('');
        try {
            await refresh();
        } catch (error) {
            key = '';
            throw error;
        }
        input.value = '';
        setLocked(false);
        $('status').hidden = true;
        $('search').disabled = false;
        $('search').focus();
    });
});

$('lock').addEventListener('click', () => {
    key = revision = '';

    records = [];
    editor.close();
    form.reset();
    $('search').value = '';
    $('file-menu').open = false;
    $('status').hidden = true;
    updateGroups();
    render();
    setLocked(true);
    $('key').focus();
});

function openEditor(index) {
    editing = index;
    const item = records[index];
    $('editor-title').textContent = item ? 'Изменить запись' : 'Новая запись';
    for (const field of Object.keys(fields)) form.elements[field].value = item?.[field] ?? '';
    editor.showModal();
    form.elements.name.focus();
}

editor.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
});
editor.addEventListener('close', () => form.reset());
$('cancel').addEventListener('click', () => editor.close());
$('add').addEventListener('click', () => openEditor(null));
$('refresh').addEventListener('click', () => task(refresh));
$('search').addEventListener('input', render);
$('group-filter').addEventListener('change', render);

for (const control of document.querySelectorAll('[data-sort]')) {
    control.addEventListener('click', () => {
        const field = control.dataset.sort;
        if (sortField !== field) {
            sortField = field;
            sortDirection = 1;
        } else if (sortDirection === 1) {
            sortDirection = -1;
        } else {
            sortField = '';
        }
        render();
    });
}

form.addEventListener('submit', event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    data.name = data.name.trim();
    if (!data.name) {
        form.elements.name.focus();
        return;
    }
    task(async () => {
        const previous = records[editing] || {};
        await api('/item', 'POST', { ...previous, ...data, _index: editing });

        editor.close();
        await refresh();
        notice('Запись сохранена');
    });
});

$('export').addEventListener('click', () => {
    $('file-menu').open = false;
    if (!confirm('Экспортировать записи в JSON с открытыми паролями?')) return;
    task(async () => {
        const { body } = await api('');
        const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'passwords.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        notice('Экспорт завершён');
    });
});

$('import').addEventListener('click', () => {
    $('file-menu').open = false;
    $('file').click();
});
$('file').addEventListener('change', () => {
    const [file] = $('file').files;
    $('file').value = '';
    if (!file || !key) return;
    task(async () => {
        let data;
        try {
            data = JSON.parse(await file.text());
        } catch {
            throw new Error('Не удалось прочитать JSON');
        }
        if (!Array.isArray(data) || !data.every(item => typeof item?.name === 'string' && item.name.trim())) {
            throw new Error('Нужен массив записей с полем name');
        }
        if (!confirm(`Заменить все текущие записи? Записей в файле: ${data.length}.`)) return;
        await api('/import', 'POST', data);

        await refresh();
        notice('Импорт завершён');
    });
});
