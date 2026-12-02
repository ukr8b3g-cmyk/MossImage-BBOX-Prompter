import {normalizeFocus} from '../web/camera_options.mjs';
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createCanvasHistory, nextOverlappingBox, resizeBoxWithAspect, snapBoxToGuides, moveBoxSelection, arrangeBoxes } from "../web/canvas_editing.mjs";
import { HELP, helpText, setHelpLocaleReader, widgetHelpKey } from "../web/help.mjs";
import { containImage, connectedReference } from "../web/canvas_reference.mjs";

const arrangeBounds={minX:0,minY:0,maxX:1000,maxY:1000};
const arrangeSample=[{id:'a',slot:'red',x1:100,y1:80,x2:180,y2:120,text:'keep'},
  {id:'b',slot:'blue',x1:340,y1:300,x2:500,y2:400},
  {id:'c',slot:'yellow',x1:700,y1:600,x2:820,y2:800}];
test("All six alignment modes use selection bounds and preserve sizes, order and metadata",()=>{
  const saved=structuredClone(arrangeSample);
  for(const [mode,start,end,target,factor] of [['left','x1','x2',100,0],['center','x1','x2',460,.5],
    ['right','x1','x2',820,1],['top','y1','y2',80,0],['middle','y1','y2',440,.5],['bottom','y1','y2',800,1]]) {
    const result=arrangeBoxes(arrangeSample,mode,arrangeBounds);
    result.forEach((b,i)=>{
      assert.equal(b[start]+(b[end]-b[start])*factor,target,mode);
      assert.equal(b.x2-b.x1,saved[i].x2-saved[i].x1);assert.equal(b.y2-b.y1,saved[i].y2-saved[i].y1);
      assert.equal(b.id,saved[i].id);assert.equal(b.slot,saved[i].slot);assert.equal(b.text,saved[i].text);
    });
  }
  assert.deepEqual(arrangeSample,saved);
});
test("Equal-gap distribution sorts spatially, fixes endpoints and keeps saved array order",()=>{
  const source=[arrangeSample[2],arrangeSample[0],arrangeSample[1]];
  for(const [mode,start,end] of [['horizontal','x1','x2'],['vertical','y1','y2']]) {
    const result=arrangeBoxes(source,mode,arrangeBounds);
    assert.deepEqual(result.map(b=>b.id),['c','a','b']);
    assert.deepEqual(result[0],source[0]);assert.deepEqual(result[1],source[1]);
    assert.equal(result[2][start]-result[1][end],result[0][start]-result[2][end]);
  }
});
test("Arrangement rejects locked, undersized selections and boundary overflow; overlap stays valid",()=>{
  for(const mode of ['left','center','right','top','middle','bottom','horizontal','vertical']) {
    assert.equal(arrangeBoxes([{...arrangeSample[0],locked:true},...arrangeSample.slice(1)],mode,arrangeBounds),null);
    assert.equal(arrangeBoxes(arrangeSample.slice(0,1),mode,arrangeBounds),null);
  }
  assert.equal(arrangeBoxes(arrangeSample.slice(0,2),'horizontal',arrangeBounds),null);
  assert.equal(arrangeBoxes(arrangeSample,'unknown',arrangeBounds),null);
  assert.equal(arrangeBoxes(arrangeSample,'left',{...arrangeBounds,maxY:700}),null);
  const overlap=[{x1:10,x2:110,y1:20,y2:30},{x1:30,x2:130,y1:20,y2:30},{x1:50,x2:150,y1:20,y2:30}];
  assert.deepEqual(arrangeBoxes(overlap,'horizontal',arrangeBounds),overlap);
});
test("Reversed fractional edges align without distortion; no-op edits preserve Redo",()=>{
  const source=[{...arrangeSample[0],x1:180.5,x2:100.25},arrangeSample[1]];
  const result=arrangeBoxes(source,'right',arrangeBounds);
  assert.equal(Math.max(result[0].x1,result[0].x2),500);
  assert.equal(result[0].x1-result[0].x2,80.25);
  const history=createCanvasHistory(),before={...canvasSnapshot(40),boxes:source},after={...before,boxes:result};
  assert(history.record(before,after));assert.deepEqual(history.undo(after),before);
  const unchanged={...after,boxes:arrangeBoxes(result,'right',arrangeBounds)};
  assert.equal(history.record(after,unchanged),false);assert(history.canRedo);
  const fractional=arrangeSample.map((b,i)=>({...b,x1:b.x1+(i+1)/7,x2:b.x2+(i+1)/7}));
  for(const action of ['center','horizontal']) {
    const once=arrangeBoxes(fractional,action,arrangeBounds);
    assert.deepEqual(arrangeBoxes(once,action,arrangeBounds),once);
  }
});

test("Locked state is an undoable edit, but missing/false locks are equivalent", () => {
  const history=createCanvasHistory(), start=canvasSnapshot(40);
  const unlocked=structuredClone(start);unlocked.boxes[0].locked=false;
  assert.equal(history.record(start,unlocked),false);
  const locked=structuredClone(start);locked.boxes[0].locked=true;
  assert.equal(history.record(start,locked),true);
  assert.deepEqual(history.undo(locked),start);
  assert.deepEqual(history.redo(start),locked);
});

test("Reference fits without cropping or stretching and reads only Load Image IMAGE", () => {
  assert.deepEqual(containImage(600,900,1200,800),[0,250,600,400]);
  assert.deepEqual(containImage(600,900,300,900),[150,0,300,900]);
  const source={type:'LoadImage',widgets:[{name:'image',value:'folder/a b.webp [input]'}]};
  const node={inputs:[{name:'reference_image',link:1}],graph:{links:new Map([[1,{origin_id:2,origin_slot:0}]]),getNodeById:()=>source}};
  assert.deepEqual(connectedReference(node).image,{filename:'a b.webp',subfolder:'folder',type:'input'});
  source.type='OtherImage';assert.equal(connectedReference(node).image,undefined);
  node.inputs[0].link=null;assert.equal(connectedReference(node),null);
});

test("All help entries have Japanese and English text; unsupported locales fall back to English", () => {
  for (const [key, pair] of Object.entries(HELP)) {
    assert.equal(pair.length, 2, key);
    assert.match(helpText(key, "ja-JP"), /[ぁ-んァ-ヶ一-龠]/, key);
    assert.equal(helpText(key, "fr"), pair[0], key);
    assert.equal(helpText(key, "en"), pair[0], key);
  }
  assert.match(helpText("auto_position_hint", "en"), /Does not move boxes/);
  assert.match(helpText("preview_empty", "ja"), /framing_data/);
});

