export const emojis = [
  '🌊',
  '🚀',
  '🦊',
  '🐳',
  '🐙',
  '🪐',
  '🌙',
  '✨',
  '🐼',
  '🐉',
  '🐈',
  '🦉',
  '🦁',
  '🐸',
  '🐧',
  '🐢',
  '🍉',
  '🥑',
  '🌵',
  '🌻',
  '💎',
  '⚡',
  '🔥',
  '🎯',
  '🧭',
  '🏔️',
  '🌈',
  '🎮',
  '🛸',
  '🧑‍🚀',
  '🎧',
  '🪴',
] as const
export type Avatar = { emoji: string } | { nft: string }
export type Method = { id: string; kind: 'totp' | 'passkey'; name: string }
export type Registration = 'open' | 'invite' | 'closed'
export type ServerSettings = { registration: Registration; demo: boolean }
export type PublicAccess = { registration: Registration; demoAvailable: boolean; setupRequired: boolean }
export type ServerView = ServerSettings & { invites: { id: string; expires: number }[] }
export type UserView = {
  username: string
  admin: boolean
  avatar: Avatar
  proxy?: { url: string; authenticated: boolean }
  methods: Method[]
  backups: number
}
export type ArtworkChoice = { nft: string; name: string; portfolio: string }
