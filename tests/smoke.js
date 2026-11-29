// Headless smoke test of the BUILT file. No dependencies:  node tests/smoke.js [file.html]
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const file = process.argv[2] || path.join(__dirname, '..', 'dist', 'splice-plan-v8.html');
const html = fs.readFileSync(file, 'utf8');
let failures = 0, count = 0;
const check = (ok, name) => { count++; if(!ok){ failures++; console.log('FAIL: ' + name); } };

/* ---- file level ---- */
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
check(scripts.length === 3, 'three inline scripts');
scripts.forEach((s, i) => { try{ new vm.Script(s); check(true, ''); }catch(e){ check(false, `script ${i} syntax: ${e.message}`); } });
check(!/\{\{(CSS|JS|BUILD)\}\}|__ASSET_/.test(html), 'no placeholders left');
check(!/<(script|link|img)[^>]+(src|href)=["']https?:/i.test(html), 'no external scripts, styles or images');
check((html.match(/^const BUILD_STAMP\s*=/gm) || []).length === 1, 'one BUILD_STAMP');
check((html.match(/^const BUILD_VERSION\s*=/gm) || []).length === 1, 'one BUILD_VERSION');
check(/^const BUILD_STAMP\s*= '\d{4}-\d\d-\d\d \d\d:\d\d:\d\d'; \/\/ BUILD_STAMP$/m.test(html), 'stamp format');
check(/^const BUILD_VERSION = null; \/\/ BUILD_VERSION$/m.test(html), 'version is null');
check(!/new Date\(/.test(html), 'no clock code in the page');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
check(new Set(ids).size === ids.length, 'element ids are unique');

/* ---- boot the app with a stub DOM ---- */
function element(id){
  const el = {id, value:'', checked:false, hidden:false, disabled:false, textContent:'', innerHTML:'', className:'', title:'', type:'', scrollTop:0,
    clientWidth:1400, clientHeight:800, offsetHeight:40, dataset:{}, handlers:{},
    style:{setProperty(k, v){ this[k] = v; }}, classList:{add(){}, remove(){}, toggle(){}, contains(){ return false; }},
    addEventListener(t, f){ (this.handlers[t] = this.handlers[t] || []).push(f); },
    setAttribute(){}, append(){}, add(){}, remove(){}, focus(){}, click(){}, showModal(){ this.open = true; }, close(){ this.open = false; },
    querySelector(){ return null; }, querySelectorAll(){ return []; }, insertRow(){ return {insertCell:() => element()}; }};
  return el;
}
const els = {}, store = {};
const get = id => els[id] || (els[id] = element(id));
const document = {
  getElementById:get, querySelector:() => element(), querySelectorAll:() => [],
  createElement:t => t === 'canvas' ? {getContext:() => ({measureText:s => ({width:String(s).length * 6.5})})} : element(),
  documentElement:element('html'), body:element('body'), addEventListener(){}
};
const ctx = {document, console, structuredClone, setTimeout, clearTimeout, TextDecoder, Option:function(){},
  localStorage:{getItem:k => store[k] ?? null, setItem:(k, v) => { store[k] = String(v); }},
  matchMedia:() => ({matches:false, addEventListener(){}}), getComputedStyle:() => ({paddingLeft:'12px'}),
  addEventListener(){}, confirm:() => true, alert(){}, innerWidth:1400};
ctx.window = ctx;
vm.createContext(ctx);
try{ scripts.forEach(s => vm.runInContext(s, ctx)); check(true, ''); }
catch(e){ check(false, 'app boots: ' + e.stack); }
const run = code => vm.runInContext(code, ctx);
check(/^Build \d{4}-/.test(get('build').textContent), 'footer shows the build stamp');

/* ---- data ---- */
check(run(`JSON.stringify(parseDelimited('a;b\\r\\n"x;y";"q""z"\\r\\n'))`) === '[["a","b"],["x;y","q\\"z"]]', 'delimited parser');
check(run(`JSON.stringify(cores('1-3'))`) === '[1,2,3]' && run(`cores('x')`) === null && run(`cores('0')`) === null, 'core numbers');
check(run(`JSON.stringify(guessMap(['Cable A Designation','Cable A Core No.','Cable B Designation','Cable B Core No.','Service ID']))`) === '{"aName":0,"aCore":1,"bName":2,"bCore":3}', 'column detection');
check(run(`['Service ID','service','Circuit ID','Circuit'].every(shownByDefault) && !['Tray','Notes','Circuit name'].some(shownByDefault)`), 'columns shown by default');
run(`var m = ingest([HEADERS, ['A','1-12','B','1-12'], ['',13,'',13], ['A',1,'B',40], ['A','x','B',2]], 0, guessMap(HEADERS))`);
check(run('m.splices.length') === 14, 'splices read, ranges and blank designations');
check(run('m.cables.A.size') === 24 && run('m.cables.B.size') === 48, 'cable sizes');
check(run(`m.notes.some(n => n.includes('not drawn'))`), 'bad rows reported');
check(run(`findConflicts(m.splices).messages.some(n => n.startsWith('A core 1 has 2 splice lines'))`), 'two lines on a core is an error');
check(run(`ingest([HEADERS,['__proto__',1,'constructor',1]],0,guessMap(HEADERS)).splices.length`) === 1, 'odd cable names');

/* ---- main flow: sample data, fit to width, other views ---- */
run('loadSample()');
check(get('title').value === 'TL510T81/JP607 Eastern Tower', 'title from file name');
const sheet = () => get('sheets').innerHTML;
check((sheet().match(/class="splice"/g) || []).length === 96, '96 splice lines');
const shownWidth = () => +sheet().match(/<svg [^>]*? width="([\d.]+)"/)[1];
check(Math.abs(shownWidth() - (1400 - 24)) < 1, 'fit width fills the screen');
get('main').clientWidth = 900; run('render()');
check(Math.abs(shownWidth() - 876) < 1, 'narrow screen fits');
check(run('state.screenGaps[0]') >= 120 && run('state.screenGaps[0]') < 600, 'lines shortened');
get('main').clientWidth = 360; run('render()');
check(shownWidth() <= 336.5, 'phone width is scaled to fit');
get('main').clientWidth = 1400;
run(`setPref('view','page')`); check(shownWidth() <= 1376 && +sheet().match(/ height="([\d.]+)"/)[1] <= 800, 'fit whole sheet');
run(`setPref('view','fixed')`); check(run('state.screenGaps[0]') === 1400, 'fixed line length');
run(`setPref('view','width')`);

/* line ends sit on the rows of their cores */
run(`var d = drawSheet({...sheetOptions(groupSheets(state.model,'all')[0]), interactive:true, gap:500})`);
const svg = run('d.svg');
const g = svg.match(/<g class="ln" data-id="12">.*?<path class="splice" d="M[\d.]+ ([\d.]+)L[\d.]+ ([\d.]+)"/);
check(g && (+g[2] - +g[1]) === 11 * 16, 'core 13 joins core 24');
check(svg.includes('>2 ORANGE<') && svg.includes('Protection A'), 'tube colours and service column');
const a3 = run(`exportSheets()[0]`);
check(Math.abs(a3.W / a3.H - 406 / 281) < 0.01, 'export matches A3 shape');
check(!/class="(hit|cell|rowmark|handles|handle|glow|ln)|data-(core|row|id)=/.test(a3.svg), 'export has no screen-only markup');

/* ---- editing in the diagram ---- */
run('render()');
check(['title','cable','infoHead','colHead'].every(k => sheet().includes(`data-edit="${k}"`)), 'title, cables and heading are editable');
check(!a3.svg.includes('data-edit'), 'export has no edit markup');
check(run(`renameCable(state.model,'C3028','C0001')`) !== '' && run(`renameCable(state.model,'C3028','  ')`) !== '', 'duplicate and blank names refused');
check(run(`renameCable(state.model,'C3028','C9999 <new>')`) === '', 'cable renamed');
run('render()');
check(run(`state.model.splices.every(s => s.a === 'C9999 <new>') && state.model.order.A[0] === 'C9999 <new>'`), 'rename updates splices and order');
check(sheet().includes('>C9999 &lt;new&gt;<') && !sheet().includes('>C3028<') && (sheet().match(/class="splice"/g) || []).length === 96, 'renamed cable drawn with all lines');
check(run(`renameCable(state.model,'C9999 <new>','__proto__')`) === '' && run('drawSheet({...sheetOptions(groupSheets(state.model,"all")[0]), gap:500}).svg').includes('__proto__'), 'any cable name works');

/* ---- cables listed in both columns ---- */
run(`var H = guessMap(HEADERS), both = ingest([HEADERS,
  ['X',1,'Y',1], ['X',2,'Y',2], ['Y',3,'Z',1], ['Y',4,'Z',2], ['Y',5,'Z',3]], 0, H)`);
check(run(`JSON.stringify(both.order)`) === '{"A":["X","Y"],"B":["Z"]}', 'cable goes to the side with most entries');
check(run(`both.info.length === 1 && both.info[0].startsWith('Y is listed in both columns (Cable A: 3, Cable B: 2)')`), 'placement explained');
check(run(`JSON.stringify(ingest([HEADERS,['P',1,'Q',1],['Q',2,'P',2]],0,H).order)`) === '{"A":["P"],"B":["Q"]}', 'a tie keeps the first column');
check(run(`JSON.stringify(ingest([HEADERS,['900',1,'2',1],['100',1,'2',2]],0,H).order.A)`) === '["900","100"]', 'numeric cable names keep file order');
run(`var draw = (m, extra={}) => drawSheet({model:m, group:groupSheets(m,'all')[0], title:'t', gap:600, measure:x => x.length*6, interactive:true, ...extra})`);
run('var b = draw(both)');
check(run(`(b.svg.match(/data-edit="cable"/g) || []).length`) === 3, 'each cable drawn once');
check(run(`b.ends.get(0).a.x === b.ends.get(0).b.x`) && run(`b.ends.get(2).a.x !== b.ends.get(2).b.x`), 'same-side splice joins two points on one side');
check(/class="splice" d="M[\d.]+ [\d.]+H[\d.]+V[\d.]+H[\d.]+"/.test(run('b.svg')), 'same-side loop shape');
check(/class="splice" d="M[\d.]+ [\d.]+C/.test(run('draw(both,{curved:true}).svg')), 'curved loop');
check(run(`new Set([...b.svg.matchAll(/class="splice" d="M[\\d.]+ [\\d.]+H([\\d.]+)/g)].map(x => x[1])).size`) === 2, 'overlapping loops get separate depths');
check(run(`groupSheets(both,'pair').map(g => g.A.join('+')+'|'+g.B.join('+')).join(',')`) === 'X+Y|,Y|Z', 'sheet per pair with one-sided pair');
check(run(`drawSheet({model:both, group:groupSheets(both,'pair')[0], title:'t', gap:200, measure:x => x.length*6}).svg.includes('<svg')`), 'one-sided sheet draws');

/* ---- errors, path, moving lines ---- */
run(`var e = ingest([HEADERS,['A',1,'B',1],['A',2,'B',1],['A',3,'B',3],['A',4,'A',4]],0,H)`);
check(run('findConflicts(e.splices).messages.length') === 2 && run(`findConflicts(e.splices).messages[1]`) === 'A core 4 is spliced to itself (row 5).', 'duplicate and self splice found');
check(run(`JSON.stringify([...tracePath(e.splices,[key('A',2)]).ids])`) === '[1,0]' && run(`tracePath(e.splices,[key('A',3)]).ids.size`) === 1, 'whole path traced');
run('var dr = draw(e)');
check(run(`(dr.svg.match(/class="splice error"/g) || []).length`) === 3 && run(`(dr.svg.match(/class="err"/g) || []).length`) === 2, 'errors highlighted');
check(run(`draw(e,{interactive:false}).svg.includes('class="splice error"')`), 'errors also appear in exports');
check(run(`moveSplice(e,0,'b','B',999)`) === null && run(`moveSplice(e,0,'b','nope',1)`) === null && run(`moveSplice(e,0,'b','B',1)`) === null, 'invalid or empty moves ignored');
check(run(`var old = moveSplice(e,1,'b','B',2); old.name === 'B' && old.core === 1 && e.splices[1].bc === 2 && findConflicts(e.splices).messages.length === 1`), 'moving a line clears its error');
check(run(`var r = dr.rows.find(r => r.name === 'B' && r.core === 3); rowAt(dr.rows, r.edge-30, r.y) === r && rowAt(dr.rows, r.edge+5, r.y) === r && rowAt(dr.rows, r.edge-200, r.y) === null`), 'drop target');
run('loadSample()');
check(run(`applyMove(0,'b','C0001',5)`) && run('state.history.length') === 1 && /splice error/.test(sheet()) && get('notice').className === 'error', 'move to a used core is shown as an error');
run('undo()');
check(run('state.model.splices[0].bc') === 1 && !/splice error/.test(sheet()), 'undo restores the line');
run(`applyMove(95,'b','C0001',5); state.model.cables.C0001.size = 95; undo()`);
check(run('state.model.splices[95].bc === 96 && state.model.cables.C0001.size === 96'), 'undo works after the cable was made smaller');

/* ---- line colour ---- */
check(run('DEFAULTS.lineColour') === 'none' && run(`cleanPrefs({lineColour:'purple'}).lineColour`) === 'none', 'line colour defaults to none');
run(`var c = ingest([HEADERS,['A',1,'B',7],['A',6,'B',2]],0,H)`);
const stroke = mode => run(`[...draw(c,{lineColour:'${mode}'}).svg.matchAll(/class="splice" d="[^"]+" fill="none" stroke="(#\\w+)"/g)].map(x => x[1]).join()`);
check(stroke('none') === '#000,#000', 'no colour');
check(stroke('left') === '#00B0F0,#FFFFFF', 'left fibre colour');
check(stroke('right') === '#FF0000,#FF9966', 'right fibre colour');
check(run(`(draw(c,{lineColour:'left'}).svg.match(/class="casing"/g) || []).length`) === 1, 'white line outlined');
run(`var back = ingest([HEADERS,['A',1,'B',1],['A',2,'B',2],['B',3,'A',8]],0,H)`);
check(run(`[...draw(back,{lineColour:'left'}).svg.matchAll(/class="splice" d="[^"]+" fill="none" stroke="(#\\w+)"/g)][2][1]`) === '#000000', 'left means the left side even when columns are reversed');

/* ---- add and delete splices ---- */
run('loadSample()');
check(run(`applyAdd({name:'C0001',core:5,side:'B'},{name:'C3028',core:7,side:'A'})`), 'add a splice');
check(run(`const n = state.model.splices[96]; n.a === 'C3028' && n.ac === 7 && n.b === 'C0001' && n.bc === 5 && n.id === 96`), 'left core becomes the Cable A end');
check(/splice error/.test(sheet()) && run(`findConflicts(state.model.splices).messages[0]`).includes('added'), 'an added duplicate is an error');
check(run(`applyAdd({name:'C0001',core:5,side:'B'},{name:'C0001',core:5,side:'B'})`) === false && run(`addSplice(state.model,'C0001',999,'C3028',1)`) === null, 'invalid splices refused');
run('undo()');
check(run('state.model.splices.length') === 96 && !/splice error/.test(sheet()), 'undo removes the added splice');
check(run('applyDelete(0)') && run('state.model.splices.length') === 95 && (sheet().match(/class="splice"/g) || []).length === 95, 'delete a splice');
check(run('applyMove(95,"b","C0001",1)') && run('state.model.splices.find(s => s.id === 95).bc') === 1, 'ids stay valid after a delete');
run('undo(); undo()');
check(run(`state.model.splices.length === 96 && state.model.splices[0].id === 0 && state.model.splices[0].vals.c0 === 'Protection A' && state.model.splices[95].bc === 96`), 'undo restores the deleted splice in place');
check(sheet().includes('class="del" data-id="0"') && !run('exportSheets()[0].svg').includes('class="del"'), 'delete buttons on screen only');

/* ---- information columns ---- */
const heads = () => run(`state.model.columns.map(c => c.head + (c.shown ? '' : ' (hidden)')).join('|')`);
const menu = (id = '', all = false) => run(`columnMenu(${JSON.stringify(id)}, ${all}).map(e => e ? e[0] : '-').join(';')`);
const pick = (label, id = '') => run(`columnMenu(${JSON.stringify(id)}, true).find(e => e && e[0] === ${JSON.stringify(label)})[1]()`);
run('loadSample()');
check(heads() === 'Service ID' && sheet().includes('data-edit="colHead" data-name="c0"') && (sheet().match(/Protection A/g) || []).length >= 2, 'service column on both sides');
check(!/data-act|class="(act|del)[" ]/.test(sheet().replace(/class="del" data-id/g, '')), 'no column buttons on the drawing');
check(menu('c0') === 'Rename “Service ID”;Hide “Service ID”;Delete “Service ID”;-;Add information column', 'menu on a column');
check(menu() === 'Add information column', 'menu elsewhere');
check(menu('', true) === 'Add information column;-;Hide “Service ID”;-;Delete “Service ID”', 'menu from the Columns button');
check(run(`columnAt({dataset:{edit:'colHead',name:'c0'}}) === 'c0' && columnAt({dataset:{col:'c3'}}) === 'c3' && !columnAt({dataset:{edit:'cable',name:'C0001'}}) && !columnAt({})`), 'column under the pointer');
pick('Delete “Service ID”', 'c0');
check(heads() === '' && !sheet().includes('Protection A') && !sheet().includes('Service ID') && !sheet().includes('data-col=') && run(`state.model.splices.every(s => !('c0' in s.vals))`), 'last column deleted: none left');
check(run(`saveRows(state.model,{title:'t',...state.doc})[0].length`) === 4, 'deleted column is not saved');
check(run('exportSheets()[0].svg.includes("<svg")') && (sheet().match(/class="splice"/g) || []).length === 96, 'drawing without information columns');
run('undo()');
check(heads() === 'Service ID' && sheet().includes('Protection A'), 'undo restores the column and its text');
pick('Add information column');
check(heads() === 'New|Service ID', 'second column added');
check(run(`state.model.columns[0].head`) === 'New', 'new column is titled New and goes on the outer edge');
pick('Add information column');
check(run(`state.model.columns.map(c => c.head).join('|')`) === 'New 2|New|Service ID' && run(`new Set(state.model.columns.map(c => c.id)).size`) === 3, 'new headings and ids are unique');
check((sheet().match(/data-edit="colHead"/g) || []).length === 6, 'every column drawn on both sides');
const xs = id => [...sheet().matchAll(new RegExp(`<rect x="([\\d.]+)"[^>]*data-edit="colHead" data-name="${id}"`, 'g'))].map(m => +m[1]);
const [i0, i1, i2] = run('state.model.columns.map(c => c.id)').map(xs);
check(i0.length === 2 && i0[0] < i1[0] && i1[0] < i2[0] && i2[1] < i1[1] && i1[1] < i0[1], 'sides mirror each other');
run(`var s0 = state.model.splices[0], at = infoIndex(state.model.splices, state.model.columns[0].id)`);
run(`state.model.splices[0].vals[state.model.columns[0].id] = 'Tray <7> & "8"'; render()`);
check(sheet().includes('Tray &lt;7&gt; &amp;') && run(`infoIndex(state.model.splices, state.model.columns[0].id)(s0.b, s0.bc)`) === 'Tray <7> & "8"', 'text follows the core on either side');
const exp = run('exportSheets()[0].svg');
check(exp.includes('>New 2<') && exp.includes('>Information<') && exp.includes('Service ID') && !exp.includes('data-edit') && !exp.includes('data-col'), 'export has the columns and no screen markup');
pick('Hide “New”', run('state.model.columns[1].id'));
check(run(`!state.model.columns[1].shown`) && !sheet().includes('>New<') && menu().includes('Show “New”'), 'hide a column and offer it again');
pick('Show “New”');
check(sheet().includes('>New<'), 'show it again');
run('state.history = []'); run('deleteColumn(state.model.columns[1].id); deleteColumn(state.model.columns[0].id); undo(); undo()');
check(run(`state.model.columns.map(c => c.head).join('|')`) === 'New 2|New|Service ID' && sheet().includes('Tray &lt;7&gt;'), 'two deletes undone in order');
check(run('deleteColumn("nope")') === false, 'unknown column ignored');
get('main').clientWidth = 360; run('render()');
check(shownWidth() <= 336.5, 'several columns still fit a phone');
get('main').clientWidth = 900; run('render()');
check(shownWidth() <= 876.5, 'several columns fit a narrow screen');
get('main').clientWidth = 1400;
run(`openData('x.csv', [{name:'D', rows:[HEADERS,['P',1,'Q',1]]}])`);
check(heads() === '' && menu('', true) === 'Add information column' && !sheet().includes('data-col='), 'a file without extra columns has none');
pick('Add information column');
check(heads() === 'New' && (sheet().match(/>Information</g) || []).length === 2, 'first new column is titled New under the Information heading');
run(`openData('y.csv', [{name:'D', rows:[[...HEADERS,'Tray','Service ID','Notes','Circuit'],['P',1,'Q',1,'T1','S1','n','C1']]}])`);
check(heads() === 'Tray (hidden)|Service ID|Notes (hidden)|Circuit' && !sheet().includes('>T1<') && sheet().includes('>S1<') && sheet().includes('>C1<'), 'other spreadsheet columns are available, hidden');
run('removeSplice(state.model,0)');
run('loadSample()');

/* ---- the CSV save file ---- */
const snapshot = () => run(`JSON.stringify({s:state.model.splices.map(s => [s.a,s.ac,s.b,s.bc,state.model.columns.map(c => s.vals[c.id] || '')]), o:state.model.order,
  c:Object.keys(state.model.cables).sort().map(n => [n,state.model.cables[n].size,state.model.cables[n].perTube]),
  cols:state.model.columns.map(c => [c.head,c.shown]), k:state.model.skipped.map(k => [k.a,k.ac,k.b,k.bc,state.model.columns.map(c => k.vals[c.id] || '')]), d:state.doc, t:$('title').value})`);
const reopen = (name = 'renamed copy (1).csv') => run(`var csv = toCsv(saveRows(state.model, {title:$('title').value, ...state.doc}));
  openData(${JSON.stringify(name)}, [{name:'Data', rows:parseDelimited(csv)}])`);
const roundTrip = name => { const before = snapshot(); reopen(); const after = snapshot(); check(after === before, name + (after === before ? '' : `\n ${before}\n ${after}`)); };
run(`openData('A_B job.csv', [{name:'Data', rows:[
  [...HEADERS,'Circuit name','Tray','Service ID'], ['P','1-3','Q','1-3','x; y, "z"','T1','S'], ['P',4,'Q',4,'','T2',''], ['Q',5,'R',1,'s','T3',''], ['P','bad','Q',9,'','T4','S9']]}])`);
run(`$('title').value = 'AB: "new" title';
  Object.assign(state.model.cables.Q, {size:144, perTube:24}); state.model.order.B.reverse(); state.model.order.A.reverse();
  state.doc.pages = '48'; state.doc.block = {on:true, no:'D-1', rev:'02', date:'28/11/2026', by:'AB', approved:'CD', notes:'Line one, with; punctuation'};
  state.model.columns[1].shown = true; state.model.columns[2].head = 'Customer';
  addColumn(state.model, 'Empty one'); addColumn(state.model, 'On'); state.model.columns[0].shown = false;
  applyDelete(4); applyAdd({name:'P',core:8,side:'A'},{name:'Q',core:130,side:'B'}); applyMove(0,'b','R',2)`);
check(heads() === 'On (hidden)|Empty one|Circuit name (hidden)|Tray|Customer', 'columns before saving');
roundTrip('save and reopen keeps text, order, empty and hidden columns');
check(run('state.model.notes.length') === 1 && run('state.model.skipped[0].ac') === 'bad', 'rows that cannot be drawn are kept and reported');
roundTrip('second save is stable');
run('state.model.columns.map(c => c.id).forEach(deleteColumn)'); roundTrip('all columns deleted stays that way');
check(heads() === '', 'no columns after reopening');
run(`var col = addColumn(state.model,'Service ID'); addColumn(state.model,'Service ID'); state.model.splices[0].vals[col.id] = 'only here'`);
check(heads() === 'Service ID 2|Service ID', 'duplicate heading gets a number');
roundTrip('columns added after deleting are saved');
run(`openData('d.csv', [{name:'D', rows:[[...HEADERS,'Note','Note',''],['P',1,'Q',1,'first','second','third']]}])`);
run('state.model.columns.forEach(c => c.shown = true)'); roundTrip('repeated and blank headings survive saving');
run(`state.model.splices.map(s => s.id).forEach(id => applyDelete(id))`);
const empty = snapshot(); reopen();
check(snapshot() === empty && sheet().includes('>P<') && run('hasPlan()'), 'cables with no splices survive saving');
check(run(`groupSheets(state.model,'pair').length`) === 1, 'idle cables still drawn per pair');
/* the heading above the information columns */
run('loadSample()');
check((sheet().match(/data-edit="infoHead"/g) || []).length === 2 && (sheet().match(/>Information</g) || []).length === 2, 'Information heading on both sides');
run(`state.doc.infoHead = 'Circuits <A&B>'; render()`);
check((sheet().match(/>Circuits &lt;A&amp;B&gt;</g) || []).length === 2 && run('exportSheets()[0].svg').includes('Circuits &lt;A'), 'changed heading drawn and exported');
roundTrip('changed heading is saved');
run(`state.doc.infoHead = ''; render()`); roundTrip('empty heading stays empty');
check(run('state.doc.infoHead') === '' && !sheet().includes('>Information<') && sheet().includes('data-edit="infoHead"'), 'empty heading can still be clicked');
check(run(`readSaved([[SAVE+'title','t']]).infoHead`) === 'Information', 'older saved files get the heading');
run('state.model.columns.map(c => c.id).forEach(deleteColumn)');
check(!sheet().includes('data-edit="infoHead"'), 'no heading cell without columns');
check(run(`!('svcHead' in cleanPrefs({svcHead:'Old'}))`), 'old heading setting is ignored');
/* rearranging columns */
run('loadSample()');
check(!sheet().includes('movable'), 'a single column cannot be dragged');
run(`addColumn(state.model,'Two'); addColumn(state.model,'Three'); state.history = []; render()`);
const order = () => run(`state.model.columns.map(c => c.head).join('|')`);
check(order() === 'Three|Two|Service ID' && (sheet().match(/class="edit movable"/g) || []).length === 6, 'several columns can be dragged');
check(!/movable|drag to move/.test(run('exportSheets()[0].svg')), 'export has no drag markup');
run('var lay = state.layouts[0], mid = (side, i) => lay.cols[side][i].x + lay.cols[side][i].w/2, [c3, c2, c1] = state.model.columns.map(c => c.id)');
check(run(`lay.cols.A.map(c => c.id).join() === [c3,c2,c1].join() && lay.cols.B.map(c => c.id).join() === [c1,c2,c3].join()`), 'column positions known, right side mirrored');
const drop = (col, x) => run(`columnDrop(state.model, lay, ${col}, ${x}).index`);
check(drop('c3', "mid('A',0)+1") === null && drop('c3', "mid('A',1)-1") === null && drop('c3', "mid('B',2)-1") === null, 'dropping a column where it is does nothing');
check(drop('c3', "mid('A',1)+1") === 1 && drop('c3', "mid('A',2)+1") === 2 && drop('c1', "mid('A',0)-1") === 0 && drop('c1', '0') === 0, 'drop places on the left side');
check(drop('c3', "mid('B',1)-1") === 1 && drop('c3', "mid('B',0)-1") === 2 && drop('c1', "mid('B',2)+1") === 0 && drop('c1', 'lay.W') === 0, 'drop places on the mirrored side');
check(drop('c1', 'lay.W/2-1') === null && drop('c1', 'lay.W/2+1') === null && drop('c3', 'lay.W/2-1') === 2 && drop('c3', 'lay.W/2+1') === 2, 'both halves of the middle mean the inner edge');
check(run(`const mk = columnDrop(state.model, lay, c3, mid('A',1)+1).marks; mk.A === lay.cols.A[2].x && mk.B === lay.cols.B[1].x`), 'insertion marks mirror each other');
check(run('applyColumnMove(c3, 2)') && order() === 'Two|Service ID|Three' && run('state.history.length') === 1, 'column moved');
check(run('applyColumnMove(c3, 2)') === false && run('applyColumnMove("nope", 0)') === false && run('state.history.length') === 1, 'no move, no history');
roundTrip('new column order is saved');
run('loadSample(); addColumn(state.model,"Two"); addColumn(state.model,"Three"); state.history = []; render()');
run('applyColumnMove(state.model.columns[0].id, 2); applyColumnMove(state.model.columns[0].id, 1); undo()');
check(order() === 'Two|Service ID|Three', 'one undo');
run('undo()'); check(order() === 'Three|Two|Service ID', 'undo restores the first order');
/* hidden columns do not count as places */
run(`addColumn(state.model,'Four'); state.model.columns[1].shown = false; render(); lay = state.layouts[0]`);
check(order() === 'Four|Three|Two|Service ID', 'four columns');
run(`var ids = state.model.columns.map(c => c.id); applyColumnMove(ids[0], columnDrop(state.model, lay, ids[0], mid('A',1)+1).index)`);
check(run(`state.model.columns.filter(c => c.shown).map(c => c.head).join('|')`) === 'Two|Four|Service ID' && run('state.model.columns.length') === 4, 'move with a hidden column present');
/* files saved by version 5 */
const v5 = (head, on, extra = []) => run(`openData('old.csv', [{name:'D', rows:[
  ['Cable A Designation','Cable A Core No.','Cable B Designation','Cable B Core No.',${head ? `'${head}',` : ''}...${JSON.stringify(extra)}],
  ['P',1,'Q',1,${head ? `'kept',` : ''}...${JSON.stringify(extra.map(() => 'other'))}],
  ['#SP:title','Old'], ['#SP:service','${on}','${head || 'Service ID'}'], ['#SP:cable','P',12,12,'A',0], ['#SP:cable','Q',12,12,'B',0]]}])`);
v5('Customer', 'on', ['Tray']);
check(heads() === 'Customer|Tray (hidden)' && sheet().includes('>kept<') && get('title').value === 'Old', 'version 5 file: service column shown');
v5('Customer', 'off');
check(heads() === 'Customer (hidden)' && !sheet().includes('>kept<'), 'version 5 file: hidden service column keeps its text');
v5('', 'off', ['Service ID']);
check(heads() === 'Service ID' || heads() === 'Service ID (hidden)', 'version 5 file: other columns kept');
run('loadSample()');
check(run(`state.doc.pages === 'off' && !state.doc.block.on && state.saved === null`), 'a new spreadsheet starts with default plan settings');
check(run(`var r = saveRows(state.model,{title:'t',...state.doc}); r.forEach(x => { if(x[0] === 'C3028') x[0] = 'C1'; });
  var m2 = ingest(r, 0, guessMap(r[0]), 12, readSaved(r)); m2.order.A.join() === 'C1' && !m2.cables.C3028`), 'a cable renamed in the file leaves no ghost');
check(run(`parseDelimited('a,b\\n"x;;;;;;",2')[1].length`) === 2, 'delimiter ignores quoted text');
run(`openData('n.csv', [{name:'Data', rows:[HEADERS,['',1,'',1],['P',2,'Q',2]]}])`);
check(run('state.model.splices.length') === 1, 'row with no cable names is not drawn');
reopen(); check(run(`state.model.splices.length === 1 && state.model.skipped.length === 1`), 'and is still not drawn after saving');
run(`applyDelete(0)`); reopen(); check(run(`!state.model.notes.some(n => n.startsWith('No splices')) && hasPlan()`), 'empty saved plan opens quietly');

/* ---- title block ---- */
run(`loadSample(); state.doc.block = {...state.doc.block, on:true, no:'DRG-100', notes:'word '.repeat(200)}; render()`);
check(sheet().includes('data-edit="block"') && sheet().includes('DRG-100'), 'title block on the diagram');
const tb = run('exportSheets()');
check(tb.length === 1 && tb[0].svg.includes('DRG-100') && tb[0].svg.includes('>1 of 1<') && !tb[0].svg.includes('data-edit'), 'title block printed with page number');
check(run(`wrapText('word '.repeat(50),100,s => s.length*6).every(l => l.length*6 <= 100)`) && run(`wrapText('x'.repeat(60),100,s => s.length*6).join('')`) === 'x'.repeat(60), 'notes wrap');

/* ---- page breaks ---- */
run('loadSample(); applyMove(0,"b","C0001",60)');
check(run('exportSheets().length') === 1 && !sheet().includes('pagebreak'), 'page breaks are off by default');
run(`state.doc.pages = '48'; render()`);
check((sheet().match(/class="pagebreak"/g) || []).length === 1 && sheet().includes('>Page 2<') && /2 A3 page\(s\)/.test(get('counts').textContent), 'page break marked on screen');
const pages = run('exportSheets()');
check(pages.length === 2 && pages[0].W === pages[1].W && pages[0].H === pages[1].H, 'two pages of equal size');
check(pages[0].svg.includes('>to C0001 core 60 · p. 2<') && pages[1].svg.includes('>to C3028 core 1 · p. 1<'), 'lines to another page are labelled');
check(pages[1].svg.includes('C3028 (continued)') && pages[1].svg.includes('>49<') && !pages[0].svg.includes('>49<'), 'headings repeat on later pages');
check(pages[0].svg.includes('>Page 1 of 2<') && !pages.some(p => p.svg.includes('pagebreak') || p.svg.includes('data-edit')), 'page numbers, no screen marks');
check(Math.abs(pages[0].W / pages[0].H - 406 / 281) < 0.01, 'page matches paper shape');
check(run(`pageCapacity('auto','A4') === 48 && pageCapacity('auto','A3') === 96 && pageCapacity('off','A3') === 0`), 'automatic page size');
check(run(`const g = groupSheets(state.model,'all')[0]; pageParts(state.model,g,24,false).length`) === 4, 'page count');
check(run(`state.model.cables.C0001.perTube = 48; const q = pageParts(state.model,groupSheets(state.model,'all')[0],24,false); q.length === 4 && q.every(x => x.B.reduce((n,c) => n+c[1].reduce((m,t) => m+t.last-t.first+1,0),0) === 24)`), 'a tube larger than a page is split');
check(run(`drawSheet({...sheetOptions(groupSheets(state.model,'all')[0]), part:q[1], gap:900}).svg.includes('>WHITE<')`), 'split tube keeps its colours');
run(`var two = ingest([HEADERS,['A','1-96','B','1-96'],['C','1-96','D','1-96']],0,guessMap(HEADERS)); state.model = two; state.doc.pages = '48'; setPref('layout','pair')`);
const paired = run('exportSheets()');
check(paired.length === 4 && paired[3].svg.includes('>Page 4 of 4<'), 'pages numbered across sheets');
run(`setPref('layout','all'); loadSample()`);

/* ---- themes and settings ---- */
check(run('THEMES.length') >= 100 && run('new Set(THEMES.map(t => t.id)).size === THEMES.length'), '100 unique themes');
const weak = run(`THEMES.flatMap(t => ['light','dark'].flatMap(m => { const c = palette(t,m);
  return [[c.text,c.surface,4.5],[c.text,c.bg,4.5],[c.muted,c.surface,4.5],[c.accent,c.surface,4.5],[c.onAccent,c.accent,4.5],[c.text,c.selected,4.5],[c.onNav,c.nav,4.5]]
  .filter(([a,b,r]) => contrast(a,b) < r).map(([a,b]) => t.name+' '+m+' '+a+'/'+b); }))`);
check(weak.length === 0, 'theme contrast: ' + weak.slice(0, 8).join(', '));
check(run(`ACCENTS.every(([,c]) => { const p = palette(THEMES[0],'dark',c); return contrast(p.accent,p.surface) >= 4.5; })`), 'accent override contrast');
check(run(`cleanTheme({name:'x',mode:'light',colors:{bg:'red'}})`) === null, 'bad theme rejected');
check(run(`const p = cleanPrefs({view:'nope',perTube:999,accent:'javascript:1',themeId:'zz'}); p.view === 'width' && p.perTube === 48 && p.accent === null && p.themeId === 'office-blue'`), 'bad settings ignored');
run(`pickTheme('midnight')`); check(run('prefs.mode') === 'dark', 'picking a dark theme shows it dark');
run(`setPref('mode','light')`); check(run('prefs.themeId') === 'midnight', 'mode change keeps the theme');
run(`setPref('themeId','office-blue')`);
run('openSettings()'); check(get('themeGrid').innerHTML.includes('Office Blue') && get('settings').open, 'settings open');
run(`pickTheme('classic-dark')`); check(run('prefs.mode') === 'dark' && store['splicePlan.prefs.v1'].includes('classic-dark'), 'theme applied and saved');
run(`saveDraft(true)`); check(run('prefs.custom.length') === 1, 'custom theme saved');

console.log(failures ? `${failures} of ${count} FAILED` : `ALL PASSED (${count} checks)`);
process.exit(failures ? 1 : 0);