test("Native MOSS tooltips follow Comfy.Locale without changing values, hooks or unrelated nodes", async () => {
  let extension, locale = "ja", calls = 0;
  const app = {ui:{settings:{getSettingValue:key=>{assert.equal(key,"Comfy.Locale");return locale;}}},
    registerExtension:value=>{extension=value;}};
  const source = await readFile(new URL("../web/moss_help.js", import.meta.url), "utf8");
  new Function("app", "helpText", "setHelpLocaleReader", "widgetHelpKey", source.replace(/^import .*;\r?\n/gm,""))
    (app,helpText,setHelpLocaleReader,widgetHelpKey);
  class Node { onNodeCreated() {calls++;return 42;} }
  const def = {name:"MOSSFromKrea2",input:{required:{auto_position_hint:["BOOLEAN",{default:false}],prompt_ui_data:["KREA2_ELEMENT_PROMPT_DATA"]}},output_name:["prompt","width","height","moss_json"]};
  extension.beforeRegisterNodeDef(Node,def);
  const node = new Node();
  node.widgets = [{name:"auto_position_hint",value:false}, {name:"text_style",value:"keep 日本語"}];
  const values=node.widgets.map(w=>w.value);
  assert.equal(node.onNodeCreated(),42);assert.equal(calls,1);
  assert.match(node.widgets[0].tooltip,/自動配置/);
  assert.match(def.input.required.prompt_ui_data[1].tooltip,/接続/);
  locale="en";
  assert.match(node.widgets[0].tooltip,/Does not move boxes/);
  assert.match(def.input.required.auto_position_hint[1].tooltip,/Does not move boxes/);
  assert.deepEqual(node.widgets.map(w=>w.value),values);
  class Other {}
  extension.beforeRegisterNodeDef(Other,{name:"Krea2ElementFramingV1Canvas"});
  assert.equal(Other.prototype.onNodeCreated,undefined);
  setHelpLocaleReader(()=>"en");
});

const canvasSnapshot = x => ({ width: 896, height: 1184, boxes: [{ id: "a", slot: "red", x1: x, y1: 40, x2: x + 100, y2: 240 }] });

test("Selection translation clamps the group without changing sizes, spacing, metadata or order", () => {
  const boxes = [{id:"a",slot:"red",x1:20,y1:30,x2:120,y2:180,text:"A"},
    {id:"b",slot:"blue",x1:200,y1:250,x2:350,y2:320,text:"B"}];
  const before = structuredClone(boxes), bounds = {minX:10,minY:10,maxX:590,maxY:890};
  for (const [dx,dy,expectedX,expectedY] of [[500,800,240,570],[-200,-300,-10,-20],[17.5,29.25,17.5,29.25]]) {
    const moved = moveBoxSelection(boxes,dx,dy,bounds);
    assert.deepEqual(moved,boxes.map(b=>({...b,x1:b.x1+expectedX,x2:b.x2+expectedX,y1:b.y1+expectedY,y2:b.y2+expectedY})));
  }
  assert.deepEqual(boxes,before);
  assert.deepEqual(moveBoxSelection([],5,6,bounds),[]);
});

test("Selection snapping uses the combined envelope and leaves keyboard-sized movement exact without snap", () => {
  const boxes = [{id:"a",x1:100,y1:100,x2:200,y2:200},{id:"b",x1:300,y1:300,x2:400,y2:400}];
  const bounds={minX:10,minY:10,maxX:590,maxY:890};
  const moved=moveBoxSelection(boxes,48,198,bounds,{width:600,height:900,toleranceX:6,toleranceY:6});
  assert.equal(moved[0].x1,150);assert.equal(moved[1].x2,450);
  assert.equal(moved[0].y1,300);assert.equal(moved[1].y2,600);
  assert.equal(moveBoxSelection(boxes,1,0,bounds)[0].x1,101);
});

test("Group history preserves selection snapshots but selection-only changes preserve Redo", () => {
  const history=createCanvasHistory();
  const start={...canvasSnapshot(40),selectedId:"a",selectedIds:["a"]};
  const end={...canvasSnapshot(60),selectedId:"a",selectedIds:["a"]};
  history.record(start,end);const restored=history.undo(end);
  assert.deepEqual(restored.selectedIds,["a"]);
  const cleared={...restored,selectedId:null,selectedIds:[]};
  assert.equal(history.record(restored,cleared),false);assert(history.canRedo);
  assert.deepEqual(history.redo(cleared),end);
  start.selectedIds.length=0;assert.deepEqual(restored.selectedIds,["a"]);
});

const guideOptions = {
  width: 600, height: 900,
  bounds: { minX: 10, minY: 10, maxX: 590, maxY: 890 },
  toleranceX: 6, toleranceY: 6,
};

test("Guide movement chooses the nearest box edge or center on each axis and preserves size", () => {
  for (const [box, expected] of [
    [{ x1: 196, y1: 446, x2: 276, y2: 526 }, [200, 450, 280, 530]],
    [{ x1: 257, y1: 560, x2: 337, y2: 640 }, [260, 560, 340, 640]],
    [{ x1: 114, y1: 214, x2: 194, y2: 294 }, [120, 220, 200, 300]],
  ]) {
    const snapped = snapBoxToGuides(box, guideOptions);
    assert.deepEqual([snapped.x1, snapped.y1, snapped.x2, snapped.y2], expected);
    assert.equal(snapped.x2 - snapped.x1, box.x2 - box.x1);
    assert.equal(snapped.y2 - snapped.y1, box.y2 - box.y1);
  }
});

test("Thirds retain fractional canvas coordinates with separate X and Y tolerances", () => {
  const x = 896 / 3, y = 1184 * 2 / 3;
  const box = { x1: x - 2.25, y1: y + 3, x2: x + 97.75, y2: y + 63 };
  const snapped = snapBoxToGuides(box, {
    width: 896, height: 1184,
    bounds: { minX: 28, minY: 28, maxX: 868, maxY: 1156 },
    toleranceX: 2.5, toleranceY: 2.5,
  });
  assert(Math.abs(snapped.x1 - x) < 1e-9);
  assert(Math.abs(snapped.x2 - (x + 100)) < 1e-9);
  assert.equal(snapped.y1, box.y1);
  assert.equal(snapped.y2, box.y2);
});

