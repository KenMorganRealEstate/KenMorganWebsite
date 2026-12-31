(() => {
  const key = 'km_hq_scenario_' + (document.body.getAttribute('data-scenario') || 'default');
  const boxes = Array.from(document.querySelectorAll('.checklist input[type="checkbox"]'));
  const fill = document.getElementById('progress-fill');
  const label = document.getElementById('progress-label');

  const load = () => { try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch { return {}; } };
  const save = (s) => { try { localStorage.setItem(key, JSON.stringify(s)); } catch {} };

  const render = () => {
    const done = boxes.filter(b => b.checked).length;
    const pct = boxes.length ? Math.round((done / boxes.length) * 100) : 0;
    if (fill) fill.style.width = pct + '%';
    if (label) label.textContent = `${done} / ${boxes.length} completed (${pct}%)`;
    boxes.forEach(b => b.closest('li')?.classList.toggle('done', b.checked));
  };

  const state = load();
  boxes.forEach(b => {
    if (state[b.id]) b.checked = true;
    b.addEventListener('change', () => {
      state[b.id] = b.checked;
      save(state);
      render();
    });
  });
  render();

  document.getElementById('reset-checks')?.addEventListener('click', () => {
    if (!confirm('Reset all checkmarks for a fresh deal?')) return;
    boxes.forEach(b => { b.checked = false; });
    save({});
    render();
  });

  document.querySelectorAll('[data-copy]').forEach(btn => {
    const orig = btn.textContent;
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.getAttribute('data-copy') || '');
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = orig; }, 1800);
      } catch {}
    });
  });
})();
