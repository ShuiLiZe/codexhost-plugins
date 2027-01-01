// Offline doubles for the two Host menu DOMs and the public extension APIs.
// Both composers share this catalog, including a fast variant and a duplicate title.
const prefix = platform === 'web' ? 'data-cx-ext-codex-api-providers-' : 'data-cx-codex-api-providers-';
const settings = {modelVisibility: [
  {id: 'alpha', name: 'Alpha', hidden: [
    {id: 'm2', label: 'Two', labels: ['Two fast'], ids: ['m2-fast']},
    {id: 'm4', label: 'Four'},
    {id: 'm5', label: null, labels: ['Alias-only']},
  ]},
  {id: 'beta', name: 'Beta', hidden: [{id: 'm1', label: 'One'}]},
]};
const catalog = [
  ['One', 'm1'], ['Two', 'm2'], ['Two fast', 'm2-fast'], ['Three', 'm3'],
  ['Four', 'm4'], ['Shared', 'm5'], ['Shared', 'm6'],
];
const access = {modelAccess:[
  {id:'alpha', name:'Alpha', only:true, allowed:[
    {id:'m1',label:'One'}, {id:'m3',label:'Three'}, {id:'next',label:'Not loaded'}
  ], removed:[{id:'m2',label:'Two',labels:['Two fast'],ids:['m2-fast']}]},
  {id:'beta', name:'Beta', only:false, allowed:[{id:'m6',label:'Shared'}],
    removed:[{id:'m2',label:'Two',labels:['Two fast'],ids:['m2-fast']},{id:'m5',label:'Shared'}]},
]};
const only = (...allowed) => send({modelAccess:[{...access.modelAccess[0],allowed},access.modelAccess[1]]});
const listeners = new Set(), events = [], mounted = new Set();
let writes = 0, reads = 0;

function elem(tag, parent, attrs = {}) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  parent.append(el);
  return el;
}

const api = {
  signal: new AbortController().signal,
  storage: {
    async get() { reads++; return settings; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  },
  dom: {
    mark(target, key) { writes++; target.setAttribute(prefix + key, ''); },
    unmark(target, key) { writes++; target.removeAttribute(prefix + key); },
    mount(root, parent) {
      if (platform === 'web') {
        const container = elem('div', root);
        mounted.add(container);
        return {container, dispose() { container.remove(); mounted.delete(container); }};
      }
      parent.append(root);
      mounted.add(root);
    },
  },
};

function send(value = settings) {
  listeners.forEach(fn => fn(value));
}
function visible(menu) {
  return [...menu.querySelectorAll('button[role=menuitemradio]')].filter(b => b.offsetHeight > 0).map(b => b.title);
}
function favorite(row,id,value) {
  const button=elem('button',row,{role:'menuitem','aria-pressed':'false'});
  button.textContent='☆';
  button.addEventListener('click',()=>events.push([id,'favorite',value]));
}
function clickRow(menu,title) {
  const button=[...menu.querySelectorAll('button[role=menuitemradio]')].find(b=>b.title===title);
  button.click();
  button.nextElementSibling.click();
}
function measure() {
  return {writes, reads, listeners: listeners.size, mounted: [...mounted].filter(el => el.isConnected).length};
}

// Web renders the menu in a portal, replacing search matches on every keystroke.
function web(id, name, items = catalog) {
  const card = elem('div', document.body, {'data-composer-card': id});
  const controls = elem('div', card);
  const entry = elem('div', controls);
  const agent = elem('button', controls, {'data-harness-trigger': '', title: name});
  elem('button', entry, {'aria-haspopup': 'menu', 'aria-controls': id + '-menu', 'aria-expanded': 'true'});
  const host = elem('div', document.body, {id: id + '-menu'});
  const panel = elem('div', host, {role: 'group', 'aria-label': '模型'});
  const header = elem('div', panel, {class: 'panel-header'});
  elem('button', header, {'aria-label': '返回'}).textContent = '‹';
  elem('span', header).textContent = '模型';
  const count = elem('span', header);
  elem('button', header, {'aria-label': '刷新', title: '刷新'}).textContent = '↻';
  const search = items.length > 4 ? elem('input', panel, {
    role: 'searchbox', 'aria-controls': id + '-models', type: 'text',
  }) : null;
  const menu = elem('div', panel, {id: id + '-models', role: 'menu'});
  let index = 0, models;
  function highlight(i) {
    index = i;
    models.forEach((radio, j) => radio.toggleAttribute('data-highlighted', index === j));
    search?.setAttribute('aria-activedescendant', models[index]?.id || '');
  }
  function draw(list = items) {
    items = list;
    const filter = search?.value.toLowerCase() || '';
    menu.replaceChildren();
    const matches = items.filter(([title]) => title.toLowerCase().includes(filter));
    models = matches.map(([title, value], j) => {
      const row = elem('div', menu, {role: 'none', 'data-slide-item': ''});
      const radio = elem('button', row, {
        role: 'menuitemradio', title, id: id + '-model-' + j, 'aria-checked': value === 'm2',
      });
      radio.textContent = title;
      radio.addEventListener('focus', () => highlight(j));
      radio.addEventListener('click', () => events.push([id, value]));
      favorite(row,id,value);
      return radio;
    });
    highlight(0);
    count.textContent = filter ? '(' + models.length + ' / ' + items.length + ')' : '(' + items.length + ')';
    menu.hidden = !models.length;
  }
  search?.addEventListener('input', () => draw());
  // The unfiltered Host highlight can start on a hidden item after search.
  host.addEventListener('keydown', e => {
    if (e.isComposing || e.defaultPrevented) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      highlight((index + (e.key === 'ArrowDown' ? 1 : -1) + models.length) % models.length);
      if (search) search.focus();
      else models[index]?.focus();
    }
    if ((e.key === 'Enter' || e.key === 'Tab' && !e.shiftKey) && search === e.target) {
      e.preventDefault();
      models[index]?.click();
    }
  });
  draw();
  return {agent, menu, host, draw, highlight, count, header};
}

