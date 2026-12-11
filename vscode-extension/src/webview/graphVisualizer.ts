import * as vscode from "vscode";
import { EmocisClient } from "../mcpClient";

export class GraphVisualizerPanel {
  public static currentPanel: GraphVisualizerPanel | undefined;
  private readonly _panel: vscode.WebviewPanel;
  private readonly _extensionUri: vscode.Uri;
  private readonly _client: EmocisClient;
  private _disposables: vscode.Disposable[] = [];

  public static createOrShow(
    extensionUri: vscode.Uri,
    client: EmocisClient,
    initialSymbol?: string,
    initialFile?: string
  ) {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined;

    if (GraphVisualizerPanel.currentPanel) {
      GraphVisualizerPanel.currentPanel._panel.reveal(column);
      if (initialSymbol) {
        GraphVisualizerPanel.currentPanel.loadSymbol(initialSymbol);
      } else if (initialFile) {
        GraphVisualizerPanel.currentPanel.loadFile(initialFile);
      } else {
        GraphVisualizerPanel.currentPanel.loadProject();
      }
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "emocisGraph",
      "EMOCIS Logic Graph (CCLG)",
      column || vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      }
    );

    GraphVisualizerPanel.currentPanel = new GraphVisualizerPanel(
      panel,
      extensionUri,
      client,
      initialSymbol,
      initialFile
    );
  }

  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    client: EmocisClient,
    initialSymbol?: string,
    initialFile?: string
  ) {
    this._panel = panel;
    this._extensionUri = extensionUri;
    this._client = client;

    this._update();
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

    this._panel.webview.onDidReceiveMessage(
      async (message) => {
        switch (message.command) {
          case "loadProject":
            await this.loadProject();
            break;
          case "loadFile":
            await this.loadFile(message.filePath);
            break;
          case "search":
            await this.loadSymbol(message.symbol);
            break;
          case "openLocation":
            if (message.file) {
              await vscode.commands.executeCommand(
                "emocis.openLocation",
                message.file,
                message.line || 1
              );
            }
            break;
        }
      },
      null,
      this._disposables
    );

    setTimeout(() => {
      if (initialSymbol) {
        this.loadSymbol(initialSymbol);
      } else if (initialFile) {
        this.loadFile(initialFile);
      } else {
        this.loadProject();
      }
    }, 350);
  }

  public async loadProject() {
    try {
      const data = await this._client.getProjectGraph();
      this._panel.webview.postMessage({ command: "renderProject", data });
    } catch (err) {
      this._postError("Failed to load project graph", err);
    }
  }

  public async loadFile(filePath: string) {
    try {
      const data = await this._client.getFileGraph(filePath);
      this._panel.webview.postMessage({ command: "renderFile", data });
    } catch (err) {
      this._postError("Failed to load file graph", err);
    }
  }

  public async loadSymbol(symbol: string) {
    try {
      const data = await this._client.getSymbolGraph(symbol);
      this._panel.webview.postMessage({ command: "renderSymbol", data });
    } catch (err) {
      this._postError("Failed to load symbol graph", err);
    }
  }

  private _postError(prefix: string, err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    this._panel.webview.postMessage({ command: "renderError", message: `${prefix}: ${msg}` });
  }

  public dispose() {
    GraphVisualizerPanel.currentPanel = undefined;
    this._panel.dispose();
    while (this._disposables.length) {
      const x = this._disposables.pop();
      if (x) x.dispose();
    }
  }

  private _update() {
    this._panel.webview.html = this._getHtmlForWebview();
  }

  private _getHtmlForWebview(): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>EMOCIS Logic Graph</title>
  <style>
    :root {
      --bg: #0b0f17;
      --surface: #111827;
      --card-bg: #172033;
      --border: #263248;
      --accent-blue: #38bdf8;
      --accent-purple: #c084fc;
      --accent-green: #4ade80;
      --accent-amber: #fbbf24;
      --accent-red: #f87171;
      --text: #f1f5f9;
      --text-muted: #94a3b8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      display: flex;
      flex-direction: column;
      height: 100vh;
      overflow: hidden;
    }
    header {
      padding: 10px 16px;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .brand {
      font-size: 14px;
      font-weight: 700;
      color: var(--accent-blue);
      white-space: nowrap;
    }
    .tabs {
      display: flex;
      gap: 4px;
      background: #090d14;
      padding: 3px;
      border-radius: 7px;
      border: 1px solid var(--border);
    }
    .tab-btn {
      background: transparent;
      color: var(--text-muted);
      border: none;
      padding: 5px 11px;
      border-radius: 5px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .tab-btn.active {
      background: #1e293b;
      color: var(--text);
      border: 1px solid #334155;
    }
    .search-box {
      display: flex;
      gap: 6px;
      margin-left: auto;
      align-items: center;
    }
    input {
      background: #090d14;
      border: 1px solid var(--border);
      color: var(--text);
      padding: 5px 10px;
      border-radius: 6px;
      font-size: 12px;
      width: 220px;
      outline: none;
    }
    input:focus { border-color: var(--accent-blue); }
    button.primary {
      background: #2563eb;
      color: white;
      border: none;
      padding: 6px 12px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
    }
    button.primary:hover { background: #1d4ed8; }
    button.ghost {
      background: #1e293b;
      color: var(--text);
      border: 1px solid var(--border);
      padding: 5px 10px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 12px;
    }
    button.ghost:hover { border-color: var(--accent-blue); }

    .workspace {
      flex: 1;
      display: flex;
      min-height: 0;
      overflow: hidden;
    }
    #canvas-container {
      flex: 1;
      position: relative;
      background: radial-gradient(circle at 40% 40%, #141c2b 0%, #090d14 100%);
      overflow: hidden;
      cursor: grab;
    }
    #canvas-container:active { cursor: grabbing; }
    svg { width: 100%; height: 100%; display: block; }

    #inspector {
      width: 310px;
      background: var(--surface);
      border-left: 1px solid var(--border);
      padding: 16px;
      overflow-y: auto;
      font-size: 12.5px;
      line-height: 1.5;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    #inspector h3 {
      margin: 0;
      font-size: 15px;
      color: var(--accent-blue);
      word-break: break-word;
    }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      width: fit-content;
    }
    .badge-purple { background: #a855f726; color: var(--accent-purple); border: 1px solid #a855f755; }
    .badge-blue { background: #38bdf826; color: var(--accent-blue); border: 1px solid #38bdf855; }
    .badge-green { background: #4ade8026; color: var(--accent-green); border: 1px solid #4ade8055; }
    .badge-red { background: #f8717126; color: var(--accent-red); border: 1px solid #f8717155; }

    .stat-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .stat-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 10px;
    }
    .stat-label { font-size: 11px; color: var(--text-muted); }
    .stat-value { font-size: 16px; font-weight: 700; margin-top: 2px; }

    .list-block {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 10px;
    }
    .list-block h4 {
      margin: 0 0 6px 0;
      font-size: 11.5px;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .list-item {
      padding: 4px 6px;
      border-radius: 4px;
      cursor: pointer;
      display: flex;
      justify-content: space-between;
      gap: 6px;
      font-family: ui-monospace, monospace;
      font-size: 11.5px;
    }
    .list-item:hover { background: #1e293b; color: var(--accent-blue); }

    .node-card { cursor: pointer; }
    .node-card:hover rect { filter: brightness(1.18); }
    .edge-path {
      fill: none;
      stroke-width: 1.6;
      opacity: 0.72;
    }
    .edge-path:hover { opacity: 1; stroke-width: 2.4; }
    .hint {
      position: absolute;
      bottom: 10px;
      left: 14px;
      font-size: 11px;
      color: var(--text-muted);
      background: rgba(17, 24, 39, 0.8);
      padding: 4px 10px;
      border-radius: 5px;
      border: 1px solid var(--border);
      pointer-events: none;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">⚡ EMOCIS CCLG</div>
    <div class="tabs">
      <button class="tab-btn active" id="tab-project" onclick="switchMode('project')">Project Map</button>
      <button class="tab-btn" id="tab-file" onclick="switchMode('file')">File View</button>
      <button class="tab-btn" id="tab-symbol" onclick="switchMode('symbol')">Symbol Impact</button>
    </div>
    <div class="search-box">
      <input type="text" id="queryInput" placeholder="Symbol or file path..." />
      <button class="primary" onclick="runQuery()">Inspect</button>
      <button class="ghost" onclick="fitToView()">Fit</button>
    </div>
  </header>

  <div class="workspace">
    <div id="canvas-container">
      <svg id="graphSvg">
        <g id="viewport">
          <g id="edges-layer"></g>
          <g id="nodes-layer"></g>
        </g>
      </svg>
      <div class="hint">Drag to pan • Scroll to zoom • Click node to inspect / drill down</div>
    </div>

    <aside id="inspector">
      <h3 id="panelTitle">EMOCIS Graph</h3>
      <div id="panelBadge"></div>
      <div id="panelBody" style="color: var(--text-muted);">
        Memuat graf kode...
      </div>
    </aside>
  </div>

  <script>
    const vscode = acquireVsCodeApi();
    const NS = 'http://www.w3.org/2000/svg';
    let currentMode = 'project';
    let currentFile = '';
    let currentSymbol = '';
    let contentBounds = { minX: 0, minY: 0, maxX: 800, maxY: 600 };
    let panX = 0, panY = 0, scale = 1;
    let isDragging = false, dragStartX = 0, dragStartY = 0;

    const svg = document.getElementById('graphSvg');
    const viewport = document.getElementById('viewport');
    const edgesLayer = document.getElementById('edges-layer');
    const nodesLayer = document.getElementById('nodes-layer');
    const container = document.getElementById('canvas-container');

    container.addEventListener('mousedown', (e) => {
      if (e.target.closest('.node-card')) return;
      isDragging = true;
      dragStartX = e.clientX - panX;
      dragStartY = e.clientY - panY;
    });
    window.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      panX = e.clientX - dragStartX;
      panY = e.clientY - dragStartY;
      applyTransform();
    });
    window.addEventListener('mouseup', () => { isDragging = false; });
    container.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      const nextScale = Math.min(2.5, Math.max(0.2, scale * factor));
      const rect = container.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      panX = mx - (mx - panX) * (nextScale / scale);
      panY = my - (my - panY) * (nextScale / scale);
      scale = nextScale;
      applyTransform();
    }, { passive: false });

    function applyTransform() {
      viewport.setAttribute('transform', \`translate(\${panX}, \${panY}) scale(\${scale})\`);
    }

    function fitToView() {
      const cw = container.clientWidth || 800;
      const ch = container.clientHeight || 600;
      const bw = Math.max(200, contentBounds.maxX - contentBounds.minX);
      const bh = Math.max(150, contentBounds.maxY - contentBounds.minY);
      const pad = 48;
      scale = Math.min(1.15, Math.min((cw - pad) / bw, (ch - pad) / bh));
      panX = (cw - bw * scale) / 2 - contentBounds.minX * scale;
      panY = (ch - bh * scale) / 2 - contentBounds.minY * scale;
      applyTransform();
    }

    function setActiveTab(mode) {
      currentMode = mode;
      ['project', 'file', 'symbol'].forEach((m) => {
        document.getElementById('tab-' + m).classList.toggle('active', m === mode);
      });
    }

    function switchMode(mode) {
      setActiveTab(mode);
      if (mode === 'project') {
        vscode.postMessage({ command: 'loadProject' });
      } else if (mode === 'file') {
        const target = currentFile || document.getElementById('queryInput').value.trim();
        if (target) vscode.postMessage({ command: 'loadFile', filePath: target });
      } else {
        const target = currentSymbol || document.getElementById('queryInput').value.trim();
        if (target) vscode.postMessage({ command: 'search', symbol: target });
      }
    }

    function runQuery() {
      const val = document.getElementById('queryInput').value.trim();
      if (!val) {
        vscode.postMessage({ command: 'loadProject' });
        return;
      }
      if (val.includes('/') || val.includes('.') && !val.includes('::')) {
        vscode.postMessage({ command: 'loadFile', filePath: val });
      } else {
        vscode.postMessage({ command: 'search', symbol: val });
      }
    }

    document.getElementById('queryInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runQuery();
    });

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.command === 'renderProject') renderProjectGraph(msg.data);
      else if (msg.command === 'renderFile') renderFileGraph(msg.data);
      else if (msg.command === 'renderSymbol') renderSymbolGraph(msg.data);
      else if (msg.command === 'renderError') {
        document.getElementById('panelTitle').innerText = 'Error';
        document.getElementById('panelBody').innerText = msg.message || 'Unknown error';
      }
    });

    function clearCanvas() {
      edgesLayer.innerHTML = '';
      nodesLayer.innerHTML = '';
      contentBounds = { minX: 99999, minY: 99999, maxX: -99999, maxY: -99999 };
    }

    function expandBounds(x, y, w, h) {
      contentBounds.minX = Math.min(contentBounds.minX, x);
      contentBounds.minY = Math.min(contentBounds.minY, y);
      contentBounds.maxX = Math.max(contentBounds.maxX, x + w);
      contentBounds.maxY = Math.max(contentBounds.maxY, y + h);
    }

    function drawCard(x, y, w, h, title, subtitle, strokeColor, fillColor, fullTooltip, onClick) {
      expandBounds(x, y, w, h);
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('class', 'node-card');
      g.setAttribute('transform', \`translate(\${x}, \${y})\`);

      const tip = document.createElementNS(NS, 'title');
      tip.textContent = fullTooltip || title;
      g.appendChild(tip);

      const rect = document.createElementNS(NS, 'rect');
      rect.setAttribute('width', w);
      rect.setAttribute('height', h);
      rect.setAttribute('rx', '8');
      rect.setAttribute('fill', fillColor || '#172033');
      rect.setAttribute('stroke', strokeColor);
      rect.setAttribute('stroke-width', '1.8');
      g.appendChild(rect);

      const t1 = document.createElementNS(NS, 'text');
      t1.setAttribute('x', 12);
      t1.setAttribute('y', subtitle ? 20 : h / 2 + 4);
      t1.setAttribute('fill', '#f1f5f9');
      t1.setAttribute('font-size', '12');
      t1.setAttribute('font-weight', '600');
      t1.setAttribute('font-family', 'ui-monospace, monospace');
      const maxChars = Math.floor((w - 22) / 7.2);
      t1.textContent = title.length > maxChars ? title.slice(0, maxChars - 2) + '..' : title;
      g.appendChild(t1);

      if (subtitle) {
        const t2 = document.createElementNS(NS, 'text');
        t2.setAttribute('x', 12);
        t2.setAttribute('y', 36);
        t2.setAttribute('fill', '#94a3b8');
        t2.setAttribute('font-size', '10.5');
        const subChars = Math.floor((w - 22) / 6.3);
        t2.textContent = subtitle.length > subChars ? subtitle.slice(0, subChars - 2) + '..' : subtitle;
        g.appendChild(t2);
      }

      if (onClick) g.onclick = onClick;
      nodesLayer.appendChild(g);
    }

    function drawBezier(x1, y1, x2, y2, color, dashed) {
      const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', \`M \${x1} \${y1} C \${x1 + dx} \${y1}, \${x2 - dx} \${y2}, \${x2} \${y2}\`);
      path.setAttribute('class', 'edge-path');
      path.setAttribute('stroke', color);
      if (dashed) path.setAttribute('stroke-dasharray', '5,4');
      edgesLayer.appendChild(path);
    }

    function renderProjectGraph(data) {
      setActiveTab('project');
      clearCanvas();
      const files = data.files || [];
      const edges = data.edges || [];
      const cycles = data.cycles || [];

      if (files.length === 0) {
        document.getElementById('panelTitle').innerText = 'Project Map';
        document.getElementById('panelBadge').innerHTML = '<span class="badge badge-blue">Empty Index</span>';
        document.getElementById('panelBody').innerText = 'Belum ada file terindeks. Jalankan "project map" terlebih dahulu.';
        return;
      }

      // Group files by top-level directory / crate
      const groups = new Map();
      files.forEach((f) => {
        const parts = f.file.split('/');
        const group = parts.length > 1 ? parts.slice(0, Math.min(2, parts.length - 1)).join('/') : 'root';
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(f);
      });

      const pos = new Map();
      const colW = 270;
      const cardW = 225;
      const cardH = 48;
      const rowGap = 14;
      let colIdx = 0;

      for (const [groupName, groupFiles] of groups.entries()) {
        const gx = colIdx * colW;
        // Group header label
        const label = document.createElementNS(NS, 'text');
        label.setAttribute('x', gx + 4);
        label.setAttribute('y', -14);
        label.setAttribute('fill', '#94a3b8');
        label.setAttribute('font-size', '11');
        label.setAttribute('font-weight', '700');
        label.textContent = groupName.toUpperCase();
        nodesLayer.appendChild(label);
        expandBounds(gx, -28, cardW, 20);

        groupFiles.forEach((f, rIdx) => {
          const gy = rIdx * (cardH + rowGap);
          pos.set(f.file, { x: gx, y: gy });
          const baseName = f.file.split('/').pop() || f.file;
          const stroke = f.in_cycle ? '#f87171' : (f.fan_in >= 3 ? '#fbbf24' : '#38bdf8');
          const sub = \`\${f.function_count} fn • in:\${f.fan_in} out:\${f.fan_out}\`;
          drawCard(gx, gy, cardW, cardH, baseName, sub, stroke, '#172033', f.file, () => {
            vscode.postMessage({ command: 'loadFile', filePath: f.file });
          });
        });
        colIdx++;
      }

      edges.forEach((e) => {
        const from = pos.get(e.from_file);
        const to = pos.get(e.to_file);
        if (!from || !to) return;
        const color = e.in_cycle ? '#f87171' : '#475569';
        const x1 = from.x <= to.x ? from.x + cardW : from.x;
        const x2 = from.x <= to.x ? to.x : to.x + cardW;
        drawBezier(x1, from.y + cardH / 2, x2, to.y + cardH / 2, color, e.in_cycle);
      });

      fitToView();

      document.getElementById('panelTitle').innerText = 'Project Architecture Map';
      document.getElementById('panelBadge').innerHTML = cycles.length > 0
        ? \`<span class="badge badge-red">\${cycles.length} Cycle Group(s)</span>\`
        : '<span class="badge badge-green">Acyclic File Graph</span>';
      document.getElementById('panelBody').innerHTML = \`
        <div class="stat-grid">
          <div class="stat-card"><div class="stat-label">Indexed Files</div><div class="stat-value">\${files.length}</div></div>
          <div class="stat-card"><div class="stat-label">Cross-File Links</div><div class="stat-value">\${edges.length}</div></div>
        </div>
        <div class="list-block">
          <h4>Top Hub Files (Fan-In + Fan-Out)</h4>
          \${files.slice().sort((a,b) => (b.fan_in + b.fan_out) - (a.fan_in + a.fan_out)).slice(0, 8).map(f => \`
            <div class="list-item" onclick="vscode.postMessage({command:'loadFile', filePath:'\${f.file}'})">
              <span>\${f.file.split('/').pop()}</span>
              <span style="color:var(--text-muted)">\${f.fan_in}/\${f.fan_out}</span>
            </div>
          \`).join('')}
        </div>
      \`;
    }

    function renderFileGraph(data) {
      setActiveTab('file');
      clearCanvas();
      currentFile = data.file || '';
      document.getElementById('queryInput').value = currentFile;

      const types = data.types || [];
      const funcs = data.functions || [];
      const incoming = data.incoming || [];
      const outgoing = data.outgoing || [];
      const internal = data.internal_calls || [];
      const knowledge = data.knowledge || [];

      const cardW = 220;
      const cardH = 44;
      const gap = 12;

      // Center column: File contents (Types + Functions)
      const centerX = 320;
      const fnPos = new Map();
      let curY = 0;

      types.forEach((t) => {
        drawCard(centerX, curY, cardW, 40, t.name, \`\${t.kind} • L\${t.line}\`, '#818cf8', '#1e1b4b', \`\${t.kind} \${t.name}\`, () => {
          vscode.postMessage({ command: 'openLocation', file: currentFile, line: t.line });
        });
        curY += 50;
      });

      funcs.forEach((fn) => {
        const y = curY;
        fnPos.set(fn.name, { x: centerX, y });
        const vis = fn.public ? 'pub' : 'priv';
        drawCard(centerX, y, cardW, cardH, fn.name, \`\${fn.kind} • \${vis} • L\${fn.line}\`, '#4ade80', '#052e16', \`\${fn.name} (line \${fn.line})\`, () => {
          vscode.postMessage({ command: 'search', symbol: fn.name });
        });
        curY += cardH + gap;
      });

      // Internal call arcs on the left side of center column
      internal.forEach((ic) => {
        const a = fnPos.get(ic.from_fn);
        const b = fnPos.get(ic.to_fn);
        if (a && b) {
          const path = document.createElementNS(NS, 'path');
          const x = centerX;
          const y1 = a.y + cardH / 2;
          const y2 = b.y + cardH / 2;
          const arc = Math.min(55, 22 + Math.abs(y2 - y1) * 0.2);
          path.setAttribute('d', \`M \${x} \${y1} C \${x - arc} \${y1}, \${x - arc} \${y2}, \${x} \${y2}\`);
          path.setAttribute('class', 'edge-path');
          path.setAttribute('stroke', '#c084fc');
          edgesLayer.appendChild(path);
        }
      });

      // Left column: Incoming callers
      const leftX = 10;
      incoming.forEach((inc, idx) => {
        const y = idx * (cardH + gap);
        const label = \`\${inc.from_fn}\${inc.count > 1 ? ' ×' + inc.count : ''}\`;
        drawCard(leftX, y, 210, cardH, label, inc.from_file.split('/').pop(), '#38bdf8', '#172554', \`\${inc.from_file}:\${inc.line}\`, () => {
          vscode.postMessage({ command: 'loadFile', filePath: inc.from_file });
        });
        const target = fnPos.get(inc.to_fn);
        if (target) drawBezier(leftX + 210, y + cardH / 2, centerX, target.y + cardH / 2, '#38bdf8', false);
      });

      // Right column: Outgoing callees
      const rightX = 630;
      outgoing.forEach((out, idx) => {
        const y = idx * (cardH + gap);
        const label = \`\${out.to_fn}\${out.count > 1 ? ' ×' + out.count : ''}\`;
        const fileSub = out.to_file === 'external' ? 'external' : out.to_file.split('/').pop();
        drawCard(rightX, y, 220, cardH, label, fileSub, '#fbbf24', '#1f1a0d', \`\${out.to_file} :: \${out.to_fn}\`, () => {
          if (out.to_file !== 'external') {
            vscode.postMessage({ command: 'loadFile', filePath: out.to_file });
          }
        });
        const src = fnPos.get(out.from_fn);
        if (src) drawBezier(centerX + cardW, src.y + cardH / 2, rightX, y + cardH / 2, '#fbbf24', out.to_file === 'external');
      });

      fitToView();

      document.getElementById('panelTitle').innerText = currentFile.split('/').pop() || currentFile;
      document.getElementById('panelBadge').innerHTML = '<span class="badge badge-green">File Blueprint</span>';
      document.getElementById('panelBody').innerHTML = \`
        <div style="font-size:11px; word-break:break-all;">\${currentFile}</div>
        <button class="primary" onclick="vscode.postMessage({command:'openLocation', file:'\${currentFile}', line:1})">Open File in Editor</button>
        <div class="stat-grid">
          <div class="stat-card"><div class="stat-label">Types</div><div class="stat-value">\${types.length}</div></div>
          <div class="stat-card"><div class="stat-label">Functions</div><div class="stat-value">\${funcs.length}</div></div>
          <div class="stat-card"><div class="stat-label">Incoming</div><div class="stat-value">\${incoming.length}</div></div>
          <div class="stat-card"><div class="stat-label">Outgoing</div><div class="stat-value">\${outgoing.length}</div></div>
        </div>
        \${knowledge.length > 0 ? \`
          <div class="list-block">
            <h4>Engineering Memory (\${knowledge.length})</h4>
            \${knowledge.slice(0, 6).map(k => \`
              <div class="list-item" onclick="vscode.postMessage({command:'openLocation', file:'\${currentFile}', line:\${k.line || 1}})">
                <span>\${k.title}</span>
                <span style="color:var(--accent-amber)">\${k.knowledge_type}</span>
              </div>
            \`).join('')}
          </div>
        \` : ''}
      \`;
    }

    function renderSymbolGraph(data) {
      setActiveTab('symbol');
      clearCanvas();
      const target = data.target || { name: 'unknown' };
      const callers = data.callers || [];
      const callees = data.callees || [];
      currentSymbol = target.name;
      if (target.file) currentFile = target.file;
      document.getElementById('queryInput').value = target.name;

      const cardW = 215;
      const cardH = 44;
      const gap = 12;
      const maxRows = Math.max(1, callers.length, callees.length);
      const totalH = maxRows * (cardH + gap);
      const centerX = 320;
      const centerY = Math.max(20, totalH / 2 - cardH / 2);

      // Edges behind nodes
      callers.forEach((c, idx) => {
        const y = idx * (cardH + gap);
        drawBezier(225, y + cardH / 2, centerX, centerY + cardH / 2, '#38bdf8', false);
      });
      callees.forEach((c, idx) => {
        const y = idx * (cardH + gap);
        drawBezier(centerX + cardW, centerY + cardH / 2, 630, y + cardH / 2, '#4ade80', false);
      });

      // Target card
      drawCard(
        centerX,
        centerY,
        cardW,
        cardH,
        target.name,
        target.file ? \`\${target.file.split('/').pop()}:\${target.line || 1}\` : target.kind,
        '#c084fc',
        '#2e1065',
        \`\${target.name} (\${target.file || 'unknown'})\`,
        () => {
          if (target.file) vscode.postMessage({ command: 'openLocation', file: target.file, line: target.line || 1 });
        }
      );

      // Callers (left)
      callers.forEach((c, idx) => {
        const y = idx * (cardH + gap);
        const label = \`\${c.name}\${c.count > 1 ? ' ×' + c.count : ''}\`;
        const sub = c.file ? \`\${c.file.split('/').pop()}:\${c.line || 1}\` : c.kind;
        drawCard(10, y, cardW, cardH, label, sub, '#38bdf8', '#172554', c.name, () => {
          vscode.postMessage({ command: 'search', symbol: c.name });
        });
      });

      // Callees (right)
      callees.forEach((c, idx) => {
        const y = idx * (cardH + gap);
        const label = \`\${c.name}\${c.count > 1 ? ' ×' + c.count : ''}\`;
        const sub = c.file ? \`\${c.file.split('/').pop()}:\${c.line || 1}\` : c.kind;
        drawCard(630, y, cardW, cardH, label, sub, '#4ade80', '#052e16', c.name, () => {
          vscode.postMessage({ command: 'search', symbol: c.name });
        });
      });

      fitToView();

      document.getElementById('panelTitle').innerText = target.name;
      document.getElementById('panelBadge').innerHTML = '<span class="badge badge-purple">Symbol Impact</span>';
      document.getElementById('panelBody').innerHTML = \`
        \${target.file ? \`<button class="primary" onclick="vscode.postMessage({command:'openLocation', file:'\${target.file}', line:\${target.line || 1}})">Open in Editor (\${target.file.split('/').pop()}:\${target.line || 1})</button>\` : ''}
        \${target.file ? \`<button class="ghost" onclick="vscode.postMessage({command:'loadFile', filePath:'\${target.file}'})">View Containing File</button>\` : ''}
        <div class="stat-grid">
          <div class="stat-card"><div class="stat-label">Callers</div><div class="stat-value">\${callers.length}</div></div>
          <div class="stat-card"><div class="stat-label">Callees</div><div class="stat-value">\${callees.length}</div></div>
          <div class="stat-card"><div class="stat-label">Impact Radius</div><div class="stat-value">\${data.impact_radius ?? 0}</div></div>
        </div>
        <p style="font-size:11.5px; color:var(--text-muted); margin:4px 0 0 0;">
          Menampilkan relasi unik pada graf statis parsial. Klik node untuk berpindah fokus.
        </p>
      \`;
    }
  </script>
</body>
</html>`;
  }
}
