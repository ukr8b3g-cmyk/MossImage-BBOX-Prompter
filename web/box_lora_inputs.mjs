import { graphInputs } from './graph_inputs.mjs?v=20261115-perf1';

const prefix = 'box_lora_';
const watchedPorts = new WeakMap();

// LiteGraph sends a cable change to the node owning that socket. For a
// promoted input this is the outer subgraph, not the inner Regional LoRA.
function watchPromotedPort(view, entry, input) {
  let endpoint = {entry, port: input};
  while (entry.subgraphNode && input?.linkId != null) {
    const link = entry.graph.getLink(input.linkId);
    if (!link?.originIsIoNode) break;
    const owner = entry.subgraphNode;
    const port = owner.inputs[link.origin_slot];
    if (!port) break;
    let names = watchedPorts.get(owner);
    if (!names) {
      names = new Set();
      watchedPorts.set(owner, names);
      const original = owner.onConnectionsChange;
      owner.onConnectionsChange = function (direction, index, ...args) {
        const result = original?.call(this, direction, index, ...args);
        if (direction === 1 && names.has(this.inputs?.[index]?.name)) {
          document.dispatchEvent(new CustomEvent('moss-bbox-edit', {detail: this}));
        }
        return result;
      };
    }
    names.add(port.name);
    entry = view.entry(owner);
    endpoint = {entry, port};
    if (!owner.graph?.inputNode) break;
    input = entry.inputs.find(item => item.name === port.name);
  }
  return endpoint;
}

export function regionalNodes(canvas, view) {
  if (!canvas?.graph) return [];
  view ??= graphInputs(canvas.graph);
  return view.entries.filter(entry =>
    (entry.node.comfyClass || entry.node.type) === 'MOSSBBoxRegionalLoRA' &&
    view.source(entry, 'framing_data')?.node === canvas);
}

function boxLabel(box, boxes) {
  const slot = box.slot.toUpperCase();
  const peers = boxes.filter(other => other.slot === box.slot);
  return peers.length > 1 ? slot + ' · ' + (peers.indexOf(box) + 1) : slot;
}

// Keep a real cable intact. Only carry a free MODEL input through subgraph boundaries.
function exposeBox(view, entry, box, boxes) {
  const key = prefix + box.id;
  const label = boxLabel(box, boxes) + ' · LoRA';
  let node = entry.node;
  let slot = node.inputs.find(input => input.name === key);
  if (!slot) slot = node.addInput(key, 'MODEL', {label});
  slot.label = label;
  while (entry.subgraphNode) {
    const graph = node.graph;
    const link = slot.link == null ? null : graph.getLink(slot.link);
    if (link && !link.originIsIoNode) break;
    let port = link && graph.inputs[link.origin_slot];
    if (!port) {
      let name = key;
      while (graph.inputs.some(item => item.name === name)) name += '_';
      port = graph.addInput(name, 'MODEL');
      port.connect(slot, node);
    }
    if (port.name.startsWith(prefix) && port.label !== label) graph.renameInput(port, label);
    node = entry.subgraphNode;
    slot = node.inputs[graph.inputs.indexOf(port)];
    if (!slot) break;
    if (port.name.startsWith(prefix)) slot.label = label;
    if (!node.graph?.inputNode) break;
    entry = view.entry(node);
  }
}

// Remove an obsolete empty path only when every promoted socket belongs to it.
function removeEmptyBox(view, entry, slot) {
  const target = entry.node;
  const remove = [];
  let node = target, input = slot;
  while (input.link != null) {
    const graph = node.graph, link = graph.getLink(input.link);
    if (!entry.subgraphNode || !link?.originIsIoNode) return;
    const port = graph.inputs[link.origin_slot];
    if (!port?.name.startsWith(prefix) || port.linkIds.length !== 1) return;
    remove.push([graph, port]);
    node = entry.subgraphNode;
    if (view.entries.filter(other => other.node === node).length > 1) return;
    input = node.inputs[link.origin_slot];
    if (!input) return;
    if (input.link != null) entry = view.entry(node);
  }
  for (const [graph, port] of remove.reverse()) graph.removeInput(port);
  target.removeInput(target.inputs.indexOf(slot));
}

