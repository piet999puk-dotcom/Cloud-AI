(() => {
  'use strict';

  const LS_KEYS = {
    slots: 'clai.slots.v2',
    personas: 'clai.personas.v1',
    prompts: 'clai.prompts.v1',
    activePersona: 'clai.activePersona.v1'
  };

  const CHANNEL_COLORS = ['--ch1','--ch2','--ch3','--ch4','--ch5','--ch6','--ch7','--ch8'];
  const colorFor = (idx) => CHANNEL_COLORS[idx % CHANNEL_COLORS.length];

  // Real, currently-available Puter.js model IDs, grouped for the picker.
  // Puter.js is keyless/free (User-Pays model — costs route to the user's own
  // free Puter account, not to this app), so no endpoint/key fields are needed.
  const MODEL_GROUPS = [
    { label: 'Flagship', models: [
      { id: 'openai/gpt-5.5', name: 'GPT-5.5' },
      { id: 'openai/gpt-5.4-nano', name: 'GPT-5.4 Nano' },
      { id: 'openai/gpt-5.3-codex', name: 'GPT-5.3 Codex' },
      { id: 'anthropic/claude-opus-4-8', name: 'Claude Opus 4.8' },
      { id: 'google/gemini-3.5-flash', name: 'Gemini 3.5 Flash' },
      { id: 'x-ai/grok-4.3', name: 'Grok 4.3' }
    ]},
    { label: 'Open-source', models: [
      { id: 'z-ai/glm-5.2', name: 'GLM 5.2' },
      { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
      { id: 'qwen/qwen3.7-max', name: 'Qwen 3.7 Max' },
      { id: 'mistralai/mistral-small-2603', name: 'Mistral Small 4' },
      { id: 'moonshotai/kimi-k2.6', name: 'Kimi K2.6' },
      { id: 'google/gemma-4-31b-it', name: 'Gemma 4' },
      { id: 'meta-llama/llama-4-maverick', name: 'Llama 4 Maverick' },
      { id: 'microsoft/phi-4', name: 'Phi-4' }
    ]}
  ];
  const ALL_MODELS = MODEL_GROUPS.flatMap(g => g.models);
  const modelName = (id) => ALL_MODELS.find(m => m.id === id)?.name || id;

  // Optional bring-your-own-key mode: request shapes for common API styles.
  const FORMATS = {
    'openai-chat': {
      label: 'OpenAI-style chat',
      buildUrl: (ep) => ep,
      buildHeaders: (key) => ({ 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` }),
      buildBody: (model, system, userText) => JSON.stringify({
        model,
        messages: [
          ...(system ? [{ role: 'system', content: system }] : []),
          { role: 'user', content: userText }
        ]
      }),
      extractText: (data) => data?.choices?.[0]?.message?.content ?? JSON.stringify(data)
    },
    'anthropic-messages': {
      label: 'Anthropic-style messages',
      buildUrl: (ep) => ep,
      buildHeaders: (key) => ({ 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }),
      buildBody: (model, system, userText) => JSON.stringify({
        model,
        max_tokens: 1024,
        ...(system ? { system } : {}),
        messages: [{ role: 'user', content: userText }]
      }),
      extractText: (data) => data?.content?.map(b => b.text).join('') ?? JSON.stringify(data)
    },
    'gemini-generate': {
      label: 'Gemini-style generateContent',
      buildUrl: (ep, key) => ep.includes('key=') ? ep : `${ep}${ep.includes('?') ? '&' : '?'}key=${key}`,
      buildHeaders: () => ({ 'Content-Type': 'application/json' }),
      buildBody: (model, system, userText) => JSON.stringify({
        contents: [{ parts: [{ text: (system ? system + '\n\n' : '') + userText }] }]
      }),
      extractText: (data) => data?.candidates?.[0]?.content?.parts?.map(p => p.text).join('') ?? JSON.stringify(data)
    }
  };

  const defaultSlot = (id) => ({
    id,
    label: '',
    mode: 'puter',      // 'puter' (keyless) or 'custom' (bring your own key)
    model: '',          // puter model id
    format: 'openai-chat',
    customModel: '',
    endpoint: '',
    key: '',
    remember: false,
    enabled: false
  });

  let slots = loadSlots();
  let nextSlotId = slots.length ? Math.max(...slots.map(s => s.id)) + 1 : 0;
  let personas = loadJSON(LS_KEYS.personas, [
    { id: 'p_default', name: 'Default', prompt: '' }
  ]);
  let prompts = loadJSON(LS_KEYS.prompts, []);
  let activeDrawerSlotId = null;

  function loadSlots(){
    const stored = loadJSON(LS_KEYS.slots, null);
    return Array.isArray(stored) ? stored.map(s => ({ ...defaultSlot(s.id), ...s })) : [];
  }
  function loadJSON(key, fallback){
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }
  function persistSlots(){
    const toStore = slots.map(s => s.remember ? s : { ...s, key: '' });
    localStorage.setItem(LS_KEYS.slots, JSON.stringify(toStore));
  }
  function persistPersonas(){ localStorage.setItem(LS_KEYS.personas, JSON.stringify(personas)); }
  function persistPrompts(){ localStorage.setItem(LS_KEYS.prompts, JSON.stringify(prompts)); }

  // ===== DOM refs =====
  const stripsEl = document.getElementById('strips');
  const liveCountEl = document.getElementById('liveCount');
  const transcriptEl = document.getElementById('transcript');
  const emptyStateEl = document.getElementById('emptyState');
  const composerEl = document.getElementById('composer');
  const promptInput = document.getElementById('promptInput');
  const personaSelect = document.getElementById('personaSelect');
  const combineToggle = document.getElementById('combineToggle');
  const combinerSelect = document.getElementById('combinerSelect');

  const slotDrawer = document.getElementById('slotDrawer');
  const drawerTitle = document.getElementById('drawerTitle');
  const slotLabel = document.getElementById('slotLabel');
  const slotModelSelect = document.getElementById('slotModel');
  const slotCustomToggle = document.getElementById('slotCustomToggle');
  const customFields = document.getElementById('customFields');
  const slotFormatSelect = document.getElementById('slotFormat');
  const slotCustomModel = document.getElementById('slotCustomModel');
  const slotEndpoint = document.getElementById('slotEndpoint');
  const slotKey = document.getElementById('slotKey');
  const slotRemember = document.getElementById('slotRemember');

  Object.entries(FORMATS).forEach(([key, f]) => {
    const opt = document.createElement('option');
    opt.value = key; opt.textContent = f.label;
    slotFormatSelect.appendChild(opt);
  });

  slotCustomToggle.addEventListener('change', () => {
    customFields.hidden = !slotCustomToggle.checked;
    slotModelSelect.closest('.field').hidden = slotCustomToggle.checked;
  });

  const personaDrawer = document.getElementById('personaDrawer');
  const personaList = document.getElementById('personaList');
  const promptDrawer = document.getElementById('promptDrawer');
  const promptListEl = document.getElementById('promptList');

  // populate model dropdown once, grouped by <optgroup>
  MODEL_GROUPS.forEach(group => {
    const og = document.createElement('optgroup');
    og.label = group.label;
    group.models.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.id; opt.textContent = m.name;
      og.appendChild(opt);
    });
    slotModelSelect.appendChild(og);
  });

  // ===== Rack rendering =====
  function renderStrips(){
    stripsEl.innerHTML = '';
    if (slots.length === 0){
      const hint = document.createElement('p');
      hint.className = 'rack-empty';
      hint.textContent = 'No channels yet. Add the AI models you want to use.';
      stripsEl.appendChild(hint);
      updateLiveCount();
      return;
    }
    slots.forEach((slot, i) => {
      const color = `var(${colorFor(i)})`;
      const el = document.createElement('div');
      el.className = 'strip' + (slot.enabled ? ' enabled' : '');
      el.style.setProperty('--strip-color', color);
      el.dataset.id = slot.id;
      const isConfigured = slot.mode === 'custom'
        ? !!(slot.customModel && slot.endpoint && slot.key)
        : !!slot.model;
      const modelLabel = slot.mode === 'custom' ? slot.customModel : modelName(slot.model);
      el.innerHTML = `
        <div class="strip-top">
          <div>
            <div class="strip-name">${escapeHtml(slot.label) || `Channel ${i + 1}`}</div>
            <div class="strip-model">${isConfigured ? escapeHtml(modelLabel) : 'not connected'}</div>
          </div>
          <span class="strip-led" aria-hidden="true"></span>
        </div>
        <button type="button" class="strip-toggle" data-action="toggle" ${isConfigured ? '' : 'disabled'}>
          ${slot.enabled ? 'Connected' : (isConfigured ? 'Connect' : 'Set up')}
        </button>
      `;
      el.addEventListener('click', (e) => {
        if (e.target.dataset.action === 'toggle' && isConfigured){
          e.stopPropagation();
          slot.enabled = !slot.enabled;
          persistSlots();
          renderStrips();
          return;
        }
        openSlotDrawer(slot.id);
      });
      stripsEl.appendChild(el);
    });
    updateLiveCount();
  }

  document.getElementById('addChannelBtn').addEventListener('click', () => {
    const slot = defaultSlot(nextSlotId++);
    slots.push(slot);
    persistSlots();
    renderStrips();
    openSlotDrawer(slot.id);
  });

  function updateLiveCount(){
    const n = slots.filter(s => s.enabled).length;
    liveCountEl.textContent = `${n} live`;
    liveCountEl.classList.toggle('active', n > 0);
  }

  function escapeHtml(str){
    return (str || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  // ===== Slot drawer =====
  function openSlotDrawer(id){
    activeDrawerSlotId = id;
    const slot = slots.find(s => s.id === id);
    drawerTitle.textContent = slot.label || 'New channel';
    slotLabel.value = slot.label;
    slotModelSelect.value = slot.model || '';
    slotCustomToggle.checked = slot.mode === 'custom';
    customFields.hidden = slot.mode !== 'custom';
    slotModelSelect.closest('.field').hidden = slot.mode === 'custom';
    slotFormatSelect.value = slot.format;
    slotCustomModel.value = slot.customModel;
    slotEndpoint.value = slot.endpoint;
    slotKey.value = slot.key;
    slotRemember.checked = slot.remember;
    slotDrawer.hidden = false;
  }
  document.getElementById('drawerClose').addEventListener('click', () => slotDrawer.hidden = true);
  slotDrawer.addEventListener('click', (e) => { if (e.target === slotDrawer) slotDrawer.hidden = true; });

  document.getElementById('slotSave').addEventListener('click', () => {
    const slot = slots.find(s => s.id === activeDrawerSlotId);
    slot.mode = slotCustomToggle.checked ? 'custom' : 'puter';
    if (slot.mode === 'custom'){
      slot.format = slotFormatSelect.value;
      slot.customModel = slotCustomModel.value.trim();
      slot.endpoint = slotEndpoint.value.trim();
      slot.key = slotKey.value;
      slot.remember = slotRemember.checked;
      slot.label = slotLabel.value.trim() || slot.customModel;
      if (slot.customModel && slot.endpoint && slot.key) slot.enabled = true;
    } else {
      slot.model = slotModelSelect.value;
      slot.label = slotLabel.value.trim() || modelName(slot.model);
      if (slot.model) slot.enabled = true;
    }
    persistSlots();
    renderStrips();
    slotDrawer.hidden = true;
  });

  document.getElementById('slotClear').addEventListener('click', () => {
    slots = slots.filter(s => s.id !== activeDrawerSlotId);
    persistSlots();
    renderStrips();
    slotDrawer.hidden = true;
  });

  // ===== Personas =====
  function renderPersonas(){
    personaSelect.innerHTML = '';
    personaList.innerHTML = '';
    personas.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id; opt.textContent = p.name;
      personaSelect.appendChild(opt);

      const item = document.createElement('div');
      item.className = 'stack-item';
      item.innerHTML = `
        <div class="stack-item-text">
          <div class="stack-item-name">${escapeHtml(p.name)}</div>
          <div class="stack-item-desc">${escapeHtml(p.prompt) || 'No system prompt'}</div>
        </div>
        <div class="stack-item-actions">
          ${p.id !== 'p_default' ? `<button data-action="del" data-id="${p.id}" title="Delete">✕</button>` : ''}
        </div>
      `;
      personaList.appendChild(item);
    });
    const remembered = localStorage.getItem(LS_KEYS.activePersona);
    if (remembered && personas.some(p => p.id === remembered)) personaSelect.value = remembered;
  }
  personaSelect.addEventListener('change', () => localStorage.setItem(LS_KEYS.activePersona, personaSelect.value));
  personaList.addEventListener('click', (e) => {
    if (e.target.dataset.action === 'del'){
      personas = personas.filter(p => p.id !== e.target.dataset.id);
      persistPersonas();
      renderPersonas();
    }
  });
  document.getElementById('addPersona').addEventListener('click', () => {
    const name = document.getElementById('newPersonaName').value.trim();
    const prompt = document.getElementById('newPersonaPrompt').value.trim();
    if (!name) return;
    personas.push({ id: 'p_' + Date.now(), name, prompt });
    persistPersonas();
    renderPersonas();
    document.getElementById('newPersonaName').value = '';
    document.getElementById('newPersonaPrompt').value = '';
  });

  // ===== Prompt library =====
  function renderPrompts(){
    promptListEl.innerHTML = '';
    prompts.forEach(p => {
      const item = document.createElement('div');
      item.className = 'stack-item';
      item.innerHTML = `
        <div class="stack-item-text">
          <div class="stack-item-name">${escapeHtml(p.name)}</div>
          <div class="stack-item-desc">${escapeHtml(p.text)}</div>
        </div>
        <div class="stack-item-actions">
          <button data-action="use" data-id="${p.id}" title="Use">↑</button>
          <button data-action="del" data-id="${p.id}" title="Delete">✕</button>
        </div>
      `;
      promptListEl.appendChild(item);
    });
  }
  promptListEl.addEventListener('click', (e) => {
    const id = e.target.dataset.id;
    if (e.target.dataset.action === 'del'){
      prompts = prompts.filter(p => p.id !== id);
      persistPrompts();
      renderPrompts();
    } else if (e.target.dataset.action === 'use'){
      const p = prompts.find(p => p.id === id);
      promptInput.value = p.text;
      promptDrawer.hidden = true;
      promptInput.focus();
    }
  });
  document.getElementById('addPrompt').addEventListener('click', () => {
    const name = document.getElementById('newPromptName').value.trim();
    const text = document.getElementById('newPromptText').value.trim();
    if (!name || !text) return;
    prompts.push({ id: 'pr_' + Date.now(), name, text });
    persistPrompts();
    renderPrompts();
    document.getElementById('newPromptName').value = '';
    document.getElementById('newPromptText').value = '';
  });

  // ===== Drawer open/close wiring =====
  document.getElementById('btnPersonas').addEventListener('click', () => personaDrawer.hidden = false);
  document.getElementById('personaDrawerClose').addEventListener('click', () => personaDrawer.hidden = true);
  personaDrawer.addEventListener('click', (e) => { if (e.target === personaDrawer) personaDrawer.hidden = true; });

  document.getElementById('btnPrompts').addEventListener('click', () => promptDrawer.hidden = false);
  document.getElementById('promptDrawerClose').addEventListener('click', () => promptDrawer.hidden = true);
  promptDrawer.addEventListener('click', (e) => { if (e.target === promptDrawer) promptDrawer.hidden = true; });

  combineToggle.addEventListener('change', () => {
    combinerSelect.hidden = !combineToggle.checked;
    if (combineToggle.checked) populateCombinerSelect();
  });

  function populateCombinerSelect(){
    const enabled = slots.filter(s => s.enabled && (s.mode === 'custom'
      ? (s.customModel && s.endpoint && s.key)
      : s.model));
    combinerSelect.innerHTML = '';
    enabled.forEach((s, i) => {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.label || (s.mode === 'custom' ? s.customModel : modelName(s.model));
      combinerSelect.appendChild(opt);
    });
  }

  // ===== Sending =====
  composerEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = promptInput.value.trim();
    if (!text) return;
    const enabledSlots = slots.filter(s => s.enabled && (s.mode === 'custom'
      ? (s.customModel && s.endpoint && s.key)
      : s.model));
    if (enabledSlots.length === 0){
      alert('Connect at least one channel strip first — tap a slot in the rack and pick a model.');
      return;
    }
    if (typeof puter === 'undefined'){
      alert('Puter.js failed to load — check your internet connection and reload.');
      return;
    }
    emptyStateEl?.remove();
    const persona = personas.find(p => p.id === personaSelect.value) || personas[0];

    const turn = document.createElement('div');
    turn.className = 'turn';
    const userMsg = document.createElement('div');
    userMsg.className = 'user-msg';
    userMsg.textContent = text;
    const lanes = document.createElement('div');
    lanes.className = 'lanes';
    turn.appendChild(userMsg);
    turn.appendChild(lanes);
    transcriptEl.appendChild(turn);
    promptInput.value = '';
    autoGrow();
    transcriptEl.scrollTop = transcriptEl.scrollHeight;

    const laneResults = [];

    enabledSlots.forEach(slot => {
      const idx = slots.findIndex(s => s.id === slot.id);
      const color = `var(${colorFor(idx)})`;
      const lane = document.createElement('div');
      lane.className = 'lane loading';
      lane.style.setProperty('--lane-color', color);
      const slotDisplayName = escapeHtml(slot.label) || (slot.mode === 'custom' ? slot.customModel : modelName(slot.model));
      lane.innerHTML = `
        <div class="lane-head">
          <span class="lane-name">${slotDisplayName}</span>
          <span class="lane-status">sending…</span>
        </div>
        <div class="lane-body"></div>
      `;
      lanes.appendChild(lane);
      setStripStreaming(slot.id, true);

      const p = callSlot(slot, persona.prompt, text)
        .then(reply => {
          lane.classList.remove('loading');
          lane.querySelector('.lane-status').textContent = 'done';
          lane.querySelector('.lane-body').textContent = reply;
          return { slot, name: slotDisplayName, reply };
        })
        .catch(err => {
          lane.classList.remove('loading');
          lane.querySelector('.lane-status').textContent = 'error';
          lane.querySelector('.lane-body').classList.add('error');
          const msg = err.message || 'Request failed.';
          lane.querySelector('.lane-body').textContent = msg;
          return { slot, name: slotDisplayName, error: msg };
        })
        .finally(() => setStripStreaming(slot.id, false));
      laneResults.push(p);
    });

    if (combineToggle.checked){
      const combinerSlotId = combinerSelect.value ? Number(combinerSelect.value) : enabledSlots[0].id;
      const combinerSlot = slots.find(s => s.id === combinerSlotId) || enabledSlots[0];

      const combinedCard = document.createElement('div');
      combinedCard.className = 'combined loading';
      combinedCard.innerHTML = `
        <div class="combined-head">
          <span class="combined-label">Combined answer</span>
          <span class="combined-status">waiting for channels…</span>
        </div>
        <div class="combined-body"></div>
      `;
      turn.appendChild(combinedCard);

      Promise.allSettled(laneResults).then(async (settled) => {
        const results = settled.map(r => r.value).filter(Boolean);
        const usable = results.filter(r => r.reply);
        combinedCard.querySelector('.combined-status').textContent = 'synthesizing…';

        if (usable.length === 0){
          combinedCard.classList.remove('loading');
          combinedCard.querySelector('.combined-status').textContent = 'error';
          combinedCard.querySelector('.combined-body').classList.add('error');
          combinedCard.querySelector('.combined-body').textContent = 'No channel replies succeeded, so there was nothing to combine.';
          return;
        }

        const combinePrompt = [
          `You were given the same question by the user, and ${usable.length} different AI models each answered it independently below.`,
          `Synthesize their answers into a single, clear, well-organized response. Note meaningful agreements and, if any answers conflict, briefly flag the disagreement rather than silently picking one.`,
          '',
          `Original question: ${text}`,
          '',
          ...usable.map(r => `--- ${r.name} ---\n${r.reply}`)
        ].join('\n');

        try {
          const merged = await callSlot(combinerSlot, persona.prompt, combinePrompt);
          combinedCard.classList.remove('loading');
          combinedCard.querySelector('.combined-status').textContent = `via ${combinerSlot.label || modelName(combinerSlot.model)}`;
          combinedCard.querySelector('.combined-body').textContent = merged;
        } catch (err){
          combinedCard.classList.remove('loading');
          combinedCard.querySelector('.combined-status').textContent = 'error';
          combinedCard.querySelector('.combined-body').classList.add('error');
          combinedCard.querySelector('.combined-body').textContent = err.message || 'Combining failed.';
        }
      });
    }
  });

  function setStripStreaming(id, on){
    const el = stripsEl.querySelector(`.strip[data-id="${id}"]`);
    if (el) el.classList.toggle('streaming', on);
  }

  async function callSlot(slot, systemPrompt, userText){
    return slot.mode === 'custom'
      ? callCustom(slot, systemPrompt, userText)
      : callModel(slot.model, systemPrompt, userText);
  }

  async function callModel(modelId, systemPrompt, userText){
    const messages = [
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      { role: 'user', content: userText }
    ];
    const response = await puter.ai.chat(messages, { model: modelId });
    return extractPuterText(response);
  }

  async function callCustom(slot, systemPrompt, userText){
    const fmt = FORMATS[slot.format] || FORMATS['openai-chat'];
    const url = fmt.buildUrl(slot.endpoint, slot.key);
    const res = await fetch(url, {
      method: 'POST',
      headers: fmt.buildHeaders(slot.key),
      body: fmt.buildBody(slot.customModel, systemPrompt, userText)
    });
    if (!res.ok){
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 200) || res.statusText}`);
    }
    const data = await res.json();
    return fmt.extractText(data);
  }

  function extractPuterText(response){
    if (typeof response === 'string') return response;
    if (response?.message?.content){
      const c = response.message.content;
      if (typeof c === 'string') return c;
      if (Array.isArray(c)) return c.map(b => b.text || '').join('');
    }
    if (response?.text) return response.text;
    return JSON.stringify(response);
  }

  // ===== Composer textarea autosize =====
  function autoGrow(){
    promptInput.style.height = 'auto';
    promptInput.style.height = Math.min(promptInput.scrollHeight, 140) + 'px';
  }
  promptInput.addEventListener('input', autoGrow);

  // ===== Service worker =====
  if ('serviceWorker' in navigator){
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }

  // ===== Init =====
  renderStrips();
  renderPersonas();
  renderPrompts();
})();