test("Each resize corner snaps only its two moving edges", () => {
  const box = { x1: 198, y1: 448, x2: 402, y2: 602 };
  for (const [handle, expected] of [
    ["nw", [200, 450, 402, 602]],
    ["ne", [198, 450, 400, 602]],
    ["sw", [200, 448, 402, 600]],
    ["se", [198, 448, 400, 600]],
  ]) {
    const snapped = snapBoxToGuides(box, { ...guideOptions, handle });
    assert.deepEqual([snapped.x1, snapped.y1, snapped.x2, snapped.y2], expected);
  }
});

test("Guide snapping rejects distant or out-of-bounds movement and zero-size resize", () => {
  const distant = { x1: 60, y1: 80, x2: 100, y2: 100 };
  assert.deepEqual(snapBoxToGuides(distant, guideOptions), distant);
  const bounded = { x1: 195, y1: 380, x2: 590, y2: 570 };
  assert.deepEqual(snapBoxToGuides(bounded, { ...guideOptions, toleranceX: 10 }), bounded);
  const narrow = { x1: 200, y1: 480, x2: 203, y2: 600 };
  assert.deepEqual(snapBoxToGuides(narrow, { ...guideOptions, handle: "ne" }), narrow);
});

test("Guide snapping copies coordinates without changing input or metadata", () => {
  const box = { id: "red-1", slot: "red", label: "Character", extra: { text: "keep" },
    x1: 196, y1: 446, x2: 276, y2: 526 };
  const original = structuredClone(box);
  const snapped = snapBoxToGuides(box, guideOptions);
  assert.notEqual(snapped, box);
  assert.deepEqual(box, original);
  assert.deepEqual({ ...snapped, x1: box.x1, y1: box.y1, x2: box.x2, y2: box.y2 }, original);
});

test("Aspect resize fixes the opposite corner for all four handles", () => {
  const box = {id:"portrait",slot:"red",x1:200,y1:300,x2:300,y2:500};
  const bounds = {minX:10,minY:10,maxX:990,maxY:990};
  for (const [handle, point, expected] of [
    ["nw",{x:150,y:200},[150,200,300,500]],
    ["ne",{x:350,y:200},[200,200,350,500]],
    ["sw",{x:150,y:600},[150,300,300,600]],
    ["se",{x:350,y:600},[200,300,350,600]],
  ]) {
    const out = resizeBoxWithAspect(box, point, handle, bounds);
    assert.deepEqual([out.x1,out.y1,out.x2,out.y2], expected, handle);
    assert.equal((out.x2-out.x1)/(out.y2-out.y1),.5,handle);
    assert.equal(out.id,box.id); assert.equal(out.slot,box.slot);
  }
});

test("Aspect bounds use a common scale instead of distorting the ratio", () => {
  const box={x1:200,y1:300,x2:300,y2:500};
  const bounds={minX:28,minY:28,maxX:868,maxY:1156};
  for (const [handle, point, anchor] of [
    ["nw",{x:-1000,y:-1000},[300,500]],
    ["ne",{x:2000,y:-1000},[200,500]],
    ["sw",{x:-1000,y:2000},[300,300]],
    ["se",{x:2000,y:2000},[200,300]],
  ]) {
    const out=resizeBoxWithAspect(box,point,handle,bounds);
    assert(Math.abs((out.x2-out.x1)/(out.y2-out.y1)-.5)<1e-12,handle);
    assert(out.x1>=bounds.minX && out.x2<=bounds.maxX,handle);
    assert(out.y1>=bounds.minY && out.y2<=bounds.maxY,handle);
    assert.equal(handle.includes("w")?out.x2:out.x1,anchor[0]);
    assert.equal(handle.includes("n")?out.y2:out.y1,anchor[1]);
    assert([out.x1===bounds.minX,out.x2===bounds.maxX,out.y1===bounds.minY,out.y2===bounds.maxY].some(Boolean),handle);
  }
});

test("Aspect resize normalizes reversed coordinates without mutating saved metadata", () => {
  const bounds={minX:0,minY:0,maxX:1000,maxY:1000};
  const box={id:"reversed",slot:"blue",x1:300,y1:500,x2:200,y2:300,other:{keep:"yes"}};
  const before=structuredClone(box);
  const out=resizeBoxWithAspect(box,{x:400,y:700},"se",bounds);
  assert.deepEqual([out.x1,out.y1,out.x2,out.y2],[200,300,400,700]);
  assert.deepEqual(box,before);
  assert.notEqual(out,box);
  assert.deepEqual(out.other,box.other);
});

test("Aspect resize keeps a positive ratio when the pointer crosses its anchor and safely ignores zero extent", () => {
  const bounds={minX:0,minY:0,maxX:1000,maxY:1000};
  const box={x1:200,y1:300,x2:300,y2:500};
  const out=resizeBoxWithAspect(box,{x:0,y:0},"se",bounds);
  assert.equal(out.x1,200);assert.equal(out.y1,300);
  assert(out.x2>out.x1 && out.y2>out.y1);
  assert.equal((out.x2-out.x1)/(out.y2-out.y1),.5);
  for (const bad of [{...box,x2:200},{...box,y2:300}]) {
    assert.deepEqual(resizeBoxWithAspect(bad,{x:600,y:700},"se",bounds),bad);
  }
});

test("Canvas undo/redo keeps independent snapshots and clears redo only on an edit", () => {
  const history = createCanvasHistory();
  const before = canvasSnapshot(40), after = canvasSnapshot(80);
  history.record(before, after);
  before.boxes[0].x1 = 900;
  assert.deepEqual(history.undo(after), canvasSnapshot(40));
  after.boxes[0].x1 = 700;
  assert.deepEqual(history.redo(canvasSnapshot(40)), canvasSnapshot(80));
  history.undo(canvasSnapshot(80));
  assert.equal(history.record(canvasSnapshot(40), { ...canvasSnapshot(40), selectedId: "a", activeSlot: "blue", drawMode: true }), false);
  assert.equal(history.canRedo, true);
  history.record(canvasSnapshot(40), canvasSnapshot(100));
  assert.equal(history.canRedo, false);
  assert.equal(history.redo(canvasSnapshot(100)), null);
});

