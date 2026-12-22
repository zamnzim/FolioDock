// Run before the first paint, including setup and sign-in. Keep this file
// same-origin so the page needs no inline script permissions.
;(() => {
  const key = 'foliodock.theme'
  const device = matchMedia('(prefers-color-scheme: light)')
  const root = document.documentElement
  const bar = document.querySelector('meta[name="theme-color"]')
  const subscribers = new Set()
  let current

  function apply(value) {
    const mode = value === 'light' || value === 'auto' ? value : 'dark'
    const scheme = mode === 'auto' ? (device.matches ? 'light' : 'dark') : mode
    if (current?.mode === mode && current.scheme === scheme) return
    current = { mode, scheme }
    root.dataset.theme = scheme
    root.style.colorScheme = scheme
    bar.content = scheme === 'light' ? '#f4f7fc' : '#0a0c10'
    root.style.setProperty('--bg', bar.content)
    subscribers.forEach((notify) => notify())
  }

  function load() {
    let value
    try {
      value = localStorage.getItem(key)
    } catch {
      // Storage can be disabled. Use the default until a theme is selected.
    }
    apply(value)
  }
  load()
  device.addEventListener('change', () => apply(current.mode))
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) load()
  })
  window.folioDockTheme = {
    snapshot: () => current,
    subscribe(notify) {
      subscribers.add(notify)
      return () => subscribers.delete(notify)
    },
    set(mode) {
      apply(mode)
      try {
        localStorage.setItem(key, current.mode)
      } catch {
        // A private browser can still use the chosen theme for this page.
      }
    },
  }
})()
