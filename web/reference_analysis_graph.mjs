// Only the installed frontend's public subgraph DTOs resolve execution IDs.
const allowed=new Set(['MOSSSharedCanvas','MOSSBBoxReferenceCrop','LoadImage','CLIPLoader','PrimitiveString','PrimitiveStringMultiline','TextGenerate','MOSSBBoxImageAnalysis']);
export const kind=n=>n?.comfyClass||n?.type;
export function analysisSources(view,canvas) {
  return view.entries.filter(entry=>['MOSSBBoxImageAnalysis','MOSSBBoxReferenceCrop'].includes(kind(entry.node))&&
    view.source(entry,'framing_data')?.node===canvas);
}

export function analysisGraph(view,canvas,boxId,type,sources=analysisSources(view,canvas)) {
  const map=new Map(view.entries.map(entry=>[entry.id,entry]));
  const branches=sources.filter(entry=>entry.comfyClass==='MOSSBBoxImageAnalysis');
  const candidates=branches.length?branches:sources;
  if(candidates.length!==1)throw Error(candidates.length?'E_BRANCH_AMBIGUOUS':'E_BRANCH_MISSING');
  const [candidate]=candidates, textLinks=candidate.comfyClass==='MOSSBBoxImageAnalysis';
  const source=(dto,name,expected)=>{
    const link=view.resolve(dto,name),node=view.source(dto,name);
    if(!node||link.origin_slot!==0||!expected.includes(node.comfyClass))throw Error('E_BRANCH_UNSAFE');
    return node;
  };
  let gen=candidate;
  if(!textLinks){
    const owner=candidate.subgraphNode;
    if(!owner)throw Error('E_BRANCH_UNSAFE');
    const switches=view.entries.filter(entry=>entry.subgraphNode===owner&&entry.comfyClass==='ComfySwitchNode');
    if(switches.length!==1)throw Error('E_BRANCH_AMBIGUOUS');
    gen=source(switches[0],'on_true',['TextGenerate']);
    if(source(gen,'image',['MOSSBBoxReferenceCrop']).node!==candidate.node)throw Error('E_BRANCH_UNSAFE');
    source(gen,'system_prompt',['PrimitiveString','PrimitiveStringMultiline']);
  }
  const clip=source(gen,'clip',['CLIPLoader']), image=source(candidate,'image',['LoadImage']);
  const cdto=view.entry(canvas);
  if(source(cdto,'reference_image',['LoadImage']).node!==image.node)throw Error('E_SOURCE_IMAGE');
  for(const name of ['width_override','height_override'])if(view.resolve(cdto,name))throw Error('E_EXTERNAL_SIZE');
  const output={},visiting=new Set();
  function visit(dto){
    if(output[dto.id])return;
    if(visiting.has(dto.id)||!allowed.has(dto.comfyClass)||[2,4].includes(dto.mode))throw Error('E_BRANCH_UNSAFE');
    visiting.add(dto.id);const inputs={};
    // These known nodes have scalar widget values. No whole-graph serialization,
    // virtual applyToGraph, randomization or unrelated widget hooks are invoked.
    for(const w of dto.widgets||[])if(w.name&&w.options?.serialize!==false&&w.serialize!==false){
      if(w.value!==null&&typeof w.value==='object')throw Error('E_CORE_CONTRACT');
      inputs[w.name]=w.value;
    }
    for(let i=0;i<dto.inputs.length;i++){
      const name=dto.inputs[i].name;
      if(dto===cdto&&name==='reference_image')continue;
      const link=dto.resolveInput(i);if(!link)continue;
      if(link.widgetInfo){inputs[name]=link.widgetInfo.value;continue;}
      const src=map.get(link.origin_id);if(!src)throw Error('E_CORE_CONTRACT');visit(src);inputs[name]=[link.origin_id,link.origin_slot];
    }
    output[dto.id]={class_type:dto.comfyClass,inputs};visiting.delete(dto.id);
  }
  // The selected analysis node is the only execution root. In particular,
  // the generation switch, sampler and image outputs are outside this job.
  visit(gen);
  const values=d=>output[d.id].inputs;
  const dimensions=String(values(cdto).preset).match(/^(\d+) x (\d+)$/);
  if(dimensions&&(Number(dimensions[1])!==values(cdto).width||Number(dimensions[2])!==values(cdto).height))throw Error('E_CROP_INVALID');
  if(values(clip).type!=='moss_image')throw Error('E_ENCODER');
  if(!values(image).image)throw Error('E_SOURCE_IMAGE');
  if(textLinks) {
    values(gen).target=boxId;
    values(gen).kind=type;
  } else {
    if(values(gen).video||values(gen).audio||values(gen).sampling_mode!=='off')throw Error('E_BRANCH_UNSAFE');
    values(candidate).box_id=boxId;
    values(gen).prompt=type==='character'?'Target kind: Character. Describe only the visible appearance of the main character in this crop.':'Target kind: Object. Describe only the main object in this crop.';
  }
  return {output,resultId:gen.id,imageName:values(image).image,canvasInputs:values(cdto),
    canvasId:cdto.id,textLinks,identity:[candidate.node,gen.node,clip.node,image.node]};
}

export function cropBounds(cw,ch,iw,ih,box){
  const nums=[cw,ch,iw,ih,box.x1,box.x2,box.y1,box.y2];
  if(!nums.every(v=>typeof v==='number'&&Number.isFinite(v))||Math.min(cw,ch,iw,ih)<=0)throw Error('E_CROP_INVALID');
  const s=Math.min(cw/iw,ch/ih),ox=(cw-iw*s)/2,oy=(ch-ih*s)/2;
  const x1=Math.max(Math.min(box.x1,box.x2),ox),x2=Math.min(Math.max(box.x1,box.x2),ox+iw*s);
  const y1=Math.max(Math.min(box.y1,box.y2),oy),y2=Math.min(Math.max(box.y1,box.y2),oy+ih*s);
  if(x2<=x1||y2<=y1)throw Error('E_CROP_OUTSIDE');
  return [Math.max(0,Math.floor((x1-ox)/s)),Math.max(0,Math.floor((y1-oy)/s)),Math.min(iw,Math.ceil((x2-ox)/s)),Math.min(ih,Math.ceil((y2-oy)/s))];
}