test("Canvas history ignores derived box metadata but records size, reset and camera edits", () => {
  const history = createCanvasHistory();
  const before = canvasSnapshot(40), derived = structuredClone(before);
  Object.assign(derived.boxes[0], { nx1: 40 / 896, bbox: [40, 40, 140, 240], z: 0, position_hint: "left" });
  assert.equal(history.record(before, derived), false);
  for (const after of [{ ...before, width: 1024 }, { ...before, boxes: [] }, { ...before, camera: { iso: "200" } }]) {
    assert.equal(history.record(before, after), true);
    assert.deepEqual(history.undo(after), before);
  }
});

test("Canvas history is bounded, clears on restore and is isolated per node", () => {
  const first = createCanvasHistory(2), second = createCanvasHistory();
  for (let x = 0; x < 3; x++) first.record(canvasSnapshot(x), canvasSnapshot(x + 1));
  assert.deepEqual(first.undo(canvasSnapshot(3)), canvasSnapshot(2));
  assert.deepEqual(first.undo(canvasSnapshot(2)), canvasSnapshot(1));
  assert.equal(first.undo(canvasSnapshot(1)), null);
  assert.equal(second.canUndo, false);
  first.clear();
  assert.equal(first.canUndo, false);
  assert.equal(first.canRedo, false);
});

test("Alt selection cycles overlapping boxes without reordering or changing coordinates", () => {
  const boxes = ["red", "blue", "green"].map(id => ({ id, x1: 40, y1: 40, x2: 200, y2: 240 }));
  boxes.push({ id: "other", x1: 300, y1: 300, x2: 400, y2: 400 });
  const before = structuredClone(boxes), p = { x: 100, y: 100 };
  let id = null;
  for (const expected of ["green", "blue", "red", "green"]) {
    id = nextOverlappingBox(boxes, p, id)?.id;
    assert.equal(id, expected);
  }
  assert.equal(nextOverlappingBox(boxes, { x: 500, y: 500 }, id), null);
  assert.equal(nextOverlappingBox(boxes, { x: 350, y: 350 }, "other").id, "other");
  assert.equal(nextOverlappingBox([{ id: "reversed", x1: 200, y1: 240, x2: 40, y2: 40 }], p, null).id, "reversed");
  assert.deepEqual(boxes, before);
});

const source = await readFile(process.env.MOSS_SHARED_UI_SOURCE || new URL("../web/moss_shared_ui.js", import.meta.url), "utf8");
let extension;
let installControls = () => {};
const app = { registerExtension(value) { extension = value; } };
new Function("app", "installControls", "normalizeFocus", source.replace(/^import .*;\r?\n/gm, ""))(app, (...args) => installControls(...args), normalizeFocus);

test("install bundled controls without registering any Krea2 node", () => {
  class SharedCanvas {}
  class MossCanvas {}

  let creates = 0;
  SharedCanvas.prototype.onNodeCreated = function () {
    creates++;
    this.savedValues = this.__k2cfConfiguredWidgetValues.slice();
    this.onSerialize = data => { data.widgets_values = this.widgets.map(widget => widget.value); };
  };
  SharedCanvas.prototype.onConfigure = function (info) { this.widgets[0].value = info.widgets_values[0]; };
  installControls = type => {
    type.prototype.onNodeCreated = SharedCanvas.prototype.onNodeCreated;
    type.prototype.onConfigure = SharedCanvas.prototype.onConfigure;
  };
  extension.beforeRegisterNodeDef(MossCanvas, { name: "MOSSSharedCanvas" });
  const node = new MossCanvas();
  node.widgets = [{ name: "width", value: 896 }];
  node.onNodeCreated();
  assert.equal(creates, 1);
  assert.deepEqual(node.savedValues, [896]);
  node.onConfigure({ widgets_values: [1024] });
  const data = {};
  node.onSerialize(data);
  assert.deepEqual(data.widgets_values, [1024]);
});

test("keep Canvas and Prompter renderer state separate and leave unrelated nodes alone", () => {
  class SharedPrompt {}
  class MossPrompt {}
  class Unrelated {}

  extension.beforeRegisterNodeDef(Unrelated, { name: "CLIPTextEncode" });
  SharedPrompt.prototype.onNodeCreated = function () { this.promptValues = this.__k2cfConfiguredWidgetValues.slice(); };
  SharedPrompt.prototype.onConfigure = function (info) { this.widgets[0].value = info.widgets_values[0]; };
  installControls = type => {
    type.prototype.onNodeCreated = SharedPrompt.prototype.onNodeCreated;
    type.prototype.onConfigure = SharedPrompt.prototype.onConfigure;
  };
  extension.beforeRegisterNodeDef(MossPrompt, { name: "MOSSSharedPrompter" });
  const first = new MossPrompt();
  first.widgets = [{ name: "scene", value: "original" }];
  first.onNodeCreated();
  const second = new MossPrompt();
  second.widgets = [{ name: "scene", value: "other" }];
  second.onNodeCreated();
  first.onConfigure({ widgets_values: [""] });
  assert.equal(first.widgets[0].value, "");
  assert.equal(second.widgets[0].value, "other");
  assert.equal(Unrelated.prototype.onNodeCreated, undefined);
});

test("restore legacy obj as object while retaining character and immutable saved state", () => {
  class SharedPrompt {}
  class MossPrompt {}

  let configured;
  SharedPrompt.prototype.onNodeCreated = function () {};
  SharedPrompt.prototype.onConfigure = function (info) { configured = info; };
  installControls = type => {
    type.prototype.onNodeCreated = SharedPrompt.prototype.onNodeCreated;
    type.prototype.onConfigure = SharedPrompt.prototype.onConfigure;
  };
  extension.beforeRegisterNodeDef(MossPrompt, { name: "MOSSSharedPrompter" });
  const node = new MossPrompt();
  node.widgets = [{ name: "scene", value: "unchanged" }, { name: "red_type", value: "obj" },
                  { name: "blue_type", value: "character" }, { name: "yellow_type", value: "text" }];
  node.onNodeCreated();
  assert.deepEqual(node.widgets.map(widget => widget.value), ["unchanged", "object", "character", "text"]);
  const input = { widgets_values: ["scene", "obj", "character", "text"], properties: {
    k2cfPromptState: { widgets_values: ["scene", "obj", "character", "text"], saved_at: 10 },
  } };
  const before = structuredClone(input);
  node.onConfigure(input);
  assert.deepEqual(input, before);
  assert.deepEqual(configured.widgets_values, ["scene", "object", "character", "text"]);
  assert.deepEqual(configured.properties.k2cfPromptState.widgets_values, configured.widgets_values);
  assert.equal(configured.properties.k2cfPromptState.saved_at, 10);
});

