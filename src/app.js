'use strict';
/* Sections: SPLICE-PURE (data + drawing), THEMES-PURE (themes + prefs), STATE, RENDER, Path highlighting,
   Drag and drop, Editing, SETTINGS, FILES, EXPORT, BOOT */

/* SPLICE-PURE:START */
/* Colour code: TIA-598 order, shades matched to the reference sheet */
const COLOURS = [
  ['BLUE','#00B0F0'],['ORANGE','#FF9966'],['GREEN','#92D050'],['BROWN','#BF8F00'],
  ['SLATE','#BFBFBF'],['WHITE','#FFFFFF'],['RED','#FF0000'],['BLACK','#000000'],
  ['YELLOW','#FFFF00'],['VIOLET','#8000FF'],['ROSE','#FF40FF'],['AQUA','#0070C0']
];
const textOn = i => i % 12 === 7 ? '#fff' : '#000';
const SIZES = [12,24,36,48,60,72,96,120,144,216,288,312,432,576,864];
const HEADERS = ['Cable A Designation','Cable A Core No.','Cable B Designation','Cable B Core No.'];
const DIM = {ROW:16, HEAD:26, M:4, TUBE:41, FIB:76, NO:39, INFO:212, INFO_EACH:140, INFO_MIN:90, INFO_MIN_EACH:60, MIN_GAP:120, SNAP:60, STUB:28};
const PAGES = ['off','auto','24','48','72','96','144']; // core rows per side on one page
const AUTO_ROWS = {A4:48, A3:96, A2:144, A1:216};
const pageCapacity = (pages, paper) => pages === 'off' ? 0 : pages === 'auto' ? AUTO_ROWS[paper] || 96 : +pages;
const BLOCK_FIELDS = [['no','Drawing No.'],['rev','Revision'],['date','Date'],['by','Designed by'],['approved','Approved by'],['notes','Notes']];
const blankDoc = () => ({infoHead:'Information', pages:'off', block:{on:false, ...Object.fromEntries(BLOCK_FIELDS.map(([k]) => [k,'']))}});
const SAVE = '#SP:'; // first cell of the rows that hold plan settings in a saved CSV
const isSetting = r => String(r?.[0] ?? '').startsWith(SAVE);
const sizeFor = core => SIZES.find(s => s >= core) || Math.ceil(core/12)*12;
const key = (name,core) => name + '\u0000' + core;

