// 哈利波特全集人物關係圖 — app.js (v1.0 · 2026-12-23)
(() => {
  const { FACTIONS, REL_TYPES, BOOKS, CHARACTERS, RELATIONSHIPS } = window.HP_DATA;

// =========================================================================
  // 4. APPLICATION STATE
  // =========================================================================
  const charById = new Map(CHARACTERS.map(c => [c.id, c]));

  const state = {
    activeFaction: 'all',
    activeRelTypes: new Set(Object.keys(REL_TYPES)),
    activeBook: 0,
    layoutMode: 'cluster', // 'cluster' | 'force' | 'radial'
    selectedId: null,
    showEdgeLabels: false,
    coreOnly: false,
    pathFrom: 'harry',
    pathTo: 'voldemort',
    activePathNodes: new Set(),
    activePathEdges: new Set(),
    sidebarOpenMobile: false
  };

  // =========================================================================
  // 5. DOM REFERENCES
  // =========================================================================
  const svg = d3.select('#graph-svg');
  const containerEl = document.getElementById('graph-container');
  const tooltipEl = document.getElementById('tooltip');
  const statsBadge = document.getElementById('stats-badge');
  const searchInput = document.getElementById('search-input');
  const searchDropdown = document.getElementById('search-dropdown');
  const btnClearSearch = document.getElementById('btn-clear-search');
  const leftSidebar = document.getElementById('left-sidebar');
  const detailDrawer = document.getElementById('detail-drawer');
  const detailContent = document.getElementById('detail-content');
  const pathFromSel = document.getElementById('path-from');
  const pathToSel = document.getElementById('path-to');
  const pathResultEl = document.getElementById('path-result');
  const btnClearPath = document.getElementById('btn-clear-path');
  const bookLabelEl = document.getElementById('book-label');

  // =========================================================================
  // 6. SVG LAYERS & ZOOM SETUP
  // =========================================================================
  const defs = svg.append('defs');

  // Glow filter for selected / path nodes
  const glowFilter = defs.append('filter')
    .attr('id', 'node-glow')
    .attr('x', '-50%').attr('y', '-50%')
    .attr('width', '200%').attr('height', '200%');
  glowFilter.append('feGaussianBlur').attr('stdDeviation', '4').attr('result', 'coloredBlur');
  const feMerge = glowFilter.append('feMerge');
  feMerge.append('feMergeNode').attr('in', 'coloredBlur');
  feMerge.append('feMergeNode').attr('in', 'SourceGraphic');

  const zoomLayer = svg.append('g').attr('class', 'zoom-layer');
  const clusterGuidesLayer = zoomLayer.append('g').attr('class', 'cluster-guides');
  const edgeLayer = zoomLayer.append('g').attr('class', 'edges-layer');
  const edgeLabelLayer = zoomLayer.append('g').attr('class', 'edge-labels-layer');
  const nodeLayer = zoomLayer.append('g').attr('class', 'nodes-layer');

  let currentTransform = d3.zoomIdentity;
  const zoomBehavior = d3.zoom()
    .scaleExtent([0.28, 3.2])
    .on('zoom', (event) => {
      currentTransform = event.transform;
      zoomLayer.attr('transform', event.transform);
    });

  svg.call(zoomBehavior);

  // Clicking empty background clears selection
  svg.on('click', (event) => {
    if (event.target === svg.node()) {
      selectCharacter(null);
    }
  });

  // =========================================================================
  // 7. HELPER FUNCTIONS
  // =========================================================================
  function getNodeRadius(d) {
    if (d.tier === 1) return 19;
    if (d.tier === 2) return 13.5;
    return 9.5;
  }

  function getEdgeKey(e) {
    const s = typeof e.source === 'object' ? e.source.id : e.source;
    const t = typeof e.target === 'object' ? e.target.id : e.target;
    return `${s}__${t}__${e.type}__${e.label}`;
  }

  function getFilteredData() {
    const nodes = CHARACTERS.filter(c => {
      if (state.activeFaction !== 'all' && c.faction !== state.activeFaction) return false;
      if (state.activeBook > 0 && !c.books.includes(state.activeBook)) return false;
      if (state.coreOnly && c.tier === 3) return false;
      return true;
    }).map(c => Object.assign({}, c));

    const nodeSet = new Set(nodes.map(n => n.id));
    const links = RELATIONSHIPS.filter(r => {
      if (!state.activeRelTypes.has(r.type)) return false;
      return nodeSet.has(r.source) && nodeSet.has(r.target);
    }).map(r => Object.assign({}, r, { _key: `${r.source}__${r.target}__${r.type}__${r.label}` }));

    // Compute parallel edge curvature offset when two nodes share multiple edges
    const pairCount = new Map();
    links.forEach(l => {
      const pairKey = [l.source, l.target].sort().join('--');
      const idx = pairCount.get(pairKey) || 0;
      pairCount.set(pairKey, idx + 1);
      l._pairIdx = idx;
      l._pairKey = pairKey;
    });
    links.forEach(l => {
      l._pairTotal = pairCount.get(l._pairKey) || 1;
    });

    return { nodes, links };
  }

  // Keep persistent coordinates across filter updates so the graph doesn't jump wildly
  const posCache = new Map();

  let simulation = null;
  let activeNodes = [];
  let activeLinks = [];
  let linkSel = null;
  let edgeLabelSel = null;
  let nodeSel = null;

  function getCanvasSize() {
    const rect = containerEl.getBoundingClientRect();
    return {
      width: Math.max(rect.width || 900, 360),
      height: Math.max(rect.height || 640, 360)
    };
  }

  // =========================================================================
  // 8. GRAPH RENDERING & SIMULATION
  // =========================================================================
  function renderGraph(initialSyncTick = false) {
    const { width, height } = getCanvasSize();
    const { nodes, links } = getFilteredData();

    // Restore cached positions or seed near cluster center
    nodes.forEach((n, idx) => {
      const cached = posCache.get(n.id);
      if (cached) {
        n.x = cached.x;
        n.y = cached.y;
      } else {
        const cl = FACTIONS[n.faction].cluster;
        const angle = (idx * 2.39996) % (Math.PI * 2);
        const r = 40 + (idx % 7) * 18;
        n.x = cl[0] * width + Math.cos(angle) * r;
        n.y = cl[1] * height + Math.sin(angle) * r;
      }
      n.fx = null;
      n.fy = null;
    });

    activeNodes = nodes;
    activeLinks = links;

    // Update stats badge
    statsBadge.textContent = `${nodes.length} 位角色 · ${links.length} 條關係`;

    // Clear previous simulation
    if (simulation) simulation.stop();

    // Cluster background guides
    clusterGuidesLayer.selectAll('*').remove();
    if (state.layoutMode === 'cluster' && state.activeFaction === 'all') {
      const factionList = Object.values(FACTIONS);
      const guideG = clusterGuidesLayer.selectAll('g.cluster-guide')
        .data(factionList, d => d.id)
        .enter().append('g')
        .attr('class', 'cluster-guide')
        .attr('transform', d => `translate(${d.cluster[0] * width}, ${d.cluster[1] * height})`);

      const guideR = Math.min(width, height) * 0.21;
      guideG.append('circle')
        .attr('r', guideR)
        .attr('fill', d => d.color)
        .attr('fill-opacity', 0.04)
        .attr('stroke', d => d.color)
        .attr('stroke-opacity', 0.16)
        .attr('stroke-dasharray', '5,5');

      guideG.append('text')
        .attr('y', -guideR - 10)
        .attr('text-anchor', 'middle')
        .attr('fill', d => d.color)
        .attr('fill-opacity', 0.85)
        .attr('font-size', '12.5px')
        .attr('font-weight', '700')
        .text(d => d.label);
    }

    // Radial rings guide
    if (state.layoutMode === 'radial') {
      const cx = width / 2;
      const cy = height / 2;
      const r1 = Math.min(width, height) * 0.24;
      const r2 = Math.min(width, height) * 0.42;
      [r1, r2].forEach((r, i) => {
        clusterGuidesLayer.append('circle')
          .attr('cx', cx).attr('cy', cy).attr('r', r)
          .attr('fill', 'none')
          .attr('stroke', '#d4af37')
          .attr('stroke-opacity', i === 0 ? 0.22 : 0.12)
          .attr('stroke-dasharray', '5,5');
      });
    }

    // Render edges (paths so parallel edges curve cleanly)
    linkSel = edgeLayer.selectAll('path.edge-line')
      .data(links, d => d._key);
    linkSel.exit().remove();
    const linkEnter = linkSel.enter().append('path')
      .attr('class', 'edge-line')
      .attr('fill', 'none')
      .attr('stroke', d => REL_TYPES[d.type].color)
      .attr('stroke-dasharray', d => REL_TYPES[d.type].dash || null)
      .attr('stroke-width', 1.4)
      .attr('stroke-opacity', 0.34);
    linkSel = linkEnter.merge(linkSel);

    // Render edge labels
    edgeLabelSel = edgeLabelLayer.selectAll('g.edge-label-g')
      .data(links, d => d._key);
    edgeLabelSel.exit().remove();
    const edgeLabelEnter = edgeLabelSel.enter().append('g')
      .attr('class', 'edge-label-g')
      .style('pointer-events', 'none')
      .style('opacity', 0);
    edgeLabelEnter.append('rect').attr('class', 'edge-label-bg');
    edgeLabelEnter.append('text')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'central')
      .attr('font-size', '9.5px')
      .attr('fill', d => REL_TYPES[d.type].color)
      .text(d => d.label);
    edgeLabelSel = edgeLabelEnter.merge(edgeLabelSel);

    // Measure label boxes once
    edgeLabelSel.each(function() {
      const g = d3.select(this);
      const t = g.select('text').node();
      if (!t) return;
      const bbox = t.getBBox();
      g.select('rect')
        .attr('x', bbox.x - 4)
        .attr('y', bbox.y - 2)
        .attr('width', bbox.width + 8)
        .attr('height', bbox.height + 4);
    });

    // Render nodes
    nodeSel = nodeLayer.selectAll('g.node-group')
      .data(nodes, d => d.id);
    nodeSel.exit().remove();

    const nodeEnter = nodeSel.enter().append('g')
      .attr('class', 'node-group')
      .on('click', (event, d) => {
        event.stopPropagation();
        dismissHint();
        selectCharacter(d.id);
      })
      .on('mouseenter', (event, d) => showTooltip(event, d))
      .on('mousemove', (event) => moveTooltip(event))
      .on('mouseleave', () => hideTooltip())
      .call(d3.drag()
        .on('start', (event, d) => {
          if (!event.active && simulation) simulation.alphaTarget(0.25).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on('drag', (event, d) => {
          d.fx = event.x;
          d.fy = event.y;
        })
        .on('end', (event, d) => {
          if (!event.active && simulation) simulation.alphaTarget(0);
          if (state.layoutMode !== 'radial') {
            d.fx = null;
            d.fy = null;
          }
        })
      );

    // Outer pulse ring (shown only on selected node)
    nodeEnter.append('circle')
      .attr('class', 'selected-pulse hidden pulse-ring')
      .attr('r', d => getNodeRadius(d) + 5)
      .attr('fill', 'none')
      .attr('stroke', '#f3d778')
      .attr('stroke-width', 2);

    // Main node circle
    nodeEnter.append('circle')
      .attr('class', 'node-circle')
      .attr('r', d => getNodeRadius(d))
      .attr('fill', d => FACTIONS[d.faction].color)
      .attr('fill-opacity', d => d.tier === 1 ? 0.95 : (d.tier === 2 ? 0.85 : 0.72))
      .attr('stroke', d => d.tier === 1 ? '#f3d778' : '#0f172a')
      .attr('stroke-width', d => d.tier === 1 ? 2.5 : 1.5);

    // Short initial/monogram inside tier 1 & 2 circles
    nodeEnter.append('text')
      .attr('class', 'node-initial')
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'central')
      .attr('fill', '#ffffff')
      .attr('font-weight', '700')
      .attr('font-size', d => d.tier === 1 ? '11px' : '9px')
      .text(d => d.tier <= 2 ? d.name.charAt(0) : '');

    // Character name label below circle
    nodeEnter.append('text')
      .attr('class', 'node-label')
      .attr('y', d => getNodeRadius(d) + 12)
      .attr('text-anchor', 'middle')
      .attr('fill', d => d.tier === 1 ? '#fef3c7' : '#e2e8f0')
      .attr('font-size', d => d.tier === 1 ? '12px' : (d.tier === 2 ? '10.5px' : '9.5px'))
      .attr('font-weight', d => d.tier === 1 ? '700' : (d.tier === 2 ? '600' : '400'))
      .style('text-shadow', '0 1px 4px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.85)')
      .text(d => d.name);

    nodeSel = nodeEnter.merge(nodeSel);

    // Configure D3 Simulation based on layoutMode
    simulation = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).id(d => d.id).distance(d => {
        if (state.layoutMode === 'cluster') return 92;
        return d.type === 'family' ? 88 : 118;
      }).strength(state.layoutMode === 'radial' ? 0.08 : 0.25))
      .force('charge', d3.forceManyBody().strength(state.layoutMode === 'cluster' ? -240 : -340))
      .force('collision', d3.forceCollide().radius(d => getNodeRadius(d) + 34).iterations(3));

    if (state.layoutMode === 'cluster') {
      simulation
        .force('x', d3.forceX(d => {
          if (state.activeFaction !== 'all') return width / 2;
          return FACTIONS[d.faction].cluster[0] * width;
        }).strength(0.38))
        .force('y', d3.forceY(d => {
          if (state.activeFaction !== 'all') return height / 2;
          return FACTIONS[d.faction].cluster[1] * height;
        }).strength(0.38));
    } else if (state.layoutMode === 'force') {
      simulation
        .force('center', d3.forceCenter(width / 2, height / 2))
        .force('x', d3.forceX(width / 2).strength(0.045))
        .force('y', d3.forceY(height / 2).strength(0.045));
    } else if (state.layoutMode === 'radial') {
      applyRadialPositions(nodes, links, width, height);
    }

    simulation.on('tick', updatePositions);

    if (initialSyncTick) {
      simulation.stop();
      for (let i = 0; i < 140; i++) simulation.tick();
      updatePositions();
      simulation.alpha(0.15).restart();
    }

    applyHighlightState();
  }

  function applyRadialPositions(nodes, links, width, height) {
    const cx = width / 2;
    const cy = height / 2;
    const centerId = (state.selectedId && nodes.some(n => n.id === state.selectedId))
      ? state.selectedId
      : (nodes.some(n => n.id === 'harry') ? 'harry' : (nodes[0] && nodes[0].id));

    if (!centerId) return;

    // BFS distance from centerId
    const adj = new Map();
    nodes.forEach(n => adj.set(n.id, new Set()));
    links.forEach(l => {
      const s = typeof l.source === 'object' ? l.source.id : l.source;
      const t = typeof l.target === 'object' ? l.target.id : l.target;
      if (adj.has(s) && adj.has(t)) {
        adj.get(s).add(t);
        adj.get(t).add(s);
      }
    });

    const dist = new Map([[centerId, 0]]);
    const queue = [centerId];
    while (queue.length > 0) {
      const u = queue.shift();
      const d = dist.get(u);
      for (const v of adj.get(u) || []) {
        if (!dist.has(v)) {
          dist.set(v, d + 1);
          queue.push(v);
        }
      }
    }

    const rings = { 0: [], 1: [], 2: [], 3: [] };
    nodes.forEach(n => {
      const d = dist.has(n.id) ? Math.min(dist.get(n.id), 3) : 3;
      rings[d].push(n);
    });

    const baseR = Math.min(width, height);
    const radii = { 0: 0, 1: baseR * 0.24, 2: baseR * 0.42, 3: baseR * 0.58 };

    Object.entries(rings).forEach(([ringIdx, list]) => {
      const r = radii[ringIdx];
      list.forEach((n, i) => {
        if (Number(ringIdx) === 0) {
          n.fx = cx;
          n.fy = cy;
          n.x = cx;
          n.y = cy;
        } else {
          const angle = (i / Math.max(list.length, 1)) * Math.PI * 2 - Math.PI / 2;
          const tx = cx + Math.cos(angle) * r;
          const ty = cy + Math.sin(angle) * r;
          n.fx = tx;
          n.fy = ty;
          n.x = tx;
          n.y = ty;
        }
      });
    });
  }

  function computeEdgePath(d) {
    const sx = d.source.x, sy = d.source.y;
    const tx = d.target.x, ty = d.target.y;
    if (d._pairTotal === 1) {
      return { path: `M${sx},${sy}L${tx},${ty}`, mx: (sx + tx) / 2, my: (sy + ty) / 2 };
    }
    const dx = tx - sx, dy = ty - sy;
    const dist = Math.hypot(dx, dy) || 1;
    const offset = (d._pairIdx - (d._pairTotal - 1) / 2) * 28;
    const cx = (sx + tx) / 2 - (dy / dist) * offset;
    const cy = (sy + ty) / 2 + (dx / dist) * offset;
    return {
      path: `M${sx},${sy}Q${cx},${cy} ${tx},${ty}`,
      mx: 0.25 * sx + 0.5 * cx + 0.25 * tx,
      my: 0.25 * sy + 0.5 * cy + 0.25 * ty
    };
  }

  function updatePositions() {
    if (!linkSel || !nodeSel) return;

    linkSel.each(function(d) {
      const geom = computeEdgePath(d);
      d._mx = geom.mx;
      d._my = geom.my;
      d3.select(this).attr('d', geom.path);
    });

    edgeLabelSel.attr('transform', d => `translate(${d._mx || 0}, ${d._my || 0})`);

    nodeSel.attr('transform', d => {
      posCache.set(d.id, { x: d.x, y: d.y });
      return `translate(${d.x}, ${d.y})`;
    });
  }

  // =========================================================================
  // 9. HIGHLIGHTING, SELECTION & DETAIL DRAWER
  // =========================================================================
  function applyHighlightState() {
    if (!nodeSel || !linkSel || !edgeLabelSel) return;

    const hasPath = state.activePathNodes.size > 0;
    const selId = state.selectedId;

    // 1-hop neighbors of selectedId
    const neighborSet = new Set();
    if (selId) {
      neighborSet.add(selId);
      activeLinks.forEach(l => {
        const s = typeof l.source === 'object' ? l.source.id : l.source;
        const t = typeof l.target === 'object' ? l.target.id : l.target;
        if (s === selId) neighborSet.add(t);
        if (t === selId) neighborSet.add(s);
      });
    }

    nodeSel.each(function(d) {
      const g = d3.select(this);
      let opacity = 1;
      let isHighlighted = false;

      if (hasPath) {
        isHighlighted = state.activePathNodes.has(d.id);
        opacity = isHighlighted ? 1 : 0.14;
      } else if (selId) {
        isHighlighted = neighborSet.has(d.id);
        opacity = isHighlighted ? 1 : 0.16;
      }

      g.style('opacity', opacity);
      g.select('.selected-pulse').classed('hidden', d.id !== selId);
      g.select('.node-circle')
        .attr('filter', (d.id === selId || (hasPath && isHighlighted)) ? 'url(#node-glow)' : null)
        .attr('stroke', d.id === selId ? '#fef08a' : (hasPath && isHighlighted ? '#f5c542' : (d.tier === 1 ? '#f3d778' : '#0f172a')))
        .attr('stroke-width', d.id === selId ? 3.2 : (hasPath && isHighlighted ? 2.6 : (d.tier === 1 ? 2.5 : 1.5)));
    });

    linkSel.each(function(d) {
      const s = typeof d.source === 'object' ? d.source.id : d.source;
      const t = typeof d.target === 'object' ? d.target.id : d.target;
      let opacity = 0.34;
      let width = 1.4;

      if (hasPath) {
        const onPath = state.activePathEdges.has(d._key);
        opacity = onPath ? 0.96 : 0.05;
        width = onPath ? 3.2 : 1;
      } else if (selId) {
        const connected = (s === selId || t === selId);
        opacity = connected ? 0.92 : 0.05;
        width = connected ? 2.4 : 1;
      }

      d3.select(this)
        .attr('stroke-opacity', opacity)
        .attr('stroke-width', width);
    });

    edgeLabelSel.style('opacity', d => {
      const s = typeof d.source === 'object' ? d.source.id : d.source;
      const t = typeof d.target === 'object' ? d.target.id : d.target;
      if (hasPath) return state.activePathEdges.has(d._key) ? 1 : 0;
      if (selId) return (s === selId || t === selId) ? 1 : 0;
      return state.showEdgeLabels ? 0.85 : 0;
    });
  }

  function selectCharacter(id, panToNode = false) {
    state.selectedId = id;
    if (id && state.layoutMode === 'radial') {
      renderGraph(false);
    } else {
      applyHighlightState();
    }

    if (!id) {
      detailDrawer.classList.add('translate-x-full');
      return;
    }

    const ch = charById.get(id);
    if (!ch) return;

    renderDetailDrawer(ch);
    detailDrawer.classList.remove('translate-x-full');

    if (panToNode) {
      const nodeObj = activeNodes.find(n => n.id === id);
      if (nodeObj) centerOnPoint(nodeObj.x, nodeObj.y, 1.35);
    }
  }

  function renderDetailDrawer(ch) {
    const fac = FACTIONS[ch.faction];

    // Gather all canonical relationships for this character
    const rels = RELATIONSHIPS.filter(r => r.source === ch.id || r.target === ch.id).map(r => {
      const otherId = r.source === ch.id ? r.target : r.source;
      return {
        other: charById.get(otherId),
        type: r.type,
        label: r.label
      };
    }).filter(r => r.other);

    // Group relationships by type
    const grouped = {};
    rels.forEach(r => {
      if (!grouped[r.type]) grouped[r.type] = [];
      grouped[r.type].push(r);
    });

    const booksHtml = [1,2,3,4,5,6,7].map(b => {
      const active = ch.books.includes(b);
      return `<span class="w-6 h-6 rounded-md text-[11px] font-semibold flex items-center justify-center border ${
        active
          ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
          : 'bg-slate-900/50 text-slate-600 border-slate-800'
      }">${b}</span>`;
    }).join('');

    const relGroupsHtml = Object.entries(grouped).map(([typeKey, list]) => {
      const rt = REL_TYPES[typeKey];
      const items = list.map(item => `
        <button type="button" data-jump-id="${item.other.id}"
          class="jump-char-btn w-full text-left px-2.5 py-2 rounded-lg bg-slate-900/70 hover:bg-slate-800/90 border border-slate-800/90 hover:border-amber-400/40 transition flex items-center justify-between gap-2 group">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full shrink-0" style="background:${FACTIONS[item.other.faction].color}"></span>
              <span class="text-xs font-semibold text-slate-100 group-hover:text-amber-200 truncate">${item.other.name}</span>
            </div>
            <div class="text-[11px] text-slate-400 truncate mt-0.5">${item.label}</div>
          </div>
          <i data-lucide="chevron-right" class="w-3.5 h-3.5 text-slate-500 group-hover:text-amber-300 shrink-0"></i>
        </button>
      `).join('');

      return `
        <div class="space-y-1.5">
          <div class="flex items-center gap-1.5 text-[11px] font-semibold" style="color:${rt.color}">
            <span class="w-2.5 h-0.5 inline-block" style="background:${rt.color}"></span>
            <span>${rt.label} (${list.length})</span>
          </div>
          <div class="space-y-1">${items}</div>
        </div>
      `;
    }).join('');

    detailContent.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold mb-1.5 border"
            style="background:${fac.color}22; color:${fac.color}; border-color:${fac.color}55">
            <span class="w-1.5 h-1.5 rounded-full" style="background:${fac.color}"></span>
            ${fac.label}
          </div>
          <h2 class="font-serif-title text-xl font-bold text-amber-100 leading-tight">${ch.name}</h2>
          <p class="text-xs text-slate-400 mt-0.5">${ch.en}</p>
          ${ch.alias ? `<p class="text-[11px] text-amber-300/85 mt-1">稱號：${ch.alias}</p>` : ''}
        </div>
        <button id="btn-close-drawer" type="button" title="關閉面板"
          class="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition shrink-0">
          <i data-lucide="x" class="w-4 h-4"></i>
        </button>
      </div>

      <!-- Key Metadata Grid -->
      <div class="grid grid-cols-3 gap-2 text-center">
        <div class="bg-slate-900/75 border border-slate-800 rounded-xl p-2">
          <div class="text-[10px] text-slate-400">學院／所屬</div>
          <div class="text-xs font-semibold text-slate-100 mt-0.5 truncate" title="${ch.house}">${ch.house}</div>
        </div>
        <div class="bg-slate-900/75 border border-slate-800 rounded-xl p-2">
          <div class="text-[10px] text-slate-400">血統</div>
          <div class="text-xs font-semibold text-slate-100 mt-0.5 truncate" title="${ch.blood}">${ch.blood}</div>
        </div>
        <div class="bg-slate-900/75 border border-slate-800 rounded-xl p-2">
          <div class="text-[10px] text-slate-400">終戰狀態</div>
          <div class="text-xs font-semibold ${ch.status.includes('存活') ? 'text-emerald-300' : 'text-rose-300'} mt-0.5 truncate" title="${ch.status}">${ch.status}</div>
        </div>
      </div>

      <!-- Bio -->
      <div class="bg-slate-900/60 border border-slate-800/90 rounded-xl p-3">
        <div class="text-[11px] font-semibold text-amber-300/90 mb-1">人物誌</div>
        <p class="text-xs text-slate-200 leading-relaxed">${ch.bio}</p>
      </div>

      <!-- Book Appearances -->
      <div>
        <div class="text-[11px] font-semibold text-slate-400 mb-1.5">主要登場集數（第 1–7 集）</div>
        <div class="flex items-center gap-1.5">${booksHtml}</div>
      </div>

      <!-- Quick Actions -->
      <div class="grid grid-cols-2 gap-2">
        <button id="btn-radial-focus" type="button"
          class="py-2 px-2.5 rounded-lg text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 transition flex items-center justify-center gap-1.5">
          <i data-lucide="target" class="w-3.5 h-3.5"></i> 放射聚焦展開
        </button>
        <button id="btn-set-path-from" type="button"
          class="py-2 px-2.5 rounded-lg text-xs font-medium bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 border border-slate-700 transition flex items-center justify-center gap-1.5">
          <i data-lucide="route" class="w-3.5 h-3.5"></i> 設為路徑起點
        </button>
      </div>

      <!-- Connected Characters -->
      <div class="pt-3 border-t border-slate-800/90 space-y-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold text-amber-200">所有關聯人物 (${rels.length})</span>
          <span class="text-[10px] text-slate-400">點擊直接跳轉</span>
        </div>
        ${relGroupsHtml || '<p class="text-xs text-slate-500">暫無關聯紀錄</p>'}
      </div>
    `;

    lucide.createIcons({ root: detailContent });

    document.getElementById('btn-close-drawer').addEventListener('click', () => selectCharacter(null));
    document.getElementById('btn-radial-focus').addEventListener('click', () => {
      setLayoutMode('radial');
      const nodeObj = activeNodes.find(n => n.id === ch.id);
      if (nodeObj) centerOnPoint(nodeObj.x, nodeObj.y, 1.05);
    });
    document.getElementById('btn-set-path-from').addEventListener('click', () => {
      state.pathFrom = ch.id;
      pathFromSel.value = ch.id;
      if (window.innerWidth < 768) toggleSidebar(true);
      findShortestPath();
    });

    detailContent.querySelectorAll('.jump-char-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-jump-id');
        // Ensure target is visible; if hidden by filter, reset faction/book filter
        if (!activeNodes.some(n => n.id === targetId)) {
          state.activeFaction = 'all';
          state.activeBook = 0;
          state.coreOnly = false;
          document.getElementById('toggle-core-only').checked = false;
          syncFilterUI();
          renderGraph(false);
        }
        selectCharacter(targetId, true);
      });
    });
  }

  // =========================================================================
  // 10. TOOLTIP
  // =========================================================================
  function showTooltip(event, d) {
    const fac = FACTIONS[d.faction];
    const deg = activeLinks.filter(l => {
      const s = typeof l.source === 'object' ? l.source.id : l.source;
      const t = typeof l.target === 'object' ? l.target.id : l.target;
      return s === d.id || t === d.id;
    }).length;

    tooltipEl.innerHTML = `
      <div class="flex items-center gap-1.5 mb-0.5">
        <span class="w-2 h-2 rounded-full" style="background:${fac.color}"></span>
        <span class="font-bold text-amber-100">${d.name}</span>
        <span class="text-[10px] text-slate-400">(${deg} 條連線)</span>
      </div>
      <div class="text-[11px] text-slate-400">${d.en} · ${d.house}</div>
      <div class="text-[11px] text-slate-300 mt-1 line-clamp-2">${d.bio}</div>
    `;
    tooltipEl.classList.remove('hidden');
    moveTooltip(event);
  }

  function moveTooltip(event) {
    const pad = 14;
    let x = event.clientX + pad;
    let y = event.clientY + pad;
    const w = tooltipEl.offsetWidth || 240;
    const h = tooltipEl.offsetHeight || 80;
    if (x + w > window.innerWidth - 10) x = event.clientX - w - pad;
    if (y + h > window.innerHeight - 10) y = event.clientY - h - pad;
    tooltipEl.style.left = `${x}px`;
    tooltipEl.style.top = `${y}px`;
  }

  function hideTooltip() {
    tooltipEl.classList.add('hidden');
  }

  // =========================================================================
  // 11. SHORTEST PATH FINDER (BFS)
  // =========================================================================
  function findShortestPath() {
    const start = pathFromSel.value;
    const end = pathToSel.value;
    state.pathFrom = start;
    state.pathTo = end;

    if (!start || !end) return;
    if (start === end) {
      clearPath();
      pathResultEl.classList.remove('hidden');
      pathResultEl.innerHTML = `<p class="text-amber-300">起點與終點為同一角色，請選擇兩位不同角色。</p>`;
      return;
    }

    // Build adjacency list over currently visible edges
    const adj = new Map();
    activeLinks.forEach(l => {
      const s = typeof l.source === 'object' ? l.source.id : l.source;
      const t = typeof l.target === 'object' ? l.target.id : l.target;
      if (!adj.has(s)) adj.set(s, []);
      if (!adj.has(t)) adj.set(t, []);
      adj.get(s).push({ next: t, edge: l });
      adj.get(t).push({ next: s, edge: l });
    });

    const visited = new Set([start]);
    const parent = new Map();
    const queue = [start];
    let found = false;

    while (queue.length > 0) {
      const curr = queue.shift();
      if (curr === end) { found = true; break; }
      for (const step of adj.get(curr) || []) {
        if (!visited.has(step.next)) {
          visited.add(step.next);
          parent.set(step.next, { prev: curr, edge: step.edge });
          queue.push(step.next);
        }
      }
    }

    state.activePathNodes.clear();
    state.activePathEdges.clear();
    pathResultEl.classList.remove('hidden');

    if (!found) {
      btnClearPath.classList.remove('hidden');
      pathResultEl.innerHTML = `<p class="text-rose-300">在目前篩選條件下找不到連線路徑，可嘗試開啟所有陣營與關係類型。</p>`;
      applyHighlightState();
      return;
    }

    // Reconstruct path
    const chain = [];
    let cur = end;
    state.activePathNodes.add(cur);
    while (cur !== start) {
      const p = parent.get(cur);
      state.activePathNodes.add(p.prev);
      state.activePathEdges.add(p.edge._key);
      chain.unshift({ from: p.prev, to: cur, edge: p.edge });
      cur = p.prev;
    }

    btnClearPath.classList.remove('hidden');
    state.selectedId = null;
    detailDrawer.classList.add('translate-x-full');
    applyHighlightState();

    const stepsHtml = chain.map((step, i) => {
      const c1 = charById.get(step.from);
      const c2 = charById.get(step.to);
      const rt = REL_TYPES[step.edge.type];
      return `
        <div class="flex flex-col bg-slate-950/70 rounded-lg p-2 border border-slate-800/80">
          <div class="flex items-center justify-between text-[11px]">
            <span class="font-semibold text-amber-100">${i + 1}. ${c1.name} → ${c2.name}</span>
          </div>
          <div class="text-[10px] mt-0.5" style="color:${rt.color}">${rt.label}：${step.edge.label}</div>
        </div>
      `;
    }).join('');

    pathResultEl.innerHTML = `
      <div class="text-[11px] font-semibold text-emerald-300">找到 ${chain.length} 步關係鏈：</div>
      <div class="space-y-1.5 max-h-44 overflow-y-auto pr-1">${stepsHtml}</div>
    `;
  }

  function clearPath() {
    state.activePathNodes.clear();
    state.activePathEdges.clear();
    btnClearPath.classList.add('hidden');
    pathResultEl.classList.add('hidden');
    pathResultEl.innerHTML = '';
    applyHighlightState();
  }

  // =========================================================================
  // 12. ZOOM & VIEWPORT HELPERS
  // =========================================================================
  function centerOnPoint(x, y, scale = 1.25) {
    const { width, height } = getCanvasSize();
    const t = d3.zoomIdentity.translate(width / 2 - x * scale, height / 2 - y * scale).scale(scale);
    svg.transition().duration(480).call(zoomBehavior.transform, t);
  }

  function fitToScreen() {
    if (!activeNodes.length) return;
    const { width, height } = getCanvasSize();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    activeNodes.forEach(n => {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    });
    const dx = Math.max(maxX - minX + 120, 200);
    const dy = Math.max(maxY - minY + 120, 200);
    const scale = Math.min(Math.max(Math.min(width / dx, height / dy) * 0.9, 0.35), 1.4);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const t = d3.zoomIdentity.translate(width / 2 - cx * scale, height / 2 - cy * scale).scale(scale);
    svg.transition().duration(480).call(zoomBehavior.transform, t);
  }

  function setLayoutMode(mode) {
    state.layoutMode = mode;
    document.querySelectorAll('.layout-btn, .layout-btn-m').forEach(btn => {
      const active = btn.getAttribute('data-layout') === mode;
      btn.classList.toggle('bg-amber-500/20', active);
      btn.classList.toggle('text-amber-200', active);
      btn.classList.toggle('border-amber-400/40', active);
      btn.classList.toggle('text-slate-300', !active);
      btn.classList.toggle('border-transparent', !active);
    });
    renderGraph(true);
    setTimeout(fitToScreen, 120);
  }

  function toggleSidebar(forceOpen) {
    const isMobile = window.innerWidth < 768;
    if (isMobile) {
      state.sidebarOpenMobile = typeof forceOpen === 'boolean' ? forceOpen : !state.sidebarOpenMobile;
      leftSidebar.classList.toggle('-translate-x-full', !state.sidebarOpenMobile);
      leftSidebar.classList.toggle('translate-x-0', state.sidebarOpenMobile);
    } else {
      leftSidebar.classList.toggle('hidden');
      setTimeout(() => fitToScreen(), 220);
    }
  }

  function dismissHint() {
    const hb = document.getElementById('hint-banner');
    if (hb) hb.classList.add('hidden');
  }

  // =========================================================================
  // 13. BUILD & SYNC FILTER UI CONTROLS
  // =========================================================================
  function buildControls() {
    // 1) Faction pills
    const factionWrap = document.getElementById('faction-filters');
    const allFacBtn = document.createElement('button');
    allFacBtn.type = 'button';
    allFacBtn.setAttribute('data-faction', 'all');
    allFacBtn.className = 'faction-pill pill-btn px-2.5 py-1 rounded-full text-[11px] font-medium border';
    allFacBtn.textContent = `全部 (${CHARACTERS.length})`;
    allFacBtn.addEventListener('click', () => {
      state.activeFaction = 'all';
      clearPath();
      syncFilterUI();
      renderGraph(true);
      setTimeout(fitToScreen, 120);
    });
    factionWrap.appendChild(allFacBtn);

    Object.values(FACTIONS).forEach(f => {
      const count = CHARACTERS.filter(c => c.faction === f.id).length;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-faction', f.id);
      btn.className = 'faction-pill pill-btn px-2.5 py-1 rounded-full text-[11px] font-medium border flex items-center gap-1.5';
      btn.innerHTML = `<span class="w-2 h-2 rounded-full" style="background:${f.color}"></span><span>${f.short} (${count})</span>`;
      btn.addEventListener('click', () => {
        state.activeFaction = (state.activeFaction === f.id) ? 'all' : f.id;
        clearPath();
        syncFilterUI();
        renderGraph(true);
        setTimeout(fitToScreen, 120);
      });
      factionWrap.appendChild(btn);
    });

    // 2) Relationship type toggles
    const relWrap = document.getElementById('rel-filters');
    Object.values(REL_TYPES).forEach(r => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-rel', r.id);
      btn.className = 'rel-pill pill-btn px-2 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1.5 text-left';
      const dashStyle = r.dash ? (r.id === 'dark' ? 'border-dotted' : 'border-dashed') : 'border-solid';
      btn.innerHTML = `<span class="w-3.5 border-t-2 ${dashStyle} shrink-0" style="border-color:${r.color}"></span><span class="truncate">${r.label}</span>`;
      btn.addEventListener('click', () => {
        if (state.activeRelTypes.has(r.id)) {
          if (state.activeRelTypes.size > 1) state.activeRelTypes.delete(r.id);
        } else {
          state.activeRelTypes.add(r.id);
        }
        clearPath();
        syncFilterUI();
        renderGraph(false);
      });
      relWrap.appendChild(btn);
    });

    // 3) Book filter buttons
    const bookWrap = document.getElementById('book-filters');
    BOOKS.forEach(b => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-book', String(b.num));
      btn.className = 'book-pill pill-btn py-1.5 px-1 rounded-lg text-[11px] font-medium border text-center';
      btn.textContent = b.short;
      btn.title = b.title;
      btn.addEventListener('click', () => {
        state.activeBook = b.num;
        clearPath();
        syncFilterUI();
        renderGraph(true);
        setTimeout(fitToScreen, 120);
      });
      bookWrap.appendChild(btn);
    });

    // 4) Populate Shortest Path selects (sorted by tier then name)
    const sortedChars = [...CHARACTERS].sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name, 'zh-Hant'));
    sortedChars.forEach(c => {
      const opt1 = new Option(`${c.name} (${FACTIONS[c.faction].short})`, c.id);
      const opt2 = new Option(`${c.name} (${FACTIONS[c.faction].short})`, c.id);
      pathFromSel.add(opt1);
      pathToSel.add(opt2);
    });
    pathFromSel.value = 'harry';
    pathToSel.value = 'voldemort';

    syncFilterUI();
  }

  function syncFilterUI() {
    // Faction pills
    document.querySelectorAll('.faction-pill').forEach(btn => {
      const fId = btn.getAttribute('data-faction');
      const active = state.activeFaction === fId;
      btn.className = `faction-pill pill-btn px-2.5 py-1 rounded-full text-[11px] font-medium border flex items-center gap-1.5 ${
        active
          ? 'bg-amber-500/25 text-amber-100 border-amber-400/60'
          : 'bg-slate-900/70 text-slate-300 border-slate-700/80 hover:border-slate-500'
      }`;
    });

    // Rel pills
    document.querySelectorAll('.rel-pill').forEach(btn => {
      const rId = btn.getAttribute('data-rel');
      const active = state.activeRelTypes.has(rId);
      btn.className = `rel-pill pill-btn px-2 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1.5 text-left ${
        active
          ? 'bg-slate-800/90 text-slate-100 border-amber-400/40'
          : 'bg-slate-950/60 text-slate-500 border-slate-800 opacity-60'
      }`;
    });

    // Book pills
    const curBook = BOOKS.find(b => b.num === state.activeBook);
    bookLabelEl.textContent = curBook ? curBook.title : '全七集';
    document.querySelectorAll('.book-pill').forEach(btn => {
      const bNum = Number(btn.getAttribute('data-book'));
      const active = state.activeBook === bNum;
      btn.className = `book-pill pill-btn py-1.5 px-1 rounded-lg text-[11px] font-medium border text-center ${
        active
          ? 'bg-amber-500/25 text-amber-100 border-amber-400/60'
          : 'bg-slate-900/70 text-slate-300 border-slate-700/80 hover:border-slate-500'
      }`;
    });
  }

  // =========================================================================
  // 14. SEARCH AUTOCOMPLETE
  // =========================================================================
  function handleSearch() {
    const q = searchInput.value.trim().toLowerCase();
    btnClearSearch.classList.toggle('hidden', !q);
    if (!q) {
      searchDropdown.classList.add('hidden');
      searchDropdown.innerHTML = '';
      return;
    }

    const matches = CHARACTERS.filter(c =>
      c.name.toLowerCase().includes(q) ||
      c.en.toLowerCase().includes(q) ||
      (c.alias && c.alias.toLowerCase().includes(q)) ||
      c.house.toLowerCase().includes(q)
    ).slice(0, 10);

    if (!matches.length) {
      searchDropdown.innerHTML = `<div class="px-3 py-2.5 text-xs text-slate-400">找不到符合「${q}」的角色</div>`;
      searchDropdown.classList.remove('hidden');
      return;
    }

    searchDropdown.innerHTML = matches.map(c => {
      const fac = FACTIONS[c.faction];
      return `
        <button type="button" data-search-id="${c.id}"
          class="search-item w-full text-left px-3 py-2 hover:bg-slate-800/90 transition flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full shrink-0" style="background:${fac.color}"></span>
              <span class="text-xs font-semibold text-slate-100 truncate">${c.name}</span>
              <span class="text-[10px] text-slate-400 truncate">${c.en}</span>
            </div>
            ${c.alias ? `<div class="text-[10px] text-amber-300/80 truncate mt-0.5">${c.alias}</div>` : ''}
          </div>
          <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 shrink-0">${fac.short}</span>
        </button>
      `;
    }).join('');
    searchDropdown.classList.remove('hidden');

    searchDropdown.querySelectorAll('.search-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-search-id');
        searchDropdown.classList.add('hidden');
        searchInput.value = charById.get(id).name;
        btnClearSearch.classList.remove('hidden');
        if (!activeNodes.some(n => n.id === id)) {
          state.activeFaction = 'all';
          state.activeBook = 0;
          state.coreOnly = false;
          document.getElementById('toggle-core-only').checked = false;
          syncFilterUI();
          renderGraph(false);
        }
        clearPath();
        selectCharacter(id, true);
      });
    });
  }

  // =========================================================================
  // 15. WIRE UP ALL EVENT LISTENERS
  // =========================================================================
  document.getElementById('btn-toggle-sidebar').addEventListener('click', () => toggleSidebar());
  document.getElementById('btn-dismiss-hint').addEventListener('click', dismissHint);

  document.querySelectorAll('.layout-btn, .layout-btn-m').forEach(btn => {
    btn.addEventListener('click', () => setLayoutMode(btn.getAttribute('data-layout')));
  });

  document.getElementById('btn-reset-all').addEventListener('click', () => {
    state.activeFaction = 'all';
    state.activeRelTypes = new Set(Object.keys(REL_TYPES));
    state.activeBook = 0;
    state.coreOnly = false;
    state.showEdgeLabels = false;
    document.getElementById('toggle-core-only').checked = false;
    document.getElementById('toggle-edge-labels').checked = false;
    clearPath();
    selectCharacter(null);
    syncFilterUI();
    renderGraph(true);
    setTimeout(fitToScreen, 120);
  });

  document.getElementById('btn-toggle-all-rels').addEventListener('click', () => {
    if (state.activeRelTypes.size === Object.keys(REL_TYPES).length) {
      state.activeRelTypes = new Set(['family', 'romance']);
    } else {
      state.activeRelTypes = new Set(Object.keys(REL_TYPES));
    }
    clearPath();
    syncFilterUI();
    renderGraph(false);
  });

  document.getElementById('toggle-edge-labels').addEventListener('change', (e) => {
    state.showEdgeLabels = e.target.checked;
    applyHighlightState();
  });

  document.getElementById('toggle-core-only').addEventListener('change', (e) => {
    state.coreOnly = e.target.checked;
    clearPath();
    renderGraph(true);
    setTimeout(fitToScreen, 120);
  });

  document.getElementById('btn-find-path').addEventListener('click', findShortestPath);
  btnClearPath.addEventListener('click', clearPath);

  document.getElementById('btn-zoom-in').addEventListener('click', () => {
    svg.transition().duration(260).call(zoomBehavior.scaleBy, 1.32);
  });
  document.getElementById('btn-zoom-out').addEventListener('click', () => {
    svg.transition().duration(260).call(zoomBehavior.scaleBy, 0.76);
  });
  document.getElementById('btn-fit-view').addEventListener('click', fitToScreen);
  document.getElementById('btn-focus-harry').addEventListener('click', () => {
    if (!activeNodes.some(n => n.id === 'harry')) {
      state.activeFaction = 'all';
      state.activeBook = 0;
      syncFilterUI();
      renderGraph(false);
    }
    clearPath();
    selectCharacter('harry', true);
  });

  searchInput.addEventListener('input', handleSearch);
  searchInput.addEventListener('focus', () => { if (searchInput.value.trim()) handleSearch(); });
  btnClearSearch.addEventListener('click', () => {
    searchInput.value = '';
    btnClearSearch.classList.add('hidden');
    searchDropdown.classList.add('hidden');
  });
  document.addEventListener('click', (e) => {
    if (!searchInput.contains(e.target) && !searchDropdown.contains(e.target)) {
      searchDropdown.classList.add('hidden');
    }
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.layoutMode === 'radial' || state.layoutMode === 'cluster') {
        renderGraph(false);
      }
      fitToScreen();
    }, 200);
  });

  // =========================================================================
  // 16. INITIALIZE
  // =========================================================================
  lucide.createIcons();
  buildControls();
  renderGraph(true);
  setTimeout(fitToScreen, 100);
})();
