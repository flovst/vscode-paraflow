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
  for (const [before, after, key] of [
    ['## Heading\n+ |\n+ next','## Heading\n\n|\n\n+ next','Enter'],
    ['> Quote\n- |\n- next','> Quote\n\n|\n\n- next','Backspace'],
    ['+ before\n+ |\n  + child','+ before\n\n|\n\n+ child','Tab'],
  ]) {
    const original=before.replace('|',''), exited=after.replace('|','');
    await replace(original);
    const result=await action({position:before.indexOf('|'),key,shift:key==='Tab'});
    assert.equal(result.text,exited,key+' exit');
    assert.equal(result.selection.head,after.indexOf('|'));
    await vscode.commands.executeCommand('paraflow.undo');
    await waitFor(()=>doc.getText()===original,key+' exit undo');
    assert.equal((await action()).selection.head,before.indexOf('|'),key+' undo caret');
    await vscode.commands.executeCommand('paraflow.redo');
    await waitFor(()=>doc.getText()===exited,key+' exit redo');
    const restored=await action();
    console.log('LIST REDO',key,JSON.stringify(restored.selection));
    assert.equal(restored.selection.head,after.indexOf('|'),key+' redo caret');
    await action({input:'文'});
    assert.equal(doc.getText(),after.replace('|','文'),key+' redo input');
  }
  await replace(source);
  const widthBefore=(await action()).tables[1].cells[0];
  await replace(source.replace('HTML input','A much longer HTML input with more text'));
  assert.ok((await action()).tables[1].cells[0]>widthBefore+10,'column widths update when content changes');
  await replace(source);
  for(const body of ['EndNeedle','# Heading','- item','```js\ncode\n```','$$\nx^2\n$$','<table><tr><td>A</td></tr></table>']) {
    for(const count of [0,1,2,3,4]) {
      const original=body+'\n'.repeat(count);await replace(original);
      if(count<2) {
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
}
