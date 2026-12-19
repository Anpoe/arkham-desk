try {
  const key =
    localStorage.getItem('grimoire:app-mode') === 'codex'
      ? 'grimoire:theme-mode:codex'
      : 'grimoire:theme-mode'
  const mode = localStorage.getItem(key)
  const light =
    mode === 'light' || (mode === 'system' && matchMedia('(prefers-color-scheme: light)').matches)
  document.documentElement.dataset.theme = light ? 'light' : 'dark'
} catch {}