test("restore widgets-only workflows before the shared renderer reads its creation snapshot", () => {
  class SharedPrompt {}
  class MossPrompt {}

  SharedPrompt.prototype.onNodeCreated = function () {
    this.properties.k2cfPromptState = { widgets_values: ["", "object"], saved_at: Date.now() };
  };
  SharedPrompt.prototype.onConfigure = function (info) {
    this.widgets.forEach((widget, i) => { widget.value = info.widgets_values[i]; });
    this.widgets.forEach((widget, i) => { widget.value = this.properties.k2cfPromptState.widgets_values[i]; });
  };
  installControls = type => {
    type.prototype.onNodeCreated = SharedPrompt.prototype.onNodeCreated;
    type.prototype.onConfigure = SharedPrompt.prototype.onConfigure;
  };
  extension.beforeRegisterNodeDef(MossPrompt, { name: "MOSSSharedPrompter" });
  const node = new MossPrompt();
  node.properties = {};
  node.widgets = [{ name: "scene", value: "" }, { name: "red_type", value: "object" }];
  node.onNodeCreated();
  const input = { widgets_values: ["Cafe 日本語", "character"], properties: {} };
  const before = structuredClone(input);
  node.onConfigure(input);
  assert.deepEqual(node.widgets.map(widget => widget.value), input.widgets_values);
  assert.deepEqual(input, before);
  node.onConfigure({ widgets_values: ["", "text"], properties: {} });
  assert.deepEqual(node.widgets.map(widget => widget.value), ["", "text"]);
});

test("explicit saved Type, text and Auto override stale property mirrors on every reload", () => {
  for(const kind of ["MOSSSharedPrompter","MOSSSharedCanvas"]) {
    const key=kind==="MOSSSharedPrompter"?"k2cfPromptState":"k2cfCanvasState";
    class Node {}
    installControls=type=>{type.prototype.onConfigure=function(info){this.widgets.forEach((w,i)=>w.value=this.properties[key].widgets_values[i]);};};
    extension.beforeRegisterNodeDef(Node,{name:kind});
    const node=new Node();node.widgets=[{name:"scene",value:""},{name:"red_type",value:"object"},{name:"red_angle",value:"Auto"}];
    for(const value of ["character","text","object"]) {
      const info={widgets_values:["current 日本語",value,"Auto"],properties:{[key]:{widgets_values:["old","object","Side view"],saved_at:20}}};
      const before=structuredClone(info);node.onConfigure(info);
      assert.deepEqual(node.widgets.map(w=>w.value),info.widgets_values);
      assert.deepEqual(info,before);
    }
  }
});

test("explicit Object and Auto are not replaced by older UI-only values",async()=>{
  const controlsSource=await readFile(process.env.MOSS_CONTROLS_SOURCE || new URL("../web/moss_controls.mjs",import.meta.url),"utf8");
  const start=controlsSource.indexOf("  function selectValueWithStored(");
  const end=controlsSource.indexOf("  function savePromptUiState(",start);
  const choose=new Function(controlsSource.slice(start,end)+"\nreturn selectValueWithStored;")();
  assert.equal(choose("object","character","obj"),"object");
  assert.equal(choose("obj","character","obj"),"obj");
  assert.equal(choose("Auto","Side view","Auto"),"Auto");
  assert.equal(choose(undefined,"character","obj"),"character");
});

test("all seven color widget values stay authoritative through repeated restore with stale mirrors",async()=>{
  const src=await readFile(new URL("../web/moss_controls.mjs",import.meta.url),"utf8");
  const names=new Function(src.replace(/^import .*;\r?\n/gm,"").replace(/^export .*;\s*$/m,"")+"\nreturn PROMPT_WIDGETS;")();
  class Prompt {}
  installControls=type=>{type.prototype.onConfigure=function(){this.widgets.forEach((w,i)=>w.value=this.properties.k2cfPromptState.widgets_values[i]);};};
  extension.beforeRegisterNodeDef(Prompt,{name:"MOSSSharedPrompter"});
  const node=new Prompt();node.widgets=names.map(name=>({name,value:""}));
  const values=names.map(name=>name.endsWith('_type')?'character':name.endsWith('_focus')||name.endsWith('_framing')||name.endsWith('_angle')?'Auto':name==='prompt_ui_data'?'{}':`${name} 日本語\n"exact" | value`);
  const stale=names.map(name=>name.endsWith('_type')?'object':name.endsWith('_framing')?'Full body':name.endsWith('_angle')?'Side view':'stale');
  for(let i=0;i<5;i++) {
    const input={widgets_values:structuredClone(values),properties:{k2cfPromptState:{widgets_values:stale,saved_at:Date.now()+1000}}};
    node.onConfigure(input);assert.deepEqual(node.widgets.map(w=>w.value),values);
    assert.deepEqual(input.properties.k2cfPromptState.widgets_values,stale);
  }
});

test("large deliberate prompt heights survive and automatic selection preserves every colored box",async()=>{
  const source=await readFile(process.env.MOSS_CONTROLS_SOURCE || new URL("../web/moss_controls.mjs",import.meta.url),"utf8");
  const helpers=new Function(source.replace(/^import .*;\r?\n/gm,"").replace(/^export .*;\s*$/m,"")+"\nreturn {k2cfPromptTextHeightInRange,k2cfSanitizePromptTextHeights};")();
  for(const key of ['scene','red_prompt','blue_prompt','yellow_prompt','green_prompt','magenta_prompt','cyan_prompt','orange_prompt']) {
    assert.equal(helpers.k2cfPromptTextHeightInRange(key,800),true);assert.equal(helpers.k2cfPromptTextHeightInRange(key,10001),false);
    assert.equal(helpers.k2cfSanitizePromptTextHeights({[key]:800})[key],800);
  }
  const boxes=[{id:'a'},{id:'b'},{id:'c'}],drawn=[],selected=[];
  const start=source.indexOf('  function drawOverlay('),end=source.indexOf('  function drawBox(',start);
  const draw=new Function('refreshPrecision','overlayCtx','overlay','state','drawBox','selectedBoxes','drawSelection',source.slice(start,end)+'\nreturn drawOverlay;')
    (()=>{},{clearRect(){}},{width:100,height:100},{boxes,hideBoxes:false},b=>drawn.push(b.id),()=>[boxes[1]],b=>selected.push(b.id));
  draw();assert.deepEqual(drawn,['a','b','c']);assert.deepEqual(selected,['b']);
  const calls=[],ctx={save(){},restore(){},beginPath(){},arc(){},fill(){},fillText(){},fillRect(...rect){calls.push(['fill',this.fillStyle,this.globalAlpha,...rect]);},strokeRect(...rect){calls.push(['stroke',this.strokeStyle,...rect]);}};
  const first=source.indexOf('  function drawBox('),last=source.indexOf('  function clamp(',first);
  const drawBox=new Function('overlayCtx','state','colorFor','normBox',source.slice(first,last)+'\nreturn drawBox;')
    (ctx,{boxes:[]},()=> '#ffcc00',()=>[10,10,50,60]);
  drawBox({slot:'yellow'},false);const plain=calls.splice(0);drawBox({slot:'yellow'},true);
  assert.deepEqual(calls[0],plain[0]);assert.deepEqual(calls[1],plain[1]);assert.equal(calls.at(-1)[1],'#fff');
});

