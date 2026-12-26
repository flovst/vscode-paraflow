import * as vscode from 'vscode';
import * as assert from 'node:assert/strict';
export async function testModes(api: any, root: vscode.Uri, waitFor: (f: () => boolean | Promise<boolean>, name: string) => Promise<void>) {
 const uri=vscode.Uri.joinPath(root,'mode-matrix.md'); const source='# 模式 Hello\n\n- [ ] task\n\n| A | B |\n| --- | --- |\n| 中文 | text |\n';
 await vscode.workspace.fs.writeFile(uri,Buffer.from(source));
 const doc=await vscode.workspace.openTextDocument(uri);
 await vscode.commands.executeCommand('vscode.openWith',uri,'paraflow.editor');
 await waitFor(()=>api.modeStatus().mode==='LivePreview' && api.modeStatus().uri===uri.toString(),'LP active for modes');
 await waitFor(()=>api.editorStatus().some((s: any)=>s.uri===uri.toString() && s.mounted),'mode fixture mounted');
 const initialTab=vscode.window.tabGroups.activeTabGroup.activeTab; const initialPanel=api.editorStatus().find((s:any)=>s.uri===uri.toString());
 await api.testDocument(uri.toString(),{position:source.indexOf('中文')+1});
 await waitFor(()=>api.modeStatus().formatFocus===false,'table editing leaves heading bindings inactive');
 await api.testDocument(uri.toString(),{position:3});
 await waitFor(()=>api.modeStatus().formatFocus===true,'body enables formatting keys');
 const beforeBlur=api.modeStatus();
 await vscode.commands.executeCommand('workbench.action.focusStatusBar');
 await waitFor(()=>api.modeStatus().formatFocus===false,'native status bar takes focus');
 const blurred=api.modeStatus();
 assert.strictEqual(blurred.modeHover,beforeBlur.modeHover,'mode link survives focus transfer before mouseup');
 assert.strictEqual(blurred.statisticsHover,beforeBlur.statisticsHover,'statistics link survives focus transfer before mouseup');
 await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
 await waitFor(()=>api.modeStatus().formatFocus===true,'editor regains formatting shortcuts');
 const initialStats=api.modeStatus().statistics; const initialVersion=doc.version;
 for (const [command, mode] of [['toggleReading','ReadingView'],['toggleReading','LivePreview'],['toggleSource','SourceMode'],['toggleReading','ReadingView'],['toggleSource','SourceMode'],['toggleSource','LivePreview']]) {
   const start=performance.now();
   await vscode.commands.executeCommand('paraflow.'+command);
   await waitFor(()=>api.modeStatus().mode===mode, `${command} reaches ${mode}`);
   console.log('MODE TIMING '+command+' -> '+mode+': '+Math.round(performance.now()-start)+'ms');
   await waitFor(()=>api.modeStatus().formatFocus===(mode!=='ReadingView'),'format key scope in '+mode);
   const hover = api.modeStatus().modeHover;
   assert.deepEqual(hover.isTrusted.enabledCommands.sort(),['paraflow.live','paraflow.reading','paraflow.source']);
   assert.equal(hover.value.match(/\]\(command:paraflow\./g)?.length,2,'native status hover offers both other modes');
   assert.equal(doc.getText(),source); assert.equal(doc.version,initialVersion); assert.equal(doc.isDirty,false);
   assert.equal(api.modeStatus().statistics,initialStats,'full statistics stable across modes');
   assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab,initialTab,'mode switch keeps the custom-editor tab');
   assert.ok(api.editorStatus().includes(initialPanel),'mode switch retains the Webview instance');
 }
 await vscode.commands.executeCommand('paraflow.source');
 assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputCustom,'SourceMode remains internal');
 await api.testEdit(uri.toString(),'SOURCE_EDIT');
 await waitFor(()=>doc.getText().endsWith('SOURCE_EDIT'),'internal source writes TextDocument');
 await vscode.commands.executeCommand('paraflow.undo');
 await waitFor(()=>doc.getText()===source,'internal source uses native undo');
 await vscode.commands.executeCommand('paraflow.redo');
 await waitFor(()=>doc.getText().endsWith('SOURCE_EDIT'),'internal source uses native redo');
 await vscode.commands.executeCommand('paraflow.undo');await waitFor(()=>doc.getText()===source,'source restored');
 await vscode.commands.executeCommand('paraflow.live');
 const config = vscode.workspace.getConfiguration('paraflow');
 await config.update('statistics.metric','words',vscode.ConfigurationTarget.Workspace);
 await waitFor(()=>api.modeStatus().uri===uri.toString() && api.modeStatus().statistics.includes(' Words'),'statistics bar reflects workspace metric before opening');
 async function statusMenu() { return JSON.parse(await api.testDocument(uri.toString(), { statusMenu: { action: 'inspect' } })); }
 async function pick(id: string, expectedCount: number) {
   const initial = await statusMenu();
   assert.equal(initial.open, true);
   assert.equal(initial.items.length, expectedCount);
   assert.ok(initial.right >= 0 && initial.right <= 10 && initial.bottom >= 0 && initial.bottom <= 10,JSON.stringify(initial));
   let index = initial.items.findIndex((item: any) => item.active);
   const end = initial.items.findIndex((item: any) => item.id === id);
   assert.ok(index >= 0); assert.ok(end >= 0, id);
   while (index !== end) {
     const step = index < end ? 1 : -1;
     index += step;
     await api.testDocument(uri.toString(), { statusMenu: { action: step > 0 ? 'down' : 'up' } });
     await waitFor(async () => (await statusMenu()).items[index].active, 'move to ' + id);
   }
   assert.equal((await statusMenu()).open, true, 'status menu remains open during navigation');
   const after = JSON.parse(await api.testDocument(uri.toString(), { statusMenu: { action: 'click', item: id } }));
   assert.equal(after.open, false, 'status menu closes after selection');
   console.log('STATUS PICK', id);
 }
 await vscode.commands.executeCommand('paraflow.chooseStatistic');
 assert.equal((await statusMenu()).items.find((item: any) => item.active).id, 'words');
 const readingTime = (await statusMenu()).items.find((item: any) => item.id === 'minutes');
 assert.equal(readingTime.detail, '1');
 assert.equal(readingTime.label, 'Minute');
 const cancelled = JSON.parse(await api.testDocument(uri.toString(), { statusMenu: { action: 'escape' } }));
 assert.equal(cancelled.open, false, 'Escape closes the status menu');
 await waitFor(async () => !(await statusMenu()).open, 'cancel leaves status unchanged');
 assert.equal(vscode.workspace.getConfiguration('paraflow').get('statistics.metric'), 'words');
 const hover = api.modeStatus().statisticsHover;
 assert.deepEqual(hover.isTrusted.enabledCommands,['paraflow.setStatistic']);
 const target=hover.value.match(/\(command:paraflow\.setStatistic\?([^)]*)\)/);
 const args=JSON.parse(decodeURIComponent(target[1]));
 await vscode.commands.executeCommand('paraflow.setStatistic',...args);
 const currentMetric = () => vscode.workspace.getConfiguration('paraflow').get('statistics.metric');
 await waitFor(()=>currentMetric()===args[0],'native hover action updates the current workspace');
 await vscode.commands.executeCommand('paraflow.setStatistic','unknown');
 assert.equal(currentMetric(),args[0]);
 const metrics = ['characters','lines','words','characters'];
 if (process.env.PARAFLOW_MENU_STRESS) metrics.push(...Array(10).fill(['words','lines','characters']).flat());
 for (const metric of metrics) {
   await vscode.commands.executeCommand('paraflow.chooseStatistic');
   await pick(metric, 5);
   await waitFor(()=>vscode.workspace.getConfiguration('paraflow').get('statistics.metric')===metric,'popup updates existing workspace statistic setting');
   await waitFor(()=>api.modeStatus().statistics.toLowerCase().endsWith(' '+metric),'popup updates displayed statistic');
 }
 await config.update('statistics.metric','auto',vscode.ConfigurationTarget.Workspace);
 await vscode.commands.executeCommand('paraflow.chooseMode');
 await pick('SourceMode', 3);
 await waitFor(()=>api.modeStatus().mode==='SourceMode','popup uses shared mode command');
 const layout=JSON.parse(await api.testSourceLayout(uri.toString()));
 assert.equal(layout.border,'0px'); assert.ok(Math.abs(layout.gap-8)<1,'gutter stays eight pixels before source');
 assert.equal(layout.bridge,'8px');
 assert.ok(layout.gutterBackgrounds.length>0 && layout.gutterBackgrounds.every((color:string)=>color===layout.background),'all gutters and source use one active-line color');
 const start=source.indexOf('- [ ]');
 const caret=JSON.parse(await api.testDocument(uri.toString(),{position:start}));
 assert.ok(caret.cursors.some((c:any)=>c.height>0),'source line start has a visible caret');
 const across=JSON.parse(await api.testDocument(uri.toString(),{position:2,selectionEnd:source.indexOf('task')+2}));
 assert.ok(across.selectedLine.covered,'selection reaches the active task');
 assert.equal(across.selectedLine.fill,'rgba(0, 0, 0, 0)','active line does not cover the source selection');
 const themeVersion=doc.version;
 const narrow = JSON.parse(await api.testSourceLayout(uri.toString(), 0, 262));
 assert.equal(narrow.width, 262);
 for (const theme of ['github','night','github']) {
   await vscode.workspace.getConfiguration('paraflow',uri).update('theme',theme,vscode.ConfigurationTarget.Workspace);
   for (const position of [0,source.indexOf('task')]) {
     let lastGeometry: any;
     await waitFor(async()=>{
       const measured=lastGeometry=JSON.parse(await api.testSourceLayout(uri.toString(),position));
       return measured.theme===theme && measured.gutterRects.length > 0 && measured.gutterRects.every((rect:any)=>Math.abs(rect.top-measured.activeRect.top)<1 && Math.abs(rect.height-measured.activeRect.height)<1);
     }, 'source gutter follows '+theme+' heading/body geometry').catch(error=>{console.log('SOURCE GEOMETRY FAILURE',position,JSON.stringify(lastGeometry));throw error;});
     console.log('SOURCE WIDTH',theme,position,lastGeometry.width,lastGeometry.activeRect.height,lastGeometry.gutterRects[0]?.height);
   }
   assert.equal(doc.getText(),source); assert.equal(doc.version,themeVersion,'theme changes do not edit the document');
 }
 await api.testSourceLayout(uri.toString(), 0, 0);
 await vscode.workspace.getConfiguration('paraflow',uri).update('theme','vscode',vscode.ConfigurationTarget.Workspace);
 await vscode.commands.executeCommand('paraflow.live');
 for (const [display, expected] of [['text', 'LivePreview'], ['icon', '$(edit)'], ['iconAndText', '$(edit) LivePreview']]) {
   await config.update('mode.display', display, vscode.ConfigurationTarget.Workspace);
   await waitFor(()=>api.modeStatus().modeText===expected, 'mode display setting '+display);
 }
 await config.update('statistics.metric','lines',vscode.ConfigurationTarget.Workspace);
 await waitFor(()=>api.modeStatus().statistics===`${source.split('\n').length} Lines`,'source-line metric');
 await config.update('statistics.metric','words',vscode.ConfigurationTarget.Workspace);
 await waitFor(()=>api.modeStatus().statistics.endsWith(' Words'),'explicit words for mixed-language text');
 const totalWords=api.modeStatus().statistics;
 await api.testDocument(uri.toString(),{position:0,selectionEnd:1});
 await waitFor(()=>api.modeStatus().statistics==='0 / '+totalWords,'non-empty punctuation selection shows zero words');
 // The command can resolve while VS Code is still moving focus into the bar.
 // Wait for the resized Webview before returning focus and opening the menu.
 async function toggleBar() {
   const before = (await statusMenu()).width;
   await vscode.commands.executeCommand('workbench.action.toggleAuxiliaryBar');
   await waitFor(async () => (await statusMenu()).width !== before, 'auxiliary bar resized the editor');
   await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
   await waitFor(async () => (await statusMenu()).focused && api.modeStatus().formatFocus, 'editor focused after resizing');
 }
 await toggleBar();
 try {
   await vscode.commands.executeCommand('paraflow.chooseStatistic');
   const selectedMenu = await statusMenu();
   const selectedItem = selectedMenu.items.find((item: any) => item.active);
   assert.equal(selectedItem.label, 'Words');
   assert.equal(selectedItem.detail, '0 / ' + totalWords.split(' ')[0]);
   const cancelledWithBar = JSON.parse(await api.testDocument(uri.toString(), { statusMenu: { action: 'escape' } }));
   assert.equal(cancelledWithBar.open, false, 'Escape closes statistics with auxiliary bar toggled');
   const selected = JSON.parse(await api.testDocument(uri.toString(), { settings: true })).selection;
   assert.deepEqual(selected, { anchor: 0, head: 1 });
 } finally {
   await toggleBar();
 }
 await api.testDocument(uri.toString(),{position:0});
 await waitFor(()=>api.modeStatus().statistics===totalWords,'clearing selection restores total');
 await config.update('statistics.enabled',false,vscode.ConfigurationTarget.Workspace);
 await waitFor(()=>!api.modeStatus().statisticsEnabled,'independent statistics switch');
 assert.equal(api.modeStatus().modeEnabled,true);
 await config.update('mode.enabled',false,vscode.ConfigurationTarget.Workspace);
 await waitFor(()=>!api.modeStatus().modeEnabled,'independent mode switch');
 for (const key of ['mode.display','mode.enabled','statistics.metric','statistics.enabled']) await config.update(key,undefined,vscode.ConfigurationTarget.Workspace);
 await waitFor(()=>api.modeStatus().statistics===initialStats,'default metric restored');
 // An input owner may complete asynchronously; mode switching must wait without saving.
 await api.testEdit(uri.toString(),'\n模式末尾输入',0,250);
 await vscode.commands.executeCommand('paraflow.reading');
 await waitFor(()=>api.modeStatus().mode==='ReadingView','reading after delayed input');
 assert.ok(doc.getText().endsWith('模式末尾输入')); assert.equal(doc.isDirty,true);
 assert.equal(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString(),source,'mode switch does not save');
 await vscode.commands.executeCommand('paraflow.live');await waitFor(()=>api.modeStatus().mode==='LivePreview','return to edit delayed input');
 const reset=new vscode.WorkspaceEdit();reset.replace(uri,new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),source);await vscode.workspace.applyEdit(reset);await doc.save();
 await vscode.commands.executeCommand('paraflow.reading'); await waitFor(()=>api.modeStatus().mode==='ReadingView','Reading read-only');
 await assert.rejects(()=>api.testEdit(uri.toString(),'MUST NOT WRITE'),/rejected/i); assert.equal(doc.getText(),source);
 const moves = process.env.PARAFLOW_MENU_STRESS ? ['Next','Previous','Next','Previous','Next'] : ['Next'];
 for (const direction of moves) {
   await vscode.commands.executeCommand('paraflow.source');
   await waitFor(()=>api.modeStatus().mode==='SourceMode','tracked source');
   const originalColumn = vscode.window.tabGroups.activeTabGroup.viewColumn;
   await vscode.commands.executeCommand('workbench.action.moveEditorTo' + direction + 'Group');
   await waitFor(() => {
     const active = api.modeStatus();
     return vscode.window.tabGroups.activeTabGroup.viewColumn !== originalColumn &&
       active.uri === uri.toString() && active.mode === 'SourceMode';
   }, 'source is active in the destination group');
   // Tab events precede the Webview's focus and layout in its new group.
   await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
   const moved = JSON.parse(await api.testSourceLayout(uri.toString()));
   assert.ok(moved.width > 0 && moved.activeRect.height > 0, 'moved source is visible');
   await vscode.commands.executeCommand('paraflow.chooseMode');
   await pick('LivePreview', 3);
   await waitFor(()=>api.modeStatus().mode==='LivePreview','mode picker targets the moved panel');
 }
 await vscode.commands.executeCommand('paraflow.sourceBeside');
 await waitFor(()=>vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputText,'beside source opened');
 assert.equal(api.modeStatus().mode,undefined,'beside source is ordinary, not a mode transition');
 await vscode.commands.executeCommand('paraflow.toggleReading'); assert.equal(api.modeStatus().mode,undefined,'ordinary source cannot trigger ParaFlow mode switch');
 await vscode.commands.executeCommand('vscode.openWith',uri,'paraflow.editor');await waitFor(()=>api.modeStatus().mode==='LivePreview','LP after ordinary source');
 await vscode.commands.executeCommand('paraflow.source');await waitFor(()=>api.modeStatus().mode==='SourceMode','source before close');
 const closing=vscode.window.tabGroups.activeTabGroup.activeTab!;await vscode.window.tabGroups.close(closing);
 await vscode.commands.executeCommand('vscode.openWith',uri,'default');
 await waitFor(()=>vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputText,'source reopened normally');
 assert.equal(api.modeStatus().mode,undefined,'close removes tracked source origin');
 await vscode.commands.executeCommand('vscode.openWith',uri,'paraflow.editor');
 await vscode.commands.executeCommand('paraflow.source');
 const originColumn=vscode.window.tabGroups.activeTabGroup.viewColumn;
 await vscode.window.showTextDocument(doc,{viewColumn:vscode.ViewColumn.Beside,preview:false});
 // 1.100 can replace the Tab objects when the new group opens.
 const origin=vscode.window.tabGroups.all.find(g=>g.viewColumn===originColumn)?.tabs.find(t=>
   t.input instanceof vscode.TabInputCustom && t.input.viewType==='paraflow.editor' && t.input.uri.toString()===uri.toString());
 assert.ok(origin, 'the original ParaFlow tab remains beside the native source');
 await vscode.window.tabGroups.close(origin);
 assert.equal(api.modeStatus().mode,undefined,'opening an ordinary copy then closing origin never transfers eligibility');
 const other=vscode.Uri.joinPath(root,'mode-other.md');await vscode.workspace.fs.writeFile(other,Buffer.from('Only three words'));
 // Pin the comparison fixture to a known group after opening and closing splits.
 await vscode.commands.executeCommand('vscode.openWith',other,'paraflow.editor',{viewColumn:vscode.ViewColumn.One,preview:false});
 await waitFor(()=>api.modeStatus().uri===other.toString() && api.modeStatus().statistics==='3 Words','new file statistics and automatic English metric');
 await waitFor(()=>api.editorStatus().some((s:any)=>s.uri===other.toString() && s.mounted),'comparison fixture mounted');
 await api.testCompare(other.toString());
 const diff=()=>vscode.window.tabGroups.all.flatMap(g=>g.tabs).find(t=>t.input instanceof vscode.TabInputTextDiff && t.input.original.toString()===other.toString());
 await waitFor(()=>!!diff(),'native conflict comparison opens');
 const input=diff()!.input as vscode.TabInputTextDiff;
 assert.equal(Buffer.from(await vscode.workspace.fs.readFile(input.modified)).toString(),'Only three words','compared draft exists intact on disk');
 assert.ok(input.modified.path.includes('/recovered-drafts/'));
 await waitFor(()=>vscode.window.visibleTextEditors.some(e=>e.document.uri.toString()===input.modified.toString()),'native diff editor is ready before closing');
 await vscode.window.tabGroups.close(diff()!);
 await vscode.commands.executeCommand('vscode.openWith',uri,'default');
 await waitFor(()=>!api.modeStatus().mode,'ordinary source remains untracked after other file');
 const longUri=vscode.Uri.joinPath(root,'mode-long.md');
 const longSource=Array.from({length:1000},(_,i)=>`## Section ${i}\n\nParagraph 中文 ${i}, **format** and text.\n\n`).join('')+'LongModeEndNeedle';
 await vscode.workspace.fs.writeFile(longUri,Buffer.from(longSource));
 await vscode.commands.executeCommand('vscode.openWith',longUri,'paraflow.editor');
 await waitFor(()=>api.editorStatus().some((s:any)=>s.uri===longUri.toString() && s.mounted),'long mode fixture mounted');
 const longDoc=await vscode.workspace.openTextDocument(longUri);
 const longTab=vscode.window.tabGroups.activeTabGroup.activeTab;
 const longVersion=longDoc.version;
 for(const mode of ['source','live','reading','source','reading','live']) {
   const started=performance.now();await vscode.commands.executeCommand('paraflow.'+mode);
   console.log('LONG MODE TIMING '+mode+': '+Math.round(performance.now()-started)+'ms (4001 lines)');
   assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab,longTab);
   assert.equal(longDoc.version,longVersion);assert.equal(longDoc.getText(),longSource);
 }
 console.log('MODES HOST PASS: six transitions, immutable switch, consistent statistics, read-only, source move/beside/close isolation.');
}
