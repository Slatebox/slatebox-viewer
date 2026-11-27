// Colours, light and dark, following the phone's setting. The Slatebox mark's amber is the accent.
import { useColorScheme } from 'react-native'

const light = {
  bg: '#f2f2f7',
  card: '#ffffff',
  text: '#111418',
  muted: '#6b7280',
  line: '#e5e7eb',
  accent: '#c9851c',
  accentText: '#ffffff',
  brand: '#fbcc88',
  ink: '#15181d',
  danger: '#d92d20',
  banner: '#fff4e0',
}
const dark: typeof light = {
  bg: '#000000',
  card: '#1c1c1e',
  text: '#f5f5f7',
  muted: '#9ca3af',
  line: '#2c2c2e',
  accent: '#fbcc88',
  accentText: '#15181d',
  brand: '#fbcc88',
  ink: '#15181d',
  danger: '#ff6b5e',
  banner: '#2a2216',
}

export type Theme = typeof light
export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light
}