test("Seven-color restore appends defaults after the original widgets and clears stale extras", () => {
  class MossPrompt {}
  installControls=type=>{
    type.prototype.onConfigure=function(info){this.lastConfig=info;info.widgets_values.forEach((value,i)=>this.widgets[i].value=value);};
  };
  extension.beforeRegisterNodeDef(MossPrompt,{name:'MOSSSharedPrompter'});
  const colors=['red','blue','yellow','green','magenta'];
  const oldNames=['scene','background',...colors.map(s=>s+'_prompt'),...colors.map(s=>s+'_type'),
    'prompt_ui_data',...colors.map(s=>s+'_framing'),...colors.map(s=>s+'_angle')];
  const extraNames=['cyan','orange'].flatMap(s=>[s+'_prompt',s+'_type',s+'_framing',s+'_angle']);
  const node=new MossPrompt();node.widgets=[...oldNames,...extraNames].map(name=>({name,value:'stale'}));
  const original={widgets_values:oldNames.map(name=>name.endsWith('_type')?'obj':name),properties:{}};
  const copy=structuredClone(original);node.onConfigure(original);
  assert.deepEqual(original,copy);
  assert.deepEqual(node.widgets.slice(23).map(w=>w.value),['','object','Auto','Auto','','object','Auto','Auto']);
  assert.deepEqual(node.widgets.slice(0,23).map(w=>w.value),original.widgets_values.map((v,i)=>oldNames[i].endsWith('_type')?'object':v));
  const values=node.widgets.map(w=>w.value);values[23]='A cyan vase';values[24]='obj';values[27]='Title';values[28]='text';
  node.onConfigure({widgets_values:values,properties:{}});
  assert.deepEqual(node.widgets.slice(23).map(w=>w.value),['A cyan vase','object','Auto','Auto','Title','text','Auto','Auto']);
  node.onConfigure(original);
  assert.deepEqual(node.widgets.slice(23).map(w=>w.value),['','object','Auto','Auto','','object','Auto','Auto']);
});

