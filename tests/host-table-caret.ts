import * as vscode from 'vscode';
import * as assert from 'node:assert/strict';

export async function testTableCaret(api: any, root: vscode.Uri, waitFor: (f: () => boolean | Promise<boolean>, name: string) => Promise<void>) {
  const uri=vscode.Uri.joinPath(root,'table-caret.md');
  const markdown='| A | B |\n| --- | --- |\n| input | value |\n| Next | other |';
  const html='<table><tr><td>HTML input</td><td>value</td></tr><tr><td>Next</td><td>other</td></tr></table>';
  const source='Paragraph before.\n\n'+markdown+'\n\n'+html+'\n\nEndNeedle';
  await vscode.workspace.fs.writeFile(uri,Buffer.from(source));
  const doc=await vscode.workspace.openTextDocument(uri);
  await vscode.commands.executeCommand('vscode.openWith',uri,'paraflow.editor');
  await waitFor(()=>api.editorStatus().some((s:any)=>s.uri===uri.toString()&&s.mounted),'caret mounted');
  const action=async(args?:any)=>JSON.parse(await api.testDocument(uri.toString(),args));
  const check=(result:any,label:string)=>{
    console.log('TABLE CARET '+JSON.stringify({label,selection:result.selection,focus:result.focus,cursors:result.cursors,nativeCaret:result.nativeCaret}));
    assert.ok(/table-cell-(input|content)/.test(result.focus),label+': table boundary focuses an editable cell');
    assert.ok(result.cursors.every((r:any)=>r.height>0&&r.height<40),label+': CM caret has text height');
    assert.ok(result.nativeCaret?.height>0&&result.nativeCaret.height<40,label+': cell caret has text height');
    assert.equal(doc.getText(),source,'focus never changes source');
  };
  for(const table of [markdown,html]) {
    for(const position of [source.indexOf(table),source.indexOf(table)+table.length]) {
      const result=await action({position});
      check(result,'position '+position);
      const caret=result.selection.head;
      await action({input:'测'});
      assert.equal(doc.getText(),source.slice(0,caret)+'测'+source.slice(caret),'input edits the selected cell, not table delimiters');
      await vscode.commands.executeCommand('paraflow.undo');
      await waitFor(()=>doc.getText()===source,'table edge input undo');
      await vscode.commands.executeCommand('paraflow.source');
      await action({position});
      await vscode.commands.executeCommand('paraflow.live');
      check(await action(),'Source to LP '+position);
    }
  }
  // The conversion and the next keystroke are separate native undo stops.
  for (const convertTable of ['top','middle','bottom','convert','force']) {
    const fromHtml = convertTable === 'force';
    const position = (fromHtml ? source.lastIndexOf('value') : source.indexOf('value')) + 1;
    const converted = await action({position, convertTable, tableIndex:Number(fromHtml)});
    const changed = doc.getText();
    if (fromHtml) assert.ok(changed.includes('| HTML&#32;input | value |'),changed);
    else if (convertTable === 'convert') assert.ok(changed.includes('<td>input</td><td>value</td>'),changed);
    else assert.ok(changed.includes('vertical-align: '+convertTable),changed);
    assert.match(converted.focus,/table-cell-(input|content)/,convertTable);
    await action({input:'测'});
    assert.ok(doc.getText().includes('v测alue'),convertTable+' keeps the cell offset');
    await vscode.commands.executeCommand('paraflow.undo');
    await waitFor(()=>doc.getText()===changed,'single undo removes text only');
    await vscode.commands.executeCommand('paraflow.undo');
    await waitFor(()=>doc.getText()===source,'one undo restores the entire original table');
  }
  for(const tableEdge of [0,1]) {
    const result=await action({position:0,tableEdge});
    check(result,'left margin '+tableEdge);
    await action({input:'边'});
    assert.equal(doc.getText(),source.slice(0,result.selection.head)+'边'+source.slice(result.selection.head));
    await vscode.commands.executeCommand('paraflow.undo');
    await waitFor(()=>doc.getText()===source,'margin input undo');
    const dragged=await action({position:0,tableEdge,tableDrag:true});
    console.log('TABLE DRAG '+JSON.stringify({tableEdge,selection:dragged.selection,text:dragged.selectionText,focus:dragged.focus}));
    assert.equal(dragged.selection.anchor,source.indexOf(tableEdge?html:markdown),'margin drag anchors at the visible table edge');
    assert.ok(dragged.selection.head>source.indexOf('EndNeedle'),'margin drag extends into following paragraph');
    assert.ok(dragged.selectionText.includes(tableEdge?'HTML input':'A'),'native selection paints the starting table');
    for (const tableDrag of ['row','column']) {
      const label=(tableEdge?'HTML':'Markdown')+' '+tableDrag;
      const {trackPreview}=await action({position:0,tableEdge,tableDrag});
      assert.ok(trackPreview?.every((n:number)=>Math.abs(n)<1.5),label+' preview and marker '+JSON.stringify(trackPreview));
      const moved=doc.getText().split('\n\n')[tableEdge+1];
      assert.match(moved,tableDrag==='row' ? /Next[\s\S]*input/ : /value.*input/,label+' drop '+moved);
      await vscode.commands.executeCommand('paraflow.undo');
      await waitFor(()=>doc.getText()===source,label+' undo');
    }
  }
  for(const key of ['ArrowDown','ArrowRight']) {
    await action({position:source.indexOf('\n')});
    check(await action({key}),'enter table '+key);
  }
  for(const key of ['Home','End']) {
    await action({position:source.indexOf(markdown)});
    check(await action({key}),'cell '+key);
  }
  const range=await action({position:0,selectionEnd:source.length});
  assert.deepEqual(range.selection,{anchor:0,head:source.length},'cross-table selection stays in root');
  assert.ok(range.focus.startsWith('cm-content'),'range keeps root focus');
  assert.equal(doc.getText(),source);
  assert.deepEqual(api.editorStatus().find((s:any)=>s.uri===uri.toString()).errors,[]);
  const failures:string[]=[];
  const verify=(label:string,ok:boolean,value:unknown)=>{
    console.log('RANGE',label,JSON.stringify(value));
    if (!ok) failures.push(label);
  };
  const after=source.indexOf('EndNeedle');
  const step=await action({position:source.length,key:'ArrowUp',shift:true});
  verify('Shift stops before HTML',step.selection.head===after,step.selection);
  const next=await action({key:'ArrowUp',shift:true});
  verify('Shift includes HTML only',next.selection.head===source.indexOf(html),next.selection);
  const back=await action({key:'ArrowDown',shift:true});
  verify('Shift returns',back.selection.head===after,back.selection);
  const edge=await action({position:source.length,selectionEnd:source.indexOf(markdown)+markdown.length});
  verify('range edge caret',edge.selection.anchor===source.length && edge.cursors.every((r:any)=>r.height<40),edge.cursors);
  const cross=await action({drag:'grid'});
  verify('HTML drag',cross.gridCells===2,cross.gridCells);
  const returned=await action({drag:'return'});
  verify('return restores partial text',returned.gridCells===0 && !!returned.selectionText && 'HTML input'.includes(returned.selectionText) && returned.selectionText.length<10,returned.selectionText);
  const tail=await action({position:0,drag:'tail'});
  verify('tail to paragraph',tail.selection.anchor===source.length && tail.selection.head>=after && tail.selection.head<source.length,tail.selection);
  const cap=await action({position:source.length,selectionEnd:source.indexOf('\n')});
  const first=cap.rows.find((row:any)=>row.text==='Paragraph before.');
  verify('no paragraph end cap',first && !cap.paint.some((y:number)=>y>=first.top-1 && y<first.top+first.height-1),{first,paint:cap.paint});
  assert.equal(doc.getText(),source);
  assert.deepEqual(failures,[]);
  await doc.save();
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  console.log('TABLE CARET PASS');
}
