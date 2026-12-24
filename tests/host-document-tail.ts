import * as vscode from 'vscode';
import * as assert from 'node:assert/strict';

export async function testDocumentTail(api: any, root: vscode.Uri, waitFor: (f: () => boolean | Promise<boolean>, name: string) => Promise<void>) {
  const uri=vscode.Uri.joinPath(root,'eof-and-width.md');
  const source='| A | B |\n| --- | --- |\n| longer input | v |\n\n<table><tr><td>HTML input</td><td>value</td></tr></table>\n\nEndNeedle';
  await vscode.workspace.fs.writeFile(uri,Buffer.from(source));
  const doc=await vscode.workspace.openTextDocument(uri);
  await vscode.commands.executeCommand('vscode.openWith',uri,'paraflow.editor');
  await waitFor(()=>api.editorStatus().some((s:any)=>s.uri===uri.toString()&&s.mounted),'EOF mounted');
  const action=async(args?:any)=>JSON.parse(await api.testDocument(uri.toString(),args));
  const replace=async(text:string)=>{const edit=new vscode.WorkspaceEdit();edit.replace(uri,new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),text);assert.ok(await vscode.workspace.applyEdit(edit));await waitFor(async()=>(await action()).text===text,'EOF host snapshot');};
  for(const mode of ['live','reading']) {
    await vscode.commands.executeCommand('paraflow.'+mode);
    const layout=await action(); console.log('TABLE WIDTHS '+mode+' '+JSON.stringify(layout.tables));
    assert.equal(layout.tables.length,2);
    for(const table of layout.tables) {
      assert.ok(table.cells[0]>table.cells[1]+8,'content controls actual column widths');
      assert.ok(Math.abs(table.cells.reduce((sum:number,w:number)=>sum+w,0)-table.width)<3,'columns fit table');
    }
  }
  await vscode.commands.executeCommand('paraflow.live');
  await replace('- First\n- Second\n  - Nested level 2\n    - Nested level 3');
  for (const [key, shift, depth] of [['Enter', false, 2], ['Tab', true, 1], ['Tab', false, 2]] as const) {
    const state = await action({markers:true, position:doc.getText().length, key, shift});
    console.log('LIST MARKERS', key, shift, JSON.stringify(state.markers));
    assert.deepEqual(state.markers.map((m: {depth:number}) => m.depth), [0,0,1,2,depth]);
    for (const {width,height} of state.markers) {
      assert.ok(width > 2 && Math.abs(width-height) < 0.04, 'equal marker dimensions');
      assert.ok(Math.abs(width-Math.round(width)) < 0.04, 'bullet diameter is a whole number of device pixels');
    }
  }
  const quote = (text: string) => text.replace(/^/gm, '> ');
  const callout = (text: string) => '> [!note] Lists\n' + quote(text);
  const nestedFence = '- parent\n\n  ~~~\n  code\n  ~~~\n\n';
  const fenceExit = '~~~\ncode\n~~~\n\n|\n\n- beta';
  for (const [before, after, key, roundTrip] of [
    ['## Heading\n+ |\n+ next','## Heading\n\n|\n\n+ next','Enter',true],
    ['> Quote\n- |\n- next','> Quote\n\n|\n\n- next','Backspace'],
    ['+ before\n+ |\n  + child','+ before\n\n|\n\n+ child','Tab'],
    ['~~~\ncode\n~~~\n- |\n- beta',fenceExit,'Backspace'],
    [quote('~~~\ncode\n~~~\n- |\n- beta'),quote('~~~\ncode\n~~~\n|\n\n- beta'),'Backspace'],
    [callout(nestedFence+'  - |\n  - beta'),callout(nestedFence+'  |\n  \n  - beta'),'Backspace',true],
    ['8. |\n9. beta\n10. more','|\n\n8. beta\n9. more','Enter'],
    ['1. [ ] |\n2. [x] beta','|\n\n1. [x] beta','Backspace'],
    ['8. [ ] |\n9. [x] beta\n10. [ ] more\n    - child','|\n\n8. [x] beta\n9. [ ] more\n   - child','Backspace',true],
  ] as const) {
    const original=before.replace('|',''), exited=after.replace('|','');
    const label = key+' '+JSON.stringify(before);
    await replace(original);
    const result=await action({position:before.indexOf('|'),key,shift:key==='Tab'});
    assert.equal(result.text,exited,label+' exit');
    assert.equal(result.selection.head,after.indexOf('|'),label+' caret');
    if (roundTrip) {
      await vscode.commands.executeCommand('paraflow.source');
      await vscode.commands.executeCommand('paraflow.live');
      assert.equal((await action()).selection.head,after.indexOf('|'),label+' caret after source roundtrip');
      assert.equal(doc.getText(),exited,label+' text after source roundtrip');
    }
    await vscode.commands.executeCommand('paraflow.undo');
    await waitFor(()=>doc.getText()===original,label+' exit undo');
    assert.equal((await action()).selection.head,before.indexOf('|'),label+' undo caret');
    await vscode.commands.executeCommand('paraflow.redo');
    await waitFor(()=>doc.getText()===exited,label+' exit redo');
    const restored=await action();
    assert.equal(restored.selection.head,after.indexOf('|'),label+' redo caret');
    await action({input:'文'});
    assert.equal(doc.getText(),after.replace('|','文'),label+' redo input');
    console.log('LIST REDO PASS',label);
  }
  // Keep handwritten blank lines when a second Backspace removes the exit row.
  for (const [wrap, above, below] of [
    [(s:string) => s,1,0], [quote,0,1], [callout,1,1],
  ] as const) {
    const start=wrap('- a'+'\n'.repeat(above+1)+'- |'+'\n'.repeat(below+1)+'- [ ] b');
    await replace(start.replace('|',''));
    const empty=await action({position:start.indexOf('|'),key:'Backspace'});
    const inserted=await action({input:'X'});
    const at=empty.selection.head;
    assert.equal(inserted.text,empty.text.slice(0,at)+'X'+empty.text.slice(at),start+' first input');
    assert.equal((await action({key:'Backspace'})).text,empty.text,start+' remove X');
    await action({key:'Backspace'});
    assert.equal(doc.getText(),wrap('- a'+'\n'.repeat(above+below+1)+'- [ ] b'),start+' authored gaps');
  }
  for (const task of ['[ ] ', '[x] ']) {
    const parent='8. eight\n9. nine\n10. root\n    1. '+task+'parent\n';
    const initial=parent+'    2. '+task+'target\n11. following';
    const nested=parent+'       1. '+task+'target\n11. following';
    await replace(initial);
    const indented=await action({position:initial.indexOf('target'), key:'Tab'});
    assert.equal(indented.text,nested);
    assert.equal(indented.selection.head,nested.indexOf('target'));
    const outdented=await action({key:'Tab',shift:true});
    assert.equal(doc.getText(),initial);
    assert.equal(outdented.selection.head,initial.indexOf('target'));
  }
  // The list starts just beyond CodeMirror's initial parse window.
  const heading='## '+'x'.repeat(2994);
  await replace(heading+'\n\n\n\n+ \n+ after');
  const boundary=await action({position:heading.length+6,key:'Backspace'});
  assert.equal(doc.getText(),heading+'\n\n\n\n\n\n+ after');
  assert.equal(boundary.selection.head,heading.length+4);
  console.log('LIST HOST PASS: authored gaps, deep task indentation and 3000-character boundary.');
  await replace(source);
  const widthBefore=(await action()).tables[1].cells[0];
  await replace(source.replace('HTML input','A much longer HTML input with more text'));
  assert.ok((await action()).tables[1].cells[0]>widthBefore+10,'column widths update when content changes');
  await replace(source);
  // Exercise real layout and scrolling in the same host, without another large fixture.
  const sample='## 标题\n\n> 正文\n>\n> - 第一项\n> - 第二项';
  const prose='**粗体** 和 [链接](file.md) 以及 *强调*、[[笔记]]\n\n'.repeat(64);
  // The last table grows when its wrapped rows first enter the viewport.
  const long=sample+'\n\n'+prose+'| A | B |\n|---|---|\n'+('| 行 | '+'观察正文换行。'.repeat(24)+' |\n').repeat(16)+'\nEndNeedle\n';
  await replace(long);
  await action({position:0});
  const v=doc.version;
  const endVisible=(end:any)=>{
    const input=end.rows.find((row:any)=>row.cls==='paraflow-document-tail-input');
    return end.focus?.includes('document-tail-input') && input &&
      input.top>=end.viewport.top-1 && input.top+input.height<=end.viewport.bottom+1;
  };
  for (const sourceWidth of [420,220,0]) {
    const end=await action({key:'End',ctrl:true});
    assert.ok(endVisible(end),'Ctrl+End reveals the virtual input');
    // CM measures resize asynchronously. Observe that result without repeating the key or scroll.
    await action({sourceWidth});
    await waitFor(async()=>endVisible(await action()),'tail visible after reflow at '+(sourceWidth || 'host width'));
    const {scroll}=await action({scrollFraction:0});
    assert.ok(scroll.strong>0,'scroll back to styled text without moving the caret');
  }
  assert.equal(doc.version,v);
  await replace(sample);
  await action({position:sample.indexOf('\n')});
  for(const label of ['正文','第一项','第二项']) {
    const step=await action({key:'ArrowDown'});
    assert.ok(step.selection.head<=sample.indexOf(label)+label.length && step.selection.head>=sample.indexOf(label),'skip gaps, keep '+label);
  }
  await action({position:sample.length,key:'Tab'});
  await action({key:'Tab'});
  const tabs=(await action({scrollFraction:0})).scroll.tabs;
  assert.equal(doc.getText(),sample+'\t\t');
  assert.ok(tabs.length===2 && tabs[0]>0 && Math.abs(tabs[0]-tabs[1])<1);
  for(const body of ['EndNeedle','# Heading','- item','```js\ncode\n```','$$\nx^2\n$$','<table><tr><td>A</td></tr></table>']) {
    for(const count of [0,1,2,3,4]) {
      const original=body+'\n'.repeat(count);await replace(original);
      if(count<2) {
        if (body === 'EndNeedle') {
          const version = doc.version;
          const down = await action({position: 0, key:'ArrowDown'});
          assert.ok(down.focus.includes('document-tail-input'), 'direct Down enters virtual tail');
          assert.equal(doc.version, version, 'navigation does not send an edit');
          assert.equal(doc.getText(), original);
        }
        const entered=await action({tail:true});assert.ok(entered.focus.includes('document-tail-input'));assert.equal(doc.getText(),original);
        await action({key:'ArrowDown'});assert.equal(doc.getText(),original,'navigation leaves EOF bytes intact');
        const inserted=await action({input:'尾行'});await waitFor(()=>doc.getText()===body+'\n\n尾行\n\n','tail materialized');
        const virtualRow=entered.rows.find((r:any)=>r.cls==='paraflow-document-tail-input');
        const materializedRow=inserted.rows.find((r:any)=>r.text==='尾行');
        assert.ok(virtualRow && materializedRow && Math.abs(virtualRow.top-materializedRow.top)<1, 'first input stays at the virtual row position: '+body+' LF='+count+' '+JSON.stringify({before:entered.rows,after:inserted.rows}));
        await vscode.commands.executeCommand('paraflow.undo');await waitFor(()=>doc.getText()===original,'tail one-step native undo');
        await vscode.commands.executeCommand('paraflow.redo');await waitFor(()=>doc.getText()===body+'\n\n尾行\n\n','tail native redo');
      } else {assert.equal((await action()).tail,0,'existing paragraph reused');}
      const before=doc.getText();
      await vscode.commands.executeCommand('paraflow.source');await vscode.commands.executeCommand('paraflow.live');
      assert.equal(doc.getText(),before,'mode roundtrip preserves EOF');
      console.log('EOF HOST '+JSON.stringify(body)+' LF='+count+' passed');
    }
  }
  for(const theme of ['github','night']) {
    await vscode.workspace.getConfiguration('paraflow',uri).update('theme',theme,vscode.ConfigurationTarget.Workspace);
    const formula='$$\nx+y\n$$\n\n## Heading\n\n$$\ny\n$$';
    await replace(formula);
    const math=await action({position:3});
    assert.ok(math.mathColors.length && math.mathColors.every(([color,fill,body]:string[])=>color===fill && color===body),theme+' display math source');
    assert.equal((await action({position:formula.indexOf('Heading')})).formulas,2);
    const list='+ first\n  + nested\n\n+level 1\n\nthe end';
    await replace(list);
    const previous=await action({position:list.indexOf('level')});
    const current=await action({input:' '});
    assert.equal(current.text,list.replace('+level','+ level'));
    for (const text of ['nested','level 1','the end']) {
      const top=(layout:any)=>layout.rows.find((row:any)=>row.text.endsWith(text)).top;
      assert.ok(Math.abs(top(previous)-top(current))<1,theme+' Space moves '+text+' '+top(previous)+' -> '+top(current));
    }
    console.log('LIST SPACE PASS',theme);
    for(const shift of [false,true]){
      const nested='+ root\n  + alpha\n\n  + beta';
      await replace(nested);
      const start=nested.indexOf('alpha')+1, beta=nested.indexOf('beta');
      const down=await action({position:start,key:'ArrowDown',shift});
      const up=await action({key:'ArrowUp',shift});
      console.log('LIST ARROWS',theme,shift,JSON.stringify([down.selection,up.selection]));
      assert.ok(down.selection.head>=beta && down.selection.head<=nested.length);
      assert.equal(down.selection.anchor,shift?start:down.selection.head);
      assert.deepEqual(up.selection,{anchor:start,head:start});
      assert.equal(up.text,nested);
    }
    await replace('Theme end\n');
    const entered=await action({tail:true}),inserted=await action({input:'主题'});
    const before=entered.rows.find((r:any)=>r.cls==='paraflow-document-tail-input'),after=inserted.rows.find((r:any)=>r.text==='主题');
    assert.ok(Math.abs(before.top-after.top)<1,theme+' tail uses paragraph spacing');
  }
  await vscode.workspace.getConfiguration('paraflow',uri).update('theme','vscode',vscode.ConfigurationTarget.Workspace);
  for(const count of [0,1]) {
    const original='EndNeedle'+'\n'.repeat(count);await replace(original);
    await action({tail:true,key:'Enter'});assert.equal(doc.getText(),'EndNeedle\n\n\n\n');
    await vscode.commands.executeCommand('paraflow.undo');await waitFor(()=>doc.getText()===original,'empty tail Enter undo');
  }
  for(const last of ['Plain end','[Terminal link](file.md)']) for(const count of [0,1]) {
    const original='EndNeedle\n\n'+last+'\n'.repeat(count);
    await replace(original);
    const dragged=await action({position:0,drag:'tail'});
    assert.equal(dragged.selection.anchor,original.length);
    assert.ok(dragged.selection.head<9,'drag from tail reaches first paragraph');
    const shifted=await action({tail:true,key:'ArrowUp',shift:true});
    assert.deepEqual(shifted.selection,{anchor:original.length,head:11},'Shift+Up extends to final paragraph');
    assert.equal(doc.getText(),original);
  }
  const merged='<table><tr><td rowspan="2">alpha</td><td>beta</td></tr><tr><td>gamma</td></tr></table>';
  await replace(merged+'\n\nEndNeedle');
  assert.equal((await action({position:0,drag:'span'})).gridCells,3,'merged cell expands rectangular range');
  assert.equal(doc.getText(),merged+'\n\nEndNeedle');
  for (const count of [0,1,2,3,4]) {
    const original='EndNeedle\n\n[Terminal link](file.md)'+'\n'.repeat(count);
    await replace(original);
    if (count < 2) {
      await action({tail:true});
      for (let i=1; i<=3; i++) {
        const step=await action({key:'ArrowLeft',shift:true});
        assert.deepEqual(step.selection,{anchor:original.length,head:original.length-i});
      }
      assert.match((await action({key:'ArrowRight'})).focus,/document-tail-input/);
    }
    const range = count < 2 ? await action({position:3,tail:true,shiftClick:true}) : await action({position:3,selectionEnd:original.length});
    assert.deepEqual(range.selection,{anchor:3,head:original.length},'forward EOF range');
    assert.equal(doc.getText(),original);
    const replaced=await action({input:'X'});
    console.log('EOF REPLACE',count,JSON.stringify([range.focus,range.selectionText,replaced.text,doc.getText()]));
    await waitFor(()=>doc.getText()==='EndX','replace selection through EOF');
    await vscode.commands.executeCommand('paraflow.undo');
    await waitFor(()=>doc.getText()===original,'one undo restores exact link and LF count');
  }
  console.log('RANGE HOST PASS: rowspan, Shift+click, replace and undo 0..4 LF');
  // Regression for paragraph metadata during native history rebasing.
  for (const count of [0,1,2,3,4]) {
    await replace('EndNeedle'+'\n'.repeat(count));
    await action({position:doc.getText().length,input:'1'});await action({key:'Enter'});
    await vscode.commands.executeCommand('paraflow.source');
    await action({position:doc.getText().length,key:'Backspace'});
    await vscode.commands.executeCommand('paraflow.undo');
    await vscode.commands.executeCommand('paraflow.live');
    await action({position:doc.getText().length,input:'test'});await action({key:'Enter'});
    const expected=doc.getText();await vscode.commands.executeCommand('paraflow.source');
    assert.equal(doc.getText(),expected);await vscode.commands.executeCommand('paraflow.live');
  }
  console.log('EOF HOST PASS: actual column geometry, EOF navigation/input/native undo/redo and Source deletion/rebase.');

  // After a real close/reopen the gap must work without the original edit metadata.
  const fence='~~~\ncode\n~~~\n- \n- beta';
  const saved=fenceExit.replace('|','');
  await replace(fence);
  await action({position:fence.indexOf('- ')+2,key:'Backspace'});
  assert.equal(doc.getText(),saved);
  assert.ok(await doc.save());
  assert.equal(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'),saved);
  const tab=vscode.window.tabGroups.activeTabGroup.activeTab;
  assert.ok(tab?.input instanceof vscode.TabInputCustom && tab.input.uri.toString()===uri.toString());
  assert.ok(await vscode.window.tabGroups.close(tab));
  const panel=()=>api.editorStatus().find((s:any)=>s.uri===uri.toString());
  await waitFor(()=>!panel(),'fence fixture disposed');
  await vscode.commands.executeCommand('vscode.openWith',uri,'paraflow.editor');
  await waitFor(()=>panel()?.mounted,'fence fixture reopened');
  const codeEnd=saved.indexOf('code')+4;
  const right=await action({position:codeEnd,key:'ArrowRight'});
  assert.equal(right.selection.head,fenceExit.indexOf('|'),'reopened fence to empty paragraph');
  const left=await action({key:'ArrowLeft'});
  assert.equal(left.selection.head,codeEnd,'reopened paragraph to fence');
  assert.equal(left.text,saved);
  assert.equal((await vscode.workspace.openTextDocument(uri)).isDirty,false);
  assert.deepEqual(panel().errors,[]);
  console.log('LIST REOPEN PASS: saved fence exit, closed Webview and navigated the restored paragraph.');
}