const controlsSource = await readFile(new URL("../web/moss_controls.mjs", import.meta.url), "utf8");
test('Canvas geometry visibility leaves relocated Snap/language usable and preserves the reserved row',()=>{
  const start=controlsSource.indexOf('  function refreshPrecision(force = false) {'),end=controlsSource.indexOf('  const monitor =',start);
  const state={boxes:[],selectedId:null,hideBoxes:false},precisionFields=Array.from({length:4},()=>({style:{}}));
  const precisionInputs=Object.fromEntries(['x','y','width','height'].map(key=>[key,{value:'',disabled:false}]));
  const lockBtn={setAttribute(){}},arrangeSelect={options:[{},{}]},arrangeLabels=[['','Align','整列'],['horizontal','Distribute','分布']];
  const snap={checked:true,disabled:false},language={value:'English',disabled:false},bar={style:{display:'flex',flexWrap:'wrap'}};
  const refresh=new Function('selectedBoxes','resolveLang','controls','arrangeSelect','arrangeLabels','state','pointerStart','precisionFields','lockBtn','normBox','precisionInputs','document',
    controlsSource.slice(start,end)+'\nreturn refreshPrecision;')
    (()=>state.boxes,()=> 'en',{ui_language:language},arrangeSelect,arrangeLabels,state,null,precisionFields,lockBtn,b=>[b.x1,b.y1,b.x2,b.y2],precisionInputs,{activeElement:null});
  const before=structuredClone({snap,language,bar});refresh();
  assert(precisionFields.every(f=>f.style.visibility==='hidden'));assert.equal(lockBtn.disabled,true);
  state.boxes=[{id:'a',x1:10,y1:20,x2:110,y2:220}];state.selectedId='a';refresh();
  assert(precisionFields.every(f=>f.style.visibility==='visible'));assert.equal(precisionInputs.width.value,'100');assert.equal(lockBtn.disabled,false);
  state.hideBoxes=true;refresh();assert(precisionFields.every(f=>f.style.visibility==='hidden'));assert.equal(lockBtn.disabled,true);
  assert.deepEqual({snap,language,bar},before);
});
test('Focus restores 23/31/38 inputs and snapshots atomically, with explicit Auto overriding old UI mirrors',()=>{
  const names=new Function(controlsSource.replace(/^import .*;\r?\n/gm,'').replace(/^export .*;\s*$/m,'')+'\nreturn PROMPT_WIDGETS;')();
  class Prompt {}
  installControls=type=>{type.prototype.onConfigure=function(info){const values=info.widgets_values||this.properties.k2cfPromptState.widgets_values;values.forEach((value,i)=>this.widgets[i].value=value);};};
  extension.beforeRegisterNodeDef(Prompt,{name:'MOSSSharedPrompter'});
  const node=new Prompt();node.widgets=names.map(name=>({name,value:name.endsWith('_focus')?'Hands':''}));
  const all=names.map(name=>name.endsWith('_type')?'character':name==='prompt_ui_data'?JSON.stringify({slotValues:{red:{focus:'Hands'}}}):name.endsWith('_prompt')?'日本語\nexact':name==='scene'?'scene':'Auto');
  for(const length of [23,31,38])for(const snapshot of [false,true]) {
    const values=all.slice(0,length),input=snapshot?{properties:{k2cfPromptState:{widgets_values:values}}}:{widgets_values:values,properties:{}};
    node.widgets.slice(31).forEach(w=>w.value='Hands');const before=structuredClone(input);node.onConfigure(input);
    assert(node.widgets.slice(31).every(w=>w.value==='Auto'));assert.deepEqual(input,before);
    assert.equal(JSON.parse(node.widgets[names.indexOf('prompt_ui_data')].value).slotValues.red.focus,'Auto');
    const saved=node.widgets.map(w=>w.value);node.onConfigure({widgets_values:saved});assert(node.widgets.slice(31).every(w=>w.value==='Auto'));
  }
  const next=all.slice();next[31]='Breasts';next[37]='Crotch';node.onConfigure({widgets_values:next});
  assert.equal(node.widgets[31].value,'Breasts');assert.equal(node.widgets[37].value,'Crotch');
  for(const invalid of [null,false,1,'','hands']) {
    const bad=next.slice();bad[34]=invalid;const before=node.widgets.map(w=>w.value),props=structuredClone(node.properties);
    assert.throws(()=>node.onConfigure({widgets_values:bad}),/Focus/);assert.deepEqual(node.widgets.map(w=>w.value),before);assert.deepEqual(node.properties,props);
  }
});
function canvasLayoutHarness(raw, previousRaw = raw) {
  const app = { graph: { _nodes: [] },
    graphToPrompt() { return this.graph._nodes.map(node => node.widgets.find(w => w.name === "layout_data").value); },
    queuePrompt() { return this.graphToPrompt(); } };
  const window = { comfyAPI: { app: { app } } };
  const helpers = new Function("app", "window", "createCanvasHistory", "nextOverlappingBox",
    controlsSource.replace(/^import .*;\r?\n/gm, "").replace(/^export .*;\s*$/m, "") +
    "\nreturn { CANVAS_WIDGETS, k2cfParseCanvasLayout, k2cfIsDefaultValue, k2cfMergeWithPrevious, k2cfBestSavedState, applyConfiguredValuesToWidgets, k2cfWriteLocalState, installNodePersistenceHooks, k2cfNormalizeNodeSize, k2cfSaveNodeSize };")
    (app, window, createCanvasHistory, nextOverlappingBox);
  const values = [896, 1184, "Custom", raw, "{}", "Thirds", "English", '{"sets":[],"selected":""}', '{"sets":[],"selected":""}'];
  const widgets = Object.fromEntries(helpers.CANVAS_WIDGETS.map((name, i) => [name, { name, value: values[i] }]));
  const previous = values.slice(); previous[3] = previousRaw;
  const node = { type: "MOSSSharedCanvas", widgets: Object.values(widgets), size: [830, 980],
    properties: { k2cfCanvasState: { widgets_values: previous, saved_at: 1 } } };
  app.graph._nodes.push(node);
  const state = { boxes: [], activeSlot: "red", hideBoxes: false, drawMode: false, layoutError: null };
  // Execute the renderer's actual restore/sync functions with no DOM or service.
  const functions = ["setWidget", "sync", "restoreCanvasLayout"].map(name => {
    const start = controlsSource.indexOf(`  function ${name}(`);
    assert(start >= 0, name);
    const end = controlsSource.indexOf("\n  }", start);
    return controlsSource.slice(start, end + 4);
  }).join("\n");
  const bindings = { ...helpers, app, node, widgets, state, controls: {}, notifyBoxEdit() {}, scheduleBoxInputs() {},
    externalPreviewSize: { width: null, height: null }, localStorage: { setItem() {} },
    CANVAS_GRID_KEY: "grid", CANVAS_LANGUAGE_KEY: "language" };
  const actions = new Function(...Object.keys(bindings),
    `let isHydrating = false, historyState = null, boxPortSignature;\n${functions}\nreturn { sync, restoreCanvasLayout };`)
    (...Object.values(bindings));
  helpers.installNodePersistenceHooks(node, actions.sync, helpers.CANVAS_WIDGETS, "k2cfCanvas");
  const save = () => { const data = { properties: structuredClone(node.properties) }; node.onSerialize(data); return data; };
  return { ...helpers, ...actions, app, node, widgets, state, save };
}

const brokenLayouts = ['{"boxes": [', "[]", "null", '{"boxes":null}', ' \n {"boxes": [ '];

test("Canvas layout parsing distinguishes intentional empty layouts from corrupt JSON and shape", () => {
  const { k2cfParseCanvasLayout: parse } = canvasLayoutHarness("");
  for (const raw of ["", " ", "{}", '{"boxes":[]}']) assert.deepEqual(parse(raw).boxes || [], []);
  const data = { boxes: [{ id: "one", slot: "red", x1: 10, y1: 20, x2: 30, y2: 40 }] };
  assert.deepEqual(parse(JSON.stringify(data)), data);
  for (const raw of [...brokenLayouts, "false", "3", '"text"', '{"boxes":{}}']) assert.throws(() => parse(raw));
});

test("Corrupt nonempty Canvas values are not defaults and survive saved-state merging", () => {
  const { k2cfIsDefaultValue: isDefault, k2cfMergeWithPrevious: merge } = canvasLayoutHarness("");
  const previous = JSON.stringify({ boxes: [{ id: "old" }] });
  for (const raw of brokenLayouts) {
    assert.equal(isDefault("layout_data", raw), false);
    assert.deepEqual(merge(["layout_data"], [raw], [previous]), [raw]);
  }
  for (const raw of ["", " ", "{}", '{"boxes":[]}']) assert.equal(isDefault("layout_data", raw), true);
});

test("Canvas restore, implicit sync, serialization and prompt preparation preserve corrupt originals", () => {
  for (const raw of brokenLayouts) {
    const h = canvasLayoutHarness(raw, JSON.stringify({ boxes: [{ id: "old" }] }));
    h.restoreCanvasLayout();
    assert.equal(h.state.layoutError.raw, raw);
    assert(h.state.layoutError.message);
    assert.deepEqual(h.state.boxes, []);
    h.state.activeSlot = "blue"; h.state.hideBoxes = true;
    for (const allowOverwrite of [true, false]) {
      h.sync(allowOverwrite);
      assert.equal(h.widgets.layout_data.value, raw);
      assert.equal(h.node.widgets_values[3], raw);
      assert.equal(h.node.properties.k2cfCanvasState.widgets_values[3], raw);
    }
    const before = structuredClone(h.node.properties), saved = h.save();
    assert.equal(saved.widgets_values[3], raw);
    assert.equal(saved.properties.k2cfCanvasState.widgets_values[3], raw);
    assert.deepEqual(h.node.properties, before);
    assert.deepEqual(h.app.graphToPrompt(), [raw]);
    assert.deepEqual(h.app.queuePrompt(), [raw]);
    assert.equal(h.widgets.layout_data.value, raw);
  }
});

