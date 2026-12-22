import { useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'

const choices = [
  ['light', 'Light', Sun],
  ['dark', 'Dark', Moon],
  ['auto', 'Auto', Monitor],
] as const
type Mode = (typeof choices)[number][0]
declare global {
  interface Window {
    folioDockTheme: {
      snapshot: () => { mode: Mode; scheme: 'light' | 'dark' }
      subscribe: (notify: () => void) => () => void
      set: (mode: Mode) => void
    }
  }
}
export function useTheme() {
  const { subscribe, snapshot } = window.folioDockTheme
  return useSyncExternalStore(subscribe, snapshot)
}

export function ThemePicker() {
  const { mode } = useTheme()
  return (
    <fieldset className="theme-picker">
      <legend>Theme</legend>
      <div>
        {choices.map(([id, title, Icon]) => (
          <label key={id}>
            <input
              type="radio"
              name="theme"
              value={id}
              checked={mode === id}
              onChange={() => window.folioDockTheme.set(id)}
            />
            <Icon size={16} aria-hidden="true" />
            {title}
          </label>
        ))}
      </div>
      <p>Saved immediately in this browser. Auto follows your device.</p>
    </fieldset>
  )
}