function parseDelimited(text){
  text = text.replace(/^﻿/,'');
  const first = text.split(/\r?\n/).slice(0,5).join('\n').replace(/(^|[,;\t])"(?:[^"]|"")*"/gm, '$1'); // quoted cells do not count
  const delim = [',','\t',';'].map(d => [d, first.split(d).length]).sort((a,b) => b[1]-a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for(let i = 0; i < text.length; i++){
    const ch = text[i];
    if(quoted){
      if(ch === '"'){ if(text[i+1] === '"'){cell += '"'; i++;} else quoted = false; }
      else cell += ch;
    } else if(ch === '"' && cell === '') quoted = true;
    else if(ch === delim){ row.push(cell); cell = ''; }
    else if(ch === '\n' || ch === '\r'){
      if(ch === '\r' && text[i+1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if(cell !== '' || row.length){ row.push(cell); rows.push(row); }
  return rows;
}

const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
function guessMap(row){
  const h = Array.from(row, norm);
  const find = test => h.findIndex(v => v && test(v));
  const side = x => ({
    core: find(v => v.includes('cable'+x) && /core|fibre|fiber/.test(v)),
    name: find(v => v.includes('cable'+x) && !/core|fibre|fiber|tube|colou?r|service|size/.test(v))
  });
  const a = side('a'), b = side('b');
  return {aName:a.name, aCore:a.core, bName:b.name, bCore:b.core};
}
const required = m => ['aName','aCore','bName','bCore'].every(k => m[k] >= 0);
/* Columns with these headings are drawn when an ordinary spreadsheet is opened */
const shownByDefault = head => { const h = norm(head); return h.includes('service') || h === 'circuit' || h === 'circuitid'; };

function cores(value){
  const s = String(value).trim();
  let m;
  if(/^\d+(\.0+)?$/.test(s) && +s >= 1 && +s <= 3456) return [+s];
  if((m = s.match(/^(\d+)\s*(?:-|–|to)\s*(\d+)$/i)) && +m[1] >= 1 && +m[2] >= +m[1] && +m[2] <= 3456)
    return Array.from({length:m[2]-m[1]+1}, (_,i) => +m[1]+i);
  return null;
}

/* The plan settings stored in a saved CSV, or null for an ordinary spreadsheet */
function readSaved(rows){
  const found = rows.filter(isSetting);
  if(!found.length) return null;
  const saved = {title:null, service:null, columns:[], cables:[], ...blankDoc()};
  for(const r of found){
    const kind = String(r[0]).slice(SAVE.length).trim(), v = i => String(r[i] ?? '').trim();
    if(kind === 'title') saved.title = v(1);
    else if(kind === 'service') saved.service = {on:v(1) === 'on', heading:v(2)}; // saved by version 5
    else if(kind === 'column' && /^\d+$/.test(v(1))) saved.columns.push({index:+v(1), shown:v(2) === 'on', head:v(3)});
    else if(kind === 'infohead') saved.infoHead = v(1); // may be empty
    else if(kind === 'pages' && PAGES.includes(v(1))) saved.pages = v(1);
    else if(kind === 'titleblock') saved.block.on = v(1) === 'on';
    else if(kind === 'block' && BLOCK_FIELDS.some(([k]) => k === v(1))) saved.block[v(1)] = v(2);
    else if(kind === 'cable'){
      const name = v(1), side = v(2) === 'right' ? 'B' : 'A';
      const whole = (x,lo,hi,other) => Number.isFinite(+x) && x !== '' ? Math.min(hi, Math.max(lo, Math.round(+x))) : other;
      if(name && !saved.cables.some(c => c.name === name)) saved.cables.push({name, side, size:whole(v(3),1,3456,0), perTube:whole(v(4),1,48,12), empty:v(5) === 'empty'});
    }
  }
  return saved;
}

/* A model and the document settings as CSV rows: the splice table, then the settings rows.
   doc: {title, infoHead, pages, block} */
function saveRows(model, doc){
  const {columns} = model;
  const line = s => [s.a, s.ac, s.b, s.bc, ...columns.map(c => s.vals[c.id] ?? '')];
  const used = new Set(model.splices.flatMap(s => [s.a,s.b]));
  return [
    [...HEADERS, ...columns.map(c => c.head)],
    ...model.splices.map(line), ...model.skipped.map(line),
    [SAVE+'title', doc.title],
    ...columns.map((c,i) => [SAVE+'column', HEADERS.length+i, c.shown ? 'on' : 'off', c.head]),
    [SAVE+'infohead', doc.infoHead],
    [SAVE+'pages', doc.pages],
    [SAVE+'titleblock', doc.block.on ? 'on' : 'off'],
    ...BLOCK_FIELDS.map(([k]) => [SAVE+'block', k, doc.block[k]]),
    ...['A','B'].flatMap(side => model.order[side].map(name => {
      const c = model.cables[name];
      return [SAVE+'cable', name, side === 'A' ? 'left' : 'right', c.size, c.perTube, used.has(name) ? '' : 'empty'];
    }))
  ];
}

/* Every column the plan does not need is an information column, drawn or hidden.
   heads: the header row; found: indexes of those columns. Returns [{source, head, shown}] in drawing order. */
function infoColumns(heads, found, saved){
  const list = found.map(source => ({source, head:String(heads[source] ?? '').trim()}));
  if(saved?.columns.length){
    // Match by heading first, then by position (for a heading renamed in the file)
    const taken = new Map();
    const free = c => c && !taken.has(c);
    saved.columns.forEach(s => {
      const c = [list.find(c => c.source === s.index && c.head === s.head), ...list.filter(c => c.head === s.head)].find(free);
      if(c) taken.set(c, s);
    });
    saved.columns.forEach(s => {
      if([...taken.values()].includes(s)) return;
      const c = list.find(c => c.source === s.index);
      if(free(c)) taken.set(c, s);
    });
    const ordered = saved.columns.flatMap(s => [...taken].filter(([,x]) => x === s).map(([c]) => Object.assign(c, {shown:s.shown})));
    return [...ordered, ...list.filter(c => !taken.has(c)).map(c => Object.assign(c, {shown:shownByDefault(c.head)}))];
  }
  const old = saved?.service, oldHead = old?.heading || 'Service ID';
  const named = old && list.some(c => c.head === oldHead);
  return list.map(c => Object.assign(c, {shown:named ? c.head === oldHead && old.on : old && !old.on ? false : shownByDefault(c.head)}));
}

/* Worksheet rows to a model: {splices, cables, order, notes, info, columns, skipped, nextId, nextCol}.
   order.A is the left side, order.B the right. saved is the result of readSaved, if any. */
function ingest(rows, header, map, perTube = 12, saved = null){
  const model = {splices:[], cables:Object.create(null), order:{A:[],B:[]}, notes:[], info:[], columns:[], skipped:[], nextId:0, nextCol:0};
  const {splices, cables, order, notes, info, skipped} = model;
  if(!required(map)){
    notes.push('Some required columns were not recognised. Choose them under "Column mapping".');
    return model;
  }
  const data = rows.slice(header+1).filter(r => !isSetting(r)), mapped = Object.values(map);
  const filledCell = v => String(v ?? '').trim() !== '';
  const width = [rows[header] || [], ...data].reduce((w,r) => Math.max(w, r.length), 0);
  const found = [], listed = new Set((saved?.columns || []).map(c => c.index));
  for(let c = 0; c < width; c++) if(!mapped.includes(c) && (listed.has(c) || filledCell(rows[header]?.[c]) || data.some(r => filledCell(r[c])))) found.push(c);
  const sources = infoColumns(rows[header] || [], found, saved);
  model.columns = sources.map(({head,shown}) => ({id:'c'+model.nextCol++, head, shown}));
  let lastA = '', lastB = '';
  const filled = [], seen = new Map(); // cable -> entries per column, in order of appearance
  const addCable = (column,name,core) => {
    if(!Object.hasOwn(cables,name)) cables[name] = {max:0, size:0, perTube};
    const c = cables[name];
    c.max = Math.max(c.max, core);
    c.size = sizeFor(c.max);
    if(!seen.has(name)) seen.set(name, {A:0, B:0, first:column});
    seen.get(name)[column]++;
  };
  for(let i = header+1; i < rows.length; i++){
    const r = rows[i], get = k => String(r[map[k]] ?? '').trim();
    if(isSetting(r)) continue;
    let a = get('aName'), b = get('bName');
    const ac = get('aCore'), bc = get('bCore');
    const vals = Object.fromEntries(model.columns.map((c,k) => [c.id, String(r[sources[k].source] ?? '').trim()]));
    const keep = () => { if([a,ac,b,bc,...Object.values(vals)].some(filledCell)) skipped.push({a, ac, b, bc, vals}); };
    if(a) lastA = a; if(b) lastB = b;
    if(!ac && !bc){
      const text = model.columns.filter(c => c.shown && vals[c.id]).map(c => vals[c.id]).join(', ');
      if(text) notes.push(`Row ${i+1}: "${text}" has no core numbers, skipped.`);
      keep(); continue;
    }
    // (not in a saved plan: it names every cable, and rows it could not draw must stay that way)
    if(!saved && ((!a && lastA) || (!b && lastB))){ a = a || lastA; b = b || lastB; filled.push(i+1); }
    const al = cores(ac), bl = cores(bc);
    if(!a || !b || !al || !bl){ notes.push(`Row ${i+1}: not drawn (needs both cable designations and valid core numbers; got A "${a}" ${ac || '–'}, B "${b}" ${bc || '–'}).`); keep(); continue; }
    if(al.length !== bl.length){ notes.push(`Row ${i+1}: not drawn, core ranges differ in length (${ac} and ${bc}).`); keep(); continue; }
    al.forEach((core,k) => {
      splices.push({id:model.nextId++, a, ac:core, b, bc:bl[k], row:i+1, vals:{...vals}});
      addCable('A',a,core); addCable('B',b,bl[k]);
    });
  }
  // A saved plan keeps its cable sizes, sides and order
  const placed = new Set();
  for(const s of saved?.cables || []){
    if(!Object.hasOwn(cables,s.name)){
      if(!s.empty) continue; // renamed or removed in the file since it was saved
      cables[s.name] = {max:0, size:12, perTube};
    }
    const c = cables[s.name];
    c.perTube = s.perTube;
    if(s.size >= Math.max(1,c.max)) c.size = s.size;
    order[s.side].push(s.name); placed.add(s.name);
  }
  // Each cable is drawn once, on the side of the column that lists it most (a tie keeps its first column)
  seen.forEach((n,name) => {
    if(!placed.has(name)) order[n.A > n.B ? 'A' : n.B > n.A ? 'B' : n.first].push(name);
    if(n.A && n.B) info.push(`${name} is listed in both columns (Cable A: ${n.A}, Cable B: ${n.B}), so it is shown once, on the ${order.A.includes(name) ? 'left' : 'right'}.`);
  });
  if(filled.length) notes.push(`${filled.length} row(s) had a blank cable designation; the value from above was used (first at row ${filled[0]}).`);
  if(!splices.length && !order.A.length && !order.B.length) notes.push('No splices found. Check the worksheet, header row and column mapping.');
  return model;
}

/* Rename a cable everywhere it is used. Returns '' on success, otherwise the reason. */
function renameCable(model, from, to){
  to = String(to).trim();
  if(!to) return 'A cable designation cannot be blank.';
  if(to === from) return '';
  if(!Object.hasOwn(model.cables, from)) return `There is no cable called ${from}.`;
  if(Object.hasOwn(model.cables, to)) return `${to} is already used by another cable in this plan.`;
  model.cables[to] = model.cables[from];
  delete model.cables[from];
  [...model.splices, ...model.skipped].forEach(s => { if(s.a === from) s.a = to; if(s.b === from) s.b = to; });
  for(const side of ['A','B']) model.order[side] = model.order[side].map(n => n === from ? to : n);
  return '';
}

const hasCore = (model, name, core) => Object.hasOwn(model.cables, name) && Number.isInteger(core) && core >= 1 && core <= model.cables[name].size;
function updateMax(model, names){
  for(const n of names) model.cables[n].max = model.splices.reduce((m,x) => Math.max(m, x.a === n ? x.ac : 0, x.b === n ? x.bc : 0), 0);
}
/* Move one end ('a' or 'b') of a splice. Returns the previous position, or null if nothing changed. */
function moveSplice(model, id, end, name, core){
  const s = model.splices.find(x => x.id === id);
  if(!s || !['a','b'].includes(end) || !hasCore(model, name, core)) return null;
  const previous = {name:s[end], core:s[end+'c']};
  if(previous.name === name && previous.core === core) return null;
  s[end] = name; s[end+'c'] = core;
  updateMax(model, [name, previous.name]);
  return previous;
}
/* A new splice between two different cores. Returns it, or null if the cores are not valid. */
function addSplice(model, a, ac, b, bc){
  if(!hasCore(model, a, ac) || !hasCore(model, b, bc) || (a === b && ac === bc)) return null;
  const s = {id:model.nextId++, a, ac, b, bc, row:null, vals:{}};
  model.splices.push(s);
  updateMax(model, [a,b]);
  return s;
}
function removeSplice(model, id){
  const index = model.splices.findIndex(s => s.id === id);
  if(index < 0) return null;
  const [splice] = model.splices.splice(index, 1);
  updateMax(model, [splice.a, splice.b]);
  return {splice, index};
}
function restoreSplice(model, {splice, index}){
  for(const [n,core] of [[splice.a,splice.ac],[splice.b,splice.bc]]) model.cables[n].size = Math.max(model.cables[n].size, core);
  model.splices.splice(index, 0, splice);
  updateMax(model, [splice.a, splice.b]);
}

/* Cores with more than one splice line (or spliced to themselves) are errors */
function findConflicts(splices){
  const at = new Map();
  splices.forEach(s => [[s.a,s.ac],[s.b,s.bc]].forEach(([name,core]) => {
    const k = key(name,core);
    if(!at.has(k)) at.set(k, {name, core, list:[]});
    at.get(k).list.push(s);
  }));
  const keys = new Set(), ids = new Set(), messages = [];
  at.forEach(({name,core,list},k) => {
    if(list.length < 2) return;
    keys.add(k); list.forEach(s => ids.add(s.id));
    const rows = [...new Set(list.map(s => s.row ?? 'added'))].join(', ');
    messages.push(list.length === 2 && list[0] === list[1] ? `${name} core ${core} is spliced to itself (row ${rows}).` : `${name} core ${core} has ${list.length} splice lines (data row(s) ${rows}).`);
  });
  return {keys, ids, messages};
}

/* The whole path: every splice reachable from the starting cores through shared cores */
function tracePath(splices, startKeys){
  const at = new Map();
  splices.forEach(s => [key(s.a,s.ac), key(s.b,s.bc)].forEach(k => { if(!at.has(k)) at.set(k,[]); at.get(k).push(s); }));
  const keys = new Set(startKeys), ids = new Set(), queue = [...keys];
  while(queue.length) for(const s of at.get(queue.pop()) || []){
    if(ids.has(s.id)) continue;
    ids.add(s.id);
    for(const k of [key(s.a,s.ac), key(s.b,s.bc)]) if(!keys.has(k)){ keys.add(k); queue.push(k); }
  }
  return {ids, keys};
}

/* The core row under a point of the sheet, reaching a little into the splice line area */
const rowAt = (rows, x, y) => rows.find(r => y >= r.top && y < r.top+DIM.ROW && x >= r.x0-(r.side === 'B' ? DIM.SNAP : 0) && x <= r.x1+(r.side === 'A' ? DIM.SNAP : 0)) || null;

/* Splices grouped into sheets */
function groupSheets(model, layout){
  const {splices, order} = model;
  if(!order.A.length && !order.B.length) return [];
  if(layout !== 'pair') return [{splices, A:order.A, B:order.B}];
  const rank = n => order.A.includes(n) ? order.A.indexOf(n) : 100000 + order.B.indexOf(n);
  const map = new Map();
  splices.forEach(s => {
    const names = [...new Set([s.a,s.b])].sort((x,y) => rank(x)-rank(y)), k = names.join('\u0000');
    if(!map.has(k)) map.set(k, {names, list:[]});
    map.get(k).list.push(s);
  });
  const last = g => rank(g.names[g.names.length-1]);
  const sheet = (list,names) => ({splices:list, A:names.filter(n => order.A.includes(n)), B:names.filter(n => order.B.includes(n))});
  const groups = [...map.values()].sort((x,y) => rank(x.names[0])-rank(y.names[0]) || last(x)-last(y)).map(g => sheet(g.list, g.names));
  // Cables with no splices stay visible, so lines can be added to them
  const idle = [...order.A, ...order.B].filter(n => !splices.some(s => s.a === n || s.b === n));
  if(idle.length) groups.push(sheet([], idle));
  return groups;
}

/* The tubes of a cable that a sheet shows */
function tubesFor(model, splices, name, usedOnly){
  const c = model.cables[name];
  const used = new Set(splices.flatMap(s => [s.a === name ? s.ac : 0, s.b === name ? s.bc : 0]).filter(Boolean).map(core => Math.floor((core-1)/c.perTube)));
  const list = [];
  for(let t = 0; t*c.perTube < c.size; t++){
    if(usedOnly && !used.has(t)) continue;
    const first = t*c.perTube+1;
    list.push({t, first, last:Math.min(c.size, first+c.perTube-1)});
  }
  return list;
}
const sideColumns = (model, group, usedOnly) => Object.fromEntries(['A','B'].map(side => [side, group[side].map(n => [n, tubesFor(model, group.splices, n, usedOnly)])]));
const sideHeight = list => list.reduce((h,[,tubes],i) => h + (i ? 10 : 0) + DIM.HEAD*2 + tubes.reduce((n,t) => n+(t.last-t.first+1)*DIM.ROW, 0), 0);

/* Cut each side of a sheet into pages of at most `capacity` core rows, between tubes where possible.
   Each part: {A, B, contentH, index, where, crossing}; where maps a core to its page within the sheet. */
function pageParts(model, group, capacity, usedOnly){
  const sides = sideColumns(model, group, usedOnly);
  const cut = list => {
    const pages = [[]];
    let used = 0;
    list.forEach(([name,tubes]) => tubes.forEach((tube,i) => {
      for(let first = tube.first; first <= tube.last; first += capacity){
        const piece = {t:tube.t, first, last:Math.min(tube.last, first+capacity-1)}, n = piece.last-first+1;
        if(used && used+n > capacity){ pages.push([]); used = 0; }
        const page = pages[pages.length-1], previous = page[page.length-1];
        if(previous && previous[0] === name) previous[1].push(piece);
        else page.push([name, [piece], i > 0 || first > tube.first]); // true: continued from the page before
        used += n;
      }
    }));
    return pages;
  };
  const A = cut(sides.A), B = cut(sides.B), where = new Map();
  const parts = Array.from({length:Math.max(A.length,B.length)}, (_,index) => ({A:A[index] || [], B:B[index] || [], index, where}));
  parts.forEach(p => [...p.A, ...p.B].forEach(([name,tubes]) => tubes.forEach(t => { for(let n = t.first; n <= t.last; n++) where.set(key(name,n), p.index); })));
  const contentH = Math.max(...parts.map(p => Math.max(sideHeight(p.A), sideHeight(p.B))));
  const crossing = group.splices.some(s => where.get(key(s.a,s.ac)) !== where.get(key(s.b,s.bc)));
  parts.forEach(p => Object.assign(p, {contentH, crossing}));
  return parts;
}

/* Text broken into lines no wider than width */
function wrapText(s, width, measure){
  const lines = [''];
  for(let word of String(s).split(/\s+/).filter(Boolean)){
    const last = lines.length-1, joined = lines[last] ? lines[last]+' '+word : word;
    if(measure(joined) <= width){ lines[last] = joined; continue; }
    if(lines[last]) lines.push('');
    while(word.length > 1 && measure(word) > width){
      let n = word.length-1;
      while(n > 1 && measure(word.slice(0,n)) > width) n--;
      lines[lines.length-1] = word.slice(0,n); lines.push(''); word = word.slice(n);
    }
    lines[lines.length-1] = word;
  }
  return lines;
}

/* One column's text for a core, from every splice that touches it */
function infoIndex(splices, id){
  const sets = new Map();
  splices.forEach(s => { const v = s.vals[id]; if(!v) return; for(const k of [key(s.a,s.ac), key(s.b,s.bc)]){ if(!sets.has(k)) sets.set(k,new Set()); sets.get(k).add(v); } });
  return (name,core) => sets.has(key(name,core)) ? [...sets.get(key(name,core))].join(' / ') : '';
}

/* A new, empty information column on the outside edge of the sheet. The heading is made unique. */
function addColumn(model, wanted){
  const taken = head => model.columns.some(c => c.head === head);
  let head = wanted, n = 2;
  while(taken(head)) head = `${wanted} ${n++}`;
  const column = {id:'c'+model.nextCol++, head, shown:true};
  model.columns.unshift(column);
  return column;
}
/* Move a column to another place in the list. Returns its old index, or null if nothing changed. */
function moveColumn(model, id, index){
  const from = model.columns.findIndex(c => c.id === id), to = Math.max(0, Math.min(model.columns.length-1, index));
  if(from < 0 || from === to) return null;
  model.columns.splice(to, 0, ...model.columns.splice(from, 1));
  return from;
}
/* Where a column dragged to sheet position x would go. cols: the layout's columns for each side, left to right.
   Returns {index} for moveColumn (null: stays put) and marks: the x of the insertion line on each side. */
function columnDrop(model, layout, id, x){
  const shown = model.columns.filter(c => c.shown), n = shown.length, current = shown.findIndex(c => c.id === id);
  if(current < 0) return {index:null, marks:null};
  const side = x < layout.W/2 ? 'A' : 'B';
  const passed = layout.cols[side].filter(c => x > c.x+c.w/2).length;
  // A gap counts from the outer edge; the right side is a mirror image
  const gap = side === 'A' ? passed : n-passed;
  if(gap === current || gap === current+1) return {index:null, marks:null};
  const rest = model.columns.filter(c => c.id !== id);
  const index = gap < n ? rest.indexOf(shown[gap]) : rest.indexOf(shown[n-1])+1;
  const line = (cols, at) => at < cols.length ? cols[at].x : cols[at-1].x+cols[at-1].w;
  return {index, marks:{A:line(layout.cols.A, gap), B:line(layout.cols.B, n-gap)}};
}
/* Delete a column and its text. Returns what restoreColumn needs, or null. */
function removeColumn(model, id){
  const index = model.columns.findIndex(c => c.id === id);
  if(index < 0) return null;
  const [column] = model.columns.splice(index, 1);
  const take = list => list.flatMap((s,i) => { const v = s.vals[id]; delete s.vals[id]; return v ? [[s.id ?? i, v]] : []; });
  return {column, index, values:take(model.splices), skipped:take(model.skipped)};
}
function restoreColumn(model, {column, index, values, skipped}){
  model.columns.splice(index, 0, column);
  const give = (list, saved) => { const back = new Map(saved); list.forEach((s,i) => { const v = back.get(s.id ?? i); if(v) s.vals[column.id] = v; }); };
  give(model.splices, values); give(model.skipped, skipped);
}

/* Give splices between two cores on one side separate depths so overlapping loops stay apart */
function assignLanes(loops){
  const lanes = [];
  const span = e => [Math.min(e.p.y,e.q.y), Math.max(e.p.y,e.q.y)];
  [...loops].sort((m,n) => { const a = span(m), b = span(n); return (a[1]-a[0])-(b[1]-b[0]) || a[0]-b[0]; }).forEach(e => {
    const [lo,hi] = span(e);
    let i = lanes.findIndex(used => used.every(([l,h]) => hi < l || lo > h));
    if(i < 0) i = lanes.push([])-1;
    lanes[i].push([lo,hi]); e.lane = i;
  });
  return lanes.length;
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const rect = (x,y,w,h,fill='#fff',extra='') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="#000" stroke-width="0.8" ${extra}/>`;
const text = (x,y,s,size=13,fill='#000',extra='') => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="middle" dominant-baseline="central" ${extra}>${esc(s)}</text>`;
/* Line length that gives a sheet the requested width / height ratio */
const aspectGap = aspect => (tableW,H) => Math.round(H*aspect - tableW*2 - DIM.M*2);

/* o: {model, group, title, infoHead, curved, lineColour, usedOnly, interactive, availW, gap, measure,
        block, breaks, part, pageOffset, pageLabel}
   gap is a number or function(tableW, height). availW lets the information columns narrow to fit a screen.
   block: title block values. breaks: rows per page, to mark page breaks on screen. part: draw one page. */
function drawSheet(o){
  const {ROW,HEAD,M,TUBE,FIB,NO,MIN_GAP} = DIM;
  const {model, group, measure} = o;
  const {splices} = group;
  const conflicts = findConflicts(model.splices);
  const FIXED = TUBE+FIB+NO;
  const columns = model.columns.filter(c => c.shown).map(c => {
    const at = infoIndex(model.splices, c.id);
    const content = Math.ceil(Math.max(measure(c.head), ...splices.map(s => Math.max(measure(at(s.a,s.ac)), measure(at(s.b,s.bc))))))+16;
    return {...c, at, content};
  });
  // One column keeps the width of the reference sheet; several share the space more tightly
  const widths = (least) => columns.forEach(c => c.w = Math.min(600, Math.max(least, c.content)));
  const single = columns.length === 1, total = () => columns.reduce((n,c) => n+c.w, 0);
  widths(single ? DIM.INFO : DIM.INFO_EACH);
  if(o.availW && 2*(FIXED+total())+MIN_GAP+M*2 > o.availW) widths(single ? DIM.INFO_MIN : DIM.INFO_MIN_EACH);
  const infoW = total(), tableW = infoW+FIXED;
  // Squeeze text that is wider than its cell
  const squeeze = (s,w) => measure(s) > w-8 ? ` textLength="${w-8}" lengthAdjust="spacingAndGlyphs"` : '';

  const sides = o.part || sideColumns(model, group, o.usedOnly);
  const contentH = o.part ? o.part.contentH : Math.max(sideHeight(sides.A), sideHeight(sides.B));
  const top = M+HEAD;
  const gapFor = h => Math.floor(Number(typeof o.gap === 'function' ? o.gap(tableW,h) : o.gap) || MIN_GAP);
  // Lines that leave a page need room for a label at each side
  const minGap = o.part?.crossing ? Math.max(MIN_GAP, 2*(DIM.STUB+Math.ceil(Math.max(0, ...splices.flatMap(s => [measure(`to ${s.a} core 3456 · p. 99`), measure(`to ${s.b} core 3456 · p. 99`)]))))+24) : MIN_GAP;
  // Title block: one row of fields, then the notes wrapped to the sheet width
  const block = o.block?.on ? o.block : null;
  let notes = [], blockH = 0;
  if(block){
    const estimate = tableW*2 + Math.max(minGap, gapFor(top+contentH+M+80));
    notes = wrapText(block.notes, estimate-20, measure);
    blockH = 36 + 20 + notes.length*15;
  }
  const H = top + contentH + M + (block ? blockH+8 : 0);

  const gap = Math.max(minGap, gapFor(H));
  const width = Math.max(tableW*2+gap, Math.ceil(measure(o.title)*1.5)+20);
  const leftX = M, rightX = M+width-tableW, W = width+M*2, bottom = H-M;
  let body = '', errors = '', rowMarks = '';
  const pos = new Map(), rows = [];
  // A cell with centred text; on screen it can be clicked to edit
  const editable = (x,y,w,h,label,size,kind,what,name='',extra='') => (o.interactive
      ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#000" stroke-width="0.8" class="edit${kind === 'colHead' && columns.length > 1 ? ' movable' : ''}" data-edit="${kind}" data-name="${esc(name)}" tabindex="0" role="button" aria-label="${esc('Edit '+what)}"><title>Click to edit ${esc(what)}${kind === 'colHead' && columns.length > 1 ? ', drag to move it' : ''}</title></rect>`
      : rect(x,y,w,h))
    + text(x+w/2, y+h/2, label, size, '#000', 'pointer-events="none" '+extra);
  const note = (x,y,s,anchor,size=12,extra='') => `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" dominant-baseline="central" ${extra}>${esc(s)}</text>`;

  const cableBlock = (side,name,tubes,continued,y) => {
    const c = model.cables[name], x = side === 'A' ? leftX : rightX;
    // Information columns sit outside the tube column, mirrored between the two sides
    const info = columns.map(c => [c.id, c.w]), core = [['tube',TUBE],['fib',FIB],['no',NO]];
    const cols = side === 'A' ? [...info, ...core] : [...core].reverse().concat([...info].reverse());
    const at = {}; let cx = x;
    cols.forEach(([k,w]) => { at[k] = {x:cx, w}; cx += w; });
    const infoX = side === 'A' ? x : x+FIXED;
    const infoHead = o.infoHead ?? '';
    if(infoW) body += editable(infoX,y,infoW,HEAD,infoHead,14,'infoHead','information heading','',squeeze(infoHead,infoW));
    body += editable(side === 'A' ? x+infoW : x,y,FIXED,HEAD,continued ? name+' (continued)' : name,14,'cable','cable designation '+name,name);
    y += HEAD;
    for(const c of columns) body += editable(at[c.id].x,y,c.w,HEAD,c.head,12,'colHead','column heading '+c.head,c.id,squeeze(c.head,c.w));
    for(const [k,label] of [['tube','Tube'],['fib','FIBRE'],['no','No.']]) body += rect(at[k].x,y,at[k].w,HEAD) + text(at[k].x+at[k].w/2, y+HEAD/2, label, k === 'tube' ? 12 : 14);
    y += HEAD;
    for(const {t,first,last} of tubes){
      const tubeTop = y;
      for(let n = first; n <= last; n++){
        const place = n-1-t*c.perTube, f = place % 12, mid = y+ROW/2, k = key(name,n), bad = conflicts.keys.has(k);
        const row = {name, core:n, side, y:mid, top:y, x0:x, x1:x+tableW, edge:side === 'A' ? leftX+tableW : rightX};
        const index = rows.push(row)-1;
        pos.set(k, row);
        const hover = o.interactive ? `class="cell" data-row="${index}"` : '';
        body += rect(at.fib.x,y,FIB,ROW,COLOURS[f][1],hover) + text(at.fib.x+FIB/2, mid, COLOURS[f][0] + (place >= 12 ? ' *' : ''), 13, textOn(f), 'pointer-events="none"');
        body += rect(at.no.x,y,NO,ROW,bad ? '#ffd0d0' : '#fff',hover) + text(at.no.x+NO/2, mid, n, 13, bad ? '#b00000' : '#000', 'pointer-events="none"'+(bad ? ' font-weight="bold"' : ''));
        if(bad) errors += `<rect class="err" x="${at.no.x+1}" y="${y+1}" width="${NO-2}" height="${ROW-2}" fill="none" stroke="#d00000" stroke-width="2" pointer-events="none"/>`;
        for(const c of columns){
          const v = c.at(name,n);
          body += rect(at[c.id].x,y,c.w,ROW,'#fff', o.interactive ? `class="cell info" data-row="${index}" data-name="${esc(name)}" data-core="${n}" data-col="${c.id}"` : '');
          if(v) body += text(at[c.id].x+c.w/2, mid, v, 13, '#000', 'pointer-events="none"'+squeeze(v,c.w));
        }
        if(o.interactive){
          const core = side === 'A' ? at.fib.x : at.no.x;
          rowMarks += `<g class="rowmark" data-row="${index}" visibility="hidden"><rect x="${core}" y="${y}" width="${FIB+NO}" height="${ROW}"/>${infoW ? `<rect x="${infoX}" y="${y}" width="${infoW}" height="${ROW}"/>` : ''}</g>`;
        }
        y += ROW;
      }
      const ci = t % 12, h = y-tubeTop, tx = at.tube.x+TUBE/2, ty = tubeTop+h/2;
      body += rect(at.tube.x,tubeTop,TUBE,h,COLOURS[ci][1]);
      // Tubes 13+ repeat the colours; a dashed tracer tells them apart
      if(t >= 12) body += `<line x1="${at.tube.x+6}" y1="${tubeTop+2}" x2="${at.tube.x+6}" y2="${y-2}" stroke="${textOn(ci)}" stroke-width="3" stroke-dasharray="8 5"/>`;
      const label = (t+1)+' '+COLOURS[ci][0];
      body += h >= measure(label)+4 ? text(tx,ty,label,13,textOn(ci),`transform="rotate(-90 ${tx} ${ty})"`) : text(tx,ty,t+1,12,textOn(ci));
    }
    return y;
  };
  for(const side of ['A','B']){
    let y = top;
    sides[side].forEach(([name,tubes,continued],i) => { y = cableBlock(side,name,tubes,continued,y+(i ? 10 : 0)); });
  }

  const x1 = leftX+tableW, x2 = rightX, mid = (x1+x2)/2;
  const drawn = splices.map(s => ({s, p:pos.get(key(s.a,s.ac)), q:pos.get(key(s.b,s.bc))})).filter(e => e.p && e.q);
  const loops = {A:0, B:0};
  for(const side of ['A','B']) loops[side] = assignLanes(drawn.filter(e => e.p.side === side && e.q.side === side));
  const reach = Math.floor((x2-x1) * (loops.A && loops.B ? .45 : .8));
  const colourOf = end => COLOURS[((end.core-1) % model.cables[end.name].perTube) % 12];
  const stroke = (cls,d,colour,w,extra='') => `<path class="${cls}" d="${d}" fill="none" stroke="${colour}" stroke-width="${w}" ${extra}/>`;
  let lines = '', handles = '', deletes = '';
  const ends = new Map();
  // Colour and error styling of a line whose Cable A end is p and Cable B end is q
  const styled = (s,p,q,d) => {
    // Left and right mean the position on the sheet; for a loop, the Cable A and Cable B ends
    const swap = p.side === 'B' && q.side === 'A';
    const source = o.lineColour === 'left' ? (swap ? q : p) : o.lineColour === 'right' ? (swap ? p : q) : null;
    if(conflicts.ids.has(s.id)) return stroke('halo',d,'#ff0000',7,'stroke-opacity="0.28"') + stroke('splice error',d,'#d00000',2,'stroke-dasharray="7 3"');
    if(!source) return stroke('splice',d,'#000',1);
    const [name,hex] = colourOf(source);
    return (name === 'WHITE' || name === 'YELLOW' ? stroke('casing',d,'#555555',3.8) : '') + stroke('splice',d,hex,2.2);
  };
  drawn.forEach(({s,p,q,lane}) => {
    const a = {x:p.edge, y:p.y}, b = {x:q.edge, y:q.y};
    let d, middle = {x:(a.x+b.x)/2, y:(a.y+b.y)/2};
    if(p.side !== q.side) d = o.curved ? `M${a.x} ${a.y}C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}` : `M${a.x} ${a.y}L${b.x} ${b.y}`;
    else {
      const dir = p.side === 'A' ? 1 : -1, count = loops[p.side];
      const depth = 18 + lane*Math.min(14, Math.max(0, reach-18)/Math.max(1,count-1));
      const [ya,yb] = a.y === b.y ? [a.y-4, b.y+4] : [a.y, b.y];
      const out = +(a.x + dir*depth*(o.curved ? 4/3 : 1)).toFixed(2);
      d = o.curved ? `M${a.x} ${ya}C${out} ${ya} ${out} ${yb} ${b.x} ${yb}` : `M${a.x} ${ya}H${out}V${yb}H${b.x}`;
      middle = {x:+(a.x+dir*depth).toFixed(2), y:(ya+yb)/2};
    }
    const path = styled(s,p,q,d);
    if(!o.interactive){ lines += path; return; }
    const words = columns.map(c => s.vals[c.id]).filter(Boolean).map(v => ' · '+v).join('');
    const tip = `${s.a} core ${s.ac} ↔ ${s.b} core ${s.bc}${words}${conflicts.ids.has(s.id) ? ' · ERROR: more than one line on a core' : ''}`;
    lines += `<g class="ln" data-id="${s.id}">${stroke('glow',d,'#ff8c1a',8,'visibility="hidden"')}${path}<path class="hit" d="${d}" fill="none" stroke="transparent"><title>${esc(tip)}</title></path></g>`;
    handles += `<g class="handles" data-id="${s.id}" visibility="hidden"><circle class="handle" data-end="a" cx="${a.x}" cy="${a.y}" r="5.5"/><circle class="handle" data-end="b" cx="${b.x}" cy="${b.y}" r="5.5"/></g>`;
    const {x,y} = middle;
    deletes += `<g class="del" data-id="${s.id}" visibility="hidden"><title>${esc('Delete the splice '+s.a+' core '+s.ac+' to '+s.b+' core '+s.bc)}</title><circle cx="${x}" cy="${y}" r="9"/><path d="M${x-3.5} ${y-3.5}l7 7M${x+3.5} ${y-3.5}l-7 7"/></g>`;
    ends.set(s.id, {a,b});
  });

  // On a printed page, a line to a core on another page stops short and says where it goes
  if(o.part){
    const labels = new Map();
    for(const s of splices){
      const found = [pos.get(key(s.a,s.ac)), pos.get(key(s.b,s.bc))];
      if(!found[0] === !found[1]) continue;
      const here = found[0] || found[1], [far,core] = found[0] ? [s.b,s.bc] : [s.a,s.ac];
      const other = {name:far, core, side:group.A.includes(far) ? 'A' : 'B'}, dir = here.side === 'A' ? 1 : -1;
      lines += styled(s, found[0] || other, found[1] || other, `M${here.edge} ${here.y}H${here.edge+dir*DIM.STUB}`);
      if(!labels.has(here)) labels.set(here, []);
      labels.get(here).push(`${far} core ${core} · p. ${(o.pageOffset || 0)+o.part.where.get(key(far,core))+1}`);
    }
    labels.forEach((list,row) => {
      const dir = row.side === 'A' ? 1 : -1;
      const label = 'to '+list.join(', '), x = row.edge+dir*(DIM.STUB+4), w = Math.ceil(measure(label)*12/13)+8;
      // A white box keeps the label readable where another line passes under it
      lines += `<rect class="offpage" x="${dir > 0 ? x-4 : x-w+4}" y="${row.y-7}" width="${w}" height="14" fill="#fff"/>` + note(x, row.y, label, dir > 0 ? 'start' : 'end');
    });
  }

  // Page break marks (screen only)
  let breaks = '';
  if(o.interactive && o.breaks){
    pageParts(model, group, o.breaks, o.usedOnly).slice(1).forEach(part => {
      const at = side => {
        if(!part[side].length) return null;
        const [name,tubes,continued] = part[side][0], row = pos.get(key(name,tubes[0].first));
        return continued ? row.top : row.top-HEAD*2-5;
      };
      const a = at('A'), b = at('B'), y = a ?? b;
      const d = a != null && b != null ? `M${leftX} ${a}H${x1}L${x2} ${b}H${x2+tableW}` : `M${leftX} ${y}H${x2+tableW}`;
      breaks += `<g class="pagebreak" pointer-events="none"><path d="${d}" fill="none" stroke="#7b1fa2" stroke-width="2" stroke-dasharray="10 5"/>`
        + `<rect x="${x1+6}" y="${y-8}" width="52" height="16" rx="3" fill="#7b1fa2"/>${note(x1+32, y, 'Page '+(part.index+1), 'middle', 11, 'fill="#fff"')}</g>`;
    });
  }

  let foot = '';
  if(block){
    const y = top+contentH+8, shares = {no:22, rev:10, date:14, by:22, approved:22, page:10};
    const cells = [...BLOCK_FIELDS.filter(([k]) => k !== 'notes'), ...(o.pageLabel ? [['page','Page']] : [])];
    const total = cells.reduce((n,[k]) => n+shares[k], 0);
    const area = (x,yy,w,h,k,label) => (o.interactive
      ? `<rect x="${x}" y="${yy}" width="${w}" height="${h}" fill="#fff" stroke="#000" stroke-width="0.8" class="edit" data-edit="block" data-name="${k}" tabindex="0" role="button" aria-label="${esc('Edit '+label)}"><title>${esc('Click to edit '+label)}</title></rect>`
      : rect(x,yy,w,h)) + note(x+5, yy+9, label, 'start', 10, 'fill="#444" pointer-events="none"');
    let x = leftX;
    cells.forEach(([k,label]) => {
      const w = +(width*shares[k]/total).toFixed(2), v = k === 'page' ? o.pageLabel.replace('Page ','') : block[k];
      foot += k === 'page' ? rect(x,y,w,36) + note(x+5, y+9, label, 'start', 10, 'fill="#444"') : area(x,y,w,36,k,label);
      if(v) foot += text(x+w/2, y+24, v, 13, '#000', 'pointer-events="none"'+(measure(v) > w-8 ? ` textLength="${w-8}" lengthAdjust="spacingAndGlyphs"` : ''));
      x += w;
    });
    foot += area(leftX, y+36, width, bottom-y-36, 'notes', 'Notes') + notes.map((line,i) => note(leftX+8, y+36+24+i*15, line, 'start', 13, 'pointer-events="none"')).join('');
  }
  const corner = !block && o.pageLabel ? note(M+width-8, M+HEAD/2, o.pageLabel, 'end') : '';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Calibri, Carlito, Arial, sans-serif">`
    + `<rect width="${W}" height="${H}" fill="#fff"/>`
    + rect(M,M,width,bottom-M,'none') + editable(M,M,width,HEAD,o.title,19,'title','title','','font-family="Arial, sans-serif"')
    + body + errors + lines + breaks + rowMarks + handles + deletes + foot + corner + '</svg>';
  // Where the information columns sit across the sheet, left to right
  const across = (x,list) => list.map(c => { const at = {id:c.id, x, w:c.w}; x += c.w; return at; });
  const cols = {A:across(leftX, columns), B:across(rightX+FIXED, [...columns].reverse())};
  return {svg, W, H, tableW, gap, rows, ends, cols};
}

const titleFromFile = (name, slash) => { const base = name.replace(/\.[^.]+$/,''); return slash ? base.replace('_','/') : base; };
const toCsv = rows => '﻿' + rows.map(r => r.map(v => /[",;\t\n\r]/.test(v) ? `"${String(v).replace(/"/g,'""')}"` : v).join(',')).join('\r\n');
/* SPLICE-PURE:END */

/* THEMES-PURE:START */
/* name|tags|native mode|background hue|saturation|accent
   tags: n neutral, p professional, b blue, u purple and pink, g green, w warm, h high contrast, r retro, c colourful */
const THEME_ROWS = `
Classic Light|np|l|220|14|#2563eb
Classic Dark|np|d|220|10|#60a5fa
Soft Grey|n|l|210|8|#52708f
Graphite|n|d|220|6|#9aa9bd
Slate|np|d|215|22|#7c9cc4
Charcoal|n|d|30|4|#d0a45a
Midnight|n|d|235|38|#8b93ff
Monochrome|n|l|0|0|#333333
Paper|n|l|45|22|#6b5b3e
Warm Paper|nw|l|35|40|#9a5b2c
Office Blue|pb|l|216|30|#1d63c4
Corporate Navy|pb|l|222|34|#1f3a78
Steel|np|l|205|16|#3d6479
Platinum|np|l|250|8|#6a6485
Minimal|n|l|180|3|#0f766e
Ocean Blue|b|l|205|55|#0077b6
Deep Ocean|b|d|208|65|#2ec4d6
Arctic|b|l|195|45|#1c7ea6
Ice|b|l|188|60|#00838f
Sky|b|l|202|80|#0284c7
Azure|b|l|212|85|#0a72ff
Cobalt|b|d|224|60|#5b8cff
Sapphire|b|d|230|55|#3f74f0
Denim|b|l|217|28|#41628f
Pacific|b|d|196|48|#38bdf8
Lagoon|b|l|182|50|#00808a
Glacier|b|l|198|25|#4a7f96
Blue Steel|bp|d|210|20|#6fa8c9
Electric Blue|bc|d|225|75|#1fb6ff
Midnight Blue|b|d|228|55|#6e9bf5
Lavender|u|l|260|50|#7b5fc4
Soft Lilac|u|l|285|35|#8e5aa8
Violet|u|l|268|60|#6d28d9
Royal Purple|u|d|272|52|#b085f5
Amethyst|u|d|283|35|#c084dc
Orchid|u|l|305|45|#a23ea8
Plum|u|d|315|35|#d977b8
Grape|u|d|262|45|#9a7bea
Magenta|uc|l|320|60|#c2187a
Rose|u|l|345|55|#c93060
Blush|u|l|355|65|#bd4a68
Dusty Pink|u|l|345|25|#9a5668
Raspberry|u|d|338|50|#ff6b9a
Neon Violet|uc|d|275|80|#c45cff
Cosmic|uc|d|250|50|#a78bfa
Forest|g|l|135|25|#2f6b3a
Deep Forest|g|d|140|35|#5cbf78
Sage|g|l|100|18|#5a7550
Mint|g|l|155|55|#0f8a63
Seafoam|g|l|165|40|#16806f
Emerald|g|d|158|55|#34d399
Jade|g|l|160|35|#00755e
Moss|g|d|85|28|#a3b86c
Olive|g|l|68|30|#6b6d1f
Fern|g|l|115|35|#3d7d2c
Pine|g|d|168|30|#4fb39b
Aurora Green|gc|d|172|55|#5eead4
Tropical|gc|l|140|50|#00875a
Eucalyptus|g|l|150|16|#4d7566
Celadon|g|l|130|28|#4e7c5c
Sand|w|l|40|45|#8c6a28
Desert|w|l|30|50|#a65a24
Terracotta|w|l|18|45|#b0482a
Clay|w|l|15|25|#965846
Copper|w|d|22|35|#e08a55
Bronze|w|d|36|35|#c99a4e
Amber|w|l|42|75|#9a6400
Honey|w|l|47|70|#8f6f00
Sunset|wc|d|12|45|#ff8a5c
Sunrise|wc|l|28|80|#c9480f
Coral|w|l|8|70|#cc4436
Peach|w|l|22|75|#b85a2e
Apricot|w|l|33|80|#b06210
Autumn|w|d|25|40|#e58f2c
Coffee|w|d|25|25|#c49a72
Mocha|w|d|18|18|#d1a590
Cocoa|w|l|20|22|#7a4a35
Burgundy|w|d|345|42|#e0708a
Wine|w|l|340|25|#8c2745
Crimson|w|l|355|45|#b5122f
High Contrast Light|h|l|0|0|#0033b3
High Contrast Dark|h|d|0|0|#ffd600
Neon|rc|d|240|20|#39ff14
Cyberpunk|rc|d|265|55|#fcee09
Synthwave|rc|d|285|55|#ff4fd8
Matrix|r|d|120|60|#00e53d
Terminal|r|d|150|10|#4af626
Retro Green|r|d|100|35|#8fd16a
Retro Amber|r|d|35|55|#ffb000
Arcade|rc|d|232|65|#ff3864
Solarized Light|r|l|44|70|#1a6fb0
Solarized Dark|r|d|193|85|#35a9a0
Nord|n|d|220|17|#88c0d0
Dracula-inspired|rc|d|231|15|#bd93f9
Gruvbox-inspired|rw|d|40|8|#fabd2f
Tokyo Night-inspired|rb|d|235|20|#7aa2f7
Monokai-inspired|rc|d|70|8|#a6e22e
Pastel|c|l|230|55|#7266c9
Candy|c|l|330|75|#d0237a
Rainbow|c|l|265|40|#7c3aed
`;
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const THEMES = THEME_ROWS.trim().split('\n').map(line => {
  const [name,tags,m,hue,sat,accent] = line.split('|');
  return {id:slug(name), name, tags, mode:m === 'd' ? 'dark' : 'light', hue:+hue, sat:+sat, accent};
});
const CATEGORIES = [['all','All'],['fav','Favourites'],['recent','Recent'],['light','Light'],['dark','Dark'],['n','Neutral'],['p','Professional'],['b','Blue'],['u','Purple & Pink'],['g','Green'],['w','Warm'],['h','High contrast'],['r','Retro & Terminal'],['c','Colourful'],['custom','Custom']];
const ACCENTS = [['Blue','#2563eb'],['Indigo','#4f46e5'],['Violet','#7c3aed'],['Purple','#9333ea'],['Magenta','#c026d3'],['Pink','#db2777'],['Rose','#e11d48'],['Red','#dc2626'],['Coral','#f05a47'],['Orange','#ea580c'],['Amber','#d97706'],['Gold','#b8860b'],['Yellow','#eab308'],['Lime','#65a30d'],['Green','#16a34a'],['Emerald','#059669'],['Teal','#0d9488'],['Cyan','#0891b2'],['Sky','#0284c7'],['Navy','#1e3a8a'],['Slate','#64748b'],['Graphite','#4b5563'],['Brown','#8b5e3c'],['Copper','#b87333']];
const COLOUR_KEYS = [['bg','Background'],['surface','Surface'],['text','Text'],['muted','Secondary text'],['border','Border'],['accent','Accent'],['success','Success'],['warning','Warning'],['danger','Danger'],['info','Information']];

const isHex = s => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
const toRgb = h => [1,3,5].map(i => parseInt(h.slice(i,i+2),16));
const toHex = a => '#' + a.map(v => Math.round(Math.min(255,Math.max(0,v))).toString(16).padStart(2,'0')).join('');
const mix = (a,b,t) => { const x = toRgb(a), y = toRgb(b); return toHex(x.map((v,i) => v+(y[i]-v)*t)); };
function hsl(h,s,l){
  s /= 100; l /= 100;
  const f = n => { const k = (n+h/30)%12; return 255*(l - s*Math.min(l,1-l)*Math.max(-1,Math.min(k-3,9-k,1))); };
  return toHex([f(0),f(8),f(4)]);
}
function hueSat(hex){
  const [r,g,b] = toRgb(hex).map(v => v/255), max = Math.max(r,g,b), min = Math.min(r,g,b), d = max-min;
  if(!d) return [0,0];
  const h = max === r ? ((g-b)/d+6)%6 : max === g ? (b-r)/d+2 : (r-g)/d+4;
  return [Math.round(h*60), Math.round(100*d/(1-Math.abs(max+min-1)))];
}
const lum = h => { const [r,g,b] = toRgb(h).map(v => { v /= 255; return v <= .03928 ? v/12.92 : ((v+.055)/1.055)**2.4; }); return .2126*r+.7152*g+.0722*b; };
const contrast = (a,b) => { const [x,y] = [lum(a),lum(b)].sort((m,n) => n-m); return (x+.05)/(y+.05); };
const onColour = c => contrast(c,'#ffffff') >= contrast(c,'#000000') ? '#ffffff' : '#000000';
/* Shift a colour towards black or white until it reaches the contrast ratio against every background */
function readable(colour, backgrounds, ratio){
  const bgs = [].concat(backgrounds), target = lum(bgs[0]) > .3 ? '#000000' : '#ffffff';
  for(let t = 0; t <= 1.001; t += .04){
    const c = mix(colour,target,Math.min(t,1));
    if(bgs.every(b => contrast(c,b) >= ratio)) return c;
  }
  return target;
}

function withAccent(c, accent){
  const a = readable(accent, c.surface, 4.5), dark = lum(c.surface) < .3;
  return {...c, accent:a, onAccent:onColour(a), soft:mix(a,c.surface,dark ? .8 : .88), selected:mix(a,c.surface,dark ? .74 : .83)};
}
function generate(t, mode){
  const dark = mode === 'dark', {hue:h, sat:s} = t;
  let c;
  if(t.tags && t.tags.includes('h')){
    c = dark ? {bg:'#000000',surface:'#000000',elevated:'#0d0d0d',text:'#ffffff',muted:'#eeeeee',border:'#ffffff',hover:'#262626',nav:'#000000'}
             : {bg:'#ffffff',surface:'#ffffff',elevated:'#ffffff',text:'#000000',muted:'#1a1a1a',border:'#000000',hover:'#e8e8e8',nav:'#000000'};
  } else if(dark){
    c = {bg:hsl(h,s*.7,7), surface:hsl(h,s*.6,11.5), elevated:hsl(h,s*.55,15), text:hsl(h,Math.min(s,20),92), muted:hsl(h,Math.min(s,14),70), border:hsl(h,s*.45,24), hover:hsl(h,s*.5,18), nav:hsl(h,s*.75,17)};
  } else {
    c = {bg:hsl(h,s,95.5), surface:hsl(h,s*.6,99), elevated:'#ffffff', text:hsl(h,Math.min(s,30),13), muted:hsl(h,Math.min(s,18),36), border:hsl(h,Math.min(s,35),84), hover:hsl(h,s*.8,92.5), nav:readable(t.accent,'#ffffff',7)};
  }
  c.muted = readable(c.muted, [c.surface,c.bg], 4.5);
  const status = dark ? {success:'#5fd19a',warning:'#f0b44c',danger:'#ff8087',info:'#6cb8f2'} : {success:'#18734a',warning:'#8a5600',danger:'#b4232f',info:'#1b66a3'};
  Object.keys(status).forEach(k => c[k] = readable(status[k], c.surface, 4.5));
  return withAccent(c, t.accent);
}
/* Colour tokens for a built-in or custom theme in 'light' or 'dark' */
function palette(theme, mode, accentOverride){
  let c;
  if(!theme.colors) c = generate(theme, mode);
  else if(theme.mode === mode){
    const k = theme.colors, dark = mode === 'dark';
    c = {...k, elevated:k.surface, hover:mix(k.surface,k.text,.07), nav:dark ? mix(k.surface,k.accent,.18) : readable(k.accent,'#ffffff',7),
      onAccent:onColour(k.accent), soft:mix(k.accent,k.surface,.85), selected:mix(k.accent,k.surface,.8)};
  } else {
    const [hue,sat] = hueSat(theme.colors.bg);
    c = generate({hue, sat:Math.min(sat,45), accent:theme.colors.accent, tags:''}, mode);
  }
  if(accentOverride) c = withAccent(c, accentOverride);
  c.onNav = onColour(c.nav);
  return c;
}
const tokenVars = c => ({'--color-bg':c.bg,'--color-surface':c.surface,'--color-surface-elevated':c.elevated,'--color-text':c.text,'--color-text-muted':c.muted,'--color-border':c.border,'--color-accent':c.accent,'--color-on-accent':c.onAccent,'--color-accent-soft':c.soft,'--color-hover':c.hover,'--color-selected':c.selected,'--color-focus':c.accent,'--color-success':c.success,'--color-warning':c.warning,'--color-danger':c.danger,'--color-info':c.info,'--color-nav':c.nav,'--color-on-nav':c.onNav});
function contrastWarnings(k){
  return [['text','bg',4.5,'Text on background'],['text','surface',4.5,'Text on surface'],['muted','surface',4.5,'Secondary text on surface'],['accent','surface',3,'Accent on surface']]
    .filter(([f,b,r]) => contrast(k[f],k[b]) < r)
    .map(([f,b,r,label]) => `${label} is ${contrast(k[f],k[b]).toFixed(1)}:1 (needs ${r}:1). Try ${readable(k[f],k[b],r)}.`);
}

const DEFAULTS = {slash:true, perTube:12, view:'width', layout:'all', lines:'straight', lineColour:'none', fixedGap:1400, usedOnly:false, paper:'A3', exportGap:'paper',
  themeId:'office-blue', mode:'system', accent:null, density:'comfortable', radius:'rounded', font:'system', shadow:'standard', textSize:'default', motion:'system', favs:[], recent:[], custom:[], tab:'general'};
const CHOICES = {view:['width','page','fixed'], layout:['all','pair'], lines:['straight','curved'], lineColour:['none','left','right'], paper:['A4','A3','A2','A1'], exportGap:['paper','screen','fixed'], mode:['light','dark','system'],
  density:['compact','comfortable','spacious'], radius:['sharp','subtle','rounded','pill'], font:['system','sans','serif','mono'], shadow:['none','subtle','standard','strong'], textSize:['small','default','large','xl'], motion:['system','reduced','off'], tab:['general','diagram','appearance','access','data','about']};
function cleanTheme(t){
  if(!t || typeof t.name !== 'string' || !t.name.trim() || !['light','dark'].includes(t.mode) || !t.colors) return null;
  const colors = {};
  for(const [k] of COLOUR_KEYS){ if(!isHex(t.colors[k])) return null; colors[k] = t.colors[k].toLowerCase(); }
  const id = typeof t.id === 'string' && /^custom-[a-z0-9]+$/.test(t.id) ? t.id : 'custom-' + Math.random().toString(36).slice(2,10);
  return {id, name:t.name.trim().slice(0,40), mode:t.mode, colors};
}
/* Never trust stored or imported settings */
function cleanPrefs(input){
  const p = structuredClone(DEFAULTS), x = input && typeof input === 'object' ? input : {};
  for(const k in CHOICES) if(CHOICES[k].includes(x[k])) p[k] = x[k];
  for(const k of ['slash','usedOnly']) if(typeof x[k] === 'boolean') p[k] = x[k];
  const num = (k,lo,hi) => { const v = Math.round(Number(x[k])); if(x[k] !== '' && x[k] != null && Number.isFinite(v)) p[k] = Math.min(hi,Math.max(lo,v)); };
  num('perTube',1,48); num('fixedGap',120,4000);
  if(isHex(x.accent)) p.accent = x.accent;
  if(Array.isArray(x.custom)) p.custom = x.custom.map(cleanTheme).filter(Boolean).slice(0,100);
  for(const k of ['favs','recent']) if(Array.isArray(x[k])) p[k] = x[k].filter(v => typeof v === 'string').slice(0, k === 'recent' ? 8 : 200);
  if(typeof x.themeId === 'string' && [...THEMES,...p.custom].some(t => t.id === x.themeId)) p.themeId = x.themeId;
  return p;
}
/* THEMES-PURE:END */

/* ---------- STATE ---------- */
const $ = id => document.getElementById(id);
const PREFS_KEY = 'splicePlan.prefs.v1';
const readStored = () => { try{ return JSON.parse(localStorage.getItem(PREFS_KEY) || 'null'); }catch{ return null; } };
let prefs = cleanPrefs(readStored());
const state = {sheets:[], sheet:0, header:0, map:{}, model:{splices:[],cables:{},order:{A:[],B:[]},notes:[],info:[],columns:[],skipped:[],nextId:0,nextCol:0}, fileName:'', screenGaps:[], layouts:[], history:[], doc:blankDoc(), saved:null};

function savePrefs(){
  try{ localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }
  catch{ $('setStatus').textContent = 'Settings could not be saved in this browser; they will last until the page is closed.'; }
}
const measure = (() => { const c = document.createElement('canvas').getContext('2d'); c.font = '13px Calibri, Carlito, Arial'; return s => c.measureText(String(s)).width; })();

/* ---------- RENDER ---------- */
const sheetOptions = group => ({model:state.model, group, title:$('title').value, curved:prefs.lines === 'curved', lineColour:prefs.lineColour, usedOnly:prefs.usedOnly, measure,
  infoHead:state.doc.infoHead, block:state.doc.block, breaks:pageCapacity(state.doc.pages, prefs.paper)});
const hasPlan = () => state.model.order.A.length + state.model.order.B.length > 0;
const say = message => { $('counts').textContent = message; };

function showNotice(message, isError, action){
  const n = $('notice');
  n.hidden = !message; n.className = isError ? 'error' : ''; n.textContent = '';
  if(!message) return;
  const span = document.createElement('span'); span.textContent = message; n.append(span);
  if(action){ const b = document.createElement('button'); b.className = 'btn'; b.textContent = action; b.onclick = () => setPanel(true); n.append(b); }
}

let lastSize = '';
function render(){
  closeMenu();
  closeEditor(false);
  cancelDrag();
  const loaded = state.sheets.length > 0, {splices, notes, order} = state.model;
  $('toolbar').hidden = !loaded;
  $('drop').hidden = loaded;
  $('fileChip').textContent = loaded ? state.fileName : 'No file loaded';
  document.querySelectorAll('.need').forEach(b => b.disabled = !hasPlan());
  $('pages').value = state.doc.pages; $('blockOn').checked = state.doc.block.on;
  const errors = findConflicts(splices).messages, total = errors.length + notes.length;
  $('badge').hidden = !total; $('badge').textContent = total;
  $('badge').className = errors.length ? 'badge error' : 'badge';
  $('undoBtn').hidden = !state.history.length;
  $('counts').textContent = splices.length ? `${splices.length} splice(s) · Left: ${order.A.length} cable(s) · Right: ${order.B.length} cable(s)${errors.length ? ` · ${errors.length} error(s)` : ''}${notes.length ? ` · ${notes.length} to check` : ''}` : 'Ready';
  buildChecks(errors);
  const message = errors.length ? `${errors.length} splice error(s). ${errors[0]}` : notes.length ? (splices.length ? `${notes.length} item(s) to check in this file.` : notes[0]) : '';
  showNotice(message, !splices.length || errors.length > 0, 'View');
  const out = $('sheets'), main = $('main'), scroll = main.scrollTop;
  const groups = groupSheets(state.model, prefs.layout), capacity = pageCapacity(state.doc.pages, prefs.paper);
  if(capacity && groups.length){
    const pages = groups.reduce((n,g) => n+pageParts(state.model, g, capacity, prefs.usedOnly).length, 0);
    say(`${$('counts').textContent} · ${pages} ${prefs.paper} page(s)`);
  }
  const pad = parseFloat(getComputedStyle(main).paddingLeft) || 0;
  const availW = Math.max(200, main.clientWidth - pad*2);
  const availH = Math.max(200, main.clientHeight - pad*2 - ($('notice').hidden ? 0 : $('notice').offsetHeight+12));
  lastSize = main.clientWidth + 'x' + main.clientHeight;
  state.screenGaps = []; state.layouts = [];
  out.innerHTML = groups.map((group,i) => {
    const o = {...sheetOptions(group), interactive:true};
    if(prefs.view === 'width'){ o.availW = availW; o.gap = t => availW - t*2 - DIM.M*2; }
    else if(prefs.view === 'page'){ o.availW = availW; o.gap = aspectGap(availW/availH); }
    else o.gap = prefs.fixedGap;
    const s = drawSheet(o);
    state.screenGaps[i] = s.gap;
    state.layouts[i] = s;
    // Shrink the drawing only when shortening the lines was not enough
    const shown = prefs.view === 'width' ? Math.min(s.W, availW) : prefs.view === 'page' ? Math.floor(Math.min(s.W, availW, availH*s.W/s.H)) : s.W;
    return `<div class="sheet" data-sheet="${i}">${s.svg.replace(/width="\d+" height="\d+"/, `width="${shown}" height="${shown*s.H/s.W}"`)}</div>`;
  }).join('');
  main.scrollTop = scroll;
  shown = '';
  showPath(pinned);
}

function buildChecks(errors){
  const {notes, info = [], splices} = state.model;
  const list = (items, cls='') => `<ul class="${cls}">${items.map(n => `<li>${esc(n)}</li>`).join('')}</ul>`;
  $('checks').innerHTML = (errors.length ? `<p class="err-head">Errors</p>${list(errors,'errors')}` : '')
    + (notes.length ? list(notes) : '')
    + (!errors.length && !notes.length ? `<p class="muted">${splices.length ? 'No problems found.' : 'Open a file to see checks.'}</p>` : '')
    + (info.length ? `<p class="muted">Notes</p>${list(info,'muted')}` : '');
}

function buildMapping(){
  const box = $('mapping');
  box.textContent = '';
  const rows = state.sheets[state.sheet].rows;
  const add = (label, options, value, onChange) => {
    const l = document.createElement('label'), s = document.createElement('select');
    options.forEach(([v,t]) => s.add(new Option(t,v)));
    s.value = value;
    s.onchange = () => onChange(+s.value);
    l.append(label+' ', s); box.append(l);
  };
  if(state.sheets.length > 1) add('Worksheet', state.sheets.map((s,i) => [i,s.name]), state.sheet, chooseSheet);
  add('Header row', rows.slice(0,30).flatMap((r,i) => isSetting(r) ? [] : [[i, (i+1)+': '+r.filter(Boolean).join(' | ').slice(0,60)]]), state.header, v => {
    state.header = v; state.map = guessMap(rows[v] || []); buildMapping(); reingest();
  });
  const width = rows.reduce((w,r) => Math.max(w,r.length), 0);
  const cols = [[-1,'(none)']];
  for(let i = 0; i < width; i++) cols.push([i, String((rows[state.header] || [])[i] || 'Column '+(i+1))]);
  [['aName',HEADERS[0]],['aCore',HEADERS[1]],['bName',HEADERS[2]],['bCore',HEADERS[3]]].forEach(([k,label]) => add(label, cols, state.map[k] ?? -1, v => {
    state.map[k] = v;
    reingest();
  }));
}

function buildCables(){
  const box = $('cables'), {cables, order} = state.model;
  box.textContent = '';
  if(!hasPlan()) return;
  const t = document.createElement('table'); t.className = 'cfg';
  t.innerHTML = '<tr><th>Side</th><th>Cable</th><th>Cores</th><th>Per tube</th><th>Order</th></tr>';
  for(const side of ['A','B']) order[side].forEach((name,i) => {
    const c = cables[name], tr = t.insertRow();
    tr.insertCell().textContent = side === 'A' ? 'Left' : 'Right';
    tr.insertCell().textContent = name;
    const num = (k,min,max,label) => {
      const el = document.createElement('input'); el.type = 'number'; el.min = min; el.max = max; el.value = c[k];
      el.setAttribute('aria-label', `${label} for ${name}`);
      el.onchange = () => { c[k] = Math.min(max, Math.max(min, Math.round(+el.value) || min)); buildCables(); render(); };
      tr.insertCell().append(el);
    };
    num('size', c.max, 3456, 'Cores'); num('perTube', 1, 48, 'Fibres per tube');
    const cell = tr.insertCell();
    [['↑',-1,'up'],['↓',1,'down']].forEach(([label,d,word]) => {
      const btn = document.createElement('button'); btn.className = 'btn'; btn.textContent = label; btn.setAttribute('aria-label', `Move ${name} ${word}`);
      btn.disabled = !order[side][i+d];
      btn.onclick = () => { const o = order[side]; [o[i],o[i+d]] = [o[i+d],o[i]]; buildCables(); render(); };
      cell.append(btn);
    });
  });
  box.append(t);
}

function setPanel(open){
  $('panel').hidden = !open;
  $('panelBtn').setAttribute('aria-expanded', open);
}

/* ---------- Path highlighting ---------- */
let pinned = null, shown = ''; // a reference is {id} for a splice or {key} for a core
function pathOf(ref){
  const splices = state.model.splices, s = ref && ref.id != null ? splices.find(x => x.id === ref.id) : null;
  return tracePath(splices, s ? [key(s.a,s.ac), key(s.b,s.bc)] : ref?.key ? [ref.key] : []);
}
function showPath(ref){
  const signature = ref ? (ref.id ?? ref.key) + '' : '-';
  if(signature === shown) return;
  shown = signature;
  const {ids, keys} = pathOf(ref), fixed = pathOf(pinned).ids;
  document.querySelectorAll('#sheets .sheet').forEach(box => {
    const layout = state.layouts[box.dataset.sheet];
    if(!layout) return;
    box.firstElementChild.classList.toggle('focus', ids.size > 0);
    box.querySelectorAll('.ln, .handles').forEach(g => g.classList.toggle('hl', ids.has(+g.dataset.id)));
    box.querySelectorAll('.del').forEach(g => g.classList.toggle('pin', fixed.has(+g.dataset.id)));
    box.querySelectorAll('.rowmark').forEach(g => { const r = layout.rows[g.dataset.row]; g.classList.toggle('hl', keys.has(key(r.name,r.core))); });
  });
}
/* What the pointer is over: a line, a line end, or a core's service, fibre or number cell */
function refAt(target){
  if(target.classList.contains('hit') || target.classList.contains('handle')) return {id:+target.parentNode.dataset.id};
  if(target.classList.contains('cell')){
    const layout = state.layouts[target.closest('.sheet').dataset.sheet], r = layout && layout.rows[target.dataset.row];
    if(r) return {key:key(r.name,r.core)};
  }
  return null;
}

/* ---------- Drag and drop: move a line end, drag core to core to add a line, or move a column ---------- */
let drag = null, justDragged = false;
const sheetBox = i => document.querySelector(`#sheets .sheet[data-sheet="${i}"]`);
const isCore = t => t.classList.contains('cell') && !t.classList.contains('info');
const isPinnedCore = t => { const r = state.layouts[t.closest('.sheet').dataset.sheet]?.rows[t.dataset.row]; return !!r && pinned?.key === key(r.name,r.core); };
/* A column heading that is only clicked still opens for editing; see endDrag */
function startColumnDrag(e){
  const t = e.target, column = t.dataset.name, sheet = t.closest('.sheet').dataset.sheet;
  if(state.model.columns.filter(c => c.shown).length < 2) return;
  if(editing) closeEditor(true);
  document.activeElement?.blur?.();
  drag = {sheet, column, x:e.clientX, y:e.clientY, last:e, moved:false, pointer:e.pointerId, slop:e.pointerType === 'touch' ? 10 : 5};
  e.preventDefault();
}
function drawColumnDrag(){
  const layout = state.layouts[drag.sheet], {x} = sheetPoint(drag.sheet, drag.last);
  const {marks} = columnDrop(state.model, layout, drag.column, x);
  const path = ['A','B'].map(side => {
    const tops = layout.rows.filter(r => r.side === side).map(r => r.top);
    return marks && tops.length ? `M${marks[side]} ${Math.min(...tops)-DIM.HEAD}V${Math.max(...tops)+DIM.ROW}` : '';
  }).join('');
  drag.preview.setAttribute('d', path);
  const name = columnName(findColumn(drag.column));
  say(marks ? `Drop to move the column “${name}” to the marked place.` : `Drag the column “${name}” across the other columns. Esc cancels.`);
}
const columnCells = id => document.querySelectorAll(`#sheets [data-edit="colHead"][data-name="${id}"], #sheets .cell[data-col="${id}"]`);
function startDrag(e){
  if(e.button === 0 && e.target.dataset?.edit === 'colHead') return startColumnDrag(e);
  const t = e.target, onHandle = t.classList.contains('handle'), onCore = isCore(t), touch = e.pointerType === 'touch';
  if(e.button !== 0 || !(onHandle || onCore || t.classList.contains('hit'))) return;
  if(editing) return closeEditor(true);
  document.activeElement?.blur?.(); // so Delete and Ctrl+Z act on the drawing, not a toolbar field
  const box = t.closest('.sheet'), sheet = box.dataset.sheet;
  const base = {sheet, x:e.clientX, y:e.clientY, last:e, moved:false, pointer:e.pointerId};
  if(onCore){
    // On touch screens a swipe scrolls; tap the core first, then drag from it
    if(touch && !isPinnedCore(t)) return;
    drag = {...base, from:state.layouts[sheet].rows[t.dataset.row], tapAgain:touch};
  } else {
    const id = +t.parentNode.dataset.id;
    // On touch screens a swipe over a line scrolls; tap the line first, then drag it
    if(touch && !onHandle && pinned?.id !== id) return;
    drag = {...base, id, end:t.dataset.end, tapAgain:touch && !onHandle};
    if(!drag.end){ // move the end nearest to where the line was picked up
      const p = sheetPoint(sheet, e), {a,b} = state.layouts[sheet].ends.get(id);
      drag.end = Math.hypot(p.x-a.x, p.y-a.y) <= Math.hypot(p.x-b.x, p.y-b.y) ? 'a' : 'b';
    }
  }
  e.preventDefault();
}
function sheetPoint(sheet, e){
  const layout = state.layouts[sheet], b = sheetBox(sheet).firstElementChild.getBoundingClientRect();
  return {x:(e.clientX-b.left)*layout.W/b.width, y:(e.clientY-b.top)*layout.H/b.height};
}
const dropTarget = e => { const p = sheetPoint(drag.sheet, e); return {point:p, row:rowAt(state.layouts[drag.sheet].rows, p.x, p.y)}; };
function drawDrag(){
  if(drag.column) return drawColumnDrag();
  const box = sheetBox(drag.sheet), layout = state.layouts[drag.sheet], {point,row} = dropTarget(drag.last);
  const from = drag.from, fixed = from ? {x:from.edge, y:from.y} : layout.ends.get(drag.id)[drag.end === 'a' ? 'b' : 'a'];
  drag.preview.setAttribute('d', `M${fixed.x} ${fixed.y}L${row ? row.edge : point.x} ${row ? row.y : point.y}`);
  box.querySelectorAll('.rowmark').forEach(g => g.classList.toggle('drop', layout.rows[g.dataset.row] === row));
  if(!from) say(row ? `Drop to splice on ${row.name} core ${row.core}` : 'Drag to a core. Esc cancels.');
  else say(row && row !== from ? `Drop to add a splice: ${from.name} core ${from.core} to ${row.name} core ${row.core}` : 'Drag to another core to add a splice. Esc cancels.');
}
function autoScroll(){
  if(!drag || !drag.moved) return;
  const m = $('main'), b = m.getBoundingClientRect(), {clientX:x, clientY:y} = drag.last, EDGE = 50;
  const step = (v,lo,hi) => v < lo+EDGE ? -Math.min(24, (lo+EDGE-v)/3) : v > hi-EDGE ? Math.min(24, (v-hi+EDGE)/3) : 0;
  const dx = step(x,b.left,b.right), dy = step(y,b.top,b.bottom), left = m.scrollLeft, top = m.scrollTop;
  const down = drag.column ? 0 : dy; // a column only moves sideways, and its heading may be at the top edge
  if(dx || down){ m.scrollBy(dx,down); if(m.scrollLeft !== left || m.scrollTop !== top) drawDrag(); }
  drag.frame = requestAnimationFrame(autoScroll);
}
function moveDrag(e){
  if(!drag || e.pointerId !== drag.pointer) return;
  drag.last = e;
  if(!drag.moved){
    if(Math.hypot(e.clientX-drag.x, e.clientY-drag.y) < (drag.slop || 5)) return;
    drag.moved = true;
    document.body.classList.add('moving');
    if(drag.column) columnCells(drag.column).forEach(c => c.classList.add('dragcol'));
    else showPath(drag.from ? {key:key(drag.from.name,drag.from.core)} : {id:drag.id});
    drag.preview = document.createElementNS('http://www.w3.org/2000/svg','path');
    drag.preview.setAttribute('class', drag.column ? 'preview insert' : 'preview');
    sheetBox(drag.sheet).firstElementChild.append(drag.preview);
    drag.frame = requestAnimationFrame(autoScroll);
  }
  drawDrag();
}
function cancelDrag(){
  if(!drag) return;
  const d = drag;
  drag = null;
  if(!d.moved) return;
  cancelAnimationFrame(d.frame);
  d.preview.remove();
  document.body.classList.remove('moving');
  document.querySelectorAll('#sheets .rowmark.drop').forEach(g => g.classList.remove('drop'));
  document.querySelectorAll('#sheets .dragcol').forEach(c => c.classList.remove('dragcol'));
  justDragged = true; setTimeout(() => justDragged = false, 0);
}
function endDrag(e){
  if(!drag || e.pointerId !== drag.pointer) return;
  if(!drag.moved){
    const unpin = drag.tapAgain;
    drag = null;
    if(unpin){ pinned = null; showPath(null); }
    return;
  }
  drag.last = e;
  if(drag.column){
    const {column,sheet} = drag, {index} = columnDrop(state.model, state.layouts[sheet], column, sheetPoint(sheet, e).x);
    cancelDrag();
    if(index === null || !applyColumnMove(column, index)) render();
    return;
  }
  const {id,end,from} = drag, {row} = dropTarget(e);
  cancelDrag();
  if(!row || !(from ? applyAdd(from,row) : applyMove(id, end, row.name, row.core))) render();
}
const describe = s => `${s.a} core ${s.ac} to ${s.b} core ${s.bc}`;
/* Every change that can be undone goes through here */
function record(entry, message){
  state.history.push(entry);
  pinned = null;
  buildCables(); render();
  say(`${message} Undo with Ctrl+Z.`);
  return true;
}
function applyMove(id, end, name, core){
  const previous = moveSplice(state.model, id, end, name, core);
  return !!previous && record({type:'move', id, end, ...previous}, `Moved ${previous.name} core ${previous.core} to ${name} core ${core}.`);
}
/* The left-hand core becomes the Cable A end */
function applyAdd(from, to){
  const [a,b] = from.side === 'B' && to.side === 'A' ? [to,from] : [from,to];
  const s = addSplice(state.model, a.name, a.core, b.name, b.core);
  return !!s && record({type:'add', id:s.id}, `Added ${describe(s)}.`);
}
function applyDelete(id){
  const removed = removeSplice(state.model, id);
  return !!removed && record({type:'delete', ...removed}, `Deleted ${describe(removed.splice)}.`);
}
const columnName = c => c.head || '(no heading)';
const findColumn = id => state.model.columns.find(c => c.id === id);
function deleteColumn(id){
  const removed = removeColumn(state.model, id);
  return !!removed && record({type:'column', ...removed}, `Deleted the column “${columnName(removed.column)}” and its text.`);
}
function applyColumnMove(id, index){
  const previous = moveColumn(state.model, id, index);
  return previous !== null && record({type:'columnMove', id, index:previous}, `Moved the column “${columnName(findColumn(id))}”.`);
}
function showColumn(id, show){
  const column = findColumn(id);
  if(!column) return;
  column.shown = show;
  render();
  say(`Column “${columnName(column)}” ${show ? 'shown' : 'hidden; its text is kept'}.`);
}
function renameColumn(id){
  const cell = $('sheets').querySelector(`[data-edit="colHead"][data-name="${id}"]`);
  if(!cell) return;
  cell.scrollIntoView?.({block:'nearest', inline:'nearest'});
  openEditor(cell);
  editing?.input.select();
}
function insertColumn(){
  const column = addColumn(state.model, 'New');
  render();
  say(`Added the column “${column.head}”. Click its heading to rename it, or a cell on a spliced core to type.`);
  // Offer the new heading for typing, but only if it is on screen: do not move the view
  const cell = $('sheets').querySelector(`[data-edit="colHead"][data-name="${column.id}"]`), box = cell?.getBoundingClientRect?.();
  if(box && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth) renameColumn(column.id);
}

/* ---------- Column menu: right-click, long press or the Columns button ---------- */
/* Entries for the menu. id: the column that was right-clicked; all: list every column (toolbar button).
   Each entry is [label, action], or null for a divider. */
function columnMenu(id, all=false){
  const entries = [], column = findColumn(id), {columns} = state.model;
  if(column) entries.push([`Rename “${columnName(column)}”`, () => renameColumn(id)],
    [`Hide “${columnName(column)}”`, () => showColumn(id,false)], [`Delete “${columnName(column)}”`, () => deleteColumn(id)], null);
  entries.push(['Add information column', insertColumn]);
  const hidden = columns.filter(c => !c.shown), visible = all ? columns.filter(c => c.shown) : [];
  if(hidden.length) entries.push(null, ...hidden.map(c => [`Show “${columnName(c)}”`, () => showColumn(c.id,true)]));
  if(visible.length) entries.push(null, ...visible.map(c => [`Hide “${columnName(c)}”`, () => showColumn(c.id,false)]),
    null, ...visible.map(c => [`Delete “${columnName(c)}”`, () => deleteColumn(c.id)]));
  return entries;
}
let menuReturn = null;
function closeMenu(refocus=false){
  const menu = $('ctx');
  if(menu.hidden) return;
  menu.hidden = true; menu.textContent = '';
  $('columnBtn').setAttribute('aria-expanded', 'false');
  if(refocus) menuReturn?.focus?.();
}
function openMenu(x, y, id, all=false){
  closeMenu();
  closeEditor(true);
  if(!hasPlan()) return;
  const menu = $('ctx');
  menuReturn = document.activeElement;
  for(const entry of columnMenu(id, all)){
    const el = document.createElement(entry ? 'button' : 'hr');
    if(entry){
      el.type = 'button'; el.setAttribute('role','menuitem'); el.textContent = entry[0];
      el.addEventListener('click', () => { closeMenu(); entry[1](); });
    }
    menu.append(el);
  }
  menu.hidden = false;
  // Keep the whole menu on screen
  menu.style.left = Math.max(4, Math.min(x, innerWidth-menu.offsetWidth-4))+'px';
  menu.style.top = Math.max(4, Math.min(y, innerHeight-menu.offsetHeight-4))+'px';
  menu.querySelector('button')?.focus();
}
const columnAt = t => t.dataset?.edit === 'colHead' ? t.dataset.name : t.dataset?.col;
/* Wire the menu to the page */
function bootMenu(){
  const main = $('main'), menu = $('ctx');
  let timer = 0, from = null, swallowed = 0, held = false; // held: the press still down must not click
  const swallow = () => swallowed = Date.now();
  main.addEventListener('contextmenu', e => {
    if(!hasPlan() || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    e.preventDefault();
    clearTimeout(timer);
    if(from) held = true; // some touch screens send this for a long press
    if(drag){ cancelDrag(); }
    openMenu(e.clientX, e.clientY, columnAt(e.target));
  });
  // Long press, for touch screens that do not send a right-click
  main.addEventListener('pointerdown', e => {
    clearTimeout(timer);
    from = null; held = false;
    if(e.pointerType !== 'touch' || !hasPlan()) return;
    from = {x:e.clientX, y:e.clientY};
    const id = columnAt(e.target);
    timer = setTimeout(() => { if(drag?.moved) return; drag = null; held = true; swallow(); openMenu(from.x, from.y, id); }, 600);
  });
  addEventListener('pointermove', e => { if(from && Math.hypot(e.clientX-from.x, e.clientY-from.y) > 10) clearTimeout(timer); });
  for(const type of ['pointerup','pointercancel']) addEventListener(type, () => { clearTimeout(timer); from = null; if(held){ held = false; swallow(); } });
  // A press outside the menu only closes it
  document.addEventListener('pointerdown', e => {
    if(menu.hidden || menu.contains(e.target) || e.target.closest?.('#columnBtn')) return;
    closeMenu();
    if(e.button === 0 && main.contains(e.target)){ held = true; swallow(); e.stopPropagation(); }
  }, true);
  // The click that follows such a press (or a long press) does nothing
  main.addEventListener('click', e => { if(Date.now()-swallowed < 500){ e.stopPropagation(); swallowed = 0; } }, true);
  // Keys belong to the menu while it is open, wherever the focus is (a long press can leave it on the page)
  document.addEventListener('keydown', e => {
    if(menu.hidden) return;
    const items = [...menu.querySelectorAll('button')], i = items.indexOf(document.activeElement);
    const next = {ArrowDown:i+1, ArrowUp:i < 0 ? -1 : i-1, Home:0, End:items.length-1}[e.key];
    if(next !== undefined){ e.preventDefault(); items[(next+items.length)%items.length].focus(); }
    else if(e.key === 'Escape' || e.key === 'Tab'){ e.preventDefault(); closeMenu(true); }
    e.stopPropagation();
  }, true);
  menu.addEventListener('contextmenu', e => e.preventDefault());
  main.addEventListener('scroll', () => closeMenu());
  addEventListener('resize', () => closeMenu());
  $('columnBtn').addEventListener('click', () => {
    if(!menu.hidden) return closeMenu(true);
    const box = $('columnBtn').getBoundingClientRect();
    openMenu(box.left, box.bottom+4, null, true);
    $('columnBtn').setAttribute('aria-expanded', 'true');
  });
}

function undo(){
  const h = state.history.pop();
  if(!h) return;
  const model = state.model;
  let message;
  if(h.type === 'move'){
    const cable = model.cables[h.name];
    cable.size = Math.max(cable.size, h.core); // the cable may have been made smaller since the move
    moveSplice(model, h.id, h.end, h.name, h.core);
    message = `Undone: back on ${h.name} core ${h.core}.`;
  } else if(h.type === 'add'){
    removeSplice(model, h.id); message = 'Undone: the added splice was removed.';
  } else if(h.type === 'delete'){
    restoreSplice(model, h); message = `Undone: restored ${describe(h.splice)}.`;
  } else if(h.type === 'columnMove'){
    moveColumn(model, h.id, h.index); message = `Undone: the column “${columnName(findColumn(h.id))}” is back in place.`;
  } else {
    restoreColumn(model, h); message = `Undone: restored the column “${columnName(h.column)}”.`;
  }
  pinned = null;
  buildCables(); render();
  say(message);
}

/* ---------- Editing in the diagram ---------- */
let editing = null;
/* Click-to-edit for the title, cable designations, column headings, information cells and title block */
function openEditor(cell){
  closeEditor(true);
  const kind = cell.dataset.edit || 'info';
  let value, label, commit;
  if(kind === 'title'){
    value = $('title').value; label = 'Title';
    commit = v => { $('title').value = v; render(); };
  } else if(kind === 'infoHead'){
    value = state.doc.infoHead; label = 'Information heading';
    commit = v => { state.doc.infoHead = v.trim(); render(); };
  } else if(kind === 'colHead'){
    const column = findColumn(cell.dataset.name);
    value = column.head; label = 'Column heading';
    commit = v => { column.head = v.trim(); render(); };
  } else if(kind === 'block'){
    const field = cell.dataset.name;
    value = state.doc.block[field]; label = BLOCK_FIELDS.find(([k]) => k === field)[1];
    commit = v => { state.doc.block[field] = v; render(); };
  } else if(kind === 'cable'){
    const name = cell.dataset.name;
    value = name; label = `Cable designation ${name}`;
    commit = v => {
      const problem = renameCable(state.model, name, v);
      if(problem) return alert(problem);
      const fresh = v.trim();
      state.history.forEach(h => {
        if(h.name === name) h.name = fresh;
        if(h.splice){ if(h.splice.a === name) h.splice.a = fresh; if(h.splice.b === name) h.splice.b = fresh; }
      });
      pinned = null;
      buildCables(); render();
    };
  } else {
    const name = cell.dataset.name, core = +cell.dataset.core, column = findColumn(cell.dataset.col);
    const matches = state.model.splices.filter(s => (s.a === name && s.ac === core) || (s.b === name && s.bc === core));
    if(!matches.length){ alert(`${name} core ${core} is not spliced, so there is no splice to attach text to.`); return; }
    value = infoIndex(state.model.splices, column.id)(name,core); label = `${columnName(column)} for ${name} core ${core}`;
    commit = v => { matches.forEach(s => s.vals[column.id] = v.trim()); render(); };
  }
  const input = document.createElement('input');
  input.id = 'editor';
  input.setAttribute('aria-label', label);
  input.value = value;
  input.style.fontSize = kind === 'title' ? '16px' : '13px';
  // Keep the box over its cell, also when the page scrolls (for example when a phone keyboard opens)
  const place = () => {
    const box = cell.getBoundingClientRect();
    const w = Math.min(kind === 'title' ? 420 : Math.max(140, box.width), innerWidth-8), h = Math.max(24, box.height+2);
    Object.assign(input.style, {left:Math.max(4, Math.min(box.left+(box.width-w)/2, innerWidth-w-4))+'px', top:box.top+(box.height-h)/2+'px', width:w+'px', height:h+'px'});
  };
  place();
  editing = {input, value, commit, place};
  input.onkeydown = e => { if(e.key === 'Enter'){ e.preventDefault(); closeEditor(true); } if(e.key === 'Escape') closeEditor(false); };
  input.onblur = () => closeEditor(true);
  document.body.append(input);
  input.focus(); input.select();
}
function closeEditor(save){
  if(!editing) return;
  const {input,value,commit} = editing;
  editing = null;
  const next = input.value.trim();
  input.remove();
  if(save && next !== value) commit(next);
}

/* ---------- SETTINGS and themes ---------- */
const dark = matchMedia('(prefers-color-scheme: dark)');
const effectiveMode = () => prefs.mode === 'system' ? (dark.matches ? 'dark' : 'light') : prefs.mode;
const allThemes = () => [...prefs.custom, ...THEMES];
const currentTheme = () => allThemes().find(t => t.id === prefs.themeId) || THEMES.find(t => t.id === DEFAULTS.themeId);
const LOOK = {
  radius:{sharp:'0px',subtle:'5px',rounded:'10px',pill:'18px'}, density:{compact:'5px',comfortable:'8px',spacious:'11px'},
  textSize:{small:'12.5px',default:'14px',large:'16px',xl:'18px'},
  shadow:{none:'none',subtle:'0 1px 4px #0001',standard:'0 4px 18px #0002',strong:'0 8px 30px #0005'},
  font:{system:'system-ui,"Segoe UI",Roboto,Arial,sans-serif',sans:'Arial,Helvetica,sans-serif',serif:'Georgia,Cambria,"Times New Roman",serif',mono:'ui-monospace,Consolas,"Courier New",monospace'}
};
function applyTheme(){
  const mode = effectiveMode();
  const vars = {...tokenVars(palette(currentTheme(), mode, prefs.accent)),
    '--radius':LOOK.radius[prefs.radius], '--pad':LOOK.density[prefs.density], '--text-size':LOOK.textSize[prefs.textSize], '--shadow':LOOK.shadow[prefs.shadow], '--font':LOOK.font[prefs.font]};
  const root = document.documentElement;
  Object.entries(vars).forEach(([k,v]) => root.style.setProperty(k,v));
  root.style.colorScheme = mode;
  root.dataset.motion = prefs.motion;
  try{ localStorage.setItem('splicePlan.tokens', JSON.stringify({vars, scheme:mode})); }catch{}
  const names = {system:['Auto','follows system'], light:['Light','light'], dark:['Dark','dark']}[prefs.mode];
  $('modeBtn').textContent = names[0];
  $('modeBtn').title = `Colour mode: ${names[1]} (click to change)`;
  $('modeBtn').setAttribute('aria-label', $('modeBtn').title);
}

function syncControls(){
  document.querySelectorAll('[data-pref]').forEach(el => {
    const v = prefs[el.dataset.pref];
    if(el.type === 'checkbox') el.checked = v;
    else if(el.type === 'radio') el.checked = el.value === v;
    else el.value = v;
  });
  $('accentCustom').value = prefs.accent || palette(currentTheme(), effectiveMode()).accent;
}
function changed(){
  savePrefs(); applyTheme(); syncControls();
  if($('settings').open){ buildThemeGrid(); buildAccents(); storageUse(); }
  render();
}
function setPref(name, value){
  prefs = cleanPrefs({...prefs, [name]:value});
  if(name === 'slash' && state.fileName && state.saved?.title == null) $('title').value = titleFromFile(state.fileName, prefs.slash);
  changed();
}

let category = 'all';
function buildThemeGrid(){
  const q = $('themeFilter').value.trim().toLowerCase(), mode = effectiveMode();
  let list = allThemes().filter(t => {
    if(q && !t.name.toLowerCase().includes(q)) return false;
    if(category === 'all') return true;
    if(category === 'fav') return prefs.favs.includes(t.id);
    if(category === 'recent') return prefs.recent.includes(t.id);
    if(category === 'light' || category === 'dark') return t.mode === category;
    if(category === 'custom') return !!t.colors;
    return (t.tags || '').includes(category);
  });
  if(category === 'recent') list.sort((a,b) => prefs.recent.indexOf(a.id)-prefs.recent.indexOf(b.id));
  if($('themeSort').value === 'name') list.sort((a,b) => a.name.localeCompare(b.name));
  $('themeCount').textContent = `${list.length} of ${allThemes().length}`;
  $('themeCats').innerHTML = CATEGORIES.map(([k,label]) => `<button class="chip" data-cat="${k}" aria-pressed="${k === category}">${esc(label)}</button>`).join('');
  $('themeGrid').innerHTML = list.map(t => {
    const on = t.id === prefs.themeId, fav = prefs.favs.includes(t.id);
    const c = on ? palette(t,mode,prefs.accent) : palette(t,t.mode);
    const tag = (t.mode === 'dark' ? 'Dark' : 'Light') + ' · ' + (t.colors ? 'Custom' : CATEGORIES.find(([k]) => k === t.tags[0])[1]);
    return `<div class="theme${on ? ' on' : ''}"><button class="pick" data-theme-pick="${t.id}" aria-pressed="${on}">${miniature(c)}<span class="name">${on ? '✓ ' : ''}${esc(t.name)}</span><span class="tag">${esc(tag)}</span></button><button class="fav" data-fav="${t.id}" aria-pressed="${fav}" aria-label="Favourite ${esc(t.name)}">${fav ? '★' : '☆'}</button></div>`;
  }).join('') || '<p class="muted">No themes here yet. Try another category or clear the filter.</p>';
}
const miniStyle = c => `--m-bg:${c.bg};--m-surface:${c.surface};--m-text:${c.text};--m-muted:${c.muted};--m-border:${c.border};--m-accent:${c.accent};--m-on:${c.onAccent};--m-selected:${c.selected};--m-nav:${c.nav}`;
const miniBody = '<span class="m-bar"></span><span class="m-card">Heading <span class="m-btn">OK</span><span class="m-muted">Secondary text</span><span class="m-sel">Selected</span></span>';
const miniature = c => `<span class="mini" style="${miniStyle(c)}">${miniBody}</span>`;
function pickTheme(id){
  const t = allThemes().find(x => x.id === id);
  if(!t) return;
  prefs.themeId = id;
  prefs.recent = [id, ...prefs.recent.filter(x => x !== id)].slice(0,8);
  // Show the theme as previewed; changing Mode afterwards keeps the theme
  if(t.mode !== effectiveMode()) prefs.mode = t.mode;
  if(t.colors) loadDraft(t);
  const grid = $('themeGrid').scrollTop;
  changed();
  $('themeGrid').scrollTop = grid;
}
function buildAccents(){
  $('accents').innerHTML = ACCENTS.map(([n,c]) => `<button data-accent="${c}" style="background:${c};color:${onColour(c)}" title="${n}" aria-label="${n} accent" aria-pressed="${prefs.accent === c}">${prefs.accent === c ? '✓' : ''}</button>`).join('');
}

/* Custom theme builder */
let draft = null;
function draftFromCurrent(){
  const t = currentTheme(), mode = effectiveMode(), c = palette(t, mode, prefs.accent);
  return {id:null, name:(t.name+' copy').slice(0,40), mode, colors:Object.fromEntries(COLOUR_KEYS.map(([k]) => [k,c[k]]))};
}
function loadDraft(t){
  draft = structuredClone(t);
  $('ctName').value = draft.name; $('ctMode').value = draft.mode;
  $('ctColours').innerHTML = COLOUR_KEYS.map(([k,label]) => `<label><input type="color" data-colour="${k}" value="${draft.colors[k]}"> ${label}</label>`).join('');
  previewDraft();
}
function previewDraft(){
  const c = palette(draft, draft.mode);
  $('ctPreview').setAttribute('style', miniStyle(c));
  $('ctPreview').innerHTML = miniBody;
  const warnings = contrastWarnings(draft.colors);
  $('ctWarn').innerHTML = warnings.length ? '⚠ Hard to read:<br>' + warnings.map(esc).join('<br>') : '';
  const saved = !!draft.id && prefs.custom.some(t => t.id === draft.id);
  $('ctUpdate').disabled = $('ctDelete').disabled = $('ctDup').disabled = !saved;
}
function saveDraft(asNew){
  const t = cleanTheme({...draft, id:asNew ? null : draft.id, name:$('ctName').value || 'My theme'});
  if(!t) return;
  const warnings = contrastWarnings(t.colors);
  if(warnings.length && !confirm('Some text may be hard to read:\n\n' + warnings.join('\n') + '\n\nSave anyway?')) return;
  const i = prefs.custom.findIndex(x => x.id === t.id);
  if(i >= 0) prefs.custom[i] = t; else prefs.custom.unshift(t);
  prefs.themeId = t.id; prefs.mode = t.mode; prefs.accent = null;
  loadDraft(t); changed();
  $('setStatus').textContent = `Theme "${t.name}" saved.`;
}

function storageUse(){
  let bytes = 0;
  try{ for(const k of [PREFS_KEY,'splicePlan.tokens']) bytes += (localStorage.getItem(k) || '').length; $('storageUse').textContent = `Saved settings use ${(bytes/1024).toFixed(1)} KB · ${prefs.custom.length} custom theme(s).`; }
  catch{ $('storageUse').textContent = 'This browser is blocking storage, so settings are not saved.'; }
}
function showTab(tab){
  prefs.tab = tab;
  document.querySelectorAll('[data-tab]').forEach(b => { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
  document.querySelectorAll('[data-panel]').forEach(p => p.hidden = p.dataset.panel !== tab);
  $('setStatus').textContent = '';
  savePrefs();
}
function openSettings(){
  syncControls(); showTab(prefs.tab); buildThemeGrid(); buildAccents(); storageUse();
  loadDraft(prefs.custom.find(t => t.id === prefs.themeId) || draftFromCurrent());
  $('settings').showModal();
}

/* ---------- FILES ---------- */
async function unzip(buf){
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  let eocd = -1;
  for(let i = buf.byteLength-22; i >= 0 && i > buf.byteLength-66000; i--)
    if(dv.getUint32(i,true) === 0x06054b50){eocd = i; break;}
  if(eocd < 0) throw new Error('This does not look like a valid .xlsx file (it may be password protected or an old .xls).');
  const count = dv.getUint16(eocd+10,true);
  let p = dv.getUint32(eocd+16,true);
  const files = {};
  for(let n = 0; n < count; n++){
    const method = dv.getUint16(p+10,true), size = dv.getUint32(p+20,true),
      nameLen = dv.getUint16(p+28,true), extra = dv.getUint16(p+30,true), comment = dv.getUint16(p+32,true),
      local = dv.getUint32(p+42,true),
      name = new TextDecoder().decode(u8.subarray(p+46, p+46+nameLen));
    const start = local + 30 + dv.getUint16(local+26,true) + dv.getUint16(local+28,true);
    files[name] = {method, data:u8.subarray(start, start+size)};
    p += 46 + nameLen + extra + comment;
  }
  return async name => {
    const f = files[name];
    if(!f) return null;
    if(f.method === 0) return new TextDecoder().decode(f.data);
    if(typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to open .xlsx. Use a current Edge, Chrome or Firefox, or save as CSV.');
    const stream = new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text();
  };
}
async function readXlsx(buf){
  const get = await unzip(buf);
  const xml = s => new DOMParser().parseFromString(s,'application/xml');
  const all = (node,tag) => Array.from(node.getElementsByTagNameNS('*',tag));
  const wbText = await get('xl/workbook.xml');
  if(!wbText) throw new Error('No workbook found inside the file.');
  const rels = {};
  all(xml(await get('xl/_rels/workbook.xml.rels')),'Relationship').forEach(r => rels[r.getAttribute('Id')] = r.getAttribute('Target'));
  const ssText = await get('xl/sharedStrings.xml');
  const textOf = el => all(el,'t').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
  const shared = ssText ? all(xml(ssText),'si').map(textOf) : [];
  const out = [];
  for(const s of all(xml(wbText),'sheet')){
    const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id');
    let target = rels[rid];
    if(!target) continue;
    target = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    const body = await get(target);
    if(!body) continue;
    const rows = [];
    let rowNo = 0;
    for(const r of all(xml(body),'row')){
      rowNo = +r.getAttribute('r') || rowNo+1;
      const row = [];
      let col = -1;
      for(const c of all(r,'c')){
        const ref = c.getAttribute('r');
        if(ref){ col = 0; for(const ch of ref.match(/^[A-Z]+/)[0]) col = col*26 + ch.charCodeAt(0)-64; col--; }
        else col++;
        const t = c.getAttribute('t'), v = all(c,'v')[0];
        let val = '';
        if(t === 'inlineStr') val = textOf(c);
        else if(v) val = t === 's' ? (shared[+v.textContent] ?? '') : v.textContent;
        row[col] = val;
      }
      rows[rowNo-1] = row;
    }
    out.push({name:s.getAttribute('name'), rows:Array.from(rows, r => Array.from(r || [], v => v ?? ''))});
  }
  return out;
}

function reingest(){
  state.model = ingest(state.sheets[state.sheet].rows, state.header, state.map, prefs.perTube, state.saved);
  pinned = null; state.history = [];
  buildCables();
  if(!hasPlan()) setPanel(true);
  render();
}
function chooseSheet(index){
  state.sheet = index;
  const rows = state.sheets[index].rows;
  let best = {score:-1, row:0};
  rows.slice(0,30).forEach((r,i) => {
    if(isSetting(r)) return;
    const score = Object.values(guessMap(r)).filter(v => v >= 0).length;
    if(score > best.score) best = {score, row:i};
  });
  state.header = best.row;
  const saved = state.saved = readSaved(rows);
  state.map = guessMap(rows[best.row] || []);
  // A saved plan brings its own title, page breaks and title block
  state.doc = saved ? {infoHead:saved.infoHead, pages:saved.pages, block:{...saved.block}} : blankDoc();
  if(saved?.title != null) $('title').value = saved.title;
  buildMapping();
  reingest();
}
function openData(fileName, sheets){
  state.sheets = sheets; state.fileName = fileName;
  $('title').value = titleFromFile(fileName, prefs.slash);
  $('main').scrollTop = 0;
  // Prefer the first worksheet that contains the required columns
  const found = sheets.findIndex(s => s.rows.slice(0,30).some(r => required(guessMap(r))));
  render();
  chooseSheet(Math.max(0,found));
}
async function load(file){
  try{
    const ext = file.name.split('.').pop().toLowerCase();
    let sheets;
    if(ext === 'xlsx' || ext === 'xlsm') sheets = await readXlsx(await file.arrayBuffer());
    else if(['csv','tsv','txt'].includes(ext)){
      const buf = await file.arrayBuffer();
      let str;
      try{ str = new TextDecoder('utf-8',{fatal:true}).decode(buf); }catch{ str = new TextDecoder('windows-1252').decode(buf); }
      sheets = [{name:'Data', rows:parseDelimited(str)}];
    } else throw new Error('Unsupported file type. Save it as .xlsx or .csv.');
    if(!sheets.length) throw new Error('The workbook has no readable worksheets.');
    openData(file.name, sheets);
  }catch(err){
    showNotice(`Could not open "${file.name}": ${err.message}`, true);
  }
}
function loadSample(){
  const rows = [[...HEADERS,'Service ID']];
  for(let n = 1; n <= 96; n++){
    // Tube 2 is crossed over to show how non-straight splices look
    const far = n >= 13 && n <= 24 ? 37-n : n;
    rows.push(['C3028',n,'C0001',far, n === 1 || n === 2 ? 'Protection A' : n === 13 || n === 14 ? 'SCADA 01' : '']);
  }
  openData('TL510T81_JP607 Eastern Tower.csv', [{name:'Sample', rows:rows.map(r => r.map(String))}]);
}

/* ---------- EXPORT and print ---------- */
function download(blob,name){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const safeName = () => ($('title').value || 'splice-plan').replace(/[\\/:*?"<>|]+/g,'_');
const PAPER = {A4:[297,210], A3:[420,297], A2:[594,420], A1:[841,594]};
/* One drawing per printed page */
function exportSheets(){
  const [w,h] = PAPER[prefs.paper], capacity = pageCapacity(state.doc.pages, prefs.paper), jobs = [];
  groupSheets(state.model, prefs.layout).forEach((group,i) => {
    const gap = prefs.exportGap === 'paper' ? aspectGap((w-14)/(h-16)) : prefs.exportGap === 'screen' ? state.screenGaps[i] : prefs.fixedGap;
    const options = {...sheetOptions(group), interactive:false, gap}, pageOffset = jobs.length;
    if(!capacity) jobs.push(options);
    else pageParts(state.model, group, capacity, prefs.usedOnly).forEach(part => jobs.push({...options, part, pageOffset}));
  });
  const numbering = capacity > 0 || state.doc.block.on;
  return jobs.map((options,n) => drawSheet({...options, pageLabel:numbering ? `Page ${n+1} of ${jobs.length}` : ''}));
}
const numbered = (i,all) => safeName() + (all.length > 1 ? ' '+(i+1) : '');
const saveSvg = () => exportSheets().forEach((s,i,all) => download(new Blob([s.svg],{type:'image/svg+xml'}), numbered(i,all)+'.svg'));
const savePng = () => exportSheets().forEach((s,i,all) => {
  const scale = Math.min(2, 16000/Math.max(s.W,s.H), Math.sqrt(100e6/(s.W*s.H)));
  const img = new Image(), url = URL.createObjectURL(new Blob([s.svg],{type:'image/svg+xml'}));
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = s.W*scale; c.height = s.H*scale;
    const g = c.getContext('2d'); g.scale(scale,scale); g.drawImage(img,0,0);
    URL.revokeObjectURL(url);
    c.toBlob(b => b ? download(b, numbered(i,all)+'.png') : alert('The sheet is too large for PNG. Save as SVG instead.'));
  };
  img.src = url;
});
/* The CSV is the save file: splice table plus plan settings */
function saveCsv(){
  closeEditor(true);
  const rows = saveRows(state.model, {title:$('title').value, ...state.doc});
  download(new Blob([toCsv(rows)],{type:'text/csv'}), safeName()+'.csv');
  say(`Saved ${safeName()}.csv to your downloads.`);
}
const saveTemplate = () => download(new Blob([toCsv([[...HEADERS,'Service ID'],['C3028',1,'C0001',1,'Example service'],['C3028',2,'C0001',2,'']])],{type:'text/csv'}), 'TL000T00_JP000 splice template.csv');
function preparePrint(){
  closeEditor(true);
  const [w,h] = PAPER[prefs.paper];
  $('pageStyle').textContent = `@page{size:${w}mm ${h}mm;margin:7mm}:root{--pw:${w-16}mm;--ph:${h-16}mm}`;
  $('printArea').innerHTML = exportSheets().map(s => s.svg).join('');
}

/* ---------- BOOT ---------- */
const setMenu = open => { $('exportMenu').hidden = !open; $('exportBtn').setAttribute('aria-expanded', open); };
const ACTIONS = {open:() => $('file').click(), sample:loadSample, template:saveTemplate};
function boot(){
  const click = (id,fn) => $(id).addEventListener('click', fn);
  for(const [id,fn] of Object.entries({open:ACTIONS.open, sample:loadSample, template:saveTemplate, svgOut:saveSvg, pngOut:savePng, csvOut:saveCsv, save:saveCsv, settingsBtn:openSettings,
    print:() => { preparePrint(); window.print(); }, panelBtn:() => setPanel($('panel').hidden), panelClose:() => setPanel(false), settingsClose:() => $('settings').close(),
    modeBtn:() => setPref('mode', {system:'light', light:'dark', dark:'system'}[prefs.mode])})) click(id,fn);
  click('exportBtn', () => setMenu($('exportMenu').hidden));
  document.addEventListener('click', e => {
    if(!e.target.closest) return;
    if(!e.target.closest('#exportBtn')) setMenu(false);
    const act = e.target.closest('[data-click]');
    if(act) ACTIONS[act.dataset.click]();
  });
  document.addEventListener('keydown', e => { if(e.key === 'Escape') setMenu(false); });
  $('file').onchange = e => { if(e.target.files[0]) load(e.target.files[0]); e.target.value = ''; };
  addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragging'); });
  addEventListener('dragleave', e => { if(!e.relatedTarget) document.body.classList.remove('dragging'); });
  addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('dragging'); const f = e.dataTransfer.files[0]; if(f && !$('settings').open) load(f); });
  $('title').addEventListener('change', render);
  bootMenu();
  $('pages').addEventListener('change', () => { state.doc.pages = $('pages').value; render(); });
  $('blockOn').addEventListener('change', () => { state.doc.block.on = $('blockOn').checked; render(); });
  document.querySelectorAll('[data-pref]').forEach(el => el.addEventListener('change', () => setPref(el.dataset.pref, el.type === 'checkbox' ? el.checked : el.value)));

  const sheets = $('sheets');
  sheets.addEventListener('pointerover', e => { if(!drag?.moved) showPath(refAt(e.target) || pinned); });
  sheets.addEventListener('pointerleave', () => { if(!drag?.moved) showPath(pinned); });
  sheets.addEventListener('pointerdown', startDrag);
  sheets.addEventListener('touchstart', e => { const t = e.target; if(t.classList.contains('handle') || (t.classList.contains('hit') && pinned?.id === +t.parentNode.dataset.id) || (isCore(t) && isPinnedCore(t))) e.preventDefault(); }, {passive:false});
  // Stops the page scrolling under a finger that is dragging a column
  sheets.addEventListener('touchmove', e => { if(drag?.column) e.preventDefault(); }, {passive:false});
  addEventListener('pointermove', moveDrag);
  addEventListener('pointerup', endDrag);
  addEventListener('pointercancel', () => { if(drag){ cancelDrag(); render(); } });
  sheets.addEventListener('click', e => {
    if(justDragged) return;
    const t = e.target, del = t.closest('.del');
    if(del) return applyDelete(+del.dataset.id);
    if(t.classList.contains('info') || t.classList.contains('edit')) return openEditor(t);
    const ref = refAt(t);
    pinned = ref && !(pinned && pinned.id === ref.id && pinned.key === ref.key) ? ref : null;
    shown = ''; showPath(pinned || ref);
  });
  sheets.addEventListener('keydown', e => {
    if(e.key !== 'Enter' && e.key !== ' ') return;
    if(e.target.classList.contains('edit')){ e.preventDefault(); openEditor(e.target); }
  });
  $('undoBtn').addEventListener('click', undo);
  document.addEventListener('keydown', e => {
    if(e.key === 'Escape'){
      if(drag?.moved){ cancelDrag(); render(); }
      else if(pinned){ pinned = null; showPath(null); }
      return;
    }
    const command = (e.ctrlKey || e.metaKey) && !e.shiftKey, letter = String(e.key).toLowerCase();
    if(command && letter === 's' && hasPlan()){ e.preventDefault(); if(!$('settings').open) saveCsv(); return; }
    if(editing || drag || $('settings').open || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    if(command && letter === 'z' && state.history.length){ e.preventDefault(); undo(); }
    else if((e.key === 'Delete' || e.key === 'Backspace') && pinned){
      const {ids} = pathOf(pinned);
      e.preventDefault();
      if(ids.size === 1) applyDelete([...ids][0]);
      else if(ids.size) say('Several lines are selected. Click the × on the one to delete.');
    }
  });
  const follow = () => editing && editing.place();
  addEventListener('scroll', follow, true);
  addEventListener('resize', follow);

  // Refit the splice lines when the window or side panel changes size
  let timer = 0;
  const refit = () => { clearTimeout(timer); timer = setTimeout(() => {
    const m = $('main');
    if(state.model.splices.length && prefs.view !== 'fixed' && !editing && !drag && m.clientWidth + 'x' + m.clientHeight !== lastSize) render();
  }, 120); };
  if(window.ResizeObserver) new ResizeObserver(refit).observe($('main'));

  /* Settings dialog */
  const dlg = $('settings'), tabs = [...document.querySelectorAll('[data-tab]')];
  dlg.addEventListener('click', e => {
    if(e.target === dlg) return dlg.close();
    const b = e.target.closest('button');
    if(!b) return;
    if(b.dataset.tab) showTab(b.dataset.tab);
    else if(b.dataset.themePick) pickTheme(b.dataset.themePick);
    else if(b.dataset.cat){ category = b.dataset.cat; buildThemeGrid(); }
    else if(b.dataset.fav){ const id = b.dataset.fav; prefs.favs = prefs.favs.includes(id) ? prefs.favs.filter(x => x !== id) : [...prefs.favs,id]; savePrefs(); const top = $('themeGrid').scrollTop; buildThemeGrid(); $('themeGrid').scrollTop = top; }
    else if(b.dataset.accent) setPref('accent', b.dataset.accent);
  });
  document.querySelector('.rail').addEventListener('keydown', e => {
    const d = {ArrowDown:1, ArrowRight:1, ArrowUp:-1, ArrowLeft:-1}[e.key];
    if(!d) return;
    e.preventDefault();
    const next = tabs[(tabs.findIndex(t => t.dataset.tab === prefs.tab)+d+tabs.length)%tabs.length];
    showTab(next.dataset.tab); next.focus();
  });
  $('themeFilter').addEventListener('input', buildThemeGrid);
  $('themeSort').addEventListener('change', buildThemeGrid);
  $('accentCustom').addEventListener('change', e => setPref('accent', e.target.value));
  click('accentReset', () => setPref('accent', null));
  click('resetLook', () => {
    if(!confirm('Reset theme, mode, accent and interface options? Custom themes are kept.')) return;
    for(const k of ['themeId','mode','accent','density','radius','font','shadow','textSize','motion']) prefs[k] = DEFAULTS[k];
    changed();
  });
  $('ctColours').addEventListener('input', e => { if(e.target.dataset.colour){ draft.colors[e.target.dataset.colour] = e.target.value; previewDraft(); } });
  $('ctName').addEventListener('input', () => draft.name = $('ctName').value);
  $('ctMode').addEventListener('change', () => { draft.mode = $('ctMode').value; const c = palette(draft.id ? draft : currentTheme(), draft.mode); COLOUR_KEYS.forEach(([k]) => draft.colors[k] = c[k]); loadDraft(draft); });
  click('ctFrom', () => loadDraft(draftFromCurrent()));
  click('ctNew', () => saveDraft(true));
  click('ctUpdate', () => saveDraft(false));
  click('ctDup', () => { draft.name = (draft.name+' copy').slice(0,40); $('ctName').value = draft.name; saveDraft(true); });
  click('ctRevert', () => loadDraft(prefs.custom.find(t => t.id === draft.id) || draftFromCurrent()));
  click('ctDelete', () => {
    const t = prefs.custom.find(x => x.id === draft.id);
    if(!t || !confirm(`Delete the theme "${t.name}"?`)) return;
    prefs.custom = prefs.custom.filter(x => x.id !== t.id);
    if(prefs.themeId === t.id) prefs.themeId = DEFAULTS.themeId;
    changed(); loadDraft(draftFromCurrent());
  });
  click('ctExport', () => download(new Blob([JSON.stringify({name:$('ctName').value, mode:draft.mode, colors:draft.colors}, null, 2)],{type:'application/json'}), (slug($('ctName').value) || 'theme')+'.theme.json'));
  const readJson = (input, use) => input.addEventListener('change', async () => {
    const f = input.files[0]; input.value = '';
    if(!f) return;
    try{ if(f.size > 1e6) throw new Error('too large'); use(JSON.parse(await f.text())); }
    catch{ $('setStatus').textContent = `"${f.name}" is not a valid file for this import.`; }
  });
  click('ctImport', () => $('ctFile').click());
  readJson($('ctFile'), data => { const t = cleanTheme({...data, id:null}); if(!t) throw new Error('invalid'); loadDraft(t); saveDraft(true); });
  click('prefsExport', () => download(new Blob([JSON.stringify({app:'splice-plan', settings:prefs}, null, 2)],{type:'application/json'}), 'splice-plan-settings.json'));
  click('prefsImport', () => $('prefsFile').click());
  readJson($('prefsFile'), data => { if(data?.app !== 'splice-plan') throw new Error('invalid'); prefs = cleanPrefs(data.settings); changed(); showTab('data'); $('setStatus').textContent = 'Settings imported.'; });
  click('prefsReset', () => {
    if(!confirm('Reset all settings and delete all custom themes?')) return;
    prefs = cleanPrefs(null); changed(); showTab('data'); loadDraft(draftFromCurrent());
    $('setStatus').textContent = 'All settings reset.';
  });

  dark.addEventListener('change', () => { if(prefs.mode === 'system') changed(); });
  addEventListener('beforeprint', preparePrint);
  addEventListener('afterprint', () => $('printArea').textContent = '');
  applyTheme(); syncControls(); render();
}
boot();