test("Reloading a valid Canvas clears the error and resumes ordinary synchronization", () => {
  for (const valid of ["", " \n ", "{}", '{"boxes":[]}', JSON.stringify({ boxes: [{ id: "new", slot: "red", x1: 10, y1: 20, x2: 30, y2: 40 }] })]) {
    const h = canvasLayoutHarness(brokenLayouts[0]);
    h.restoreCanvasLayout(); h.sync(false);
    h.widgets.layout_data.value = valid;
    h.restoreCanvasLayout();
    assert.equal(h.state.layoutError, null);
    h.sync();
    assert.deepEqual(JSON.parse(h.save().widgets_values[3]).boxes, h.state.boxes);
  }
});
test('actual Canvas commits notify the native workflow snapshot for per-box Type and other settings',()=>{
  const h=canvasLayoutHarness('{"boxes":[{"id":"a","slot":"red","x1":10,"y1":20,"x2":120,"y2":220,"promptData":{"type":"object","prompt":"keep"}}]}');
  h.restoreCanvasLayout();let capturedType='object',captures=0;
  h.app.extensionManager={workflow:{activeWorkflow:{changeTracker:{captureCanvasState(){captures++;capturedType=JSON.parse(h.widgets.layout_data.value).boxes[0].promptData.type;}}}}};
  h.state.boxes[0].promptData.type='character';h.sync();assert.equal(capturedType,'character');assert.equal(captures,1);
  h.state.boxes[0].promptData.type='text';h.sync();assert.equal(capturedType,'text');assert.equal(captures,2);
  for(let index=0;index<50;index++)h.sync();
  assert.equal(captures,2);
});


test("typed LiteGraph node sizes persist through saving and collapsed nodes keep their expanded size", () => {
  const h = canvasLayoutHarness('{"boxes":[]}');
  h.node.size = new Float32Array([912, 1048]);
  assert.deepEqual(h.k2cfNormalizeNodeSize(h.node.size), [912, 1048]);
  h.k2cfSaveNodeSize(h.node, "canvas");
  assert.deepEqual(h.node.properties.k2cfCanvasNodeSize.size, [912, 1048]);
  assert.deepEqual(h.save().size, [912, 1048]);
  h.node.flags = { collapsed: true };
  h.node.size = new Float32Array([160, 80]);
  h.k2cfSaveNodeSize(h.node, "canvas");
  assert.deepEqual(h.node.properties.k2cfCanvasNodeSize.size, [912, 1048]);
});


test("Canvas removes unused dimension rows and remaps reference links without deleting legacy overrides", () => {
  class Canvas {}
  installControls = type => { type.prototype.onNodeCreated = function () {}; type.prototype.onConfigure = function () {}; };
  extension.beforeRegisterNodeDef(Canvas, { name: "MOSSSharedCanvas" });
  const node = new Canvas();
  node.widgets = [];
  node.inputs = [{name:"width_override",type:"INT",link:null},{name:"height_override",type:"INT",link:null},{name:"reference_image",type:"IMAGE",label:"Reference",link:7}];
  const referenceLink={target_slot:2};
  node.removeInput=index=>{node.inputs.splice(index,1);if(referenceLink.target_slot>index)referenceLink.target_slot--;};
  node.onNodeCreated();
  assert.deepEqual(node.inputs,[{name:"reference_image",type:"IMAGE",label:"Reference",link:7}]);
  assert.equal(referenceLink.target_slot,0);
  node.inputs.unshift({name:"width_override",type:"INT",label:"\u200b",link:5},{name:"height_override",type:"INT",link:null});
  referenceLink.target_slot=2;
  node.onConfigure({properties:{}});
  assert.deepEqual(node.inputs.map(i=>i.name),["width_override","reference_image"]);
  assert.equal(node.inputs[0].link,5);
  assert.equal(node.inputs[0].label,"width");
  assert.equal(referenceLink.target_slot,1);
});

test("restoring color prompt heights does not interrupt a manual resize", async () => {
  const controlsSource=await readFile(new URL("../web/moss_controls.mjs",import.meta.url),"utf8");
  const start=controlsSource.indexOf("  function applySavedTextHeight(");
  const end=controlsSource.indexOf("  function applyAllSavedTextHeights(",start);
  const apply=new Function("promptUiState","k2cfPromptTextHeightInRange","k2cfDefaultTextHeightForKey",
    controlsSource.slice(start,end)+"\nreturn applySavedTextHeight;")
    ({textHeights:{red_prompt:245},textHeightManual:{red_prompt:true}},()=>true,()=>125);
  const element={style:{height:"310px"},dataset:{},__k2cfResizingTextHeight:true};
  apply("red_prompt",element);assert.equal(element.style.height,"310px");
  element.__k2cfResizingTextHeight=false;apply("red_prompt",element);
  assert.equal(element.style.height,"245px");assert.equal(element.dataset.k2cfAppliedHeight,"245px");
});


test("saved node size guards auto-fit while manual resizing can still shrink", () => {
  const app={graph:{_nodes:[]},canvas:{}};
  const window={comfyAPI:{app:{app}}};
  const install=new Function("app","window","setInterval","clearInterval",
    controlsSource.replace(/^import .*;\r?\n/gm, "").replace(/^export .*;\s*$/m, "") +
    "\nreturn k2cfInstallNodeSizePersistence;")(app,window,()=>0,()=>{});
  const node={id:1,size:new Float64Array([830,980]),properties:{k2cfCanvasNodeSize:{size:[830,980]}},
    computeSize(){return [160,300];},setSize(size){this.size=new Float64Array(size);this.onResize?.();}};
  install(node,"canvas");
  assert.deepEqual(node.computeSize(),[830,980]);
  app.canvas.resizing_node=node;
  assert.deepEqual(node.computeSize(),[160,300]);
  app.canvas.resizing_node={id:"1"};app.canvas.pointer={resizeDirection:"SE"};
  assert.deepEqual(node.computeSize(),[160,300]);
  node.setSize([720,840]);
  assert.deepEqual(node.properties.k2cfCanvasNodeSize.size,[720,840]);
  delete app.canvas.resizing_node;
  assert.deepEqual(node.computeSize(),[720,840]);
});