// Desktop keeps all model IDs in a popover and hides nonmatching rows in place.
function desktop(id, agentId, items = catalog) {
  const owner = elem('div', document.body, {'data-codexhost-agent-control': id});
  const trigger = elem('button', owner, {'aria-haspopup': 'menu'});
  const icon = elem('span', trigger, {'data-agent': agentId});
  const menu = elem('div', document.body, {
    role: 'menu', popover: 'manual', 'data-codexhost-model-scrollable': 'true', id: id + '-model-submenu',
  });
  const search = elem('input', menu, {type: 'search'});
  const rows = items.map(([title, model]) => {
    const row = elem('div', menu, {role: 'presentation', 'data-codexhost-model-row': 'true'});
    const radio = elem('button', row, {role: 'menuitemradio', title, 'data-model-id': model});
    radio.textContent = title;
    radio.addEventListener('click', () => events.push([id, model]));
    favorite(row,id,model);
    return {row, title};
  });
  search.addEventListener('input', () => {
    for (const {row, title} of rows) row.hidden = !title.toLowerCase().includes(search.value.toLowerCase());
  });
  menu.showPopover();
  return {menu, icon};
}

// RoleEditorDrawer and its SelectField are siblings in a portal. Desktop mounts
// that portal next to the React root, inside the roles surface's open shadow.
function roleEditor() {
  let portal = document.body, host;
  if (platform === 'desktop') {
    host = elem('div', document.body, {'data-codexhost-desktop-surface-host': 'roles'});
    const shadow = host.attachShadow({mode: 'open'});
    elem('div', shadow);
    portal = elem('div', shadow);
  }
  const style = elem('style', portal);
  style.textContent = `
    .role-layer { position:fixed; inset:0; background:#eef2f8; z-index:8; font:16px system-ui }
    .role-layer > div, .role-menu { position:fixed; top:32px; left:calc(50% - 155px);
      box-sizing:border-box; width:310px; padding:12px; background:white; border-radius:12px }
    .role-layer label { display:inline-block; width:90px }
    .role-layer button, .role-menu button { width:180px; border:0; font:16px system-ui; color:#182743;
      background:#f0f4fb; padding:10px; margin:2px; border-radius:6px; text-align:left }
    .role-menu { top:194px; z-index:10; box-shadow:0 2px 12px #14284435; max-height:220px; overflow:auto }
    .role-menu button { background:white; width:95%; text-overflow:ellipsis; overflow:hidden; white-space:nowrap }
    .role-menu button:focus { background:#eaf0fe }
  `;
  const layer = elem('div', portal, {role: 'presentation', class: 'role-layer'});
  const editor = elem('div', layer, {role: 'dialog', 'data-role-editor': '', 'aria-modal': 'true'});
  elem('h3', editor).textContent = '角色引擎';
  const grid = elem('div', editor);
  function field(id, label, title) {
    const group = elem('div', grid);
    elem('label', group, {for: id}).textContent = label;
    const button = elem('button', elem('span', group), {
      id, title, 'aria-haspopup': 'listbox', 'aria-expanded': false,
    });
    elem('span', button).textContent = title;
    return button;
  }
  const agent = field('role-agent', 'Harness', 'Alpha');
  const trigger = field('role-model', '模型', 'Two');
  const other = field('role-thinking', '思考', 'Two');
  let menu, owner, buttons;
  function close() {
    owner?.setAttribute('aria-expanded', 'false');
    menu?.remove();
  }
  function draw(items = catalog) {
    menu.replaceChildren();
    const list = elem('div', menu, {role: 'presentation'});
    buttons = [['默认', ''], ...items].map(([name, id]) => {
      const button = elem('button', elem('div', list), {role: 'menuitem'});
      elem('span', button).textContent = name;
      if (name === owner.title) elem('svg', button, {'aria-hidden': 'true'});
      button.addEventListener('click', () => {
        events.push([owner.id, id]);
        close();
      });
      return button;
    });
  }
  function open(button) {
    close();
    owner = button;
    owner.setAttribute('aria-expanded', 'true');
    menu = elem('div', portal, {role: 'menu', class: 'role-menu', 'data-menu-material': 'translucent'});
    draw();
    owner.focus();
  }
  for (const button of [trigger, other]) button.addEventListener('click', () => open(button));
  function visible() { return buttons.filter(b => b.offsetHeight).map(b => b.textContent); }
  function active() { return portal.getRootNode().activeElement?.textContent; }
  function destroy() { close(); layer.remove(); style.remove(); host?.remove(); }
  return {agent, trigger, other, draw, close, visible, active, destroy, get menu() { return menu; }};
}