const pendingGraphs = new WeakSet();
export function scheduleBoxInputs(graph) {
  const root = graph?.rootGraph || graph;
  if (!root || pendingGraphs.has(root)) return;
  pendingGraphs.add(root);
  requestAnimationFrame(() => {
    pendingGraphs.delete(root);
    const graphs = [root, ...(root.subgraphs?.values() || [])];
    if (!graphs.some(g => g._nodes?.some(n => (n.comfyClass || n.type) === 'MOSSBBoxRegionalLoRA'))) return;
    const view = graphInputs(root);
    for (const entry of view.entries) {
      if ((entry.node.comfyClass || entry.node.type) !== 'MOSSBBoxRegionalLoRA') continue;
      const editor = view.source(entry, 'framing_data')?.node?.__mossBoxEditor;
      if (!editor) continue;
      const state = editor.read();
      if (state.layoutError) continue;
      for (const box of state.boxes) exposeBox(view, entry, box, state.boxes);
      if (view.entries.some(other => other !== entry && other.node === entry.node)) continue;
      const keys = new Set(state.boxes.map(box => prefix + box.id));
      for (const slot of [...entry.node.inputs].reverse()) {
        if (slot.name.startsWith(prefix) && !keys.has(slot.name)) removeEmptyBox(view, entry, slot);
      }
    }
  });
}

export function connectedBoxIds(canvas, view, boxes, ja) {
  const ids = new Set();
  if (!view) return ids;
  for (const entry of regionalNodes(canvas, view)) {
    for (const input of entry.inputs) {
      if (!input.name?.startsWith(prefix)) continue;
      watchPromotedPort(view, entry, input);
      const id = input.name.slice(prefix.length);
      const box = boxes.find(item => item.id === id);
      const slot = entry.node.inputs.find(item => item.name === input.name);
      if (slot) slot.label = box ? boxLabel(box, boxes) + ' · LoRA' : (ja ? '対象枠なし' : 'Missing box') + ' · ' + id;
      if (view.source(entry, input.name)) ids.add(id);
    }
  }
  return ids;
}

function nodePath(view, entry) {
  const parts = [];
  while (entry) {
    const node = entry.node;
    parts.unshift((node.getTitle?.() || node.title || node.type) + ' #' + node.id);
    entry = entry.subgraphNode ? view.entry(entry.subgraphNode) : null;
  }
  return parts.join(' › ');
}

export function addBoxInputControl(form, canvas, box, boxes, ja) {
  const panel = document.createElement('section');
  panel.setAttribute('aria-live', 'polite');
  panel.style.cssText = 'display:grid;gap:4px;min-width:0;overflow-wrap:anywhere';
  form.append(panel);
  const key = prefix + box.id;
  const label = boxLabel(box, boxes);
  function render() {
    panel.replaceChildren();
    const view = graphInputs(canvas.graph);
    const entries = regionalNodes(canvas, view);
    if (!entries.length) {
      panel.textContent = ja ? 'CanvasをRegional LoRAのframing_dataに接続してください。'
                             : 'Connect Canvas to Regional LoRA’s framing_data.';
      return;
    }
    for (const entry of entries) {
      const input = entry.inputs.find(item => item.name === key);
      const {entry: target, port} = watchPromotedPort(view, entry, input);
      const socket = target.node.inputs?.find(item => item.name === port?.name);
      const source = input && view.source(entry, key);
      const state = document.createElement('strong');
      state.textContent = !input ? (ja ? '端子未追加' : 'Input not added') :
                          source ? (ja ? '接続中' : 'Connected') : (ja ? '未接続' : 'Not connected');
      const to = document.createElement('div');
      const portLabel = socket?.label || socket?.localized_name || label;
      to.textContent = (ja ? '接続先　' : 'To　') + nodePath(view, target) + ' → ' + portLabel;
      panel.append(state, to);
      if (input) {
        const from = document.createElement('div');
        from.textContent = source ? (ja ? '接続元　' : 'From　') + nodePath(view, source) :
          (ja ? 'Load LoRA (Model Only) の MODEL 出力をここに接続します。'
              : 'Connect the MODEL output of Load LoRA (Model Only) here.');
        panel.append(from);

      }
    }
  }
  function refresh() {
    try { render(); } catch {
      panel.textContent = ja ? '接続先を特定できません。Canvasの配線を確認してください。'
                             : 'Could not resolve the destination. Check the Canvas wiring.';
    }
  }
  refresh();
  let frame;
  const changed = event => {
    const graph = event.detail?.graph;
    if (!frame && graph && (graph.rootGraph || graph) === (canvas.graph?.rootGraph || canvas.graph)) {
      frame = requestAnimationFrame(() => { frame = 0; refresh(); });
    }
  };
  document.addEventListener('moss-bbox-edit', changed);
  form.closest('dialog')?.addEventListener('close', () => {
    document.removeEventListener('moss-bbox-edit', changed);
    cancelAnimationFrame(frame);
  }, {once: true});
}
